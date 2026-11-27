/**
 * Assumption registry. Every number the product shows is classified here so a
 * reader can tell sourced facts from forward assumptions.
 *
 * evidence_class:
 *   source_data          - read directly off the supplied workbook
 *   derived_from_source  - computed from workbook rows by the metrics engine
 *   planning_assumption  - a forward choice with no measurement behind it
 *   vendor_guidance      - published vendor advice, not Chennai-specific
 *   community_anecdote   - self-reported public discussion, not representative
 *   institutional_report - official institutional publication
 */
export interface Assumption {
  key: string;
  scope: string;
  statement: string;
  value?: string;
  unit?: string;
  basis: string;
  evidence_class:
    | 'source_data'
    | 'derived_from_source'
    | 'planning_assumption'
    | 'vendor_guidance'
    | 'community_anecdote'
    | 'institutional_report';
  confidence: 'high' | 'medium' | 'low';
  source_url?: string;
}

export const ASSUMPTIONS: Assumption[] = [
  // ---------------------------------------------------------------- source
  {
    key: 'src.timezone',
    scope: '2025 source',
    statement:
      'All workbook timestamps are Asia/Kolkata wall-clock. India has a fixed +05:30 offset with no DST ' +
      'across the covered period, so a fixed-offset implementation is exact.',
    value: '+05:30',
    basis: 'Read me sheet: "All source timestamps include +05:30"; Event sheet timezone = Asia/Kolkata.',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.coverage',
    scope: '2025 source',
    statement:
      'Source coverage is 15 Jan - 20 Apr 2025. Filters outside this window are labelled out-of-range ' +
      'rather than silently returning zero.',
    value: '2025-01-15 to 2025-04-20',
    basis: 'Event.history_start / history_end and the Read me source guidance.',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.eod',
    scope: 'metrics',
    statement:
      'A selected date means the end of that IST day: the filter is an exclusive upper bound at the next ' +
      'local midnight.',
    basis: 'Read me sheet: "Each selected date means the end of that day in Asia/Kolkata".',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.dedupe',
    scope: '2025 source',
    statement:
      'Repeated stable IDs are import retries and count once. Two rows sharing an ID but differing in any ' +
      'other field are recorded as a data-quality error, never silently overwritten.',
    value: 'activity 2 dup, history 4 dup, check-in 20 dup; 0 conflicting',
    basis: 'Read me sheet plus the import run report (Data Intelligence > Import status).',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'src.verified_only',
    scope: 'metrics',
    statement:
      'A verified external visitor is a distinct external person_id with at least one check-in that is ' +
      'both result=admitted AND verification=verified, deduplicated across days and sources.',
    basis: 'Field guide: "Only admitted+verified records establish a verified admission."',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.attribution',
    scope: 'metrics',
    statement:
      'Campaign attendee and prospect metrics use FIRST-TOUCH attribution via People.first_campaign_id. ' +
      'The campaign recorded on a registration and the campaign on an interaction are separate dimensions ' +
      'and are reported separately. Attribution is a source relationship, not causality.',
    basis: 'Field guide campaign_id note; Read me attribution guidance.',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.anon_events',
    scope: 'metrics',
    statement:
      'Impressions, clicks, reported reach, landing sessions and registration starts are anonymous event ' +
      'counts. They are summed as events, never as unique people, and summed platform reach is not ' +
      'globally unique reach.',
    basis: 'Field guide definitions for campaign_daily.',
    evidence_class: 'source_data',
    confidence: 'high',
  },
  {
    key: 'src.spend_net',
    scope: 'metrics',
    statement:
      'Net posted spend is debits less credits on their posting date. Negative rows are vendor credits ' +
      'and reduce spend from the date they post, not retroactively.',
    value: '4 credit rows totalling -6,500 INR',
    basis: 'Field guide marketing_spend_inr; verified against the workbook.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'src.optout',
    scope: 'metrics',
    statement:
      'The source holds 229 opted_out interaction records, which resolve to 229 distinct people - checked ' +
      'with a distinct count rather than assumed from the row count. Opted-out people are excluded from ' +
      'every messaging segment.',
    value: '229 records / 229 distinct people',
    basis: 'Distinct count over Interest and Engagement where event_type = opted_out.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'src.unavailable_fields',
    scope: 'limitations',
    statement:
      'The source has NO college, age, gender, satisfaction, cause-of-no-show, queue-time, exit or ' +
      'occupancy fields. Questions needing them are answered "not available in this dataset" - never ' +
      'estimated.',
    basis: 'Field guide column inventory.',
    evidence_class: 'source_data',
    confidence: 'high',
  },

  // ------------------------------------------------------- derived from 2025
  {
    key: 'hist.show_up_all_registered',
    scope: '2025 derived',
    statement: 'All-registered show-up rate: 1925 verified attendees among 2800 registered external people.',
    value: '68.75',
    unit: '%',
    basis: 'Metrics engine over the baseline workspace; asserted in tests/fixtures.test.ts.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'hist.confirmed_show_up',
    scope: '2025 derived',
    statement: 'Confirmed show-up rate: 1925 of 2500 confirmed.',
    value: '77',
    unit: '%',
    basis: 'Metrics engine over the baseline workspace.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'hist.cost_per_visitor',
    scope: '2025 derived',
    statement:
      'Final cost per verified external visitor: 274,000 net posted spend / 2050 unique verified ' +
      'visitors. At event end (before the two post-event credits) it was 134.88.',
    value: '133.66',
    unit: 'INR',
    basis: 'Metrics engine over the baseline workspace.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },
  {
    key: 'hist.registered_no_show',
    scope: '2025 derived',
    statement:
      '875 registered external people never produced a verified admission; 575 of them were still in ' +
      'confirmed state at the end. This is the pool the Attendance Recovery Engine targets.',
    value: '875 (575 confirmed / 183 cancelled / 88 waitlisted / 29 interested)',
    basis: 'Latest eligible registration status per registration_id, excluding verified attendees.',
    evidence_class: 'derived_from_source',
    confidence: 'high',
  },

  // ------------------------------------------------------ 2027 assumptions
  {
    key: 'plan.target',
    scope: '2027 plan',
    statement:
      'Base target of 4000 unique verified external attendees: 4800 registrations x 80% show-up + 160 ' +
      'walk-ins. Stretch 6000 is conditional on validated leading indicators, capacity and reserve.',
    value: '4000 base / 6000 stretch',
    basis: 'Scenario model in src/lib/plan.ts. A forward target, not a measurement.',
    evidence_class: 'planning_assumption',
    confidence: 'medium',
  },
  {
    key: 'plan.registration_conversion',
    scope: '2027 plan',
    statement:
      'The base acquisition plan converts 4800 of 6550 deduplicated prospects = 73.28%. This is LOWER ' +
      'than the 2025 rate of 80% because the new mix includes colder field and creator cohorts.',
    value: '73.28',
    unit: '%',
    basis: 'Base acquisition plan arithmetic.',
    evidence_class: 'planning_assumption',
    confidence: 'medium',
  },
  {
    key: 'plan.show_up_uplift',
    scope: '2027 plan',
    statement:
      'An 11.25 pp improvement in all-registered show-up (68.75% -> 80%) is the single largest assumption ' +
      'in the plan. It is unproven and is the subject of the primary randomized pilot.',
    value: '+11.25',
    unit: 'pp',
    basis: 'Recovery bet design. Pre-event signals are not evidence of attendance uplift.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.organic_efficiency',
    scope: '2027 plan',
    statement:
      'The organic/community line assumes 550 registrations on INR 15,000. In 2025 the comparable lines ' +
      'delivered 450 registrations on INR 30,000, so this requires roughly 2.4x the efficiency. Flagged ' +
      'as a pilot assumption, not an established rate.',
    value: '550 regs / 15,000 INR',
    basis: 'Comparison of plan line P05 against 2025 Organic Search + Community Groups.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.squad_fanout',
    scope: '2027 plan',
    statement: '450 referrers x 4 deduplicated invitees = 1800 prospects. The fan-out of 4 is an assumption.',
    value: '4',
    unit: 'invitees per referrer',
    basis: 'Squad Unlock bet design.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.campus_network',
    scope: '2027 plan',
    statement:
      '20 partner campuses is an ACTIVATION GOAL from an initial network of 20 prospective institutions - ' +
      'not 20 confirmed partnerships. Outreach pipeline target is 30 institutions. No institution is named ' +
      'as committed.',
    value: '20 activated / 30 in pipeline / 40 ambassadors',
    basis: 'Campus Wars bet design.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.capacity',
    scope: '2027 plan',
    statement:
      'Illustrative maximum simultaneous TOTAL occupancy 2500 (including staff, artists, organizers) and ' +
      'daily admissions up to 4000 are planning assumptions. Capacity feasibility is UNKNOWN until an ' +
      'approved venue exists and cannot be inferred from check-ins.',
    value: '2500 concurrent / 4000 daily (illustrative)',
    basis: 'Operating guardrails. No venue is committed.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.trajectory',
    scope: '2027 plan',
    statement:
      'The registration pace curve (D-75 240, D-60 720, D-45 1680, D-30 2880, D-15 4080, event 4800) is ' +
      'an assumed trajectory used as a pace guardrail, not a forecast with a confidence interval.',
    basis: 'Stage plan in src/lib/plan.ts.',
    evidence_class: 'planning_assumption',
    confidence: 'low',
  },
  {
    key: 'plan.2027_data',
    scope: '2027 plan',
    statement:
      'All 2027 person, registration, check-in and daily-marketing rows are SYNTHETIC, generated by ' +
      'scripts/seed-2027.ts from a fixed seed so the run is reproducible. No 2027 outcome has been ' +
      'observed; the dashboard labels every 2027 reading as simulated or forecast.',
    value: 'seed 20270313',
    basis: 'scripts/seed-2027.ts.',
    evidence_class: 'planning_assumption',
    confidence: 'high',
  },

  // ------------------------------------------------------------- research
  {
    key: 'res.free_event_turnout',
    scope: 'research',
    statement:
      'Vendor guidance puts free-event turnout in the ballpark of 50% of registrations. Used only to ' +
      'sanity-check that the downside case is plausible - not as the basis of any target.',
    value: '~50',
    unit: '%',
    basis: 'Eventbrite guidance. Vendor blog, not Chennai-specific and not peer-reviewed.',
    evidence_class: 'vendor_guidance',
    confidence: 'low',
    source_url: 'https://www.eventbrite.com/blog/how-to-increase-event-attendance/',
  },
  {
    key: 'res.warwick_noshow',
    scope: 'research',
    statement:
      'A university event evaluation documents free-event no-shows and travel barriers as recurring ' +
      'causes. Different population and context; supports the mechanism, not the magnitude.',
    basis: 'University of Warwick event evaluation report.',
    evidence_class: 'institutional_report',
    confidence: 'low',
    source_url: 'https://warwick.ac.uk/wie/events/resonate_final_report.pdf',
  },
  {
    key: 'res.iitm_footfall',
    scope: 'research',
    statement:
      'IIT Madras publishes expected footfall for Saarang (~80k over 5 days) and Shaastra (>70k over 5 ' +
      'days). Footfall is NOT comparable to unique attendees and is not used in any target.',
    basis: 'IIT Madras press releases.',
    evidence_class: 'institutional_report',
    confidence: 'medium',
    source_url: 'https://www.iitm.ac.in/happenings/press-releases-and-coverages/saarang-returns-iit-madras-8-12-jan-2026-new-experiences',
  },
  {
    key: 'res.queue_anecdotes',
    scope: 'research',
    statement:
      'Public student discussion reports gate queues and navigation problems at large Chennai campus ' +
      'events. Self-reported, unrepresentative - treated as a qualitative research lead that motivates ' +
      'the Passport concept, never as measurement.',
    basis: 'Reddit r/iitmadras threads, Jan 2026.',
    evidence_class: 'community_anecdote',
    confidence: 'low',
    source_url: 'https://www.reddit.com/r/iitmadras/comments/1qc0e4w/saarang_shastra/',
  },
];

export const ASSUMPTION_COUNT = ASSUMPTIONS.length;
