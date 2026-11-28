// Chart helpers built on Recharts, using the validated categorical palette in fixed order.
import { ResponsiveContainer, Tooltip, Legend } from 'recharts';
import { fmt } from '../api.js';

export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER = '#9ca3af';

/** Stable color per entity (e.g. model name) - color follows the entity, never its rank. */
export function colorFor(key, universe) {
  const i = universe.indexOf(key);
  return i >= 0 && i < SERIES.length ? SERIES[i] : OTHER;
}

export function ChartBox({ height = 240, children }) {
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>{children}</ResponsiveContainer>
    </div>
  );
}

function TipBox({ active, payload, label, valueFormat = fmt.num, labelFormat = (l) => l }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs">
      <div className="font-medium text-slate-800 mb-1">{labelFormat(label)}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-slate-600">
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: p.color || p.fill }} />
          <span className="flex-1">{p.name}</span>
          <span className="tabular font-medium text-slate-900 ml-3">{valueFormat(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export const tooltip = (valueFormat, labelFormat) => <Tooltip cursor={{ fill: 'rgba(15,23,42,0.04)', stroke: '#c2c2c2' }} content={<TipBox valueFormat={valueFormat} labelFormat={labelFormat} />} />;
export const legend = <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: '#666' }} />;
export const axisProps = { tickLine: false, axisLine: { stroke: '#c2c2c2' }, tick: { fontSize: 11, fill: '#666' } };
export const barRadius = [4, 4, 0, 0];
