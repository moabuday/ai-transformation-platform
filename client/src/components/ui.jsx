import { useEffect } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertOctagon, CircleDashed, Trophy, Loader2 } from 'lucide-react';

export const cx = (...c) => c.filter(Boolean).join(' ');

export function Card({ title, subtitle, actions, children, className, bodyClass }) {
  return (
    <section className={cx('bg-white rounded-xl border border-slate-200/80 shadow-[0_1px_2px_rgba(0,0,0,0.04)]', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0">
            {title && <h3 className="text-[15px] font-semibold text-slate-900 truncate">{title}</h3>}
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={cx('px-5 pb-5', !title && !actions && 'pt-5', bodyClass)}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone, icon: Icon }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200/80 px-4 py-3.5">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
        {Icon && <Icon size={14} className="text-slate-400" />}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {sub && <div className={cx('text-xs mt-0.5', tone === 'good' ? 'text-[#006c10]' : tone === 'bad' ? 'text-red-700' : 'text-slate-500')}>{sub}</div>}
    </div>
  );
}

const TONES = {
  slate: 'bg-slate-100 text-slate-700',
  indigo: 'bg-indigo-50 text-indigo-700',
  green: 'bg-emerald-50 text-emerald-800',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-sky-50 text-sky-800',
  violet: 'bg-violet-50 text-violet-700',
};
export function Badge({ children, tone = 'slate', className }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap', TONES[tone], className)}>{children}</span>;
}

const STATUS_TONE = {
  green: ['Done', 'Delivered', 'Deployed', 'Approved', 'Completed', 'Accepted', 'Resolved', 'Closed', 'Implemented', 'Recommendations Logged', 'Handed Over', 'Analyzed', 'Active'],
  blue: ['In Progress', 'In Build', 'In Review', 'Testing', 'Triaged', 'Analysis Requested', 'Approved for Design', 'Prioritized', 'Under Review'],
  amber: ['Conditional', 'At Risk', 'Extended', 'Paused', 'Pending', 'Changes Requested'],
  red: ['Blocked', 'Rejected', 'Open', 'Critical', 'High'],
};
export function StatusBadge({ value }) {
  if (!value) return <span className="text-slate-400">–</span>;
  const tone = Object.entries(STATUS_TONE).find(([, list]) => list.includes(value))?.[0] || 'slate';
  return <Badge tone={tone}>{value}</Badge>;
}

// KPI / health status: reserved status palette + icon + label (never color alone)
const KPI_STATUS = {
  achieved: { label: 'Achieved', color: 'var(--status-good)', Icon: Trophy },
  on_track: { label: 'On track', color: 'var(--status-good)', Icon: CheckCircle2 },
  at_risk: { label: 'At risk', color: 'var(--status-warning)', Icon: AlertTriangle },
  off_track: { label: 'Off track', color: 'var(--status-critical)', Icon: AlertOctagon },
  no_data: { label: 'No data', color: '#9ca3af', Icon: CircleDashed },
};
export function StatusPill({ status }) {
  const s = KPI_STATUS[status] || KPI_STATUS.no_data;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700">
      <s.Icon size={14} style={{ color: s.color }} />
      {s.label}
    </span>
  );
}
export const kpiStatusColor = (s) => (KPI_STATUS[s] || KPI_STATUS.no_data).color;

export function Button({ children, variant = 'primary', size = 'md', className, icon: Icon, ...rest }) {
  const v = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-indigo-300',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400',
    ghost: 'text-slate-600 hover:bg-slate-100',
    danger: 'bg-red-600 text-white hover:bg-red-700',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700',
  }[variant];
  const s = size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-9 px-3.5 text-sm';
  return (
    <button className={cx('inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed', v, s, className)} {...rest}>
      {Icon && <Icon size={size === 'sm' ? 13 : 15} />}
      {children}
    </button>
  );
}

export function Modal({ open, title, onClose, children, wide, footer }) {
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 overflow-y-auto" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('bg-white rounded-xl shadow-xl w-full mt-10 mb-10', wide ? 'max-w-4xl' : 'max-w-xl')}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 text-slate-500" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-slate-100 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className }) {
  return (
    <label className={cx('block', className)}>
      <span className="block text-xs font-medium text-slate-600 mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-400 mt-1">{hint}</span>}
    </label>
  );
}
export const inputCls = 'w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500';
export const Input = (p) => <input {...p} className={cx(inputCls, p.className)} />;
export const Textarea = (p) => <textarea rows={3} {...p} className={cx(inputCls, 'h-auto py-2', p.className)} />;
export function Select({ options = [], placeholder, ...p }) {
  return (
    <select {...p} className={cx(inputCls, p.className)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => {
        const v = typeof o === 'object' ? o.value : o;
        const l = typeof o === 'object' ? o.label : o;
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

export function Progress({ value, color = '#4f46e5', className, label }) {
  const v = Math.max(0, Math.min(100, value || 0));
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <div className="h-1.5 flex-1 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full" style={{ width: `${v}%`, background: color }} />
      </div>
      {label !== false && <span className="text-xs tabular text-slate-600 w-10 text-right">{label ?? `${Math.round(v)}%`}</span>}
    </div>
  );
}

export function Empty({ title = 'Nothing here yet', children, icon: Icon = CircleDashed }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 text-slate-500">
      <Icon size={26} className="text-slate-300 mb-2" />
      <div className="text-sm font-medium text-slate-600">{title}</div>
      {children && <div className="text-xs mt-1 max-w-sm">{children}</div>}
    </div>
  );
}

export function Loading() {
  return <div className="flex items-center gap-2 text-sm text-slate-500 py-10 justify-center"><Loader2 size={16} className="animate-spin" /> Loading…</div>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
      <div className="font-medium">{error.message}</div>
      {Array.isArray(error.details) && <ul className="list-disc ml-5 mt-1 text-xs">{error.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="flex gap-1 border-b border-slate-200 mb-4 overflow-x-auto overflow-y-hidden">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)}
          className={cx('px-3 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap', value === t.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
          {t.label}{t.count != null && <span className="ml-1.5 text-xs text-slate-400">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, phases }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
        {phases && <div className="mt-1.5 flex gap-1">{phases.map((p) => <Badge key={p} tone="indigo">Phase {p}</Badge>)}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Table({ columns, rows, onRowClick, empty = 'No records', dense }) {
  if (!rows?.length) return <Empty title={empty} />;
  return (
    <div className="overflow-x-auto -mx-5">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
            {columns.map((c) => <th key={c.key} className={cx('px-5 py-2 font-medium whitespace-nowrap', c.right && 'text-right')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || i} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('border-b border-slate-50 last:border-0', onRowClick && 'cursor-pointer hover:bg-slate-50')}>
              {columns.map((c) => (
                <td key={c.key} className={cx('px-5 align-top', dense ? 'py-1.5' : 'py-2.5', c.right && 'text-right tabular', c.className)}>
                  {c.render ? c.render(r) : r[c.key] ?? <span className="text-slate-300">–</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
