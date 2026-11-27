/** Shared helpers for the route handlers. */
import { NextResponse } from 'next/server';
import { getWorkspace, listWorkspaces, DEFAULT_WS } from '@/lib/workspaces';
import { clampDate } from '@/lib/time';
import { ImmutableWorkspaceError, isInitialised } from '@/db/client';
import { ApprovalError } from '@/lib/actions';

export interface Scope {
  ws: string;
  asOf: string;
  campaignIds?: string[];
}

export class BadRequest extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequest';
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Resolves workspace + as-of date from the query string, defaulting to the
 * workspace default and clamping nothing silently - an out-of-range date is
 * allowed through so the engine can LABEL it rather than hide it.
 */
export function readScope(url: URL): Scope {
  if (!isInitialised()) {
    throw new BadRequest(
      'The database is not initialised. Run: npm run setup (db:reset, import, seed:2027).',
    );
  }
  const wsParam = url.searchParams.get('ws') ?? DEFAULT_WS;
  const known = new Set(listWorkspaces().map((w) => w.ws));
  if (!known.has(wsParam)) {
    throw new BadRequest(`Unknown workspace "${wsParam}". Available: ${[...known].join(', ')}`);
  }
  const w = getWorkspace(wsParam);

  const asOfParam = url.searchParams.get('asOf');
  let asOf = asOfParam ?? w.default_as_of;
  if (!DATE_RE.test(asOf)) throw new BadRequest(`Invalid asOf date "${asOf}". Expected YYYY-MM-DD.`);
  // Guard against absurd dates while still allowing out-of-coverage ones.
  asOf = clampDate(asOf, '2020-01-01', '2035-12-31');

  const campaignsParam = url.searchParams.get('campaigns');
  const campaignIds = campaignsParam
    ? campaignsParam.split(',').map((s) => s.trim()).filter(Boolean)
    : undefined;

  return { ws: wsParam, asOf, campaignIds: campaignIds?.length ? campaignIds : undefined };
}

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: { 'cache-control': 'no-store', ...(init?.headers ?? {}) },
  });
}

/** Turns thrown errors into useful, non-leaky responses. */
export function fail(err: unknown) {
  if (err instanceof BadRequest) {
    return json({ error: err.message, code: 'bad_request' }, { status: 400 });
  }
  if (err instanceof ImmutableWorkspaceError) {
    return json({ error: err.message, code: 'immutable_workspace' }, { status: 409 });
  }
  if (err instanceof ApprovalError) {
    return json({ error: err.message, code: err.code }, { status: 409 });
  }
  const message = err instanceof Error ? err.message : String(err);
  // Never surface a stack trace or an environment value to the browser.
  console.error('[api]', err);
  return json({ error: message, code: 'server_error' }, { status: 500 });
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new BadRequest('Request body must be valid JSON.');
  }
}

export function requireString(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new BadRequest(`"${field}" is required.`);
  return v.trim();
}

export function requireInt(v: unknown, field: string): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) {
    throw new BadRequest(`"${field}" must be a whole number.`);
  }
  return n;
}
