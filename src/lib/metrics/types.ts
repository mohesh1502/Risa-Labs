export type DataClass = 'actual' | 'simulated' | 'forecast';

export interface Scope {
  ws: string;
  /** End-of-day IST selected date, 'YYYY-MM-DD'. */
  asOf: string;
  /** Optional campaign filter (stable campaign IDs). */
  campaignIds?: string[];
}

/** Provenance card shown next to every number in the UI and returned to the copilot. */
export interface Evidence {
  metric: string;
  tables: string[];
  filters: string[];
  formula: string;
  notes?: string[];
}

export interface RangeNote {
  /** True when the selected date sits outside the workspace coverage window. */
  outOfRange: boolean;
  coverage: string;
  message?: string;
}

export interface CoreMetrics {
  ws: string;
  workspaceLabel: string;
  asOf: string;
  dataClass: DataClass;
  dataNote: string;
  range: RangeNote;
  eventStatus: 'before' | 'during' | 'after';

  /** Distinct external identities seen by the selected date. */
  externalPeople: number;
  campaignIdentifiedPeople: number;
  walkInIdentities: number;
  /** Distinct external people holding at least one registration, any latest status. */
  registeredExternalPeople: number;
  /** Distinct external people whose latest eligible registration state is confirmed. */
  confirmedExternalPeople: number;
  cancelledExternalPeople: number;
  waitlistedExternalPeople: number;
  interestedExternalPeople: number;
  /** Cumulative distinct external people with an admitted+verified check-in. */
  uniqueVerifiedVisitors: number;
  registeredVerifiedAttendees: number;
  unregisteredVerifiedVisitors: number;
  /** Per-day distinct verified visitors (never summed to get the unique total). */
  dayAttendance: { date: string; distinctVerified: number }[];

  netSpendInr: number;
  approvedBudgetInr: number | null;
  targetVersion: string | null;
  targetEffectiveAt: string | null;
  targetExternalPeople: number | null;
  targetRegistrations: number | null;
  targetUniqueVisitors: number | null;

  /** Realized cost per verified external visitor; null until a verified visitor exists. */
  costPerVerifiedVisitorInr: number | null;
  costPerRegisteredPersonInr: number | null;
  cpaBasis: 'actual' | 'not_yet_available';

  /** Anonymous platform event counts - events, never unique people. */
  impressions: number;
  clicks: number;
  reportedReachSum: number;
  landingSessions: number;
  registrationStarts: number;
  ctr: number | null;

  excludedNonExternalPeople: number;
  optedOutPeople: number;

  evidence: Record<string, Evidence>;
}

export interface FunnelStage {
  key: string;
  label: string;
  value: number;
  /** Conversion from the previous person-level stage. */
  conversionFromPrev: number | null;
  dropOff: number | null;
  basis: string;
}

export interface FunnelResult {
  asOf: string;
  ws: string;
  dataClass: DataClass;
  anonymous: { key: string; label: string; value: number; note: string }[];
  stages: FunnelStage[];
  biggestDropOff: { from: string; to: string; lost: number; rate: number } | null;
  evidence: Evidence;
}

export interface CampaignRow {
  campaignId: string;
  campaignName: string;
  channel: string;
  ownerId: string | null;
  ownerName: string | null;
  status: string;
  betKey: string | null;
  allocatedInr: number;
  committedInr: number;
  spendInr: number;
  /** First-touch: People.first_campaign_id. */
  firstTouchProspects: number;
  /** Registrations whose recorded acquisition source is this campaign. */
  registrationsRecordedSource: number;
  /** First-touch prospects of this campaign who hold a registration. */
  firstTouchRegistered: number;
  /** Verified attendees whose FIRST TOUCH was this campaign. */
  firstTouchAttendees: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  landingSessions: number;
  registrationStarts: number;
  reportedReachSum: number;
  costPerFirstTouchProspectInr: number | null;
  costPerRegistrationInr: number | null;
  /** Realized cost per first-touch verified attendee, once attendance exists. */
  costPerAttendeeInr: number | null;
  /** Spend / (registrations x assumed show-up) before the event. Clearly projected. */
  projectedCostPerAttendeeInr: number | null;
  cpaBasis: 'actual' | 'projected' | 'not_available';
  registrationConversion: number | null;
  showUpRate: number | null;
}

export interface CampaignPerformance {
  asOf: string;
  ws: string;
  dataClass: DataClass;
  rows: CampaignRow[];
  assumedShowUpRate: number;
  evidence: Evidence;
}

export interface SeriesPoint {
  date: string;
  externalPeople: number;
  registeredPeople: number;
  confirmedPeople: number;
  uniqueVerifiedVisitors: number;
  netSpendInr: number;
  dailySpendInr: number;
  dailyRegistrations: number;
}
