/**
 * The 2027 growth model: scenarios, the base acquisition plan, the five bets,
 * the staged timeline and the operating guardrails.
 *
 * EVERYTHING IN THIS FILE IS A PLANNING ASSUMPTION, not a measurement.
 * Numbers that are derived from the 2025 source workbook are marked
 * `derived_from_source` in `src/lib/assumptions.ts`; everything else is a
 * forward assumption that has to be validated by the pilots in `experiments`.
 */

export const EVENT_2027 = {
  name: 'CampusFest Chennai 2027',
  city: 'Chennai',
  cityRationale:
    'Chennai is a tier-1 city with one of India dense student catchments (IIT Madras, Anna University ' +
    'constituent and affiliated colleges, VIT Chennai, SRM, Loyola, MCC, Stella Maris and others) inside a ' +
    'single metro transit footprint, an established festival culture (Saarang, Shaastra) that makes a ' +
    'hybrid tech-culture-gaming format legible to students, and short intra-city travel distances - which ' +
    'matters because travel friction is one of the few documented drivers of free-event no-shows.',
  format: 'Two-day hybrid technology, culture, gaming and entertainment festival. Free general admission.',
  startsAt: '2027-03-13T10:00:00+05:30',
  endsAt: '2027-03-14T20:00:00+05:30',
  day1: '2027-03-13',
  day2: '2027-03-14',
  /** Planning window: 90 days before day 1. */
  planStart: '2026-12-13',
  /** Reporting window end (one week of post-event ledger postings). */
  planEnd: '2027-03-21',
  budgetCeilingInr: 300_000,
  horizonDays: 90,
  initialNetworkInstitutions: 20,
  fictional: true,
} as const;

/** Milestone day labels used by the trajectory charts. */
export const MILESTONES = [
  { key: 'D-90', date: '2026-12-13' },
  { key: 'D-75', date: '2026-12-28' },
  { key: 'D-60', date: '2027-01-12' },
  { key: 'D-45', date: '2027-01-27' },
  { key: 'D-30', date: '2027-02-11' },
  { key: 'D-15', date: '2027-02-26' },
  { key: 'Event', date: '2027-03-13' },
] as const;

export type ScenarioKey = 'downside' | 'historical_rate' | 'base' | 'stretch';

export interface Scenario {
  key: ScenarioKey;
  label: string;
  registrations: number;
  showUpRate: number;
  walkIns: number;
  /** Unique verified external attendee target / projection. */
  uniqueAttendees: number;
  budgetInr: number;
  costPerAttendeeInr: number;
  conditional: boolean;
  note: string;
}

/**
 * Scenario grid. uniqueAttendees is the planning target, stated as an integer
 * at the end of the calculation; registrations x show-up + walk-ins lands
 * within rounding of it (the plan then rounds to a round number).
 */
export const SCENARIOS: Record<ScenarioKey, Scenario> = {
  downside: {
    key: 'downside',
    label: 'Downside',
    registrations: 3750,
    showUpRate: 0.5,
    walkIns: 125,
    uniqueAttendees: 2000,
    budgetInr: 300_000,
    costPerAttendeeInr: 150,
    conditional: false,
    note: 'Free admission weakens intent, partner recruitment slips, or recovery fails. 3750 x 50% + 125 = 2000.',
  },
  historical_rate: {
    key: 'historical_rate',
    label: 'Historical-rate reference',
    registrations: 4800,
    showUpRate: 0.6875,
    walkIns: 160,
    uniqueAttendees: 3460,
    budgetInr: 300_000,
    costPerAttendeeInr: 86.71,
    conditional: false,
    note:
      'The base registration plan delivered at the 2025 all-registered show-up rate (1925/2800 = 68.75%). ' +
      '4800 x 68.75% = 3300, + 160 walk-ins = 3460. This is the honest "no show-up improvement" case.',
  },
  base: {
    key: 'base',
    label: 'Base target',
    registrations: 4800,
    showUpRate: 0.8,
    walkIns: 160,
    uniqueAttendees: 4000,
    budgetInr: 300_000,
    costPerAttendeeInr: 75,
    conditional: false,
    note:
      'Base registration plan plus an 11.25 pp all-registered show-up improvement from the Attendance ' +
      'Recovery Engine. 4800 x 80% = 3840, + 160 walk-ins = 4000.',
  },
  stretch: {
    key: 'stretch',
    label: 'Stretch (conditional)',
    registrations: 6800,
    showUpRate: 0.85,
    walkIns: 220,
    uniqueAttendees: 6000,
    budgetInr: 300_000,
    costPerAttendeeInr: 50,
    conditional: true,
    note:
      'Unlocked only after leading indicators, venue capacity and reserve feasibility are validated. ' +
      '6800 x 85% = 5780, + 220 walk-ins = 6000. Requires exceptional marginal efficiency at the same ' +
      'INR 300,000 ceiling, and does not assume extra capacity or staff exist automatically.',
  },
};

/** 2025 reference rates, recomputed from the source workbook (see tests). */
export const HISTORICAL_2025 = {
  campaignProspects: 3500,
  walkIns: 125,
  externalIdentities: 3625,
  registered: 2800,
  confirmed: 2500,
  registeredVerifiedAttendees: 1925,
  unregisteredVerifiedVisitors: 125,
  uniqueVerifiedVisitors: 2050,
  netSpendFinalInr: 274_000,
  netSpendAtEventEndInr: 276_500,
  registrationConversion: 2800 / 3500,
  confirmationRate: 2500 / 2800,
  confirmedShowUp: 1925 / 2500,
  allRegisteredShowUp: 1925 / 2800,
  costPerVerifiedVisitorFinal: 274_000 / 2050,
  costPerVerifiedVisitorAtEventEnd: 276_500 / 2050,
} as const;

export interface AcquisitionLine {
  campaignId: string;
  name: string;
  channel: string;
  prospects: number;
  registrations: number;
  budgetInr: number;
  /** Expected attendees at the base 80% show-up rate. */
  expectedAttendees: number;
  owner: string;
  ownerId: string;
  betKey: string;
}

/**
 * Base acquisition plan. Prospects are assigned ONCE - deduplicated across
 * campaigns - so these cohorts do not overlap in the model.
 * Totals: 6550 prospects, 4800 registrations, INR 240,000, 3840 attendees at 80%.
 */
export const BASE_ACQUISITION: AcquisitionLine[] = [
  {
    campaignId: 'P01',
    name: 'Campus Wars',
    channel: 'campus_program',
    prospects: 2500,
    registrations: 2100,
    budgetInr: 80_000,
    expectedAttendees: 1680,
    owner: 'Meera Iyer',
    ownerId: 'T03',
    betKey: 'campus_wars',
  },
  {
    campaignId: 'P02',
    name: 'Squad Unlock',
    channel: 'referrals',
    prospects: 1800,
    registrations: 1100,
    budgetInr: 60_000,
    expectedAttendees: 880,
    owner: 'Dev Malhotra',
    ownerId: 'T06',
    betKey: 'squad_unlock',
  },
  {
    campaignId: 'P03',
    name: 'CampusFest on Wheels',
    channel: 'field_activation',
    prospects: 1000,
    registrations: 700,
    budgetInr: 55_000,
    expectedAttendees: 560,
    owner: 'Arjun Verma',
    ownerId: 'T04',
    betKey: 'on_wheels',
  },
  {
    campaignId: 'P04',
    name: 'Creator Performance Network',
    channel: 'creators',
    prospects: 600,
    registrations: 350,
    budgetInr: 30_000,
    expectedAttendees: 280,
    owner: 'Nisha Rao',
    ownerId: 'T05',
    betKey: 'creators',
  },
  {
    campaignId: 'P05',
    name: 'Organic / community baseline',
    channel: 'organic',
    prospects: 650,
    registrations: 550,
    budgetInr: 15_000,
    expectedAttendees: 440,
    owner: 'Arjun Verma',
    ownerId: 'T04',
    betKey: 'organic',
  },
];

/** Non-acquisition allocations that complete the INR 300,000 ceiling. */
export const RESERVE_LINES = [
  {
    campaignId: 'P06',
    name: 'Attendance Recovery Engine',
    channel: 'lifecycle',
    budgetInr: 35_000,
    owner: 'Dev Malhotra',
    ownerId: 'T06',
    betKey: 'recovery',
    purpose:
      'Converts registrations already paid for into verified attendance. No new prospect acquisition is ' +
      'credited to this line - its contribution is the show-up rate, which is cross-channel.',
  },
  {
    campaignId: 'P07',
    name: 'Controlled experiment reserve',
    channel: 'reserve',
    budgetInr: 25_000,
    owner: 'Arjun Verma',
    ownerId: 'T04',
    betKey: 'reserve',
    purpose:
      'Held back for pilots and reallocation decisions taken on marginal - not historical average - cost. ' +
      'May fund a controlled paid-social test if marginal returns beat the alternatives.',
  },
] as const;

export const BASE_PLAN_TOTALS = {
  prospects: BASE_ACQUISITION.reduce((s, l) => s + l.prospects, 0),
  registrations: BASE_ACQUISITION.reduce((s, l) => s + l.registrations, 0),
  acquisitionBudgetInr: BASE_ACQUISITION.reduce((s, l) => s + l.budgetInr, 0),
  expectedAttendees: BASE_ACQUISITION.reduce((s, l) => s + l.expectedAttendees, 0),
  recoveryBudgetInr: 35_000,
  reserveBudgetInr: 25_000,
  get totalBudgetInr() {
    return this.acquisitionBudgetInr + this.recoveryBudgetInr + this.reserveBudgetInr;
  },
  get registrationConversion() {
    return this.registrations / this.prospects; // 4800/6550 = 73.28%, NOT 80%
  },
} as const;

/** Conditional stretch acquisition split (deduplicated prospects). */
export const STRETCH_ACQUISITION = [
  { campaignId: 'P01', name: 'Campus Wars', prospects: 3200, registrations: 2800 },
  { campaignId: 'P02', name: 'Squad Unlock', prospects: 2200, registrations: 1850 },
  { campaignId: 'P03', name: 'CampusFest on Wheels', prospects: 1100, registrations: 900 },
  { campaignId: 'P04', name: 'Creator Performance Network', prospects: 700, registrations: 550 },
  { campaignId: 'P05', name: 'Organic / community baseline', prospects: 800, registrations: 700 },
] as const;

/**
 * Incremental growth accounting against 2025 actual attendance (2050).
 * Registration deltas are PLANNING deltas and source re-mapping, not causal lift.
 */
export const INCREMENTAL_ACCOUNTING = {
  baseline2025Attendance: 2050,
  registrationDelta: 2000,
  /** +2000 registrations delivered at the 2025 show-up rate of 68.75%. */
  fromExtraRegistrations: 1375,
  /** +11.25 pp show-up improvement applied across the 4800 registration base. */
  fromShowUpUplift: 540,
  fromExtraWalkIns: 35,
  totalIncrease: 1950,
  target: 4000,
  warning:
    'The show-up contribution is cross-channel. It must never be added on top of the already improved ' +
    '3840 expected attendees - 3840 already contains the 80% rate.',
  sourceMapping: [
    {
      newLine: 'Campus Wars',
      replaces: 'Campus Ambassadors + College Partnerships',
      baselineRegistrations: 970,
      delta: 1130,
    },
    { newLine: 'Squad Unlock', replaces: 'Student Referrals', baselineRegistrations: 350, delta: 750 },
    { newLine: 'CampusFest on Wheels', replaces: 'new line', baselineRegistrations: 0, delta: 700 },
    { newLine: 'Creator Performance Network', replaces: 'Creator Partners', baselineRegistrations: 350, delta: 0 },
    { newLine: 'Organic / community', replaces: 'Organic Search + Community Groups', baselineRegistrations: 450, delta: 100 },
    { newLine: 'No paid social in base', replaces: 'Paid Social', baselineRegistrations: 680, delta: -680 },
  ],
} as const;

/** Planned registration trajectory (assumption, used as the pace guardrail). */
export const TRAJECTORY = {
  base: [
    { milestone: 'D-75', date: '2026-12-28', registrations: 240 },
    { milestone: 'D-60', date: '2027-01-12', registrations: 720 },
    { milestone: 'D-45', date: '2027-01-27', registrations: 1680 },
    { milestone: 'D-30', date: '2027-02-11', registrations: 2880 },
    { milestone: 'D-15', date: '2027-02-26', registrations: 4080 },
    { milestone: 'Event', date: '2027-03-13', registrations: 4800 },
  ],
  stretch: [
    { milestone: 'D-75', date: '2026-12-28', registrations: 340 },
    { milestone: 'D-60', date: '2027-01-12', registrations: 1020 },
    { milestone: 'D-45', date: '2027-01-27', registrations: 2380 },
    { milestone: 'D-30', date: '2027-02-11', registrations: 4080 },
    { milestone: 'D-15', date: '2027-02-26', registrations: 5780 },
    { milestone: 'Event', date: '2027-03-13', registrations: 6800 },
  ],
} as const;

export interface Bet {
  key: string;
  rank: number;
  name: string;
  campaignId: string;
  budgetInr: number;
  concept: string;
  whyItCouldWork: string;
  expectedContribution: string;
  /** How the pilot is run. */
  test: string;
  unitOfRandomization: string;
  primaryMetric: string;
  leadingIndicators: string[];
  guardrails: string[];
  /** Projected-CPA decision thresholds in INR, or pp for the recovery bet. */
  thresholds: { scale: string; modify: string; stop: string };
  metricKind: 'cpa' | 'rate_pp';
  scaleThreshold: number;
  modifyThreshold: number;
  timeline: string;
  risks: string[];
  dependencies: string[];
  overlap: string;
}

/**
 * The five bets, ranked by expected INCREMENTAL verified attendance per rupee
 * under execution constraints - not by gross attributed counts, and not by a
 * numeric RICE score. RICE was used only as a qualitative sorting heuristic.
 */
export const BETS: Bet[] = [
  {
    key: 'recovery',
    rank: 1,
    name: 'Attendance Recovery Engine',
    campaignId: 'P06',
    budgetInr: 35_000,
    concept:
      'A consent-aware lifecycle engine over people who have ALREADY registered: segment by latest ' +
      'registration status (confirmed, cancelled, waitlisted, interested), then run reminders, group ' +
      'commitment prompts, a clear cancellation / slot-release path, a travel guide and a personal ' +
      'itinerary. The Festival Experience Passport is a concept inside this strategy - venue map and ' +
      'entry guidance, slots, group reconfirmation, recommended tech and culture events, schedule ' +
      'updates - not a separate app to build.',
    whyItCouldWork:
      'In 2025, 875 registered people never attended, and 575 of them were still in confirmed state at ' +
      'the end. Those registrations are already paid for: moving the all-registered show-up rate costs ' +
      'nothing in acquisition. It is the cheapest unit of incremental attendance available, and free ' +
      'admission is exactly the condition under which intent decays.',
    expectedContribution:
      'Planned +540 verified attendees at 4800 registrations - that is the 11.25 pp move from the 2025 ' +
      'all-registered rate of 68.75% to the 80% goal. One example path to 80%: 92% of registrations ' +
      'confirmed x ~87% show-up among confirmed. Pre-event signals (confirmation, itinerary opens) are ' +
      'NOT proven attendance uplift; only the randomized read counts.',
    test:
      'Randomize assigned registered people (person or group level, whichever avoids interference) into ' +
      'recovery vs standard comms. Intention-to-treat on the assigned set. Pre-declared 14-day read ' +
      'window per wave, with the decisive read after the event.',
    unitOfRandomization: 'person, escalating to squad/group where interference is likely',
    primaryMetric: 'unique verified attendance among assigned registered people (ITT)',
    leadingIndicators: [
      'confirmation rate among assigned registrations',
      'reconfirmation rate after a cancellation',
      'itinerary / passport engagement rate',
      'opt-out rate (guardrail, must not rise)',
    ],
    guardrails: [
      'opted-out people are excluded from every wave - no messaging modelled to them',
      'waitlist release never exceeds approved physical occupancy',
      'no claim that a risk score predicts individual no-show; rule-based status flags only',
      'stop early for any consent or safety problem regardless of effect size',
    ],
    thresholds: {
      scale: 'scale at >= 10 pp uplift in verified show-up among assigned people',
      modify: 'modify between 3 pp and under 10 pp',
      stop: 'stop below 3 pp once evidence and cost are sufficient',
    },
    metricKind: 'rate_pp',
    scaleThreshold: 10,
    modifyThreshold: 3,
    timeline:
      'Starts the day registrations open and intensifies from D-30. Waves at D-30, D-14, D-7, D-2 and ' +
      'during the event for day-2 return.',
    risks: [
      'message fatigue and opt-outs',
      'confirmation is a weak proxy - people confirm and still do not travel',
      'clustering within squads inflates apparent precision if ignored',
    ],
    dependencies: ['consent records', 'registration status history', 'approved occupancy figure'],
    overlap:
      'Measured on registrations produced by every acquisition bet, so its effect must never be added to ' +
      'a channel attendee count - it multiplies them.',
  },
  {
    key: 'campus_wars',
    rank: 2,
    name: 'Campus Wars',
    campaignId: 'P01',
    budgetInr: 80_000,
    concept:
      'A cross-category inter-college championship (tech, culture, gaming) run through 20 partner ' +
      'campuses and 40 student ambassadors (2 per campus) on unique tracked links, with a ' +
      'college-normalized leaderboard. Scoring rewards VERIFIED ATTENDANCE, not registrations.',
    whyItCouldWork:
      'The two 2025 lines that worked on cost were ambassadors and college partnerships: together 970 ' +
      'registrations and 775 first-touch attendees for INR 73,000. Peer distribution inside a campus is ' +
      'cheap and high-trust, and a championship frame gives a group a reason to travel together.',
    expectedContribution:
      '2500 deduplicated prospects, 2100 registrations, 1680 attendees at the 80% base rate. ' +
      'Incremental registrations vs the 2025 lines it replaces: +1130.',
    test:
      'Pilot matched college clusters: paired by size and prior engagement, Campus Wars in one arm, ' +
      'standard outreach in the other. Compare incremental registered prospects per campus.',
    unitOfRandomization: 'college cluster (matched pairs)',
    primaryMetric: 'incremental registered deduplicated prospects per activated campus',
    leadingIndicators: [
      'activated campuses vs 20 target',
      'qualified leads per campus vs 125 target',
      'lead to registration conversion',
      'duplicate rate across campuses (guardrail)',
    ],
    guardrails: [
      '84% lead-to-registration is optimistic - validate on the pilot before scaling spend',
      'no incentive that rewards registration volume over verified attendance',
      'cluster contamination between neighbouring campuses is acknowledged, not assumed away',
      'no participation fee required from any college or student',
    ],
    thresholds: {
      scale: 'scale at projected CPA <= INR 75',
      modify: 'modify above INR 75 up to INR 110',
      stop: 'pause above INR 110 after the agreed pilot sample and duration',
    },
    metricKind: 'cpa',
    scaleThreshold: 75,
    modifyThreshold: 110,
    timeline: 'Setup D-90 to D-75. Campus program live from D-75. Leaderboard resets weekly to the event.',
    risks: [
      'partner recruitment slips - 20 campuses is an activation goal, not 20 signed partnerships',
      'large campuses dominate the leaderboard and crowd out smaller ones',
      'ambassador churn mid-programme',
    ],
    dependencies: ['college permissions', '40 recruited ambassadors', 'unique-link tracking'],
    overlap: 'Shares student catchment with Squad Unlock and On Wheels; prospects are deduplicated once, first touch wins.',
  },
  {
    key: 'squad_unlock',
    rank: 3,
    name: 'Squad Unlock',
    campaignId: 'P02',
    budgetInr: 60_000,
    concept:
      'Group-first registration. A student registers, invites friends, builds a shared festival plan, and ' +
      'the squad unlocks non-monetary group experience rewards (reserved seating blocks, a gaming slot, a ' +
      'green-room meet) only when attendance is VERIFIED at the gate.',
    whyItCouldWork:
      'Referrals were the cheapest 2025 channel by far: INR 19,000 for 275 first-touch attendees, ' +
      'INR 69.09 per attendee. Groups also travel together, which is the specific failure mode of a free ' +
      'event - a lone registrant drops out silently; a squad has social cost to dropping out.',
    expectedContribution:
      '1800 unique prospects and 1100 registrations, from an assumed 450 referrers x 4 deduplicated ' +
      'invitees. 880 attendees at the 80% base rate. Incremental registrations vs 2025 referrals: +750.',
    test: 'Randomize at squad level: standard individual flow vs group flow. Compare verified attendance per invited prospect.',
    unitOfRandomization: 'squad (the inviting cluster)',
    primaryMetric: 'verified attendance per deduplicated invited prospect',
    leadingIndicators: [
      'unique invites sent and accepted',
      'invite to registration conversion',
      'duplicate / fraud rate (guardrail)',
      'squad size distribution',
    ],
    guardrails: [
      'rewards cap total liability and only vest on verified attendance',
      'consent-aware invitations; an invite is not consent to a nurture sequence',
      'anti-fraud on self-invites and recycled identities',
      '450 referrers x 4 is an assumption, not an observed fan-out',
    ],
    thresholds: {
      scale: 'scale at projected CPA <= INR 80',
      modify: 'modify above INR 80 up to INR 120',
      stop: 'pause above INR 120',
    },
    metricKind: 'cpa',
    scaleThreshold: 80,
    modifyThreshold: 120,
    timeline: 'Referral and squad mechanics live from D-60, with activation pushes at D-45 and D-21.',
    risks: ['reward gaming', 'fan-out below 4', 'squad interference contaminating a person-level read'],
    dependencies: ['invite tracking', 'reward fulfilment capacity', 'gate verification feed'],
    overlap: 'Invitees frequently sit inside Campus Wars campuses; dedupe by first touch before crediting either line.',
  },
  {
    key: 'on_wheels',
    rank: 4,
    name: 'CampusFest on Wheels',
    campaignId: 'P03',
    budgetInr: 55_000,
    concept:
      'Ten approved mini-activations - a travelling demo stage with gaming stations and a culture act - ' +
      'parked at campuses and transit-adjacent student hubs, capturing identified leads on the spot.',
    whyItCouldWork:
      'It reaches students who are not in an ambassador network and not searching for the event. Physical ' +
      'demonstration converts attention into an identified lead in one step, with no paid-platform ' +
      'intermediary.',
    expectedContribution:
      '10 activations x 100 qualified leads = 1000 prospects, 700 registrations, 560 attendees at 80%. ' +
      'Entirely new registrations: +700 against a 2025 baseline of zero.',
    test:
      'Pilot two campuses first. Compare against matched campuses NOT exposed to the roadshow. Count only ' +
      'new deduplicated people, excluding anyone already credited to Campus Wars.',
    unitOfRandomization: 'campus (matched, unexposed comparison)',
    primaryMetric: 'new deduplicated registered prospects per activation',
    leadingIndicators: [
      'permissions secured vs 10 planned',
      'qualified leads per activation vs 100 target',
      'cost per qualified lead',
      'overlap rate with Campus Wars (guardrail)',
    ],
    guardrails: [
      'campus access permissions are a hard dependency - if denied, reallocate rather than assume access',
      'no double-crediting of people Campus Wars already acquired',
      'weather and logistics can void an activation; the plan must survive losing two',
    ],
    thresholds: {
      scale: 'scale at projected CPA <= INR 115',
      modify: 'modify above INR 115 up to INR 150',
      stop: 'pause above INR 150',
    },
    metricKind: 'cpa',
    scaleThreshold: 115,
    modifyThreshold: 150,
    timeline: 'Two pilot activations from D-60; remaining eight D-45 to D-15 subject to the pilot read.',
    risks: ['permission denial', 'high fixed cost per activation', 'leads with low travel intent'],
    dependencies: ['campus permissions', 'vehicle and crew', 'on-site lead capture'],
    overlap: 'Deliberately targets campuses outside the 20 Campus Wars partners to keep the cohorts separable.',
  },
  {
    key: 'creators',
    rank: 5,
    name: 'Creator Performance Network',
    campaignId: 'P04',
    budgetInr: 30_000,
    concept:
      'Test 5 of up to 20 local micro-creators on unique codes, paid a capped fixed fee plus an incentive ' +
      'that only vests on verified attendance. No large upfront celebrity campaign.',
    whyItCouldWork:
      'The 2025 creator line was the second most expensive channel: INR 59,000 for 175 first-touch ' +
      'attendees, INR 337 each, with 490 prospects converting to only 350 registrations. The content ' +
      'reached people; the compensation model rewarded reach rather than attendance. The bet is on the ' +
      'new compensation model, not on more creator spend.',
    expectedContribution:
      '600 prospects and 350 registrations - deliberately NOT above the 2025 creator registration count. ' +
      '280 attendees at 80%. The goal is lower cost per registration and a validated payment model.',
    test:
      'Unique code per creator. Compare cost per incremental registration against the alternative uses of ' +
      'the same rupees, plus audience-fit and fraud checks.',
    unitOfRandomization: 'creator (code-level), with staggered start dates',
    primaryMetric: 'cost per incremental registration, then verified attendance per code',
    leadingIndicators: [
      'registrations per code',
      'audience fit (student share of responders)',
      'fraud / duplicate code use (guardrail)',
      'cost per registration vs the reserve alternative',
    ],
    guardrails: [
      'views alone are never a success measure',
      'no guaranteed uplift assumed against 2025 creator registrations',
      'incentive caps fixed before launch; no renegotiation mid-flight',
    ],
    thresholds: {
      scale: 'scale at projected CPA <= INR 125',
      modify: 'modify above INR 125 up to INR 175',
      stop: 'pause above INR 175',
    },
    metricKind: 'cpa',
    scaleThreshold: 125,
    modifyThreshold: 175,
    timeline: 'Creator onboarding from D-45; first codes live D-45, read at D-30.',
    risks: ['audience mismatch', 'inflated reach claims', 'code sharing outside the target audience'],
    dependencies: ['creator contracts with capped liability', 'code attribution'],
    overlap: 'Creator audiences overlap paid social; the base plan funds no paid social, so the reserve test is the comparison.',
  },
];

/** Deprioritised or rejected, with the reason. */
export const REJECTED_BETS = [
  {
    name: 'Broad paid social at 2025 scale',
    decision: 'Deprioritised out of the base plan',
    why:
      'In 2025 it was the largest line (INR 93,000) and the worst on attendance: 960 first-touch ' +
      'prospects but only 340 first-touch attendees - INR 273.53 per attendee, and a 71% ' +
      'registration rate that collapsed to 35% show-up. It buys impressions, not travel intent. ' +
      'The reserve may fund a small controlled test if marginal returns beat the alternatives.',
  },
  {
    name: 'Paid celebrity headline announcement',
    decision: 'Rejected',
    why:
      'Artist fees and lineup are a separate unresolved production dependency, not a marketing lever ' +
      'we control. Committing marketing budget to amplify an unconfirmed lineup risks the whole ceiling ' +
      'on a dependency outside this plan.',
  },
  {
    name: 'Paid cash referral bounties',
    decision: 'Rejected',
    why:
      'Cash per registration distorts exactly the metric we care about and creates unbounded reward ' +
      'liability. Squad Unlock uses non-monetary group rewards that vest only on verified attendance.',
  },
  {
    name: 'A separate attendee mobile app',
    decision: 'Rejected for this cycle',
    why:
      'Install friction would sit directly in front of the show-up step we are trying to improve. The ' +
      'Experience Passport ships as a concept inside the recovery flow instead.',
  },
];

/** Staged 90-day investment plan. */
export const STAGE_PLAN = [
  { window: 'D-90 to D-75', focus: 'Setup: partner outreach pipeline (target 30 prospective institutions), ambassador recruitment, tracking, consent plumbing, experiment pre-registration.' },
  { window: 'D-75 onward', focus: 'Campus Wars programme live across activated campuses.' },
  { window: 'D-60 onward', focus: 'Squad Unlock referral mechanics and the first two On Wheels activations.' },
  { window: 'D-45 onward', focus: 'Creator codes live; remaining On Wheels activations subject to the pilot read.' },
  { window: 'Registration open, intensifying D-30', focus: 'Attendance Recovery Engine waves.' },
  { window: 'Weekly', focus: 'Reserve review on marginal CPA, saturation and capacity feasibility.' },
];

/** Operating guardrails. Capacity is NOT a certified figure. */
export const GUARDRAILS = {
  venueStatus: 'unknown - no venue, date or partner commitment is implied by this plan',
  illustrativeMaxSimultaneousOccupancy: 2500,
  occupancyNote:
    'Illustrative maximum simultaneous TOTAL occupancy of 2500 includes staff, artists and organizers - ' +
    'not 2500 attendees. It is an illustrative planning figure, not a certified capacity.',
  dailyAdmissionsPlanningAssumption: 4000,
  dailyAdmissionsNote:
    'Daily admissions up to 4000 is a planning assumption, not certified capacity. Repeat visits and ' +
    'peak concurrency both matter and are not the same as a daily total.',
  capacityFeasibility:
    'Capacity feasibility is UNKNOWN until an approved venue and occupancy certificate exist. It cannot ' +
    'be inferred from check-in counts alone, because the source has no exit or occupancy feed.',
  rules: [
    'No overbooking beyond approved occupancy; slot caps enforced on waitlist release.',
    'Free admission means show-up risk is the dominant uncertainty, not reach.',
    'Schedule reliability, queue times and attendee experience are tracked as risks, not as achievements.',
    'Event production costs, artist fees and venue arrangements are separate unresolved dependencies.',
  ],
  outOfScope: [
    'real QR scanning hardware',
    'real outbound messaging to real people',
    'live maps and live queue estimates',
    'a separate attendee mobile application',
  ],
  team: {
    illustrativeCoreMembers: 12,
    note: 'Illustrative 12-member core team. Campus access, activation sites and vehicle movement all require permissions that are not yet granted.',
  },
} as const;

/** Pilot discipline applied to every bet. */
export const PILOT_DISCIPLINE = {
  preDeclare: ['duration (7-14 days)', 'minimum data threshold', 'primary metric', 'guardrails', 'stopping logic'],
  minimumDataThresholdNote:
    'Default floor of 100 deduplicated prospects per arm for acquisition pilots, subject to power and ' +
    'cluster feasibility - a clustered design needs more.',
  powerExample:
    'For the recovery read, detecting 68.75% vs 80% at two-sided alpha 0.05 and 80% power needs about ' +
    '236 people per arm under independent Bernoulli outcomes. Recalculate for clustering and attrition - ' +
    'squad-level randomization inflates the requirement.',
  cpaCaveat:
    'Early cost per registration x expected show-up gives a PROJECTED CPA. Realized CPA only exists after ' +
    'the event, using verified unique people and actual net spend.',
  antiPatterns: [
    'no peeking - reads happen at the pre-declared points',
    'attributed counts are not incremental effect',
    'gross reach is not comparable across channels',
    'holdouts or matched comparisons, with limitations stated',
  ],
} as const;

export function scenarioList(): Scenario[] {
  return [SCENARIOS.downside, SCENARIOS.historical_rate, SCENARIOS.base, SCENARIOS.stretch];
}

export function betByKey(key: string): Bet | undefined {
  return BETS.find((b) => b.key === key);
}
