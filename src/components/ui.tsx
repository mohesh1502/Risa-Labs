'use client';

import React, { useEffect, useId, useRef, useState } from 'react';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ----------------------------------------------------------------- number fmt

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  return Math.round(n).toLocaleString('en-IN');
}

export function fmtInr(n: number | null | undefined, opts?: { decimals?: number; compact?: boolean }): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  const d = opts?.decimals ?? 0;
  if (opts?.compact && Math.abs(n) >= 100000) {
    return `₹${(n / 100000).toLocaleString('en-IN', { maximumFractionDigits: 2 })}L`;
  }
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

export function fmtPct(n: number | null | undefined, decimals = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  return `${(n * 100).toFixed(decimals)}%`;
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return 'N/A';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return d;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}`;
}

// --------------------------------------------------------------------- atoms

export function Card({
  children, className, as: Tag = 'section', padded = true,
}: {
  children: React.ReactNode; className?: string; as?: 'section' | 'div' | 'article'; padded?: boolean;
}) {
  return (
    <Tag className={cx('rounded-xl border bg-surface', padded && 'p-4 sm:p-5', className)}>
      {children}
    </Tag>
  );
}

export function CardHeader({
  title, subtitle, right, evidence,
}: {
  title: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; evidence?: EvidenceLike;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold leading-tight">
          <span className="truncate">{title}</span>
          {evidence ? <EvidenceButton evidence={evidence} /> : null}
        </h2>
        {subtitle ? <p className="mt-1 text-xs leading-relaxed text-muted">{subtitle}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </div>
  );
}

type BadgeTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'bad' | 'info' | 'outline';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface2 text-muted border-transparent',
  accent: 'bg-accent/12 text-accent border-accent/25',
  ok: 'bg-ok/12 text-ok border-ok/25',
  warn: 'bg-warn/14 text-warn border-warn/30',
  bad: 'bg-bad/12 text-bad border-bad/25',
  info: 'bg-info/12 text-info border-info/25',
  outline: 'bg-transparent text-muted border-line',
};

export function Badge({
  children, tone = 'neutral', className, title,
}: {
  children: React.ReactNode; tone?: BadgeTone; className?: string; title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        BADGE_TONES[tone], className,
      )}
    >
      {children}
    </span>
  );
}

/** actual | simulated | forecast - shown next to every figure that needs it. */
export function DataClassBadge({ value, className }: { value: string; className?: string }) {
  const map: Record<string, { tone: BadgeTone; label: string; title: string }> = {
    actual: { tone: 'ok', label: 'Actual', title: 'Measured in the source records.' },
    simulated: { tone: 'info', label: 'Simulated', title: 'Synthetic data generated reproducibly. Nothing here was observed.' },
    forecast: { tone: 'warn', label: 'Forecast', title: 'Computed from stated assumptions about the future.' },
  };
  const m = map[value] ?? { tone: 'neutral' as BadgeTone, label: value, title: '' };
  return <Badge tone={m.tone} title={m.title} className={className}>{m.label}</Badge>;
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accentFg hover:opacity-90 border-transparent',
  secondary: 'bg-surface2 text-fg hover:bg-line/60 border-line',
  ghost: 'bg-transparent text-muted hover:bg-surface2 hover:text-fg border-transparent',
  danger: 'bg-bad/12 text-bad hover:bg-bad/20 border-bad/30',
  subtle: 'bg-transparent text-accent hover:bg-accent/10 border-transparent',
};

export function Button({
  children, variant = 'secondary', size = 'md', className, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex select-none items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'min-h-[32px] px-2.5 text-xs' : 'min-h-[38px] px-3 text-[13px]',
        BUTTON_VARIANTS[variant], className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ------------------------------------------------------------------- fields

export function Field({
  label, hint, children, className, htmlFor,
}: {
  label: string; hint?: string; children: React.ReactNode; className?: string; htmlFor?: string;
}) {
  return (
    <label className={cx('block', className)} htmlFor={htmlFor}>
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-faint">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] leading-snug text-faint">{hint}</span> : null}
    </label>
  );
}

const CONTROL =
  'w-full min-h-[38px] rounded-lg border bg-surface px-2.5 py-1.5 text-[13px] text-fg ' +
  'placeholder:text-faint disabled:opacity-60';

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(CONTROL, props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(CONTROL, 'min-h-[76px] resize-y leading-relaxed', props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(CONTROL, 'pr-8', props.className)} />;
}

// -------------------------------------------------------------------- stats

export function Stat({
  label, value, sub, target, tone, badge, evidence, className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  target?: React.ReactNode;
  tone?: 'ok' | 'warn' | 'bad' | 'neutral';
  badge?: React.ReactNode;
  evidence?: EvidenceLike;
  className?: string;
}) {
  const toneClass = tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : tone === 'bad' ? 'text-bad' : 'text-fg';
  return (
    <div className={cx('rounded-xl border bg-surface p-3.5', className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase leading-tight tracking-wide text-faint">{label}</span>
        <div className="flex shrink-0 items-center gap-1">
          {badge}
          {evidence ? <EvidenceButton evidence={evidence} /> : null}
        </div>
      </div>
      <div className={cx('nums mt-2 text-[26px] font-semibold leading-none tracking-tight', toneClass)}>{value}</div>
      {target ? <div className="nums mt-1.5 text-[11px] text-muted">{target}</div> : null}
      {sub ? <div className="mt-1 text-[11px] leading-snug text-faint">{sub}</div> : null}
    </div>
  );
}

/** A thin target-vs-actual bar. */
export function Meter({
  value, target, tone = 'accent', label,
}: {
  value: number; target: number | null | undefined; tone?: 'accent' | 'ok' | 'warn' | 'bad'; label?: string;
}) {
  const pct = target && target > 0 ? Math.min(100, (value / target) * 100) : 0;
  const barTone = tone === 'ok' ? 'bg-ok' : tone === 'warn' ? 'bg-warn' : tone === 'bad' ? 'bg-bad' : 'bg-accent';
  return (
    <div>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface2"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? 'progress to target'}
      >
        <div className={cx('h-full rounded-full transition-all', barTone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- table

export function TableWrap({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cx('-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0', className)}>
      <table className="w-full min-w-[640px] border-collapse text-[13px]">{children}</table>
    </div>
  );
}

export function Th({
  children, align = 'left', className, title,
}: { children?: React.ReactNode; align?: 'left' | 'right' | 'center'; className?: string; title?: string }) {
  return (
    <th
      title={title}
      scope="col"
      className={cx(
        'sticky top-0 z-[1] whitespace-nowrap border-b bg-surface px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-faint',
        align === 'right' && 'text-right', align === 'center' && 'text-center', align === 'left' && 'text-left',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children, align = 'left', className, nums, colSpan, title,
}: {
  children?: React.ReactNode; align?: 'left' | 'right' | 'center'; className?: string; nums?: boolean; colSpan?: number; title?: string;
}) {
  return (
    <td
      colSpan={colSpan}
      title={title}
      className={cx(
        'border-b border-line/60 px-2.5 py-2 align-top',
        align === 'right' && 'text-right', align === 'center' && 'text-center',
        nums && 'nums', className,
      )}
    >
      {children}
    </td>
  );
}

// ----------------------------------------------------------------- evidence

export interface EvidenceLike {
  metric?: string;
  tables?: string[];
  filters?: string[];
  formula?: string;
  notes?: string[];
}

/** The "where did this number come from" affordance, on every metric. */
export function EvidenceButton({ evidence, label }: { evidence: EvidenceLike; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative inline-flex" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        title="Show the source, filters and formula behind this"
        className="flex h-5 w-5 items-center justify-center rounded-full border border-line text-[10px] font-bold text-faint transition-colors hover:border-accent hover:text-accent"
      >
        {label ?? 'i'}
        <span className="sr-only">Evidence for {evidence.metric ?? 'this metric'}</span>
      </button>
      {open ? (
        <div
          id={id}
          role="dialog"
          aria-label={`Evidence for ${evidence.metric ?? 'this metric'}`}
          className="animate-in absolute right-0 top-7 z-30 w-[min(92vw,26rem)] rounded-xl border bg-surface p-3.5 text-[12px] shadow-xl"
        >
          {evidence.metric ? <p className="mb-2 font-semibold text-fg">{evidence.metric}</p> : null}
          {evidence.formula ? (
            <div className="mb-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Calculation</p>
              <code className="mt-0.5 block whitespace-pre-wrap break-words rounded bg-surface2 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-fg">
                {evidence.formula}
              </code>
            </div>
          ) : null}
          {evidence.tables?.length ? (
            <div className="mb-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Source tables</p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">{evidence.tables.join(', ')}</p>
            </div>
          ) : null}
          {evidence.filters?.length ? (
            <div className="mb-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Filters</p>
              <ul className="mt-0.5 space-y-0.5 font-mono text-[11px] text-muted">
                {evidence.filters.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
          ) : null}
          {evidence.notes?.length ? (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Notes</p>
              <ul className="mt-0.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-muted">
                {evidence.notes.map((n) => <li key={n}>{n}</li>)}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ states

export function Loading({ label = 'Loading', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="animate-pulse-soft h-4 rounded bg-surface2" style={{ width: `${90 - i * 14}%` }} />
      ))}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed p-6 text-center">
      <p className="text-[13px] font-medium text-fg">{title}</p>
      {hint ? <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">{hint}</p> : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorBox({ title = 'Something went wrong', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-bad/30 bg-bad/8 p-4">
      <p className="text-[13px] font-semibold text-bad">{title}</p>
      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">{message}</p>
      {onRetry ? <Button size="sm" className="mt-3" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

export function Note({
  children, tone = 'info', title,
}: { children: React.ReactNode; tone?: 'info' | 'warn' | 'bad' | 'ok' | 'neutral'; title?: string }) {
  const tones = {
    info: 'border-info/30 bg-info/8 text-info',
    warn: 'border-warn/35 bg-warn/8 text-warn',
    bad: 'border-bad/30 bg-bad/8 text-bad',
    ok: 'border-ok/30 bg-ok/8 text-ok',
    neutral: 'border-line bg-surface2 text-muted',
  } as const;
  return (
    <div className={cx('rounded-lg border p-3 text-[12px] leading-relaxed', tones[tone])}>
      {title ? <p className="mb-1 font-semibold">{title}</p> : null}
      <div className={tone === 'neutral' ? '' : 'text-fg/85'}>{children}</div>
    </div>
  );
}

// -------------------------------------------------------------------- modal

export function Modal({
  open, onClose, title, children, footer, wide,
}: {
  open: boolean; onClose: () => void; title: string;
  children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div
        className={cx(
          'animate-in relative flex max-h-[92vh] w-full flex-col rounded-t-2xl border bg-surface shadow-2xl sm:rounded-2xl',
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">✕</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 border-t px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------- tabs

export function Tabs<T extends string>({
  tabs, value, onChange, className,
}: {
  tabs: { key: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cx('-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5', className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          type="button"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cx(
            'min-h-[34px] whitespace-nowrap rounded-lg border px-3 text-[12px] font-medium transition-colors',
            value === t.key
              ? 'border-accent/30 bg-accent/12 text-accent'
              : 'border-transparent text-muted hover:bg-surface2 hover:text-fg',
          )}
        >
          {t.label}
          {t.count !== undefined ? <span className="nums ml-1.5 text-faint">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function SectionTitle({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-3">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-faint">{children}</h3>
      {hint ? <p className="mt-1 text-[11px] text-faint">{hint}</p> : null}
    </div>
  );
}

export function KeyValue({ items }: { items: { k: string; v: React.ReactNode; title?: string }[] }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-[12px] sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.k} className="min-w-0" title={i.title}>
          <dt className="text-[10px] font-semibold uppercase tracking-wide text-faint">{i.k}</dt>
          <dd className="nums mt-0.5 break-words text-fg">{i.v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Decision band pill used by budget and experiment views. */
export function BandBadge({ band }: { band: string }) {
  const map: Record<string, { tone: BadgeTone; label: string }> = {
    scale: { tone: 'ok', label: 'Scale' },
    modify: { tone: 'warn', label: 'Modify' },
    pause: { tone: 'bad', label: 'Pause' },
    stop: { tone: 'bad', label: 'Stop' },
    no_threshold: { tone: 'outline', label: 'No threshold' },
    no_data: { tone: 'outline', label: 'No data' },
    pending: { tone: 'info', label: 'Pending' },
  };
  const m = map[band] ?? { tone: 'neutral' as BadgeTone, label: band };
  return <Badge tone={m.tone}>{m.label}</Badge>;
}
