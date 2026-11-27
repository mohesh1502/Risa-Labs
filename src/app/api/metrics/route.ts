import { json, fail, readScope } from '@/lib/api';
import {
  coreMetrics, funnel, campaignPerformance, dailySeries, checkinQuality, statusCounts,
} from '@/lib/metrics/engine';
import { getWorkspace } from '@/lib/workspaces';
import { all } from '@/db/client';
import { endOfDayExclusiveMs } from '@/lib/time';

export const dynamic = 'force-dynamic';

const RECOVERY_POOL_SQL = `
  WITH latest AS (
    SELECT registration_id, person_id, status FROM (
      SELECT registration_id, person_id, status,
             ROW_NUMBER() OVER (PARTITION BY registration_id ORDER BY effective_ms DESC, history_id DESC) rn
        FROM registration_history WHERE ws = ?1 AND effective_ms < ?2
    ) WHERE rn = 1)
  SELECT l.status AS status, count(DISTINCT l.person_id) AS people FROM latest l
    JOIN people p ON p.ws = ?1 AND p.person_id = l.person_id
   WHERE p.person_type = 'external' AND p.first_seen_ms < ?2
     AND NOT EXISTS (SELECT 1 FROM checkins c WHERE c.ws = ?1 AND c.person_id = l.person_id
                       AND c.occurred_ms < ?2 AND c.result = 'admitted' AND c.verification = 'verified')
   GROUP BY l.status ORDER BY people DESC
`;

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const scope = readScope(url);
    const parts = new Set(
      (url.searchParams.get('parts') ?? 'core,funnel,campaigns').split(',').map((s) => s.trim()),
    );
    const w = getWorkspace(scope.ws);
    const out: Record<string, unknown> = {
      scope,
      workspace: {
        ws: w.ws, label: w.label, kind: w.kind, dataClass: w.data_class, dataNote: w.data_note,
        historyStart: w.history_start, historyEnd: w.history_end, immutable: !!w.immutable,
        eventName: w.event_name, eventStartsAt: w.event_starts_at, eventEndsAt: w.event_ends_at,
        defaultAsOf: w.default_as_of,
      },
    };

    if (parts.has('core')) out.core = coreMetrics(scope);
    if (parts.has('funnel')) out.funnel = funnel(scope);
    if (parts.has('campaigns')) out.campaigns = campaignPerformance(scope);
    if (parts.has('series')) {
      const step = Number(url.searchParams.get('step') ?? '3');
      out.series = dailySeries(scope, Number.isFinite(step) && step >= 1 ? Math.round(step) : 3);
    }
    if (parts.has('segments')) {
      const cut = endOfDayExclusiveMs(scope.asOf);
      out.segments = {
        latestStatus: statusCounts(scope.ws, scope.asOf),
        recoveryPool: all(RECOVERY_POOL_SQL, [scope.ws, cut]),
        engagement: all(
          `SELECT event_type AS type, count(*) AS events, count(DISTINCT person_id) AS people
             FROM interactions WHERE ws = ? AND occurred_ms < ?
            GROUP BY event_type ORDER BY events DESC`,
          [scope.ws, cut],
        ),
      };
    }
    if (parts.has('quality')) out.quality = checkinQuality(scope);

    return json(out);
  } catch (err) {
    return fail(err);
  }
}
