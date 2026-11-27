/**
 * Creates the schema and the three workspace records from scratch.
 * Destructive: deletes the SQLite file first so a reset is fully reproducible.
 *
 *   npm run db:reset
 */
import { existsSync, rmSync } from 'node:fs';
import { migrate, db, dbPath, unlockBaseline, closeDb } from '../src/db/client.js';
import { WORKSPACE_DEFS } from '../src/lib/workspaces.js';
import { ASSUMPTIONS } from '../src/lib/assumptions.js';
import { istIso } from '../src/lib/time.js';

function wipe() {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const f = dbPath() + suffix;
    if (existsSync(f)) rmSync(f);
  }
}

function main() {
  wipe();
  migrate();
  unlockBaseline();
  const now = istIso(Date.now());
  const d = db();

  const ins = d.prepare(`
    INSERT INTO workspaces (ws,label,kind,data_class,data_note,seeded_from,event_name,history_start,
      history_end,event_starts_at,event_ends_at,event_starts_ms,event_ends_ms,default_as_of,timezone,
      currency,immutable,resettable,sort_order,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  for (const w of WORKSPACE_DEFS) {
    ins.run(
      w.ws, w.label, w.kind, w.data_class, w.data_note, w.seeded_from, w.event_name,
      w.history_start, w.history_end, w.event_starts_at, w.event_ends_at, w.event_starts_ms,
      w.event_ends_ms, w.default_as_of, w.timezone, w.currency, w.immutable, w.resettable,
      w.sort_order, now,
    );
  }

  const insA = d.prepare(
    `INSERT INTO assumptions (key,scope,statement,value,unit,basis,evidence_class,confidence,source_url)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  for (const a of ASSUMPTIONS) {
    insA.run(a.key, a.scope, a.statement, a.value ?? null, a.unit ?? null, a.basis,
      a.evidence_class, a.confidence, a.source_url ?? null);
  }

  d.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('schema_created_at', now);

  console.log(`[reset] schema created at ${dbPath()}`);
  console.log(`[reset] workspaces: ${WORKSPACE_DEFS.map((w) => w.ws).join(', ')}`);
  console.log(`[reset] assumptions registered: ${ASSUMPTIONS.length}`);
  console.log('[reset] next: npm run import');
  closeDb();
}

main();
