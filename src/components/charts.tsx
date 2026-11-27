'use client';

import React from 'react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ReferenceLine, Cell,
} from 'recharts';

export const SERIES_COLORS = [
  'rgb(var(--chart-1))', 'rgb(var(--chart-2))', 'rgb(var(--chart-3))',
  'rgb(var(--chart-4))', 'rgb(var(--chart-5))', 'rgb(var(--chart-6))', 'rgb(var(--chart-7))',
];

const tooltipStyle = {
  background: 'rgb(var(--c-surface))',
  border: '1px solid rgb(var(--c-line))',
  borderRadius: 10,
  fontSize: 12,
  color: 'rgb(var(--c-fg))',
  boxShadow: '0 8px 24px rgb(0 0 0 / 0.18)',
} as const;

const compact = (n: number) => {
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(1)}L`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
};

const shortDate = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return d;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}`;
};

export interface LineSpec { key: string; label: string; color?: string; dashed?: boolean }

export function TrendChart({
  data, lines, height = 230, xKey = 'date', yFormatter, referenceY, referenceLabel,
}: {
  data: Record<string, unknown>[];
  lines: LineSpec[];
  height?: number;
  xKey?: string;
  yFormatter?: (n: number) => string;
  referenceY?: number | null;
  referenceLabel?: string;
}) {
  if (!data.length) return <p className="py-8 text-center text-xs text-faint">No data in this window.</p>;
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={xKey === 'date' ? shortDate : undefined} minTickGap={28} tickLine={false} axisLine={false} />
          <YAxis tickFormatter={yFormatter ?? compact} width={44} tickLine={false} axisLine={false} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(v) => (xKey === 'date' ? shortDate(String(v)) : String(v))}
            formatter={(value: number, name: string) => [
              yFormatter ? yFormatter(value) : value.toLocaleString('en-IN'), name,
            ]}
          />
          <Legend iconType="plainline" iconSize={14} wrapperStyle={{ paddingTop: 6 }} />
          {referenceY ? (
            <ReferenceLine
              y={referenceY}
              stroke="rgb(var(--c-warn))"
              strokeDasharray="5 4"
              label={{ value: referenceLabel ?? 'target', position: 'insideTopRight', fontSize: 10, fill: 'rgb(var(--c-warn))' }}
            />
          ) : null}
          {lines.map((l, i) => (
            <Line
              key={l.key}
              type="monotone"
              dataKey={l.key}
              name={l.label}
              stroke={l.color ?? SERIES_COLORS[i % SERIES_COLORS.length]}
              strokeWidth={2}
              strokeDasharray={l.dashed ? '5 4' : undefined}
              dot={false}
              activeDot={{ r: 3.5 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CompareBars({
  data, xKey, bars, height = 240, yFormatter, horizontal,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  bars: { key: string; label: string; color?: string }[];
  height?: number;
  yFormatter?: (n: number) => string;
  horizontal?: boolean;
}) {
  if (!data.length) return <p className="py-8 text-center text-xs text-faint">No data.</p>;
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart
          data={data}
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: 6, right: 10, left: horizontal ? 8 : 0, bottom: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" vertical={horizontal} horizontal={!horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tickFormatter={yFormatter ?? compact} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey={xKey} width={120} tickLine={false} axisLine={false} />
            </>
          ) : (
            <>
              <XAxis dataKey={xKey} tickLine={false} axisLine={false} interval={0} angle={-18} textAnchor="end" height={54} />
              <YAxis tickFormatter={yFormatter ?? compact} width={44} tickLine={false} axisLine={false} />
            </>
          )}
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value: number, name: string) => [
              yFormatter ? yFormatter(value) : value.toLocaleString('en-IN'), name,
            ]}
          />
          {bars.length > 1 ? <Legend iconSize={10} wrapperStyle={{ paddingTop: 6 }} /> : null}
          {bars.map((b, i) => (
            <Bar
              key={b.key}
              dataKey={b.key}
              name={b.label}
              fill={b.color ?? SERIES_COLORS[i % SERIES_COLORS.length]}
              radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
              maxBarSize={horizontal ? 18 : 42}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Funnel as labelled horizontal bars - readable in both themes, no extra library. */
export function FunnelBars({
  stages,
}: {
  stages: { label: string; value: number; conversionFromPrev: number | null; dropOff: number | null }[];
}) {
  const max = Math.max(1, ...stages.map((s) => s.value));
  return (
    <ol className="space-y-2.5">
      {stages.map((s, i) => (
        <li key={s.label}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="text-[12px] font-medium text-fg">{s.label}</span>
            <span className="nums text-[12px] text-muted">
              {s.value.toLocaleString('en-IN')}
              {s.conversionFromPrev !== null ? (
                <span className="ml-2 text-[11px] text-faint">
                  {(s.conversionFromPrev * 100).toFixed(1)}% of previous
                </span>
              ) : null}
            </span>
          </div>
          <div className="h-6 w-full overflow-hidden rounded-md bg-surface2">
            <div
              className="flex h-full items-center rounded-md transition-all"
              style={{
                width: `${Math.max(2, (s.value / max) * 100)}%`,
                background: SERIES_COLORS[i % SERIES_COLORS.length],
                opacity: 0.85,
              }}
            />
          </div>
          {s.dropOff !== null && s.dropOff > 0 ? (
            <p className="nums mt-0.5 text-[10.5px] text-faint">
              −{s.dropOff.toLocaleString('en-IN')} people lost at this step
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
