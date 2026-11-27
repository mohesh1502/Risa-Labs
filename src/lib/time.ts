/**
 * All source timestamps are local Asia/Kolkata (+05:30) wall-clock values.
 * India has had a fixed +05:30 offset with no DST for the whole source period,
 * so a fixed-offset implementation is exact here (documented in docs/ASSUMPTIONS.md).
 *
 * Every date filter in GrowthOS uses END-OF-SELECTED-DAY semantics:
 *   "as of 2025-04-12" means  occurred_at < 2025-04-13T00:00:00+05:30
 * i.e. an exclusive upper bound at the next local midnight.
 */

export const IST_OFFSET_MINUTES = 330;
export const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
export const IST_LABEL = '+05:30';
export const IST_TZ = 'Asia/Kolkata';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Epoch ms for an IST wall-clock instant. */
export function istMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): number {
  return Date.UTC(year, month - 1, day, hour, minute, second, ms) - IST_OFFSET_MS;
}

/** Parse 'YYYY-MM-DD' into [y,m,d]; throws on anything else. */
export function parseDateStr(dateStr: string): [number, number, number] {
  const m = DATE_RE.exec(dateStr);
  if (!m) throw new Error(`Invalid IST date (expected YYYY-MM-DD): ${dateStr}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  return [y, mo, d];
}

/** Epoch ms of local midnight that OPENS the given IST day (inclusive lower bound). */
export function startOfDayMs(dateStr: string): number {
  const [y, m, d] = parseDateStr(dateStr);
  return istMs(y, m, d, 0, 0, 0, 0);
}

/**
 * Epoch ms of the next local midnight after the given IST day.
 * This is the EXCLUSIVE upper bound used by every "as of <date>" filter.
 */
export function endOfDayExclusiveMs(dateStr: string): number {
  return startOfDayMs(dateStr) + 86_400_000;
}

/** 'YYYY-MM-DD' for the IST day containing this instant. */
export function istDateStr(epochMs: number): string {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Full ISO-8601 string with the explicit +05:30 offset, e.g. 2025-04-12T15:21:35+05:30 */
export function istIso(epochMs: number): string {
  const s = new Date(epochMs + IST_OFFSET_MS);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const base =
    `${s.getUTCFullYear()}-${p(s.getUTCMonth() + 1)}-${p(s.getUTCDate())}` +
    `T${p(s.getUTCHours())}:${p(s.getUTCMinutes())}:${p(s.getUTCSeconds())}`;
  return `${base}${IST_LABEL}`;
}

/** Human label, e.g. "12 Apr 2025, 15:21 IST". */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function istHuman(epochMs: number, withTime = true): string {
  const s = new Date(epochMs + IST_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${s.getUTCDate()} ${MONTHS[s.getUTCMonth()]} ${s.getUTCFullYear()}`;
  return withTime ? `${date}, ${p(s.getUTCHours())}:${p(s.getUTCMinutes())} IST` : date;
}

export function addDays(dateStr: string, days: number): string {
  return istDateStr(startOfDayMs(dateStr) + days * 86_400_000);
}

/** Whole days from a to b (b - a), both 'YYYY-MM-DD'. */
export function daysBetween(a: string, b: string): number {
  return Math.round((startOfDayMs(b) - startOfDayMs(a)) / 86_400_000);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  const n = daysBetween(from, to);
  for (let i = 0; i <= n; i += 1) out.push(addDays(from, i));
  return out;
}

export function clampDate(dateStr: string, min: string, max: string): string {
  if (startOfDayMs(dateStr) < startOfDayMs(min)) return min;
  if (startOfDayMs(dateStr) > startOfDayMs(max)) return max;
  return dateStr;
}

export function isWithin(dateStr: string, min: string, max: string): boolean {
  const ms = startOfDayMs(dateStr);
  return ms >= startOfDayMs(min) && ms <= startOfDayMs(max);
}

/**
 * Excel/exceljs hands back a JS Date whose UTC fields hold the workbook's
 * naive wall-clock value. Reinterpret those UTC fields as IST.
 */
export function naiveExcelDateToIstMs(d: Date): number {
  return istMs(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
    d.getUTCMilliseconds(),
  );
}
