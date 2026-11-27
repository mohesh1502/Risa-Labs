import { all, get } from '@/db/client';
import { istMs } from '@/lib/time';
import { EVENT_2027 } from '@/lib/plan';

export type WorkspaceKind = 'baseline' | 'sandbox' | 'plan';
export type DataClass = 'actual' | 'simulated' | 'forecast';

export interface Workspace {
  ws: string;
  label: string;
  kind: WorkspaceKind;
  data_class: DataClass;
  data_note: string;
  seeded_from: string | null;
  event_name: string;
  history_start: string;
  history_end: string;
  event_starts_at: string;
  event_ends_at: string;
  event_starts_ms: number;
  event_ends_ms: number;
  default_as_of: string;
  timezone: string;
  currency: string;
  immutable: number;
  resettable: number;
  sort_order: number;
  created_at: string;
}

export const WS = {
  baseline: 'baseline_2025',
  sandbox: 'sandbox_2025',
  plan: 'plan_2027',
} as const;

/** Workspace definitions written by `npm run db:reset`. */
export const WORKSPACE_DEFS: Omit<Workspace, 'created_at'>[] = [
  {
    ws: WS.baseline,
    label: '2025 source baseline',
    kind: 'baseline',
    data_class: 'actual',
    data_note:
      'Immutable import of the supplied CampusFest 2025 workbook. Synthetic but treated as the actual ' +
      'historical record. Read-only - enforced by database triggers.',
    seeded_from: null,
    event_name: 'CampusFest 2025',
    history_start: '2025-01-15',
    history_end: '2025-04-20',
    event_starts_at: '2025-04-12T10:00:00+05:30',
    event_ends_at: '2025-04-13T20:00:00+05:30',
    event_starts_ms: istMs(2025, 4, 12, 10),
    event_ends_ms: istMs(2025, 4, 13, 20),
    default_as_of: '2025-04-20',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    immutable: 1,
    resettable: 0,
    sort_order: 1,
  },
  {
    ws: WS.sandbox,
    label: '2025 sandbox',
    kind: 'sandbox',
    data_class: 'simulated',
    data_note:
      'Editable copy of the 2025 baseline, seeded row-for-row at import. Change campaign metrics, ' +
      'registrations, statuses and check-ins here to see analytics recompute. Resettable to baseline at ' +
      'any time; the baseline itself is never touched.',
    seeded_from: WS.baseline,
    event_name: 'CampusFest 2025 (sandbox)',
    history_start: '2025-01-15',
    history_end: '2025-04-20',
    event_starts_at: '2025-04-12T10:00:00+05:30',
    event_ends_at: '2025-04-13T20:00:00+05:30',
    event_starts_ms: istMs(2025, 4, 12, 10),
    event_ends_ms: istMs(2025, 4, 13, 20),
    default_as_of: '2025-04-20',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    immutable: 0,
    resettable: 1,
    sort_order: 2,
  },
  {
    ws: WS.plan,
    label: '2027 planning workspace',
    kind: 'plan',
    data_class: 'simulated',
    data_note:
      'SYNTHETIC 2027 demo data, generated reproducibly from a fixed seed to exercise the dashboard, ' +
      'experiments and copilot mid-flight. Nothing here has been observed. Metrics shown against a ' +
      'simulated as-of date are simulated; anything beyond that date is a forecast.',
    seeded_from: null,
    event_name: EVENT_2027.name,
    history_start: EVENT_2027.planStart,
    history_end: EVENT_2027.planEnd,
    event_starts_at: EVENT_2027.startsAt,
    event_ends_at: EVENT_2027.endsAt,
    event_starts_ms: istMs(2027, 3, 13, 10),
    event_ends_ms: istMs(2027, 3, 14, 20),
    default_as_of: '2027-02-11',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    immutable: 0,
    resettable: 1,
    sort_order: 3,
  },
];

export function listWorkspaces(): Workspace[] {
  return all<Workspace>('SELECT * FROM workspaces ORDER BY sort_order');
}

export function getWorkspace(ws: string): Workspace {
  const row = get<Workspace>('SELECT * FROM workspaces WHERE ws = ?', [ws]);
  if (!row) throw new Error(`Unknown workspace: ${ws}`);
  return row;
}

export function workspaceExists(ws: string): boolean {
  return !!get('SELECT 1 FROM workspaces WHERE ws = ?', [ws]);
}

export const DEFAULT_WS = WS.baseline;

/**
 * Data class for a metric reading: within the covered history it is observed
 * ("actual" for the baseline, "simulated" for sandbox/2027); beyond the covered
 * window it is a forecast.
 */
export function readingClass(w: Workspace, asOf: string): DataClass {
  if (asOf > w.history_end) return 'forecast';
  return w.data_class;
}
