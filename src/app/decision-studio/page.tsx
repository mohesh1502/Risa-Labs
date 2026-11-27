'use client';

import React, { useMemo, useState } from 'react';
import { useApp, useScoped, mutate } from '@/components/app-state';
import { PageHeader } from '@/components/shell';
import {
  Badge, BandBadge, Button, Card, CardHeader, DataClassBadge, ErrorBox, Field, Input, KeyValue,
  Loading, Note, Select, SectionTitle, Stat, TableWrap, Td, Textarea, Th, cx, fmtInr, fmtInt, fmtPct,
} from '@/components/ui';
import { TrendChart, CompareBars } from '@/components/charts';

interface ForecastView {
  forecast: {
    projectedUniqueAttendees: number; targetUniqueAttendees: number | null; gapToTarget: number | null;
    observedRegistrations: number; observedUniqueVisitors: number; projectedTotalRegistrations: number;
    projectedAdditionalRegistrations: number; remainingEligibleRegistered: number;
    showUpRate: number; residualShowUpRate: number; projectedWalkIns: number;
    expectedRegistrationsAtThisDate: number | null; paceIndex: number | null;
    projectedSpendInr: number; projectedCostPerAttendeeInr: number | null;
    eventStatus: string; method: string; scenario: string;
    components: { label: string; value: number; basis: string; detail: string }[];
    capacity: { known: boolean; illustrativeConcurrentCap: number; dailyAdmissionsAssumption: number; projectedPeakDay: number | null; flags: string[] };
    missingInputs: string[]; warnings: string[];
    evidence: { metric: string; tables: string[]; filters: string[]; formula: string; notes: string[] };
  };
  scenarios: {
    key: string; label: string; conditional: boolean; note: string; registrations: number;
    showUpRate: number; walkIns: number; plannedUniqueAttendees: number; costPerAttendeeInr: number;
    projectedUniqueAttendees: number; gapToTarget: number | null;
  }[];
  sensitivity: { showUpRate: number; label: string; projectedUniqueAttendees: number; projectedCostPerAttendeeInr: number | null; isObservedHistorical: boolean }[];
}

interface BudgetView {
  budget: {
    ceilingInr: number | null; totalAllocatedInr: number; totalCommittedInr: number;
    totalSpentInr: number; totalReallocatableInr: number; unallocatedInr: number | null;
    currency: string; warnings: string[];
    lines: {
      campaignId: string; campaignName: string; allocatedInr: number; committedInr: number;
      spentInr: number; reallocatableInr: number; utilisation: number | null; registrations: number;
      observedCostPerRegistrationInr: number | null; marginalCpaInr: number | null;
      marginalCpaBasis: string; marginalCpaDetail: string; decisionBand: string;
      thresholds: { scale: number | null; modify: number | null };
    }[];
    evidence: { metric: string; tables: string[]; filters: string[]; formula: string; notes: string[] };
  };
  transferExample: { label: string };
  transfers: { id: string; from_campaign_id: string; to_campaign_id: string; amount_inr: number; projected_delta_attendees: number | null; created_at: string }[];
}

interface Simulation {
  valid: boolean; errors: string[]; warnings: string[];
  fromCampaignName: string; toCampaignName: string; amountInr: number;
  fromReallocatableInr: number; fromMarginalCpaInr: number | null; toMarginalCpaInr: number | null;
  attendeesLostFromSource: number | null; attendeesGainedAtTarget: number | null;
  projectedDeltaAttendees: number | null; ceilingInr: number | null; capacityNote: string;
  formula: string; caveats: string[];
}

export default function DecisionStudio() {
  const app = useApp();
  const [scenario, setScenario] = useState('base');
  const [method, setMethod] = useState<'plan' | 'pace'>('plan');
  const [showUp, setShowUp] = useState<string>('');
  const [walkIns, setWalkIns] = useState<string>('');

  const fv = useScoped<ForecastView>('/api/view', {
    parts: 'forecast', scenario, method, showUpRate: showUp || undefined, walkIns: walkIns || undefined,
  });
  const bv = useScoped<BudgetView>('/api/view', { parts: 'budget' });

  const f = fv.data?.forecast;
  const b = bv.data?.budget;
  const readOnly = !!app.workspace?.immutable;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Decision Studio"
        subtitle="What the plan projects, how sensitive that is to its weakest assumption, and where the next rupee should go. Nothing here changes observed data."
        right={<DataClassBadge value="forecast" />}
      />

      {/* --------------------------------------------------- forecast */}
      <Card>
        <CardHeader
          title="Attendance forecast"
          subtitle={f ? f.evidence.formula : undefined}
          evidence={f?.evidence}
          right={
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Scenario" className="w-[180px]">
                <Select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                  {(fv.data?.scenarios ?? []).map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Method" className="w-[150px]">
                <Select value={method} onChange={(e) => setMethod(e.target.value as never)}>
                  <option value="plan">Assume the plan</option>
                  <option value="pace">Scale by pace</option>
                </Select>
              </Field>
            </div>
          }
        />
        {fv.error ? <ErrorBox message={fv.error} onRetry={fv.reload} />
          : !f ? <Loading rows={5} />
            : (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Stat
                    label="Projected unique attendees"
                    value={fmtInt(f.projectedUniqueAttendees)}
                    badge={<DataClassBadge value="forecast" />}
                    target={f.targetUniqueAttendees ? `target ${fmtInt(f.targetUniqueAttendees)}` : undefined}
                    tone={f.gapToTarget === null ? 'neutral' : f.gapToTarget >= 0 ? 'ok' : 'warn'}
                    sub={f.gapToTarget !== null ? `${f.gapToTarget >= 0 ? '+' : ''}${fmtInt(f.gapToTarget)} vs target` : undefined}
                  />
                  <Stat
                    label="Projected registrations"
                    value={fmtInt(f.projectedTotalRegistrations)}
                    sub={`${fmtInt(f.observedRegistrations)} recorded + ${fmtInt(f.projectedAdditionalRegistrations)} projected`}
                    target={f.expectedRegistrationsAtThisDate !== null ? `plan pace ${fmtInt(f.expectedRegistrationsAtThisDate)} · ${f.paceIndex !== null ? `${(f.paceIndex * 100).toFixed(0)}%` : 'N/A'}` : undefined}
                    tone={f.paceIndex === null ? 'neutral' : f.paceIndex >= 0.98 ? 'ok' : f.paceIndex >= 0.9 ? 'warn' : 'bad'}
                  />
                  <Stat label="Show-up rate applied" value={fmtPct(f.showUpRate, 2)}
                    sub="2025 observed all-registered rate was 68.75%. Anything above is the recovery bet." />
                  <Stat label="Projected cost per attendee"
                    value={f.projectedCostPerAttendeeInr === null ? 'N/A' : fmtInr(f.projectedCostPerAttendeeInr, { decimals: 2 })}
                    sub={`on ${fmtInr(f.projectedSpendInr)} projected spend`} />
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div>
                    <SectionTitle hint="Observed inputs and assumed inputs are listed separately on purpose.">Forecast components</SectionTitle>
                    <ul className="space-y-2">
                      {f.components.map((c) => (
                        <li key={c.label} className="rounded-lg border p-2.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[12px] font-medium">{c.label}</span>
                            <span className="nums shrink-0 text-[13px] font-semibold">{fmtInt(c.value)}</span>
                          </div>
                          <div className="mt-1 flex items-start gap-1.5">
                            <Badge tone={c.basis === 'observed' ? 'ok' : c.basis === 'assumption' ? 'warn' : 'info'}>
                              {c.basis}
                            </Badge>
                            <span className="text-[10.5px] leading-snug text-muted">{c.detail}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <SectionTitle hint="One-at-a-time sensitivity on the plan's weakest assumption.">Show-up sensitivity</SectionTitle>
                      <TableWrap>
                        <thead>
                          <tr><Th>Show-up</Th><Th align="right">Attendees</Th><Th align="right">Cost / attendee</Th></tr>
                        </thead>
                        <tbody>
                          {(fv.data?.sensitivity ?? []).map((s) => (
                            <tr key={s.showUpRate} className={cx(s.isObservedHistorical && 'bg-info/8')}>
                              <Td>
                                {s.label}
                                {s.isObservedHistorical ? <Badge tone="info" className="ml-1.5">observed</Badge> : null}
                              </Td>
                              <Td align="right" nums>{fmtInt(s.projectedUniqueAttendees)}</Td>
                              <Td align="right" nums>{s.projectedCostPerAttendeeInr === null ? 'N/A' : fmtInr(s.projectedCostPerAttendeeInr, { decimals: 2 })}</Td>
                            </tr>
                          ))}
                        </tbody>
                      </TableWrap>
                    </div>
                    <CompareBars
                      data={(fv.data?.sensitivity ?? []).map((s) => ({
                        name: `${(s.showUpRate * 100).toFixed(1)}%`, attendees: s.projectedUniqueAttendees,
                      }))}
                      xKey="name"
                      bars={[{ key: 'attendees', label: 'Projected attendees' }]}
                      height={170}
                    />
                  </div>
                </div>

                {f.warnings.length ? (
                  <Note tone="warn" title="Read this with the number">
                    <ul className="list-disc space-y-1 pl-4">{f.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                  </Note>
                ) : null}

                <div className="mt-4 grid gap-3 border-t pt-4 md:grid-cols-2">
                  <Note tone="neutral" title="Capacity feasibility">
                    <p>{f.capacity.flags[0]}</p>
                    <p className="nums mt-1.5">
                      Projected peak-day admissions {f.capacity.projectedPeakDay === null ? 'N/A' : fmtInt(f.capacity.projectedPeakDay)}
                      {' '}against a planning assumption of {fmtInt(f.capacity.dailyAdmissionsAssumption)} per day and an
                      {' '}illustrative total concurrent occupancy of {fmtInt(f.capacity.illustrativeConcurrentCap)} (including staff and artists).
                    </p>
                    {f.capacity.flags.slice(1).map((x) => <p key={x} className="mt-1.5">{x}</p>)}
                  </Note>
                  <Note tone="neutral" title="Missing inputs">
                    <ul className="list-disc space-y-0.5 pl-4">
                      {f.missingInputs.map((m) => <li key={m}>{m}</li>)}
                    </ul>
                  </Note>
                </div>
              </>
            )}
      </Card>

      {/* -------------------------------------------------- scenarios */}
      <Card>
        <CardHeader
          title="Scenarios"
          subtitle="Four cases, stated as assumptions. No confidence intervals, because there is no sampling distribution behind them."
        />
        <TableWrap>
          <thead>
            <tr>
              <Th>Scenario</Th><Th align="right">Regs</Th><Th align="right">Show-up</Th>
              <Th align="right">Walk-ins</Th><Th align="right">Unique attendees</Th>
              <Th align="right">Cost / attendee</Th><Th>Basis</Th>
            </tr>
          </thead>
          <tbody>
            {(fv.data?.scenarios ?? []).map((s) => (
              <tr key={s.key} className={cx(s.key === scenario && 'bg-accent/8')}>
                <Td>
                  <button type="button" onClick={() => setScenario(s.key)} className="text-left font-medium hover:text-accent">
                    {s.label}
                  </button>
                  {s.conditional ? <Badge tone="warn" className="ml-1.5">conditional</Badge> : null}
                </Td>
                <Td align="right" nums>{fmtInt(s.registrations)}</Td>
                <Td align="right" nums>{fmtPct(s.showUpRate, 2)}</Td>
                <Td align="right" nums>{fmtInt(s.walkIns)}</Td>
                <Td align="right" nums className="font-semibold">{fmtInt(s.plannedUniqueAttendees)}</Td>
                <Td align="right" nums>{fmtInr(s.costPerAttendeeInr, { decimals: 2 })}</Td>
                <Td><span className="text-[10.5px] leading-snug text-muted">{s.note}</span></Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </Card>

      {/* ----------------------------------------------------- budget */}
      <Card>
        <CardHeader
          title="Budget and reallocation"
          subtitle={b ? b.evidence.formula : undefined}
          evidence={b?.evidence}
        />
        {bv.error ? <ErrorBox message={bv.error} onRetry={bv.reload} />
          : !b ? <Loading rows={5} />
            : (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Stat label="Approved ceiling" value={b.ceilingInr === null ? 'N/A' : fmtInr(b.ceilingInr)} sub="Never raised by a transfer." />
                  <Stat label="Allocated" value={fmtInr(b.totalAllocatedInr)} sub={b.unallocatedInr !== null ? `${fmtInr(b.unallocatedInr)} unallocated` : undefined} />
                  <Stat label="Committed" value={fmtInr(b.totalCommittedInr)} sub="Contracted; cannot be moved." />
                  <Stat label="Net posted spend" value={fmtInr(b.totalSpentInr)} />
                  <Stat label="Reallocatable" value={fmtInr(b.totalReallocatableInr)} tone="ok" sub="Unspent and uncommitted only." />
                </div>

                <div className="mt-4">
                  <TableWrap>
                    <thead>
                      <tr>
                        <Th>Line</Th><Th align="right">Allocated</Th><Th align="right">Committed</Th>
                        <Th align="right">Spent</Th><Th align="right">Reallocatable</Th>
                        <Th align="right">Marginal CPA</Th><Th>Basis</Th><Th>Band</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {b.lines.map((l) => (
                        <tr key={l.campaignId} className="hover:bg-surface2/40">
                          <Td>
                            <span className="font-medium">{l.campaignName}</span>
                            <span className="mt-0.5 block text-[10.5px] text-faint">
                              {l.campaignId}{l.utilisation !== null ? ` · ${fmtPct(l.utilisation, 0)} used` : ''}
                            </span>
                          </Td>
                          <Td align="right" nums>{fmtInr(l.allocatedInr)}</Td>
                          <Td align="right" nums>{l.committedInr ? fmtInr(l.committedInr) : '—'}</Td>
                          <Td align="right" nums>{fmtInr(l.spentInr)}</Td>
                          <Td align="right" nums className={l.reallocatableInr > 0 ? 'text-ok' : 'text-faint'}>{fmtInr(l.reallocatableInr)}</Td>
                          <Td align="right" nums>{l.marginalCpaInr === null ? 'N/A' : fmtInr(l.marginalCpaInr, { decimals: 2 })}</Td>
                          <Td><span className="text-[10px] text-faint" title={l.marginalCpaDetail}>{l.marginalCpaBasis.replace(/_/g, ' ')}</span></Td>
                          <Td><BandBadge band={l.decisionBand} /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </TableWrap>
                </div>

                {b.warnings.length ? (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[10.5px] leading-relaxed text-faint">
                    {b.warnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                ) : null}

                <div className="mt-4 border-t pt-4">
                  <TransferSimulator lines={b.lines} readOnly={readOnly} onDone={() => { bv.reload(); app.refresh(); }} />
                </div>

                {bv.data?.transfers.length ? (
                  <div className="mt-4 border-t pt-4">
                    <SectionTitle>Executed transfers</SectionTitle>
                    <TableWrap>
                      <thead><tr><Th>When</Th><Th>From → To</Th><Th align="right">Amount</Th><Th align="right">Projected Δ attendees</Th></tr></thead>
                      <tbody>
                        {bv.data.transfers.map((t) => (
                          <tr key={t.id}>
                            <Td><span className="text-[11px]">{t.created_at}</span></Td>
                            <Td>{t.from_campaign_id} → {t.to_campaign_id}</Td>
                            <Td align="right" nums>{fmtInr(t.amount_inr)}</Td>
                            <Td align="right" nums>{t.projected_delta_attendees === null ? 'N/A' : `${t.projected_delta_attendees > 0 ? '+' : ''}${t.projected_delta_attendees.toFixed(2)}`}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </TableWrap>
                  </div>
                ) : null}
              </>
            )}
      </Card>
    </div>
  );
}

function TransferSimulator({
  lines, readOnly, onDone,
}: {
  lines: BudgetView['budget']['lines'];
  readOnly: boolean;
  onDone: () => void;
}) {
  const { ws, asOf } = useApp();
  const [from, setFrom] = useState(lines.find((l) => l.reallocatableInr > 0)?.campaignId ?? lines[0]?.campaignId ?? '');
  const [to, setTo] = useState(lines.find((l) => l.decisionBand === 'scale')?.campaignId ?? lines[1]?.campaignId ?? '');
  const [amount, setAmount] = useState('15000');
  const [sim, setSim] = useState<Simulation | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true); setError(null); setResult(null); setToken(null);
    const res = await mutate('budget.simulate', {
      ws, asOf, fromCampaignId: from, toCampaignId: to, amountInr: Number(amount) || 0,
    });
    setBusy(false);
    if (!res.ok) { setError(res.error ?? 'Could not simulate.'); return; }
    setSim(res.simulation as Simulation);
  };

  const propose = async () => {
    setBusy(true); setError(null);
    const res = await mutate('budget.propose', {
      ws, asOf, fromCampaignId: from, toCampaignId: to, amountInr: Number(amount) || 0,
    });
    setBusy(false);
    if (!res.ok) { setError((res.errors ?? [res.error]).join(' ')); return; }
    setToken(res.token as string);
  };

  const approve = async () => {
    if (!token) return;
    setBusy(true); setError(null);
    const res = await mutate('approval.approve', { ws, token, kind: 'budget_transfer' });
    setBusy(false);
    if (!res.ok) { setError(res.error ?? 'Could not execute.'); return; }
    setResult(`Transfer ${res.transferId} recorded${res.created === false ? ' (already existed - not duplicated)' : ''}. The approved ceiling is unchanged.`);
    setToken(null);
    setSim(null);
    onDone();
  };

  return (
    <div>
      <SectionTitle hint="Only unspent, uncommitted money can move, and the approved ceiling can never rise.">
        Reallocation simulator
      </SectionTitle>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="From">
          <Select value={from} onChange={(e) => { setFrom(e.target.value); setSim(null); setToken(null); }}>
            {lines.map((l) => <option key={l.campaignId} value={l.campaignId}>{l.campaignName} ({fmtInr(l.reallocatableInr)} free)</option>)}
          </Select>
        </Field>
        <Field label="To">
          <Select value={to} onChange={(e) => { setTo(e.target.value); setSim(null); setToken(null); }}>
            {lines.map((l) => <option key={l.campaignId} value={l.campaignId}>{l.campaignName}</option>)}
          </Select>
        </Field>
        <Field label="Amount (INR)">
          <Input type="number" value={amount} onChange={(e) => { setAmount(e.target.value); setSim(null); setToken(null); }} />
        </Field>
        <div className="flex items-end">
          <Button variant="secondary" disabled={busy} onClick={run} className="w-full">
            {busy ? 'Working…' : 'Simulate'}
          </Button>
        </div>
      </div>

      {error ? <Note tone="bad" title="Rejected">{error}</Note> : null}
      {result ? <Note tone="ok" title="Executed">{result}</Note> : null}

      {sim ? (
        <div className="mt-3 rounded-xl border p-3.5">
          {!sim.valid ? (
            <Note tone="bad" title="This transfer is not allowed">
              <ul className="list-disc space-y-0.5 pl-4">{sim.errors.map((e) => <li key={e}>{e}</li>)}</ul>
            </Note>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div><p className="text-[10px] uppercase tracking-wide text-faint">Source marginal CPA</p><p className="nums text-[15px] font-semibold">{sim.fromMarginalCpaInr === null ? 'N/A' : fmtInr(sim.fromMarginalCpaInr, { decimals: 2 })}</p></div>
                <div><p className="text-[10px] uppercase tracking-wide text-faint">Destination marginal CPA</p><p className="nums text-[15px] font-semibold">{sim.toMarginalCpaInr === null ? 'N/A' : fmtInr(sim.toMarginalCpaInr, { decimals: 2 })}</p></div>
                <div><p className="text-[10px] uppercase tracking-wide text-faint">Attendees given up</p><p className="nums text-[15px] font-semibold text-warn">{sim.attendeesLostFromSource === null ? 'N/A' : sim.attendeesLostFromSource.toFixed(2)}</p></div>
                <div><p className="text-[10px] uppercase tracking-wide text-faint">Projected net change</p>
                  <p className={cx('nums text-[15px] font-semibold', (sim.projectedDeltaAttendees ?? 0) > 0 ? 'text-ok' : 'text-bad')}>
                    {sim.projectedDeltaAttendees === null ? 'N/A' : `${sim.projectedDeltaAttendees > 0 ? '+' : ''}${sim.projectedDeltaAttendees.toFixed(2)}`}
                  </p>
                </div>
              </div>
              <p className="mt-2 font-mono text-[10.5px] text-muted">{sim.formula}</p>
              {sim.warnings.length ? (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[10.5px] leading-snug text-warn">
                  {sim.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              ) : null}
              <ul className="mt-2 list-disc space-y-0.5 border-t pl-4 pt-2 text-[10.5px] leading-snug text-faint">
                {sim.caveats.map((c) => <li key={c}>{c}</li>)}
                <li>{sim.capacityNote}</li>
              </ul>
              {!readOnly ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {!token ? (
                    <Button variant="secondary" disabled={busy} onClick={propose}>Propose this transfer</Button>
                  ) : (
                    <>
                      <Badge tone="accent">Awaiting your approval</Badge>
                      <Button variant="primary" disabled={busy} onClick={approve}>Approve and execute</Button>
                      <Button variant="ghost" disabled={busy} onClick={() => setToken(null)}>Cancel</Button>
                    </>
                  )}
                </div>
              ) : (
                <Note tone="info">This workspace is read-only, so the transfer can be simulated but not executed.</Note>
              )}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
