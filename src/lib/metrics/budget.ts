/**
 * Budget ledger and the reallocation simulator.
 *
 * Three different quantities are kept strictly apart, because conflating them
 * is how a plan ends up double counting its own money:
 *   allocated  - the plan's intention for a line
 *   committed  - contracted but not yet posted (cannot be reallocated)
 *   spent      - net posted ledger amount (debits less credits)
 *   reallocatable = allocated - committed - spent, floored at zero
 *
 * Reallocation can only ever move UNSPENT, UNCOMMITTED money between lines. It
 * can never raise the approved ceiling.
 */
import { all, get, scalar } from '@/db/client';
import { endOfDayExclusiveMs } from '@/lib/time';
import { getWorkspace } from '@/lib/workspaces';
import { EVENT_2027, BETS } from '@/lib/plan';
import { effectiveTarget, ratio, round, DEFAULT_ASSUMED_SHOW_UP } from './engine';
import type { Evidence } from './types';

/** Saturation coefficient: how fast the marginal cost of a line degrades as it is used up. */
export const SATURATION_K = 0.8;

export interface LedgerLine {
  campaignId: string;
  campaignName: string;
  betKey: string | null;
  status: string;
  ownerName: string | null;
  allocatedInr: number;
  committedInr: number;
  spentInr: number;
  reallocatableInr: number;
  utilisation: number | null;
  goalAttendees: number | null;
  goalRegistrations: number | null;
  /** Registrations recorded against this line so far. */
  registrations: number;
  observedCostPerRegistrationInr: number | null;
  /** Average cost per attendee the line is currently on track for. */
  projectedAverageCpaInr: number | null;
  /** Cost of the NEXT attendee from this line. This is what reallocation uses. */
  marginalCpaInr: number | null;
  marginalCpaBasis: 'pilot_read' | 'observed_cost_per_registration' | 'plan_allocation' | 'unavailable';
  marginalCpaDetail: string;
  decisionBand: 'scale' | 'modify' | 'pause' | 'no_threshold' | 'no_data';
  thresholds: { scale: number | null; modify: number | null };
}

export interface BudgetLedger {
  ws: string;
  asOf: string;
  currency: string;
  ceilingInr: number | null;
  totalAllocatedInr: number;
  totalCommittedInr: number;
  totalSpentInr: number;
  totalReallocatableInr: number;
  unallocatedInr: number | null;
  lines: LedgerLine[];
  warnings: string[];
  evidence: Evidence;
}

/** Projected CPA read off a pilot arm, when one exists. */
function pilotProjectedCpa(ws: string, betKey: string | null): { cpa: number; detail: string } | null {
  if (!betKey) return null;
  const exp = get<{ id: string; metric_kind: string }>(
    `SELECT id, metric_kind FROM experiments WHERE ws = ? AND bet_key = ? LIMIT 1`, [ws, betKey],
  );
  if (!exp || exp.metric_kind !== 'cpa') return null;
  const arm = get<{ arm_name: string; outcome_n: number; spend_inr: number }>(
    `SELECT arm_name, outcome_n, spend_inr FROM experiment_arms
      WHERE experiment_id = ? AND is_control = 0 AND outcome_n > 0 AND spend_inr > 0
      ORDER BY id DESC LIMIT 1`,
    [exp.id],
  );
  if (!arm) return null;
  const cpa = arm.spend_inr / (arm.outcome_n * DEFAULT_ASSUMED_SHOW_UP);
  return {
    cpa,
    detail:
      `From the pilot arm "${arm.arm_name}": INR ${arm.spend_inr.toLocaleString('en-IN')} for ${arm.outcome_n} ` +
      `registrations, projected at the ${DEFAULT_ASSUMED_SHOW_UP * 100}% assumed show-up rate. ` +
      'Projected CPA, not realized CPA - no verified attendance exists yet.',
  };
}

export function budgetLedger(ws: string, asOf: string): BudgetLedger {
  const w = getWorkspace(ws);
  const cut = endOfDayExclusiveMs(asOf);
  const target = effectiveTarget(ws, asOf);
  const ceilingInr = target?.marketing_budget_inr ?? (w.kind === 'plan' ? EVENT_2027.budgetCeilingInr : null);

  const camps = all<{
    campaign_id: string; campaign_name: string; bet_key: string | null; status: string;
    owner_name: string | null; allocated_inr: number; committed_inr: number;
    goal_attendees: number | null; goal_registrations: number | null;
  }>(
    `SELECT campaign_id, campaign_name, bet_key, status, owner_name, allocated_inr, committed_inr,
            goal_attendees, goal_registrations
       FROM campaigns WHERE ws = ? ORDER BY campaign_id`,
    [ws],
  );

  const spendBy = new Map(
    all<{ campaign_id: string; spend: number }>(
      `SELECT campaign_id, COALESCE(SUM(marketing_spend_inr),0) AS spend FROM campaign_daily
        WHERE ws = ? AND activity_ms < ? GROUP BY campaign_id`,
      [ws, cut],
    ).map((r) => [r.campaign_id, r.spend]),
  );

  const regBy = new Map(
    all<{ campaign_id: string; n: number }>(
      `SELECT r.campaign_id AS campaign_id, count(DISTINCT r.person_id) AS n
         FROM registrations r JOIN people p ON p.ws = r.ws AND p.person_id = r.person_id
        WHERE r.ws = ? AND r.registered_ms < ? AND p.person_type = 'external'
          AND r.campaign_id IS NOT NULL GROUP BY r.campaign_id`,
      [ws, cut],
    ).map((r) => [r.campaign_id, r.n]),
  );

  const attendeeBy = new Map(
    all<{ campaign_id: string; n: number }>(
      `SELECT p.first_campaign_id AS campaign_id, count(DISTINCT p.person_id) AS n FROM people p
        WHERE p.ws = ? AND p.person_type='external' AND p.first_campaign_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM checkins c WHERE c.ws = p.ws AND c.person_id = p.person_id
                        AND c.occurred_ms < ? AND c.result='admitted' AND c.verification='verified')
        GROUP BY p.first_campaign_id`,
      [ws, cut],
    ).map((r) => [r.campaign_id, r.n]),
  );

  const lines: LedgerLine[] = camps.map((c) => {
    const spent = spendBy.get(c.campaign_id) ?? 0;
    const registrations = regBy.get(c.campaign_id) ?? 0;
    const attendees = attendeeBy.get(c.campaign_id) ?? 0;
    const reallocatable = Math.max(0, c.allocated_inr - c.committed_inr - spent);
    const utilisation = c.allocated_inr > 0 ? Math.min(1, spent / c.allocated_inr) : null;
    const bet = BETS.find((b) => b.key === c.bet_key);

    // Marginal CPA: pilot read first, then observed cost per registration,
    // then the plan allocation. Saturation is applied on top.
    let baseCpa: number | null = null;
    let basis: LedgerLine['marginalCpaBasis'] = 'unavailable';
    let detail = 'No basis available: this line has no pilot read, no registrations and no planned attendee goal.';

    const pilot = pilotProjectedCpa(ws, c.bet_key);
    if (attendees > 0 && spent > 0) {
      baseCpa = spent / attendees;
      basis = 'observed_cost_per_registration';
      detail = `Realized: INR ${spent.toLocaleString('en-IN')} spent / ${attendees} first-touch verified attendees.`;
    } else if (pilot) {
      baseCpa = pilot.cpa;
      basis = 'pilot_read';
      detail = pilot.detail;
    } else if (registrations > 0 && spent > 0) {
      baseCpa = spent / (registrations * DEFAULT_ASSUMED_SHOW_UP);
      basis = 'observed_cost_per_registration';
      detail =
        `INR ${spent.toLocaleString('en-IN')} spent / ${registrations} registrations, projected at the ` +
        `${DEFAULT_ASSUMED_SHOW_UP * 100}% assumed show-up rate. Projected CPA, not realized.`;
    } else if (c.allocated_inr > 0 && c.goal_attendees) {
      baseCpa = c.allocated_inr / c.goal_attendees;
      basis = 'plan_allocation';
      detail = `Plan only: INR ${c.allocated_inr.toLocaleString('en-IN')} allocated / ${c.goal_attendees} planned attendees. No observation behind this yet.`;
    }

    const saturationMultiplier = 1 + SATURATION_K * (utilisation ?? 0) ** 2;
    const marginal = baseCpa === null ? null : baseCpa * saturationMultiplier;
    if (baseCpa !== null) {
      detail += ` Saturation multiplier ${saturationMultiplier.toFixed(3)} applied at ${((utilisation ?? 0) * 100).toFixed(0)}% budget utilisation (illustrative model: 1 + ${SATURATION_K}u^2).`;
    }

    let band: LedgerLine['decisionBand'] = 'no_threshold';
    if (!bet || bet.metricKind !== 'cpa') band = 'no_threshold';
    else if (marginal === null) band = 'no_data';
    else if (marginal <= bet.scaleThreshold) band = 'scale';
    else if (marginal <= bet.modifyThreshold) band = 'modify';
    else band = 'pause';

    return {
      campaignId: c.campaign_id,
      campaignName: c.campaign_name,
      betKey: c.bet_key,
      status: c.status,
      ownerName: c.owner_name,
      allocatedInr: c.allocated_inr,
      committedInr: c.committed_inr,
      spentInr: spent,
      reallocatableInr: reallocatable,
      utilisation: round(utilisation, 4),
      goalAttendees: c.goal_attendees,
      goalRegistrations: c.goal_registrations,
      registrations,
      observedCostPerRegistrationInr: round(ratio(spent, registrations), 2),
      projectedAverageCpaInr: round(baseCpa, 2),
      marginalCpaInr: round(marginal, 2),
      marginalCpaBasis: basis,
      marginalCpaDetail: detail,
      decisionBand: band,
      thresholds: bet && bet.metricKind === 'cpa'
        ? { scale: bet.scaleThreshold, modify: bet.modifyThreshold }
        : { scale: null, modify: null },
    };
  });

  const totalAllocatedInr = lines.reduce((s, l) => s + l.allocatedInr, 0);
  const totalCommittedInr = lines.reduce((s, l) => s + l.committedInr, 0);
  const totalSpentInr = lines.reduce((s, l) => s + l.spentInr, 0);
  const totalReallocatableInr = lines.reduce((s, l) => s + l.reallocatableInr, 0);

  const warnings: string[] = [];
  if (ceilingInr !== null && totalAllocatedInr > ceilingInr) {
    warnings.push(`Allocations (INR ${totalAllocatedInr.toLocaleString('en-IN')}) exceed the approved ceiling (INR ${ceilingInr.toLocaleString('en-IN')}).`);
  }
  if (totalAllocatedInr === 0) {
    warnings.push('This workspace has no campaign allocations - the source workbook has no campaign-level budget field, so only net posted spend is known.');
  }
  warnings.push('Marginal CPA is an ILLUSTRATIVE model, not a measured elasticity. Reallocation decisions should be read together with the pilot thresholds and capacity constraints.');

  return {
    ws,
    asOf,
    currency: w.currency,
    ceilingInr,
    totalAllocatedInr,
    totalCommittedInr,
    totalSpentInr,
    totalReallocatableInr,
    unallocatedInr: ceilingInr === null ? null : ceilingInr - totalAllocatedInr,
    lines,
    warnings,
    evidence: {
      metric: 'Budget ledger',
      tables: ['campaigns', 'campaign_daily', 'targets', 'experiments', 'experiment_arms'],
      filters: [`ws = ${ws}`, `spend posted on or before ${asOf}`],
      formula: 'reallocatable = allocated - committed - net posted spend (floored at zero)',
      notes: [
        'Allocated, committed and spent are three separate quantities and are never added together.',
        'The approved ceiling comes from the target version in force at the selected date.',
      ],
    },
  };
}

// ----------------------------------------------------------- reallocation

export interface TransferProposal {
  ws: string;
  asOf: string;
  fromCampaignId: string;
  toCampaignId: string;
  amountInr: number;
}

export interface TransferSimulation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  fromCampaignId: string;
  fromCampaignName: string;
  toCampaignId: string;
  toCampaignName: string;
  amountInr: number;
  fromReallocatableInr: number;
  fromMarginalCpaInr: number | null;
  toMarginalCpaInr: number | null;
  attendeesLostFromSource: number | null;
  attendeesGainedAtTarget: number | null;
  projectedDeltaAttendees: number | null;
  ceilingInr: number | null;
  ceilingUnchanged: boolean;
  capacityNote: string;
  formula: string;
  caveats: string[];
}

/**
 * Simulates a reallocation. Pure - it never writes. Execution is a separate,
 * explicitly approved server action.
 */
export function simulateTransfer(p: TransferProposal): TransferSimulation {
  const ledger = budgetLedger(p.ws, p.asOf);
  const from = ledger.lines.find((l) => l.campaignId === p.fromCampaignId);
  const to = ledger.lines.find((l) => l.campaignId === p.toCampaignId);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!from) errors.push(`Source campaign ${p.fromCampaignId} does not exist in this workspace.`);
  if (!to) errors.push(`Destination campaign ${p.toCampaignId} does not exist in this workspace.`);
  if (p.fromCampaignId === p.toCampaignId) errors.push('Source and destination must be different campaigns.');
  if (!Number.isFinite(p.amountInr) || !Number.isInteger(p.amountInr)) errors.push('Amount must be a whole number of rupees.');
  if (p.amountInr <= 0) errors.push('Amount must be greater than zero. A reallocation cannot be negative.');
  if (from && p.amountInr > from.reallocatableInr) {
    errors.push(
      `Only INR ${from.reallocatableInr.toLocaleString('en-IN')} is unspent and uncommitted on "${from.campaignName}". ` +
      `Spent money cannot be moved, and committed money is contracted.`,
    );
  }

  const fromCpa = from?.marginalCpaInr ?? null;
  const toCpa = to?.marginalCpaInr ?? null;
  const lost = fromCpa && fromCpa > 0 ? p.amountInr / fromCpa : null;
  const gained = toCpa && toCpa > 0 ? p.amountInr / toCpa : null;
  const delta = lost !== null && gained !== null ? gained - lost : null;

  if (fromCpa === null || toCpa === null) {
    warnings.push('One of the lines has no marginal CPA basis, so the attendee impact cannot be estimated. The transfer can still be recorded, but without a projected effect.');
  }
  if (delta !== null && delta <= 0) {
    warnings.push('This transfer does not improve projected attendance: the destination is at least as expensive at the margin as the source.');
  }
  if (to && to.decisionBand === 'pause') {
    warnings.push(`"${to.campaignName}" is currently in the PAUSE band on its own pilot threshold. Moving money into it contradicts its stopping rule.`);
  }
  if (from && from.decisionBand === 'scale') {
    warnings.push(`"${from.campaignName}" is in the SCALE band. Taking money out of the most efficient line needs an explicit reason.`);
  }
  warnings.push(...ledger.warnings.filter((x) => x.startsWith('Marginal CPA is an ILLUSTRATIVE')));

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    fromCampaignId: p.fromCampaignId,
    fromCampaignName: from?.campaignName ?? p.fromCampaignId,
    toCampaignId: p.toCampaignId,
    toCampaignName: to?.campaignName ?? p.toCampaignId,
    amountInr: p.amountInr,
    fromReallocatableInr: from?.reallocatableInr ?? 0,
    fromMarginalCpaInr: fromCpa,
    toMarginalCpaInr: toCpa,
    attendeesLostFromSource: round(lost, 2),
    attendeesGainedAtTarget: round(gained, 2),
    projectedDeltaAttendees: round(delta, 2),
    ceilingInr: ledger.ceilingInr,
    ceilingUnchanged: true,
    capacityNote:
      'A projected attendance gain is not automatically deliverable: capacity feasibility is unknown without an approved venue, ' +
      'and staffing for the destination activity may need separate approval.',
    formula: 'projected delta attendees = amount / destination marginal CPA - amount / source marginal CPA',
    caveats: [
      'Marginal, not historical average, cost is used on both sides.',
      'Linear at the margin: it ignores saturation beyond the multiplier already applied and any step costs.',
      'Before saturation limits and capacity caps - treat the number as illustrative.',
      'The approved ceiling is never increased by a transfer.',
    ],
  };
}

/** The worked example from the strategy, kept honest about what it is. */
export function illustrativeTransferExample() {
  const amount = 15_000;
  const fromCpa = 175;
  const toCpa = 65;
  return {
    amount,
    fromCpa,
    toCpa,
    lost: amount / fromCpa,
    gained: amount / toCpa,
    delta: amount / toCpa - amount / fromCpa,
    label:
      `Illustrative: moving INR ${amount.toLocaleString('en-IN')} from a line with a marginal CPA of INR ${fromCpa} ` +
      `to one at INR ${toCpa} projects about +${Math.round(amount / toCpa - amount / fromCpa)} attendees, ` +
      'before saturation and capacity caps. Illustrative arithmetic, not a measured result.',
  };
}
