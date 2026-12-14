import { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { Cpu, Coins, ArrowDownToLine, ArrowUpFromLine, Users } from 'lucide-react';
import { useApp, useApi } from '../context/AppContext.jsx';
import { fmt } from '../api.js';
import { Card, Select, Loading, ErrorBox, PageHeader, Stat, Table, Progress, Tabs, Empty } from '../components/ui.jsx';
import { ChartBox, SERIES, colorFor, tooltip, legend, axisProps } from '../components/charts.jsx';
import { EntitySection } from '../components/EntitySection.jsx';
import { AiConnectorsPanel } from '../components/AiConnectors.jsx';

const RANGES = [{ value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '180', label: 'Last 180 days' }];
const iso = (d) => d.toISOString().slice(0, 10);

export default function Usage() {
  const { projectId, meta, lookups, permissions, tenant } = useApp();
  const [range, setRange] = useState('90');
  const [buId, setBuId] = useState('');
  const [model, setModel] = useState('');
  const [tab, setTab] = useState('model');
  const q = useMemo(() => {
    const to = new Date();
    const from = new Date(Date.now() - Number(range) * 86400000);
    return new URLSearchParams({ from: iso(from), to: iso(to), ...(buId && { buId }), ...(model && { model }) }).toString();
  }, [range, buId, model]);
  const { data: u, error, loading, reload } = useApi(`/projects/${projectId}/usage?${q}`);
  if (loading && !u) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const t = u.totals;
  const breakdown = { model: u.byModel, bu: u.byBu, workflow: u.byWorkflow, stack: u.byTechStack }[tab];

  return (
    <div className="space-y-5">
      <PageHeader title="AI utilization & token consumption" subtitle="Active vs. licensed usage and token / credit consumption by model, business unit and workflow / agent" phases={[3, 4, 5]}
        actions={<>
          <Select className="w-36" value={range} onChange={(e) => setRange(e.target.value)} options={RANGES} />
          <Select className="w-44" value={buId} onChange={(e) => setBuId(e.target.value)} placeholder="All business units" options={lookups.businessUnit.map((b) => ({ value: b.id, label: b.name }))} />
          <Select className="w-48" value={model} onChange={(e) => setModel(e.target.value)} placeholder="All models" options={meta.models} />
        </>} />

      {tenant?.features?.aiConnectors !== false && <AiConnectorsPanel onSynced={reload} />}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat icon={Cpu} label="Total tokens" value={fmt.compact(t.totalTokens)} sub={`${fmt.date(u.range.from)} – ${fmt.date(u.range.to)}`} />
        <Stat icon={ArrowDownToLine} label="Input tokens" value={fmt.compact(t.inputTokens)} sub={t.totalTokens ? `${fmt.pct((t.inputTokens / t.totalTokens) * 100)} of total` : ''} />
        <Stat icon={ArrowUpFromLine} label="Output tokens" value={fmt.compact(t.outputTokens)} sub={t.totalTokens ? `${fmt.pct((t.outputTokens / t.totalTokens) * 100)} of total` : ''} />
        <Stat icon={Coins} label="Consumption cost" value={fmt.money(t.cost)} sub={`${fmt.compact(t.credits)} credits / messages`} />
        <Stat icon={Users} label="Active vs licensed (30d)" value={fmt.pct(u.utilization.rate)} sub={`${fmt.num(u.utilization.active)} of ${fmt.num(u.utilization.licensed)} seats`} tone={u.utilization.rate >= 70 ? 'good' : undefined} />
      </div>

      <Card title="Monthly token consumption by AI model" subtitle="Stacked total tokens (input + output). Colors are fixed per model across all views.">
        {u.monthly.length ? (
          <ChartBox height={280}>
            <BarChart data={u.monthly}>
              <CartesianGrid vertical={false} /><XAxis dataKey="month" {...axisProps} /><YAxis tickFormatter={fmt.compact} {...axisProps} width={48} />
              {tooltip(fmt.compact)}{legend}
              {u.models.map((m) => <Bar key={m} dataKey={m} stackId="m" fill={colorFor(m, meta.models)} stroke="#fff" strokeWidth={1} maxBarSize={48} />)}
            </BarChart>
          </ChartBox>
        ) : <Empty title="No telemetry in this range">Connect an AI platform above (Claude, OpenAI, Copilot…) and press Sync now, or post telemetry to /api/inbound/usage.</Empty>}
      </Card>

      <div className="grid lg:grid-cols-5 gap-5">
        <Card title="Breakdown" className="lg:col-span-3">
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'model', label: 'By model' }, { key: 'bu', label: 'By business unit' }, { key: 'workflow', label: 'By workflow / agent' }, { key: 'stack', label: 'By tech stack' }]} />
          <Table dense rows={breakdown.map((r) => ({ ...r, id: r.key }))} columns={[
            { key: 'label', label: tab === 'model' ? 'Model' : tab === 'bu' ? 'Business unit' : tab === 'workflow' ? 'Workflow / agent' : 'Tech stack', render: (r) => (
              <span className="flex items-center gap-2">{tab === 'model' && <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: colorFor(r.key, meta.models) }} />}{r.label}</span>) },
            { key: 'inputTokens', label: 'Input', right: true, render: (r) => fmt.compact(r.inputTokens) },
            { key: 'outputTokens', label: 'Output', right: true, render: (r) => fmt.compact(r.outputTokens) },
            { key: 'totalTokens', label: 'Total', right: true, render: (r) => <b>{fmt.compact(r.totalTokens)}</b> },
            { key: 'share', label: 'Share', render: (r) => <div className="w-28"><Progress value={(r.totalTokens / Math.max(1, t.totalTokens)) * 100} color={SERIES[0]} /></div> },
            { key: 'cost', label: 'Cost', right: true, render: (r) => fmt.money(r.cost) },
          ]} />
        </Card>
        <Card title="Tokens by business unit" className="lg:col-span-2">
          <ChartBox height={Math.max(160, u.byBu.length * 42)}>
            <BarChart data={u.byBu} layout="vertical" margin={{ left: 10 }}>
              <CartesianGrid horizontal={false} /><XAxis type="number" tickFormatter={fmt.compact} {...axisProps} /><YAxis type="category" dataKey="label" width={120} {...axisProps} />
              {tooltip(fmt.compact)}
              <Bar dataKey="inputTokens" name="Input" stackId="b" fill={SERIES[0]} maxBarSize={20} stroke="#fff" strokeWidth={1} />
              <Bar dataKey="outputTokens" name="Output" stackId="b" fill={SERIES[1]} maxBarSize={20} radius={[0, 4, 4, 0]} stroke="#fff" strokeWidth={1} />
              {legend}
            </BarChart>
          </ChartBox>
        </Card>
      </div>

      <Card title="Active vs. licensed seats" subtitle="30-day peak daily active users per seat-licensed tool and business unit (consumption-billed platforms show tokens/credits above)">
        {u.utilization.rows.filter((r) => r.licensed).length ? (
          <div className="grid md:grid-cols-2 gap-6">
            {u.utilization.rows.filter((r) => r.licensed).map((r) => (
              <div key={r.techStackId}>
                <div className="flex items-baseline justify-between mb-1.5"><span className="font-medium text-sm">{r.name}</span><span className="text-xs text-slate-500">{fmt.num(r.active)} / {fmt.num(r.licensed)} · {fmt.money(r.monthlyLicenseCost)}/mo</span></div>
                <Progress value={r.rate} color={SERIES[0]} className="mb-2" />
                {r.perBu.map((b) => <div key={b.buId} className="flex items-center gap-2 text-xs py-0.5"><span className="w-36 truncate text-slate-600">{b.bu}</span><Progress value={b.rate} color="#84b9f3" label={`${fmt.num(b.active)}/${fmt.num(b.licensed)}`} className="flex-1" /></div>)}
              </div>
            ))}
          </div>
        ) : <Empty title="No license allocations yet" />}
      </Card>

      <div className="grid lg:grid-cols-2 gap-5">
        {permissions.licenseAllocation?.view && <EntitySection entityKey="licenseAllocation" columns={['techStackId', 'buId', 'licensedSeats', 'monthlyCostPerSeat']} compact={8} />}
        {permissions.usageRecord?.view && <EntitySection entityKey="usageRecord" title="Raw telemetry (latest)" columns={['date', 'model', 'buId', 'workflow', 'inputTokens', 'outputTokens']} compact={8} />}
      </div>
      <p className="text-xs text-slate-400">Telemetry can be ingested via <code>POST /api/inbound/usage</code> (API key) from Power Automate, Copilot analytics exports or model provider usage APIs.</p>
    </div>
  );
}
