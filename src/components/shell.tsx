'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp, type LayoutMode, type ThemeMode } from '@/components/app-state';
import { Badge, Button, DataClassBadge, Note, Select, cx, fmtDate } from '@/components/ui';
import { Copilot } from '@/components/copilot';

const NAV = [
  { href: '/', label: 'Command Center', icon: '◧', hint: 'Target vs actual, funnel, alerts' },
  { href: '/growth-lab', label: 'Growth Lab', icon: '⌁', hint: 'Campaigns and experiments' },
  { href: '/decision-studio', label: 'Decision Studio', icon: '◎', hint: 'Forecast and budget' },
  { href: '/execution', label: 'Execution Center', icon: '✓', hint: 'Tasks, approvals, audit' },
  { href: '/data', label: 'Data Intelligence', icon: '▤', hint: 'Source, provenance, definitions' },
];

function ScopeControls({ stacked }: { stacked?: boolean }) {
  const { workspaces, ws, setWs, asOf, setAsOf, workspace } = useApp();
  const min = workspace?.historyStart;
  const max = workspace?.historyEnd;
  const outOfRange = !!workspace && (asOf < workspace.historyStart || asOf > workspace.historyEnd);

  return (
    <div className={cx('gap-2', stacked ? 'grid grid-cols-1' : 'flex flex-wrap items-end')}>
      <div className={stacked ? '' : 'min-w-[190px]'}>
        <label htmlFor="ws-select" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-faint">
          Workspace
        </label>
        <Select id="ws-select" value={ws} onChange={(e) => setWs(e.target.value)}>
          {workspaces.map((w) => (
            <option key={w.ws} value={w.ws}>
              {w.label}{w.immutable ? ' (read-only)' : ''}
            </option>
          ))}
        </Select>
      </div>
      <div className={stacked ? '' : 'min-w-[150px]'}>
        <label htmlFor="asof-input" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-faint">
          As of (end of day IST)
        </label>
        <input
          id="asof-input"
          type="date"
          value={asOf}
          min={min}
          max={max}
          onChange={(e) => e.target.value && setAsOf(e.target.value)}
          className={cx(
            'w-full min-h-[38px] rounded-lg border bg-surface px-2.5 py-1.5 text-[13px] text-fg',
            outOfRange && 'border-warn',
          )}
        />
      </div>
      {workspace ? (
        <div className={cx('flex items-center gap-1.5', stacked && 'pt-1')}>
          <DataClassBadge value={workspace.dataClass} />
          {workspace.immutable ? <Badge tone="outline" title="Protected by database triggers">Immutable</Badge> : null}
          {outOfRange ? <Badge tone="warn" title={`Coverage ${workspace.historyStart} to ${workspace.historyEnd}`}>Out of range</Badge> : null}
        </div>
      ) : null}
    </div>
  );
}

function PrefControls() {
  const { layout, setLayout, theme, setTheme } = useApp();
  const seg = (active: boolean) =>
    cx('min-h-[30px] px-2 text-[11px] font-medium transition-colors',
      active ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-surface2 hover:text-fg');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex overflow-hidden rounded-lg border" role="group" aria-label="Layout mode">
        {(['auto', 'desktop', 'mobile'] as LayoutMode[]).map((m) => (
          <button key={m} type="button" onClick={() => setLayout(m)} className={seg(layout === m)}
            aria-pressed={layout === m} title={`Preview the ${m} layout`}>
            {m === 'auto' ? 'Auto' : m === 'desktop' ? 'Desktop' : 'Mobile'}
          </button>
        ))}
      </div>
      <div className="flex overflow-hidden rounded-lg border" role="group" aria-label="Theme">
        {(['system', 'light', 'dark'] as ThemeMode[]).map((t) => (
          <button key={t} type="button" onClick={() => setTheme(t)} className={seg(theme === t)}
            aria-pressed={theme === t} title={`${t} theme`}>
            {t === 'system' ? 'Sys' : t === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
    </div>
  );
}

function NavList({ onNavigate, compact }: { onNavigate?: () => void; compact?: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className={compact ? 'grid grid-cols-1 gap-1' : 'space-y-1'}>
      {NAV.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex min-h-[42px] items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
              active ? 'bg-accent/12 text-accent' : 'text-muted hover:bg-surface2 hover:text-fg',
            )}
          >
            <span aria-hidden className="w-4 text-center text-[13px] opacity-80">{item.icon}</span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const app = useApp();
  const { effectiveLayout, layout, ready, initialised, initMessage, copilotOpen, setCopilotOpen } = app;
  const [drawer, setDrawer] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const pathname = usePathname();

  useEffect(() => { setDrawer(false); }, [pathname]);

  // A desktop preference on a narrow screen scrolls inside a min-width frame
  // rather than clipping controls.
  const forcedDesktopOnNarrow = layout === 'desktop';

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="animate-pulse-soft text-sm text-muted">Loading GrowthOS…</div>
      </div>
    );
  }

  if (!initialised) {
    return (
      <div className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
        <h1 className="text-lg font-semibold">GrowthOS needs its database</h1>
        <Note tone="warn" title="Not initialised">{initMessage}</Note>
        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted">
          <li><code className="font-mono text-xs">npm run db:reset</code> - create the schema</li>
          <li><code className="font-mono text-xs">npm run import</code> - load the source workbook</li>
          <li><code className="font-mono text-xs">npm run seed:2027</code> - generate the 2027 workspace</li>
        </ol>
        <Button variant="primary" onClick={() => app.reload()}>Retry</Button>
      </div>
    );
  }

  const isMobile = effectiveLayout === 'mobile';

  return (
    <div className={cx('min-h-screen', forcedDesktopOnNarrow && 'overflow-x-auto')}>
      <div className={cx('flex min-h-screen flex-col', forcedDesktopOnNarrow && 'min-w-[1100px]')}>
        {/* ------------------------------------------------------- header */}
        <header className="no-print sticky top-0 z-30 border-b bg-surface/95 backdrop-blur">
          <div className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
            {isMobile ? (
              <Button variant="ghost" size="sm" onClick={() => setDrawer(true)} aria-label="Open navigation" aria-expanded={drawer}>
                ☰
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setSidebar((v) => !v)}
                aria-label={sidebar ? 'Collapse sidebar' : 'Expand sidebar'} title="Toggle sidebar">
                ☰
              </Button>
            )}
            <Link href="/" className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent text-[13px] font-bold text-accentFg">G</span>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold leading-tight">GrowthOS</span>
                <span className="hidden text-[10px] leading-tight text-faint sm:block">From insights to action</span>
              </span>
            </Link>

            {!isMobile ? (
              <div className="ml-2 min-w-0 flex-1">
                <ScopeControls />
              </div>
            ) : <div className="flex-1" />}

            <div className="flex shrink-0 items-center gap-2">
              {!isMobile ? <PrefControls /> : null}
              <Button
                variant={copilotOpen ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setCopilotOpen(!copilotOpen)}
                aria-expanded={copilotOpen}
                title="Growth Analyst copilot"
              >
                <span aria-hidden>✦</span>
                <span className="hidden sm:inline">Copilot</span>
                {!app.ai.enabled ? <span className="ml-1 text-[10px] opacity-70">off</span> : null}
              </Button>
            </div>
          </div>

          {isMobile ? (
            <div className="border-t px-3 py-2">
              <ScopeControls stacked />
            </div>
          ) : null}
        </header>

        {/* --------------------------------------------------------- body */}
        <div className="flex min-h-0 flex-1">
          {!isMobile && sidebar ? (
            <aside className="no-print sticky top-[57px] h-[calc(100vh-57px)] w-[216px] shrink-0 overflow-y-auto border-r p-3">
              <NavList />
              <div className="mt-4 border-t pt-3">
                <p className="px-1 text-[10px] leading-relaxed text-faint">{app.workspace?.dataNote}</p>
                <p className="mt-2 px-1 text-[10px] text-faint">
                  Coverage {fmtDate(app.workspace?.historyStart)} – {fmtDate(app.workspace?.historyEnd)}
                </p>
              </div>
            </aside>
          ) : null}

          <main className={cx('min-w-0 flex-1 px-3 py-4 sm:px-4 sm:py-5', isMobile && 'pb-24')}>
            {children}
          </main>

          {!isMobile && copilotOpen ? (
            <aside className="no-print sticky top-[57px] hidden h-[calc(100vh-57px)] w-[400px] shrink-0 border-l xl:block">
              <Copilot variant="dock" />
            </aside>
          ) : null}
        </div>

        {/* ------------------------------------------- mobile bottom nav */}
        {isMobile ? (
          <nav
            aria-label="Primary"
            className="no-print fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 border-t bg-surface/97 backdrop-blur"
          >
            {NAV.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-[9.5px] font-medium leading-tight',
                    active ? 'text-accent' : 'text-faint',
                  )}
                >
                  <span aria-hidden className="text-base">{item.icon}</span>
                  <span className="w-full truncate text-center">{item.label.split(' ')[0]}</span>
                </Link>
              );
            })}
          </nav>
        ) : null}

        {/* ---------------------------------------------- mobile drawer */}
        {drawer ? (
          <div className="no-print fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="absolute inset-0 bg-black/55" onClick={() => setDrawer(false)} />
            <div className="animate-in absolute left-0 top-0 h-full w-[270px] overflow-y-auto border-r bg-surface p-3">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-semibold">Menu</span>
                <Button variant="ghost" size="sm" onClick={() => setDrawer(false)} aria-label="Close navigation">✕</Button>
              </div>
              <NavList onNavigate={() => setDrawer(false)} compact />
              <div className="mt-4 space-y-3 border-t pt-3">
                <PrefControls />
                <p className="text-[10px] leading-relaxed text-faint">{app.workspace?.dataNote}</p>
                <p className="text-[10px] text-faint">
                  Coverage {fmtDate(app.workspace?.historyStart)} – {fmtDate(app.workspace?.historyEnd)}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Copilot as a sheet whenever the dock is not shown (mobile, or a
            desktop layout narrower than the dock breakpoint). */}
        {copilotOpen ? (
          <div className={cx('no-print', !isMobile && 'xl:hidden')}>
            <div className="fixed inset-0 z-40 flex items-end" role="dialog" aria-modal="true" aria-label="Growth Analyst copilot">
              <div className="absolute inset-0 bg-black/55" onClick={() => setCopilotOpen(false)} />
              <div className="animate-in relative flex h-[88vh] w-full flex-col rounded-t-2xl border bg-surface sm:h-[86vh]">
                <Copilot variant="sheet" onClose={() => setCopilotOpen(false)} />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function PageHeader({
  title, subtitle, right,
}: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[19px] font-semibold leading-tight tracking-tight">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-[12px] leading-relaxed text-muted">{subtitle}</p> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}
