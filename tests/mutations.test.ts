/**
 * Mutation tests with known expected deltas, plus the immutability, approval
 * and persistence guarantees. These are the tests that matter if an evaluator
 * changes the data and asks the product to respond.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  coreMetrics, countUniqueVerifiedVisitors, netSpend, statusCounts,
  countRegisteredExternalPeople,
} from '@/lib/metrics/engine';
import { budgetLedger, simulateTransfer } from '@/lib/metrics/budget';
import {
  addCheckin, addDailyMetric, addRegistrationStatus, createApproval, executeApprovedTask,
  executeApprovedTransfer, rejectApproval, listTasks, resetSandbox, baselineIsProtected,
  createTask, updateTask, budgetStateHash, ApprovalError, listAudit, upsertCampaign,
} from '@/lib/actions';
import { WS } from '@/lib/workspaces';
import { all, get, scalar, db, closeDb, ImmutableWorkspaceError } from '@/db/client';

const BASE = WS.baseline;
const SAND = WS.sandbox;
const PLAN = WS.plan;
const FINAL = '2025-04-20';

beforeAll(() => {
  resetSandbox();
});
afterAll(() => {
  resetSandbox();
});

describe('baseline immutability', () => {
  it('rejects writes through the application guard', () => {
    const p = baselineIsProtected();
    expect(p.protected).toBe(true);
    expect(() => addCheckin(BASE, { personId: 'E0001', date: '2025-04-12' }))
      .toThrow(ImmutableWorkspaceError);
  });

  it('aborts a direct SQL write with a database trigger', () => {
    // Bypassing the application guard entirely still fails.
    expect(() =>
      db().prepare(
        `INSERT INTO checkins (ws,event_id,person_id,occurred_at,occurred_ms,result,verification,source)
         VALUES ('baseline_2025','TRIGGER-TEST','E0001','2025-04-12T12:00:00+05:30',1,'admitted','verified','manual')`,
      ).run(),
    ).toThrow(/immutable/i);
  });

  it('leaves baseline counts unchanged after sandbox mutation attempts', () => {
    const before = coreMetrics({ ws: BASE, asOf: FINAL });
    addCheckin(SAND, { personId: 'E0001', date: '2025-04-13', eventId: 'SANDBOX-ONLY-1' });
    const after = coreMetrics({ ws: BASE, asOf: FINAL });
    expect(after.uniqueVerifiedVisitors).toBe(before.uniqueVerifiedVisitors);
    expect(after.netSpendInr).toBe(before.netSpendInr);
    resetSandbox();
  });
});

describe('check-in mutations with known deltas', () => {
  /** A registered external person with no verified admission anywhere. */
  function unvisitedRegisteredPerson(): string {
    const row = get<{ person_id: string }>(
      `SELECT r.person_id FROM registrations r
         JOIN people p ON p.ws = r.ws AND p.person_id = r.person_id
        WHERE r.ws = ? AND p.person_type = 'external'
          AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.ws = r.ws AND c.person_id = r.person_id
                            AND c.result='admitted' AND c.verification='verified')
        ORDER BY r.registration_id LIMIT 1`,
      [SAND],
    );
    expect(row, 'a registered non-attendee must exist in the sandbox').toBeDefined();
    return row!.person_id;
  }

  it('adding an EXACT duplicate check-in changes nothing', () => {
    const existing = get<{ event_id: string; person_id: string }>(
      `SELECT event_id, person_id FROM checkins WHERE ws = ? AND result='admitted' AND verification='verified'
        ORDER BY event_id LIMIT 1`,
      [SAND],
    )!;
    const before = countUniqueVerifiedVisitors(SAND, FINAL);
    const rowsBefore = scalar<number>('SELECT count(*) AS n FROM checkins WHERE ws = ?', [SAND]);

    const res = addCheckin(SAND, { eventId: existing.event_id, personId: existing.person_id, date: '2025-04-13' });
    expect(res.ok).toBe(true);
    expect((res as { duplicate: boolean }).duplicate).toBe(true);

    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before);
    expect(scalar<number>('SELECT count(*) AS n FROM checkins WHERE ws = ?', [SAND])).toBe(rowsBefore);
  });

  it('a NEW verified admission for a previously unvisited external person is +1', () => {
    const personId = unvisitedRegisteredPerson();
    const before = countUniqueVerifiedVisitors(SAND, FINAL);
    const res = addCheckin(SAND, { personId, date: '2025-04-13', result: 'admitted', verification: 'verified' });
    expect(res.ok).toBe(true);
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before + 1);
    resetSandbox();
  });

  it('a SECOND verified admission for the same person is +0', () => {
    const personId = unvisitedRegisteredPerson();
    addCheckin(SAND, { personId, date: '2025-04-12' });
    const after1 = countUniqueVerifiedVisitors(SAND, FINAL);
    addCheckin(SAND, { personId, date: '2025-04-13' }); // different day, same person
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(after1);
    resetSandbox();
  });

  it('denied and unverified admissions are +0', () => {
    const before = countUniqueVerifiedVisitors(SAND, FINAL);
    const p1 = unvisitedRegisteredPerson();
    addCheckin(SAND, { personId: p1, date: '2025-04-13', result: 'denied', verification: 'unverified' });
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before);

    addCheckin(SAND, { personId: p1, date: '2025-04-13', result: 'pending', verification: 'unverified' });
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before);

    addCheckin(SAND, { personId: p1, date: '2025-04-13', result: 'admitted', verification: 'unverified' });
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before);

    // Only admitted AND verified moves the number.
    addCheckin(SAND, { personId: p1, date: '2025-04-13', result: 'admitted', verification: 'verified' });
    expect(countUniqueVerifiedVisitors(SAND, FINAL)).toBe(before + 1);
    resetSandbox();
  });

  it('a new admission only affects dates at or after its timestamp', () => {
    const personId = unvisitedRegisteredPerson();
    const beforeEarly = countUniqueVerifiedVisitors(SAND, '2025-04-12');
    const beforeLate = countUniqueVerifiedVisitors(SAND, '2025-04-13');
    addCheckin(SAND, { personId, date: '2025-04-13' });
    expect(countUniqueVerifiedVisitors(SAND, '2025-04-12'), 'earlier snapshot unchanged').toBe(beforeEarly);
    expect(countUniqueVerifiedVisitors(SAND, '2025-04-13')).toBe(beforeLate + 1);
    resetSandbox();
  });

  it('rejects a check-in for a person that does not exist', () => {
    const res = addCheckin(SAND, { personId: 'NOPE-999', date: '2025-04-13' });
    expect(res.ok).toBe(false);
    expect((res as { errors: string[] }).errors.join(' ')).toMatch(/referential integrity/i);
  });
});

describe('spend mutations', () => {
  it('a negative posting of -1000 reduces spend from its posting date and changes CPA', () => {
    const beforeSpend = netSpend(SAND, FINAL);
    const beforeCpa = coreMetrics({ ws: SAND, asOf: FINAL }).costPerVerifiedVisitorInr!;

    const res = addDailyMetric(SAND, {
      campaignId: 'C01', date: '2025-04-18', spendInr: -1000, platform: 'marketing ledger adjustment',
    });
    expect(res.ok).toBe(true);

    expect(netSpend(SAND, FINAL)).toBe(beforeSpend - 1000);
    // Not retroactive: a posting on 18 Apr does not change the 13 Apr snapshot.
    expect(netSpend(SAND, '2025-04-13')).toBe(276500);

    const afterCpa = coreMetrics({ ws: SAND, asOf: FINAL }).costPerVerifiedVisitorInr!;
    expect(afterCpa).toBeLessThan(beforeCpa);
    // The engine rounds money metrics to 4 decimal places.
    expect(afterCpa).toBeCloseTo((beforeSpend - 1000) / 2050, 3);
    resetSandbox();
  });

  it('counts a duplicate activity_id once', () => {
    const before = netSpend(SAND, FINAL);
    const existing = get<{ activity_id: string; campaign_id: string; activity_date: string }>(
      'SELECT activity_id, campaign_id, activity_date FROM campaign_daily WHERE ws = ? LIMIT 1', [SAND],
    )!;
    const res = addDailyMetric(SAND, {
      activityId: existing.activity_id, campaignId: existing.campaign_id,
      date: existing.activity_date, spendInr: 99999,
    });
    expect((res as { duplicate: boolean }).duplicate).toBe(true);
    expect(netSpend(SAND, FINAL)).toBe(before);
    resetSandbox();
  });

  it('rejects a daily row for an unknown campaign', () => {
    const res = addDailyMetric(SAND, { campaignId: 'ZZZ', date: '2025-04-01', spendInr: 100 });
    expect(res.ok).toBe(false);
    expect((res as { errors: string[] }).errors.join(' ')).toMatch(/does not exist/);
  });
});

describe('registration status mutations', () => {
  it('a status change moves the confirmed count without adding a registrant', () => {
    const beforeStatus = statusCounts(SAND, FINAL);
    const beforeRegistrants = countRegisteredExternalPeople(SAND, FINAL);

    // Take a registration whose latest status is cancelled and reconfirm it.
    const reg = get<{ registration_id: string }>(
      `WITH latest AS (
         SELECT registration_id, status FROM (
           SELECT registration_id, status,
                  ROW_NUMBER() OVER (PARTITION BY registration_id ORDER BY effective_ms DESC, history_id DESC) rn
             FROM registration_history WHERE ws = ?
         ) WHERE rn = 1)
       SELECT registration_id FROM latest WHERE status = 'cancelled' ORDER BY registration_id LIMIT 1`,
      [SAND],
    )!;
    const res = addRegistrationStatus(SAND, {
      registrationId: reg.registration_id, status: 'confirmed', effectiveDate: '2025-04-19',
    });
    expect(res.ok).toBe(true);

    const afterStatus = statusCounts(SAND, FINAL);
    expect(afterStatus.confirmed).toBe(beforeStatus.confirmed + 1);
    expect(afterStatus.cancelled).toBe(beforeStatus.cancelled - 1);
    expect(afterStatus.total).toBe(beforeStatus.total);
    expect(countRegisteredExternalPeople(SAND, FINAL), 'registrant count unchanged').toBe(beforeRegistrants);

    // And it is not retroactive.
    expect(statusCounts(SAND, '2025-04-18').confirmed).toBe(statusCounts(BASE, '2025-04-18').confirmed);
    resetSandbox();
  });

  it('rejects an unknown registration', () => {
    const res = addRegistrationStatus(SAND, { registrationId: 'R-NOPE', status: 'confirmed', effectiveDate: '2025-04-19' });
    expect(res.ok).toBe(false);
  });
});

describe('sandbox reset and baseline parity', () => {
  it('restores every source table to the baseline figures', () => {
    addCheckin(SAND, { personId: 'E0001', date: '2025-04-13', eventId: 'RESET-TEST' });
    addDailyMetric(SAND, { campaignId: 'C01', date: '2025-04-19', spendInr: 5000 });
    const dirty = coreMetrics({ ws: SAND, asOf: FINAL });
    const baseline = coreMetrics({ ws: BASE, asOf: FINAL });
    expect(dirty.netSpendInr).not.toBe(baseline.netSpendInr);

    const r = resetSandbox();
    expect(r.ok).toBe(true);

    const clean = coreMetrics({ ws: SAND, asOf: FINAL });
    expect(clean.externalPeople).toBe(baseline.externalPeople);
    expect(clean.registeredExternalPeople).toBe(baseline.registeredExternalPeople);
    expect(clean.confirmedExternalPeople).toBe(baseline.confirmedExternalPeople);
    expect(clean.uniqueVerifiedVisitors).toBe(baseline.uniqueVerifiedVisitors);
    expect(clean.netSpendInr).toBe(baseline.netSpendInr);
    expect(scalar<number>('SELECT count(*) AS n FROM checkins WHERE ws = ? AND event_id = ?', [SAND, 'RESET-TEST'])).toBe(0);
  });
});

describe('approval workflow', () => {
  const taskPayload = {
    title: 'Reconfirm the cancelled-then-confirmed cohort before D-7',
    description: 'From the recovery segment review.',
    campaignId: 'C01',
    priority: 'high' as const,
    dueDate: '2025-04-10',
    evidence: { metric: 'confirmed', value: 2500 },
  };

  it('creates NO task until the approval is executed', () => {
    const before = listTasks(SAND).length;
    const approval = createApproval(SAND, 'create_task', taskPayload);
    expect(approval.status).toBe('pending');
    expect(listTasks(SAND).length, 'proposing must not write a task').toBe(before);
  });

  it('creates exactly one task on approval, and stays at one when clicked twice', () => {
    const before = listTasks(SAND).length;
    const approval = createApproval(SAND, 'create_task', taskPayload);

    const first = executeApprovedTask(approval.token);
    expect(first.created).toBe(true);
    expect(listTasks(SAND).length).toBe(before + 1);

    const second = executeApprovedTask(approval.token); // double click
    expect(second.created).toBe(false);
    expect(second.task.id).toBe(first.task.id);
    expect(listTasks(SAND).length, 'idempotent: still one task').toBe(before + 1);
  });

  it('writes a task that survives closing and reopening the database', () => {
    const approval = createApproval(SAND, 'create_task', { ...taskPayload, title: 'Persistence check task' });
    const { task } = executeApprovedTask(approval.token);
    closeDb(); // simulates a process restart
    const reloaded = get<{ id: string; title: string }>('SELECT id, title FROM tasks WHERE id = ?', [task.id]);
    expect(reloaded?.title).toBe('Persistence check task');
  });

  it('refuses a dismissed recommendation', () => {
    const approval = createApproval(SAND, 'create_task', taskPayload);
    const r = rejectApproval(approval.token);
    expect(r.ok).toBe(true);
    expect(() => executeApprovedTask(approval.token)).toThrow(ApprovalError);
  });

  it('refuses an unknown token and a token of the wrong kind', () => {
    expect(() => executeApprovedTask('apr_does-not-exist')).toThrow(/Unknown or expired/);
    const t = createApproval(SAND, 'budget_transfer', { asOf: FINAL, fromCampaignId: 'C01', toCampaignId: 'C02', amountInr: 100 });
    expect(() => executeApprovedTask(t.token)).toThrow(/not a task/);
  });

  it('validates the payload before writing', () => {
    const bad = createApproval(SAND, 'create_task', { title: '', campaignId: 'C01' });
    expect(() => executeApprovedTask(bad.token)).toThrow(/needs a title/);
    const badCampaign = createApproval(SAND, 'create_task', { title: 'x', campaignId: 'NOT-A-CAMPAIGN' });
    expect(() => executeApprovedTask(badCampaign.token)).toThrow(/does not exist/);
  });

  it('logs the proposal and the confirmation separately in the audit trail', () => {
    const approval = createApproval(SAND, 'create_task', { ...taskPayload, title: 'Audit trail task' });
    executeApprovedTask(approval.token);
    const log = listAudit(SAND, 50);
    const proposal = log.find((e) => e.action === 'propose' && e.entity_id === approval.token);
    const creation = log.find((e) => e.action === 'create_task' && e.approval_token === approval.token);
    expect(proposal).toBeDefined();
    expect(creation).toBeDefined();
    expect(creation!.actor).toMatch(/confirmed copilot proposal/);
  });
});

describe('task editing', () => {
  it('moves status and records completion, rejecting invalid references', () => {
    const created = createTask({ ws: SAND, title: 'Editable task', priority: 'low' });
    expect(created.ok).toBe(true);
    const id = (created as { task: { id: string } }).task.id;

    const moved = updateTask(SAND, id, { status: 'in_progress' });
    expect(moved.ok).toBe(true);
    expect((moved as { task: { status: string } }).task.status).toBe('in_progress');

    const done = updateTask(SAND, id, { status: 'done' });
    expect((done as { task: { completed_at: string | null } }).task.completed_at).not.toBeNull();

    const bad = updateTask(SAND, id, { campaignId: 'NOPE' });
    expect(bad.ok).toBe(false);
  });

  it('rejects edits in the immutable workspace', () => {
    expect(() => createTask({ ws: BASE, title: 'should fail' })).toThrow(ImmutableWorkspaceError);
  });
});

describe('budget transfers', () => {
  it('rejects an over-budget transfer, a zero amount and a self transfer', () => {
    const ledger = budgetLedger(PLAN, '2027-02-11');
    const from = ledger.lines.find((l) => l.reallocatableInr > 0)!;
    const to = ledger.lines.find((l) => l.campaignId !== from.campaignId)!;

    const over = simulateTransfer({
      ws: PLAN, asOf: '2027-02-11', fromCampaignId: from.campaignId,
      toCampaignId: to.campaignId, amountInr: from.reallocatableInr + 1,
    });
    expect(over.valid).toBe(false);
    expect(over.errors.join(' ')).toMatch(/unspent and uncommitted/);

    const zero = simulateTransfer({
      ws: PLAN, asOf: '2027-02-11', fromCampaignId: from.campaignId, toCampaignId: to.campaignId, amountInr: 0,
    });
    expect(zero.valid).toBe(false);

    const negative = simulateTransfer({
      ws: PLAN, asOf: '2027-02-11', fromCampaignId: from.campaignId, toCampaignId: to.campaignId, amountInr: -5000,
    });
    expect(negative.valid).toBe(false);

    const self = simulateTransfer({
      ws: PLAN, asOf: '2027-02-11', fromCampaignId: from.campaignId, toCampaignId: from.campaignId, amountInr: 100,
    });
    expect(self.valid).toBe(false);
  });

  it('never raises the approved ceiling', () => {
    const asOf = '2027-02-11';
    const before = budgetLedger(PLAN, asOf);
    const from = before.lines.find((l) => l.reallocatableInr >= 5000)!;
    const to = before.lines.find((l) => l.campaignId !== from.campaignId)!;
    const amount = 5000;

    const approval = createApproval(
      PLAN, 'budget_transfer',
      { asOf, fromCampaignId: from.campaignId, toCampaignId: to.campaignId, amountInr: amount },
      budgetStateHash(PLAN, asOf),
    );
    const result = executeApprovedTransfer(approval.token);
    expect(result.created).toBe(true);

    const after = budgetLedger(PLAN, asOf);
    expect(after.ceilingInr).toBe(before.ceilingInr);
    expect(after.totalAllocatedInr).toBe(before.totalAllocatedInr);
    expect(after.lines.find((l) => l.campaignId === from.campaignId)!.allocatedInr)
      .toBe(from.allocatedInr - amount);
    expect(after.lines.find((l) => l.campaignId === to.campaignId)!.allocatedInr)
      .toBe(to.allocatedInr + amount);

    // Idempotent on a double click.
    const again = executeApprovedTransfer(approval.token);
    expect(again.created).toBe(false);
    expect(budgetLedger(PLAN, asOf).totalAllocatedInr).toBe(before.totalAllocatedInr);

    // Put it back so later runs start from the seeded plan.
    upsertCampaign(PLAN, from.campaignId, { allocatedInr: from.allocatedInr });
    upsertCampaign(PLAN, to.campaignId, { allocatedInr: to.allocatedInr });
  });

  it('rejects a stale proposal after the ledger moves', () => {
    const asOf = '2027-02-11';
    const ledger = budgetLedger(PLAN, asOf);
    const from = ledger.lines.find((l) => l.reallocatableInr >= 3000)!;
    const to = ledger.lines.find((l) => l.campaignId !== from.campaignId)!;

    const approval = createApproval(
      PLAN, 'budget_transfer',
      { asOf, fromCampaignId: from.campaignId, toCampaignId: to.campaignId, amountInr: 1000 },
      budgetStateHash(PLAN, asOf),
    );
    // Someone else edits the budget before the confirmation lands.
    upsertCampaign(PLAN, to.campaignId, { allocatedInr: to.allocatedInr + 1 });

    expect(() => executeApprovedTransfer(approval.token)).toThrow(/budget changed/i);

    upsertCampaign(PLAN, to.campaignId, { allocatedInr: to.allocatedInr });
  });

  it('computes the projected delta from marginal, not average, cost', () => {
    const asOf = '2027-02-11';
    const sim = simulateTransfer({
      ws: PLAN, asOf, fromCampaignId: 'P04', toCampaignId: 'P01', amountInr: 15000,
    });
    expect(sim.fromMarginalCpaInr).not.toBeNull();
    expect(sim.toMarginalCpaInr).not.toBeNull();
    const expected = 15000 / sim.toMarginalCpaInr! - 15000 / sim.fromMarginalCpaInr!;
    expect(sim.projectedDeltaAttendees).toBeCloseTo(Math.round(expected * 100) / 100, 2);
    expect(sim.caveats.join(' ')).toMatch(/illustrative/i);
  });
});

describe('workspace isolation', () => {
  it('does not leak rows between workspaces', () => {
    const baseIds = new Set(all<{ person_id: string }>('SELECT person_id FROM people WHERE ws = ?', [BASE]).map((r) => r.person_id));
    const planIds = all<{ person_id: string }>('SELECT person_id FROM people WHERE ws = ?', [PLAN]).map((r) => r.person_id);
    expect(planIds.some((id) => baseIds.has(id))).toBe(false);
  });

  it('keeps tasks scoped to their workspace', () => {
    const created = createTask({ ws: PLAN, title: 'Plan-only task' });
    expect(created.ok).toBe(true);
    const id = (created as { task: { id: string } }).task.id;
    expect(listTasks(PLAN).some((t) => t.id === id)).toBe(true);
    expect(listTasks(SAND).some((t) => t.id === id)).toBe(false);
    // A cross-workspace update must not find it.
    expect(updateTask(SAND, id, { status: 'done' }).ok).toBe(false);
  });

  it('refuses a transfer that names a campaign from another workspace', () => {
    const sim = simulateTransfer({
      ws: PLAN, asOf: '2027-02-11', fromCampaignId: 'P01', toCampaignId: 'C01', amountInr: 1000,
    });
    expect(sim.valid).toBe(false);
    expect(sim.errors.join(' ')).toMatch(/does not exist in this workspace/);
  });
});
