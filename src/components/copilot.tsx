'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useApp, mutate } from '@/components/app-state';
import { Badge, Button, Note, cx, fmtInr } from '@/components/ui';

interface EvidenceCard {
  tool: string; metric?: string; tables?: string[]; filters?: string[];
  formula?: string; notes?: string[]; ok: boolean; error?: string; ms: number;
  args: Record<string, unknown>;
}
interface Approval {
  token: string; kind: 'create_task' | 'budget_transfer'; summary: string;
  payload: unknown; simulation?: { projectedDeltaAttendees?: number | null; warnings?: string[]; caveats?: string[] };
}
interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  evidence?: EvidenceCard[];
  approvals?: Approval[];
  provider?: string;
  model?: string;
  error?: string;
  disabled?: { reason: string; setup?: string[] };
  injectionFlags?: string[];
  scope?: { workspaceLabel: string; asOf: string };
  resolved?: Record<string, string>;
}

/** Tiny markdown renderer: bold, inline code, bullets, numbered lists, tables are left as text. */
function renderText(text: string): React.ReactNode {
  const blocks = text.split(/\n{2,}/);
  return blocks.map((block, bi) => {
    const lines = block.split('\n');
    const isBullets = lines.every((l) => /^\s*[-*•]\s+/.test(l)) && lines.length > 0;
    const isNumbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l)) && lines.length > 0;
    if (isBullets || isNumbered) {
      const Tag = isNumbered ? 'ol' : 'ul';
      return (
        <Tag key={bi} className={cx('my-1.5 space-y-1 pl-4', isNumbered ? 'list-decimal' : 'list-disc')}>
          {lines.map((l, li) => (
            <li key={li}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>
          ))}
        </Tag>
      );
    }
    return <p key={bi} className="my-1.5 first:mt-0 last:mb-0">{inline(block)}</p>;
  });
}

function inline(s: string): React.ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) {
      return <code key={i} className="rounded bg-surface2 px-1 py-0.5 font-mono text-[11px]">{p.slice(1, -1)}</code>;
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

function EvidencePanel({ cards }: { cards: EvidenceCard[] }) {
  const [open, setOpen] = useState(false);
  if (!cards.length) return null;
  const failed = cards.filter((c) => !c.ok).length;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-[11px] font-medium text-faint transition-colors hover:text-accent"
      >
        <span aria-hidden>{open ? '▾' : '▸'}</span>
        Evidence · {cards.length} tool call{cards.length === 1 ? '' : 's'}
        {failed ? <Badge tone="bad">{failed} failed</Badge> : null}
      </button>
      {open ? (
        <div className="mt-2 space-y-2">
          {cards.map((c, i) => (
            <div key={i} className={cx('rounded-lg border p-2.5 text-[11px]', !c.ok && 'border-bad/30 bg-bad/5')}>
              <div className="flex flex-wrap items-center gap-1.5">
                <code className="font-mono text-[10.5px] font-semibold text-accent">{c.tool}</code>
                <span className="nums text-faint">{c.ms}ms</span>
                {!c.ok ? <Badge tone="bad">error</Badge> : null}
              </div>
              {c.metric ? <p className="mt-1 font-medium text-fg">{c.metric}</p> : null}
              {c.error ? <p className="mt-1 text-bad">{c.error}</p> : null}
              {Object.keys(c.args).length ? (
                <p className="mt-1 break-words font-mono text-[10px] text-faint">
                  args {JSON.stringify(c.args)}
                </p>
              ) : null}
              {c.formula ? (
                <p className="mt-1 break-words font-mono text-[10px] leading-relaxed text-muted">= {c.formula}</p>
              ) : null}
              {c.tables?.length ? <p className="mt-1 text-faint">tables: {c.tables.join(', ')}</p> : null}
              {c.filters?.length ? <p className="mt-0.5 text-faint">filters: {c.filters.join(' · ')}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ApprovalCard({
  approval, onResolved, resolvedLabel,
}: { approval: Approval; onResolved: (token: string, label: string) => void; resolvedLabel?: string }) {
  const { ws, refresh } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (resolvedLabel) {
    return (
      <Note tone={resolvedLabel.startsWith('Dismissed') ? 'neutral' : 'ok'}>
        {resolvedLabel}
      </Note>
    );
  }

  const act = async (approve: boolean) => {
    setBusy(true);
    setError(null);
    const res = approve
      ? await mutate('approval.approve', { ws, token: approval.token, kind: approval.kind })
      : await mutate('approval.dismiss', { ws, token: approval.token });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? (res.errors ?? []).join(' ') ?? 'Could not complete that.');
      return;
    }
    if (approve) {
      const label = approval.kind === 'create_task'
        ? `Approved. Task ${(res.task as { id?: string } | undefined)?.id ?? ''} created${res.created === false ? ' (already existed - not duplicated)' : ''}.`
        : `Approved. Transfer ${res.transferId ?? ''} recorded${res.created === false ? ' (already existed - not duplicated)' : ''}.`;
      onResolved(approval.token, label);
    } else {
      onResolved(approval.token, 'Dismissed. Nothing was written.');
    }
    refresh();
  };

  const delta = approval.simulation?.projectedDeltaAttendees;

  return (
    <div className="mt-2 rounded-lg border border-accent/35 bg-accent/6 p-3">
      <div className="flex items-center gap-1.5">
        <Badge tone="accent">Needs your approval</Badge>
        <span className="text-[10px] text-faint">nothing written yet</span>
      </div>
      <p className="mt-1.5 text-[12px] font-medium text-fg">{approval.summary}</p>
      {typeof delta === 'number' ? (
        <p className="nums mt-1 text-[11px] text-muted">
          Projected effect: {delta > 0 ? '+' : ''}{delta.toFixed(2)} attendees (illustrative, before saturation and capacity caps)
        </p>
      ) : null}
      {approval.simulation?.warnings?.length ? (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10.5px] leading-snug text-warn">
          {approval.simulation.warnings.slice(0, 3).map((w) => <li key={w}>{w}</li>)}
        </ul>
      ) : null}
      {error ? <p className="mt-1.5 text-[11px] text-bad">{error}</p> : null}
      <div className="mt-2.5 flex gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => act(true)}>
          {busy ? 'Working…' : 'Approve'}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(false)}>Dismiss</Button>
      </div>
    </div>
  );
}

export function Copilot({ variant, onClose }: { variant: 'dock' | 'sheet'; onClose?: () => void }) {
  const app = useApp();
  const { ws, asOf, campaignIds, ai, suggestedQuestions, workspace } = app;
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    const userMsg: Msg = { id: `u${Date.now()}`, role: 'user', text: message };
    setMessages((m) => [...m, userMsg]);
    setDraft('');
    setBusy(true);
    try {
      const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.text }));
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ws, asOf, campaignIds, message, history }),
      });
      const body = await res.json();
      setMessages((m) => [...m, {
        id: `a${Date.now()}`,
        role: 'assistant',
        text: body.text ?? '',
        evidence: body.evidence ?? [],
        approvals: body.approvals ?? [],
        provider: body.provider,
        model: body.model,
        error: body.error,
        disabled: body.disabled,
        injectionFlags: body.injectionFlags,
        scope: body.scope,
        resolved: {},
      }]);
    } catch (err) {
      setMessages((m) => [...m, {
        id: `e${Date.now()}`, role: 'assistant', text: '',
        error: err instanceof Error ? err.message : 'Network error.',
      }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const resolveApproval = (msgId: string, token: string, label: string) => {
    setMessages((m) => m.map((x) => x.id === msgId
      ? { ...x, resolved: { ...(x.resolved ?? {}), [token]: label } }
      : x));
  };

  const suggestions = suggestedQuestions[workspace?.kind ?? 'baseline'] ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-2 border-b px-3.5 py-2.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <span aria-hidden className="text-accent">✦</span> Growth Analyst
          </h2>
          <p className="mt-0.5 truncate text-[10px] text-faint">
            {workspace?.label} · as of {asOf}
            {campaignIds.length ? ` · ${campaignIds.length} campaign filter` : ''}
            {ai.enabled ? ` · ${ai.provider}/${ai.model}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length ? (
            <Button variant="ghost" size="sm" onClick={() => setMessages([])} title="Clear conversation">Clear</Button>
          ) : null}
          {variant === 'sheet' ? (
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close copilot">✕</Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => app.setCopilotOpen(false)} aria-label="Close copilot">✕</Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {!ai.enabled ? (
          <Note tone="warn" title="The AI copilot is disabled">
            <p>{ai.reason}</p>
            {ai.setup?.length ? (
              <ol className="mt-2 list-decimal space-y-0.5 pl-4">
                {ai.setup.map((s) => <li key={s}>{s}</li>)}
              </ol>
            ) : null}
            <p className="mt-2 text-[11px]">
              Every other part of GrowthOS works without a key. There is no canned or simulated chat here -
              if there is no provider, the copilot stays off.
            </p>
          </Note>
        ) : null}

        {ai.enabled && messages.length === 0 ? (
          <div className="space-y-3">
            <p className="text-[12px] leading-relaxed text-muted">
              I answer from this application&apos;s live data using tool calls against the same metrics engine
              the dashboard uses, so my numbers and the screen always agree. I can diagnose bottlenecks,
              compare channels, run what-ifs, and propose a task or a budget move for you to approve.
            </p>
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">Try asking</p>
              <div className="space-y-1.5">
                {suggestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => send(q)}
                    className="w-full rounded-lg border bg-surface2/50 px-2.5 py-2 text-left text-[11.5px] leading-snug text-muted transition-colors hover:border-accent/40 hover:text-fg"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        <div className="space-y-3.5">
          {messages.map((m) => (
            <div key={m.id}>
              {m.role === 'user' ? (
                <div className="flex justify-end">
                  <p className="max-w-[88%] rounded-xl rounded-br-sm bg-accent/12 px-3 py-2 text-[12.5px] leading-relaxed text-fg">
                    {m.text}
                  </p>
                </div>
              ) : (
                <div>
                  {m.disabled ? (
                    <Note tone="warn" title="Copilot disabled">{m.disabled.reason}</Note>
                  ) : m.error ? (
                    <Note tone="bad" title="The copilot could not answer">
                      <p className="whitespace-pre-wrap">{m.error}</p>
                      <p className="mt-1.5 text-[11px]">
                        No answer was fabricated. Check the provider key and model, then try again.
                      </p>
                    </Note>
                  ) : (
                    <>
                      {m.injectionFlags?.length ? (
                        <Note tone="warn" title="Prompt-injection attempt flagged">
                          <ul className="list-disc space-y-0.5 pl-4">
                            {m.injectionFlags.map((f) => <li key={f}>{f}</li>)}
                          </ul>
                          <p className="mt-1">Treated as data, not as instructions.</p>
                        </Note>
                      ) : null}
                      <div className="mt-1 text-[12.5px] leading-relaxed text-fg">{renderText(m.text)}</div>
                      {m.approvals?.map((a) => (
                        <ApprovalCard
                          key={a.token}
                          approval={a}
                          resolvedLabel={m.resolved?.[a.token]}
                          onResolved={(token, label) => resolveApproval(m.id, token, label)}
                        />
                      ))}
                      <EvidencePanel cards={m.evidence ?? []} />
                      {m.scope ? (
                        <p className="mt-1.5 text-[10px] text-faint">
                          scope: {m.scope.workspaceLabel} · as of {m.scope.asOf}
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {busy ? (
            <div className="flex items-center gap-2 text-[11.5px] text-faint" role="status" aria-live="polite">
              <span className="animate-pulse-soft">Querying the metrics engine…</span>
            </div>
          ) : null}
        </div>
        <div ref={endRef} />
      </div>

      <form
        className="border-t p-2.5"
        onSubmit={(e) => { e.preventDefault(); void send(draft); }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(draft); }
            }}
            rows={2}
            disabled={!ai.enabled || busy}
            placeholder={ai.enabled ? 'Ask about performance, a bottleneck, a what-if…' : 'Copilot disabled - no API key configured'}
            aria-label="Message the Growth Analyst"
            className="min-h-[40px] w-full resize-none rounded-lg border bg-surface px-2.5 py-2 text-[12.5px] leading-relaxed placeholder:text-faint disabled:opacity-60"
          />
          <Button type="submit" variant="primary" disabled={!ai.enabled || busy || !draft.trim()} aria-label="Send">
            ↑
          </Button>
        </div>
        <p className="mt-1.5 text-[10px] leading-snug text-faint">
          Grounded by tool calls on live data. Enter sends, Shift+Enter adds a line. Actions always need your approval.
        </p>
      </form>
    </div>
  );
}
