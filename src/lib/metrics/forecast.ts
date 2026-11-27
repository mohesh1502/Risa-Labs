/**
 * Attendance forecast.
 *
 * Formula (stated in full on screen, because the inputs are assumptions):
 *
 *   before the event
 *     projected unique attendees
 *       = projected total unique registrations x show-up rate + projected distinct walk-ins
 *
 *   once the event is underway
 *     projected unique attendees
 *       = ACTUAL unique verified visitors
 *       + remaining eligible registered people not yet verified x residual show-up rate
 *       + remaining projected walk-ins
 *
 * The second form exists so that people already counted as verified are never
 * double counted, which is what happens if you keep multiplying registrations
 * by a show-up rate after the gates have opened.
 */
import { all, get, scalar } from '@/db/client';
import { endOfDayExclusiveMs, istDateStr, daysBetween } from '@/lib/time';
import { getWorkspace } from '@/lib/workspaces';
import {
  SCENARIOS, TRAJECTORY, GUARDRAILS, BASE_PLAN_TOTALS, EVENT_2027, type ScenarioKey,
} from '@/lib/plan';
import {
  countRegisteredExternalPeople, countUniqueVerifiedVisitors, countExternalPeople,
  effectiveTarget, statusCounts, dayDistinctVerified, ratio, round,
} from './engine';
import type { Evidence } from './types';

export type ForecastMethod = 'plan' | 'pace';

export interface ForecastInput {
  ws: string;
  asOf: string;
  /** Scenario supplying the default show-up rate, walk-ins and registration target. */
  scenario?: ScenarioKey;
  /** Overrides, for the sensitivity sliders. */
  showUpRate?: number;
  walkIns?: number;
  targetRegistrations?: number;
  /** Share of still-unverified eligible registrations expected to arrive after the as-of date. */
  residualShowUpRate?: number;
  method?: ForecastMethod;
}

export interface ForecastComponent {
  label: string;
  value: number;
  basis: 'observed' | 'assumption' | 'derived';
  detail: string;
}

export interface CapacityCheck {
  known: boolean;
  illustrativeConcurrentCap: number;
  dailyAdmissionsAssumption: number;
  projectedPeakDay: number | null;
  flags: string[];
}

export interface ForecastResult {
  ws: string;
  asOf: string;
  method: ForecastMethod;
  scenario: ScenarioKey;
  eventStatus: 'before' | 'during' | 'after';
  dataClass: 'forecast';

  observedRegistrations: number;
  observedUniqueVisitors: number;
  expectedRegistrationsAtThisDate: number | null;
  paceIndex: number | null;

  showUpRate: number;
  residualShowUpRate: number;
  projectedWalkIns: number;
  projectedTotalRegistrations: number;
  projectedAdditionalRegistrations: number;
  remainingEligibleRegistered: number;

  projectedUniqueAttendees: number;
  targetUniqueAttendees: number | null;
  gapToTarget: number | null;

  projectedSpendInr: number;
  projectedCostPerAttendeeInr: number | null;

  components: ForecastComponent[];
  capacity: CapacityCheck;
  missingInputs: string[];
  warnings: string[];
  evidence: Evidence;
}

/** Planned registrations at a given date, interpolated from the trajectory. */
export function expectedRegistrationsAt(asOf: string, which: 'base' | 'stretch' = 'base'): number | null {
  const pts = [{ milestone: 'D-90', date: EVENT_2027.planStart, registrations: 0 }, ...TRAJECTORY[which]];
  if (asOf < pts[0].date) return 0;
  const last = pts[pts.length - 1];
  if (asOf >= last.date) return last.registrations;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (asOf >= a.date && asOf <= b.date) {
      const span = daysBetween(a.date, b.date);
      if (span === 0) return b.registrations;
      const into = daysBetween(a.date, asOf);
      return Math.round(a.registrations + ((b.registrations - a.registrations) * into) / span);
    }
  }
  return null;
}

export function forecast(input: ForecastInput): ForecastResult {
  const w = getWorkspace(input.ws);
  const asOf = input.asOf;
  const cut = endOfDayExclusiveMs(asOf);
  const scenarioKey: ScenarioKey = input.scenario ?? 'base';
  const scenario = SCENARIOS[scenarioKey];
  const method: ForecastMethod = input.method ?? 'plan';

  const showUpRate = input.showUpRate ?? scenario.showUpRate;
  const projectedWalkIns = input.walkIns ?? scenario.walkIns;
  const isPlanWorkspace = w.kind === 'plan';

  const observedRegistrations = countRegisteredExternalPeople(input.ws, asOf);
  const observedUniqueVisitors = countUniqueVerifiedVisitors(input.ws, asOf);
  const target = effectiveTarget(input.ws, asOf);

  const eventStatus: 'before' | 'during' | 'after' =
    cut <= w.event_starts_ms ? 'before' : istDateStr(w.event_ends_ms) < asOf ? 'after' : 'during';

  const warnings: string[] = [];
  const components: ForecastComponent[] = [];

  // ---- registration projection
  const planTotal = input.targetRegistrations
    ?? (isPlanWorkspace ? scenario.registrations : target?.registration_goal ?? BASE_PLAN_TOTALS.registrations);

  const expectedAtDate = isPlanWorkspace
    ? expectedRegistrationsAt(asOf, scenarioKey === 'stretch' ? 'stretch' : 'base')
    : null;
  const paceIndex = expectedAtDate && expectedAtDate > 0 ? observedRegistrations / expectedAtDate : null;

  let projectedTotalRegistrations: number;
  if (eventStatus !== 'before') {
    projectedTotalRegistrations = observedRegistrations;
  } else if (method === 'pace' && paceIndex !== null) {
    projectedTotalRegistrations = Math.max(observedRegistrations, Math.round(planTotal * paceIndex));
    components.push({
      label: 'Pace index',
      value: round(paceIndex, 4) ?? 0,
      basis: 'derived',
      detail: `${observedRegistrations} registrations against ${expectedAtDate} planned at this date. The pace method scales the plan total by this ratio and assumes the remaining curve keeps its shape - an assumption, not a trend fit.`,
    });
  } else {
    projectedTotalRegistrations = Math.max(observedRegistrations, planTotal);
  }
  const projectedAdditionalRegistrations = Math.max(0, projectedTotalRegistrations - observedRegistrations);

  // ---- attendance projection
  let projectedUniqueAttendees: number;
  let remainingEligibleRegistered = 0;
  const residualShowUpRate = input.residualShowUpRate ?? (eventStatus === 'during' ? 0.25 : 0);

  if (eventStatus === 'before') {
    const fromRegistrations = Math.round(projectedTotalRegistrations * showUpRate);
    projectedUniqueAttendees = fromRegistrations + projectedWalkIns;
    components.push(
      {
        label: 'Unique registrations already recorded',
        value: observedRegistrations,
        basis: 'observed',
        detail: `Distinct external people holding a registration as of ${asOf} 24:00 IST.`,
      },
      {
        label: 'Projected additional unique registrations',
        value: projectedAdditionalRegistrations,
        basis: 'assumption',
        detail: method === 'pace'
          ? 'Plan total scaled by the current pace index.'
          : 'The remaining distance to the plan registration total. Assumes the plan is delivered.',
      },
      {
        label: `Show-up rate applied (${(showUpRate * 100).toFixed(2)}%)`,
        value: fromRegistrations,
        basis: 'assumption',
        detail: 'Applied to ALL projected unique registrations. The 2025 observed all-registered rate was 68.75%; anything above that is the recovery bet, which is unproven.',
      },
      {
        label: 'Projected distinct walk-ins',
        value: projectedWalkIns,
        basis: 'assumption',
        detail: 'Walk-ins are people with no registration, so they are added after the show-up step, never multiplied by it.',
      },
    );
  } else {
    // Event underway or finished: count observed visitors, then forecast only
    // the people who have NOT already been verified.
    remainingEligibleRegistered = scalar<number>(
      `WITH latest AS (
         SELECT registration_id, person_id, status FROM (
           SELECT registration_id, person_id, status,
                  ROW_NUMBER() OVER (PARTITION BY registration_id ORDER BY effective_ms DESC, history_id DESC) rn
             FROM registration_history WHERE ws = ?1 AND effective_ms < ?2
         ) WHERE rn = 1)
       SELECT count(DISTINCT l.person_id) AS n FROM latest l
         JOIN people p ON p.ws = ?1 AND p.person_id = l.person_id
        WHERE p.person_type = 'external' AND p.first_seen_ms < ?2
          AND l.status IN ('confirmed','interested','waitlisted')
          AND NOT EXISTS (
            SELECT 1 FROM checkins c WHERE c.ws = ?1 AND c.person_id = l.person_id
              AND c.occurred_ms < ?2 AND c.result = 'admitted' AND c.verification = 'verified')`,
      [input.ws, cut],
    );
    const fromRemaining = Math.round(remainingEligibleRegistered * residualShowUpRate);
    const alreadyWalkedIn = countExternalPeople(input.ws, asOf, 'walk_in');
    const remainingWalkIns = eventStatus === 'after' ? 0 : Math.max(0, projectedWalkIns - alreadyWalkedIn);
    projectedUniqueAttendees = observedUniqueVisitors + fromRemaining + remainingWalkIns;
    components.push(
      {
        label: 'Unique verified visitors already counted',
        value: observedUniqueVisitors,
        basis: 'observed',
        detail: 'Distinct external people with an admitted+verified check-in. These people are NOT re-forecast.',
      },
      {
        label: 'Remaining eligible registered people not yet verified',
        value: remainingEligibleRegistered,
        basis: 'observed',
        detail: 'Latest status is confirmed, interested or waitlisted, and no verified admission exists yet. Cancelled registrations are excluded.',
      },
      {
        label: `Residual show-up applied (${(residualShowUpRate * 100).toFixed(1)}%)`,
        value: fromRemaining,
        basis: 'assumption',
        detail: 'Share of the remaining eligible pool expected to arrive before the gates close. Pure assumption.',
      },
      {
        label: 'Remaining projected walk-ins',
        value: remainingWalkIns,
        basis: 'assumption',
        detail: `${alreadyWalkedIn} walk-in identities already appear; only the balance of the assumed ${projectedWalkIns} is added.`,
      },
    );
    if (eventStatus === 'after') {
      warnings.push('The event has finished. The attendance figure is observed, not forecast - the residual term is zero.');
    }
  }

  // ---- spend projection
  const spentToDate = scalar<number>(
    `SELECT COALESCE(SUM(marketing_spend_inr),0) AS n FROM campaign_daily WHERE ws = ? AND activity_ms < ?`,
    [input.ws, cut],
  );
  const allocated = scalar<number>('SELECT COALESCE(SUM(allocated_inr),0) AS n FROM campaigns WHERE ws = ?', [input.ws]);
  const ceiling = target?.marketing_budget_inr ?? (isPlanWorkspace ? EVENT_2027.budgetCeilingInr : null);
  const projectedSpendInr = eventStatus === 'after'
    ? spentToDate
    : Math.min(Math.max(spentToDate, allocated || spentToDate), ceiling ?? Number.MAX_SAFE_INTEGER);

  // ---- capacity
  const dayCounts = (w.kind === 'plan' ? [EVENT_2027.day1, EVENT_2027.day2] : [istDateStr(w.event_starts_ms), istDateStr(w.event_ends_ms)])
    .map((date) => ({ date, n: dayDistinctVerified(input.ws, date) }));
  const observedPeak = Math.max(0, ...dayCounts.map((x) => x.n));
  const projectedPeakDay = eventStatus === 'before'
    ? Math.round(projectedUniqueAttendees * 0.65) // assumed single-day share, not a measurement
    : observedPeak;
  const capacityFlags: string[] = [GUARDRAILS.capacityFeasibility];
  if (projectedPeakDay > GUARDRAILS.dailyAdmissionsPlanningAssumption) {
    capacityFlags.push(
      `Projected peak-day admissions (${projectedPeakDay}) exceed the ${GUARDRAILS.dailyAdmissionsPlanningAssumption} daily planning assumption. That assumption is not a certified capacity.`,
    );
  }
  capacityFlags.push(GUARDRAILS.occupancyNote);

  const missingInputs = [
    'approved venue and occupancy certificate',
    'exit scans or an occupancy feed (so concurrent occupancy cannot be measured)',
    'confirmed artist lineup and schedule (a separate production dependency)',
    'signed campus partnership agreements',
  ];

  if (isPlanWorkspace && eventStatus === 'before') {
    warnings.push('Every figure here is a projection built on stated assumptions. No 2027 outcome has been observed.');
  }
  if (showUpRate > 0.6875) {
    warnings.push(
      `The show-up rate of ${(showUpRate * 100).toFixed(2)}% is above the 68.75% actually observed in 2025. The difference is the Attendance Recovery bet and is not yet evidenced.`,
    );
  }
  if (scenarioKey === 'stretch') {
    warnings.push('Stretch is CONDITIONAL: it needs validated leading indicators, confirmed capacity and reserve feasibility before it can be unlocked.');
  }

  const targetUniqueAttendees = isPlanWorkspace
    ? (target?.unique_external_visitors_goal ?? scenario.uniqueAttendees)
    : target?.unique_external_visitors_goal ?? null;

  return {
    ws: input.ws,
    asOf,
    method,
    scenario: scenarioKey,
    eventStatus,
    dataClass: 'forecast',
    observedRegistrations,
    observedUniqueVisitors,
    expectedRegistrationsAtThisDate: expectedAtDate,
    paceIndex: round(paceIndex, 4),
    showUpRate,
    residualShowUpRate,
    projectedWalkIns,
    projectedTotalRegistrations,
    projectedAdditionalRegistrations,
    remainingEligibleRegistered,
    projectedUniqueAttendees,
    targetUniqueAttendees,
    gapToTarget: targetUniqueAttendees === null ? null : projectedUniqueAttendees - targetUniqueAttendees,
    projectedSpendInr,
    projectedCostPerAttendeeInr: round(ratio(projectedSpendInr, projectedUniqueAttendees), 2),
    components,
    capacity: {
      known: false,
      illustrativeConcurrentCap: GUARDRAILS.illustrativeMaxSimultaneousOccupancy,
      dailyAdmissionsAssumption: GUARDRAILS.dailyAdmissionsPlanningAssumption,
      projectedPeakDay,
      flags: capacityFlags,
    },
    missingInputs,
    warnings,
    evidence: {
      metric: 'Projected unique verified attendees',
      tables: ['registrations', 'registration_history', 'checkins', 'people', 'campaign_daily', 'targets'],
      filters: [`ws = ${input.ws}`, `observed inputs as of ${asOf} 24:00 IST`],
      formula: eventStatus === 'before'
        ? 'projected unique registrations x show-up rate + projected distinct walk-ins'
        : 'actual unique verified visitors + remaining eligible unverified registered people x residual show-up + remaining projected walk-ins',
      notes: [
        'This is a FORECAST. The observed components are labelled separately from the assumed ones above.',
        'No confidence interval is shown because there is no sampling distribution behind these assumptions - a fabricated interval would be worse than none.',
        'Scenario changes never write to observed data.',
      ],
    },
  };
}

/** Scenario comparison table for the Decision Studio. */
export function scenarioComparison(ws: string, asOf: string) {
  return (['downside', 'historical_rate', 'base', 'stretch'] as ScenarioKey[]).map((key) => {
    const f = forecast({ ws, asOf, scenario: key });
    return {
      key,
      label: SCENARIOS[key].label,
      conditional: SCENARIOS[key].conditional,
      note: SCENARIOS[key].note,
      registrations: SCENARIOS[key].registrations,
      showUpRate: SCENARIOS[key].showUpRate,
      walkIns: SCENARIOS[key].walkIns,
      plannedUniqueAttendees: SCENARIOS[key].uniqueAttendees,
      costPerAttendeeInr: SCENARIOS[key].costPerAttendeeInr,
      projectedUniqueAttendees: f.projectedUniqueAttendees,
      gapToTarget: f.gapToTarget,
    };
  });
}

/** One-at-a-time sensitivity on the show-up rate, the plan's weakest assumption. */
export function showUpSensitivity(ws: string, asOf: string, scenario: ScenarioKey = 'base') {
  const rates = [0.5, 0.6, 0.6875, 0.75, 0.8, 0.85];
  return rates.map((r) => {
    const f = forecast({ ws, asOf, scenario, showUpRate: r });
    return {
      showUpRate: r,
      label: r === 0.6875 ? '68.75% (2025 observed)' : `${(r * 100).toFixed(2)}%`,
      projectedUniqueAttendees: f.projectedUniqueAttendees,
      projectedCostPerAttendeeInr: f.projectedCostPerAttendeeInr,
      isObservedHistorical: r === 0.6875,
    };
  });
}
