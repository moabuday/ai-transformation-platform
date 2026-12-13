import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, ReferenceLine } from 'recharts';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useApp, useApi } from '../context/AppContext.jsx';
import { fmt } from '../api.js';
import { Card, Loading, ErrorBox, PageHeader, Stat, cx } from '../components/ui.jsx';
import { ChartBox, SERIES, tooltip, axisProps, barRadius } from '../components/charts.jsx';

function Delta({ from, to, goodWhen = 'down', format = (x) => fmt.num(x, 1) }) {
  if (from == null || to == null) return <span className="text-slate-300">–</span>;
  const d = to - from;
  const good = goodWhen === 'down' ? d < 0 : d > 0;
  const Icon = d < 0 ? ArrowDownRight : ArrowUpRight;
  if (Math.abs(d) < 1e-9) return <span className="text-slate-400">no change</span>;
  return <span className={cx('inline-flex items-center gap-0.5 text-xs font-medium', good ? 'text-[#006c10]' : 'text-red-700')}><Icon size={13} />{format(Math.abs(d))}{from ? ` (${fmt.pct((Math.abs(d) / Math.abs(from)) * 100)})` : ''}</span>;
}

export default function Roi() {
  const { projectId, project } = useApp();
  const { data: r, error, loading } = useApi(`/projects/${projectId}/roi`);
  if (loading && !r) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const rows = [
    ['Readiness score (0-100)', r.baseline.readinessScore, r.current.readinessScore, r.projected.readinessScore, 'up', (x) => fmt.num(x, 1)],
    ['Avg. process cycle time (hrs)', r.baseline.cycleTimeHours, r.current.cycleTimeHours, r.projected.cycleTimeHours, 'down', (x) => fmt.num(x, 1)],
    ['Manual effort (hrs / month)', r.baseline.effortHoursPerMonth, r.current.effortHoursPerMonth, r.projected.effortHoursPerMonth, 'down', fmt.num],
    ['Process spend (USD / month)', r.baseline.spendPerMonth, r.current.processSpendPerMonth, r.projected.processSpendPerMonth, 'down', fmt.money],
    ['Hours saved (per month)', 0, r.current.hoursSavedPerMonth, r.projected.hoursSavedPerMonth, 'up', fmt.num],
    ['AI spend: licenses + consumption (USD / month)', 0, r.current.aiSpend.total, r.projected.aiSpend.total, 'down', fmt.money],
    ['Net value (USD / month)', 0, r.current.netValuePerMonth, r.projected.netValuePerMonth, 'up', fmt.money],
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="ROI report — where they were vs. where they are now" subtitle={`Baseline captured ${fmt.date(r.baseline.capturedAt)} · loaded rate ${fmt.money(r.baseline.hourlyRate)}/hr · programme investment ${fmt.money(r.investment)}`} phases={[3, 4, 5]} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label="Net value / month (realized)" value={fmt.moneyCompact(r.current.netValuePerMonth)} sub={`${fmt.moneyCompact(r.current.grossValuePerMonth)} gross − ${fmt.moneyCompact(r.current.aiSpend.total)} AI spend`} />
        <Stat label="Realized ROI (annualized)" value={fmt.pct(r.realized.roiPct)} sub={`${fmt.moneyCompact(r.realized.annualNetValue)} / yr vs ${fmt.moneyCompact(r.investment)} invested`} tone={r.realized.roiPct > 0 ? 'good' : 'bad'} />
        <Stat label="Payback" value={r.realized.paybackMonths ? `${r.realized.paybackMonths} mo` : '–'} sub="at current net value" />
        <Stat label="Projected ROI" value={fmt.pct(r.projectedSummary.roiPct)} sub="incl. in-flight quick wins & agents" />
        <Stat label="Cumulative net value" value={fmt.moneyCompact(r.realized.cumulativeNetValue)} sub="since baseline (8 months)" />
      </div>

      <Card title="Baseline → current → projected" subtitle="Realized = delivered quick wins + deployed agents (85% realization). Projected adds prioritized / in-flight items.">
        <div className="overflow-x-auto -mx-5">
          <table className="w-full text-sm">
            <thead><tr className="text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
              <th className="text-left px-5 py-2 font-medium">Metric</th><th className="text-right px-5 font-medium">Where they were</th><th className="text-right px-5 font-medium">Where they are now</th><th className="text-right px-5 font-medium">Change</th><th className="text-right px-5 font-medium">Projected</th>
            </tr></thead>
            <tbody>{rows.map(([l, b, c, p, good, f]) => (
              <tr key={l} className="border-b border-slate-50 last:border-0">
                <td className="px-5 py-2.5 text-slate-700">{l}</td>
                <td className="px-5 text-right tabular text-slate-500">{f(b)}</td>
                <td className="px-5 text-right tabular font-semibold">{f(c)}</td>
                <td className="px-5 text-right"><Delta from={b} to={c} goodWhen={good} format={f} /></td>
                <td className="px-5 text-right tabular text-slate-600">{f(p)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>

      {r.custom?.items.length > 0 && (
        <Card title="Custom baselines" subtitle={r.custom.monthlyValue ? `Additional value ${fmt.money(r.custom.monthlyValue)} per month (not included in the totals above)` : 'Your own metrics for this project'}>
          <div className="overflow-x-auto -mx-5">
            <table className="w-full text-sm">
              <thead><tr className="text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
                <th className="text-left px-5 py-2 font-medium">Metric</th><th className="text-right px-5 font-medium">Where they were</th><th className="text-right px-5 font-medium">Where they are now</th><th className="text-right px-5 font-medium">Change</th><th className="text-right px-5 font-medium">Target</th><th className="text-right px-5 font-medium">Value / month</th>
              </tr></thead>
              <tbody>{r.custom.items.map((m) => (
                <tr key={m.id} className="border-b border-slate-50 last:border-0">
                  <td className="px-5 py-2.5 text-slate-700">{m.label}{m.unit ? ` (${m.unit})` : ''}{m.kpiName && <span className="text-xs text-slate-400"> · KPI: {m.kpiName}</span>}</td>
                  <td className="px-5 text-right tabular text-slate-500">{fmt.num(m.baseline, 1)}</td>
                  <td className="px-5 text-right tabular font-semibold">{m.current == null ? '–' : fmt.num(m.current, 1)}</td>
                  <td className="px-5 text-right">{m.current == null ? '–' : <Delta from={m.baseline} to={m.current} goodWhen={m.direction} format={(x) => fmt.num(x, 1)} />}</td>
                  <td className="px-5 text-right tabular text-slate-600">{m.target == null ? '–' : fmt.num(m.target, 1)}{m.progress != null && <span className="text-xs text-slate-400"> · {fmt.pct(m.progress)}</span>}</td>
                  <td className="px-5 text-right tabular">{m.valuePerUnit ? fmt.money(m.monthlyValue) : '–'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        <Card title="Net value per month" subtitle="Realized value minus AI license & consumption spend">
          <ChartBox height={240}>
            <BarChart data={r.series}>
              <CartesianGrid vertical={false} /><XAxis dataKey="date" tickFormatter={fmt.dateShort} {...axisProps} /><YAxis tickFormatter={fmt.moneyCompact} {...axisProps} width={56} />
              <ReferenceLine y={0} stroke="#c2c2c2" />
              {tooltip(fmt.money, fmt.date)}
              <Bar dataKey="netValuePerMonth" name="Net value / month" fill={SERIES[0]} radius={barRadius} maxBarSize={28} />
            </BarChart>
          </ChartBox>
        </Card>
        <Card title="Hours saved per month" subtitle="Trend of realized productivity gain">
          <ChartBox height={240}>
            <LineChart data={r.series}>
              <CartesianGrid vertical={false} /><XAxis dataKey="date" tickFormatter={fmt.dateShort} {...axisProps} /><YAxis {...axisProps} width={44} />
              {tooltip((v) => `${fmt.num(v)} h`, fmt.date)}
              <Line type="monotone" dataKey="hoursSavedPerMonth" name="Hours saved / month" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
            </LineChart>
          </ChartBox>
        </Card>
      </div>
      <p className="text-xs text-slate-400">ROI model: value = hours saved × loaded rate; AI spend = licensed seats × seat cost + 30-day token/consumption cost. Edit the baseline in Enterprise Setup → Baseline. {project.currentPhase < 4 && 'Value ramps once pilots deliver (Phase 4).'}</p>
    </div>
  );
}
