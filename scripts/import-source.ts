/**
 * Imports the supplied Attendee workbook into the immutable 2025 baseline and
 * seeds the editable 2025 sandbox row-for-row from the same parse.
 *
 *   npm run import                      # uses SOURCE_WORKBOOK or the default path
 *   npm run import -- path/to/file.xlsx
 *
 * Rules enforced here (all from the Read me / Field guide sheets):
 *  - all eleven worksheets are read; the two documentation sheets are stored verbatim
 *  - blank rows are ignored
 *  - timestamps are naive IST wall-clock values and are converted with a fixed +05:30
 *  - repeated stable IDs are import retries and count once
 *  - two rows sharing an ID but differing elsewhere are a DATA-QUALITY ERROR:
 *    the first is kept, the conflict is recorded, nothing is silently overwritten
 *  - the original workbook is never written to; its sha256 is recorded
 */
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  db, migrate, tx, unlockBaseline, lockBaseline, closeDb, projectRoot, isInitialised,
} from '../src/db/client.js';
import { WS } from '../src/lib/workspaces.js';
import { istIso, naiveExcelDateToIstMs, istDateStr, startOfDayMs } from '../src/lib/time.js';

const IMPORTER_VERSION = '1.0.0';
/**
 * Two candidate locations, in order of preference:
 *  - the original assignment folder one level above the project (local dev, as supplied)
 *  - a bundled copy inside the repo (`seed-data/`), used on a fresh clone / deployment that
 *    does not have the sibling `assignment/` folder - e.g. Render, or anyone else checking out
 *    just this repository.
 */
const DEFAULT_SOURCES = [
  '../assignment/Datasets/Attendee Dataset.xlsx',
  'seed-data/Attendee Dataset.xlsx',
];

type Cell = string | number | boolean | Date | null;
type Rec = Record<string, Cell>;

function cellValue(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join('');
    if (typeof o.text === 'string') return o.text;
    if (o.result !== undefined) return cellValue(o.result);
    return String(v);
  }
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  return v as Cell;
}

interface SheetRead {
  header: string[];
  rows: Rec[];
  rawCount: number;
  blankCount: number;
}

function readSheet(wb: ExcelJS.Workbook, name: string): SheetRead {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new Error(`Worksheet not found in workbook: "${name}"`);
  let header: string[] = [];
  const rows: Rec[] = [];
  let rawCount = 0;
  let blankCount = 0;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const vals = row.values as unknown[];
    const cells: Cell[] = [];
    for (let i = 1; i < vals.length; i += 1) cells.push(cellValue(vals[i]));
    if (rowNumber === 1) {
      header = cells.map((c) => String(c ?? ''));
      return;
    }
    rawCount += 1;
    if (cells.every((c) => c === null)) {
      blankCount += 1;
      return;
    }
    const rec: Rec = {};
    header.forEach((h, i) => {
      if (h) rec[h] = cells[i] ?? null;
    });
    rows.push(rec);
  });
  return { header, rows, rawCount, blankCount };
}

function str(v: Cell): string | null {
  if (v === null) return null;
  return String(v);
}
function reqStr(v: Cell, field: string): string {
  const s = str(v);
  if (s === null) throw new Error(`Required field "${field}" is empty`);
  return s;
}
function num(v: Cell): number {
  if (v === null) return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Non-numeric value: ${String(v)}`);
  return n;
}
function ts(v: Cell, field: string): { iso: string; ms: number } {
  if (!(v instanceof Date)) throw new Error(`Expected a datetime in "${field}", got ${String(v)}`);
  const ms = naiveExcelDateToIstMs(v);
  return { iso: istIso(ms), ms };
}

/** Stable comparison key for duplicate-ID conflict detection. */
function rowSignature(rec: Rec): string {
  return Object.keys(rec)
    .sort()
    .map((k) => {
      const v = rec[k];
      const s = v instanceof Date ? `D${v.getTime()}` : v === null ? '' : String(v);
      return `${k}=${s}`;
    })
    .join('');
}

interface DedupeResult {
  kept: Rec[];
  duplicates: number;
  conflicts: { id: string; detail: string }[];
}

function dedupeById(rows: Rec[], idField: string): DedupeResult {
  const seen = new Map<string, string>(); // id -> signature
  const kept: Rec[] = [];
  let duplicates = 0;
  const conflicts: { id: string; detail: string }[] = [];
  for (const r of rows) {
    const id = str(r[idField]);
    if (id === null) throw new Error(`Row missing stable id "${idField}"`);
    const sig = rowSignature(r);
    const prev = seen.get(id);
    if (prev === undefined) {
      seen.set(id, sig);
      kept.push(r);
    } else if (prev === sig) {
      duplicates += 1; // exact import retry: counts once
    } else {
      conflicts.push({
        id,
        detail: `Duplicate ${idField}=${id} with differing field values. First occurrence kept; this row was NOT applied.`,
      });
    }
  }
  return { kept, duplicates, conflicts };
}

// --------------------------------------------------------------------------

function resolveSourcePath(): string {
  const argPath = process.argv[2];
  const explicit = argPath ?? process.env.SOURCE_WORKBOOK;
  if (explicit) return resolve(projectRoot(), explicit);
  for (const candidate of DEFAULT_SOURCES) {
    const file = resolve(projectRoot(), candidate);
    if (existsSync(file)) return file;
  }
  // Nothing found - return the first candidate so the error message is informative.
  return resolve(projectRoot(), DEFAULT_SOURCES[0]);
}

function main() {
  const file = resolveSourcePath();
  if (!existsSync(file)) {
    console.error(`[import] source workbook not found: ${file}`);
    console.error('[import] pass a path: npm run import -- "seed-data/Attendee Dataset.xlsx"');
    console.error(`[import] tried: ${DEFAULT_SOURCES.join(', ')}`);
    process.exit(1);
  }
  if (!isInitialised()) {
    console.error('[import] database not initialised. Run: npm run db:reset');
    process.exit(1);
  }

  const bytes = statSync(file).size;
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  console.log(`[import] source  : ${file}`);
  console.log(`[import] sha256  : ${sha256}`);
  console.log(`[import] bytes   : ${bytes}`);

  const wb = new ExcelJS.Workbook();
  // readFile is async in exceljs; run it and then do all DB work synchronously.
  wb.xlsx
    .readFile(file)
    .then(() => load(wb, file, sha256, bytes))
    .catch((err) => {
      console.error('[import] failed:', err);
      process.exit(1);
    });
}

interface RunStat {
  sheet: string;
  table: string;
  raw: number;
  blank: number;
  loaded: number;
  duplicates: number;
  conflicts: number;
  note?: string;
}

function load(wb: ExcelJS.Workbook, file: string, sha256: string, bytes: number) {
  migrate();
  unlockBaseline();
  const d = db();
  const startedAt = istIso(Date.now());
  const stats: RunStat[] = [];
  const dq: { table: string; type: string; id: string | null; severity: string; detail: string }[] = [];

  // ---------------------------------------------------------- documentation
  const readme = readSheet(wb, 'Read me');
  const guide = readSheet(wb, 'Field guide');
  const eventSheet = readSheet(wb, 'Event');

  tx(() => {
    for (const ws of [WS.baseline, WS.sandbox]) {
      d.prepare('DELETE FROM targets WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM campaigns WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM campaign_daily WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM people WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM interactions WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM registrations WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM registration_history WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM checkins WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM owners WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM import_runs WHERE ws = ?').run(ws);
      d.prepare('DELETE FROM data_quality WHERE ws = ?').run(ws);
    }

    const setSetting = d.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)');
    setSetting.run('source.readme', JSON.stringify(readme.rows));
    setSetting.run('source.field_guide', JSON.stringify(guide.rows));
    setSetting.run('source.event', JSON.stringify(eventSheet.rows.map((r) => {
      const o: Record<string, string | number | boolean | null> = {};
      for (const [k, v] of Object.entries(r)) o[k] = v instanceof Date ? istIso(naiveExcelDateToIstMs(v)) : (v as never);
      return o;
    })));
    setSetting.run('source.sha256', sha256);
    setSetting.run('source.file', file);
    setSetting.run('source.sheets', JSON.stringify(wb.worksheets.map((w) => w.name)));
    stats.push({ sheet: 'Read me', table: 'settings:source.readme', raw: readme.rawCount, blank: readme.blankCount, loaded: readme.rows.length, duplicates: 0, conflicts: 0 });
    stats.push({ sheet: 'Field guide', table: 'settings:source.field_guide', raw: guide.rawCount, blank: guide.blankCount, loaded: guide.rows.length, duplicates: 0, conflicts: 0 });
    stats.push({ sheet: 'Event', table: 'settings:source.event', raw: eventSheet.rawCount, blank: eventSheet.blankCount, loaded: eventSheet.rows.length, duplicates: 0, conflicts: 0 });

    // sanity-check the workspace definition against the Event sheet
    const ev = eventSheet.rows[0];
    if (ev) {
      const histStart = istDateStr(naiveExcelDateToIstMs(ev['history_start'] as Date));
      const histEnd = istDateStr(naiveExcelDateToIstMs(ev['history_end'] as Date));
      const w = d.prepare('SELECT history_start, history_end FROM workspaces WHERE ws = ?').get(WS.baseline) as
        | { history_start: string; history_end: string } | undefined;
      if (w && (w.history_start !== histStart || w.history_end !== histEnd)) {
        dq.push({ table: 'workspaces', type: 'out_of_range', id: WS.baseline, severity: 'error',
          detail: `Event sheet coverage ${histStart}..${histEnd} does not match the configured workspace window ${w.history_start}..${w.history_end}.` });
      }
    }

    // ------------------------------------------------------------- owners
    const owners = new Map<string, string>();
    const collectOwners = (rows: Rec[]) => {
      for (const r of rows) {
        const id = str(r['owner_id']);
        const name = str(r['owner_name']);
        if (id && name) owners.set(id, name);
      }
    };

    // ------------------------------------------------------------ targets
    const targets = readSheet(wb, 'Targets');
    const insT = d.prepare(`INSERT INTO targets
      (ws,effective_at,effective_ms,identified_external_people_goal,registration_goal,
       unique_external_visitors_goal,marketing_budget_inr,target_version) VALUES (?,?,?,?,?,?,?,?)`);
    let tLoaded = 0;
    for (const r of targets.rows) {
      const t = ts(r['effective_at'], 'targets.effective_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insT.run(ws, t.iso, t.ms, num(r['identified_external_people_goal']), num(r['registration_goal']),
          num(r['unique_external_visitors_goal']), num(r['marketing_budget_inr']),
          reqStr(r['target_version'], 'target_version'));
      }
      tLoaded += 1;
    }
    stats.push({ sheet: 'Targets', table: 'targets', raw: targets.rawCount, blank: targets.blankCount, loaded: tLoaded, duplicates: 0, conflicts: 0 });

    // ---------------------------------------------------------- campaigns
    const camps = readSheet(wb, 'Campaigns');
    collectOwners(camps.rows);
    const cDedupe = dedupeById(camps.rows, 'campaign_id');
    const insC = d.prepare(`INSERT INTO campaigns
      (ws,campaign_id,campaign_name,channel,target_audience,objective,owner_id,owner_name,status,
       created_at,created_ms,planned_start_at,planned_start_ms,planned_end_at,planned_end_ms,
       allocated_inr,committed_inr,goal_prospects,goal_registrations,goal_attendees,bet_key,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,NULL,NULL,NULL,NULL,?)`);
    for (const r of cDedupe.kept) {
      const created = ts(r['created_at'], 'campaigns.created_at');
      const ps = ts(r['planned_start_at'], 'campaigns.planned_start_at');
      const pe = ts(r['planned_end_at'], 'campaigns.planned_end_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insC.run(ws, reqStr(r['campaign_id'], 'campaign_id'), reqStr(r['campaign_name'], 'campaign_name'),
          reqStr(r['channel'], 'channel'), str(r['target_audience']), str(r['objective']),
          str(r['owner_id']), str(r['owner_name']), 'completed',
          created.iso, created.ms, ps.iso, ps.ms, pe.iso, pe.ms,
          'Source has no campaign-level budget allocation or goal fields; allocation is not in the source.');
      }
    }
    stats.push({ sheet: 'Campaigns', table: 'campaigns', raw: camps.rawCount, blank: camps.blankCount, loaded: cDedupe.kept.length, duplicates: cDedupe.duplicates, conflicts: cDedupe.conflicts.length });

    // ----------------------------------------------------- daily marketing
    const dm = readSheet(wb, 'Daily Marketing');
    collectOwners(dm.rows);
    const dmD = dedupeById(dm.rows, 'activity_id');
    const insDM = d.prepare(`INSERT INTO campaign_daily
      (ws,activity_id,campaign_id,owner_id,activity_date,activity_ms,impressions,clicks,reported_reach,
       landing_page_sessions,registration_starts,marketing_spend_inr,platform)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of dmD.kept) {
      const dt = ts(r['activity_date'], 'campaign_daily.activity_date');
      const dateStr = istDateStr(dt.ms);
      for (const ws of [WS.baseline, WS.sandbox]) {
        insDM.run(ws, reqStr(r['activity_id'], 'activity_id'), reqStr(r['campaign_id'], 'campaign_id'),
          str(r['owner_id']), dateStr, startOfDayMs(dateStr), num(r['impressions']), num(r['clicks']),
          num(r['reported_reach']), num(r['landing_page_sessions']), num(r['registration_starts']),
          num(r['marketing_spend_inr']), str(r['platform']));
      }
    }
    for (const dup of dmD.conflicts) dq.push({ table: 'campaign_daily', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    if (dmD.duplicates > 0) dq.push({ table: 'campaign_daily', type: 'duplicate_id', id: null, severity: 'info', detail: `${dmD.duplicates} exact duplicate activity_id row(s) ignored as import retries.` });
    stats.push({ sheet: 'Daily Marketing', table: 'campaign_daily', raw: dm.rawCount, blank: dm.blankCount, loaded: dmD.kept.length, duplicates: dmD.duplicates, conflicts: dmD.conflicts.length });

    // ------------------------------------------------------------- people
    const ppl = readSheet(wb, 'People');
    collectOwners(ppl.rows);
    const pplD = dedupeById(ppl.rows, 'person_id');
    const insP = d.prepare(`INSERT INTO people
      (ws,person_id,person_name,person_type,first_seen_at,first_seen_ms,first_touch_source,first_campaign_id,owner_id)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const r of pplD.kept) {
      const fs = ts(r['first_seen_at'], 'people.first_seen_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insP.run(ws, reqStr(r['person_id'], 'person_id'), reqStr(r['person_name'], 'person_name'),
          reqStr(r['person_type'], 'person_type'), fs.iso, fs.ms,
          reqStr(r['first_touch_source'], 'first_touch_source'), str(r['first_campaign_id']), str(r['owner_id']));
      }
    }
    for (const dup of pplD.conflicts) dq.push({ table: 'people', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    stats.push({ sheet: 'People', table: 'people', raw: ppl.rawCount, blank: ppl.blankCount, loaded: pplD.kept.length, duplicates: pplD.duplicates, conflicts: pplD.conflicts.length });

    // ------------------------------------------------------- interactions
    const ie = readSheet(wb, 'Interest and Engagement');
    collectOwners(ie.rows);
    const ieD = dedupeById(ie.rows, 'interaction_id');
    const insI = d.prepare(`INSERT INTO interactions
      (ws,interaction_id,person_id,campaign_id,owner_id,occurred_at,occurred_ms,event_type,detail)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const r of ieD.kept) {
      const oc = ts(r['occurred_at'], 'interactions.occurred_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insI.run(ws, reqStr(r['interaction_id'], 'interaction_id'), reqStr(r['person_id'], 'person_id'),
          str(r['campaign_id']), str(r['owner_id']), oc.iso, oc.ms,
          reqStr(r['event_type'], 'event_type'), str(r['detail']));
      }
    }
    for (const dup of ieD.conflicts) dq.push({ table: 'interactions', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    stats.push({ sheet: 'Interest and Engagement', table: 'interactions', raw: ie.rawCount, blank: ie.blankCount, loaded: ieD.kept.length, duplicates: ieD.duplicates, conflicts: ieD.conflicts.length });

    // ------------------------------------------------------ registrations
    const regs = readSheet(wb, 'Registrations');
    collectOwners(regs.rows);
    const regD = dedupeById(regs.rows, 'registration_id');
    const insR = d.prepare(`INSERT INTO registrations
      (ws,registration_id,person_id,campaign_id,owner_id,registered_at,registered_ms) VALUES (?,?,?,?,?,?,?)`);
    for (const r of regD.kept) {
      const rt = ts(r['registered_at'], 'registrations.registered_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insR.run(ws, reqStr(r['registration_id'], 'registration_id'), reqStr(r['person_id'], 'person_id'),
          str(r['campaign_id']), str(r['owner_id']), rt.iso, rt.ms);
      }
    }
    for (const dup of regD.conflicts) dq.push({ table: 'registrations', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    stats.push({ sheet: 'Registrations', table: 'registrations', raw: regs.rawCount, blank: regs.blankCount, loaded: regD.kept.length, duplicates: regD.duplicates, conflicts: regD.conflicts.length });

    // -------------------------------------------------- registration_history
    const rh = readSheet(wb, 'Registration History');
    collectOwners(rh.rows);
    const rhD = dedupeById(rh.rows, 'history_id');
    const insRH = d.prepare(`INSERT INTO registration_history
      (ws,history_id,registration_id,person_id,campaign_id,owner_id,effective_at,effective_ms,status)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const r of rhD.kept) {
      const ef = ts(r['effective_at'], 'registration_history.effective_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insRH.run(ws, reqStr(r['history_id'], 'history_id'), reqStr(r['registration_id'], 'registration_id'),
          reqStr(r['person_id'], 'person_id'), str(r['campaign_id']), str(r['owner_id']),
          ef.iso, ef.ms, reqStr(r['status'], 'status'));
      }
    }
    for (const dup of rhD.conflicts) dq.push({ table: 'registration_history', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    if (rhD.duplicates > 0) dq.push({ table: 'registration_history', type: 'duplicate_id', id: null, severity: 'info', detail: `${rhD.duplicates} exact duplicate history_id row(s) ignored as import retries.` });
    stats.push({ sheet: 'Registration History', table: 'registration_history', raw: rh.rawCount, blank: rh.blankCount, loaded: rhD.kept.length, duplicates: rhD.duplicates, conflicts: rhD.conflicts.length });

    // ----------------------------------------------------------- check-ins
    const chk = readSheet(wb, 'Check-ins');
    collectOwners(chk.rows);
    const chkD = dedupeById(chk.rows, 'event_id');
    const insCK = d.prepare(`INSERT INTO checkins
      (ws,event_id,person_id,registration_id,campaign_id,owner_id,occurred_at,occurred_ms,result,verification,source)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of chkD.kept) {
      const oc = ts(r['occurred_at'], 'checkins.occurred_at');
      for (const ws of [WS.baseline, WS.sandbox]) {
        insCK.run(ws, reqStr(r['event_id'], 'event_id'), reqStr(r['person_id'], 'person_id'),
          str(r['registration_id']), str(r['campaign_id']), str(r['owner_id']), oc.iso, oc.ms,
          reqStr(r['result'], 'result'), reqStr(r['verification'], 'verification'), reqStr(r['source'], 'source'));
      }
    }
    for (const dup of chkD.conflicts) dq.push({ table: 'checkins', type: 'conflicting_duplicate_id', id: dup.id, severity: 'error', detail: dup.detail });
    if (chkD.duplicates > 0) dq.push({ table: 'checkins', type: 'duplicate_id', id: null, severity: 'info', detail: `${chkD.duplicates} exact duplicate event_id row(s) ignored as import retries.` });
    stats.push({ sheet: 'Check-ins', table: 'checkins', raw: chk.rawCount, blank: chk.blankCount, loaded: chkD.kept.length, duplicates: chkD.duplicates, conflicts: chkD.conflicts.length });

    // ------------------------------------------------------------- owners
    const insO = d.prepare('INSERT OR REPLACE INTO owners (ws,owner_id,owner_name,role) VALUES (?,?,?,?)');
    for (const [id, name] of owners) {
      for (const ws of [WS.baseline, WS.sandbox]) insO.run(ws, id, name, 'campaign owner');
    }

    // ------------------------------------------------- referential integrity
    const orphanChecks: [string, string][] = [
      [`SELECT count(*) AS n FROM registrations r WHERE r.ws=? AND NOT EXISTS (SELECT 1 FROM people p WHERE p.ws=r.ws AND p.person_id=r.person_id)`, 'registrations.person_id has no matching people row'],
      [`SELECT count(*) AS n FROM registration_history h WHERE h.ws=? AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.ws=h.ws AND r.registration_id=h.registration_id)`, 'registration_history.registration_id has no matching registration'],
      [`SELECT count(*) AS n FROM checkins c WHERE c.ws=? AND NOT EXISTS (SELECT 1 FROM people p WHERE p.ws=c.ws AND p.person_id=c.person_id)`, 'checkins.person_id has no matching people row'],
      [`SELECT count(*) AS n FROM campaign_daily cd WHERE cd.ws=? AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.ws=cd.ws AND c.campaign_id=cd.campaign_id)`, 'campaign_daily.campaign_id has no matching campaign'],
    ];
    for (const [sql, label] of orphanChecks) {
      const n = (d.prepare(sql).get(WS.baseline) as { n: number }).n;
      if (n > 0) dq.push({ table: 'referential', type: 'orphan_ref', id: null, severity: 'error', detail: `${n} row(s): ${label}` });
    }

    // ---------------------------------------------------------- provenance
    const finishedAt = istIso(Date.now());
    const insRun = d.prepare(`INSERT INTO import_runs
      (ws,source_file,source_sha256,source_bytes,sheet,target_table,rows_raw,rows_blank,rows_loaded,
       duplicate_ids,conflicting_ids,started_at,finished_at,importer_version,notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const ws of [WS.baseline, WS.sandbox]) {
      for (const s of stats) {
        insRun.run(ws, file, sha256, bytes, s.sheet, s.table, s.raw, s.blank, s.loaded,
          s.duplicates, s.conflicts, startedAt, finishedAt, IMPORTER_VERSION, s.note ?? null);
      }
    }
    const insDQ = d.prepare(`INSERT INTO data_quality (ws,table_name,issue_type,id_value,severity,detail,detected_at)
      VALUES (?,?,?,?,?,?,?)`);
    for (const ws of [WS.baseline, WS.sandbox]) {
      for (const q of dq) insDQ.run(ws, q.table, q.type, q.id, q.severity, q.detail, finishedAt);
    }
    d.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('import.finished_at', finishedAt);
  });

  lockBaseline();
  // Query-planner statistics. Without these, the correlated EXISTS in the
  // registered-attendee query degrades from ~26ms to ~2.6s.
  d.exec('ANALYZE');

  console.log('');
  console.log('[import] sheet                       table                      raw  blank  loaded  dupIDs  conflicts');
  for (const s of stats) {
    console.log(
      `[import] ${s.sheet.padEnd(28)} ${s.table.padEnd(26)} ${String(s.raw).padStart(5)} ${String(s.blank).padStart(6)} ${String(s.loaded).padStart(7)} ${String(s.duplicates).padStart(7)} ${String(s.conflicts).padStart(10)}`,
    );
  }
  console.log('');
  if (dq.length) {
    console.log('[import] data-quality notes:');
    for (const q of dq) console.log(`[import]   [${q.severity}] ${q.table}: ${q.detail}`);
  } else {
    console.log('[import] no data-quality issues detected');
  }
  console.log(`[import] baseline workspace locked (write-protected by database triggers)`);
  console.log(`[import] sandbox seeded from the same parse: ${WS.sandbox}`);
  console.log('[import] next: npm run seed:2027');
  closeDb();
}

main();
