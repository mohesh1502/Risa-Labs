/**
 * Copilot tool surface.
 *
 * Every tool reads through the SAME metrics engine the dashboard uses, so the
 * copilot and the screen can never disagree. There is no free-form SQL path:
 * dimensions are whitelisted, parameters are validated with Zod, and all SQL is
 * parameterised inside the engine.
 *
 * The two write-shaped tools (`propose_task`, `propose_budget_transfer`) do NOT
 * write. They create an approval token that a human has to confirm in the UI.
 */
import { z } from 'zod';
import {
  coreMetrics, funnel, campaignPerformance, dailySeries, checkinQuality, statusCounts,
  sourceDrilldown, DRILLDOWN_DIMENSIONS, effectiveTarget, dayDistinctVerified, ratio, round,
  type DrilldownDimension,
} from '@/lib/metrics/engine';
import { forecast, scenarioComparison, showUpSensitivity } from '@/lib/metrics/forecast';
import { budgetLedger, simulateTransfer, illustrativeTransferExample } from '@/lib/metrics/budget';
import { createApproval, listTasks, budgetStateHash, listAudit } from '@/lib/actions';
import { all, get } from '@/db/client';
import { getWorkspace, listWorkspaces } from '@/lib/workspaces';
import { ASSUMPTIONS } from '@/lib/assumptions';
import {
  BETS, REJECTED_BETS, SCENARIOS, BASE_ACQUISITION, BASE_PLAN_TOTALS, INCREMENTAL_ACCOUNTING,
  GUARDRAILS, STAGE_PLAN, PILOT_DISCIPLINE, HISTORICAL_2025, EVENT_2027, RESERVE_LINES,
} from '@/lib/plan';
import { isWithin } from '@/lib/time';

export interface ToolContext {
  ws: string;
  asOf: string;
  campaignIds?: string[];
  /** True when the user explicitly asked to look outside the current filters. */
  allowScopeOverride: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: z.ZodType<Record<string, unknown>>;
  /** JSON Schema for the provider's function-calling payload. */
  jsonSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolContext) => unknown;
}

// ---------------------------------------------------------------- helpers

/** Fields a reader might ask for that this dataset genuinely does not contain. */
export const UNAVAILABLE_FIELDS: Record<string, string> = {
  college: 'No college, campus or institution field exists on any person record.',
  institution: 'No college, campus or institution field exists on any person record.',
  campus: 'No college, campus or institution field exists on any person record.',
  age: 'No age or date-of-birth field exists.',
  gender: 'No gender field exists.',
  city: 'No city, address or location field exists on people.',
  location: 'No city, address or location field exists on people.',
  email: 'No email address or phone number is supplied.',
  phone: 'No email address or phone number is supplied.',
  satisfaction: 'No satisfaction, NPS, rating or feedback field exists.',
  nps: 'No satisfaction, NPS, rating or feedback field exists.',
  feedback: 'No satisfaction, NPS, rating or feedback field exists.',
  reason_for_no_show: 'No cause-of-no-show field exists. Status history shows WHAT changed, never WHY.',
  no_show_reason: 'No cause-of-no-show field exists. Status history shows WHAT changed, never WHY.',
  queue_time: 'No queue time, wait time or dwell time is recorded.',
  wait_time: 'No queue time, wait time or dwell time is recorded.',
  exit: 'No exit scans exist, so concurrent occupancy cannot be derived from the data.',
  occupancy: 'No occupancy feed exists. Capacity feasibility is unknown, not inferable from check-ins.',
  revenue: 'Admission is free; no ticket revenue or transaction data exists.',
  ticket_price: 'Admission is free; no ticket revenue or transaction data exists.',
  sponsor: 'This is the attendee-growth dataset. Sponsorship data belongs to the other challenge and is not loaded.',
  year_of_study: 'No academic year or course field exists.',
  course: 'No academic year or course field exists.',
  referrer_name: 'Referral chains are not modelled: there is no invited-by field linking one person to another.',
  device: 'No device, browser or channel-of-session field exists on the person-level records.',
};

function scopeFrom(args: Record<string, unknown>, ctx: ToolContext) {
  const ws = typeof args.workspace === 'string' && args.workspace ? args.workspace : ctx.ws;
  const asOf = typeof args.as_of === 'string' && args.as_of ? args.as_of : ctx.asOf;
  const campaignIds = Array.isArray(args.campaign_ids) && args.campaign_ids.length
    ? (args.campaign_ids as string[])
    : ctx.campaignIds;
  // Guard against a model inventing a workspace name.
  const w = getWorkspace(ws);
  const overrode = ws !== ctx.ws || asOf !== ctx.asOf;
  return {
    ws,
    asOf,
    campaignIds,
    scopeNote: overrode
      ? `NOTE: this answer uses workspace "${w.label}" as of ${asOf}, which differs from the user's current view (${ctx.ws} as of ${ctx.asOf}). Say so in the answer.`
      : `Scope: workspace "${w.label}" as of end of ${asOf} IST.`,
    workspaceLabel: w.label,
    dataClass: w.data_class,
    coverage: `${w.history_start} to ${w.history_end}`,
    inCoverage: isWithin(asOf, w.history_start, w.history_end),
  };
}

const WS_ENUM = () => listWorkspaces().map((w) => w.ws);

const baseScopeSchema = {
  workspace: { type: 'string', description: 'Workspace id. Defaults to the one the user is viewing.' },
  as_of: { type: 'string', description: 'End-of-day IST date, YYYY-MM-DD. Defaults to the date the user is viewing.' },
};

function zScope() {
  return {
    workspace: z.string().optional(),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  };
}

// ------------------------------------------------------------------ tools

export const TOOLS: ToolDef[] = [
  {
    name: 'get_core_metrics',
    description:
      'Headline funnel numbers for a workspace at an as-of date: identified external people, walk-ins, ' +
      'registered, confirmed/cancelled/waitlisted/interested, unique verified external visitors, ' +
      'per-day attendance, net posted spend, approved budget and the target version in force, plus ' +
      'realized cost per verified visitor. Use this first for any "how are we doing" question.',
    parameters: z.object({ ...zScope(), campaign_ids: z.array(z.string()).optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        campaign_ids: { type: 'array', items: { type: 'string' }, description: 'Optional campaign filter.' },
      },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const m = coreMetrics({ ws: s.ws, asOf: s.asOf, campaignIds: s.campaignIds });
      return {
        scope: s.scopeNote,
        data_class: m.dataClass,
        out_of_range: m.range.outOfRange ? m.range.message : null,
        event_status: m.eventStatus,
        identified_external_people: m.externalPeople,
        campaign_identified: m.campaignIdentifiedPeople,
        walk_in_identities: m.walkInIdentities,
        registered_external_people: m.registeredExternalPeople,
        confirmed: m.confirmedExternalPeople,
        cancelled: m.cancelledExternalPeople,
        waitlisted: m.waitlistedExternalPeople,
        interested: m.interestedExternalPeople,
        unique_verified_external_visitors: m.uniqueVerifiedVisitors,
        registered_verified_attendees: m.registeredVerifiedAttendees,
        unregistered_verified_visitors: m.unregisteredVerifiedVisitors,
        per_day_distinct_verified: m.dayAttendance,
        net_posted_spend_inr: m.netSpendInr,
        approved_budget_inr: m.approvedBudgetInr,
        target_version: m.targetVersion,
        target_version_effective_at: m.targetEffectiveAt,
        target_identified_people: m.targetExternalPeople,
        target_registrations: m.targetRegistrations,
        target_unique_visitors: m.targetUniqueVisitors,
        cost_per_verified_visitor_inr: m.costPerVerifiedVisitorInr,
        cost_per_registered_person_inr: m.costPerRegisteredPersonInr,
        cpa_basis: m.cpaBasis,
        anonymous_platform_events: {
          impressions: m.impressions, clicks: m.clicks, ctr: m.ctr,
          landing_sessions: m.landingSessions, registration_starts: m.registrationStarts,
          summed_reported_reach: m.reportedReachSum,
          warning: 'These are event counts, not unique people. Summed reach is not globally unique reach.',
        },
        excluded_non_external_identities: m.excludedNonExternalPeople,
        opted_out_people_distinct: m.optedOutPeople,
        evidence: m.evidence,
      };
    },
  },

  {
    name: 'get_funnel',
    description:
      'Person-level acquisition funnel with stage-to-stage conversion and absolute drop-offs, plus the ' +
      'anonymous platform-event block kept separate. Use for "where is the bottleneck" questions.',
    parameters: z.object({ ...zScope(), campaign_ids: z.array(z.string()).optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        campaign_ids: { type: 'array', items: { type: 'string' } },
      },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const f = funnel({ ws: s.ws, asOf: s.asOf, campaignIds: s.campaignIds });
      return {
        scope: s.scopeNote,
        data_class: f.dataClass,
        stages: f.stages.map((x) => ({
          stage: x.label,
          people: x.value,
          conversion_from_previous: round(x.conversionFromPrev, 4),
          lost_vs_previous: x.dropOff,
          basis: x.basis,
        })),
        biggest_absolute_drop_off: f.biggestDropOff
          ? { from: f.biggestDropOff.from, to: f.biggestDropOff.to, people_lost: f.biggestDropOff.lost, rate: round(f.biggestDropOff.rate, 4) }
          : null,
        anonymous_events: f.anonymous,
        evidence: f.evidence,
      };
    },
  },

  {
    name: 'compare_campaigns',
    description:
      'Per-campaign performance: spend, first-touch prospects, registrations by recorded source, ' +
      'first-touch verified attendees, cost per prospect / registration / attendee (realized or clearly ' +
      'projected), registration conversion, show-up rate, CTR, allocation and commitment. Use for ' +
      '"which campaign is working / underperforming / cheapest" questions.',
    parameters: z.object({ ...zScope(), sort_by: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        sort_by: {
          type: 'string',
          enum: ['cost_per_attendee', 'attendees', 'registrations', 'prospects', 'spend', 'registration_conversion', 'show_up_rate'],
          description: 'Optional sort key. Cheapest/best first for cost keys, largest first otherwise.',
        },
      },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const p = campaignPerformance({ ws: s.ws, asOf: s.asOf });
      let rows = p.rows.map((r) => ({
        campaign_id: r.campaignId,
        campaign: r.campaignName,
        channel: r.channel,
        owner: r.ownerName,
        status: r.status,
        spend_inr: r.spendInr,
        allocated_inr: r.allocatedInr,
        committed_inr: r.committedInr,
        first_touch_prospects: r.firstTouchProspects,
        registrations_recorded_source: r.registrationsRecordedSource,
        first_touch_registered: r.firstTouchRegistered,
        first_touch_verified_attendees: r.firstTouchAttendees,
        cost_per_first_touch_prospect_inr: r.costPerFirstTouchProspectInr,
        cost_per_registration_inr: r.costPerRegistrationInr,
        cost_per_attendee_inr: r.costPerAttendeeInr,
        projected_cost_per_attendee_inr: r.projectedCostPerAttendeeInr,
        cpa_basis: r.cpaBasis,
        registration_conversion: r.registrationConversion,
        show_up_rate: r.showUpRate,
        ctr: r.ctr,
      }));
      const key = typeof args.sort_by === 'string' ? args.sort_by : null;
      if (key) {
        const map: Record<string, (r: typeof rows[number]) => number | null> = {
          cost_per_attendee: (r) => r.cost_per_attendee_inr ?? r.projected_cost_per_attendee_inr,
          attendees: (r) => r.first_touch_verified_attendees,
          registrations: (r) => r.registrations_recorded_source,
          prospects: (r) => r.first_touch_prospects,
          spend: (r) => r.spend_inr,
          registration_conversion: (r) => r.registration_conversion,
          show_up_rate: (r) => r.show_up_rate,
        };
        const f = map[key];
        if (f) {
          const asc = key === 'cost_per_attendee';
          rows = [...rows].sort((a, b) => {
            const av = f(a); const bv = f(b);
            if (av === null) return 1;
            if (bv === null) return -1;
            return asc ? av - bv : bv - av;
          });
        }
      }
      return {
        scope: s.scopeNote,
        data_class: p.dataClass,
        assumed_show_up_rate_for_projections: p.assumedShowUpRate,
        campaigns: rows,
        evidence: p.evidence,
        reminder:
          'First-touch attribution and the registration-recorded source are different dimensions, both ' +
          'shown. Attribution is a source relationship, not causal lift.',
      };
    },
  },

  {
    name: 'get_status_segments',
    description:
      'Registration status segments at the as-of date (confirmed, cancelled, waitlisted, interested) and ' +
      'the recovery pool: registered people with no verified admission, split by latest status, with ' +
      'opted-out people counted separately so they can be excluded from any messaging plan.',
    parameters: z.object({ ...zScope() }),
    jsonSchema: { type: 'object', properties: { ...baseScopeSchema } },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const st = statusCounts(s.ws, s.asOf);
      const m = coreMetrics({ ws: s.ws, asOf: s.asOf });
      const pool = all<{ status: string; n: number }>(
        `WITH latest AS (
           SELECT registration_id, person_id, status FROM (
             SELECT registration_id, person_id, status,
                    ROW_NUMBER() OVER (PARTITION BY registration_id ORDER BY effective_ms DESC, history_id DESC) rn
               FROM registration_history WHERE ws = ?1 AND effective_ms < ?2
           ) WHERE rn = 1)
         SELECT l.status AS status, count(DISTINCT l.person_id) AS n FROM latest l
           JOIN people p ON p.ws = ?1 AND p.person_id = l.person_id
          WHERE p.person_type = 'external' AND p.first_seen_ms < ?2
            AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.ws = ?1 AND c.person_id = l.person_id
                              AND c.occurred_ms < ?2 AND c.result='admitted' AND c.verification='verified')
          GROUP BY l.status ORDER BY n DESC`,
        [s.ws, new Date(`${s.asOf}T00:00:00+05:30`).getTime() + 86_400_000],
      );
      return {
        scope: s.scopeNote,
        data_class: m.dataClass,
        latest_status_counts: st,
        registered_people_without_verified_admission: {
          total: pool.reduce((a, b) => a + b.n, 0),
          by_latest_status: pool,
          note: m.eventStatus === 'before'
            ? 'The event has not happened yet at this date, so EVERY registered person is in this pool. It is not a no-show figure.'
            : 'After the event this is the actual no-show pool.',
        },
        opted_out_people_distinct: m.optedOutPeople,
        consent_rule: 'Opted-out people are excluded from every messaging segment. No messaging to them is modelled.',
        evidence: {
          metric: 'Registration status segments',
          tables: ['registration_history', 'people', 'checkins', 'interactions'],
          filters: [`ws = ${s.ws}`, `as of ${s.asOf} 24:00 IST`, 'latest eligible version per registration_id'],
          formula: 'COUNT(DISTINCT person_id) grouped by latest eligible status, excluding verified attendees for the pool',
        },
      };
    },
  },

  {
    name: 'drilldown',
    description:
      'Aggregate breakdown by one whitelisted dimension: campaign, first_touch_source, person_type, ' +
      'owner, latest_status, checkin_result, checkin_verification, checkin_source, interaction_type, ' +
      'platform. Returns counts only - never person names.',
    parameters: z.object({ ...zScope(), dimension: z.string() }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        dimension: { type: 'string', enum: Object.keys(DRILLDOWN_DIMENSIONS), description: 'Dimension to group by.' },
      },
      required: ['dimension'],
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const dim = String(args.dimension) as DrilldownDimension;
      if (!(dim in DRILLDOWN_DIMENSIONS)) {
        return {
          error: `Dimension "${dim}" is not available.`,
          available_dimensions: Object.keys(DRILLDOWN_DIMENSIONS),
          hint: 'If the user asked for a field like college, age or satisfaction, use check_field_availability - that field does not exist in this dataset.',
        };
      }
      const d = sourceDrilldown({ ws: s.ws, asOf: s.asOf }, dim);
      return { scope: s.scopeNote, dimension: d.dimension, rows: d.rows, evidence: d.evidence };
    },
  },

  {
    name: 'explain_checkin_counts',
    description:
      'Reconciles raw check-in rows against unique verified visitors: duplicate event_ids, the ' +
      'result/verification/source breakdown, non-external rows and people verified on more than one day. ' +
      'Use when asked why row counts and visitor counts differ.',
    parameters: z.object({ ...zScope() }),
    jsonSchema: { type: 'object', properties: { ...baseScopeSchema } },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const q = checkinQuality({ ws: s.ws, asOf: s.asOf });
      return {
        scope: s.scopeNote,
        source_rows_raw: q.sourceRowsRaw,
        duplicate_event_id_rows_ignored: q.duplicateEventIdRowsIgnored,
        stored_rows: q.storedRows,
        rows_at_as_of: q.rowsAtAsOf,
        rows_admitted_and_verified: q.qualifyingRows,
        unique_verified_external_visitors: q.distinctQualifyingPeople,
        rows_for_non_external_identities: q.nonExternalRows,
        people_verified_on_more_than_one_day: q.repeatVisitorPeople,
        breakdown_by_result_verification_source: q.byResultVerification,
        step_by_step: q.explanation,
      };
    },
  },

  {
    name: 'get_timeseries',
    description:
      'Cumulative as-of series across the covered window: identified people, registered, confirmed, ' +
      'unique verified visitors, net spend, plus daily spend and daily registrations. Use for trend, ' +
      'pace and "when did it change" questions.',
    parameters: z.object({ ...zScope(), step_days: z.number().int().min(1).max(30).optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        step_days: { type: 'integer', description: 'Sampling interval in days. Use 7 for weekly to keep the series small.' },
      },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const step = typeof args.step_days === 'number' ? Math.max(1, Math.min(30, Math.round(args.step_days))) : 7;
      const series = dailySeries({ ws: s.ws, asOf: s.asOf }, step);
      return {
        scope: s.scopeNote,
        step_days: step,
        points: series.map((p) => ({
          date: p.date,
          identified_external_people: p.externalPeople,
          registered: p.registeredPeople,
          confirmed: p.confirmedPeople,
          unique_verified_visitors: p.uniqueVerifiedVisitors,
          cumulative_net_spend_inr: p.netSpendInr,
          daily_spend_inr: p.dailySpendInr,
          daily_registrations: p.dailyRegistrations,
        })),
        note: 'Each point is an independent as-of query, so cumulative columns never double count a person.',
      };
    },
  },

  {
    name: 'get_budget_ledger',
    description:
      'Budget by campaign: allocated, committed, net posted spend, reallocatable (unspent and ' +
      'uncommitted), utilisation, marginal CPA with its basis, and the pilot decision band ' +
      '(scale/modify/pause). Use for "where should the next rupee go" questions.',
    parameters: z.object({ ...zScope() }),
    jsonSchema: { type: 'object', properties: { ...baseScopeSchema } },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const l = budgetLedger(s.ws, s.asOf);
      return {
        scope: s.scopeNote,
        currency: l.currency,
        approved_ceiling_inr: l.ceilingInr,
        total_allocated_inr: l.totalAllocatedInr,
        total_committed_inr: l.totalCommittedInr,
        total_net_posted_spend_inr: l.totalSpentInr,
        total_reallocatable_inr: l.totalReallocatableInr,
        unallocated_inr: l.unallocatedInr,
        lines: l.lines.map((x) => ({
          campaign_id: x.campaignId,
          campaign: x.campaignName,
          allocated_inr: x.allocatedInr,
          committed_inr: x.committedInr,
          spent_inr: x.spentInr,
          reallocatable_inr: x.reallocatableInr,
          utilisation: x.utilisation,
          registrations: x.registrations,
          observed_cost_per_registration_inr: x.observedCostPerRegistrationInr,
          marginal_cpa_inr: x.marginalCpaInr,
          marginal_cpa_basis: x.marginalCpaBasis,
          marginal_cpa_detail: x.marginalCpaDetail,
          decision_band: x.decisionBand,
          thresholds: x.thresholds,
        })),
        warnings: l.warnings,
        evidence: l.evidence,
      };
    },
  },

  {
    name: 'simulate_budget_transfer',
    description:
      'Simulates moving unspent, uncommitted budget between two campaigns. Returns validation errors, ' +
      'the marginal CPA on both sides and the projected attendee delta. This NEVER writes anything.',
    parameters: z.object({
      ...zScope(),
      from_campaign_id: z.string(),
      to_campaign_id: z.string(),
      amount_inr: z.number().int(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        from_campaign_id: { type: 'string' },
        to_campaign_id: { type: 'string' },
        amount_inr: { type: 'integer', description: 'Whole rupees, positive.' },
      },
      required: ['from_campaign_id', 'to_campaign_id', 'amount_inr'],
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const sim = simulateTransfer({
        ws: s.ws, asOf: s.asOf,
        fromCampaignId: String(args.from_campaign_id),
        toCampaignId: String(args.to_campaign_id),
        amountInr: Math.trunc(Number(args.amount_inr)),
      });
      return { scope: s.scopeNote, ...sim, wrote_anything: false };
    },
  },

  {
    name: 'get_forecast',
    description:
      'Projected unique verified attendees with the formula and every component separated into observed ' +
      'vs assumed, plus capacity flags and missing inputs. Optional overrides let you answer "what if ' +
      'show-up is only X" questions.',
    parameters: z.object({
      ...zScope(),
      scenario: z.enum(['downside', 'historical_rate', 'base', 'stretch']).optional(),
      show_up_rate: z.number().min(0).max(1).optional(),
      walk_ins: z.number().int().min(0).optional(),
      target_registrations: z.number().int().min(0).optional(),
      method: z.enum(['plan', 'pace']).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        ...baseScopeSchema,
        scenario: { type: 'string', enum: ['downside', 'historical_rate', 'base', 'stretch'] },
        show_up_rate: { type: 'number', description: 'Override as a fraction, e.g. 0.6875 for 68.75%.' },
        walk_ins: { type: 'integer' },
        target_registrations: { type: 'integer' },
        method: { type: 'string', enum: ['plan', 'pace'], description: 'plan = assume the plan total; pace = scale the plan by the current pace index.' },
      },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const f = forecast({
        ws: s.ws, asOf: s.asOf,
        scenario: args.scenario as never,
        showUpRate: typeof args.show_up_rate === 'number' ? args.show_up_rate : undefined,
        walkIns: typeof args.walk_ins === 'number' ? args.walk_ins : undefined,
        targetRegistrations: typeof args.target_registrations === 'number' ? args.target_registrations : undefined,
        method: args.method as never,
      });
      return {
        scope: s.scopeNote,
        data_class: 'forecast',
        event_status: f.eventStatus,
        scenario: f.scenario,
        method: f.method,
        formula: f.evidence.formula,
        observed_registrations: f.observedRegistrations,
        observed_unique_verified_visitors: f.observedUniqueVisitors,
        planned_registrations_at_this_date: f.expectedRegistrationsAtThisDate,
        pace_index: f.paceIndex,
        show_up_rate_applied: f.showUpRate,
        projected_total_registrations: f.projectedTotalRegistrations,
        projected_walk_ins: f.projectedWalkIns,
        projected_unique_attendees: f.projectedUniqueAttendees,
        target_unique_attendees: f.targetUniqueAttendees,
        gap_to_target: f.gapToTarget,
        projected_spend_inr: f.projectedSpendInr,
        projected_cost_per_attendee_inr: f.projectedCostPerAttendeeInr,
        components: f.components,
        capacity: f.capacity,
        missing_inputs: f.missingInputs,
        warnings: f.warnings,
        evidence: f.evidence,
      };
    },
  },

  {
    name: 'get_scenarios',
    description:
      'Scenario grid (downside, historical-rate reference, base, stretch) and a one-at-a-time ' +
      'sensitivity on the show-up rate, including the 68.75% actually observed in 2025.',
    parameters: z.object({ ...zScope() }),
    jsonSchema: { type: 'object', properties: { ...baseScopeSchema } },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      return {
        scope: s.scopeNote,
        scenarios: scenarioComparison(s.ws, s.asOf),
        show_up_sensitivity: showUpSensitivity(s.ws, s.asOf),
        incremental_accounting: INCREMENTAL_ACCOUNTING,
        note: 'All scenario figures are planning assumptions. No confidence intervals are given because there is no sampling distribution behind them.',
      };
    },
  },

  {
    name: 'get_plan_strategy',
    description:
      'The 2027 strategy: the five ranked bets with concepts, expected contribution, budgets, pilot ' +
      'design, leading indicators, guardrails and scale/modify/stop thresholds; what was deprioritised ' +
      'and why; the staged 90-day timeline; the acquisition plan; operating guardrails and the 2025 ' +
      'reference rates. Use for "what is the plan / why this bet / what would you stop" questions.',
    parameters: z.object({ bet_key: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        bet_key: { type: 'string', enum: BETS.map((b) => b.key), description: 'Optional: return just one bet in full.' },
      },
    },
    run: (args) => {
      const key = typeof args.bet_key === 'string' ? args.bet_key : null;
      if (key) {
        const bet = BETS.find((b) => b.key === key);
        if (!bet) return { error: `Unknown bet "${key}".`, available: BETS.map((b) => b.key) };
        return { bet, pilot_discipline: PILOT_DISCIPLINE };
      }
      return {
        event: EVENT_2027,
        historical_2025_reference: HISTORICAL_2025,
        base_acquisition_plan: BASE_ACQUISITION,
        reserve_lines: RESERVE_LINES,
        plan_totals: {
          prospects: BASE_PLAN_TOTALS.prospects,
          registrations: BASE_PLAN_TOTALS.registrations,
          acquisition_budget_inr: BASE_PLAN_TOTALS.acquisitionBudgetInr,
          expected_attendees_at_80pc: BASE_PLAN_TOTALS.expectedAttendees,
          recovery_budget_inr: BASE_PLAN_TOTALS.recoveryBudgetInr,
          reserve_budget_inr: BASE_PLAN_TOTALS.reserveBudgetInr,
          total_budget_inr: BASE_PLAN_TOTALS.totalBudgetInr,
          registration_conversion: BASE_PLAN_TOTALS.registrationConversion,
        },
        bets: BETS.map((b) => ({
          rank: b.rank, key: b.key, name: b.name, campaign_id: b.campaignId, budget_inr: b.budgetInr,
          concept: b.concept, why: b.whyItCouldWork, expected_contribution: b.expectedContribution,
          test: b.test, primary_metric: b.primaryMetric, leading_indicators: b.leadingIndicators,
          guardrails: b.guardrails, thresholds: b.thresholds, timeline: b.timeline, risks: b.risks,
          dependencies: b.dependencies, overlap: b.overlap,
        })),
        deprioritised_or_rejected: REJECTED_BETS,
        stage_plan: STAGE_PLAN,
        operating_guardrails: GUARDRAILS,
        pilot_discipline: PILOT_DISCIPLINE,
        scenarios: SCENARIOS,
      };
    },
  },

  {
    name: 'list_experiments',
    description:
      'Experiments with their design, pre-declared thresholds, arms (assigned n, outcome n, spend), ' +
      'status and decision. Use for "what is the evidence / should we scale or stop" questions.',
    parameters: z.object({ ...zScope(), experiment_id: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: { ...baseScopeSchema, experiment_id: { type: 'string' } },
    },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const where = typeof args.experiment_id === 'string' ? ' AND id = ?' : '';
      const params: unknown[] = [s.ws];
      if (where) params.push(args.experiment_id);
      const exps = all<Record<string, unknown>>(
        `SELECT id,bet_key,name,hypothesis,design,unit_of_randomization,primary_metric,secondary_metrics,
                guardrails,min_sample_per_arm,planned_days,metric_kind,scale_threshold,modify_threshold,
                status,decision,decision_rationale,start_date,end_date,limitations
           FROM experiments WHERE ws = ?${where} ORDER BY id`,
        params,
      );
      return {
        scope: s.scopeNote,
        experiments: exps.map((e) => ({
          ...e,
          secondary_metrics: e.secondary_metrics ? JSON.parse(String(e.secondary_metrics)) : null,
          guardrails: e.guardrails ? JSON.parse(String(e.guardrails)) : null,
          limitations: e.limitations ? JSON.parse(String(e.limitations)) : null,
          arms: all('SELECT arm_name,is_control,assigned_n,outcome_n,spend_inr,note FROM experiment_arms WHERE experiment_id = ? ORDER BY is_control DESC, id', [e.id]),
        })),
        reading_rules: [
          'Early cost per registration x expected show-up is a PROJECTED CPA, not a realized one.',
          'A leading indicator such as confirmation rate is not evidence of attendance uplift.',
          'Attributed counts are not incremental effect.',
          'Reads happen at the pre-declared points - no peeking.',
        ],
      };
    },
  },

  {
    name: 'list_tasks',
    description: 'Current tasks in this workspace with owner, campaign, due date, priority, status and origin.',
    parameters: z.object({ status: z.string().optional(), campaign_id: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] },
        campaign_id: { type: 'string' },
      },
    },
    run: (args, ctx) => {
      const rows = listTasks(ctx.ws, {
        status: typeof args.status === 'string' ? args.status : undefined,
        campaignId: typeof args.campaign_id === 'string' ? args.campaign_id : undefined,
      });
      return {
        workspace: ctx.ws,
        count: rows.length,
        tasks: rows.map((t) => ({
          id: t.id, title: t.title, owner: t.owner_name, campaign_id: t.campaign_id,
          due_date: t.due_date, priority: t.priority, status: t.status, origin: t.origin,
          created_at: t.created_at,
        })),
      };
    },
  },

  {
    name: 'propose_task',
    description:
      'Proposes a task for the user to confirm. This does NOT create the task: it returns an approval ' +
      'token that the user must confirm with a button in the Execution Center. Always state in your ' +
      'answer that it is awaiting their confirmation. Include the evidence that justifies it.',
    parameters: z.object({
      title: z.string().min(3).max(200),
      description: z.string().max(2000).optional(),
      owner_id: z.string().optional(),
      campaign_id: z.string().optional(),
      experiment_id: z.string().optional(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
      evidence_summary: z.string().max(1000).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short, specific, actionable.' },
        description: { type: 'string' },
        owner_id: { type: 'string', description: 'Must be an existing owner id in this workspace.' },
        campaign_id: { type: 'string', description: 'Must be an existing campaign id in this workspace.' },
        experiment_id: { type: 'string' },
        due_date: { type: 'string', description: 'YYYY-MM-DD.' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        evidence_summary: { type: 'string', description: 'The numbers and source that justify this task.' },
      },
      required: ['title'],
    },
    run: (args, ctx) => {
      const payload = {
        title: String(args.title),
        description: args.description ? String(args.description) : null,
        ownerId: args.owner_id ? String(args.owner_id) : null,
        campaignId: args.campaign_id ? String(args.campaign_id) : null,
        experimentId: args.experiment_id ? String(args.experiment_id) : null,
        dueDate: args.due_date ? String(args.due_date) : null,
        priority: (args.priority as string) ?? 'medium',
        evidence: {
          summary: args.evidence_summary ? String(args.evidence_summary) : null,
          workspace: ctx.ws,
          asOf: ctx.asOf,
          proposedBy: 'copilot',
        },
      };
      const approval = createApproval(ctx.ws, 'create_task', payload);
      return {
        wrote_anything: false,
        status: 'awaiting_user_confirmation',
        approval_token: approval.token,
        proposal: payload,
        instruction_to_user:
          'This task has NOT been created. A confirmation card is now showing in the chat and in the ' +
          'Execution Center; approving it creates exactly one task, and dismissing it writes nothing.',
      };
    },
  },

  {
    name: 'propose_budget_transfer',
    description:
      'Proposes a reallocation of unspent, uncommitted budget for the user to confirm. Validates and ' +
      'simulates first; returns an approval token. This does NOT move any money.',
    parameters: z.object({
      from_campaign_id: z.string(),
      to_campaign_id: z.string(),
      amount_inr: z.number().int().positive(),
      rationale: z.string().max(1000).optional(),
    }),
    jsonSchema: {
      type: 'object',
      properties: {
        from_campaign_id: { type: 'string' },
        to_campaign_id: { type: 'string' },
        amount_inr: { type: 'integer', description: 'Whole rupees, positive.' },
        rationale: { type: 'string' },
      },
      required: ['from_campaign_id', 'to_campaign_id', 'amount_inr'],
    },
    run: (args, ctx) => {
      const proposal = {
        asOf: ctx.asOf,
        fromCampaignId: String(args.from_campaign_id),
        toCampaignId: String(args.to_campaign_id),
        amountInr: Math.trunc(Number(args.amount_inr)),
      };
      const sim = simulateTransfer({ ws: ctx.ws, ...proposal });
      if (!sim.valid) {
        return {
          wrote_anything: false,
          status: 'rejected_by_validation',
          errors: sim.errors,
          simulation: sim,
          instruction_to_user: 'No proposal was created because the transfer is invalid. Explain the specific reason.',
        };
      }
      const approval = createApproval(ctx.ws, 'budget_transfer', proposal, budgetStateHash(ctx.ws, ctx.asOf));
      return {
        wrote_anything: false,
        status: 'awaiting_user_confirmation',
        approval_token: approval.token,
        proposal: { ...proposal, rationale: args.rationale ?? sim.formula },
        simulation: sim,
        instruction_to_user:
          'No money has moved. A confirmation card is showing; approving it records the transfer with an ' +
          'audit entry, and the approved ceiling is never increased.',
      };
    },
  },

  {
    name: 'check_field_availability',
    description:
      'Checks whether a field or attribute exists in this dataset BEFORE answering a question that needs ' +
      'it. Use this whenever the user asks about college, campus, age, gender, city, email, satisfaction, ' +
      'reason for not attending, queue or wait time, exit scans, occupancy, revenue or anything else you ' +
      'have not seen in another tool result.',
    parameters: z.object({ field_name: z.string() }),
    jsonSchema: {
      type: 'object',
      properties: { field_name: { type: 'string', description: 'The attribute the user asked about.' } },
      required: ['field_name'],
    },
    run: (args) => {
      const raw = String(args.field_name ?? '').toLowerCase().trim();
      const key = raw.replace(/[\s-]+/g, '_');
      const hit = UNAVAILABLE_FIELDS[key]
        ?? Object.entries(UNAVAILABLE_FIELDS).find(([k]) => key.includes(k) || k.includes(key))?.[1];
      if (hit) {
        return {
          field: raw,
          available: false,
          reason: hit,
          instruction_to_user:
            'Say plainly that the data cannot answer this, name what is missing, and do NOT estimate, ' +
            'infer or substitute a proxy. You may offer the nearest thing the data DOES support.',
        };
      }
      const available = all<{ source_table: string; field: string; meaning: string }>(
        `SELECT value AS v FROM settings WHERE key = 'source.field_guide'`,
      );
      let guide: { source_table: string; field: string; meaning: string }[] = [];
      try {
        const row = get<{ value: string }>(`SELECT value FROM settings WHERE key = 'source.field_guide'`);
        if (row) guide = JSON.parse(row.value);
      } catch { /* guide unavailable */ }
      const matches = guide.filter((g) =>
        g.field?.toLowerCase().includes(key) || key.includes(g.field?.toLowerCase() ?? ' '));
      return {
        field: raw,
        available: matches.length > 0,
        matching_source_fields: matches,
        all_known_unavailable_fields: Object.keys(UNAVAILABLE_FIELDS),
        instruction_to_user: matches.length > 0
          ? 'The field exists; use the appropriate tool to read it.'
          : 'No matching source field was found. Treat this as unavailable and say so rather than estimating.',
      };
    },
  },

  {
    name: 'get_data_dictionary',
    description:
      'The source field guide, the metric definitions the engine implements, and the explicit list of ' +
      'fields the dataset does NOT contain. Use for "how is this calculated" and "what does this field mean".',
    parameters: z.object({ table: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: { table: { type: 'string', description: 'Optional source table filter, e.g. checkins.csv.' } },
    },
    run: (args) => {
      let guide: { source_table: string; field: string; data_type: string; meaning: string }[] = [];
      try {
        const row = get<{ value: string }>(`SELECT value FROM settings WHERE key = 'source.field_guide'`);
        if (row) guide = JSON.parse(row.value);
      } catch { /* ignore */ }
      const table = typeof args.table === 'string' ? args.table.toLowerCase() : null;
      return {
        source_field_guide: table ? guide.filter((g) => g.source_table?.toLowerCase().includes(table)) : guide,
        metric_definitions: {
          identified_external_people: "COUNT(DISTINCT person_id) WHERE person_type='external' AND first_seen_at < next IST midnight after the selected date",
          registered_external_people: 'COUNT(DISTINCT registrations.person_id) for eligible external people, regardless of latest status',
          confirmed: "COUNT(DISTINCT person_id) where the latest eligible registration_history version per registration_id has status='confirmed'",
          unique_verified_external_visitors: "COUNT(DISTINCT checkins.person_id) WHERE result='admitted' AND verification='verified' AND person_type='external'",
          per_day_attendance: 'distinct verified people within one IST day; NEVER summed across days to get the unique total',
          net_posted_spend: 'SUM(marketing_spend_inr) over deduplicated activity_id, debits less credits, on posting date',
          approved_budget: 'marketing_budget_inr from the latest target version with effective_at before the cut-off',
          cost_per_verified_visitor: 'net posted spend / unique verified external visitors; null when there are no visitors yet',
          ctr: 'SUM(clicks) / SUM(impressions); null when impressions are zero',
          projected_cpa: 'spend / (registrations x assumed show-up rate) - used only before verified attendance exists, and always labelled projected',
        },
        conventions: [
          'A selected date always means the END of that day in Asia/Kolkata (exclusive next-midnight bound).',
          'A zero denominator returns null / N-A, never zero and never infinity.',
          'Platform event counts are summed as events; people are counted as distinct identities.',
          'Repeated stable IDs are import retries and count once.',
        ],
        fields_not_in_this_dataset: UNAVAILABLE_FIELDS,
      };
    },
  },

  {
    name: 'get_assumptions',
    description:
      'The assumption registry: each statement with its evidence class (source_data, ' +
      'derived_from_source, planning_assumption, vendor_guidance, community_anecdote, ' +
      'institutional_report) and confidence. Use to separate sourced facts from forward assumptions.',
    parameters: z.object({ scope: z.string().optional() }),
    jsonSchema: {
      type: 'object',
      properties: { scope: { type: 'string', description: 'Optional filter, e.g. "2027 plan", "research", "limitations".' } },
    },
    run: (args) => {
      const scope = typeof args.scope === 'string' ? args.scope.toLowerCase() : null;
      const rows = ASSUMPTIONS.filter((a) => !scope || a.scope.toLowerCase().includes(scope) || a.key.toLowerCase().includes(scope));
      return {
        assumptions: rows.map((a) => ({
          key: a.key, scope: a.scope, statement: a.statement, value: a.value,
          basis: a.basis, evidence_class: a.evidence_class, confidence: a.confidence, source: a.source_url,
        })),
        count: rows.length,
      };
    },
  },

  {
    name: 'get_import_provenance',
    description:
      'Where the data came from: source file, sha256, per-sheet raw vs loaded row counts, duplicate and ' +
      'conflicting ID counts, data-quality findings, and the workspace definitions. Use for "can I trust ' +
      'this / where is it from / why does the row count differ" questions.',
    parameters: z.object({ ...zScope() }),
    jsonSchema: { type: 'object', properties: { ...baseScopeSchema } },
    run: (args, ctx) => {
      const s = scopeFrom(args, ctx);
      const runs = all(
        `SELECT sheet, target_table, rows_raw, rows_blank, rows_loaded, duplicate_ids, conflicting_ids,
                source_file, source_sha256, finished_at, importer_version
           FROM import_runs WHERE ws = ? ORDER BY id`,
        [s.ws],
      );
      const dq = all(
        'SELECT table_name, issue_type, id_value, severity, detail FROM data_quality WHERE ws = ? ORDER BY id',
        [s.ws],
      );
      const w = getWorkspace(s.ws);
      return {
        workspace: {
          id: w.ws, label: w.label, kind: w.kind, data_class: w.data_class, data_note: w.data_note,
          coverage: `${w.history_start} to ${w.history_end}`, event: `${w.event_starts_at} to ${w.event_ends_at}`,
          immutable: !!w.immutable, seeded_from: w.seeded_from,
        },
        import_runs: runs,
        data_quality_findings: dq,
        all_workspaces: listWorkspaces().map((x) => ({ id: x.ws, label: x.label, data_class: x.data_class, immutable: !!x.immutable })),
      };
    },
  },

  {
    name: 'get_recent_activity',
    description: 'Recent audit entries for this workspace: proposals, confirmations, edits and rejected attempts.',
    parameters: z.object({ limit: z.number().int().min(1).max(50).optional() }),
    jsonSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
    run: (args, ctx) => {
      const limit = typeof args.limit === 'number' ? Math.min(50, Math.max(1, Math.round(args.limit))) : 15;
      return {
        workspace: ctx.ws,
        entries: listAudit(ctx.ws, limit).map((e) => ({
          at: e.created_at, actor: e.actor, action: e.action, entity: e.entity,
          entity_id: e.entity_id, outcome: e.outcome,
        })),
      };
    },
  },

  {
    name: 'calculate',
    description:
      'Evaluates an explicit arithmetic expression over numbers you have already obtained from other ' +
      'tools. Use this for every multi-step calculation instead of doing mental arithmetic, and show the ' +
      'expression in your answer. Supports + - * / ( ) and decimals only.',
    parameters: z.object({ expression: z.string().max(200), label: z.string().max(200).optional() }),
    jsonSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'e.g. "274000 / 2050" or "(2800/3500)*100".' },
        label: { type: 'string', description: 'What this computes, for the evidence card.' },
      },
      required: ['expression'],
    },
    run: (args) => {
      const expr = String(args.expression ?? '');
      if (!/^[0-9+\-*/().eE\s]+$/.test(expr)) {
        return { error: 'Only numbers and + - * / ( ) are allowed. Pass values you already read from other tools, not field names.' };
      }
      try {
        // eslint-disable-next-line no-new-func
        const value = Function(`"use strict"; return (${expr});`)() as number;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          return { expression: expr, value: null, note: 'The expression does not evaluate to a finite number (a zero denominator yields N/A, not infinity).' };
        }
        return { expression: expr, label: args.label ?? null, value, rounded: round(value, 4) };
      } catch {
        return { error: 'Could not evaluate that expression.' };
      }
    },
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  result?: unknown;
  error?: string;
  ms: number;
}

/** Validates and dispatches one tool call. Errors come back as data, never thrown. */
export function runTool(name: string, rawArgs: unknown, ctx: ToolContext): ToolCallRecord {
  const started = Date.now();
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) {
    return {
      name, args: {}, ok: false, ms: 0,
      error: `Unknown tool "${name}". Available: ${TOOLS.map((t) => t.name).join(', ')}`,
    };
  }
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
  const parsed = tool.parameters.safeParse(args);
  if (!parsed.success) {
    return {
      name, args, ok: false, ms: Date.now() - started,
      error: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`,
    };
  }
  try {
    const result = tool.run(args, ctx);
    return { name, args, ok: true, result, ms: Date.now() - started };
  } catch (err) {
    return {
      name, args, ok: false, ms: Date.now() - started,
      error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
  }
}
