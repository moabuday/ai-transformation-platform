import { Link } from 'react-router-dom';
import { TrendingUp, Target, Cpu, Radio } from 'lucide-react';
import { useApp, useApi } from '../context/AppContext.jsx';
import { fmt } from '../api.js';

/** Compact live ROI / KPI / token strip for Phase 4-5 screens (shows only what the role can see). */
export function LiveStrip() {
  const { projectId } = useApp();
  const { data } = useApi(`/projects/${projectId}/dashboard`);
  if (!data) return null;
  const items = [];
  if (data.roi) items.push({ to: '/roi', icon: TrendingUp, label: 'Net value / month', value: fmt.moneyCompact(data.roi.current.netValuePerMonth), sub: `ROI ${fmt.pct(data.roi.realized.roiPct)} · ${fmt.num(data.roi.current.hoursSavedPerMonth)} h saved` });
  if (data.kpis) items.push({ to: '/kpis', icon: Target, label: 'KPIs on track', value: `${(data.kpis.counts.on_track || 0) + (data.kpis.counts.achieved || 0)}/${data.kpis.items.length}`, sub: `${data.kpis.counts.at_risk || 0} at risk · ${data.kpis.counts.off_track || 0} off track` });
  if (data.usage) items.push({ to: '/usage', icon: Cpu, label: 'Tokens (30d)', value: fmt.compact(data.usage.totals30d.totalTokens), sub: `${fmt.moneyCompact(data.usage.totals30d.cost)} · ${fmt.pct(data.usage.utilization.rate)} seats active` });
  if (!items.length) return null;
  return (
    <div className="grid sm:grid-cols-3 gap-3">
      {items.map((i) => (
        <Link key={i.to} to={i.to} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 hover:border-indigo-300">
          <i.icon size={18} className="text-indigo-500" />
          <div className="min-w-0">
            <div className="text-xs text-slate-500 flex items-center gap-1">{i.label}<Radio size={10} className="text-emerald-600" /></div>
            <div className="text-lg font-semibold">{i.value}</div>
            <div className="text-[11px] text-slate-500 truncate">{i.sub}</div>
          </div>
        </Link>
      ))}
    </div>
  );
}
