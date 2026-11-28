import { useState } from 'react';
import { LineChart, Line, XAxis, YAxis, ReferenceLine, Tooltip } from 'recharts';
import { Plus, Radio, Database, ClipboardCheck, Cpu, ScrollText, PenLine } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Badge, StatusPill, Progress, Loading, ErrorBox, PageHeader, Empty, kpiStatusColor } from '../components/ui.jsx';
import { ChartBox, SERIES } from '../components/charts.jsx';
import { EntityForm } from '../components/EntityForm.jsx';
import { EntitySection } from '../components/EntitySection.jsx';

const SRC = { manual: ['Manual', PenLine], assessment: ['Assessments', ClipboardCheck], telemetry: ['Telemetry', Cpu], log: ['Platform logs', ScrollText] };

function KpiCard({ k, canEdit, onEdit, onReading }) {
  const [label, Icon] = SRC[k.sourceType] || ['Source', Database];
  const series = k.series.filter((p) => p.value != null);
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium text-slate-900">{k.name}</div>
          <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">{k.description}</div>
        </div>
        <StatusPill status={k.status} />
      </div>
      <div className="flex items-end gap-2 mt-3">
        <div className="text-3xl font-semibold tabular">{fmt.num(k.current, k.current != null && Math.abs(k.current) < 100 ? 1 : 0)}</div>
        <div className="text-sm text-slate-500 pb-1">{k.unit} · target {fmt.num(k.target, 1)} {k.direction === 'decrease' ? '(lower is better)' : ''}</div>
      </div>
      <Progress className="mt-2" value={k.progress} color={kpiStatusColor(k.status)} label={k.progress != null ? `${Math.round(k.progress)}%` : '–'} />
      <div className="text-[11px] text-slate-400 mt-1">Progress from baseline {fmt.num(k.baseline, 1)} · expected by now {fmt.pct(k.expected)}{k.targetDate ? ` · target date ${fmt.date(k.targetDate)}` : ''}</div>
      {series.length > 1 && (
        <ChartBox height={80}>
          <LineChart data={series} margin={{ top: 8, right: 4, bottom: 0, left: 4 }}>
            <XAxis dataKey="date" hide /><YAxis hide domain={['auto', 'auto']} />
            <ReferenceLine y={k.target} stroke="#c2c2c2" strokeDasharray="4 3" />
            <Tooltip formatter={(v) => [`${fmt.num(v, 1)} ${k.unit || ''}`, k.name]} labelFormatter={fmt.date} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
            <Line type="monotone" dataKey="value" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
          </LineChart>
        </ChartBox>
      )}
      <div className="flex items-center justify-between mt-2">
        <div className="flex gap-1.5"><Badge tone="blue"><Icon size={10} />{label}</Badge>{k.ownerName && <Badge>{k.ownerName.replace(/ \(.*/, '')}</Badge>}</div>
        <div className="flex gap-1">
          {k.sourceType === 'manual' && onReading && <Button size="sm" variant="ghost" onClick={() => onReading(k)}>+ Reading</Button>}
          {canEdit && <Button size="sm" variant="ghost" onClick={() => onEdit(k)}>Edit</Button>}
        </div>
      </div>
    </Card>
  );
}

export default function Kpis() {
  const { projectId, permissions, notify } = useApp();
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/kpis/board`);
  const [edit, setEdit] = useState(null);
  const [reading, setReading] = useState(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const p = permissions.kpi;
  const save = async (vals) => {
    if (edit.id) await api(`/projects/${projectId}/e/kpi/${edit.id}`, { method: 'PATCH', body: vals });
    else await api(`/projects/${projectId}/e/kpi`, { method: 'POST', body: vals });
    notify('KPI saved'); setEdit(null); reload();
  };
  const saveReading = async (vals) => { await api(`/projects/${projectId}/e/kpiReading`, { method: 'POST', body: vals }); notify('Reading logged'); setReading(null); reload(); };
  const counts = data.reduce((m, k) => ((m[k.status] = (m[k.status] || 0) + 1), m), {});
  return (
    <div className="space-y-5">
      <PageHeader title="Custom KPIs & live target tracker" subtitle="Values update live from logs, assessments and usage telemetry (no refresh needed)" phases={[3, 4, 5]}
        actions={<>
          <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Radio size={12} />Live</span>
          {p?.create && <Button icon={Plus} onClick={() => setEdit({})}>New KPI</Button>}
        </>} />
      <div className="flex flex-wrap gap-4 text-sm">
        {['achieved', 'on_track', 'at_risk', 'off_track', 'no_data'].filter((s) => counts[s]).map((s) => <span key={s} className="flex items-center gap-1.5"><StatusPill status={s} /><b className="tabular">{counts[s]}</b></span>)}
      </div>
      {data.length ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.map((k) => <KpiCard key={k.id} k={k} canEdit={p?.edit} onEdit={setEdit} onReading={permissions.kpiReading?.create ? setReading : null} />)}
        </div>
      ) : <Card><Empty title="No KPIs configured yet">Create KPIs linked to assessments, telemetry or platform logs - or track manual readings.</Empty></Card>}
      {permissions.kpiReading?.view && <EntitySection entityKey="kpiReading" columns={['kpiId', 'date', 'value', 'note']} compact={8} />}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit KPI' : 'New KPI'} wide>
        {edit && <EntityForm entityKey="kpi" initial={edit} onSubmit={save} onCancel={() => setEdit(null)} />}
      </Modal>
      <Modal open={!!reading} onClose={() => setReading(null)} title={`Log reading · ${reading?.name}`}>
        {reading && <EntityForm entityKey="kpiReading" initial={{ kpiId: reading.id, date: new Date().toISOString().slice(0, 10) }} onSubmit={saveReading} onCancel={() => setReading(null)} />}
      </Modal>
    </div>
  );
}
