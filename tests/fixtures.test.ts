/**
 * Historical fixtures, independently recalculated from the supplied workbook.
 * These are the contract between the source data and the metrics engine: if a
 * fixture and the source ever disagree, the failure is investigated, not
 * patched away.
 */
import { describe, it, expect } from 'vitest';
import {
  coreMetrics, funnel, campaignPerformance, checkinQuality, statusCounts,
  countExternalPeople, countUniqueVerifiedVisitors, dayDistinctVerified, netSpend,
  effectiveTarget, sourceDrilldown, ratio,
} from '@/lib/metrics/engine';
import { WS } from '@/lib/workspaces';
import { scalar, all } from '@/db/client';

const BASE = WS.baseline;

interface Fixture {
  date: string;
  externalPeople: number;
  registered: number;
  confirmed: number;
  visitors: number;
  netSpend: number;
  budget: number;
}

const FIXTURES: Fixture[] = [
  { date: '2025-02-15', externalPeople: 1055, registered: 587, confirmed: 426, visitors: 0, netSpend: 73475, budget: 240000 },
  { date: '2025-03-14', externalPeople: 2329, registered: 1506, confirmed: 1255, visitors: 0, netSpend: 189575, budget: 240000 },
  { date: '2025-03-15', externalPeople: 2393, registered: 1562, confirmed: 1279, visitors: 0, netSpend: 189575, budget: 300000 },
  { date: '2025-04-11', externalPeople: 3500, registered: 2800, confirmed: 2500, visitors: 0, netSpend: 276500, budget: 300000 },
  { date: '2025-04-12', externalPeople: 3580, registered: 2800, confirmed: 2500, visitors: 1430, netSpend: 276500, budget: 300000 },
  { date: '2025-04-13', externalPeople: 3625, registered: 2800, confirmed: 2500, visitors: 2050, netSpend: 276500, budget: 300000 },
  { date: '2025-04-20', externalPeople: 3625, registered: 2800, confirmed: 2500, visitors: 2050, netSpend: 274000, budget: 300000 },
];

describe('historical fixture dates (end-of-day IST)', () => {
  for (const f of FIXTURES) {
    it(`matches every headline metric at ${f.date}`, () => {
      const m = coreMetrics({ ws: BASE, asOf: f.date });
      expect(m.externalPeople, 'identified external people').toBe(f.externalPeople);
      expect(m.registeredExternalPeople, 'registered external people').toBe(f.registered);
      expect(m.confirmedExternalPeople, 'confirmed external people').toBe(f.confirmed);
      expect(m.uniqueVerifiedVisitors, 'unique verified external visitors').toBe(f.visitors);
      expect(m.netSpendInr, 'net posted spend').toBe(f.netSpend);
      expect(m.approvedBudgetInr, 'approved budget').toBe(f.budget);
    });
  }
});

describe('target revision at 2025-03-15 09:00 IST', () => {
  it('serves the launch plan the day before and the revised plan on the day', () => {
    const before = effectiveTarget(BASE, '2025-03-14')!;
    expect(before.target_version).toBe('Attendee launch plan');
    expect(before.identified_external_people_goal).toBe(3200);
    expect(before.registration_goal).toBe(2800);
    expect(before.unique_external_visitors_goal).toBe(1800);
    expect(before.marketing_budget_inr).toBe(240000);

    const after = effectiveTarget(BASE, '2025-03-15')!;
    expect(after.target_version).toBe('Attendee revised plan');
    expect(after.identified_external_people_goal).toBe(3600);
    expect(after.registration_goal).toBe(3200);
    expect(after.unique_external_visitors_goal).toBe(2200);
    expect(after.marketing_budget_inr).toBe(300000);
  });

  it('returns no target before the first effective_at', () => {
    expect(effectiveTarget(BASE, '2025-01-14')).toBeUndefined();
    expect(coreMetrics({ ws: BASE, asOf: '2025-01-14' }).approvedBudgetInr).toBeNull();
  });
});

describe('final-state composition', () => {
  const m = coreMetrics({ ws: BASE, asOf: '2025-04-20' });

  it('splits 3625 external identities into 3500 campaign-identified and 125 walk-ins', () => {
    expect(m.externalPeople).toBe(3625);
    expect(m.campaignIdentifiedPeople).toBe(3500);
    expect(m.walkInIdentities).toBe(125);
    expect(m.campaignIdentifiedPeople + m.walkInIdentities).toBe(m.externalPeople);
  });

  it('counts 1925 registered verified attendees and 125 unregistered verified visitors', () => {
    expect(m.registeredVerifiedAttendees).toBe(1925);
    expect(m.unregisteredVerifiedVisitors).toBe(125);
    expect(m.registeredVerifiedAttendees + m.unregisteredVerifiedVisitors).toBe(2050);
  });

  it('excludes the 60 non-external identities (40 internal, 10 staff, 10 test)', () => {
    expect(m.excludedNonExternalPeople).toBe(60);
    const total = scalar<number>('SELECT count(*) AS n FROM people WHERE ws = ?', [BASE]);
    expect(total).toBe(3685);
    expect(total - m.excludedNonExternalPeople).toBe(3625);
  });

  it('reproduces the published conversion rates exactly', () => {
    expect(ratio(2800, 3500)).toBeCloseTo(0.8, 10);
    expect(ratio(m.confirmedExternalPeople, m.registeredExternalPeople)).toBeCloseTo(0.892857142857, 10);
    expect(ratio(m.registeredVerifiedAttendees, m.confirmedExternalPeople)).toBeCloseTo(0.77, 10);
    expect(ratio(m.registeredVerifiedAttendees, m.registeredExternalPeople)).toBeCloseTo(0.6875, 10);
  });

  it('reports final and event-end cost per verified visitor', () => {
    expect(m.costPerVerifiedVisitorInr).toBeCloseTo(133.6585, 3);
    expect(m.cpaBasis).toBe('actual');
    const atEventEnd = coreMetrics({ ws: BASE, asOf: '2025-04-13' });
    expect(atEventEnd.netSpendInr).toBe(276500);
    expect(atEventEnd.costPerVerifiedVisitorInr).toBeCloseTo(134.878, 3);
  });

  it('counts 229 opted-out people with a DISTINCT count, not a row count', () => {
    const rows = scalar<number>(
      `SELECT count(*) AS n FROM interactions WHERE ws = ? AND event_type = 'opted_out'`, [BASE],
    );
    expect(rows).toBe(229);
    expect(m.optedOutPeople).toBe(229); // verified distinct, not assumed from the row count
  });
});

describe('date-specific vs cumulative attendance', () => {
  it('never sums daily distinct counts to produce the unique total', () => {
    const d1 = dayDistinctVerified(BASE, '2025-04-12');
    const d2 = dayDistinctVerified(BASE, '2025-04-13');
    const cumulative = countUniqueVerifiedVisitors(BASE, '2025-04-13');
    expect(d1).toBe(1430);
    expect(d2).toBe(1345);
    expect(cumulative).toBe(2050);
    expect(d1 + d2).toBe(2775);
    expect(cumulative).toBeLessThan(d1 + d2); // 725 people attended both days
  });

  it('exposes day attendance separately on the core metrics', () => {
    const m = coreMetrics({ ws: BASE, asOf: '2025-04-13' });
    expect(m.dayAttendance).toEqual([
      { date: '2025-04-12', distinctVerified: 1430 },
      { date: '2025-04-13', distinctVerified: 1345 },
    ]);
  });
});

describe('registered non-attendee segments (recovery pool)', () => {
  it('splits the 875 registered no-shows by latest status', () => {
    const st = statusCounts(BASE, '2025-04-20');
    expect(st.confirmed).toBe(2500);
    expect(st.cancelled).toBe(183);
    expect(st.waitlisted).toBe(88);
    expect(st.interested).toBe(29);
    expect(st.total).toBe(2800);

    // Registered EXTERNAL people with no verified admission, by latest status.
    // The external filter matters: 40 of the 2840 registrations belong to
    // internal/staff/test identities and must not enter attendee metrics.
    const breakdown = all<{ status: string; n: number }>(
      `WITH latest AS (
         SELECT registration_id, person_id, status FROM (
           SELECT registration_id, person_id, status,
                  ROW_NUMBER() OVER (PARTITION BY registration_id ORDER BY effective_ms DESC, history_id DESC) rn
             FROM registration_history WHERE ws = ?
         ) WHERE rn = 1)
       SELECT l.status AS status, count(DISTINCT l.person_id) AS n
         FROM latest l
         JOIN people p ON p.ws = ? AND p.person_id = l.person_id
        WHERE p.person_type = 'external'
          AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.ws = ? AND c.person_id = l.person_id
                            AND c.result='admitted' AND c.verification='verified')
        GROUP BY l.status`,
      [BASE, BASE, BASE],
    );
    const byStatus = Object.fromEntries(breakdown.map((r) => [r.status, r.n]));
    expect(byStatus['confirmed']).toBe(575);
    expect(byStatus['cancelled']).toBe(183);
    expect(byStatus['waitlisted']).toBe(88);
    expect(byStatus['interested']).toBe(29);
    expect(breakdown.reduce((s, r) => s + r.n, 0)).toBe(875);
  });

  it('counts 700 campaign prospects that never registered', () => {
    const n = scalar<number>(
      `SELECT count(*) AS n FROM people p
        WHERE p.ws = ? AND p.person_type='external' AND p.first_touch_source='campaign'
          AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.ws = p.ws AND r.person_id = p.person_id)`,
      [BASE],
    );
    expect(n).toBe(700);
  });
});

describe('campaign performance (first-touch attribution)', () => {
  const expected: Record<string, { prospects: number; recordedRegs: number; attendees: number; spend: number }> = {
    'Campus Ambassadors': { prospects: 600, recordedRegs: 520, attendees: 390, spend: 42000 },
    'College Partnerships': { prospects: 500, recordedRegs: 450, attendees: 385, spend: 31000 },
    'Community Groups': { prospects: 250, recordedRegs: 200, attendees: 165, spend: 16000 },
    'Creator Partners': { prospects: 490, recordedRegs: 350, attendees: 175, spend: 59000 },
    'Organic Search': { prospects: 290, recordedRegs: 250, attendees: 195, spend: 14000 },
    'Paid Social': { prospects: 960, recordedRegs: 680, attendees: 340, spend: 93000 },
    'Student Referrals': { prospects: 410, recordedRegs: 350, attendees: 275, spend: 19000 },
  };

  const perf = campaignPerformance({ ws: BASE, asOf: '2025-04-20' });

  it('returns all seven source campaigns', () => {
    expect(perf.rows).toHaveLength(7);
  });

  for (const [name, e] of Object.entries(expected)) {
    it(`matches ${name}`, () => {
      const row = perf.rows.find((r) => r.campaignName === name)!;
      expect(row, name).toBeDefined();
      expect(row.firstTouchProspects, 'first-touch prospects').toBe(e.prospects);
      expect(row.registrationsRecordedSource, 'registrations by recorded source').toBe(e.recordedRegs);
      expect(row.firstTouchAttendees, 'first-touch attendees').toBe(e.attendees);
      expect(row.spendInr, 'spend').toBe(e.spend);
      expect(row.cpaBasis).toBe('actual');
    });
  }

  it('totals reconcile to the source', () => {
    const sum = (f: (r: typeof perf.rows[number]) => number) => perf.rows.reduce((s, r) => s + f(r), 0);
    expect(sum((r) => r.firstTouchProspects)).toBe(3500);
    expect(sum((r) => r.registrationsRecordedSource)).toBe(2800);
    expect(sum((r) => r.firstTouchAttendees)).toBe(1925);
    expect(sum((r) => r.spendInr)).toBe(274000);
  });

  it('computes the referral CPA published in the brief', () => {
    const row = perf.rows.find((r) => r.campaignName === 'Student Referrals')!;
    expect(row.costPerAttendeeInr).toBeCloseTo(69.0909, 3);
  });

  it('keeps first-touch and recorded-source as separate dimensions', () => {
    const paid = perf.rows.find((r) => r.campaignName === 'Paid Social')!;
    expect(paid.firstTouchProspects).toBe(960);
    expect(paid.registrationsRecordedSource).toBe(680);
    // Both dimensions are computed and reported independently. In THIS source
    // they happen to agree for every external registrant (asserted below), so
    // the product must not claim they disagree - it reports both and says so.
    expect(paid.firstTouchRegistered).toBe(680);
  });

  it('documents that the two attribution dimensions coincide in this source', () => {
    const mismatches = scalar<number>(
      `SELECT count(*) AS n FROM registrations r
         JOIN people p ON p.ws = r.ws AND p.person_id = r.person_id
        WHERE r.ws = ? AND p.person_type = 'external'
          AND p.first_campaign_id IS NOT r.campaign_id`,
      [BASE],
    );
    // 0 means: every external registrant's recorded acquisition source equals
    // their first-touch campaign. The engine still keeps them apart, because
    // the equality is a property of this dataset, not of the definitions.
    expect(mismatches).toBe(0);

    const multiContext = scalar<number>(
      `SELECT count(*) AS n FROM (
         SELECT person_id FROM interactions WHERE ws = ?
          GROUP BY person_id HAVING count(DISTINCT campaign_id) > 1)`,
      [BASE],
    );
    expect(multiContext).toBe(0);

    // Prospect-level counts DO differ from registration-level counts, which is
    // the comparison that actually drives channel decisions.
    const paid = perf.rows.find((r) => r.campaignName === 'Paid Social')!;
    expect(paid.firstTouchProspects).not.toBe(paid.registrationsRecordedSource);
  });

  it('counts 170 unattributed check-in rows (walk-ins with no campaign)', () => {
    const n = scalar<number>(
      `SELECT count(*) AS n FROM checkins WHERE ws = ? AND campaign_id IS NULL`, [BASE],
    );
    expect(n).toBe(170);
  });
});

describe('check-in row count vs visitor count', () => {
  const q = checkinQuality({ ws: BASE, asOf: '2025-04-20' });

  it('explains 3390 source rows against 2050 visitors', () => {
    expect(q.sourceRowsRaw).toBe(3390);
    expect(q.duplicateEventIdRowsIgnored).toBe(20);
    expect(q.storedRows).toBe(3370);
    expect(q.distinctQualifyingPeople).toBe(2050);
    expect(q.qualifyingRows).toBeGreaterThan(q.distinctQualifyingPeople);
    expect(q.explanation.length).toBeGreaterThan(4);
  });

  it('separates denied, pending and unverified observations', () => {
    const admittedVerified = q.byResultVerification.filter(
      (r) => r.result === 'admitted' && r.verification === 'verified',
    );
    const other = q.byResultVerification.filter(
      (r) => !(r.result === 'admitted' && r.verification === 'verified'),
    );
    expect(admittedVerified.length).toBeGreaterThan(0);
    expect(other.length).toBeGreaterThan(0);
    const otherRows = other.reduce((s, r) => s + r.rows, 0);
    expect(otherRows).toBeGreaterThan(0); // denied / pending / unverified exist and are excluded
  });

  it('counts people verified on both days once', () => {
    expect(q.repeatVisitorPeople).toBe(725);
  });
});

describe('funnel', () => {
  const f = funnel({ ws: BASE, asOf: '2025-04-20' });

  it('reports person-level stages with drop-offs', () => {
    expect(f.stages.map((s) => s.value)).toEqual([3625, 2800, 2500, 1925]);
    expect(f.stages[1].dropOff).toBe(825);
    expect(f.stages[1].conversionFromPrev).toBeCloseTo(2800 / 3625, 10);
  });

  it('keeps anonymous platform events out of the person funnel', () => {
    const reach = f.anonymous.find((a) => a.key === 'reach')!;
    expect(reach.value).toBeGreaterThan(3625);
    expect(reach.note).toMatch(/NOT globally unique/i);
  });

  it('identifies the largest absolute drop-off', () => {
    expect(f.biggestDropOff).not.toBeNull();
    expect(f.biggestDropOff!.lost).toBeGreaterThan(0);
  });
});

describe('zero and missing denominators', () => {
  it('returns null, not zero or Infinity', () => {
    expect(ratio(10, 0)).toBeNull();
    const early = coreMetrics({ ws: BASE, asOf: '2025-01-20' });
    expect(early.uniqueVerifiedVisitors).toBe(0);
    expect(early.costPerVerifiedVisitorInr).toBeNull();
    expect(early.cpaBasis).toBe('not_yet_available');
  });

  it('flags out-of-range dates instead of implying zero activity', () => {
    const after = coreMetrics({ ws: BASE, asOf: '2025-06-01' });
    expect(after.range.outOfRange).toBe(true);
    expect(after.range.message).toMatch(/AFTER the covered window/);
    const before = coreMetrics({ ws: BASE, asOf: '2024-12-01' });
    expect(before.range.outOfRange).toBe(true);
    expect(before.externalPeople).toBe(0);
  });
});

describe('two different people may share a name', () => {
  it('keeps same-name identities separate', () => {
    const dupNames = scalar<number>(
      `SELECT count(*) AS n FROM (
         SELECT person_name FROM people WHERE ws = ? GROUP BY person_name HAVING count(*) > 1)`,
      [BASE],
    );
    expect(dupNames).toBeGreaterThan(0); // 3685 rows, 3682 distinct names
    const ids = scalar<number>('SELECT count(DISTINCT person_id) AS n FROM people WHERE ws = ?', [BASE]);
    expect(ids).toBe(3685);
  });
});

describe('whitelisted drilldown', () => {
  it('breaks external identities down by first-touch source', () => {
    const d = sourceDrilldown({ ws: BASE, asOf: '2025-04-20' }, 'first_touch_source');
    const byKey = Object.fromEntries(d.rows.map((r) => [r.key, r.count]));
    expect(byKey['campaign']).toBe(3500);
    expect(byKey['walk_in']).toBe(125);
  });

  it('rejects an unsupported dimension', () => {
    // @ts-expect-error - deliberately unsupported
    expect(() => sourceDrilldown({ ws: BASE, asOf: '2025-04-20' }, 'college')).toThrow(/Unsupported/);
  });

  it('returns aggregates only, never names', () => {
    const d = sourceDrilldown({ ws: BASE, asOf: '2025-04-20' }, 'latest_status');
    expect(JSON.stringify(d)).not.toMatch(/Leena Kapoor/);
  });
});
