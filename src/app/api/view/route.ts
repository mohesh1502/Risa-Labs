/** Consolidated read endpoint: ?parts=forecast,budget,experiments,provenance,tasks,audit,plan,drilldown,source */
import { json, fail, readScope } from '@/lib/api';
import { forecast, scenarioComparison, showUpSensitivity } from '@/lib/metrics/forecast';
import { budgetLedger, illustrativeTransferExample } from '@/lib/metrics/budget';
import { sourceDrilldown, DRILLDOWN_DIMENSIONS, type DrilldownDimension } from '@/lib/metrics/engine';
import { listTasks, listAudit, listTransfers } from '@/lib/actions';
import { all, get } from '@/db/client';
import { getWorkspace, listWorkspaces } from '@/lib/workspaces';
import { ASSUMPTIONS } from '@/lib/assumptions';
import {
  BETS, REJECTED_BETS, SCENARIOS, BASE_ACQUISITION, RESERVE_LINES, BASE_PLAN_TOTALS,
  INCREMENTAL_ACCOUNTING, GUARDRAILS, STAGE_PLAN, PILOT_DISCIPLINE, HISTORICAL_2025,
  TRAJECTORY, EVENT_2027, STRETCH_ACQUISITION,
} from '@/lib/plan';
import { UNAVAILABLE_FIELDS } from '@/lib/ai/tools';
import type { ScenarioKey } from '@/lib/plan';

export const dynamic = 'force-dynamic';

const SOURCE_TABLES: Record<string, { cols: string[]; order: string; idCol: string }> = {
  people: { cols: ['person_id', 'person_name', 'person_type', 'first_seen_at', 'first_touch_source', 'first_campaign_id', 'owner_id'], order: 'first_seen_ms, person_id', idCol: 'person_id' },
  registrations: { cols: ['registration_id', 'person_id', 'campaign_id', 'owner_id', 'registered_at'], order: 'registered_ms, registration_id', idCol: 'registration_id' },
  registration_history: { cols: ['history_id', 'registration_id', 'person_id', 'status', 'effective_at', 'campaign_id'], order: 'effective_ms, history_id', idCol: 'history_id' },
  checkins: { cols: ['event_id', 'person_id', 'registration_id', 'campaign_id', 'occurred_at', 'result', 'verification', 'source'], order: 'occurred_ms, event_id', idCol: 'event_id' },
  campaign_daily: { cols: ['activity_id', 'campaign_id', 'activity_date', 'impressions', 'clicks', 'reported_reach', 'landing_page_sessions', 'registration_starts', 'marketing_spend_inr', 'platform'], order: 'activity_ms, activity_id', idCol: 'activity_id' },
  interactions: { cols: ['interaction_id', 'person_id', 'campaign_id', 'occurred_at', 'event_type', 'detail'], order: 'occurred_ms, interaction_id', idCol: 'interaction_id' },
  campaigns: { cols: ['campaign_id', 'campaign_name', 'channel', 'owner_name', 'status', 'allocated_inr', 'committed_inr', 'goal_prospects', 'goal_registrations', 'goal_attendees', 'planned_start_at', 'planned_end_at'], order: 'campaign_id', idCol: 'campaign_id' },
  targets: { cols: ['effective_at', 'target_version', 'identified_external_people_goal', 'registration_goal', 'unique_external_visitors_goal', 'marketing_budget_inr'], order: 'effective_ms', idCol: 'effective_at' },
};

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = url.searchParams;
    const scope = readScope(url);
    const parts = new Set((q.get('parts') ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    const out: Record<string, unknown> = { scope };

    if (parts.has('forecast')) {
      const sc = (q.get('scenario') ?? 'base') as ScenarioKey;
      const scenario = (['downside', 'historical_rate', 'base', 'stretch'] as string[]).includes(sc) ? sc : 'base';
      const num = (k: string) => {
        const v = q.get(k);
        if (v === null || v === '') return undefined;
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
      };
      out.forecast = forecast({
        ws: scope.ws, asOf: scope.asOf, scenario,
        showUpRate: num('showUpRate'),
        walkIns: num('walkIns') === undefined ? undefined : Math.round(num('walkIns')!),
        targetRegistrations: num('targetRegistrations') === undefined ? undefined : Math.round(num('targetRegistrations')!),
        residualShowUpRate: num('residualShowUpRate'),
        method: q.get('method') === 'pace' ? 'pace' : 'plan',
      });
      out.scenarios = scenarioComparison(scope.ws, scope.asOf);
      out.sensitivity = showUpSensitivity(scope.ws, scope.asOf, scenario);
    }

    if (parts.has('budget')) {
      out.budget = budgetLedger(scope.ws, scope.asOf);
      out.transferExample = illustrativeTransferExample();
      out.transfers = listTransfers(scope.ws, 25);
    }

    if (parts.has('experiments')) {
      const exps = all<Record<string, unknown>>(
        `SELECT id,bet_key,name,hypothesis,design,unit_of_randomization,primary_metric,secondary_metrics,
                guardrails,min_sample_per_arm,planned_days,metric_kind,scale_threshold,modify_threshold,
                status,decision,decision_rationale,start_date,end_date,limitations
           FROM experiments WHERE ws = ? ORDER BY id`,
        [scope.ws],
      );
      out.experiments = exps.map((e) => ({
        ...e,
        secondary_metrics: e.secondary_metrics ? JSON.parse(String(e.secondary_metrics)) : null,
        guardrails: e.guardrails ? JSON.parse(String(e.guardrails)) : null,
        limitations: e.limitations ? JSON.parse(String(e.limitations)) : null,
        arms: all('SELECT arm_name,is_control,assigned_n,outcome_n,spend_inr,note FROM experiment_arms WHERE experiment_id = ? ORDER BY is_control DESC, id', [e.id]),
      }));
    }

    if (parts.has('provenance')) {
      const w = getWorkspace(scope.ws);
      out.provenance = {
        workspace: {
          ws: w.ws, label: w.label, kind: w.kind, dataClass: w.data_class, dataNote: w.data_note,
          coverage: `${w.history_start} to ${w.history_end}`, immutable: !!w.immutable, seededFrom: w.seeded_from,
        },
        importRuns: all(
          `SELECT sheet,target_table,rows_raw,rows_blank,rows_loaded,duplicate_ids,conflicting_ids,
                  source_file,source_sha256,source_bytes,finished_at,importer_version
             FROM import_runs WHERE ws = ? ORDER BY id`,
          [scope.ws],
        ),
        dataQuality: all('SELECT table_name,issue_type,id_value,severity,detail,detected_at FROM data_quality WHERE ws = ? ORDER BY id DESC LIMIT 100', [scope.ws]),
        rowCounts: Object.keys(SOURCE_TABLES).map((t) => ({
          table: t,
          rows: get<{ n: number }>(`SELECT count(*) AS n FROM ${t} WHERE ws = ?`, [scope.ws])!.n,
        })),
        fieldGuide: (() => {
          try {
            const r = get<{ value: string }>("SELECT value FROM settings WHERE key='source.field_guide'");
            return r ? JSON.parse(r.value) : [];
          } catch { return []; }
        })(),
        readme: (() => {
          try {
            const r = get<{ value: string }>("SELECT value FROM settings WHERE key='source.readme'");
            return r ? JSON.parse(r.value) : [];
          } catch { return []; }
        })(),
        assumptions: ASSUMPTIONS,
        unavailableFields: UNAVAILABLE_FIELDS,
        workspaces: listWorkspaces().map((x) => ({ ws: x.ws, label: x.label, dataClass: x.data_class, immutable: !!x.immutable })),
      };
    }

    if (parts.has('source')) {
      const table = q.get('table') ?? 'people';
      const spec = SOURCE_TABLES[table];
      if (!spec) {
        out.source = { error: `Unknown table "${table}".`, available: Object.keys(SOURCE_TABLES) };
      } else {
        const limit = Math.min(200, Math.max(1, Number(q.get('limit') ?? '50') || 50));
        const offset = Math.max(0, Number(q.get('offset') ?? '0') || 0);
        const search = (q.get('search') ?? '').trim();
        const params: unknown[] = [scope.ws];
        let where = 'ws = ?';
        if (search) {
          where += ` AND (${spec.cols.map((c) => `CAST(${c} AS TEXT) LIKE ?`).join(' OR ')})`;
          for (let i = 0; i < spec.cols.length; i += 1) params.push(`%${search}%`);
        }
        const total = get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, params)!.n;
        const rows = all(
          `SELECT ${spec.cols.join(',')} FROM ${table} WHERE ${where} ORDER BY ${spec.order} LIMIT ? OFFSET ?`,
          [...params, limit, offset],
        );
        out.source = { table, columns: spec.cols, rows, total, limit, offset, search, available: Object.keys(SOURCE_TABLES) };
      }
    }

    if (parts.has('drilldown')) {
      const dim = (q.get('dimension') ?? 'campaign') as DrilldownDimension;
      out.drilldown = (dim in DRILLDOWN_DIMENSIONS)
        ? { ...sourceDrilldown(scope, dim), key: dim }
        : { error: `Unsupported dimension "${dim}".` };
      out.drilldownDimensions = Object.entries(DRILLDOWN_DIMENSIONS).map(([k, v]) => ({ key: k, label: v.label }));
    }

    if (parts.has('tasks')) {
      out.tasks = listTasks(scope.ws);
      out.owners = all('SELECT owner_id, owner_name, role FROM owners WHERE ws = ? ORDER BY owner_id', [scope.ws]);
      out.campaignList = all('SELECT campaign_id, campaign_name, status FROM campaigns WHERE ws = ? ORDER BY campaign_id', [scope.ws]);
      out.pendingApprovals = all(
        `SELECT token, kind, payload, created_at FROM approvals
          WHERE ws = ? AND status = 'pending' ORDER BY created_ms DESC LIMIT 20`,
        [scope.ws],
      );
    }

    if (parts.has('audit')) out.audit = listAudit(scope.ws, 80);

    if (parts.has('plan')) {
      out.plan = {
        event: EVENT_2027,
        historical: HISTORICAL_2025,
        scenarios: SCENARIOS,
        acquisition: BASE_ACQUISITION,
        stretchAcquisition: STRETCH_ACQUISITION,
        reserveLines: RESERVE_LINES,
        totals: {
          prospects: BASE_PLAN_TOTALS.prospects,
          registrations: BASE_PLAN_TOTALS.registrations,
          acquisitionBudgetInr: BASE_PLAN_TOTALS.acquisitionBudgetInr,
          expectedAttendees: BASE_PLAN_TOTALS.expectedAttendees,
          recoveryBudgetInr: BASE_PLAN_TOTALS.recoveryBudgetInr,
          reserveBudgetInr: BASE_PLAN_TOTALS.reserveBudgetInr,
          totalBudgetInr: BASE_PLAN_TOTALS.totalBudgetInr,
          registrationConversion: BASE_PLAN_TOTALS.registrationConversion,
        },
        bets: BETS,
        rejected: REJECTED_BETS,
        incremental: INCREMENTAL_ACCOUNTING,
        guardrails: GUARDRAILS,
        stagePlan: STAGE_PLAN,
        pilotDiscipline: PILOT_DISCIPLINE,
        trajectory: TRAJECTORY,
      };
    }

    return json(out);
  } catch (err) {
    return fail(err);
  }
}
