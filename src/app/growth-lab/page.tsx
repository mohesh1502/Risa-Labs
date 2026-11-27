'use client';

import React, { useState } from 'react';
import { useApp, useScoped, mutate } from '@/components/app-state';
import { PageHeader } from '@/components/shell';
import {
  Badge, BandBadge, Button, Card, CardHeader, DataClassBadge, Empty, ErrorBox, Field, Input,
  KeyValue, Loading, Modal, Note, Select, Tabs, TableWrap, Td, Textarea, Th, cx, fmtInr, fmtInt,
  fmtPct, fmtDate, SectionTitle,
} from '@/components/ui';
import type { CampaignPerformance } from '@/lib/metrics/types';

interface Experiment {
  id: string; bet_key: string | null; name: string; hypothesis: string; design: string;
  unit_of_randomization: string; primary_metric: string; secondary_metrics: string[] | null;
  guardrails: string[] | null; min_sample_per_arm: number | null; planned_days: number | null;
  metric_kind: 'cpa' | 'rate_pp'; scale_threshold: number | null; modify_threshold: number | null;
  status: string; decision: string | null; decision_rationale: string | null;
  start_date: string | null; limitations: string[] | null;
  arms: { arm_name: string; is_control: number; assigned_n: number | null; outcome_n: number | null; spend_inr: number | null; note: string | null }[];
}
interface Bet {
  key: string; rank: number; name: string; campaignId: string; budgetInr: number;
  concept: string; whyItCouldWork: string; expectedContribution: string; test: string;
  primaryMetric: string; leadingIndicators: string[]; guardrails: string[];
  thresholds: { scale: string; modify: string; stop: string };
  timeline: string; risks: string[]; dependencies: string[]; overlap: string;
}

export default function GrowthLab() {
  const app = useApp();
  const [tab, setTab] = useState<'campaigns' | 'bets' | 'experiments'>('campaigns');

  const perf = useScoped<{ campaigns: CampaignPerformance }>('/api/metrics', { parts: 'campaigns' });
  const lab = useScoped<{
    experiments: Experiment[]; budget: { lines: { campaignId: string; marginalCpaInr: number | null; decisionBand: string; reallocatableInr: number; allocatedInr: number; committedInr: number; spentInr: number; marginalCpaBasis: string; marginalCpaDetail: string }[] };
    plan: { bets: Bet[]; rejected: { name: string; decision: string; why: string }[]; stagePlan: { window: string; focus: string }[]; pilotDiscipline: { preDeclare: string[]; minimumDataThresholdNote: string; powerExample: string; cpaCaveat: string; antiPatterns: string[] } };
    owners: { owner_id: string; owner_name: string }[];
  }>('/api/view', { parts: 'experiments,budget,plan,tasks' });

  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [decide, setDecide] = useState<Experiment | null>(null);

  const rows = perf.data?.campaigns.rows ?? [];
  const ledger = lab.data?.budget.lines ?? [];
  const byId = new Map(ledger.map((l) => [l.campaignId, l]));
  const readOnly = !!app.workspace?.immutable;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Growth Lab"
        subtitle="Campaign records, the five ranked bets and the experiments that are meant to validate them. Editing a record here recomputes every analytic and the copilot's answers."
        right={<><DataClassBadge value={app.workspace?.dataClass ?? 'actual'} />{readOnly ? <Badge tone="outline">Read-only</Badge> : null}</>}
      />

      {readOnly ? (
        <Note tone="info" title="This workspace is immutable">
          The 2025 baseline is write-protected by database triggers. Switch to the <strong>2025 sandbox</strong> to
          edit records, or the <strong>2027 planning workspace</strong> to manage the live plan.
        </Note>
      ) : null}

      <Tabs
        tabs={[
          { key: 'campaigns', label: 'Campaigns', count: rows.length },
          { key: 'bets', label: 'The five bets', count: lab.data?.plan.bets.length },
          { key: 'experiments', label: 'Experiments', count: lab.data?.experiments.length },
        ]}
        value={tab}
        onChange={setTab}
      />

      {/* ------------------------------------------------------ campaigns */}
      {tab === 'campaigns' ? (
        perf.error ? <ErrorBox message={perf.error} onRetry={perf.reload} />
          : perf.loading && !perf.data ? <Loading rows={6} />
            : (
              <Card>
                <CardHeader
                  title="Campaign records"
                  subtitle="Owner, dates, status, allocation and commitment are editable; performance is computed from the underlying records, never typed in."
                  evidence={perf.data?.campaigns.evidence}
                  right={!readOnly ? <Button size="sm" variant="primary" onClick={() => setCreating(true)}>New campaign</Button> : null}
                />
                <TableWrap>
                  <thead>
                    <tr>
                      <Th>Campaign</Th>
                      <Th>Status</Th>
                      <Th align="right">Allocated</Th>
                      <Th align="right">Committed</Th>
                      <Th align="right">Spent</Th>
                      <Th align="right">Regs</Th>
                      <Th align="right">Marginal CPA</Th>
                      <Th>Band</Th>
                      <Th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const l = byId.get(r.campaignId);
                      return (
                        <tr key={r.campaignId} className="hover:bg-surface2/40">
                          <Td>
                            <span className="font-medium">{r.campaignName}</span>
                            <span className="mt-0.5 block text-[10.5px] text-faint">
                              {r.campaignId} · {r.channel} · {r.ownerName ?? 'unassigned'}
                            </span>
                          </Td>
                          <Td><Badge tone={r.status === 'active' ? 'ok' : r.status === 'paused' || r.status === 'stopped' ? 'warn' : 'neutral'}>{r.status}</Badge></Td>
                          <Td align="right" nums>{l?.allocatedInr ? fmtInr(l.allocatedInr) : <span className="text-faint">—</span>}</Td>
                          <Td align="right" nums>{l?.committedInr ? fmtInr(l.committedInr) : <span className="text-faint">—</span>}</Td>
                          <Td align="right" nums>{fmtInr(r.spendInr)}</Td>
                          <Td align="right" nums>{fmtInt(r.registrationsRecordedSource)}</Td>
                          <Td align="right" nums title={l?.marginalCpaDetail}>
                            {l?.marginalCpaInr === null || l?.marginalCpaInr === undefined
                              ? <span className="text-faint">N/A</span>
                              : fmtInr(l.marginalCpaInr, { decimals: 2 })}
                          </Td>
                          <Td>{l ? <BandBadge band={l.decisionBand} /> : null}</Td>
                          <Td align="right">
                            {!readOnly ? <Button size="sm" variant="ghost" onClick={() => setEditing(r.campaignId)}>Edit</Button> : null}
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableWrap>
                <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
                  The source workbook has no campaign-level budget field, so allocation is blank for 2025 and only
                  net posted spend is known. Marginal CPA uses a pilot read where one exists, otherwise observed
                  cost per registration, otherwise the plan allocation - the basis is shown on hover.
                </p>
              </Card>
            )
      ) : null}

      {/* ----------------------------------------------------------- bets */}
      {tab === 'bets' ? (
        lab.loading && !lab.data ? <Loading rows={8} /> : (
          <div className="space-y-4">
            {(lab.data?.plan.bets ?? []).map((b) => (
              <Card key={b.key}>
                <CardHeader
                  title={<span className="flex items-center gap-2"><Badge tone="accent">#{b.rank}</Badge>{b.name}</span>}
                  subtitle={b.concept}
                  right={<><Badge tone="outline">{fmtInr(b.budgetInr)}</Badge><Badge tone="neutral">{b.campaignId}</Badge></>}
                />
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-3">
                    <div>
                      <SectionTitle>Why it could work</SectionTitle>
                      <p className="text-[12px] leading-relaxed text-muted">{b.whyItCouldWork}</p>
                    </div>
                    <div>
                      <SectionTitle>Expected contribution</SectionTitle>
                      <p className="text-[12px] leading-relaxed text-muted">{b.expectedContribution}</p>
                    </div>
                    <div>
                      <SectionTitle>How it is tested</SectionTitle>
                      <p className="text-[12px] leading-relaxed text-muted">{b.test}</p>
                      <p className="mt-1 text-[11px] text-faint">Primary metric: {b.primaryMetric}</p>
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <SectionTitle>Scale / change / stop</SectionTitle>
                      <ul className="space-y-1 text-[11.5px]">
                        <li className="flex gap-2"><Badge tone="ok">Scale</Badge><span className="text-muted">{b.thresholds.scale}</span></li>
                        <li className="flex gap-2"><Badge tone="warn">Modify</Badge><span className="text-muted">{b.thresholds.modify}</span></li>
                        <li className="flex gap-2"><Badge tone="bad">Stop</Badge><span className="text-muted">{b.thresholds.stop}</span></li>
                      </ul>
                    </div>
                    <div>
                      <SectionTitle>Leading indicators</SectionTitle>
                      <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-muted">
                        {b.leadingIndicators.map((x) => <li key={x}>{x}</li>)}
                      </ul>
                    </div>
                    <div>
                      <SectionTitle>Guardrails</SectionTitle>
                      <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-muted">
                        {b.guardrails.map((x) => <li key={x}>{x}</li>)}
                      </ul>
                    </div>
                  </div>
                </div>
                <div className="mt-3 grid gap-3 border-t pt-3 text-[11px] md:grid-cols-3">
                  <div><p className="font-semibold uppercase tracking-wide text-faint">Timeline</p><p className="mt-0.5 text-muted">{b.timeline}</p></div>
                  <div><p className="font-semibold uppercase tracking-wide text-faint">Risks</p><ul className="mt-0.5 list-disc pl-4 text-muted">{b.risks.map((r) => <li key={r}>{r}</li>)}</ul></div>
                  <div><p className="font-semibold uppercase tracking-wide text-faint">Dependencies / overlap</p><p className="mt-0.5 text-muted">{b.dependencies.join('; ')}. {b.overlap}</p></div>
                </div>
              </Card>
            ))}

            <Card>
              <CardHeader title="Deprioritised and rejected" subtitle="Explicit bets against, with the reason." />
              <ul className="space-y-3">
                {(lab.data?.plan.rejected ?? []).map((r) => (
                  <li key={r.name} className="rounded-lg border border-bad/25 bg-bad/5 p-3">
                    <p className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold">
                      {r.name} <Badge tone="bad">{r.decision}</Badge>
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{r.why}</p>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <CardHeader title="Pilot discipline" subtitle="Applied to every bet before launch." />
              <KeyValue items={[
                { k: 'Pre-declared', v: lab.data?.plan.pilotDiscipline.preDeclare.join(' · ') ?? '' },
                { k: 'Minimum data', v: lab.data?.plan.pilotDiscipline.minimumDataThresholdNote ?? '' },
                { k: 'Power example', v: lab.data?.plan.pilotDiscipline.powerExample ?? '' },
                { k: 'Projected vs realized CPA', v: lab.data?.plan.pilotDiscipline.cpaCaveat ?? '' },
              ]} />
              <ul className="mt-3 list-disc space-y-0.5 border-t pl-4 pt-2.5 text-[11.5px] text-muted">
                {(lab.data?.plan.pilotDiscipline.antiPatterns ?? []).map((a) => <li key={a}>{a}</li>)}
              </ul>
            </Card>

            <Card>
              <CardHeader title="Staged 90-day plan" />
              <ol className="space-y-2">
                {(lab.data?.plan.stagePlan ?? []).map((s) => (
                  <li key={s.window} className="flex flex-col gap-0.5 border-l-2 border-accent/40 pl-3 sm:flex-row sm:gap-3">
                    <span className="shrink-0 text-[11px] font-semibold text-accent sm:w-44">{s.window}</span>
                    <span className="text-[11.5px] leading-relaxed text-muted">{s.focus}</span>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        )
      ) : null}

      {/* ---------------------------------------------------- experiments */}
      {tab === 'experiments' ? (
        lab.loading && !lab.data ? <Loading rows={8} />
          : !(lab.data?.experiments ?? []).length
            ? <Empty title="No experiments in this workspace" hint="Experiments are defined in the 2027 planning workspace." />
            : (
              <div className="space-y-4">
                {(lab.data?.experiments ?? []).map((e) => {
                  const control = e.arms.find((a) => a.is_control === 1);
                  const treat = e.arms.find((a) => a.is_control === 0);
                  const projCpa = treat && treat.spend_inr && treat.outcome_n
                    ? treat.spend_inr / (treat.outcome_n * 0.8) : null;
                  const band = e.metric_kind === 'cpa' && projCpa !== null && e.scale_threshold !== null && e.modify_threshold !== null
                    ? (projCpa <= e.scale_threshold ? 'scale' : projCpa <= e.modify_threshold ? 'modify' : 'pause')
                    : 'pending';
                  const ratePp = e.metric_kind === 'rate_pp' && control?.assigned_n && treat?.assigned_n
                    ? ((treat.outcome_n ?? 0) / treat.assigned_n - (control.outcome_n ?? 0) / control.assigned_n) * 100
                    : null;
                  const underPowered = !!(e.min_sample_per_arm && treat?.assigned_n && treat.assigned_n < e.min_sample_per_arm);
                  return (
                    <Card key={e.id}>
                      <CardHeader
                        title={e.name}
                        subtitle={e.hypothesis}
                        right={
                          <>
                            <Badge tone={e.status === 'decided' ? 'ok' : e.status === 'running' ? 'info' : 'neutral'}>{e.status}</Badge>
                            {e.decision && e.decision !== 'pending' ? <BandBadge band={e.decision} /> : <BandBadge band={band} />}
                          </>
                        }
                      />
                      <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-2.5 text-[11.5px]">
                          <KeyValue items={[
                            { k: 'Design', v: e.design },
                            { k: 'Randomised by', v: e.unit_of_randomization },
                            { k: 'Primary metric', v: e.primary_metric },
                            { k: 'Pre-declared duration', v: e.planned_days ? `${e.planned_days} days` : 'N/A' },
                            { k: 'Minimum sample / arm', v: e.min_sample_per_arm ?? 'N/A' },
                            { k: 'Started', v: fmtDate(e.start_date) },
                          ]} />
                          {e.guardrails?.length ? (
                            <div>
                              <SectionTitle>Guardrails</SectionTitle>
                              <ul className="list-disc space-y-0.5 pl-4 text-muted">
                                {e.guardrails.map((g) => <li key={g}>{g}</li>)}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                        <div className="space-y-2.5">
                          <SectionTitle hint="Simulated pilot reads in the 2027 workspace. Pilot-level subsets, not whole-campaign totals.">Arms</SectionTitle>
                          <TableWrap>
                            <thead>
                              <tr><Th>Arm</Th><Th align="right">Assigned</Th><Th align="right">Outcome</Th><Th align="right">Spend</Th></tr>
                            </thead>
                            <tbody>
                              {e.arms.map((a) => (
                                <tr key={a.arm_name}>
                                  <Td>
                                    <span className={cx('font-medium', a.is_control ? 'text-muted' : 'text-fg')}>
                                      {a.arm_name}{a.is_control ? ' (control)' : ''}
                                    </span>
                                    {a.note ? <span className="mt-0.5 block text-[10px] leading-snug text-faint">{a.note}</span> : null}
                                  </Td>
                                  <Td align="right" nums>{a.assigned_n === null ? '—' : fmtInt(a.assigned_n)}</Td>
                                  <Td align="right" nums>{a.outcome_n === null ? '—' : fmtInt(a.outcome_n)}</Td>
                                  <Td align="right" nums>{a.spend_inr ? fmtInr(a.spend_inr) : '—'}</Td>
                                </tr>
                              ))}
                            </tbody>
                          </TableWrap>
                          <div className="rounded-lg bg-surface2/60 p-2.5 text-[11.5px]">
                            {e.metric_kind === 'cpa' ? (
                              <p>
                                Projected CPA{' '}
                                <strong className="nums">{projCpa === null ? 'N/A' : fmtInr(projCpa, { decimals: 2 })}</strong>
                                {' '}· thresholds: scale ≤ {fmtInr(e.scale_threshold ?? 0)}, modify ≤ {fmtInr(e.modify_threshold ?? 0)}, else pause.
                              </p>
                            ) : (
                              <p>
                                Leading-indicator difference{' '}
                                <strong className="nums">{ratePp === null ? 'N/A' : `${ratePp >= 0 ? '+' : ''}${ratePp.toFixed(1)} pp`}</strong>
                                {' '}· thresholds: scale ≥ {e.scale_threshold} pp, modify ≥ {e.modify_threshold} pp, else stop.
                              </p>
                            )}
                            <p className="mt-1 text-[10.5px] leading-snug text-warn">
                              {e.metric_kind === 'rate_pp'
                                ? 'This is a confirmation-rate read, NOT attendance uplift. The primary outcome is verified attendance and cannot be read before the event.'
                                : 'Projected CPA uses early cost per registration × assumed show-up. Realized CPA only exists after the event.'}
                            </p>
                            {underPowered ? (
                              <p className="mt-1 text-[10.5px] text-warn">
                                Below the pre-declared minimum sample per arm - treat the read as directional only.
                              </p>
                            ) : null}
                          </div>
                          {e.decision && e.decision !== 'pending' ? (
                            <Note tone="ok" title={`Decision: ${e.decision}`}>{e.decision_rationale}</Note>
                          ) : !readOnly ? (
                            <Button size="sm" onClick={() => setDecide(e)}>Record a decision</Button>
                          ) : null}
                        </div>
                      </div>
                      {e.limitations?.length ? (
                        <div className="mt-3 border-t pt-2.5">
                          <SectionTitle>Known limitations</SectionTitle>
                          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">
                            {e.limitations.map((l) => <li key={l}>{l}</li>)}
                          </ul>
                        </div>
                      ) : null}
                    </Card>
                  );
                })}
              </div>
            )
      ) : null}

      {editing || creating ? (
        <CampaignEditor
          campaignId={editing}
          owners={lab.data?.owners ?? []}
          row={rows.find((r) => r.campaignId === editing)}
          ledger={editing ? byId.get(editing) : undefined}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); app.refresh(); perf.reload(); lab.reload(); }}
        />
      ) : null}

      {decide ? (
        <DecisionDialog
          experiment={decide}
          onClose={() => setDecide(null)}
          onSaved={() => { setDecide(null); lab.reload(); app.refresh(); }}
        />
      ) : null}
    </div>
  );
}

function CampaignEditor({
  campaignId, row, ledger, owners, onClose, onSaved,
}: {
  campaignId: string | null;
  row?: CampaignPerformance['rows'][number];
  ledger?: { allocatedInr: number; committedInr: number; spentInr: number };
  owners: { owner_id: string; owner_name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { ws } = useApp();
  const [form, setForm] = useState({
    campaignName: row?.campaignName ?? '',
    channel: row?.channel ?? 'campus_program',
    ownerId: row?.ownerId ?? '',
    status: (row?.status ?? 'planned') as string,
    allocatedInr: String(ledger?.allocatedInr ?? 0),
    committedInr: String(ledger?.committedInr ?? 0),
    goalProspects: row ? String(row.firstTouchProspects || '') : '',
    goalRegistrations: '',
    goalAttendees: '',
    notes: '',
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setErrors([]);
    const payload: Record<string, unknown> = {
      ws,
      campaignId,
      campaignName: form.campaignName,
      channel: form.channel,
      ownerId: form.ownerId || undefined,
      status: form.status,
      allocatedInr: Number(form.allocatedInr) || 0,
      committedInr: Number(form.committedInr) || 0,
    };
    if (form.goalProspects) payload.goalProspects = Number(form.goalProspects);
    if (form.goalRegistrations) payload.goalRegistrations = Number(form.goalRegistrations);
    if (form.goalAttendees) payload.goalAttendees = Number(form.goalAttendees);
    if (form.notes) payload.notes = form.notes;
    const res = await mutate('campaign.save', payload);
    setBusy(false);
    if (!res.ok) { setErrors(res.errors ?? [res.error ?? 'Could not save.']); return; }
    onSaved();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={campaignId ? `Edit ${campaignId}` : 'New campaign'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button></>}
    >
      <div className="space-y-3">
        {errors.length ? <Note tone="bad" title="Could not save"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Note> : null}
        <Field label="Name"><Input value={form.campaignName} onChange={(e) => setForm({ ...form, campaignName: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Channel"><Input value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} /></Field>
          <Field label="Owner">
            <Select value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })}>
              <option value="">Unassigned</option>
              {owners.map((o) => <option key={o.owner_id} value={o.owner_id}>{o.owner_name}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Status">
          <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            {['planned', 'active', 'paused', 'completed', 'stopped'].map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Allocated (INR)" hint={ledger ? `Spent so far ${fmtInr(ledger.spentInr)}` : undefined}>
            <Input type="number" value={form.allocatedInr} onChange={(e) => setForm({ ...form, allocatedInr: e.target.value })} />
          </Field>
          <Field label="Committed (INR)" hint="Contracted, not reallocatable">
            <Input type="number" value={form.committedInr} onChange={(e) => setForm({ ...form, committedInr: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Goal prospects"><Input type="number" value={form.goalProspects} onChange={(e) => setForm({ ...form, goalProspects: e.target.value })} /></Field>
          <Field label="Goal regs"><Input type="number" value={form.goalRegistrations} onChange={(e) => setForm({ ...form, goalRegistrations: e.target.value })} /></Field>
          <Field label="Goal attendees"><Input type="number" value={form.goalAttendees} onChange={(e) => setForm({ ...form, goalAttendees: e.target.value })} /></Field>
        </div>
        <Field label="Notes"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <Note tone="neutral">
          Performance figures are never typed in. They are recomputed from people, registrations, status history
          and check-ins, so editing an allocation changes the budget view but cannot fake an outcome.
        </Note>
      </div>
    </Modal>
  );
}

function DecisionDialog({
  experiment, onClose, onSaved,
}: { experiment: Experiment; onClose: () => void; onSaved: () => void }) {
  const { ws } = useApp();
  const [decision, setDecision] = useState<'scale' | 'modify' | 'stop'>('modify');
  const [rationale, setRationale] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setErrors([]);
    const res = await mutate('experiment.decide', { ws, experimentId: experiment.id, decision, rationale });
    setBusy(false);
    if (!res.ok) { setErrors(res.errors ?? [res.error ?? 'Could not save.']); return; }
    onSaved();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Decision: ${experiment.name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Record decision'}</Button></>}
    >
      <div className="space-y-3">
        {errors.length ? <Note tone="bad" title="Could not save"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Note> : null}
        <Field label="Decision">
          <Select value={decision} onChange={(e) => setDecision(e.target.value as never)}>
            <option value="scale">Scale</option>
            <option value="modify">Modify</option>
            <option value="stop">Stop</option>
          </Select>
        </Field>
        <Field label="Rationale" hint="A threshold alone is not a reason - state what the evidence was and what you are doing next.">
          <Textarea value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </Field>
        <Note tone="neutral">
          Recorded against this experiment with an audit entry. It does not move any budget - do that in the
          Decision Studio, where the transfer is validated and approved separately.
        </Note>
      </div>
    </Modal>
  );
}
