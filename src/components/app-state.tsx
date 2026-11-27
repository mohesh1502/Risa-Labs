'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type LayoutMode = 'auto' | 'desktop' | 'mobile';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface WorkspaceInfo {
  ws: string; label: string; kind: 'baseline' | 'sandbox' | 'plan';
  dataClass: string; dataNote: string; eventName: string;
  historyStart: string; historyEnd: string; eventStartsAt: string; eventEndsAt: string;
  defaultAsOf: string; immutable: boolean; resettable: boolean; currency: string;
  timezone: string; seededFrom: string | null;
}

export interface AppStateValue {
  ready: boolean;
  initialised: boolean;
  initMessage?: string;
  workspaces: WorkspaceInfo[];
  workspace?: WorkspaceInfo;
  ws: string;
  asOf: string;
  campaignIds: string[];
  ai: { enabled: boolean; provider: string | null; model: string | null; reason?: string; setup?: string[] };
  suggestedQuestions: Record<string, string[]>;
  baseline: { protected: boolean; detail: string; dbTriggersLocked: boolean };
  source: { sha256: string | null; file: string | null; importedAt: string | null };
  layout: LayoutMode;
  effectiveLayout: 'desktop' | 'mobile';
  theme: ThemeMode;
  copilotOpen: boolean;
  setWs: (ws: string) => void;
  setAsOf: (d: string) => void;
  setCampaignIds: (ids: string[]) => void;
  setLayout: (m: LayoutMode) => void;
  setTheme: (t: ThemeMode) => void;
  setCopilotOpen: (v: boolean) => void;
  /** Bumped whenever data is mutated, so pages refetch. */
  revision: number;
  refresh: () => void;
  reload: () => void;
}

const Ctx = createContext<AppStateValue | null>(null);
const LS = 'growthos.prefs.v1';

interface Prefs { ws?: string; asOf?: string; layout?: LayoutMode; theme?: ThemeMode; copilotOpen?: boolean }

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(LS);
    return raw ? (JSON.parse(raw) as Prefs) : {};
  } catch { return {}; }
}

function writePrefs(p: Prefs) {
  try { localStorage.setItem(LS, JSON.stringify(p)); } catch { /* private mode */ }
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [initialised, setInitialised] = useState(true);
  const [initMessage, setInitMessage] = useState<string | undefined>();
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [ws, setWsState] = useState('baseline_2025');
  const [asOf, setAsOfState] = useState('2025-04-20');
  const [campaignIds, setCampaignIds] = useState<string[]>([]);
  const [ai, setAi] = useState<AppStateValue['ai']>({ enabled: false, provider: null, model: null });
  const [suggestedQuestions, setSuggested] = useState<Record<string, string[]>>({});
  const [baseline, setBaseline] = useState({ protected: true, detail: '', dbTriggersLocked: true });
  const [source, setSource] = useState<AppStateValue['source']>({ sha256: null, file: null, importedAt: null });
  const [layout, setLayoutState] = useState<LayoutMode>('auto');
  const [theme, setThemeState] = useState<ThemeMode>('system');
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [revision, setRevision] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  // Preferences (before first paint of interactive bits).
  useEffect(() => {
    const p = readPrefs();
    if (p.layout) setLayoutState(p.layout);
    if (p.theme) setThemeState(p.theme);
    if (typeof p.copilotOpen === 'boolean') setCopilotOpen(p.copilotOpen);
  }, []);

  // Viewport watch for layout "auto".
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const apply = () => setNarrow(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  // Theme application, kept in sync with the no-flash boot script.
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);

  // Load server state.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/state', { cache: 'no-store' });
        const data = await res.json();
        if (cancelled) return;
        if (!data.initialised) {
          setInitialised(false);
          setInitMessage(data.message);
          setReady(true);
          return;
        }
        setInitialised(true);
        setWorkspaces(data.workspaces);
        setAi(data.ai);
        setSuggested(data.suggestedQuestions ?? {});
        setBaseline(data.baseline);
        setSource(data.source);

        const prefs = readPrefs();
        const url = new URL(window.location.href);
        const qWs = url.searchParams.get('ws');
        const qAsOf = url.searchParams.get('asOf');
        const known: WorkspaceInfo[] = data.workspaces;
        const chosen = known.find((w) => w.ws === (qWs ?? prefs.ws)) ?? known[0];
        setWsState(chosen.ws);
        const date = qAsOf ?? (prefs.ws === chosen.ws ? prefs.asOf : undefined) ?? chosen.defaultAsOf;
        setAsOfState(date);
        setReady(true);
      } catch (err) {
        if (cancelled) return;
        setInitialised(false);
        setInitMessage(err instanceof Error ? err.message : 'Could not reach the server.');
        setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [reloadKey]);

  const persist = useCallback((patch: Prefs) => {
    writePrefs({ ...readPrefs(), ...patch });
  }, []);

  const setWs = useCallback((next: string) => {
    setWsState(next);
    setCampaignIds([]);
    const w = workspaces.find((x) => x.ws === next);
    // A date from another workspace is usually meaningless here; fall back to its default.
    setAsOfState((cur) => {
      if (!w) return cur;
      if (cur >= w.historyStart && cur <= w.historyEnd) return cur;
      return w.defaultAsOf;
    });
    persist({ ws: next });
  }, [workspaces, persist]);

  const setAsOf = useCallback((d: string) => {
    setAsOfState(d);
    persist({ ws, asOf: d });
  }, [ws, persist]);

  const setLayout = useCallback((m: LayoutMode) => { setLayoutState(m); persist({ layout: m }); }, [persist]);
  const setTheme = useCallback((t: ThemeMode) => { setThemeState(t); persist({ theme: t }); }, [persist]);
  const setCopilot = useCallback((v: boolean) => { setCopilotOpen(v); persist({ copilotOpen: v }); }, [persist]);

  // Keep the URL shareable without remounting the tree.
  useEffect(() => {
    if (!ready || !initialised) return;
    const url = new URL(window.location.href);
    url.searchParams.set('ws', ws);
    url.searchParams.set('asOf', asOf);
    window.history.replaceState(null, '', url.toString());
  }, [ws, asOf, ready, initialised]);

  const effectiveLayout: 'desktop' | 'mobile' =
    layout === 'auto' ? (narrow ? 'mobile' : 'desktop') : layout;

  const value = useMemo<AppStateValue>(() => ({
    ready, initialised, initMessage, workspaces,
    workspace: workspaces.find((w) => w.ws === ws),
    ws, asOf, campaignIds, ai, suggestedQuestions, baseline, source,
    layout, effectiveLayout, theme, copilotOpen,
    setWs, setAsOf, setCampaignIds, setLayout, setTheme, setCopilotOpen: setCopilot,
    revision,
    refresh: () => setRevision((r) => r + 1),
    reload: () => setReloadKey((k) => k + 1),
  }), [
    ready, initialised, initMessage, workspaces, ws, asOf, campaignIds, ai, suggestedQuestions,
    baseline, source, layout, effectiveLayout, theme, copilotOpen, revision,
    setWs, setAsOf, setLayout, setTheme, setCopilot,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppStateValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppStateProvider');
  return v;
}

/** Fetch helper bound to the current scope; refetches on scope or revision change. */
export function useScoped<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
  deps: unknown[] = [],
): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const { ws, asOf, campaignIds, ready, initialised, revision } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(params);

  useEffect(() => {
    if (!ready || !initialised) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const url = new URL(path, window.location.origin);
    url.searchParams.set('ws', ws);
    url.searchParams.set('asOf', asOf);
    if (campaignIds.length) url.searchParams.set('campaigns', campaignIds.join(','));
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    fetch(url.toString(), { cache: 'no-store' })
      .then(async (res) => {
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok) setError(body?.error ?? `Request failed (${res.status})`);
        else setData(body as T);
      })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, ws, asOf, campaignIds.join(','), ready, initialised, revision, tick, ...deps]);

  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}

/** POST to /api/mutate and refresh every dependent view. */
export async function mutate(
  action: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; errors?: string[]; error?: string; [k: string]: unknown }> {
  const res = await fetch('/api/mutate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, errors: body.errors, error: body.error ?? `Request failed (${res.status})` };
  }
  return { ok: true, ...body };
}
