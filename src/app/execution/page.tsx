'use client';

import React, { useState } from 'react';
import { useApp, useScoped, mutate } from '@/components/app-state';
import { PageHeader } from '@/components/shell';
import {
  Badge, Button, Card, CardHeader, Empty, ErrorBox, Field, Input, Loading, Modal, Note,
  Select, SectionTitle, Tabs, TableWrap, Td, Textarea, Th, cx, fmtDate, fmtInt,
} from '@/components/ui';

interface Task {
  id: string; title: string; description: string | null; owner_id: string | null; owner_name: string | null;
  campaign_id: string | null; experiment_id: string | null; due_date: string | null;
  priority: string; status: string; origin: string; evidence: string | null;
  approval_token: string | null; created_at: string; updated_at: string; completed_at: string | null;
}
interface Audit {
  id: number; actor: string; action: string; entity: string; entity_id: string | null;
  outcome: string; payload: string | null; approval_token: string | null; created_at: string;
}
interface TasksView {
  tasks: Task[];
  owners: { owner_id: string; owner_name: string; role: string | null }[];
  campaignList: { campaign_id: string; campaign_name: string; status: string }[];
  pendingApprovals: { token: string; kind: string; payload: string; created_at: string }[];
  audit?: Audit[];
}

const STATUSES = ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as const;

export default function ExecutionCenter() {
  const app = useApp();
  const [tab, setTab] = useState<'board' | 'approvals' | 'audit'>('board');
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState(false);
  const v = useScoped<TasksView>('/api/view', { parts: 'tasks,audit' });
  const readOnly = !!app.workspace?.immutable;
  const tasks = v.data?.tasks ?? [];
  const pending = v.data?.pendingApprovals ?? [];

  const move = async (t: Task, status: string) => {
    await mutate('task.update', { ws: app.ws, id: t.id, status });
    v.reload();
    app.refresh();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Execution Center"
        subtitle="Tasks persist in the database with an owner, a due date and the evidence that justified them. AI proposals only become tasks when you approve them, and every write is audited."
        right={!readOnly ? <Button variant="primary" size="sm" onClick={() => setCreating(true)}>New task</Button> : <Badge tone="outline">Read-only</Badge>}
      />

      {readOnly ? (
        <Note tone="info" title="This workspace is immutable">
          Tasks cannot be created against the 2025 baseline. Switch to the sandbox or the 2027 planning workspace.
        </Note>
      ) : null}

      <Tabs
        tabs={[
          { key: 'board', label: 'Tasks', count: tasks.length },
          { key: 'approvals', label: 'Pending approvals', count: pending.length },
          { key: 'audit', label: 'Audit trail', count: v.data?.audit?.length },
        ]}
        value={tab}
        onChange={setTab}
      />

      {v.error ? <ErrorBox message={v.error} onRetry={v.reload} /> : null}
      {v.loading && !v.data ? <Loading rows={6} /> : null}

      {tab === 'board' && v.data ? (
        tasks.length === 0 ? (
          <Empty
            title="No tasks yet"
            hint="Create one here, or ask the Copilot to propose one from the data - it will appear as an approval card that you confirm."
            action={!readOnly ? <Button variant="primary" onClick={() => setCreating(true)}>New task</Button> : undefined}
          />
        ) : (
          <>
            {/* Board columns on wide screens, grouped list on narrow. */}
            <div className="hidden gap-3 lg:grid lg:grid-cols-4">
              {(['todo', 'in_progress', 'blocked', 'done'] as const).map((col) => (
                <div key={col} className="rounded-xl border bg-surface2/30 p-2.5">
                  <p className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-faint">
                    {col.replace('_', ' ')}
                    <span className="nums">{tasks.filter((t) => t.status === col).length}</span>
                  </p>
                  <div className="space-y-2">
                    {tasks.filter((t) => t.status === col).map((t) => (
                      <TaskCard key={t.id} task={t} onEdit={() => setEditing(t)} onMove={move} readOnly={readOnly} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2 lg:hidden">
              {tasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={() => setEditing(t)} onMove={move} readOnly={readOnly} showStatus />
              ))}
            </div>
          </>
        )
      ) : null}

      {tab === 'approvals' && v.data ? (
        pending.length === 0 ? (
          <Empty
            title="Nothing awaiting approval"
            hint="When the Copilot proposes a task or a budget transfer, it lands here until you approve or dismiss it. A proposal writes nothing."
          />
        ) : (
          <Card>
            <CardHeader
              title="Awaiting your approval"
              subtitle="Approving consumes a single-use token, so a double click still produces exactly one record."
            />
            <ul className="space-y-3">
              {pending.map((p) => (
                <PendingApprovalRow key={p.token} approval={p} onDone={() => { v.reload(); app.refresh(); }} />
              ))}
            </ul>
          </Card>
        )
      ) : null}

      {tab === 'audit' && v.data ? (
        !(v.data.audit ?? []).length ? <Empty title="No activity yet in this workspace" /> : (
          <Card>
            <CardHeader title="Audit trail" subtitle="Every proposal, confirmation, edit and rejected attempt, newest first." />
            <TableWrap>
              <thead>
                <tr><Th>When (IST)</Th><Th>Actor</Th><Th>Action</Th><Th>Entity</Th><Th>Outcome</Th><Th>Detail</Th></tr>
              </thead>
              <tbody>
                {(v.data.audit ?? []).map((a) => (
                  <tr key={a.id} className={cx(a.outcome !== 'ok' && 'bg-warn/6')}>
                    <Td><span className="text-[11px]">{a.created_at}</span></Td>
                    <Td><span className="text-[11px]">{a.actor}</span></Td>
                    <Td><code className="font-mono text-[11px]">{a.action}</code></Td>
                    <Td><span className="text-[11px]">{a.entity}{a.entity_id ? ` · ${a.entity_id}` : ''}</span></Td>
                    <Td>
                      <Badge tone={a.outcome === 'ok' ? 'ok' : a.outcome === 'rejected' ? 'neutral' : 'warn'}>{a.outcome}</Badge>
                    </Td>
                    <Td>
                      <span className="block max-w-[320px] truncate text-[10.5px] text-faint" title={a.payload ?? ''}>
                        {a.payload ?? ''}
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </Card>
        )
      ) : null}

      {(editing || creating) && v.data ? (
        <TaskEditor
          task={editing}
          owners={v.data.owners}
          campaigns={v.data.campaignList}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); v.reload(); app.refresh(); }}
        />
      ) : null}
    </div>
  );
}

function TaskCard({
  task, onEdit, onMove, readOnly, showStatus,
}: {
  task: Task; onEdit: () => void; onMove: (t: Task, s: string) => void; readOnly: boolean; showStatus?: boolean;
}) {
  let evidence: { summary?: string | null; asOf?: string } | null = null;
  try { evidence = task.evidence ? JSON.parse(task.evidence) : null; } catch { evidence = null; }
  const overdue = task.due_date && task.status !== 'done' && task.status !== 'cancelled'
    && task.due_date < new Date().toISOString().slice(0, 10);

  return (
    <div className="rounded-lg border bg-surface p-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12.5px] font-medium leading-snug">{task.title}</p>
        <Badge tone={task.priority === 'urgent' ? 'bad' : task.priority === 'high' ? 'warn' : 'neutral'}>
          {task.priority}
        </Badge>
      </div>
      {task.description ? (
        <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-muted">{task.description}</p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-faint">
        <code className="font-mono">{task.id}</code>
        {task.owner_name ? <span>· {task.owner_name}</span> : null}
        {task.campaign_id ? <span>· {task.campaign_id}</span> : null}
        {task.due_date ? (
          <span className={overdue ? 'font-semibold text-bad' : ''}>· due {fmtDate(task.due_date)}</span>
        ) : null}
        {showStatus ? <Badge tone="outline">{task.status.replace('_', ' ')}</Badge> : null}
        {task.origin === 'copilot' ? <Badge tone="accent" title="Proposed by the copilot, approved by a human">AI → approved</Badge> : null}
      </div>
      {evidence?.summary ? (
        <p className="mt-1.5 rounded bg-surface2/70 px-2 py-1 text-[10px] leading-snug text-muted">
          <span className="font-semibold">Evidence:</span> {evidence.summary}
          {evidence.asOf ? <span className="text-faint"> (as of {evidence.asOf})</span> : null}
        </p>
      ) : null}
      {!readOnly ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>
          {task.status !== 'in_progress' && task.status !== 'done' ? (
            <Button size="sm" variant="ghost" onClick={() => onMove(task, 'in_progress')}>Start</Button>
          ) : null}
          {task.status !== 'done' ? (
            <Button size="sm" variant="ghost" onClick={() => onMove(task, 'done')}>Done</Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => onMove(task, 'todo')}>Reopen</Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function PendingApprovalRow({
  approval, onDone,
}: { approval: { token: string; kind: string; payload: string; created_at: string }; onDone: () => void }) {
  const { ws } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(approval.payload); } catch { payload = {}; }

  const act = async (approve: boolean) => {
    setBusy(true); setError(null);
    const res = approve
      ? await mutate('approval.approve', { ws, token: approval.token, kind: approval.kind })
      : await mutate('approval.dismiss', { ws, token: approval.token });
    setBusy(false);
    if (!res.ok) { setError(res.error ?? 'Could not complete that.'); return; }
    setMsg(approve
      ? `Approved. ${res.task ? `Task ${(res.task as { id: string }).id}` : `Transfer ${res.transferId}`} recorded${res.created === false ? ' (already existed)' : ''}.`
      : 'Dismissed. Nothing was written.');
    onDone();
  };

  return (
    <li className="rounded-lg border border-accent/30 bg-accent/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="accent">{approval.kind.replace('_', ' ')}</Badge>
        <span className="text-[10px] text-faint">proposed {approval.created_at}</span>
      </div>
      <p className="mt-1.5 text-[12.5px] font-medium">
        {approval.kind === 'create_task'
          ? String(payload.title ?? 'Untitled task')
          : `Move INR ${Number(payload.amountInr ?? 0).toLocaleString('en-IN')} from ${payload.fromCampaignId} to ${payload.toCampaignId}`}
      </p>
      {approval.kind === 'create_task' && payload.description ? (
        <p className="mt-1 text-[11px] leading-snug text-muted">{String(payload.description)}</p>
      ) : null}
      {msg ? <Note tone="ok">{msg}</Note> : null}
      {error ? <Note tone="bad">{error}</Note> : null}
      {!msg ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => act(true)}>Approve</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(false)}>Dismiss</Button>
        </div>
      ) : null}
    </li>
  );
}

function TaskEditor({
  task, owners, campaigns, onClose, onSaved,
}: {
  task: Task | null;
  owners: { owner_id: string; owner_name: string }[];
  campaigns: { campaign_id: string; campaign_name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { ws } = useApp();
  const [form, setForm] = useState({
    title: task?.title ?? '',
    description: task?.description ?? '',
    ownerId: task?.owner_id ?? '',
    campaignId: task?.campaign_id ?? '',
    dueDate: task?.due_date ?? '',
    priority: task?.priority ?? 'medium',
    status: task?.status ?? 'todo',
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true); setErrors([]);
    const payload = {
      ws,
      id: task?.id,
      title: form.title,
      description: form.description || null,
      ownerId: form.ownerId || null,
      campaignId: form.campaignId || null,
      dueDate: form.dueDate || null,
      priority: form.priority,
      status: form.status,
    };
    const res = await mutate(task ? 'task.update' : 'task.create', payload);
    setBusy(false);
    if (!res.ok) { setErrors(res.errors ?? [res.error ?? 'Could not save.']); return; }
    onSaved();
  };

  const remove = async () => {
    if (!task) return;
    setBusy(true);
    const res = await mutate('task.delete', { ws, id: task.id });
    setBusy(false);
    if (!res.ok) { setErrors([res.error ?? 'Could not delete.']); return; }
    onSaved();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={task ? `Edit ${task.id}` : 'New task'}
      footer={
        <>
          {task ? <Button variant="danger" disabled={busy} onClick={remove}>Delete</Button> : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {errors.length ? (
          <Note tone="bad" title="Could not save">
            <ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </Note>
        ) : null}
        <Field label="Title"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <Field label="Description"><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Owner">
            <Select value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
              <option value="">Unassigned</option>
              {owners.map((o) => <option key={o.owner_id} value={o.owner_id}>{o.owner_name}</option>)}
            </Select>
          </Field>
          <Field label="Campaign">
            <Select value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
              <option value="">None</option>
              {campaigns.map((c) => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Due date"><Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
            </Select>
          </Field>
        </div>
      </div>
    </Modal>
  );
}
