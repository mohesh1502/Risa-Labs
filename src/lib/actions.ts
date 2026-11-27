/**
 * Every write in GrowthOS goes through this module.
 *
 * Rules:
 *  - the immutable baseline workspace rejects all writes (app guard + DB triggers)
 *  - an AI proposal is never an action: it produces an approval token that a
 *    human must explicitly confirm in the UI
 *  - approval tokens are single-use and idempotent: a double click returns the
 *    first result instead of creating a second record
 *  - a proposal carries a state hash; if the underlying numbers moved before
 *    confirmation, execution is rejected as stale rather than applied blindly
 *  - everything lands in audit_log, including rejected attempts
 */
import { createHash, randomUUID } from 'node:crypto';
import { all, get, run, tx, assertWritable, db, ImmutableWorkspaceError } from '@/db/client';
import { istIso, startOfDayMs, endOfDayExclusiveMs, istDateStr } from '@/lib/time';
import { getWorkspace, WS } from '@/lib/workspaces';
import { budgetLedger, simulateTransfer, type TransferSimulation } from '@/lib/metrics/budget';

export type Actor = 'human' | 'copilot';
export type ApprovalKind = 'create_task' | 'budget_transfer' | 'campaign_edit' | 'experiment_decision';

function sha(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function audit(entry: {
  ws: string;
  actor: string;
  action: string;
  entity: string;
  entityId?: string | null;
  outcome?: string;
  payload?: unknown;
  approvalToken?: string | null;
}): void {
  const now = Date.now();
  run(
    `INSERT INTO audit_log (ws,actor,action,entity,entity_id,outcome,payload,approval_token,created_at,created_ms)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      entry.ws, entry.actor, entry.action, entry.entity, entry.entityId ?? null,
      entry.outcome ?? 'ok', entry.payload === undefined ? null : JSON.stringify(entry.payload),
      entry.approvalToken ?? null, istIso(now), now,
    ],
  );
}

export interface AuditRow {
  id: number; ws: string; actor: string; action: string; entity: string;
  entity_id: string | null; outcome: string; payload: string | null;
  approval_token: string | null; created_at: string;
}

export function listAudit(ws: string, limit = 100): AuditRow[] {
  return all<AuditRow>(
    'SELECT * FROM audit_log WHERE ws = ? ORDER BY created_ms DESC, id DESC LIMIT ?', [ws, limit],
  );
}

// ------------------------------------------------------------- approvals

export interface ApprovalRecord {
  token: string;
  ws: string;
  kind: ApprovalKind;
  payload: string;
  payload_hash: string;
  state_hash: string | null;
  status: 'pending' | 'consumed' | 'rejected' | 'expired';
  result_ref: string | null;
  created_at: string;
}

/**
 * A proposal. Returns a token the UI must present back to execute. The token
 * is the only way a write happens, which is what keeps the copilot advisory.
 */
export function createApproval(
  ws: string,
  kind: ApprovalKind,
  payload: unknown,
  stateHash?: string,
): ApprovalRecord {
  assertWritable(ws);
  const token = `apr_${randomUUID()}`;
  const now = Date.now();
  const body = JSON.stringify(payload);
  run(
    `INSERT INTO approvals (token,ws,kind,payload,payload_hash,state_hash,status,created_at,created_ms)
     VALUES (?,?,?,?,?,?,'pending',?,?)`,
    [token, ws, kind, body, sha(payload), stateHash ?? null, istIso(now), now],
  );
  audit({ ws, actor: 'copilot', action: 'propose', entity: kind, entityId: token, payload });
  return get<ApprovalRecord>('SELECT * FROM approvals WHERE token = ?', [token])!;
}

export function getApproval(token: string): ApprovalRecord | undefined {
  return get<ApprovalRecord>('SELECT * FROM approvals WHERE token = ?', [token]);
}

export function rejectApproval(token: string): { ok: boolean; message: string } {
  const a = getApproval(token);
  if (!a) return { ok: false, message: 'Unknown approval token.' };
  if (a.status === 'consumed') return { ok: false, message: 'Already executed; it cannot be dismissed now.' };
  run(`UPDATE approvals SET status='rejected' WHERE token = ?`, [token]);
  audit({ ws: a.ws, actor: 'human', action: 'dismiss', entity: a.kind, entityId: token, outcome: 'rejected' });
  return { ok: true, message: 'Recommendation dismissed. Nothing was written.' };
}

export class ApprovalError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ApprovalError';
  }
}

/** Current state fingerprint for the things a transfer depends on. */
export function budgetStateHash(ws: string, asOf: string): string {
  const l = budgetLedger(ws, asOf);
  return sha(l.lines.map((x) => [x.campaignId, x.allocatedInr, x.committedInr, x.spentInr]));
}

// ----------------------------------------------------------------- tasks

export interface TaskInput {
  ws: string;
  title: string;
  description?: string | null;
  ownerId?: string | null;
  campaignId?: string | null;
  experimentId?: string | null;
  dueDate?: string | null;
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  status?: 'todo' | 'in_progress' | 'blocked' | 'done' | 'cancelled';
  evidence?: unknown;
  origin?: Actor;
}

export interface TaskRow {
  id: string; ws: string; title: string; description: string | null;
  owner_id: string | null; owner_name: string | null; campaign_id: string | null;
  experiment_id: string | null; due_date: string | null; priority: string; status: string;
  origin: string; evidence: string | null; approval_token: string | null;
  created_at: string; updated_at: string; completed_at: string | null;
}

function validateTask(input: TaskInput): string[] {
  const errors: string[] = [];
  const title = (input.title ?? '').trim();
  if (!title) errors.push('A task needs a title.');
  if (title.length > 200) errors.push('Title must be 200 characters or fewer.');
  if (input.dueDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) errors.push('Due date must be YYYY-MM-DD.');
  }
  if (input.campaignId) {
    const exists = get('SELECT 1 FROM campaigns WHERE ws = ? AND campaign_id = ?', [input.ws, input.campaignId]);
    if (!exists) errors.push(`Campaign ${input.campaignId} does not exist in this workspace.`);
  }
  if (input.ownerId) {
    const exists = get('SELECT 1 FROM owners WHERE ws = ? AND owner_id = ?', [input.ws, input.ownerId]);
    if (!exists) errors.push(`Owner ${input.ownerId} is not on the team for this workspace.`);
  }
  if (input.experimentId) {
    const exists = get('SELECT 1 FROM experiments WHERE ws = ? AND id = ?', [input.ws, input.experimentId]);
    if (!exists) errors.push(`Experiment ${input.experimentId} does not exist in this workspace.`);
  }
  return errors;
}

/** Direct human creation (Execution Center form). */
export function createTask(input: TaskInput): { ok: true; task: TaskRow } | { ok: false; errors: string[] } {
  assertWritable(input.ws);
  const errors = validateTask(input);
  if (errors.length) return { ok: false, errors };
  const task = insertTask(input, null);
  return { ok: true, task };
}

function insertTask(input: TaskInput, approvalToken: string | null): TaskRow {
  const now = Date.now();
  const id = `TSK-${randomUUID().slice(0, 8).toUpperCase()}`;
  const ownerName = input.ownerId
    ? (get<{ owner_name: string }>('SELECT owner_name FROM owners WHERE ws = ? AND owner_id = ?', [input.ws, input.ownerId])?.owner_name ?? null)
    : null;
  run(
    `INSERT INTO tasks (id,ws,title,description,owner_id,owner_name,campaign_id,experiment_id,due_date,
      priority,status,origin,evidence,approval_token,created_at,created_ms,updated_at,updated_ms)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, input.ws, input.title.trim(), input.description ?? null, input.ownerId ?? null, ownerName,
      input.campaignId ?? null, input.experimentId ?? null, input.dueDate ?? null,
      input.priority ?? 'medium', input.status ?? 'todo', input.origin ?? 'human',
      input.evidence ? JSON.stringify(input.evidence) : null, approvalToken,
      istIso(now), now, istIso(now), now,
    ],
  );
  audit({
    ws: input.ws,
    actor: input.origin === 'copilot' ? 'human (confirmed copilot proposal)' : 'human',
    action: 'create_task',
    entity: 'task',
    entityId: id,
    payload: { title: input.title, campaignId: input.campaignId, dueDate: input.dueDate, priority: input.priority },
    approvalToken,
  });
  return get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])!;
}

/**
 * Executes an approved task proposal. Idempotent: calling twice with the same
 * token returns the task created the first time.
 */
export function executeApprovedTask(token: string): { task: TaskRow; created: boolean } {
  const a = getApproval(token);
  if (!a) throw new ApprovalError('Unknown or expired approval token.', 'unknown_token');
  if (a.kind !== 'create_task') throw new ApprovalError(`Token is for "${a.kind}", not a task.`, 'wrong_kind');
  if (a.status === 'rejected') throw new ApprovalError('This recommendation was dismissed.', 'rejected');
  if (a.status === 'consumed') {
    const existing = get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [a.result_ref]);
    if (!existing) throw new ApprovalError('Token already used but the task is missing.', 'inconsistent');
    return { task: existing, created: false };
  }
  assertWritable(a.ws);
  const payload = JSON.parse(a.payload) as TaskInput;
  const errors = validateTask({ ...payload, ws: a.ws });
  if (errors.length) {
    audit({ ws: a.ws, actor: 'human', action: 'create_task', entity: 'task', outcome: 'invalid', payload: errors, approvalToken: token });
    throw new ApprovalError(errors.join(' '), 'invalid_payload');
  }
  return tx(() => {
    const fresh = get<ApprovalRecord>(`SELECT * FROM approvals WHERE token = ? AND status='pending'`, [token]);
    if (!fresh) {
      const existing = get<TaskRow>(
        'SELECT * FROM tasks WHERE approval_token = ? ORDER BY created_ms DESC LIMIT 1', [token],
      );
      if (existing) return { task: existing, created: false };
      throw new ApprovalError('Approval token is no longer pending.', 'not_pending');
    }
    const task = insertTask({ ...payload, ws: a.ws, origin: 'copilot' }, token);
    run(`UPDATE approvals SET status='consumed', result_ref=?, consumed_ms=? WHERE token = ?`,
      [task.id, Date.now(), token]);
    return { task, created: true };
  });
}

export function listTasks(ws: string, filter?: { status?: string; campaignId?: string }): TaskRow[] {
  const params: unknown[] = [ws];
  let sql = 'SELECT * FROM tasks WHERE ws = ?';
  if (filter?.status) { sql += ' AND status = ?'; params.push(filter.status); }
  if (filter?.campaignId) { sql += ' AND campaign_id = ?'; params.push(filter.campaignId); }
  sql += ` ORDER BY CASE status WHEN 'blocked' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 ELSE 3 END,
           CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
           COALESCE(due_date, '9999-12-31'), created_ms DESC`;
  return all<TaskRow>(sql, params);
}

export function updateTask(
  ws: string,
  id: string,
  patch: Partial<Pick<TaskInput, 'title' | 'description' | 'ownerId' | 'campaignId' | 'dueDate' | 'priority' | 'status'>>,
): { ok: true; task: TaskRow } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const existing = get<TaskRow>('SELECT * FROM tasks WHERE ws = ? AND id = ?', [ws, id]);
  if (!existing) return { ok: false, errors: [`Task ${id} not found in this workspace.`] };
  const merged: TaskInput = {
    ws,
    title: patch.title ?? existing.title,
    description: patch.description ?? existing.description,
    ownerId: patch.ownerId ?? existing.owner_id,
    campaignId: patch.campaignId ?? existing.campaign_id,
    dueDate: patch.dueDate ?? existing.due_date,
    priority: (patch.priority ?? existing.priority) as TaskInput['priority'],
    status: (patch.status ?? existing.status) as TaskInput['status'],
  };
  const errors = validateTask(merged);
  if (errors.length) return { ok: false, errors };

  const now = Date.now();
  const ownerName = merged.ownerId
    ? (get<{ owner_name: string }>('SELECT owner_name FROM owners WHERE ws = ? AND owner_id = ?', [ws, merged.ownerId])?.owner_name ?? null)
    : null;
  const completedAt = merged.status === 'done'
    ? (existing.completed_at ?? istIso(now))
    : null;
  run(
    `UPDATE tasks SET title=?, description=?, owner_id=?, owner_name=?, campaign_id=?, due_date=?,
       priority=?, status=?, updated_at=?, updated_ms=?, completed_at=? WHERE ws=? AND id=?`,
    [merged.title, merged.description ?? null, merged.ownerId ?? null, ownerName, merged.campaignId ?? null,
      merged.dueDate ?? null, merged.priority, merged.status, istIso(now), now, completedAt, ws, id],
  );
  audit({ ws, actor: 'human', action: 'update_task', entity: 'task', entityId: id, payload: patch });
  return { ok: true, task: get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])! };
}

export function deleteTask(ws: string, id: string): { ok: boolean; message: string } {
  assertWritable(ws);
  const r = run('DELETE FROM tasks WHERE ws = ? AND id = ?', [ws, id]);
  if (r.changes === 0) return { ok: false, message: `Task ${id} not found.` };
  audit({ ws, actor: 'human', action: 'delete_task', entity: 'task', entityId: id });
  return { ok: true, message: `Task ${id} deleted.` };
}

// ------------------------------------------------------- budget transfers

export interface TransferResult {
  id: string;
  simulation: TransferSimulation;
  created: boolean;
}

export function executeApprovedTransfer(token: string): TransferResult {
  const a = getApproval(token);
  if (!a) throw new ApprovalError('Unknown or expired approval token.', 'unknown_token');
  if (a.kind !== 'budget_transfer') throw new ApprovalError(`Token is for "${a.kind}", not a budget transfer.`, 'wrong_kind');
  if (a.status === 'rejected') throw new ApprovalError('This recommendation was dismissed.', 'rejected');

  const payload = JSON.parse(a.payload) as { asOf: string; fromCampaignId: string; toCampaignId: string; amountInr: number };

  if (a.status === 'consumed') {
    const existing = get<{ id: string }>('SELECT id FROM budget_transfers WHERE id = ?', [a.result_ref]);
    if (!existing) throw new ApprovalError('Token already used but the transfer is missing.', 'inconsistent');
    return { id: existing.id, simulation: simulateTransfer({ ws: a.ws, ...payload }), created: false };
  }

  assertWritable(a.ws);

  // Reject stale proposals: the ledger must not have moved since the proposal.
  const liveHash = budgetStateHash(a.ws, payload.asOf);
  if (a.state_hash && a.state_hash !== liveHash) {
    run(`UPDATE approvals SET status='expired' WHERE token = ?`, [token]);
    audit({ ws: a.ws, actor: 'human', action: 'budget_transfer', entity: 'budget', outcome: 'stale_state', approvalToken: token, payload });
    throw new ApprovalError(
      'The budget changed after this proposal was made, so it was not applied. Re-run the simulation on current numbers.',
      'stale_state',
    );
  }

  const sim = simulateTransfer({ ws: a.ws, ...payload });
  if (!sim.valid) {
    audit({ ws: a.ws, actor: 'human', action: 'budget_transfer', entity: 'budget', outcome: 'invalid', approvalToken: token, payload: sim.errors });
    throw new ApprovalError(sim.errors.join(' '), 'invalid_transfer');
  }

  return tx(() => {
    const fresh = get<ApprovalRecord>(`SELECT * FROM approvals WHERE token = ? AND status='pending'`, [token]);
    if (!fresh) {
      const existing = get<{ id: string }>(
        'SELECT id FROM budget_transfers WHERE approval_token = ? ORDER BY created_ms DESC LIMIT 1', [token],
      );
      if (existing) return { id: existing.id, simulation: sim, created: false };
      throw new ApprovalError('Approval token is no longer pending.', 'not_pending');
    }
    const id = `BT-${randomUUID().slice(0, 8).toUpperCase()}`;
    const now = Date.now();
    run(
      `INSERT INTO budget_transfers (id,ws,from_campaign_id,to_campaign_id,amount_inr,rationale,
        marginal_cpa_from,marginal_cpa_to,projected_delta_attendees,status,origin,approval_token,created_at,created_ms)
       VALUES (?,?,?,?,?,?,?,?,?, 'executed','copilot',?,?,?)`,
      [id, a.ws, payload.fromCampaignId, payload.toCampaignId, payload.amountInr,
        sim.formula, sim.fromMarginalCpaInr, sim.toMarginalCpaInr, sim.projectedDeltaAttendees,
        token, istIso(now), now],
    );
    // Move only unspent, uncommitted allocation. The ceiling is untouched.
    run('UPDATE campaigns SET allocated_inr = allocated_inr - ? WHERE ws = ? AND campaign_id = ?',
      [payload.amountInr, a.ws, payload.fromCampaignId]);
    run('UPDATE campaigns SET allocated_inr = allocated_inr + ? WHERE ws = ? AND campaign_id = ?',
      [payload.amountInr, a.ws, payload.toCampaignId]);
    run(`UPDATE approvals SET status='consumed', result_ref=?, consumed_ms=? WHERE token = ?`, [id, now, token]);
    audit({
      ws: a.ws, actor: 'human (confirmed copilot proposal)', action: 'budget_transfer', entity: 'budget',
      entityId: id, approvalToken: token,
      payload: { ...payload, projectedDeltaAttendees: sim.projectedDeltaAttendees },
    });
    return { id, simulation: sim, created: true };
  });
}

export function listTransfers(ws: string, limit = 50) {
  return all('SELECT * FROM budget_transfers WHERE ws = ? ORDER BY created_ms DESC LIMIT ?', [ws, limit]);
}

// ------------------------------------------------------------- campaigns

export interface CampaignPatch {
  campaignName?: string;
  channel?: string;
  ownerId?: string | null;
  status?: 'planned' | 'active' | 'paused' | 'completed' | 'stopped';
  allocatedInr?: number;
  committedInr?: number;
  goalProspects?: number | null;
  goalRegistrations?: number | null;
  goalAttendees?: number | null;
  plannedStart?: string | null;
  plannedEnd?: string | null;
  notes?: string | null;
}

export function upsertCampaign(
  ws: string,
  campaignId: string | null,
  patch: CampaignPatch,
): { ok: true; campaignId: string } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const errors: string[] = [];
  if (patch.allocatedInr !== undefined && (!Number.isInteger(patch.allocatedInr) || patch.allocatedInr < 0)) {
    errors.push('Allocated budget must be a whole number of rupees and cannot be negative.');
  }
  if (patch.committedInr !== undefined && (!Number.isInteger(patch.committedInr) || patch.committedInr < 0)) {
    errors.push('Committed budget must be a whole number of rupees and cannot be negative.');
  }
  if (patch.ownerId) {
    const o = get('SELECT 1 FROM owners WHERE ws = ? AND owner_id = ?', [ws, patch.ownerId]);
    if (!o) errors.push(`Owner ${patch.ownerId} is not on the team for this workspace.`);
  }
  for (const [k, v] of [['plannedStart', patch.plannedStart], ['plannedEnd', patch.plannedEnd]] as const) {
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push(`${k} must be YYYY-MM-DD.`);
  }
  if (patch.plannedStart && patch.plannedEnd && patch.plannedStart > patch.plannedEnd) {
    errors.push('Planned start must not be after planned end.');
  }

  const existing = campaignId
    ? get<{ campaign_id: string; allocated_inr: number; committed_inr: number }>(
        'SELECT campaign_id, allocated_inr, committed_inr FROM campaigns WHERE ws = ? AND campaign_id = ?',
        [ws, campaignId],
      )
    : undefined;
  if (campaignId && !existing) errors.push(`Campaign ${campaignId} does not exist in this workspace.`);

  // Allocation must still cover what has already been spent and committed.
  if (existing && patch.allocatedInr !== undefined) {
    const spent = get<{ n: number }>(
      'SELECT COALESCE(SUM(marketing_spend_inr),0) AS n FROM campaign_daily WHERE ws = ? AND campaign_id = ?',
      [ws, campaignId],
    )?.n ?? 0;
    const committed = patch.committedInr ?? existing.committed_inr;
    if (patch.allocatedInr < spent + committed) {
      errors.push(
        `Allocation of INR ${patch.allocatedInr.toLocaleString('en-IN')} is below the INR ${(spent + committed).toLocaleString('en-IN')} already spent plus committed on this line.`,
      );
    }
  }
  if (errors.length) return { ok: false, errors };

  const ownerName = patch.ownerId
    ? (get<{ owner_name: string }>('SELECT owner_name FROM owners WHERE ws = ? AND owner_id = ?', [ws, patch.ownerId])?.owner_name ?? null)
    : undefined;

  if (existing) {
    const sets: string[] = [];
    const params: unknown[] = [];
    const add = (col: string, value: unknown) => { sets.push(`${col} = ?`); params.push(value); };
    if (patch.campaignName !== undefined) add('campaign_name', patch.campaignName);
    if (patch.channel !== undefined) add('channel', patch.channel);
    if (patch.ownerId !== undefined) { add('owner_id', patch.ownerId); add('owner_name', ownerName ?? null); }
    if (patch.status !== undefined) add('status', patch.status);
    if (patch.allocatedInr !== undefined) add('allocated_inr', patch.allocatedInr);
    if (patch.committedInr !== undefined) add('committed_inr', patch.committedInr);
    if (patch.goalProspects !== undefined) add('goal_prospects', patch.goalProspects);
    if (patch.goalRegistrations !== undefined) add('goal_registrations', patch.goalRegistrations);
    if (patch.goalAttendees !== undefined) add('goal_attendees', patch.goalAttendees);
    if (patch.notes !== undefined) add('notes', patch.notes);
    if (patch.plannedStart !== undefined && patch.plannedStart) {
      add('planned_start_at', istIso(startOfDayMs(patch.plannedStart) + 9 * 3_600_000));
      add('planned_start_ms', startOfDayMs(patch.plannedStart) + 9 * 3_600_000);
    }
    if (patch.plannedEnd !== undefined && patch.plannedEnd) {
      add('planned_end_at', istIso(startOfDayMs(patch.plannedEnd) + 20 * 3_600_000));
      add('planned_end_ms', startOfDayMs(patch.plannedEnd) + 20 * 3_600_000);
    }
    if (sets.length === 0) return { ok: true, campaignId: existing.campaign_id };
    params.push(ws, campaignId);
    run(`UPDATE campaigns SET ${sets.join(', ')} WHERE ws = ? AND campaign_id = ?`, params);
    audit({ ws, actor: 'human', action: 'update_campaign', entity: 'campaign', entityId: campaignId!, payload: patch });
    return { ok: true, campaignId: campaignId! };
  }

  // New campaign
  if (!patch.campaignName) return { ok: false, errors: ['A new campaign needs a name.'] };
  const seqRow = get<{ n: number }>('SELECT count(*) AS n FROM campaigns WHERE ws = ?', [ws])!;
  const newId = `N${String(seqRow.n + 1).padStart(2, '0')}`;
  const now = Date.now();
  run(
    `INSERT INTO campaigns (ws,campaign_id,campaign_name,channel,target_audience,objective,owner_id,
      owner_name,status,created_at,created_ms,planned_start_at,planned_start_ms,planned_end_at,
      planned_end_ms,allocated_inr,committed_inr,goal_prospects,goal_registrations,goal_attendees,bet_key,notes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)`,
    [
      ws, newId, patch.campaignName, patch.channel ?? 'other', null, null,
      patch.ownerId ?? null, ownerName ?? null, patch.status ?? 'planned',
      istIso(now), now,
      patch.plannedStart ? istIso(startOfDayMs(patch.plannedStart) + 9 * 3_600_000) : null,
      patch.plannedStart ? startOfDayMs(patch.plannedStart) + 9 * 3_600_000 : null,
      patch.plannedEnd ? istIso(startOfDayMs(patch.plannedEnd) + 20 * 3_600_000) : null,
      patch.plannedEnd ? startOfDayMs(patch.plannedEnd) + 20 * 3_600_000 : null,
      patch.allocatedInr ?? 0, patch.committedInr ?? 0,
      patch.goalProspects ?? null, patch.goalRegistrations ?? null, patch.goalAttendees ?? null,
      patch.notes ?? null,
    ],
  );
  audit({ ws, actor: 'human', action: 'create_campaign', entity: 'campaign', entityId: newId, payload: patch });
  return { ok: true, campaignId: newId };
}

// ---------------------------------------------- sandbox record mutations

/**
 * Editable underlying records. These exist so an evaluator can change the data
 * and watch every analytic - and the copilot - move with it.
 */

export function addDailyMetric(ws: string, row: {
  activityId?: string;
  campaignId: string;
  date: string;
  impressions?: number;
  clicks?: number;
  reportedReach?: number;
  landingSessions?: number;
  registrationStarts?: number;
  spendInr?: number;
  platform?: string;
  allowDuplicateId?: boolean;
}): { ok: true; activityId: string; duplicate: boolean } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) errors.push('Date must be YYYY-MM-DD.');
  const camp = get('SELECT 1 FROM campaigns WHERE ws = ? AND campaign_id = ?', [ws, row.campaignId]);
  if (!camp) errors.push(`Campaign ${row.campaignId} does not exist in this workspace (referential integrity).`);
  for (const [k, v] of Object.entries(row)) {
    if (['impressions', 'clicks', 'reportedReach', 'landingSessions', 'registrationStarts'].includes(k)
        && v !== undefined && (typeof v !== 'number' || v < 0 || !Number.isInteger(v))) {
      errors.push(`${k} must be a non-negative whole number (platform event counts cannot be negative).`);
    }
  }
  if (row.spendInr !== undefined && !Number.isInteger(row.spendInr)) {
    errors.push('Spend must be a whole number of rupees (negative values are allowed - they are vendor credits).');
  }
  if (errors.length) return { ok: false, errors };

  const activityId = row.activityId ?? `AD-${row.campaignId}-${row.date.replace(/-/g, '')}-${randomUUID().slice(0, 4)}`;
  const dup = get('SELECT 1 FROM campaign_daily WHERE ws = ? AND activity_id = ?', [ws, activityId]);
  if (dup) {
    // Exact duplicate activity_id: an import retry. Counts once.
    audit({ ws, actor: 'human', action: 'add_daily_metric', entity: 'campaign_daily', entityId: activityId,
      outcome: 'duplicate_ignored', payload: row });
    run(`INSERT INTO data_quality (ws,table_name,issue_type,id_value,severity,detail,detected_at)
         VALUES (?,?,?,?,?,?,?)`,
      [ws, 'campaign_daily', 'duplicate_id', activityId, 'info',
        'Duplicate activity_id submitted after the original import. Ignored so the metric is not double counted.',
        istIso(Date.now())]);
    return { ok: true, activityId, duplicate: true };
  }

  run(
    `INSERT INTO campaign_daily (ws,activity_id,campaign_id,owner_id,activity_date,activity_ms,impressions,
      clicks,reported_reach,landing_page_sessions,registration_starts,marketing_spend_inr,platform)
     VALUES (?,?,?,(SELECT owner_id FROM campaigns WHERE ws=? AND campaign_id=?),?,?,?,?,?,?,?,?,?)`,
    [ws, activityId, row.campaignId, ws, row.campaignId, row.date, startOfDayMs(row.date),
      row.impressions ?? 0, row.clicks ?? 0, row.reportedReach ?? 0, row.landingSessions ?? 0,
      row.registrationStarts ?? 0, row.spendInr ?? 0, row.platform ?? 'manual entry'],
  );
  audit({ ws, actor: 'human', action: 'add_daily_metric', entity: 'campaign_daily', entityId: activityId, payload: row });
  return { ok: true, activityId, duplicate: false };
}

export function addCheckin(ws: string, row: {
  eventId?: string;
  personId: string;
  date: string;
  result?: 'admitted' | 'denied' | 'pending';
  verification?: 'verified' | 'unverified';
  source?: 'scanner' | 'manual';
}): { ok: true; eventId: string; duplicate: boolean } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) errors.push('Date must be YYYY-MM-DD.');
  const person = get<{ person_type: string }>(
    'SELECT person_type FROM people WHERE ws = ? AND person_id = ?', [ws, row.personId],
  );
  if (!person) errors.push(`Person ${row.personId} does not exist in this workspace (referential integrity).`);
  if (errors.length) return { ok: false, errors };

  const eventId = row.eventId ?? `CHK-${randomUUID().slice(0, 8).toUpperCase()}`;
  const dup = get('SELECT 1 FROM checkins WHERE ws = ? AND event_id = ?', [ws, eventId]);
  if (dup) {
    audit({ ws, actor: 'human', action: 'add_checkin', entity: 'checkins', entityId: eventId,
      outcome: 'duplicate_ignored', payload: row });
    run(`INSERT INTO data_quality (ws,table_name,issue_type,id_value,severity,detail,detected_at)
         VALUES (?,?,?,?,?,?,?)`,
      [ws, 'checkins', 'duplicate_id', eventId, 'info',
        'Duplicate event_id submitted. Counted once - attendance is unchanged.', istIso(Date.now())]);
    return { ok: true, eventId, duplicate: true };
  }

  const reg = get<{ registration_id: string; campaign_id: string | null; owner_id: string | null }>(
    'SELECT registration_id, campaign_id, owner_id FROM registrations WHERE ws = ? AND person_id = ? ORDER BY registered_ms LIMIT 1',
    [ws, row.personId],
  );
  const ms = startOfDayMs(row.date) + 12 * 3_600_000 + Math.floor(Math.random() * 3_600_000);
  run(
    `INSERT INTO checkins (ws,event_id,person_id,registration_id,campaign_id,owner_id,occurred_at,
      occurred_ms,result,verification,source) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [ws, eventId, row.personId, reg?.registration_id ?? null, reg?.campaign_id ?? null,
      reg?.owner_id ?? null, istIso(ms), ms,
      row.result ?? 'admitted', row.verification ?? 'verified', row.source ?? 'manual'],
  );
  audit({ ws, actor: 'human', action: 'add_checkin', entity: 'checkins', entityId: eventId, payload: row });
  return { ok: true, eventId, duplicate: false };
}

export function addRegistrationStatus(ws: string, row: {
  registrationId: string;
  status: 'interested' | 'confirmed' | 'cancelled' | 'waitlisted';
  effectiveDate: string;
}): { ok: true; historyId: string } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.effectiveDate)) errors.push('Effective date must be YYYY-MM-DD.');
  const reg = get<{ person_id: string; campaign_id: string | null; owner_id: string | null }>(
    'SELECT person_id, campaign_id, owner_id FROM registrations WHERE ws = ? AND registration_id = ?',
    [ws, row.registrationId],
  );
  if (!reg) errors.push(`Registration ${row.registrationId} does not exist in this workspace.`);
  if (!['interested', 'confirmed', 'cancelled', 'waitlisted'].includes(row.status)) {
    errors.push('Status must be interested, confirmed, cancelled or waitlisted.');
  }
  if (errors.length) return { ok: false, errors };

  const historyId = `RH-${randomUUID().slice(0, 8).toUpperCase()}`;
  const ms = startOfDayMs(row.effectiveDate) + 10 * 3_600_000;
  run(
    `INSERT INTO registration_history (ws,history_id,registration_id,person_id,campaign_id,owner_id,
      effective_at,effective_ms,status) VALUES (?,?,?,?,?,?,?,?,?)`,
    [ws, historyId, row.registrationId, reg!.person_id, reg!.campaign_id, reg!.owner_id,
      istIso(ms), ms, row.status],
  );
  audit({ ws, actor: 'human', action: 'add_registration_status', entity: 'registration_history', entityId: historyId, payload: row });
  return { ok: true, historyId };
}

export function addPersonAndRegistration(ws: string, row: {
  personName: string;
  personType?: 'external' | 'internal' | 'staff' | 'test';
  campaignId: string;
  firstSeenDate: string;
  register?: boolean;
}): { ok: true; personId: string; registrationId: string | null } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const errors: string[] = [];
  if (!row.personName?.trim()) errors.push('Person name is required (a display label; it does not have to be unique).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.firstSeenDate)) errors.push('First seen date must be YYYY-MM-DD.');
  const camp = get<{ owner_id: string | null }>(
    'SELECT owner_id FROM campaigns WHERE ws = ? AND campaign_id = ?', [ws, row.campaignId],
  );
  if (!camp) errors.push(`Campaign ${row.campaignId} does not exist in this workspace.`);
  if (errors.length) return { ok: false, errors };

  const personId = `M${randomUUID().slice(0, 6).toUpperCase()}`;
  const ms = startOfDayMs(row.firstSeenDate) + 10 * 3_600_000;
  return tx(() => {
    run(
      `INSERT INTO people (ws,person_id,person_name,person_type,first_seen_at,first_seen_ms,
        first_touch_source,first_campaign_id,owner_id) VALUES (?,?,?,?,?,?,?,?,?)`,
      [ws, personId, row.personName.trim(), row.personType ?? 'external', istIso(ms), ms,
        'campaign', row.campaignId, camp!.owner_id],
    );
    let registrationId: string | null = null;
    if (row.register !== false) {
      registrationId = `R-${randomUUID().slice(0, 8).toUpperCase()}`;
      run(
        `INSERT INTO registrations (ws,registration_id,person_id,campaign_id,owner_id,registered_at,registered_ms)
         VALUES (?,?,?,?,?,?,?)`,
        [ws, registrationId, personId, row.campaignId, camp!.owner_id, istIso(ms + 3_600_000), ms + 3_600_000],
      );
      const hid = `RH-${randomUUID().slice(0, 8).toUpperCase()}`;
      run(
        `INSERT INTO registration_history (ws,history_id,registration_id,person_id,campaign_id,owner_id,
          effective_at,effective_ms,status) VALUES (?,?,?,?,?,?,?,?,?)`,
        [ws, hid, registrationId, personId, row.campaignId, camp!.owner_id,
          istIso(ms + 3_600_000), ms + 3_600_000, 'interested'],
      );
    }
    audit({ ws, actor: 'human', action: 'add_person', entity: 'people', entityId: personId, payload: row });
    return { ok: true as const, personId, registrationId };
  });
}

// ------------------------------------------------------- experiments

export function recordExperimentDecision(
  ws: string,
  experimentId: string,
  decision: 'scale' | 'modify' | 'stop',
  rationale: string,
): { ok: true } | { ok: false; errors: string[] } {
  assertWritable(ws);
  const exp = get('SELECT 1 FROM experiments WHERE ws = ? AND id = ?', [ws, experimentId]);
  if (!exp) return { ok: false, errors: [`Experiment ${experimentId} not found in this workspace.`] };
  if (!rationale?.trim()) return { ok: false, errors: ['A decision needs a written rationale - the threshold alone is not a reason.'] };
  run(
    `UPDATE experiments SET decision = ?, decision_rationale = ?, status = 'decided', updated_ms = ?
      WHERE ws = ? AND id = ?`,
    [decision, rationale.trim(), Date.now(), ws, experimentId],
  );
  audit({ ws, actor: 'human', action: 'experiment_decision', entity: 'experiment', entityId: experimentId,
    payload: { decision, rationale } });
  return { ok: true };
}

// ------------------------------------------------------------- reset

/** Restores the sandbox from the immutable baseline. Baseline is untouched. */
export function resetSandbox(): { ok: boolean; message: string; counts: Record<string, number> } {
  const ws = WS.sandbox;
  const w = getWorkspace(ws);
  if (!w.resettable) return { ok: false, message: 'This workspace is not resettable.', counts: {} };

  const tables = ['targets', 'campaigns', 'campaign_daily', 'people', 'interactions',
    'registrations', 'registration_history', 'checkins'] as const;
  const counts: Record<string, number> = {};

  tx(() => {
    for (const t of tables) {
      run(`DELETE FROM ${t} WHERE ws = ?`, [ws]);
      // Copy every column except ws from the baseline.
      const cols = all<{ name: string }>(`SELECT name FROM pragma_table_info('${t}')`).map((c) => c.name);
      const others = cols.filter((c) => c !== 'ws');
      run(
        `INSERT INTO ${t} (ws, ${others.join(',')})
         SELECT ?, ${others.join(',')} FROM ${t} WHERE ws = ?`,
        [ws, WS.baseline],
      );
      counts[t] = get<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE ws = ?`, [ws])!.n;
    }
    run('DELETE FROM data_quality WHERE ws = ? AND issue_type = ?', [ws, 'duplicate_id']);
    audit({ ws, actor: 'human', action: 'reset_sandbox', entity: 'workspace', entityId: ws, payload: counts });
  });
  db().exec('ANALYZE');
  return { ok: true, message: 'Sandbox restored from the immutable 2025 baseline.', counts };
}

/** Confirms the baseline really is write-protected (used by the UI and tests). */
export function baselineIsProtected(): { protected: boolean; detail: string } {
  try {
    assertWritable(WS.baseline);
    return { protected: false, detail: 'Application guard did not reject a baseline write.' };
  } catch (err) {
    if (err instanceof ImmutableWorkspaceError) {
      return { protected: true, detail: 'Application guard rejects baseline writes; database triggers abort them as a second layer.' };
    }
    throw err;
  }
}
