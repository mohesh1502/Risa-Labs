'use client';

import React, { useState } from 'react';
import { useApp, useScoped, mutate } from '@/components/app-state';
import { PageHeader } from '@/components/shell';
import {
  Badge, Button, Card, CardHeader, DataClassBadge, Empty, ErrorBox, Field, Input, KeyValue,
  Loading, Note, Select, SectionTitle, Tabs, TableWrap, Td, Th, cx, fmtInt, fmtDate,
} from '@/components/ui';
import { CompareBars } from '@/components/charts';
import type { CheckinQuality } from '@/lib/metrics/engine';

interface ProvenanceInner {
  workspace: { ws: string; label: string; kind: string; dataClass: string; dataNote: string; coverage: string; immutable: boolean; seededFrom: string | null };
  importRuns: { sheet: string; target_table: string; rows_raw: number; rows_blank: number; rows_loaded: number; duplicate_ids: number; conflicting_ids: number; source_file: string; source_sha256: string; source_bytes: number; finished_at: string; importer_version: string }[];
  dataQuality: { table_name: string; issue_type: string; id_value: string | null; severity: string; detail: string; detected_at: string }[];
  rowCounts: { table: string; rows: number }[];
  fieldGuide: { source_table: string; field: string; data_type: string; meaning: string }[];
  readme: { topic: string; description: string }[];
  assumptions: { key: string; scope: string; statement: string; value?: string; basis: string; evidence_class: string; confidence: string; source_url?: string }[];
  unavailableFields: Record<string, string>;
}
interface Provenance { provenance: ProvenanceInner }
interface SourceInner {
  table: string; columns: string[]; rows: Record<string, unknown>[];
  total: number; limit: number; offset: number; search: string; available: string[];
  error?: string;
}
interface SourceView { source: SourceInner }
interface DrilldownView {
  drilldown: { dimension: string; rows: { key: string; label: string; count: number; distinctPeople?: number }[]; evidence: { metric: string; tables: string[]; filters: string[]; formula: string; notes?: string[] } };
  drilldownDimensions: { key: string; label: string }[];
}

const EVIDENCE_TONES: Record<string, 'ok' | 'info' | 'warn' | 'bad' | 'neutral'> = {
  source_data: 'ok',
  derived_from_source: 'ok',
  planning_assumption: 'warn',
  vendor_guidance: 'bad',
  community_anecdote: 'bad',
  institutional_report: 'info',
};

export default function DataIntelligence() {
  const app = useApp();
  const [tab, setTab] = useState<'tables' | 'provenance' | 'definitions' | 'assumptions' | 'edit'>('tables');
  const [table, setTable] = useState('people');
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [dimension, setDimension] = useState('campaign');

  const prov = useScoped<Provenance>('/api/view', { parts: 'provenance' });
  const src = useScoped<SourceView>('/api/view', { parts: 'source', table, limit: 25, offset, search: search || undefined });
  const dd = useScoped<DrilldownView>('/api/view', { parts: 'drilldown', dimension });
  const q = useScoped<{ quality: CheckinQuality }>('/api/metrics', { parts: 'quality' });

  const p = prov.data?.provenance;
  const readOnly = !!app.workspace?.immutable;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Intelligence"
        subtitle="Where every number comes from: raw records, import provenance, metric definitions, the assumption register and the fields this dataset does not have."
        right={<><DataClassBadge value={app.workspace?.dataClass ?? 'actual'} />{readOnly ? <Badge tone="outline">Immutable</Badge> : null}</>}
      />

      <Tabs
        tabs={[
          { key: 'tables', label: 'Records' },
          { key: 'provenance', label: 'Import & quality' },
          { key: 'definitions', label: 'Definitions' },
          { key: 'assumptions', label: 'Assumptions', count: p?.assumptions.length },
          { key: 'edit', label: 'Edit data' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {/* ---------------------------------------------------- records */}
      {tab === 'tables' ? (
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Source records"
              subtitle="Stable IDs are shown so any figure can be traced to its rows. Aggregates are the default elsewhere in the product; this is the raw view."
              right={
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Table" className="w-[190px]">
                    <Select value={table} onChange={(e) => { setTable(e.target.value); setOffset(0); }}>
                      {(src.data?.source?.available ?? ['people']).map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Search" className="w-[190px]">
                    <Input value={search} placeholder="ID, name, status…"
                      onChange={(e) => { setSearch(e.target.value); setOffset(0); }} />
                  </Field>
                </div>
              }
            />
            {src.error ? <ErrorBox message={src.error} onRetry={src.reload} />
              : !src.data?.source ? <Loading rows={6} />
                : src.data.source.error ? <Note tone="bad">{src.data.source.error}</Note>
                  : (
                    <>
                      <p className="mb-2 nums text-[11px] text-faint">
                        {fmtInt(src.data.source.total)} rows match · showing {src.data.source.offset + 1}–
                        {Math.min(src.data.source.offset + src.data.source.limit, src.data.source.total)}
                      </p>
                      <TableWrap>
                        <thead>
                          <tr>{src.data.source.columns.map((c) => <Th key={c}>{c}</Th>)}</tr>
                        </thead>
                        <tbody>
                          {src.data.source.rows.map((r, i) => (
                            <tr key={i} className="hover:bg-surface2/40">
                              {src.data!.source.columns.map((c) => (
                                <Td key={c} nums={typeof r[c] === 'number'}>
                                  <span className="block max-w-[260px] truncate" title={String(r[c] ?? '')}>
                                    {r[c] === null || r[c] === undefined
                                      ? <span className="text-faint">null</span>
                                      : String(r[c])}
                                  </span>
                                </Td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </TableWrap>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>
                          ← Previous
                        </Button>
                        <Button size="sm" disabled={offset + 25 >= src.data.source.total}
                          onClick={() => setOffset(offset + 25)}>
                          Next →
                        </Button>
                      </div>
                    </>
                  )}
          </Card>

          <Card>
            <CardHeader
              title="Aggregate drilldown"
              subtitle="Whitelisted dimensions only - there is no free-form SQL path from the UI or the copilot. Person names are never returned here."
              evidence={dd.data?.drilldown.evidence}
              right={
                <Field label="Dimension" className="w-[210px]">
                  <Select value={dimension} onChange={(e) => setDimension(e.target.value)}>
                    {(dd.data?.drilldownDimensions ?? []).map((d) => (
                      <option key={d.key} value={d.key}>{d.label}</option>
                    ))}
                  </Select>
                </Field>
              }
            />
            {!dd.data ? <Loading rows={4} /> : (
              <>
                <TableWrap>
                  <thead>
                    <tr><Th>{dd.data.drilldown.dimension}</Th><Th align="right">Count</Th><Th align="right">Distinct people</Th></tr>
                  </thead>
                  <tbody>
                    {dd.data.drilldown.rows.map((r) => (
                      <tr key={r.key}>
                        <Td>{r.label}</Td>
                        <Td align="right" nums>{fmtInt(r.count)}</Td>
                        <Td align="right" nums>{r.distinctPeople === undefined ? '—' : fmtInt(r.distinctPeople)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
                <CompareBars
                  data={dd.data.drilldown.rows.slice(0, 10).map((r) => ({
                    name: r.label.length > 20 ? `${r.label.slice(0, 19)}…` : r.label, count: r.count,
                  }))}
                  xKey="name"
                  bars={[{ key: 'count', label: 'Count' }]}
                  horizontal
                  height={Math.max(160, Math.min(10, dd.data.drilldown.rows.length) * 30)}
                />
              </>
            )}
          </Card>
        </div>
      ) : null}

      {/* ------------------------------------------------- provenance */}
      {tab === 'provenance' ? (
        prov.error ? <ErrorBox message={prov.error} onRetry={prov.reload} />
          : !p ? <Loading rows={8} />
            : (
              <div className="space-y-4">
                <Card>
                  <CardHeader title="Workspace and source" subtitle={p.workspace.dataNote} />
                  <KeyValue items={[
                    { k: 'Workspace', v: `${p.workspace.label} (${p.workspace.ws})` },
                    { k: 'Kind / data class', v: `${p.workspace.kind} / ${p.workspace.dataClass}` },
                    { k: 'Coverage window', v: p.workspace.coverage },
                    { k: 'Writable', v: p.workspace.immutable ? 'No - immutable, enforced by database triggers' : 'Yes' },
                    { k: 'Seeded from', v: p.workspace.seededFrom ?? 'n/a (generated or imported directly)' },
                    { k: 'Source file', v: <span className="break-all font-mono text-[10.5px]">{p.importRuns[0]?.source_file ?? 'n/a'}</span> },
                    { k: 'Source sha256', v: <span className="break-all font-mono text-[10.5px]">{p.importRuns[0]?.source_sha256 ?? 'n/a'}</span> },
                    { k: 'Imported at', v: p.importRuns[0]?.finished_at ?? 'n/a' },
                  ]} />
                </Card>

                <Card>
                  <CardHeader
                    title="Import run"
                    subtitle="Raw rows against loaded rows, with duplicates and conflicts counted explicitly. A repeated stable ID counts once; a conflicting duplicate is an error, never a silent overwrite."
                  />
                  {p.importRuns.length === 0 ? (
                    <Empty title="No import run recorded" hint="This workspace was generated by the seed script rather than imported from a workbook." />
                  ) : (
                    <TableWrap>
                      <thead>
                        <tr>
                          <Th>Sheet</Th><Th>Target</Th><Th align="right">Raw</Th><Th align="right">Blank</Th>
                          <Th align="right">Loaded</Th><Th align="right">Dup IDs</Th><Th align="right">Conflicts</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.importRuns.map((r) => (
                          <tr key={r.sheet}>
                            <Td>{r.sheet}</Td>
                            <Td><code className="font-mono text-[11px]">{r.target_table}</code></Td>
                            <Td align="right" nums>{fmtInt(r.rows_raw)}</Td>
                            <Td align="right" nums>{fmtInt(r.rows_blank)}</Td>
                            <Td align="right" nums>{fmtInt(r.rows_loaded)}</Td>
                            <Td align="right" nums className={r.duplicate_ids ? 'text-warn' : ''}>{fmtInt(r.duplicate_ids)}</Td>
                            <Td align="right" nums className={r.conflicting_ids ? 'text-bad' : ''}>{fmtInt(r.conflicting_ids)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </TableWrap>
                  )}
                  <div className="mt-3 border-t pt-3">
                    <SectionTitle>Rows currently stored</SectionTitle>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {p.rowCounts.map((r) => (
                        <div key={r.table} className="rounded-lg bg-surface2/60 p-2">
                          <p className="font-mono text-[10px] text-faint">{r.table}</p>
                          <p className="nums text-[15px] font-semibold">{fmtInt(r.rows)}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>

                {q.data?.quality ? (
                  <Card>
                    <CardHeader
                      title="Why check-in rows are not visitors"
                      subtitle="The single most common way to overstate attendance."
                    />
                    <ol className="space-y-1.5">
                      {q.data.quality.explanation.map((e, i) => (
                        <li key={i} className="flex gap-2 text-[12px] leading-relaxed">
                          <span className="nums shrink-0 font-semibold text-accent">{i + 1}.</span>
                          <span className="text-muted">{e}</span>
                        </li>
                      ))}
                    </ol>
                    <div className="mt-3 border-t pt-3">
                      <TableWrap>
                        <thead>
                          <tr><Th>Result</Th><Th>Verification</Th><Th>Source</Th><Th align="right">Rows</Th><Th align="right">Distinct people</Th><Th>Counts?</Th></tr>
                        </thead>
                        <tbody>
                          {q.data.quality.byResultVerification.map((r, i) => {
                            const counts = r.result === 'admitted' && r.verification === 'verified';
                            return (
                              <tr key={i} className={counts ? 'bg-ok/6' : ''}>
                                <Td>{r.result}</Td>
                                <Td>{r.verification}</Td>
                                <Td>{r.source}</Td>
                                <Td align="right" nums>{fmtInt(r.rows)}</Td>
                                <Td align="right" nums>{fmtInt(r.distinctPeople)}</Td>
                                <Td><Badge tone={counts ? 'ok' : 'neutral'}>{counts ? 'Yes' : 'Excluded'}</Badge></Td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </TableWrap>
                    </div>
                  </Card>
                ) : null}

                <Card>
                  <CardHeader title="Data-quality findings" subtitle="Recorded at import and whenever a record is edited." />
                  {p.dataQuality.length === 0 ? (
                    <Note tone="ok">No data-quality issues detected in this workspace.</Note>
                  ) : (
                    <TableWrap>
                      <thead><tr><Th>Table</Th><Th>Issue</Th><Th>ID</Th><Th>Severity</Th><Th>Detail</Th></tr></thead>
                      <tbody>
                        {p.dataQuality.map((d, i) => (
                          <tr key={i}>
                            <Td><code className="font-mono text-[11px]">{d.table_name}</code></Td>
                            <Td>{d.issue_type.replace(/_/g, ' ')}</Td>
                            <Td><code className="font-mono text-[11px]">{d.id_value ?? '—'}</code></Td>
                            <Td><Badge tone={d.severity === 'error' ? 'bad' : 'neutral'}>{d.severity}</Badge></Td>
                            <Td><span className="text-[11px] leading-snug text-muted">{d.detail}</span></Td>
                          </tr>
                        ))}
                      </tbody>
                    </TableWrap>
                  )}
                </Card>
              </div>
            )
      ) : null}

      {/* ------------------------------------------------ definitions */}
      {tab === 'definitions' ? (
        !p ? <Loading rows={8} /> : (
          <div className="space-y-4">
            <Card>
              <CardHeader title="Fields this dataset does NOT contain"
                subtitle="Asked about any of these, the product and the copilot say the data cannot answer - they never estimate." />
              <ul className="grid gap-2 sm:grid-cols-2">
                {Object.entries(p.unavailableFields).map(([k, v]) => (
                  <li key={k} className="rounded-lg border border-bad/20 bg-bad/4 p-2.5">
                    <p className="font-mono text-[11px] font-semibold text-bad">{k}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">{v}</p>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <CardHeader title="Source guidance (Read me sheet)" subtitle="Verbatim from the supplied workbook." />
              <ul className="space-y-2">
                {p.readme.map((r, i) => (
                  <li key={i} className="text-[11.5px] leading-relaxed">
                    <span className="mr-1.5 font-semibold text-faint">{r.topic}:</span>
                    <span className="text-muted">{r.description}</span>
                  </li>
                ))}
              </ul>
            </Card>

            <Card>
              <CardHeader title="Field guide" subtitle="Verbatim field definitions from the workbook - the engine implements these, not the field names." />
              <TableWrap>
                <thead><tr><Th>Source table</Th><Th>Field</Th><Th>Type</Th><Th>Meaning</Th></tr></thead>
                <tbody>
                  {p.fieldGuide.map((g, i) => (
                    <tr key={i}>
                      <Td><code className="font-mono text-[10.5px]">{g.source_table}</code></Td>
                      <Td><code className="font-mono text-[10.5px] font-semibold">{g.field}</code></Td>
                      <Td><span className="text-[10.5px] text-faint">{g.data_type}</span></Td>
                      <Td><span className="text-[11px] leading-snug text-muted">{g.meaning}</span></Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </Card>
          </div>
        )
      ) : null}

      {/* ------------------------------------------------ assumptions */}
      {tab === 'assumptions' ? (
        !p ? <Loading rows={8} /> : (
          <Card>
            <CardHeader
              title="Assumption register"
              subtitle="Every statement classified by evidence class and confidence, so a reader can tell sourced facts from forward assumptions."
            />
            <div className="space-y-2.5">
              {p.assumptions.map((a) => (
                <div key={a.key} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <code className="font-mono text-[10.5px] text-faint">{a.key}</code>
                    <Badge tone={EVIDENCE_TONES[a.evidence_class] ?? 'neutral'}>
                      {a.evidence_class.replace(/_/g, ' ')}
                    </Badge>
                    <Badge tone={a.confidence === 'high' ? 'ok' : a.confidence === 'medium' ? 'warn' : 'bad'}>
                      {a.confidence} confidence
                    </Badge>
                    {a.value ? <Badge tone="outline">{a.value}</Badge> : null}
                  </div>
                  <p className="mt-1.5 text-[12px] leading-relaxed text-fg">{a.statement}</p>
                  <p className="mt-1 text-[10.5px] leading-snug text-faint">Basis: {a.basis}</p>
                  {a.source_url ? (
                    <a href={a.source_url} target="_blank" rel="noreferrer noopener"
                      className="mt-1 inline-block break-all text-[10.5px] text-accent hover:underline">
                      {a.source_url}
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          </Card>
        )
      ) : null}

      {/* ------------------------------------------------- edit data */}
      {tab === 'edit' ? <EditData readOnly={readOnly} onDone={() => { app.refresh(); src.reload(); q.reload(); prov.reload(); }} /> : null}
    </div>
  );
}

function EditData({ readOnly, onDone }: { readOnly: boolean; onDone: () => void }) {
  const app = useApp();
  const [kind, setKind] = useState<'checkin' | 'daily' | 'status' | 'person'>('checkin');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);

  const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));

  if (readOnly) {
    return (
      <Card>
        <CardHeader title="Edit underlying records" />
        <Note tone="info" title="This workspace is immutable">
          The 2025 baseline cannot be edited - that is enforced by database triggers as well as application
          checks, so even a direct SQL write is aborted. Switch to the <strong>2025 sandbox</strong> to mutate a
          copy of the same data, or the <strong>2027 planning workspace</strong>. The sandbox can be reset to the
          baseline at any time.
        </Note>
      </Card>
    );
  }

  const submit = async () => {
    setBusy(true); setErrors([]); setMsg(null);
    let action = '';
    let payload: Record<string, unknown> = { ws: app.ws };
    if (kind === 'checkin') {
      action = 'record.checkin';
      payload = { ...payload, personId: fields.personId, date: fields.date || app.asOf, eventId: fields.eventId || undefined, result: fields.result || 'admitted', verification: fields.verification || 'verified', source: fields.source || 'manual' };
    } else if (kind === 'daily') {
      action = 'record.daily';
      payload = {
        ...payload, campaignId: fields.campaignId, date: fields.date || app.asOf,
        activityId: fields.activityId || undefined,
        spendInr: fields.spendInr ? Number(fields.spendInr) : 0,
        impressions: fields.impressions ? Number(fields.impressions) : 0,
        clicks: fields.clicks ? Number(fields.clicks) : 0,
      };
    } else if (kind === 'status') {
      action = 'record.status';
      payload = { ...payload, registrationId: fields.registrationId, status: fields.status || 'confirmed', effectiveDate: fields.date || app.asOf };
    } else {
      action = 'record.person';
      payload = { ...payload, personName: fields.personName, campaignId: fields.campaignId, firstSeenDate: fields.date || app.asOf, register: fields.register !== 'no' };
    }
    const res = await mutate(action, payload);
    setBusy(false);
    if (!res.ok) { setErrors(res.errors ?? [res.error ?? 'Could not apply.']); return; }
    setMsg(
      res.duplicate
        ? 'Duplicate stable ID submitted - counted once, so no metric changed. That is the correct behaviour for an import retry.'
        : `Applied. Every analytic and the copilot now read the new value. ${JSON.stringify(
          Object.fromEntries(Object.entries(res).filter(([k]) => k.endsWith('Id') || k === 'historyId')),
        )}`,
    );
    onDone();
  };

  const doReset = async () => {
    setBusy(true);
    const res = await mutate('sandbox.reset', { ws: app.ws });
    setBusy(false);
    setResetMsg(res.ok ? String(res.message) : (res.error ?? 'Reset failed.'));
    onDone();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Edit underlying records"
          subtitle="Change the data and watch the dashboard and the copilot move with it. Validation enforces referential integrity, and duplicate stable IDs are counted once."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="What to add">
            <Select value={kind} onChange={(e) => { setKind(e.target.value as never); setFields({}); setMsg(null); setErrors([]); }}>
              <option value="checkin">Check-in (admission observation)</option>
              <option value="daily">Daily campaign metrics / spend</option>
              <option value="status">Registration status version</option>
              <option value="person">New person (and registration)</option>
            </Select>
          </Field>
          <Field label="Date (IST)" hint={`Defaults to the as-of date (${app.asOf})`}>
            <Input type="date" value={fields.date ?? app.asOf} onChange={(e) => set('date', e.target.value)} />
          </Field>

          {kind === 'checkin' ? (
            <>
              <Field label="Person ID" hint="Must exist in this workspace">
                <Input value={fields.personId ?? ''} onChange={(e) => set('personId', e.target.value)} placeholder="e.g. E0001" />
              </Field>
              <Field label="Event ID" hint="Leave blank for a new one; reuse an existing one to test deduplication">
                <Input value={fields.eventId ?? ''} onChange={(e) => set('eventId', e.target.value)} placeholder="optional" />
              </Field>
              <Field label="Result">
                <Select value={fields.result ?? 'admitted'} onChange={(e) => set('result', e.target.value)}>
                  {['admitted', 'denied', 'pending'].map((x) => <option key={x} value={x}>{x}</option>)}
                </Select>
              </Field>
              <Field label="Verification" hint="Only admitted + verified establishes attendance">
                <Select value={fields.verification ?? 'verified'} onChange={(e) => set('verification', e.target.value)}>
                  {['verified', 'unverified'].map((x) => <option key={x} value={x}>{x}</option>)}
                </Select>
              </Field>
            </>
          ) : null}

          {kind === 'daily' ? (
            <>
              <Field label="Campaign ID"><Input value={fields.campaignId ?? ''} onChange={(e) => set('campaignId', e.target.value)} placeholder="e.g. C01" /></Field>
              <Field label="Activity ID" hint="Reuse one to test duplicate handling">
                <Input value={fields.activityId ?? ''} onChange={(e) => set('activityId', e.target.value)} placeholder="optional" />
              </Field>
              <Field label="Spend (INR)" hint="Negative values are vendor credits and reduce spend from this date">
                <Input type="number" value={fields.spendInr ?? ''} onChange={(e) => set('spendInr', e.target.value)} placeholder="e.g. -1000" />
              </Field>
              <Field label="Impressions"><Input type="number" value={fields.impressions ?? ''} onChange={(e) => set('impressions', e.target.value)} /></Field>
            </>
          ) : null}

          {kind === 'status' ? (
            <>
              <Field label="Registration ID"><Input value={fields.registrationId ?? ''} onChange={(e) => set('registrationId', e.target.value)} placeholder="e.g. R0001" /></Field>
              <Field label="New status" hint="A new version; it does not create a new registrant">
                <Select value={fields.status ?? 'confirmed'} onChange={(e) => set('status', e.target.value)}>
                  {['interested', 'confirmed', 'cancelled', 'waitlisted'].map((x) => <option key={x} value={x}>{x}</option>)}
                </Select>
              </Field>
            </>
          ) : null}

          {kind === 'person' ? (
            <>
              <Field label="Name" hint="A display label; two different people may share a name">
                <Input value={fields.personName ?? ''} onChange={(e) => set('personName', e.target.value)} />
              </Field>
              <Field label="First-touch campaign ID"><Input value={fields.campaignId ?? ''} onChange={(e) => set('campaignId', e.target.value)} placeholder="e.g. C01" /></Field>
              <Field label="Also create a registration?">
                <Select value={fields.register ?? 'yes'} onChange={(e) => set('register', e.target.value)}>
                  <option value="yes">Yes</option><option value="no">No - prospect only</option>
                </Select>
              </Field>
            </>
          ) : null}
        </div>

        {errors.length ? (
          <Note tone="bad" title="Rejected"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Note>
        ) : null}
        {msg ? <Note tone="ok" title="Applied">{msg}</Note> : null}

        <div className="mt-3">
          <Button variant="primary" disabled={busy} onClick={submit}>{busy ? 'Applying…' : 'Apply change'}</Button>
        </div>
      </Card>

      {app.workspace?.resettable ? (
        <Card>
          <CardHeader
            title="Reset this workspace"
            subtitle={app.workspace.kind === 'sandbox'
              ? 'Restores every source table from the immutable 2025 baseline. The baseline itself is never touched.'
              : 'Regenerate the 2027 workspace by re-running "npm run seed:2027" from the project root.'}
          />
          {app.workspace.kind === 'sandbox' ? (
            <>
              {resetMsg ? <Note tone="ok">{resetMsg}</Note> : null}
              <Button variant="danger" disabled={busy} onClick={doReset} className="mt-2">
                {busy ? 'Resetting…' : 'Reset sandbox to baseline'}
              </Button>
            </>
          ) : (
            <Note tone="neutral">
              The 2027 workspace is generated from a fixed seed, so re-running the seed script reproduces it
              byte for byte.
            </Note>
          )}
        </Card>
      ) : null}
    </div>
  );
}
