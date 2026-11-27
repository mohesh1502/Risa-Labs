/**
 * SQLite access layer.
 *
 * Uses Node's built-in `node:sqlite` (DatabaseSync) so the project has no
 * native build step and no external database account. The file lives on disk
 * (default `data/growthos.db`), so every write survives a process restart.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';

export type Row = Record<string, unknown>;

/** Source tables that are protected in the immutable baseline workspace. */
export const SOURCE_TABLES = [
  'targets',
  'campaigns',
  'campaign_daily',
  'people',
  'interactions',
  'registrations',
  'registration_history',
  'checkins',
] as const;

export const BASELINE_WS = 'baseline_2025';

/**
 * Every entry point (npm scripts, `next dev`, vitest) runs with the project
 * root as cwd, so cwd is the reliable root in both the bundled Next runtime
 * and plain tsx. GROWTHOS_ROOT overrides it if the app is launched elsewhere.
 */
export function projectRoot(): string {
  return process.env.GROWTHOS_ROOT ? resolve(process.env.GROWTHOS_ROOT) : process.cwd();
}

export function dbPath(): string {
  const rel = process.env.GROWTHOS_DB ?? join('data', 'growthos.db');
  return resolve(projectRoot(), rel);
}

let handle: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (handle) return handle;
  const file = dbPath();
  mkdirSync(dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL');
  d.exec('PRAGMA foreign_keys = ON');
  d.exec('PRAGMA busy_timeout = 5000');
  handle = d;
  return d;
}

export function closeDb(): void {
  if (handle) {
    handle.close();
    handle = null;
  }
}

/** True when the schema has been created and the source has been imported. */
export function isInitialised(): boolean {
  if (!existsSync(dbPath())) return false;
  try {
    const r = db()
      .prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='workspaces'`)
      .get() as { n: number } | undefined;
    if (!r || r.n === 0) return false;
    const w = db().prepare('SELECT count(*) AS n FROM workspaces').get() as { n: number };
    return w.n > 0;
  } catch {
    return false;
  }
}

/** Build the baseline write-protection triggers from SOURCE_TABLES. */
export function guardSql(): string {
  const parts: string[] = [];
  for (const t of SOURCE_TABLES) {
    const tag = `g_${t}`;
    for (const op of ['INSERT', 'UPDATE', 'DELETE'] as const) {
      const name = `${tag}_${op[0].toLowerCase()}`;
      const ref = op === 'INSERT' ? 'NEW' : 'OLD';
      parts.push(`DROP TRIGGER IF EXISTS ${name};`);
      parts.push(
        `CREATE TRIGGER ${name} BEFORE ${op} ON ${t} ` +
          `WHEN ${ref}.ws = '${BASELINE_WS}' AND (SELECT locked FROM db_guard WHERE id = 1) = 1 ` +
          `BEGIN SELECT RAISE(ABORT, 'workspace ${BASELINE_WS} is immutable: ${t}'); END;`,
      );
    }
  }
  return parts.join('\n');
}

export function migrate(): void {
  const d = db();
  const schema = readFileSync(resolve(projectRoot(), 'src/db/schema.sql'), 'utf8');
  d.exec(schema);
  d.exec(guardSql());
}

/** Unlock the baseline guard (import/reset only). */
export function unlockBaseline(): void {
  db().exec('UPDATE db_guard SET locked = 0 WHERE id = 1');
}

/** Lock the baseline guard so no further writes to baseline source rows are possible. */
export function lockBaseline(): void {
  db().exec('UPDATE db_guard SET locked = 1 WHERE id = 1');
}

export function baselineLocked(): boolean {
  const r = db().prepare('SELECT locked FROM db_guard WHERE id = 1').get() as
    | { locked: number }
    | undefined;
  return !!r && r.locked === 1;
}

// ------------------------------------------------------------------ helpers

export function all<T = Row>(sql: string, params: unknown[] = []): T[] {
  return db().prepare(sql).all(...(params as never[])) as T[];
}

export function get<T = Row>(sql: string, params: unknown[] = []): T | undefined {
  return db().prepare(sql).get(...(params as never[])) as T | undefined;
}

export function run(sql: string, params: unknown[] = []): { changes: number } {
  const r = db().prepare(sql).run(...(params as never[]));
  return { changes: Number(r.changes ?? 0) };
}

export function scalar<T = number>(sql: string, params: unknown[] = []): T {
  const r = get<Record<string, T>>(sql, params);
  if (!r) return 0 as unknown as T;
  return Object.values(r)[0] as T;
}

/** Run fn inside a transaction; rolls back on throw. */
export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    d.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      d.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw err;
  }
}

export class ImmutableWorkspaceError extends Error {
  constructor(ws: string) {
    super(
      `Workspace "${ws}" is read-only. Switch to the 2025 sandbox or the 2027 planning workspace to make changes.`,
    );
    this.name = 'ImmutableWorkspaceError';
  }
}

/** Guard every application write path. */
export function assertWritable(ws: string): void {
  const row = get<{ immutable: number }>('SELECT immutable FROM workspaces WHERE ws = ?', [ws]);
  if (!row) throw new Error(`Unknown workspace: ${ws}`);
  if (row.immutable === 1) throw new ImmutableWorkspaceError(ws);
}
