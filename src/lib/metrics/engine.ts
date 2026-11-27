/**
 * THE metrics engine. The dashboard, the API routes and the AI copilot all read
 * through these functions, so a number can never disagree between surfaces.
 *
 * Invariants:
 *  - every filter is an END-OF-SELECTED-DAY exclusive bound (next IST midnight)
 *  - only person_type='external' people count toward attendee metrics
 *  - only result='admitted' AND verification='verified' check-ins establish attendance
 *  - people, registrations and visitors are DISTINCT counts; platform events are sums
 *  - daily distinct counts are never summed to produce a cumulative unique count
 *  - a zero denominator yields null (rendered as N/A), never 0 and never Infinity
 */
import { all, get, scalar } from '@/db/client';
import { endOfDayExclusiveMs, startOfDayMs, istDateStr, dateRange, daysBetween } from '@/lib/time';
import { getWorkspace, type Workspace } from '@/lib/workspaces';
import type {
  Scope, CoreMetrics, Evidence, FunnelResult, FunnelStage, CampaignPerformance, CampaignRow,
  SeriesPoint, DataClass, RangeNote,
} from './types';

export const DEFAULT_ASSUMED_SHOW_UP = 0.8;

/** Safe division: null when the denominator is zero or missing. */
export function ratio(num: number, den: number): number | null {
  if (!den) return null;
  return num / den;
}

export function round(n: number | null, dp = 2): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function campaignFilter(campaignIds: string[] | undefined, col: string): { sql: string; params: string[] } {
  if (!campaignIds || campaignIds.length === 0) return { sql: '', params: [] };
  const marks = campaignIds.map(() => '?').join(',');
  return { sql: ` AND ${col} IN (${marks})`, params: campaignIds };
}

function rangeNote(w: Workspace, asOf: string): RangeNote {
  const coverage = `${w.history_start} to ${w.history_end}`;
  if (asOf < w.history_start) {
    return {
      outOfRange: true,
      coverage,
      message: `${asOf} is BEFORE the covered window (${coverage}). Counts are zero because no records exist yet, not because activity was zero.`,
    };
  }
  if (asOf > w.history_end) {
    return {
      outOfRange: true,
      coverage,
      message: `${asOf} is AFTER the covered window (${coverage}). Figures are shown at the last covered date; anything later is a forecast, not an observation.`,
    };
  }
  return { outOfRange: false, coverage };
}

export function dataClassFor(w: Workspace, asOf: string): DataClass {
  if (asOf > w.history_end) return 'forecast';
  return w.data_class as DataClass;
}

function eventStatus(w: Workspace, asOf: string): 'before' | 'during' | 'after' {
  const cut = endOfDayExclusiveMs(asOf);
  if (cut <= w.event_starts_ms) return 'before';
  if (startOfDayMs(asOf) > w.event_ends_ms) return 'after';
  return 'during';
}

// ---------------------------------------------------------------- building blocks

/** SQL fragment: people eligible as of the cut (external + already first seen). */
const ELIGIBLE_EXTERNAL = `
  SELECT person_id FROM people
   WHERE ws = ? AND person_type = 'external' AND first_seen_ms < ?
`;

/**
 * Latest eligible registration state per registration_id as of the cut.
 * "No later outcome appears in an earlier snapshot": only versions whose
 * effective_at precedes the cut are considered. Ties on effective_ms are broken
 * by history_id so a given as-of date always resolves to the same version.
 */
const LATEST_STATUS = `
  SELECT registration_id, person_id, status FROM (
    SELECT registration_id, person_id, status,
           ROW_NUMBER() OVER (PARTITION BY registration_id
                              ORDER BY effective_ms DESC, history_id DESC) AS rn
      FROM registration_history
     WHERE ws = ?1 AND effective_ms < ?2
  ) WHERE rn = 1
`;

export function countExternalPeople(ws: string, asOf: string, touch?: 'campaign' | 'walk_in'): number {
  const cut = endOfDayExclusiveMs(asOf);
  const extra = touch ? ' AND first_touch_source = ?' : '';
  const params: unknown[] = [ws, cut];
  if (touch) params.push(touch);
  return scalar<number>(
    `SELECT count(DISTINCT person_id) AS n FROM people
      WHERE ws = ? AND person_type = 'external' AND first_seen_ms < ?${extra}`,
    params,
  );
}

export function countRegisteredExternalPeople(ws: string, asOf: string, campaignIds?: string[]): number {
  const cut = endOfDayExclusiveMs(asOf);
  const f = campaignFilter(campaignIds, 'p.first_campaign_id');
  return scalar<number>(
    `SELECT count(DISTINCT r.person_id) AS n
       FROM registrations r
       JOIN people p ON p.ws = r.ws AND p.person_id = r.person_id
      WHERE r.ws = ? AND r.registered_ms < ?
        AND p.person_type = 'external' AND p.first_seen_ms < ?${f.sql}`,
    [ws, cut, cut, ...f.params],
  );
}

export interface StatusCounts {
  confirmed: number;
  cancelled: number;
  waitlisted: number;
  interested: number;
  total: number;
}

/** Distinct external people by latest eligible registration state. */
export function statusCounts(ws: string, asOf: string, campaignIds?: string[]): StatusCounts {
  const cut = endOfDayExclusiveMs(asOf);
  const f = campaignFilter(campaignIds, 'p.first_campaign_id');
  const rows = all<{ status: string; n: number }>(
    `WITH latest AS (${LATEST_STATUS})
     SELECT l.status AS status, count(DISTINCT l.person_id) AS n
       FROM latest l
       JOIN people p ON p.ws = ?1 AND p.person_id = l.person_id
      WHERE p.person_type = 'external' AND p.first_seen_ms < ?2${f.sql}
      GROUP BY l.status`,
    [ws, cut, ...f.params],
  );
  const out: StatusCounts = { confirmed: 0, cancelled: 0, waitlisted: 0, interested: 0, total: 0 };
  for (const r of rows) {
    if (r.status in out) (out as unknown as Record<string, number>)[r.status] = r.n;
    out.total += r.n;
  }
  return out;
}

/** Cumulative distinct external people with at least one admitted+verified check-in. */
export function countUniqueVerifiedVisitors(ws: string, asOf: string, campaignIds?: string[]): number {
  const cut = endOfDayExclusiveMs(asOf);
  const f = campaignFilter(campaignIds, 'p.first_campaign_id');
  return scalar<number>(
    `SELECT count(DISTINCT c.person_id) AS n
       FROM checkins c
       JOIN people p ON p.ws = c.ws AND p.person_id = c.person_id
      WHERE c.ws = ? AND c.occurred_ms < ?
        AND c.result = 'admitted' AND c.verification = 'verified'
        AND p.person_type = 'external' AND p.first_seen_ms < ?${f.sql}`,
    [ws, cut, cut, ...f.params],
  );
}

/** Distinct verified visitors on one specific IST day. Never summed across days. */
export function dayDistinctVerified(ws: string, date: string): number {
  const from = startOfDayMs(date);
  const to = from + 86_400_000;
  return scalar<number>(
    `SELECT count(DISTINCT c.person_id) AS n
       FROM checkins c
       JOIN people p ON p.ws = c.ws AND p.person_id = c.person_id
      WHERE c.ws = ? AND c.occurred_ms >= ? AND c.occurred_ms < ?
        AND c.result = 'admitted' AND c.verification = 'verified'
        AND p.person_type = 'external'`,
    [ws, from, to],
  );
}

/** Net posted marketing spend: debits less credits, on posting date. */
export function netSpend(ws: string, asOf: string, campaignIds?: string[]): number {
  const cut = endOfDayExclusiveMs(asOf);
  const f = campaignFilter(campaignIds, 'campaign_id');
  return scalar<number>(
    `SELECT COALESCE(SUM(marketing_spend_inr), 0) AS n FROM campaign_daily
      WHERE ws = ? AND activity_ms < ?${f.sql}`,
    [ws, cut, ...f.params],
  );
}

export interface TargetRow {
  effective_at: string;
  identified_external_people_goal: number | null;
  registration_goal: number | null;
  unique_external_visitors_goal: number | null;
  marketing_budget_inr: number | null;
  target_version: string;
}

/** The target version in force at the end of the selected day. */
export function effectiveTarget(ws: string, asOf: string): TargetRow | undefined {
  const cut = endOfDayExclusiveMs(asOf);
  return get<TargetRow>(
    `SELECT effective_at, identified_external_people_goal, registration_goal,
            unique_external_visitors_goal, marketing_budget_inr, target_version
       FROM targets WHERE ws = ? AND effective_ms < ?
      ORDER BY effective_ms DESC LIMIT 1`,
    [ws, cut],
  );
}

// ------------------------------------------------------------------- core

export function coreMetrics(scope: Scope): CoreMetrics {
  const { ws, asOf, campaignIds } = scope;
  const w = getWorkspace(ws);
  const cut = endOfDayExclusiveMs(asOf);
  const f = campaignFilter(campaignIds, 'p.first_campaign_id');
  const fc = campaignFilter(campaignIds, 'campaign_id');

  const externalPeople = campaignIds?.length
    ? scalar<number>(
        `SELECT count(DISTINCT person_id) AS n FROM people p
          WHERE ws = ? AND person_type='external' AND first_seen_ms < ?${f.sql}`,
        [ws, cut, ...f.params],
      )
    : countExternalPeople(ws, asOf);
  const campaignIdentifiedPeople = campaignIds?.length
    ? externalPeople
    : countExternalPeople(ws, asOf, 'campaign');
  const walkInIdentities = campaignIds?.length ? 0 : countExternalPeople(ws, asOf, 'walk_in');

  const registeredExternalPeople = countRegisteredExternalPeople(ws, asOf, campaignIds);
  const st = statusCounts(ws, asOf, campaignIds);
  const uniqueVerifiedVisitors = countUniqueVerifiedVisitors(ws, asOf, campaignIds);

  const registeredVerifiedAttendees = scalar<number>(
    `SELECT count(DISTINCT c.person_id) AS n
       FROM checkins c
       JOIN people p ON p.ws = c.ws AND p.person_id = c.person_id
      WHERE c.ws = ? AND c.occurred_ms < ? AND c.result='admitted' AND c.verification='verified'
        AND p.person_type='external' AND p.first_seen_ms < ?${f.sql}
        AND EXISTS (SELECT 1 FROM registrations r
                     WHERE r.ws = c.ws AND r.person_id = c.person_id AND r.registered_ms < ?)`,
    [ws, cut, cut, ...f.params, cut],
  );

  const spend = netSpend(ws, asOf, campaignIds);
  const target = effectiveTarget(ws, asOf);

  const anon = get<{
    impressions: number; clicks: number; reach: number; sessions: number; starts: number;
  }>(
    `SELECT COALESCE(SUM(impressions),0) AS impressions, COALESCE(SUM(clicks),0) AS clicks,
            COALESCE(SUM(reported_reach),0) AS reach, COALESCE(SUM(landing_page_sessions),0) AS sessions,
            COALESCE(SUM(registration_starts),0) AS starts
       FROM campaign_daily WHERE ws = ? AND activity_ms < ?${fc.sql}`,
    [ws, cut, ...fc.params],
  ) ?? { impressions: 0, clicks: 0, reach: 0, sessions: 0, starts: 0 };

  const excludedNonExternalPeople = scalar<number>(
    `SELECT count(*) AS n FROM people WHERE ws = ? AND person_type <> 'external' AND first_seen_ms < ?`,
    [ws, cut],
  );
  const optedOutPeople = scalar<number>(
    `SELECT count(DISTINCT i.person_id) AS n FROM interactions i
      WHERE i.ws = ? AND i.event_type = 'opted_out' AND i.occurred_ms < ?`,
    [ws, cut],
  );

  // Day-specific attendance for the event days that have already happened.
  const dayAttendance: { date: string; distinctVerified: number }[] = [];
  const evStart = istDateStr(w.event_starts_ms);
  const evEnd = istDateStr(w.event_ends_ms);
  for (const d of dateRange(evStart, evEnd)) {
    if (startOfDayMs(d) < cut) dayAttendance.push({ date: d, distinctVerified: dayDistinctVerified(ws, d) });
  }

  const costPerVerifiedVisitorInr = round(ratio(spend, uniqueVerifiedVisitors), 4);
  const evidence: Record<string, Evidence> = {
    externalPeople: {
      metric: 'Identified external people',
      tables: ['people'],
      filters: [`ws = ${ws}`, `person_type = 'external'`, `first_seen_at < ${asOf} 24:00 IST`],
      formula: 'COUNT(DISTINCT person_id)',
      notes: [
        'Identity is established by first_seen_at, so a person is counted from the day they first appear.',
        `${excludedNonExternalPeople} internal / staff / test identities are excluded.`,
      ],
    },
    registeredExternalPeople: {
      metric: 'Registered external people',
      tables: ['registrations', 'people'],
      filters: [`registered_at < ${asOf} 24:00 IST`, `person_type = 'external'`],
      formula: 'COUNT(DISTINCT registrations.person_id)',
      notes: [
        'Counted regardless of the latest status - a cancellation does not remove the registration.',
        'A second registration for the same person is not a second person.',
      ],
    },
    confirmedExternalPeople: {
      metric: 'Confirmed external people',
      tables: ['registration_history', 'people'],
      filters: [`effective_at < ${asOf} 24:00 IST`, 'latest eligible version per registration_id', `status = 'confirmed'`],
      formula: 'COUNT(DISTINCT person_id) over the latest eligible status version',
      notes: ['Reconfirmation after a cancellation updates the same registration, so the person is counted once.'],
    },
    uniqueVerifiedVisitors: {
      metric: 'Unique verified external visitors',
      tables: ['checkins', 'people'],
      filters: [
        `occurred_at < ${asOf} 24:00 IST`,
        `result = 'admitted'`,
        `verification = 'verified'`,
        `person_type = 'external'`,
      ],
      formula: 'COUNT(DISTINCT checkins.person_id)',
      notes: [
        'Deduplicated across days, across scanner and manual sources, and across repeat admissions.',
        'Day-specific counts are reported separately and are never summed to reach this number.',
      ],
    },
    netSpendInr: {
      metric: 'Net posted marketing spend',
      tables: ['campaign_daily'],
      filters: [`activity_date <= ${asOf} (IST)`],
      formula: 'SUM(marketing_spend_inr) over deduplicated activity_id',
      notes: ['Net of vendor credits, which reduce spend from their posting date onward, not retroactively.'],
    },
    approvedBudgetInr: {
      metric: 'Approved marketing budget',
      tables: ['targets'],
      filters: [`effective_at < ${asOf} 24:00 IST`],
      formula: 'marketing_budget_inr from the latest effective target version',
      notes: target ? [`In force: "${target.target_version}" effective ${target.effective_at}.`] : ['No target version is in force yet at this date.'],
    },
    costPerVerifiedVisitorInr: {
      metric: 'Cost per verified external visitor',
      tables: ['campaign_daily', 'checkins', 'people'],
      filters: [`as of ${asOf} 24:00 IST`],
      formula: 'net posted spend / unique verified external visitors',
      notes: uniqueVerifiedVisitors
        ? ['Realized figure: both numerator and denominator are observed at this date.']
        : ['Not available: no verified visitor exists yet at this date, so the denominator is zero.'],
    },
    ctr: {
      metric: 'CTR',
      tables: ['campaign_daily'],
      filters: [`activity_date <= ${asOf}`],
      formula: 'SUM(clicks) / SUM(impressions)',
      notes: ['Anonymous platform events. Not people, and not registrations.'],
    },
  };

  return {
    ws,
    workspaceLabel: w.label,
    asOf,
    dataClass: dataClassFor(w, asOf),
    dataNote: w.data_note,
    range: rangeNote(w, asOf),
    eventStatus: eventStatus(w, asOf),
    externalPeople,
    campaignIdentifiedPeople,
    walkInIdentities,
    registeredExternalPeople,
    confirmedExternalPeople: st.confirmed,
    cancelledExternalPeople: st.cancelled,
    waitlistedExternalPeople: st.waitlisted,
    interestedExternalPeople: st.interested,
    uniqueVerifiedVisitors,
    registeredVerifiedAttendees,
    unregisteredVerifiedVisitors: uniqueVerifiedVisitors - registeredVerifiedAttendees,
    dayAttendance,
    netSpendInr: spend,
    approvedBudgetInr: target?.marketing_budget_inr ?? null,
    targetVersion: target?.target_version ?? null,
    targetEffectiveAt: target?.effective_at ?? null,
    targetExternalPeople: target?.identified_external_people_goal ?? null,
    targetRegistrations: target?.registration_goal ?? null,
    targetUniqueVisitors: target?.unique_external_visitors_goal ?? null,
    costPerVerifiedVisitorInr,
    costPerRegisteredPersonInr: round(ratio(spend, registeredExternalPeople), 4),
    cpaBasis: uniqueVerifiedVisitors > 0 ? 'actual' : 'not_yet_available',
    impressions: anon.impressions,
    clicks: anon.clicks,
    reportedReachSum: anon.reach,
    landingSessions: anon.sessions,
    registrationStarts: anon.starts,
    ctr: round(ratio(anon.clicks, anon.impressions), 6),
    excludedNonExternalPeople,
    optedOutPeople,
    evidence,
  };
}

// ----------------------------------------------------------------- funnel

export function funnel(scope: Scope): FunnelResult {
  const m = coreMetrics(scope);
  const stages: FunnelStage[] = [];

  const push = (key: string, label: string, value: number, prev: number | null, basis: string) => {
    stages.push({
      key,
      label,
      value,
      conversionFromPrev: prev === null ? null : ratio(value, prev),
      dropOff: prev === null ? null : prev - value,
      basis,
    });
  };

  push('identified', 'Identified external people', m.externalPeople, null,
    'Distinct external identities with first_seen_at on or before the selected day.');
  push('registered', 'Registered', m.registeredExternalPeople, m.externalPeople,
    'Distinct external people holding a registration, regardless of latest status.');
  push('confirmed', 'Confirmed', m.confirmedExternalPeople, m.registeredExternalPeople,
    'Latest eligible registration state is confirmed.');
  push('attended', 'Verified attendance (registered)', m.registeredVerifiedAttendees, m.confirmedExternalPeople,
    'Registered external people with an admitted+verified check-in.');

  let biggest: FunnelResult['biggestDropOff'] = null;
  for (let i = 1; i < stages.length; i += 1) {
    const lost = stages[i].dropOff ?? 0;
    const prev = stages[i - 1].value;
    const rate = prev ? lost / prev : 0;
    if (!biggest || lost > biggest.lost) {
      biggest = { from: stages[i - 1].label, to: stages[i].label, lost, rate };
    }
  }

  return {
    asOf: scope.asOf,
    ws: scope.ws,
    dataClass: m.dataClass,
    anonymous: [
      { key: 'impressions', label: 'Impressions', value: m.impressions, note: 'Anonymous platform events, not people.' },
      { key: 'clicks', label: 'Clicks', value: m.clicks, note: 'Anonymous platform events, not registrations.' },
      { key: 'sessions', label: 'Landing sessions', value: m.landingSessions, note: 'Includes unidentified and repeat sessions.' },
      { key: 'starts', label: 'Registration starts', value: m.registrationStarts, note: 'Form-start events, not completed registrations.' },
      { key: 'reach', label: 'Reported reach (summed)', value: m.reportedReachSum, note: 'Summed platform reach. NOT globally unique people - cross-day overlap is not supplied.' },
    ],
    stages,
    biggestDropOff: biggest,
    evidence: {
      metric: 'Acquisition funnel',
      tables: ['people', 'registrations', 'registration_history', 'checkins', 'campaign_daily'],
      filters: [`ws = ${scope.ws}`, `as of ${scope.asOf} 24:00 IST`, `person_type = 'external'`],
      formula:
        'identified -> registered -> confirmed -> verified attendance, each a DISTINCT person count at the same cut-off',
      notes: [
        'The anonymous block above the funnel is kept separate on purpose: event counts and person counts are not the same unit and cannot be divided into each other.',
        'Walk-in visitors enter at the attendance stage without a registration, so verified attendance overall can exceed the registered path.',
      ],
    },
  };
}

// -------------------------------------------------------------- campaigns

export function campaignPerformance(
  scope: Scope,
  assumedShowUp = DEFAULT_ASSUMED_SHOW_UP,
): CampaignPerformance {
  const { ws, asOf } = scope;
  const w = getWorkspace(ws);
  const cut = endOfDayExclusiveMs(asOf);

  const camps = all<{
    campaign_id: string; campaign_name: string; channel: string; owner_id: string | null;
    owner_name: string | null; status: string; bet_key: string | null;
    allocated_inr: number; committed_inr: number;
  }>(
    `SELECT campaign_id, campaign_name, channel, owner_id, owner_name, status, bet_key,
            allocated_inr, committed_inr
       FROM campaigns WHERE ws = ? ORDER BY campaign_name`,
    [ws],
  );

  const spendRows = all<{ campaign_id: string; spend: number; impressions: number; clicks: number; reach: number; sessions: number; starts: number }>(
    `SELECT campaign_id, COALESCE(SUM(marketing_spend_inr),0) AS spend,
            COALESCE(SUM(impressions),0) AS impressions, COALESCE(SUM(clicks),0) AS clicks,
            COALESCE(SUM(reported_reach),0) AS reach, COALESCE(SUM(landing_page_sessions),0) AS sessions,
            COALESCE(SUM(registration_starts),0) AS starts
       FROM campaign_daily WHERE ws = ? AND activity_ms < ? GROUP BY campaign_id`,
    [ws, cut],
  );
  const spendBy = new Map(spendRows.map((r) => [r.campaign_id, r]));

  const prospectRows = all<{ campaign_id: string; n: number }>(
    `SELECT first_campaign_id AS campaign_id, count(DISTINCT person_id) AS n
       FROM people WHERE ws = ? AND person_type='external' AND first_seen_ms < ?
        AND first_campaign_id IS NOT NULL GROUP BY first_campaign_id`,
    [ws, cut],
  );
  const prospectBy = new Map(prospectRows.map((r) => [r.campaign_id, r.n]));

  const recordedRegRows = all<{ campaign_id: string; n: number }>(
    `SELECT r.campaign_id AS campaign_id, count(DISTINCT r.person_id) AS n
       FROM registrations r JOIN people p ON p.ws = r.ws AND p.person_id = r.person_id
      WHERE r.ws = ? AND r.registered_ms < ? AND p.person_type='external' AND p.first_seen_ms < ?
        AND r.campaign_id IS NOT NULL GROUP BY r.campaign_id`,
    [ws, cut, cut],
  );
  const recordedRegBy = new Map(recordedRegRows.map((r) => [r.campaign_id, r.n]));

  const ftRegRows = all<{ campaign_id: string; n: number }>(
    `SELECT p.first_campaign_id AS campaign_id, count(DISTINCT p.person_id) AS n
       FROM people p
      WHERE p.ws = ? AND p.person_type='external' AND p.first_seen_ms < ?
        AND p.first_campaign_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM registrations r WHERE r.ws = p.ws AND r.person_id = p.person_id AND r.registered_ms < ?)
      GROUP BY p.first_campaign_id`,
    [ws, cut, cut],
  );
  const ftRegBy = new Map(ftRegRows.map((r) => [r.campaign_id, r.n]));

  const attRows = all<{ campaign_id: string; n: number }>(
    `SELECT p.first_campaign_id AS campaign_id, count(DISTINCT p.person_id) AS n
       FROM people p
      WHERE p.ws = ? AND p.person_type='external' AND p.first_seen_ms < ?
        AND p.first_campaign_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM checkins c WHERE c.ws = p.ws AND c.person_id = p.person_id
                      AND c.occurred_ms < ? AND c.result='admitted' AND c.verification='verified')
      GROUP BY p.first_campaign_id`,
    [ws, cut, cut],
  );
  const attBy = new Map(attRows.map((r) => [r.campaign_id, r.n]));

  const anyAttendance = countUniqueVerifiedVisitors(ws, asOf) > 0;

  const rows: CampaignRow[] = camps
    .filter((c) => !scope.campaignIds?.length || scope.campaignIds.includes(c.campaign_id))
    .map((c) => {
      const s = spendBy.get(c.campaign_id);
      const spend = s?.spend ?? 0;
      const prospects = prospectBy.get(c.campaign_id) ?? 0;
      const recordedRegs = recordedRegBy.get(c.campaign_id) ?? 0;
      const ftRegs = ftRegBy.get(c.campaign_id) ?? 0;
      const attendees = attBy.get(c.campaign_id) ?? 0;
      const clicks = s?.clicks ?? 0;
      const impressions = s?.impressions ?? 0;
      const projected = anyAttendance ? null : round(ratio(spend, recordedRegs * assumedShowUp), 2);
      return {
        campaignId: c.campaign_id,
        campaignName: c.campaign_name,
        channel: c.channel,
        ownerId: c.owner_id,
        ownerName: c.owner_name,
        status: c.status,
        betKey: c.bet_key,
        allocatedInr: c.allocated_inr,
        committedInr: c.committed_inr,
        spendInr: spend,
        firstTouchProspects: prospects,
        registrationsRecordedSource: recordedRegs,
        firstTouchRegistered: ftRegs,
        firstTouchAttendees: attendees,
        impressions,
        clicks,
        ctr: round(ratio(clicks, impressions), 6),
        landingSessions: s?.sessions ?? 0,
        registrationStarts: s?.starts ?? 0,
        reportedReachSum: s?.reach ?? 0,
        costPerFirstTouchProspectInr: round(ratio(spend, prospects), 2),
        costPerRegistrationInr: round(ratio(spend, recordedRegs), 2),
        costPerAttendeeInr: attendees > 0 ? round(ratio(spend, attendees), 4) : null,
        projectedCostPerAttendeeInr: projected,
        cpaBasis: attendees > 0 ? 'actual' : projected !== null ? 'projected' : 'not_available',
        registrationConversion: round(ratio(ftRegs, prospects), 6),
        showUpRate: round(ratio(attendees, ftRegs), 6),
      } satisfies CampaignRow;
    });

  return {
    asOf,
    ws,
    dataClass: dataClassFor(w, asOf),
    rows,
    assumedShowUpRate: assumedShowUp,
    evidence: {
      metric: 'Campaign performance',
      tables: ['campaigns', 'campaign_daily', 'people', 'registrations', 'checkins'],
      filters: [`ws = ${ws}`, `as of ${asOf} 24:00 IST`, `person_type = 'external'`],
      formula:
        'first-touch prospects = COUNT(DISTINCT people.person_id) BY people.first_campaign_id; ' +
        'first-touch attendees = those people with an admitted+verified check-in; ' +
        'registrations (recorded source) = COUNT(DISTINCT person_id) BY registrations.campaign_id',
      notes: [
        'First-touch attribution and the registration-recorded source are DIFFERENT dimensions and are shown side by side on purpose - they disagree for every campaign.',
        'Attribution describes a source relationship. It is not causal lift and must not be read as "this campaign caused these attendees".',
        anyAttendance
          ? 'CPA shown is realized: spend / first-touch verified attendees.'
          : `No verified attendance exists yet, so CPA is PROJECTED: spend / (registrations x ${assumedShowUp} assumed show-up).`,
      ],
    },
  };
}

// ---------------------------------------------------------------- series

/** Cumulative-as-of series. Each point is an independent as-of query. */
export function dailySeries(scope: Scope, stepDays = 1): SeriesPoint[] {
  const w = getWorkspace(scope.ws);
  const from = w.history_start;
  const to = scope.asOf < w.history_end ? scope.asOf : w.history_end;
  if (daysBetween(from, to) < 0) return [];
  const dates = dateRange(from, to);
  const picked = dates.filter((_, i) => i % stepDays === 0 || i === dates.length - 1);

  const dailySpend = new Map<string, number>();
  for (const r of all<{ d: string; n: number }>(
    `SELECT activity_date AS d, COALESCE(SUM(marketing_spend_inr),0) AS n
       FROM campaign_daily WHERE ws = ? GROUP BY activity_date`,
    [scope.ws],
  )) dailySpend.set(r.d, r.n);

  const dailyRegs = new Map<string, number>();
  for (const r of all<{ d: string; n: number }>(
    `SELECT substr(registered_at,1,10) AS d, count(*) AS n
       FROM registrations WHERE ws = ? GROUP BY d`,
    [scope.ws],
  )) dailyRegs.set(r.d, r.n);

  return picked.map((date) => {
    const st = statusCounts(scope.ws, date);
    return {
      date,
      externalPeople: countExternalPeople(scope.ws, date),
      registeredPeople: countRegisteredExternalPeople(scope.ws, date),
      confirmedPeople: st.confirmed,
      uniqueVerifiedVisitors: countUniqueVerifiedVisitors(scope.ws, date),
      netSpendInr: netSpend(scope.ws, date),
      dailySpendInr: dailySpend.get(date) ?? 0,
      dailyRegistrations: dailyRegs.get(date) ?? 0,
    };
  });
}

// ------------------------------------------------------- check-in quality

export interface CheckinQuality {
  asOf: string;
  /** Rows in the source sheet, before deduplication (from the import run). */
  sourceRowsRaw: number;
  /** Rows stored after dropping exact duplicate event_ids. */
  storedRows: number;
  duplicateEventIdRowsIgnored: number;
  rowsAtAsOf: number;
  byResultVerification: { result: string; verification: string; source: string; rows: number; distinctPeople: number }[];
  qualifyingRows: number;
  distinctQualifyingPeople: number;
  nonExternalRows: number;
  repeatVisitorPeople: number;
  explanation: string[];
}

/** Explains why the check-in row count is not the visitor count. */
export function checkinQuality(scope: Scope): CheckinQuality {
  const { ws, asOf } = scope;
  const cut = endOfDayExclusiveMs(asOf);
  const run = get<{ rows_raw: number; rows_loaded: number; duplicate_ids: number }>(
    `SELECT rows_raw, rows_loaded, duplicate_ids FROM import_runs
      WHERE ws = ? AND target_table = 'checkins' ORDER BY id DESC LIMIT 1`,
    [ws],
  );
  const storedRows = scalar<number>('SELECT count(*) AS n FROM checkins WHERE ws = ?', [ws]);
  const rowsAtAsOf = scalar<number>(
    'SELECT count(*) AS n FROM checkins WHERE ws = ? AND occurred_ms < ?', [ws, cut],
  );
  const byResultVerification = all<{ result: string; verification: string; source: string; rows: number; distinctPeople: number }>(
    `SELECT result, verification, source, count(*) AS rows, count(DISTINCT person_id) AS distinctPeople
       FROM checkins WHERE ws = ? AND occurred_ms < ?
      GROUP BY result, verification, source ORDER BY result, verification, source`,
    [ws, cut],
  );
  const qualifyingRows = scalar<number>(
    `SELECT count(*) AS n FROM checkins WHERE ws = ? AND occurred_ms < ? AND result='admitted' AND verification='verified'`,
    [ws, cut],
  );
  const distinctQualifyingPeople = countUniqueVerifiedVisitors(ws, asOf);
  const nonExternalRows = scalar<number>(
    `SELECT count(*) AS n FROM checkins c JOIN people p ON p.ws=c.ws AND p.person_id=c.person_id
      WHERE c.ws = ? AND c.occurred_ms < ? AND p.person_type <> 'external'`,
    [ws, cut],
  );
  const repeatVisitorPeople = scalar<number>(
    `SELECT count(*) AS n FROM (
       SELECT c.person_id FROM checkins c JOIN people p ON p.ws=c.ws AND p.person_id=c.person_id
        WHERE c.ws = ? AND c.occurred_ms < ? AND c.result='admitted' AND c.verification='verified'
          AND p.person_type='external'
        GROUP BY c.person_id HAVING count(DISTINCT substr(c.occurred_at,1,10)) > 1)`,
    [ws, cut],
  );

  const sourceRowsRaw = run?.rows_raw ?? storedRows;
  const duplicateEventIdRowsIgnored = run?.duplicate_ids ?? 0;

  return {
    asOf,
    sourceRowsRaw,
    storedRows,
    duplicateEventIdRowsIgnored,
    rowsAtAsOf,
    byResultVerification,
    qualifyingRows,
    distinctQualifyingPeople,
    nonExternalRows,
    repeatVisitorPeople,
    explanation: [
      `The source sheet holds ${sourceRowsRaw} check-in rows. A row is an admission ATTEMPT, not a visitor.`,
      `${duplicateEventIdRowsIgnored} row(s) repeat an existing event_id (import retries) and count once, leaving ${storedRows} stored rows.`,
      `${rowsAtAsOf} of those rows occur on or before ${asOf}.`,
      `Only ${qualifyingRows} are both admitted and verified; denied and unverified observations do not establish attendance.`,
      `${nonExternalRows} rows belong to internal, staff or test identities and are excluded from attendee metrics.`,
      `${repeatVisitorPeople} people were verified on more than one day, so their rows collapse into one visitor each.`,
      `After deduplicating person identity across days and sources: ${distinctQualifyingPeople} unique verified external visitors.`,
    ],
  };
}

// ------------------------------------------------------------ drilldown

export const DRILLDOWN_DIMENSIONS = {
  campaign: { label: 'First-touch campaign', table: 'people', column: 'first_campaign_id' },
  first_touch_source: { label: 'First-touch source', table: 'people', column: 'first_touch_source' },
  person_type: { label: 'Person type', table: 'people', column: 'person_type' },
  owner: { label: 'Owner', table: 'people', column: 'owner_id' },
  latest_status: { label: 'Latest registration status', table: 'registration_history', column: 'status' },
  checkin_result: { label: 'Check-in result', table: 'checkins', column: 'result' },
  checkin_verification: { label: 'Check-in verification', table: 'checkins', column: 'verification' },
  checkin_source: { label: 'Check-in source', table: 'checkins', column: 'source' },
  interaction_type: { label: 'Interaction type', table: 'interactions', column: 'event_type' },
  platform: { label: 'Reporting platform', table: 'campaign_daily', column: 'platform' },
} as const;

export type DrilldownDimension = keyof typeof DRILLDOWN_DIMENSIONS;

export interface DrilldownRow {
  key: string;
  label: string;
  count: number;
  distinctPeople?: number;
}

/**
 * Whitelisted, parameterised drilldown. There is no free-form SQL path into
 * the database from the UI or the copilot.
 */
export function sourceDrilldown(scope: Scope, dimension: DrilldownDimension): {
  dimension: string;
  rows: DrilldownRow[];
  evidence: Evidence;
} {
  const spec = DRILLDOWN_DIMENSIONS[dimension];
  if (!spec) throw new Error(`Unsupported drilldown dimension: ${dimension}`);
  const { ws, asOf } = scope;
  const cut = endOfDayExclusiveMs(asOf);
  let rows: DrilldownRow[] = [];

  if (spec.table === 'people') {
    rows = all<{ key: string; count: number }>(
      `SELECT COALESCE(${spec.column}, '(none)') AS key, count(DISTINCT person_id) AS count
         FROM people WHERE ws = ? AND first_seen_ms < ? GROUP BY key ORDER BY count DESC`,
      [ws, cut],
    ).map((r) => ({ key: r.key, label: r.key, count: r.count, distinctPeople: r.count }));
  } else if (spec.table === 'checkins') {
    rows = all<{ key: string; count: number; dp: number }>(
      `SELECT COALESCE(${spec.column}, '(none)') AS key, count(*) AS count, count(DISTINCT person_id) AS dp
         FROM checkins WHERE ws = ? AND occurred_ms < ? GROUP BY key ORDER BY count DESC`,
      [ws, cut],
    ).map((r) => ({ key: r.key, label: r.key, count: r.count, distinctPeople: r.dp }));
  } else if (spec.table === 'interactions') {
    rows = all<{ key: string; count: number; dp: number }>(
      `SELECT COALESCE(${spec.column}, '(none)') AS key, count(*) AS count, count(DISTINCT person_id) AS dp
         FROM interactions WHERE ws = ? AND occurred_ms < ? GROUP BY key ORDER BY count DESC`,
      [ws, cut],
    ).map((r) => ({ key: r.key, label: r.key, count: r.count, distinctPeople: r.dp }));
  } else if (spec.table === 'campaign_daily') {
    rows = all<{ key: string; count: number }>(
      `SELECT COALESCE(${spec.column}, '(none)') AS key, count(*) AS count
         FROM campaign_daily WHERE ws = ? AND activity_ms < ? GROUP BY key ORDER BY count DESC`,
      [ws, cut],
    ).map((r) => ({ key: r.key, label: r.key, count: r.count }));
  } else {
    // latest_status
    rows = all<{ key: string; count: number }>(
      `WITH latest AS (${LATEST_STATUS})
       SELECT l.status AS key, count(DISTINCT l.person_id) AS count
         FROM latest l JOIN people p ON p.ws = ?1 AND p.person_id = l.person_id
        WHERE p.person_type='external' AND p.first_seen_ms < ?2 GROUP BY key ORDER BY count DESC`,
      [ws, cut],
    ).map((r) => ({ key: r.key, label: r.key, count: r.count, distinctPeople: r.count }));
  }

  // Resolve campaign/owner IDs to readable names.
  if (dimension === 'campaign') {
    const names = new Map(
      all<{ campaign_id: string; campaign_name: string }>(
        'SELECT campaign_id, campaign_name FROM campaigns WHERE ws = ?', [ws],
      ).map((r) => [r.campaign_id, r.campaign_name]),
    );
    rows = rows.map((r) => ({ ...r, label: names.get(r.key) ?? r.label }));
  }
  if (dimension === 'owner') {
    const names = new Map(
      all<{ owner_id: string; owner_name: string }>('SELECT owner_id, owner_name FROM owners WHERE ws = ?', [ws])
        .map((r) => [r.owner_id, r.owner_name]),
    );
    rows = rows.map((r) => ({ ...r, label: names.get(r.key) ?? r.label }));
  }

  return {
    dimension: spec.label,
    rows,
    evidence: {
      metric: `Drilldown by ${spec.label}`,
      tables: [spec.table],
      filters: [`ws = ${ws}`, `as of ${asOf} 24:00 IST`],
      formula: `GROUP BY ${spec.table}.${spec.column}`,
      notes: [
        'Aggregate only - person names are never returned by this endpoint.',
        spec.table === 'checkins' || spec.table === 'interactions'
          ? 'Both a row count and a distinct-person count are shown because they answer different questions.'
          : 'Counts are distinct identities.',
      ],
    },
  };
}
