/**
 * Builds the 2027 planning workspace.
 *
 *   npm run seed:2027
 *
 * EVERY ROW THIS SCRIPT WRITES IS SYNTHETIC. Nothing here has been observed.
 * The generator is seeded (SEED below) so two runs produce byte-identical data,
 * which is what makes the 2027 dashboard reproducible for an evaluator.
 *
 * The data is generated across the FULL 90-day window and both event days, and
 * the dashboard then filters it with the usual end-of-day as-of bound. That is
 * deliberate: at the default as-of date (D-30) no attendance exists yet, which
 * proves no future outcome leaks into an earlier snapshot.
 */
import {
  db, migrate, tx, closeDb, isInitialised,
} from '../src/db/client.js';
import { WS } from '../src/lib/workspaces.js';
import {
  EVENT_2027, BASE_ACQUISITION, RESERVE_LINES, BASE_PLAN_TOTALS, TRAJECTORY, BETS,
} from '../src/lib/plan.js';
import { istMs, istIso, addDays, dateRange, daysBetween, startOfDayMs } from '../src/lib/time.js';

const SEED = 20270313;
const PLAN = WS.plan;
const EVENT_DAY_1 = EVENT_2027.day1;
const EVENT_DAY_2 = EVENT_2027.day2;

/** mulberry32 - small, fast, fully deterministic. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const randInt = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];

const FIRST = ['Aarav', 'Aditi', 'Advait', 'Akash', 'Ananya', 'Anirudh', 'Arjun', 'Bhavya', 'Charu', 'Dev', 'Dhruv', 'Divya', 'Farhan', 'Gauri', 'Harsh', 'Ira', 'Ishaan', 'Ishita', 'Janani', 'Kavya', 'Kiran', 'Lakshmi', 'Leena', 'Mahir', 'Manav', 'Meera', 'Mihir', 'Naveen', 'Nikhil', 'Nisha', 'Pranav', 'Priya', 'Rahul', 'Rhea', 'Rohan', 'Saanvi', 'Sahana', 'Sanjay', 'Shreya', 'Siddharth', 'Tanvi', 'Uma', 'Varun', 'Vidya', 'Vikram', 'Yash', 'Zoya'];
const LAST = ['Agarwal', 'Balaji', 'Chandra', 'Das', 'Garg', 'Gupta', 'Iyer', 'Jain', 'Kapoor', 'Krishnan', 'Kumar', 'Malhotra', 'Mehta', 'Menon', 'Nair', 'Pillai', 'Raghavan', 'Rao', 'Reddy', 'Sharma', 'Shetty', 'Singh', 'Srinivasan', 'Subramanian', 'Varma', 'Venkatesh'];
const name = () => `${pick(FIRST)} ${pick(LAST)}`;

const OWNERS: [string, string, string][] = [
  ['T01', 'Priya Natarajan', 'growth lead'],
  ['T02', 'Rohit Shankar', 'analytics'],
  ['T03', 'Meera Iyer', 'campus programmes'],
  ['T04', 'Arjun Verma', 'performance and organic'],
  ['T05', 'Nisha Rao', 'creators and content'],
  ['T06', 'Dev Malhotra', 'lifecycle and referrals'],
];

/** Campaign activity windows, from the staged 90-day plan. */
const WINDOWS: Record<string, { start: string; end: string; spend: number; committed: number }> = {
  P01: { start: '2026-12-28', end: EVENT_DAY_2, spend: 78_500, committed: 0 },      // D-75 onward
  P02: { start: '2027-01-12', end: EVENT_DAY_2, spend: 57_000, committed: 0 },      // D-60 onward
  P03: { start: '2027-01-12', end: '2027-02-26', spend: 44_000, committed: 6_000 }, // pilots D-60, rest D-45..D-15
  P04: { start: '2027-01-27', end: '2027-03-06', spend: 24_000, committed: 3_000 }, // D-45 onward
  P05: { start: '2026-12-13', end: EVENT_DAY_2, spend: 14_200, committed: 0 },      // baseline from D-90
  P06: { start: '2026-12-28', end: EVENT_DAY_2, spend: 31_500, committed: 0 },      // from registrations open
  P07: { start: '2027-02-01', end: '2027-03-06', spend: 8_000, committed: 0 },      // reserve paid-social test
};

const PLATFORM: Record<string, string> = {
  P01: 'campaign link analytics',
  P02: 'campaign link analytics',
  P03: 'field capture app',
  P04: 'creator code analytics',
  P05: 'campaign link analytics',
  P06: 'lifecycle platform',
  P07: 'paid platform',
};

// ---------------------------------------------------------------- trajectory

/** Cumulative planned registrations for each day of the window. */
function registrationCurve(): Map<string, number> {
  const pts = [{ date: EVENT_2027.planStart, registrations: 0 }, ...TRAJECTORY.base];
  const out = new Map<string, number>();
  for (const date of dateRange(EVENT_2027.planStart, EVENT_DAY_2)) {
    let cum = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      if (date >= a.date && date <= b.date) {
        const span = daysBetween(a.date, b.date);
        const into = daysBetween(a.date, date);
        cum = a.registrations + ((b.registrations - a.registrations) * into) / span;
        break;
      }
      if (date > b.date) cum = b.registrations;
    }
    out.set(date, Math.round(cum));
  }
  return out;
}

interface Person {
  id: string;
  name: string;
  type: 'external' | 'internal' | 'staff' | 'test';
  firstSeenMs: number;
  firstTouch: 'campaign' | 'walk_in' | 'internal_registration' | 'event_access';
  campaignId: string | null;
  ownerId: string;
}

interface Registration {
  id: string;
  personId: string;
  campaignId: string;
  ownerId: string;
  ms: number;
}

type Status = 'interested' | 'confirmed' | 'cancelled' | 'waitlisted';

interface History { id: string; regId: string; personId: string; campaignId: string; ownerId: string; ms: number; status: Status }
interface Checkin {
  id: string; personId: string; regId: string | null; campaignId: string | null; ownerId: string;
  ms: number; result: 'admitted' | 'denied' | 'pending'; verification: 'verified' | 'unverified'; source: 'scanner' | 'manual';
}
interface Interaction { id: string; personId: string; campaignId: string; ownerId: string; ms: number; type: string; detail: string }

function timeOfDayMs(date: string, hour: number, minute = 0, second = 0): number {
  const [y, m, d] = date.split('-').map(Number);
  return istMs(y, m, d, hour, minute, second);
}

function main() {
  if (!isInitialised()) {
    console.error('[seed] database not initialised. Run: npm run db:reset && npm run import');
    process.exit(1);
  }
  migrate();
  const d = db();

  const curve = registrationCurve();
  const ownerFor: Record<string, string> = {};
  for (const l of BASE_ACQUISITION) ownerFor[l.campaignId] = l.ownerId;
  for (const l of RESERVE_LINES) ownerFor[l.campaignId] = l.ownerId;

  // --------------------------------------------------- registrations by day
  const days = dateRange(EVENT_2027.planStart, EVENT_DAY_2);
  const dailyRegs: Record<string, number> = {};
  let prev = 0;
  for (const day of days) {
    const cum = curve.get(day) ?? prev;
    dailyRegs[day] = Math.max(0, cum - prev);
    prev = cum;
  }
  // Reconcile rounding so the total is exactly the planned 4800.
  let totalRegs = Object.values(dailyRegs).reduce((s, n) => s + n, 0);
  const lastRegDay = EVENT_DAY_1;
  dailyRegs[lastRegDay] += BASE_PLAN_TOTALS.registrations - totalRegs;
  totalRegs = BASE_PLAN_TOTALS.registrations;

  // Per-campaign registration quotas, allocated day by day among the
  // campaigns that are live on that day (weighted by their remaining quota).
  const quota: Record<string, number> = {};
  for (const l of BASE_ACQUISITION) quota[l.campaignId] = l.registrations;

  const people: Person[] = [];
  const regs: Registration[] = [];
  const hist: History[] = [];
  const interactions: Interaction[] = [];

  let pSeq = 0;
  let rSeq = 0;
  let hSeq = 0;
  let iSeq = 0;
  const nextPersonId = () => `X${String(++pSeq).padStart(5, '0')}`;
  const nextRegId = () => `PR${String(++rSeq).padStart(5, '0')}`;
  const nextHistId = () => `PH${String(++hSeq).padStart(6, '0')}`;
  const nextIntId = () => `PI${String(++iSeq).padStart(6, '0')}`;

  const live = (cid: string, day: string) => day >= WINDOWS[cid].start && day <= WINDOWS[cid].end;

  for (const day of days) {
    let n = dailyRegs[day] ?? 0;
    if (n <= 0) continue;
    const eligible = BASE_ACQUISITION.filter((l) => live(l.campaignId, day) && quota[l.campaignId] > 0);
    if (eligible.length === 0) {
      // Before any acquisition line is live, organic absorbs the volume.
      eligible.push(BASE_ACQUISITION[BASE_ACQUISITION.length - 1]);
    }
    const weightTotal = eligible.reduce((s, l) => s + quota[l.campaignId], 0);
    for (const l of eligible) {
      const share = weightTotal > 0 ? quota[l.campaignId] / weightTotal : 1 / eligible.length;
      let take = Math.min(quota[l.campaignId], Math.round(n * share));
      if (l === eligible[eligible.length - 1]) {
        take = Math.min(quota[l.campaignId], n);
      }
      for (let i = 0; i < take; i += 1) {
        const cid = l.campaignId;
        const ownerId = ownerFor[cid];
        // first touch 0-21 days before registering, never before the line is live
        const lead = randInt(0, 21);
        let seenDay = addDays(day, -lead);
        if (seenDay < WINDOWS[cid].start) seenDay = WINDOWS[cid].start;
        const person: Person = {
          id: nextPersonId(),
          name: name(),
          type: 'external',
          firstSeenMs: timeOfDayMs(seenDay, randInt(8, 22), randInt(0, 59)),
          firstTouch: 'campaign',
          campaignId: cid,
          ownerId,
        };
        people.push(person);
        const regMs = timeOfDayMs(day, randInt(9, 23), randInt(0, 59));
        const reg: Registration = { id: nextRegId(), personId: person.id, campaignId: cid, ownerId, ms: regMs };
        regs.push(reg);
        quota[cid] -= 1;
      }
      n -= take;
      if (n <= 0) break;
    }
  }

  // Daily rounding loses a few registrations against each campaign quota.
  // Top up on the last registration day so the workspace totals match the
  // stated plan exactly (6550 prospects / 4800 registrations).
  for (const l of BASE_ACQUISITION) {
    const cid = l.campaignId;
    while (quota[cid] > 0) {
      const ownerId = ownerFor[cid];
      let seenDay = addDays(EVENT_DAY_1, -randInt(1, 14));
      if (seenDay < WINDOWS[cid].start) seenDay = WINDOWS[cid].start;
      const person: Person = {
        id: nextPersonId(),
        name: name(),
        type: 'external',
        firstSeenMs: timeOfDayMs(seenDay, randInt(8, 22), randInt(0, 59)),
        firstTouch: 'campaign',
        campaignId: cid,
        ownerId,
      };
      people.push(person);
      const regDay = addDays(EVENT_DAY_1, -randInt(0, 1));
      regs.push({
        id: nextRegId(), personId: person.id, campaignId: cid, ownerId,
        ms: timeOfDayMs(regDay, randInt(9, 23), randInt(0, 59)),
      });
      quota[cid] -= 1;
    }
  }

  // Unregistered prospects: the rest of the 6550 deduplicated prospect plan.
  for (const l of BASE_ACQUISITION) {
    const unreg = l.prospects - l.registrations;
    const w = WINDOWS[l.campaignId];
    const span = Math.max(1, daysBetween(w.start, w.end < EVENT_DAY_1 ? w.end : EVENT_DAY_1));
    for (let i = 0; i < unreg; i += 1) {
      const day = addDays(w.start, randInt(0, span));
      people.push({
        id: nextPersonId(),
        name: name(),
        type: 'external',
        firstSeenMs: timeOfDayMs(day, randInt(8, 22), randInt(0, 59)),
        firstTouch: 'campaign',
        campaignId: l.campaignId,
        ownerId: ownerFor[l.campaignId],
      });
    }
  }

  // Walk-ins: appear for the first time at the gate on an event day.
  const walkIns: Person[] = [];
  for (let i = 0; i < 160; i += 1) {
    const day = rand() < 0.55 ? EVENT_DAY_1 : EVENT_DAY_2;
    const p: Person = {
      id: nextPersonId(),
      name: name(),
      type: 'external',
      firstSeenMs: timeOfDayMs(day, randInt(10, 19), randInt(0, 59)),
      firstTouch: 'walk_in',
      campaignId: null,
      ownerId: 'T01',
    };
    people.push(p);
    walkIns.push(p);
  }

  // Non-external identities, so the exclusion rule has something to exclude.
  for (const [type, count, touch] of [
    ['internal', 15, 'internal_registration'],
    ['staff', 8, 'event_access'],
    ['test', 5, 'internal_registration'],
  ] as const) {
    for (let i = 0; i < count; i += 1) {
      people.push({
        id: nextPersonId(),
        name: name(),
        type,
        firstSeenMs: timeOfDayMs(addDays(EVENT_2027.planStart, randInt(0, 60)), randInt(9, 18)),
        firstTouch: touch,
        campaignId: null,
        ownerId: pick(OWNERS)[0],
      });
    }
  }

  // ------------------------------------------------------ status histories
  // Plan path to 80% all-registered show-up: ~92% of registrations confirmed,
  // ~87% of those confirmed actually attend.
  const CONFIRM_RATE = 0.92;
  const finalStatus = new Map<string, Status>();
  for (const r of regs) {
    hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms: r.ms, status: 'interested' });
    const roll = rand();
    if (roll < CONFIRM_RATE) {
      const confirmMs = r.ms + randInt(4, 96) * 3_600_000;
      const capped = Math.min(confirmMs, timeOfDayMs(EVENT_DAY_1, 9));
      hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms: capped, status: 'confirmed' });
      finalStatus.set(r.id, 'confirmed');
      // A slice cancel and then reconfirm - the same registration, same person.
      if (rand() < 0.06) {
        const cancelMs = Math.min(capped + randInt(24, 240) * 3_600_000, timeOfDayMs(EVENT_DAY_1, 6));
        hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms: cancelMs, status: 'cancelled' });
        if (rand() < 0.65) {
          const reMs = Math.min(cancelMs + randInt(12, 168) * 3_600_000, timeOfDayMs(EVENT_DAY_1, 8));
          hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms: reMs, status: 'confirmed' });
          finalStatus.set(r.id, 'confirmed');
        } else {
          finalStatus.set(r.id, 'cancelled');
        }
      }
    } else if (roll < CONFIRM_RATE + 0.05) {
      const ms = Math.min(r.ms + randInt(6, 120) * 3_600_000, timeOfDayMs(EVENT_DAY_1, 9));
      hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms, status: 'cancelled' });
      finalStatus.set(r.id, 'cancelled');
    } else if (roll < CONFIRM_RATE + 0.07) {
      const ms = Math.min(r.ms + randInt(6, 120) * 3_600_000, timeOfDayMs(EVENT_DAY_1, 9));
      hist.push({ id: nextHistId(), regId: r.id, personId: r.personId, campaignId: r.campaignId, ownerId: r.ownerId, ms, status: 'waitlisted' });
      finalStatus.set(r.id, 'waitlisted');
    } else {
      finalStatus.set(r.id, 'interested');
    }
  }

  // ------------------------------------------------------------- check-ins
  // Target: 3840 registered attendees + 160 walk-ins = 4000 unique verified.
  const confirmedRegs = regs.filter((r) => finalStatus.get(r.id) === 'confirmed');
  const otherRegs = regs.filter((r) => finalStatus.get(r.id) !== 'confirmed');
  const TARGET_REGISTERED_ATTENDEES = 3840;
  const fromOther = 40; // a few waitlist releases and late reconfirmations
  const fromConfirmed = TARGET_REGISTERED_ATTENDEES - fromOther;

  const shuffle = <T>(arr: T[]) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const attendingRegs = [
    ...shuffle(confirmedRegs).slice(0, fromConfirmed),
    ...shuffle(otherRegs).slice(0, fromOther),
  ];

  const checkins: Checkin[] = [];
  let cSeq = 0;
  const nextCheckinId = () => `PC${String(++cSeq).padStart(6, '0')}`;
  const admit = (personId: string, regId: string | null, campaignId: string | null, ownerId: string, day: string) => {
    checkins.push({
      id: nextCheckinId(), personId, regId, campaignId, ownerId,
      ms: timeOfDayMs(day, randInt(10, 19), randInt(0, 59), randInt(0, 59)),
      result: 'admitted', verification: 'verified', source: rand() < 0.78 ? 'scanner' : 'manual',
    });
  };

  // Day mix: ~2600 unique on day 1, ~2400 on day 2, ~1000 on both -> 4000 unique.
  for (const r of attendingRegs) {
    const roll = rand();
    const both = roll < 0.26;
    const day1Only = roll < 0.26 + 0.39;
    if (both) {
      admit(r.personId, r.id, r.campaignId, r.ownerId, EVENT_DAY_1);
      admit(r.personId, r.id, r.campaignId, r.ownerId, EVENT_DAY_2);
    } else if (day1Only) {
      admit(r.personId, r.id, r.campaignId, r.ownerId, EVENT_DAY_1);
    } else {
      admit(r.personId, r.id, r.campaignId, r.ownerId, EVENT_DAY_2);
    }
  }
  for (const p of walkIns) {
    const day = p.firstSeenMs < startOfDayMs(EVENT_DAY_2) ? EVENT_DAY_1 : EVENT_DAY_2;
    admit(p.id, null, null, 'T01', day);
    if (rand() < 0.15 && day === EVENT_DAY_1) admit(p.id, null, null, 'T01', EVENT_DAY_2);
  }

  // Non-qualifying observations: denied, pending and unverified. Some belong to
  // people who never get a verified row, so they must not inflate attendance.
  const nonAttending = shuffle(regs.filter((r) => !attendingRegs.includes(r)));
  for (let i = 0; i < 70; i += 1) {
    const r = nonAttending[i % nonAttending.length];
    checkins.push({
      id: nextCheckinId(), personId: r.personId, regId: r.id, campaignId: r.campaignId, ownerId: r.ownerId,
      ms: timeOfDayMs(rand() < 0.5 ? EVENT_DAY_1 : EVENT_DAY_2, randInt(10, 19), randInt(0, 59)),
      result: 'denied', verification: 'unverified', source: 'scanner',
    });
  }
  for (let i = 70; i < 115; i += 1) {
    const r = nonAttending[i % nonAttending.length];
    checkins.push({
      id: nextCheckinId(), personId: r.personId, regId: r.id, campaignId: r.campaignId, ownerId: r.ownerId,
      ms: timeOfDayMs(rand() < 0.5 ? EVENT_DAY_1 : EVENT_DAY_2, randInt(10, 19), randInt(0, 59)),
      result: 'pending', verification: 'unverified', source: 'manual',
    });
  }
  for (let i = 115; i < 185; i += 1) {
    const r = nonAttending[i % nonAttending.length];
    checkins.push({
      id: nextCheckinId(), personId: r.personId, regId: r.id, campaignId: r.campaignId, ownerId: r.ownerId,
      ms: timeOfDayMs(rand() < 0.5 ? EVENT_DAY_1 : EVENT_DAY_2, randInt(10, 19), randInt(0, 59)),
      result: 'admitted', verification: 'unverified', source: 'manual',
    });
  }
  // Staff scans, excluded by person type.
  for (const p of people.filter((x) => x.type === 'staff')) {
    admit(p.id, null, null, p.ownerId, EVENT_DAY_1);
  }

  // ----------------------------------------------------------- interactions
  const INT_TYPES: [string, string, number][] = [
    ['page_visit', 'Viewed the festival information page after identifying themselves.', 1.0],
    ['brochure_download', 'Downloaded the programme brochure.', 0.22],
    ['registration_start', 'Started the registration form.', 0.55],
    ['event_question_submitted', 'Asked a question about the programme or venue.', 0.12],
    ['nurture_email_sent', 'Lifecycle reminder sent.', 0.9],
    ['nurture_email_opened', 'Opened a lifecycle reminder.', 0.52],
    ['nurture_email_clicked', 'Clicked through from a lifecycle reminder.', 0.21],
  ];
  const externalCampaignPeople = people.filter((p) => p.type === 'external' && p.firstTouch === 'campaign');
  for (const p of externalCampaignPeople) {
    const base = p.firstSeenMs;
    for (const [type, detail, prob] of INT_TYPES) {
      if (rand() > prob) continue;
      const ms = Math.min(base + randInt(0, 72) * 3_600_000, timeOfDayMs(EVENT_DAY_2, 20));
      interactions.push({ id: nextIntId(), personId: p.id, campaignId: p.campaignId!, ownerId: p.ownerId, ms, type, detail });
    }
    // Consent withdrawal, roughly 4% of identified prospects.
    if (rand() < 0.04) {
      const ms = Math.min(base + randInt(24, 600) * 3_600_000, timeOfDayMs(EVENT_DAY_2, 20));
      interactions.push({
        id: nextIntId(), personId: p.id, campaignId: p.campaignId!, ownerId: p.ownerId, ms,
        type: 'opted_out', detail: 'Asked not to be contacted again. Excluded from every later messaging segment.',
      });
    }
  }

  // --------------------------------------------------------- daily marketing
  interface Daily {
    id: string; campaignId: string; ownerId: string; date: string;
    impressions: number; clicks: number; reach: number; sessions: number; starts: number; spend: number; platform: string;
  }
  const daily: Daily[] = [];
  for (const cid of Object.keys(WINDOWS)) {
    const w = WINDOWS[cid];
    const window = dateRange(w.start, w.end);
    // Spend ramps toward the event; weight each day and normalise to the total.
    const weights = window.map((day) => {
      const toEvent = Math.max(0, daysBetween(day, EVENT_DAY_1));
      return 1 + Math.max(0, (90 - toEvent) / 90) * 2.2;
    });
    const wSum = weights.reduce((s, n) => s + n, 0);
    let spent = 0;
    window.forEach((day, i) => {
      const isLast = i === window.length - 1;
      let amount = isLast ? w.spend - spent : Math.round((w.spend * weights[i]) / wSum);
      if (amount < 0) amount = 0;
      spent += amount;
      const intensity = weights[i] / Math.max(...weights);
      const impressions = cid === 'P07' || cid === 'P04'
        ? Math.round(amount * randInt(18, 34))
        : Math.round(600 + intensity * randInt(700, 2400));
      const clicks = Math.round(impressions * (0.018 + rand() * 0.04));
      daily.push({
        id: `PD-${cid}-${day.replace(/-/g, '')}`,
        campaignId: cid,
        ownerId: ownerFor[cid],
        date: day,
        impressions,
        clicks,
        reach: Math.round(impressions * (0.45 + rand() * 0.25)),
        sessions: Math.round(clicks * (0.6 + rand() * 0.35)),
        starts: Math.round(clicks * (0.2 + rand() * 0.25)),
        spend: amount,
        platform: PLATFORM[cid],
      });
    });
  }
  // Two vendor credits posted after the event: negative net spend on their date.
  daily.push({
    id: 'PD-P03-CREDIT', campaignId: 'P03', ownerId: ownerFor['P03'], date: '2027-03-18',
    impressions: 0, clicks: 0, reach: 0, sessions: 0, starts: 0, spend: -2_500, platform: 'marketing ledger adjustment',
  });
  daily.push({
    id: 'PD-P07-CREDIT', campaignId: 'P07', ownerId: ownerFor['P07'], date: '2027-03-20',
    impressions: 0, clicks: 0, reach: 0, sessions: 0, starts: 0, spend: -1_200, platform: 'marketing ledger adjustment',
  });

  // ------------------------------------------------------------------ write
  tx(() => {
    for (const t of ['targets', 'campaigns', 'campaign_daily', 'people', 'interactions',
      'registrations', 'registration_history', 'checkins', 'owners', 'experiments', 'tasks',
      'budget_transfers', 'audit_log', 'approvals', 'data_quality']) {
      d.prepare(`DELETE FROM ${t} WHERE ws = ?`).run(PLAN);
    }
    d.prepare('DELETE FROM experiment_arms WHERE experiment_id NOT IN (SELECT id FROM experiments)').run();

    const insO = d.prepare('INSERT OR REPLACE INTO owners (ws,owner_id,owner_name,role) VALUES (?,?,?,?)');
    for (const [id, nm, role] of OWNERS) insO.run(PLAN, id, nm, role);

    const tMs = istMs(2026, 12, 13, 9);
    d.prepare(`INSERT INTO targets (ws,effective_at,effective_ms,identified_external_people_goal,
      registration_goal,unique_external_visitors_goal,marketing_budget_inr,target_version)
      VALUES (?,?,?,?,?,?,?,?)`).run(
      PLAN, istIso(tMs), tMs, BASE_PLAN_TOTALS.prospects, BASE_PLAN_TOTALS.registrations,
      4000, EVENT_2027.budgetCeilingInr, 'CampusFest 2027 base plan',
    );

    const insC = d.prepare(`INSERT INTO campaigns (ws,campaign_id,campaign_name,channel,target_audience,
      objective,owner_id,owner_name,status,created_at,created_ms,planned_start_at,planned_start_ms,
      planned_end_at,planned_end_ms,allocated_inr,committed_inr,goal_prospects,goal_registrations,
      goal_attendees,bet_key,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const createdMs = istMs(2026, 12, 13, 9);
    const ownerName = new Map(OWNERS.map(([id, nm]) => [id, nm]));
    for (const l of BASE_ACQUISITION) {
      const w = WINDOWS[l.campaignId];
      const bet = BETS.find((b) => b.key === l.betKey);
      insC.run(PLAN, l.campaignId, l.name, l.channel,
        bet?.concept.slice(0, 300) ?? 'Acquisition line in the 2027 base plan.',
        `Deliver ${l.registrations} registrations from ${l.prospects} deduplicated prospects.`,
        l.ownerId, ownerName.get(l.ownerId) ?? l.owner, 'active',
        istIso(createdMs), createdMs,
        istIso(timeOfDayMs(w.start, 9)), timeOfDayMs(w.start, 9),
        istIso(timeOfDayMs(w.end, 20)), timeOfDayMs(w.end, 20),
        l.budgetInr, w.committed, l.prospects, l.registrations, l.expectedAttendees, l.betKey,
        'Plan allocation. Expected attendees assume the 80% base show-up rate, which is itself the subject of a pilot.');
    }
    for (const l of RESERVE_LINES) {
      const w = WINDOWS[l.campaignId];
      insC.run(PLAN, l.campaignId, l.name, l.channel, 'Registered people (recovery) / held reserve',
        l.purpose, l.ownerId, ownerName.get(l.ownerId) ?? '', 'active',
        istIso(createdMs), createdMs,
        istIso(timeOfDayMs(w.start, 9)), timeOfDayMs(w.start, 9),
        istIso(timeOfDayMs(w.end, 20)), timeOfDayMs(w.end, 20),
        l.budgetInr, w.committed, null, null, null, l.betKey,
        l.betKey === 'recovery'
          ? 'No prospect acquisition is credited to this line. Its contribution is the cross-channel show-up rate.'
          : 'Reserve. Reallocation decisions use marginal, not historical average, cost.');
    }

    const insD = d.prepare(`INSERT INTO campaign_daily (ws,activity_id,campaign_id,owner_id,activity_date,
      activity_ms,impressions,clicks,reported_reach,landing_page_sessions,registration_starts,
      marketing_spend_inr,platform) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of daily) {
      insD.run(PLAN, r.id, r.campaignId, r.ownerId, r.date, startOfDayMs(r.date), r.impressions,
        r.clicks, r.reach, r.sessions, r.starts, r.spend, r.platform);
    }

    const insP = d.prepare(`INSERT INTO people (ws,person_id,person_name,person_type,first_seen_at,
      first_seen_ms,first_touch_source,first_campaign_id,owner_id) VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const p of people) {
      insP.run(PLAN, p.id, p.name, p.type, istIso(p.firstSeenMs), p.firstSeenMs, p.firstTouch, p.campaignId, p.ownerId);
    }

    const insR = d.prepare(`INSERT INTO registrations (ws,registration_id,person_id,campaign_id,owner_id,
      registered_at,registered_ms) VALUES (?,?,?,?,?,?,?)`);
    for (const r of regs) insR.run(PLAN, r.id, r.personId, r.campaignId, r.ownerId, istIso(r.ms), r.ms);

    const insH = d.prepare(`INSERT INTO registration_history (ws,history_id,registration_id,person_id,
      campaign_id,owner_id,effective_at,effective_ms,status) VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const h of hist) insH.run(PLAN, h.id, h.regId, h.personId, h.campaignId, h.ownerId, istIso(h.ms), h.ms, h.status);

    const insK = d.prepare(`INSERT INTO checkins (ws,event_id,person_id,registration_id,campaign_id,
      owner_id,occurred_at,occurred_ms,result,verification,source) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const c of checkins) {
      insK.run(PLAN, c.id, c.personId, c.regId, c.campaignId, c.ownerId, istIso(c.ms), c.ms, c.result, c.verification, c.source);
    }

    const insI = d.prepare(`INSERT INTO interactions (ws,interaction_id,person_id,campaign_id,owner_id,
      occurred_at,occurred_ms,event_type,detail) VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const x of interactions) {
      insI.run(PLAN, x.id, x.personId, x.campaignId, x.ownerId, istIso(x.ms), x.ms, x.type, x.detail);
    }

    // --------------------------------------------------------- experiments
    const now = Date.now();
    const insE = d.prepare(`INSERT INTO experiments (id,ws,bet_key,name,hypothesis,design,
      unit_of_randomization,primary_metric,secondary_metrics,guardrails,min_sample_per_arm,planned_days,
      metric_kind,scale_threshold,modify_threshold,status,decision,decision_rationale,start_date,end_date,
      limitations,created_ms,updated_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insArm = d.prepare(`INSERT INTO experiment_arms (experiment_id,arm_name,is_control,assigned_n,
      outcome_n,spend_inr,note) VALUES (?,?,?,?,?,?,?)`);

    for (const b of BETS) {
      const started = b.key === 'recovery' ? '2026-12-28'
        : b.key === 'campus_wars' ? '2026-12-28'
        : b.key === 'squad_unlock' ? '2027-01-12'
        : b.key === 'on_wheels' ? '2027-01-12'
        : '2027-01-27';
      insE.run(
        `EXP-${b.key}`, PLAN, b.key, `${b.name} pilot`,
        b.expectedContribution, b.test, b.unitOfRandomization, b.primaryMetric,
        JSON.stringify(b.leadingIndicators), JSON.stringify(b.guardrails),
        b.metricKind === 'rate_pp' ? 236 : 100, 14, b.metricKind,
        b.scaleThreshold, b.modifyThreshold,
        'running', 'pending', null, started, null,
        JSON.stringify(b.risks), now, now,
      );
    }

    // Simulated pilot reads available at the default as-of date (D-30).
    // These are PILOT-LEVEL subsets, not whole-campaign totals.
    insArm.run('EXP-recovery', 'Standard comms (control)', 1, 1200, 1020, 0,
      'Leading indicator ONLY: confirmation rate 85.0%. The primary outcome is verified attendance and cannot be read before the event.');
    insArm.run('EXP-recovery', 'Recovery engine', 0, 1200, 1116, 9800,
      'Leading indicator ONLY: confirmation rate 93.0%, +8.0 pp. This is NOT evidence of attendance uplift.');

    insArm.run('EXP-campus_wars', 'Matched comparison campuses (standard outreach)', 1, 8, 520, 6000,
      '8 matched campuses, 520 registered prospects.');
    insArm.run('EXP-campus_wars', 'Campus Wars campuses', 0, 8, 1240, 31000,
      '8 treated campuses, 1240 registered prospects. Incremental 720 registrations; projected CPA on incremental registrations at 80% show-up = 31000/(720x0.8) = INR 53.82.');

    insArm.run('EXP-squad_unlock', 'Individual flow (control)', 1, 420, 196, 0, 'Standard registration flow.');
    insArm.run('EXP-squad_unlock', 'Squad flow', 0, 430, 288, 21000,
      'Invited prospects registering. Projected CPA = 21000/(288x0.8) = INR 91.15 - inside the modify band, not the scale band.');

    insArm.run('EXP-on_wheels', 'Unexposed matched campuses', 1, 2, 24, 0, 'No roadshow exposure.');
    insArm.run('EXP-on_wheels', 'Two pilot activations', 0, 2, 118, 11000,
      '180 qualified leads, 118 new deduplicated registrations. Projected CPA = 11000/(118x0.8) = INR 116.53 - in the modify band (>115 to <=150).');

    insArm.run('EXP-creators', 'Alternative use of the same rupees (reserve benchmark)', 1, 0, 0, 0,
      'Comparison is the cost per registration achievable elsewhere with the same budget.');
    insArm.run('EXP-creators', '5 micro-creators on unique codes', 0, 5, 95, 14000,
      '95 registrations from 5 codes. Projected CPA = 14000/(95x0.8) = INR 184.21 - above the INR 175 pause threshold.');

    insE.run('EXP-paid_social_reserve', PLAN, 'reserve', 'Reserve paid-social marginal test',
      'Paid social can deliver registrations at a marginal cost competitive with the campus programme.',
      'Small controlled buy funded from the experiment reserve, compared against the marginal cost of the next rupee in Campus Wars.',
      'audience segment', 'cost per incremental registration, then verified attendance',
      JSON.stringify(['cost per registration', 'student share of responders']),
      JSON.stringify(['hard spend cap of INR 8,000', 'no scaling without a verified-attendance read']),
      100, 14, 'cpa', 90, 130, 'reading', 'pending', null, '2027-02-01', null,
      JSON.stringify(['2025 paid social converted registrations at only 35% show-up', 'platform-reported conversions are not verified people']),
      now, now);
    insArm.run('EXP-paid_social_reserve', 'Campus Wars marginal benchmark', 1, 0, 0, 0,
      'Marginal cost of the next rupee in the campus programme.');
    insArm.run('EXP-paid_social_reserve', 'Paid social test buy', 0, 1, 60, 8000,
      '60 registrations for INR 8,000. Projected CPA = 8000/(60x0.8) = INR 166.67 - worse than every acquisition alternative in the plan.');
  });

  db().exec('ANALYZE');

  const count = (t: string) =>
    (d.prepare(`SELECT count(*) AS n FROM ${t} WHERE ws = ?`).get(PLAN) as { n: number }).n;
  console.log(`[seed] workspace       : ${PLAN} (SYNTHETIC, seed ${SEED})`);
  console.log(`[seed] event           : ${EVENT_2027.name}, ${EVENT_DAY_1} to ${EVENT_DAY_2}`);
  console.log(`[seed] window          : ${EVENT_2027.planStart} to ${EVENT_2027.planEnd}`);
  console.log(`[seed] campaigns       : ${count('campaigns')}`);
  console.log(`[seed] campaign_daily  : ${count('campaign_daily')}`);
  console.log(`[seed] people          : ${count('people')}`);
  console.log(`[seed] registrations   : ${count('registrations')}`);
  console.log(`[seed] reg. history    : ${count('registration_history')}`);
  console.log(`[seed] check-ins       : ${count('checkins')}`);
  console.log(`[seed] interactions    : ${count('interactions')}`);
  console.log(`[seed] experiments     : ${count('experiments')}`);
  console.log('[seed] done. Start the app with: npm run dev');
  closeDb();
}

main();
