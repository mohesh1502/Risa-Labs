'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { useApp, useScoped } from '@/components/app-state';
import { PageHeader } from '@/components/shell';
import {
  Badge, Button, Card, CardHeader, DataClassBadge, Empty, ErrorBox, Loading, Meter, Note,
  Stat, TableWrap, Td, Th, fmtInr, fmtInt, fmtPct, fmtDate, cx, EvidenceButton, BandBadge,
} from '@/components/ui';
import { TrendChart, CompareBars, FunnelBars } from '@/components/charts';
import type { CoreMetrics, FunnelResult, CampaignPerformance, SeriesPoint } from '@/lib/metrics/types';

interface MetricsResponse {
  core: CoreMetrics;
  funnel: FunnelResult;
  campaigns: CampaignPerformance;
  series: SeriesPoint[];
  workspace: { label: string; dataClass: string; historyStart: string; historyEnd: string; eventName: string; kind: string };
}

interface ForecastResponse {
  forecast: {
    projectedUniqueAttendees: number; targetUniqueAttendees: number | null; gapToTarget: number | null;
    paceIndex: number | null; expectedRegistrationsAtThisDate: number | null; observedRegistrations: number;
    projectedCostPerAttendeeInr: number | null; warnings: string[]; eventStatus: string;
    showUpRate: number; capacity: { projectedPeakDay: number | null; dailyAdmissionsAssumption: number; flags: string[] };
  };
}

export default function CommandCenter() {
  const app = useApp();
  const { data, error, loading, reload } = useScoped<MetricsResponse>('/api/metrics', {
    parts: 'core,funnel,campaigns,series', step: 3,
  });
  const fc = useScoped<ForecastResponse>('/api/view', { parts: 'forecast' });

  const core = data?.core;
  const isPlan = app.workspace?.kind === 'plan';

  const alerts = useMemo(() => {
    if (!core || !data) return [];
    const out: { tone: 'bad' | 'warn' | 'ok' | 'info'; title: string; body: string; href?: string }[] = [];

    if (core.range.outOfRange && core.range.message) {
      out.push({ tone: 'warn', title: 'Selected date is outside the covered window', body: core.range.message });
    }

    // Pace against the target in force.
    if (core.targetUniqueVisitors && core.uniqueVerifiedVisitors > 0) {
      const pct = core.uniqueVerifiedVisitors / core.targetUniqueVisitors;
      out.push({
        tone: pct >= 1 ? 'ok' : pct >= 0.9 ? 'warn' : 'bad',
        title: pct >= 1 ? 'Attendance target met' : 'Attendance below target',
        body: `${fmtInt(core.uniqueVerifiedVisitors)} unique verified visitors against a goal of ${fmtInt(core.targetUniqueVisitors)} (${fmtPct(pct, 1)}).`,
      });
    }

    // Worst campaign on cost per attendee / projected CPA.
    const rows = data.campaigns.rows.filter((r) => (r.costPerAttendeeInr ?? r.projectedCostPerAttendeeInr) !== null);
    if (rows.length) {
      const worst = [...rows].sort((a, b) =>
        ((b.costPerAttendeeInr ?? b.projectedCostPerAttendeeInr)! - (a.costPerAttendeeInr ?? a.projectedCostPerAttendeeInr)!))[0];
      const best = [...rows].sort((a, b) =>
        ((a.costPerAttendeeInr ?? a.projectedCostPerAttendeeInr)! - (b.costPerAttendeeInr ?? b.projectedCostPerAttendeeInr)!))[0];
      const wv = worst.costPerAttendeeInr ?? worst.projectedCostPerAttendeeInr!;
      const bv = best.costPerAttendeeInr ?? best.projectedCostPerAttendeeInr!;
      out.push({
        tone: 'warn',
        title: `${worst.campaignName} is the most expensive channel`,
        body: `${fmtInr(wv, { decimals: 2 })} per attendee (${worst.cpaBasis}) versus ${fmtInr(bv, { decimals: 2 })} for ${best.campaignName} - a ${(wv / bv).toFixed(1)}x gap. Attribution only; not causal.`,
        href: '/growth-lab',
      });
    }

    // Largest funnel drop-off.
    const d = data.funnel.biggestDropOff;
    if (d && d.lost > 0) {
      out.push({
        tone: 'info',
        title: `Biggest drop-off: ${d.from} → ${d.to}`,
        body: `${fmtInt(d.lost)} people lost (${fmtPct(d.rate, 1)} of the previous stage).`,
      });
    }

    // Budget headroom.
    if (core.approvedBudgetInr) {
      const left = core.approvedBudgetInr - core.netSpendInr;
      out.push({
        tone: left < 0 ? 'bad' : 'info',
        title: left < 0 ? 'Spend has exceeded the approved budget' : 'Budget remaining',
        body: `${fmtInr(core.netSpendInr)} net posted of ${fmtInr(core.approvedBudgetInr)} approved under "${core.targetVersion}" - ${fmtInr(Math.abs(left))} ${left < 0 ? 'over' : 'left'}.`,
        href: '/decision-studio',
      });
    }
    return out;
  }, [core, data]);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (loading && !data) return <div className="space-y-4"><Loading rows={4} /><Loading rows={6} /></div>;
  if (!data || !core) return <Empty title="No data" />;

  const f = fc.data?.forecast;
  const attendanceTarget = core.targetUniqueVisitors;
  const showForecast = isPlan || core.eventStatus === 'before';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Command Center"
        subtitle={
          <>
            {data.workspace.eventName} · target vs actual as of <strong>{fmtDate(core.asOf)}</strong> (end of day IST).
            {' '}Every figure is labelled actual, simulated or forecast, and every card carries its source.
          </>
        }
        right={
          <>
            <DataClassBadge value={core.dataClass} />
            <Badge tone="outline">{core.eventStatus === 'before' ? 'Pre-event' : core.eventStatus === 'during' ? 'Event underway' : 'Post-event'}</Badge>
          </>
        }
      />

      {core.range.outOfRange && core.range.message ? (
        <Note tone="warn" title="Out-of-range date">{core.range.message}</Note>
      ) : null}

      {isPlan ? (
        <Note tone="info" title="This workspace is synthetic">
          {app.workspace?.dataNote}
        </Note>
      ) : null}

      {/* ------------------------------------------------------ KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Unique verified attendees"
          value={fmtInt(core.uniqueVerifiedVisitors)}
          badge={<DataClassBadge value={core.dataClass} />}
          evidence={core.evidence.uniqueVerifiedVisitors}
          target={attendanceTarget ? `goal ${fmtInt(attendanceTarget)} · ${fmtPct(core.uniqueVerifiedVisitors / attendanceTarget, 1)}` : 'no goal in force'}
          sub={core.uniqueVerifiedVisitors === 0 && core.eventStatus === 'before'
            ? 'Zero because the event has not happened yet at this date - not a failure.'
            : `${fmtInt(core.registeredVerifiedAttendees)} registered + ${fmtInt(core.unregisteredVerifiedVisitors)} walk-ins`}
          tone={attendanceTarget ? (core.uniqueVerifiedVisitors >= attendanceTarget ? 'ok' : core.uniqueVerifiedVisitors > 0 ? 'warn' : 'neutral') : 'neutral'}
        />
        <Stat
          label="Registered people"
          value={fmtInt(core.registeredExternalPeople)}
          evidence={core.evidence.registeredExternalPeople}
          target={core.targetRegistrations ? `goal ${fmtInt(core.targetRegistrations)} · ${fmtPct(core.registeredExternalPeople / core.targetRegistrations, 1)}` : undefined}
          sub={`${fmtInt(core.confirmedExternalPeople)} confirmed (${fmtPct(core.confirmedExternalPeople / Math.max(1, core.registeredExternalPeople), 1)})`}
        />
        <Stat
          label="Identified external people"
          value={fmtInt(core.externalPeople)}
          evidence={core.evidence.externalPeople}
          target={core.targetExternalPeople ? `goal ${fmtInt(core.targetExternalPeople)} · ${fmtPct(core.externalPeople / core.targetExternalPeople, 1)}` : undefined}
          sub={`${fmtInt(core.campaignIdentifiedPeople)} campaign + ${fmtInt(core.walkInIdentities)} walk-in`}
        />
        <Stat
          label={core.cpaBasis === 'actual' ? 'Cost per verified attendee' : 'Cost per attendee'}
          value={core.costPerVerifiedVisitorInr === null ? 'N/A' : fmtInr(core.costPerVerifiedVisitorInr, { decimals: 2 })}
          badge={<Badge tone={core.cpaBasis === 'actual' ? 'ok' : 'warn'}>{core.cpaBasis === 'actual' ? 'Actual' : 'Not yet'}</Badge>}
          evidence={core.evidence.costPerVerifiedVisitorInr}
          sub={core.cpaBasis === 'actual'
            ? `${fmtInr(core.netSpendInr)} net posted / ${fmtInt(core.uniqueVerifiedVisitors)} people`
            : 'No verified visitor exists yet, so there is no realized CPA. See the projection below.'}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Net posted spend"
          value={fmtInr(core.netSpendInr)}
          evidence={core.evidence.netSpendInr}
          target={core.approvedBudgetInr ? `of ${fmtInr(core.approvedBudgetInr)} approved` : 'no budget in force yet'}
          sub={core.approvedBudgetInr ? <Meter value={core.netSpendInr} target={core.approvedBudgetInr} tone={core.netSpendInr > core.approvedBudgetInr ? 'bad' : 'accent'} label="budget used" /> : undefined}
        />
        <Stat
          label="Target version in force"
          value={<span className="text-[15px] leading-snug">{core.targetVersion ?? 'None yet'}</span>}
          evidence={core.evidence.approvedBudgetInr}
          sub={core.targetEffectiveAt ? `effective ${core.targetEffectiveAt}` : 'No target version has taken effect at this date.'}
        />
        <Stat
          label="Confirmed"
          value={fmtInt(core.confirmedExternalPeople)}
          sub={`${fmtInt(core.cancelledExternalPeople)} cancelled · ${fmtInt(core.waitlistedExternalPeople)} waitlisted · ${fmtInt(core.interestedExternalPeople)} interested`}
          evidence={core.evidence.confirmedExternalPeople}
        />
        <Stat
          label="Opted out (distinct people)"
          value={fmtInt(core.optedOutPeople)}
          sub="Excluded from every messaging segment. Counted with a DISTINCT person count, not a row count."
        />
      </div>

      {/* ------------------------------------------------------- alerts */}
      {alerts.length ? (
        <Card>
          <CardHeader title="What needs attention" subtitle="Derived from the numbers above at this as-of date." />
          <ul className="grid gap-2.5 md:grid-cols-2">
            {alerts.map((a) => (
              <li
                key={a.title}
                className={cx(
                  'rounded-lg border p-3',
                  a.tone === 'bad' && 'border-bad/30 bg-bad/6',
                  a.tone === 'warn' && 'border-warn/30 bg-warn/6',
                  a.tone === 'ok' && 'border-ok/30 bg-ok/6',
                  a.tone === 'info' && 'border-line bg-surface2/50',
                )}
              >
                <p className="text-[12.5px] font-semibold text-fg">{a.title}</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{a.body}</p>
                {a.href ? (
                  <Link href={a.href} className="mt-1.5 inline-block text-[11px] font-medium text-accent hover:underline">
                    Open →
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {/* ------------------------------------------- funnel + forecast */}
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title="Acquisition funnel"
            subtitle="Distinct people at each stage, measured at the same cut-off."
            evidence={data.funnel.evidence}
            right={<DataClassBadge value={data.funnel.dataClass} />}
          />
          <FunnelBars stages={data.funnel.stages} />
          <div className="mt-4 border-t pt-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-faint">
              Anonymous platform events — not people
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {data.funnel.anonymous.map((a) => (
                <div key={a.key} className="rounded-lg bg-surface2/60 p-2" title={a.note}>
                  <p className="text-[10px] uppercase tracking-wide text-faint">{a.label}</p>
                  <p className="nums text-[15px] font-semibold">{fmtInt(a.value)}</p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
              Summed reported reach is not globally unique reach - cross-day identity overlap is not supplied.
              These counts are never divided into person counts.
            </p>
          </div>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {showForecast && f ? (
            <Card>
              <CardHeader
                title="Projected attendance"
                subtitle="Forecast from stated assumptions, not an observation."
                right={<DataClassBadge value="forecast" />}
              />
              <div className="flex items-baseline gap-2">
                <span className="nums text-[30px] font-semibold leading-none">{fmtInt(f.projectedUniqueAttendees)}</span>
                {f.targetUniqueAttendees ? (
                  <span className="text-[12px] text-muted">of {fmtInt(f.targetUniqueAttendees)} target</span>
                ) : null}
              </div>
              {f.gapToTarget !== null ? (
                <p className={cx('nums mt-1 text-[12px]', f.gapToTarget >= 0 ? 'text-ok' : 'text-warn')}>
                  {f.gapToTarget >= 0 ? '+' : ''}{fmtInt(f.gapToTarget)} vs target
                </p>
              ) : null}
              <dl className="mt-3 space-y-1.5 text-[11.5px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-faint">Show-up rate applied</dt>
                  <dd className="nums">{fmtPct(f.showUpRate, 2)}</dd>
                </div>
                {f.expectedRegistrationsAtThisDate !== null ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-faint">Registrations vs plan pace</dt>
                    <dd className="nums">{fmtInt(f.observedRegistrations)} / {fmtInt(f.expectedRegistrationsAtThisDate)}
                      {f.paceIndex !== null ? ` (${(f.paceIndex * 100).toFixed(0)}%)` : ''}</dd>
                  </div>
                ) : null}
                {f.projectedCostPerAttendeeInr !== null ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-faint">Projected cost per attendee</dt>
                    <dd className="nums">{fmtInr(f.projectedCostPerAttendeeInr, { decimals: 2 })}</dd>
                  </div>
                ) : null}
              </dl>
              {f.warnings.length ? (
                <ul className="mt-3 list-disc space-y-1 border-t pl-4 pt-2.5 text-[10.5px] leading-snug text-warn">
                  {f.warnings.slice(0, 2).map((w) => <li key={w}>{w}</li>)}
                </ul>
              ) : null}
              <Link href="/decision-studio" className="mt-3 inline-block text-[11.5px] font-medium text-accent hover:underline">
                Open the forecast and sensitivity →
              </Link>
            </Card>
          ) : null}

          {core.dayAttendance.length ? (
            <Card>
              <CardHeader
                title="Attendance by day"
                subtitle="Distinct people per day. These are never summed to get the unique total."
              />
              <ul className="space-y-2">
                {core.dayAttendance.map((d) => (
                  <li key={d.date} className="flex items-center justify-between gap-3">
                    <span className="text-[12px] text-muted">{fmtDate(d.date)}</span>
                    <span className="nums text-[14px] font-semibold">{fmtInt(d.distinctVerified)}</span>
                  </li>
                ))}
              </ul>
              <p className="nums mt-2.5 border-t pt-2.5 text-[11px] text-muted">
                Sum of day counts {fmtInt(core.dayAttendance.reduce((s, d) => s + d.distinctVerified, 0))} ·
                {' '}Unique people <strong>{fmtInt(core.uniqueVerifiedVisitors)}</strong>
              </p>
              <p className="mt-1 text-[10.5px] leading-snug text-faint">
                The difference is people who attended on more than one day. Summing daily distinct counts
                overstates unique attendance.
              </p>
            </Card>
          ) : null}
        </div>
      </div>

      {/* --------------------------------------------------- trajectory */}
      <Card>
        <CardHeader
          title="Trajectory"
          subtitle={`Cumulative as-of values from ${fmtDate(data.workspace.historyStart)} to the selected date. Each point is an independent as-of query.`}
          right={<DataClassBadge value={core.dataClass} />}
        />
        <TrendChart
          data={data.series as unknown as Record<string, unknown>[]}
          lines={[
            { key: 'externalPeople', label: 'Identified people' },
            { key: 'registeredPeople', label: 'Registered' },
            { key: 'confirmedPeople', label: 'Confirmed' },
            { key: 'uniqueVerifiedVisitors', label: 'Verified attendees' },
          ]}
          referenceY={attendanceTarget}
          referenceLabel="attendance goal"
          height={260}
        />
        <div className="mt-3 border-t pt-3">
          <TrendChart
            data={data.series as unknown as Record<string, unknown>[]}
            lines={[{ key: 'netSpendInr', label: 'Cumulative net posted spend', color: 'rgb(var(--chart-3))' }]}
            referenceY={core.approvedBudgetInr}
            referenceLabel="approved budget"
            yFormatter={(n) => fmtInr(n, { compact: true })}
            height={170}
          />
        </div>
      </Card>

      {/* ---------------------------------------------------- campaigns */}
      <Card>
        <CardHeader
          title="Campaign performance"
          subtitle="First-touch attribution for people; the recorded registration source is shown alongside. Attribution describes a source relationship, not causal lift."
          evidence={data.campaigns.evidence}
          right={<Link href="/growth-lab"><Button size="sm">Manage campaigns</Button></Link>}
        />
        <TableWrap>
          <thead>
            <tr>
              <Th>Campaign</Th>
              <Th align="right">Spend</Th>
              <Th align="right" title="People whose FIRST touch was this campaign">Prospects</Th>
              <Th align="right" title="Registrations whose recorded acquisition source is this campaign">Regs</Th>
              <Th align="right" title="Verified attendees whose first touch was this campaign">Attendees</Th>
              <Th align="right">Reg. conv.</Th>
              <Th align="right">Show-up</Th>
              <Th align="right">Cost / attendee</Th>
            </tr>
          </thead>
          <tbody>
            {data.campaigns.rows.map((r) => {
              const cpa = r.costPerAttendeeInr ?? r.projectedCostPerAttendeeInr;
              return (
                <tr key={r.campaignId} className="hover:bg-surface2/40">
                  <Td>
                    <span className="font-medium">{r.campaignName}</span>
                    <span className="mt-0.5 block text-[10.5px] text-faint">{r.channel} · {r.ownerName ?? 'unassigned'}</span>
                  </Td>
                  <Td align="right" nums>{fmtInr(r.spendInr)}</Td>
                  <Td align="right" nums>{fmtInt(r.firstTouchProspects)}</Td>
                  <Td align="right" nums>{fmtInt(r.registrationsRecordedSource)}</Td>
                  <Td align="right" nums>{fmtInt(r.firstTouchAttendees)}</Td>
                  <Td align="right" nums>{fmtPct(r.registrationConversion, 1)}</Td>
                  <Td align="right" nums>{fmtPct(r.showUpRate, 1)}</Td>
                  <Td align="right" nums>
                    {cpa === null ? <span className="text-faint">N/A</span> : (
                      <>
                        {fmtInr(cpa, { decimals: 2 })}
                        <span className="ml-1 text-[9.5px] uppercase text-faint">
                          {r.cpaBasis === 'actual' ? 'act' : r.cpaBasis === 'projected' ? 'proj' : ''}
                        </span>
                      </>
                    )}
                  </Td>
                </tr>
              );
            })}
            <tr className="bg-surface2/50 font-semibold">
              <Td>Total</Td>
              <Td align="right" nums>{fmtInr(data.campaigns.rows.reduce((s, r) => s + r.spendInr, 0))}</Td>
              <Td align="right" nums>{fmtInt(data.campaigns.rows.reduce((s, r) => s + r.firstTouchProspects, 0))}</Td>
              <Td align="right" nums>{fmtInt(data.campaigns.rows.reduce((s, r) => s + r.registrationsRecordedSource, 0))}</Td>
              <Td align="right" nums>{fmtInt(data.campaigns.rows.reduce((s, r) => s + r.firstTouchAttendees, 0))}</Td>
              <Td colSpan={3} />
            </tr>
          </tbody>
        </TableWrap>
        <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
          {data.campaigns.rows.some((r) => r.cpaBasis === 'projected')
            ? `"proj" means projected: spend / (registrations × ${data.campaigns.assumedShowUpRate * 100}% assumed show-up), because no verified attendance exists yet at this date. "act" is realized.`
            : 'Attendee counts are first-touch; walk-ins have no campaign and are excluded from these rows but included in the headline total.'}
        </p>
        <div className="mt-4 border-t pt-4">
          <CompareBars
            data={data.campaigns.rows.map((r) => ({
              name: r.campaignName.length > 18 ? `${r.campaignName.slice(0, 17)}…` : r.campaignName,
              cpa: r.costPerAttendeeInr ?? r.projectedCostPerAttendeeInr ?? 0,
            }))}
            xKey="name"
            bars={[{ key: 'cpa', label: 'Cost per attendee (INR)' }]}
            yFormatter={(n) => fmtInr(n)}
            horizontal
            height={Math.max(180, data.campaigns.rows.length * 34)}
          />
        </div>
      </Card>
    </div>
  );
}
