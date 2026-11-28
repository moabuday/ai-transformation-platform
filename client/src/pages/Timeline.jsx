import { useMemo, useState } from 'react';
import { Flag, Pencil, Check, ArrowRightCircle, AlertTriangle, XOctagon, Plus, History, Diamond } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Field, Input, Select, Textarea, Badge, StatusBadge, Loading, ErrorBox, PageHeader, Table, cx } from '../components/ui.jsx';
import { EntityForm } from '../components/EntityForm.jsx';

const DAY = 86400000;
const t = (s) => new Date(s + 'T00:00:00Z').getTime();

function Gantt({ data, onEditPhase, onEditMilestone, canEdit, selectedPhase, setSelectedPhase }) {
  const start = t(data.phases[0].startDate);
  const end = t(data.phases.at(-1).endDate);
  const span = end - start;
  const pos = (s) => `${((t(s) - start) / span) * 100}%`;
  const width = (a, b) => `${Math.max(0.6, ((t(b) - t(a) + DAY) / span) * 100)}%`;
  const todayIso = new Date().toISOString().slice(0, 10);
  const months = [];
  const d = new Date(start);
  d.setUTCDate(1);
  while (d.getTime() <= end) { if (d.getTime() >= start) months.push(d.toISOString().slice(0, 10)); d.setUTCMonth(d.getUTCMonth() + 1); }
  const tasks = data.tasks.filter((x) => x.phaseId === selectedPhase);

  return (
    <div className="relative">
      <div className="relative h-6 ml-44 border-b border-slate-200 text-[10px] text-slate-400">
        {months.map((m) => <span key={m} className="absolute -translate-x-1/2" style={{ left: pos(m) }}>{new Date(m).toLocaleDateString(undefined, { month: 'short', year: '2-digit' })}</span>)}
      </div>
      <div className="relative">
        <div className="absolute top-0 bottom-0 ml-44 left-0 right-0 pointer-events-none">
          {months.map((m) => <div key={m} className="absolute top-0 bottom-0 border-l border-slate-100" style={{ left: pos(m) }} />)}
          {todayIso >= data.phases[0].startDate && todayIso <= data.phases.at(-1).endDate && (
            <div className="absolute top-0 bottom-0 border-l-2 border-red-400/70" style={{ left: pos(todayIso) }}><span className="absolute -top-0 left-1 text-[10px] text-red-500 font-medium">Today</span></div>
          )}
        </div>
        {data.phases.map((p) => (
          <div key={p.id} className={cx('flex items-center h-11 border-b border-slate-50', selectedPhase === p.id && 'bg-indigo-50/40')}>
            <button onClick={() => setSelectedPhase(p.id)} className="w-44 shrink-0 text-left pr-3 text-sm">
              <div className="font-medium text-slate-800">Phase {p.number}</div>
              <div className="text-[11px] text-slate-500 truncate">{fmt.dateShort(p.startDate)} – {fmt.dateShort(p.endDate)}</div>
            </button>
            <div className="relative flex-1 h-full">
              <div className={cx('absolute top-2.5 h-6 rounded-md flex items-center px-2 text-[11px] font-medium text-white overflow-hidden group',
                p.status === 'Completed' ? 'bg-slate-400' : p.status === 'Active' ? 'bg-indigo-600' : 'bg-indigo-300')}
                style={{ left: pos(p.startDate), width: width(p.startDate, p.endDate) }} title={p.name}>
                <span className="truncate">{p.name}</span>
                {canEdit && <button onClick={() => onEditPhase(p)} className="ml-auto opacity-0 group-hover:opacity-100 bg-white/20 rounded p-0.5" aria-label="Edit phase dates"><Pencil size={11} /></button>}
              </div>
              {data.milestones.filter((m) => m.phaseId === p.id).map((m) => (
                <button key={m.id} onClick={() => canEdit && onEditMilestone(m)} title={`${m.name} · ${fmt.date(m.date)}`}
                  className="absolute top-1 -translate-x-1/2 text-amber-500 hover:text-amber-600" style={{ left: pos(m.date) }}>
                  <Diamond size={11} fill="currentColor" />
                </button>
              ))}
            </div>
          </div>
        ))}
        {tasks.map((x) => (
          <div key={x.id} className="flex items-center h-8">
            <div className="w-44 shrink-0 pr-3 pl-3 text-xs text-slate-600 truncate flex items-center gap-1" title={x.title}>
              {x.flagged && <Flag size={11} className="text-amber-600 shrink-0" />}{x.title}
            </div>
            <div className="relative flex-1 h-full">
              <div className={cx('absolute top-2 h-4 rounded', x.status === 'Done' ? 'bg-emerald-500/70' : x.overdue ? 'bg-red-400' : x.status === 'Blocked' ? 'bg-amber-400' : 'bg-sky-400', x.flagged && 'ring-2 ring-amber-400 ring-offset-1')}
                style={{ left: pos(x.startDate), width: width(x.startDate, x.dueDate) }} title={`${x.title}: ${x.startDate} → ${x.dueDate}`} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4 mt-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><span className="w-3 h-2 rounded bg-sky-400" />Open task</span>
        <span className="flex items-center gap-1"><span className="w-3 h-2 rounded bg-emerald-500/70" />Done</span>
        <span className="flex items-center gap-1"><span className="w-3 h-2 rounded bg-red-400" />Overdue</span>
        <span className="flex items-center gap-1"><span className="w-3 h-2 rounded bg-amber-400" />Blocked</span>
        <span className="flex items-center gap-1"><span className="w-3 h-2 rounded ring-2 ring-amber-400" />Date-change flagged</span>
        <span className="flex items-center gap-1"><Diamond size={10} className="text-amber-500" fill="currentColor" />Milestone</span>
        <span>Click a phase name to show its tasks{canEdit ? ' · hover a phase bar to edit dates · click a milestone to move it' : ''}</span>
      </div>
    </div>
  );
}

function DateChangeModal({ target, onClose, onApplied }) {
  const { projectId, notify } = useApp();
  const isPhase = target.kind === 'phase';
  const [form, setForm] = useState(isPhase ? { startDate: target.rec.startDate, endDate: target.rec.endDate, mode: 'shift', cascadePhases: true } : { date: target.rec.date, mode: 'shift' });
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const body = { entityType: target.kind, id: target.rec.id, ...form };
  const run = async (apply) => {
    setError(null);
    try {
      if (apply) {
        const r = await api(`/projects/${projectId}/timeline/apply`, { method: 'POST', body: { ...body, force: preview?.validation.errors.length > 0 } });
        notify(`Timeline updated · ${r.change.affectedTaskCount} tasks synced & flagged for owners`);
        onApplied();
      } else setPreview(await api(`/projects/${projectId}/timeline/preview`, { method: 'POST', body }));
    } catch (e) { setError(e); }
  };
  const set = (k, v) => { setForm({ ...form, [k]: v }); setPreview(null); };
  return (
    <Modal open onClose={onClose} wide title={isPhase ? `Edit Phase ${target.rec.number} dates` : `Move milestone: ${target.rec.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="secondary" onClick={() => run(false)}>Preview impact</Button><Button disabled={!preview} onClick={() => run(true)}>{preview?.validation.errors.length ? 'Apply anyway' : 'Apply & sync tasks'}</Button></>}>
      <div className="grid sm:grid-cols-4 gap-3">
        {isPhase ? <>
          <Field label="Start date"><Input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
          <Field label="End date"><Input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} /></Field>
        </> : <Field label="New date"><Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} /></Field>}
        <Field label="Task sync mode">
          <Select value={form.mode} onChange={(e) => set('mode', e.target.value)} options={[{ value: 'shift', label: 'Shift dependent tasks' }, { value: 'flag', label: 'Flag only (no date change)' }]} />
        </Field>
        {isPhase && <label className="flex items-center gap-2 text-sm mt-5"><input type="checkbox" checked={form.cascadePhases} onChange={(e) => set('cascadePhases', e.target.checked)} />Cascade end change to later phases</label>}
      </div>
      <ErrorBox error={error} />
      {preview && (
        <div className="mt-4 space-y-3">
          {preview.validation.errors.map((e, i) => <div key={i} className="flex gap-2 text-sm text-red-700"><XOctagon size={15} className="shrink-0 mt-0.5" />{e.message}</div>)}
          {preview.validation.warnings.map((e, i) => <div key={i} className="flex gap-2 text-sm text-amber-700"><AlertTriangle size={15} className="shrink-0 mt-0.5" />{e.message}</div>)}
          {!preview.validation.errors.length && !preview.validation.warnings.length && <div className="flex gap-2 text-sm text-emerald-700"><Check size={15} />Timeline passes realism checks.</div>}
          <div className="text-sm font-medium text-slate-700">{preview.change.affectedTaskCount} tasks affected · roles to notify: {preview.change.affectedRoles.map((r) => <Badge key={r} className="mr-1">{r}</Badge>)}</div>
          <div className="max-h-60 overflow-y-auto border border-slate-100 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left px-3 py-1.5">Task</th><th className="text-left px-3">Owner role</th><th className="text-right px-3">Δ days</th><th className="text-left px-3">New due</th><th className="text-left px-3">Reason</th></tr></thead>
              <tbody>{preview.change.affectedTasks.map((a) => (
                <tr key={a.taskId} className="border-t border-slate-50"><td className="px-3 py-1.5">{a.title}</td><td className="px-3">{a.ownerRole}</td><td className="px-3 text-right tabular">{a.deltaDays > 0 ? '+' : ''}{a.deltaDays}</td><td className="px-3">{fmt.date(a.newDueDate)}</td><td className="px-3 text-slate-500">{a.reason}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">On apply, a <code>aitp.timeline.changed</code> event is emitted so a Power Automate flow can notify affected owners in Teams/Outlook.</p>
        </div>
      )}
    </Modal>
  );
}

export default function Timeline() {
  const { projectId, project, meta, role, notify, refresh } = useApp();
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/timeline`);
  const [edit, setEdit] = useState(null);
  const [taskEdit, setTaskEdit] = useState(null);
  const [selectedPhase, setSelectedPhase] = useState(null);
  const [advance, setAdvance] = useState(false);
  const [justification, setJustification] = useState('');
  const [advErr, setAdvErr] = useState(null);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [newGate, setNewGate] = useState('');

  const curPhase = useMemo(() => data?.phases.find((p) => p.number === project.currentPhase), [data, project]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const sel = selectedPhase || curPhase?.id;
  const phaseName = (id) => `P${data.phases.find((p) => p.id === id)?.number}`;
  const tasks = data.tasks.filter((x) => !onlyFlagged || x.flagged);
  const unmet = curPhase?.gates.filter((g) => !g.met) || [];

  const ack = async (id) => { await api(`/projects/${projectId}/tasks/${id}/acknowledge`, { method: 'POST' }); notify('Change acknowledged'); reload(); };
  const toggleGate = async (g) => { await api(`/projects/${projectId}/phases/${curPhase.id}/gates/${g.id}`, { method: 'PATCH', body: { met: !g.met } }); reload(); refresh(); };
  const addGate = async () => { if (!newGate) return; await api(`/projects/${projectId}/phases/${curPhase.id}/gates`, { method: 'POST', body: { label: newGate } }); setNewGate(''); reload(); };
  const doAdvance = async () => {
    setAdvErr(null);
    try {
      await api(`/projects/${projectId}/phases/advance`, { method: 'POST', body: { override: unmet.length > 0, justification } });
      notify(`Advanced to Phase ${project.currentPhase + 1}`);
      setAdvance(false); refresh();
    } catch (e) { setAdvErr(e); }
  };
  const saveTask = async (vals) => {
    if (taskEdit.id) await api(`/projects/${projectId}/e/task/${taskEdit.id}`, { method: 'PATCH', body: vals });
    else await api(`/projects/${projectId}/e/task`, { method: 'POST', body: vals });
    notify('Task saved'); setTaskEdit(null); reload();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Timeline & task sync" subtitle={data.canEdit ? 'Edit phase / milestone dates per enterprise - dependent tasks across roles are shifted and flagged automatically' : 'Tasks for your role. Date changes made by leads are flagged here for you to acknowledge.'}
        actions={data.canEdit && <Button icon={Plus} onClick={() => setTaskEdit({ phaseId: curPhase?.id })}>New task</Button>} />

      {(data.validation.errors.length > 0 || data.validation.warnings.length > 0) && (
        <Card title="Timeline validation" bodyClass="space-y-1">
          {data.validation.errors.map((e, i) => <div key={i} className="flex gap-2 text-sm text-red-700"><XOctagon size={15} className="shrink-0 mt-0.5" />{e.message}</div>)}
          {data.validation.warnings.map((e, i) => <div key={i} className="flex gap-2 text-sm text-amber-700"><AlertTriangle size={15} className="shrink-0 mt-0.5" />{e.message}</div>)}
        </Card>
      )}

      <div className="grid lg:grid-cols-4 gap-5">
        <Card title="Programme timeline" className="lg:col-span-3">
          <Gantt data={data} canEdit={data.canEdit} selectedPhase={sel} setSelectedPhase={setSelectedPhase}
            onEditPhase={(p) => setEdit({ kind: 'phase', rec: p })} onEditMilestone={(m) => setEdit({ kind: 'milestone', rec: m })} />
        </Card>
        <Card title={`Phase ${project.currentPhase} gate check`} subtitle={meta.phases[project.currentPhase - 1].name}>
          <div className="space-y-2">
            {curPhase?.gates.map((g) => (
              <label key={g.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={g.met} disabled={!data.canManageGates} onChange={() => toggleGate(g)} />
                <span className={g.met ? 'text-slate-500 line-through' : ''}>{g.label}</span>
              </label>
            ))}
          </div>
          {data.canManageGates && (
            <>
              <div className="flex gap-1 mt-3"><Input className="h-8 text-xs" placeholder="Add gate criterion" value={newGate} onChange={(e) => setNewGate(e.target.value)} /><Button size="sm" variant="secondary" onClick={addGate}>Add</Button></div>
              {project.currentPhase < 5 && <Button className="w-full mt-4" icon={ArrowRightCircle} onClick={() => setAdvance(true)}>Advance to Phase {project.currentPhase + 1}</Button>}
            </>
          )}
        </Card>
      </div>

      <Card title="Tasks" subtitle={`${data.stats.total} tasks · ${data.stats.done} done · ${data.stats.overdue} overdue · ${data.stats.flagged} awaiting date-change acknowledgement`}
        actions={<label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} />Only flagged</label>}>
        <Table dense rows={tasks} onRowClick={data.canEdit ? (r) => setTaskEdit(r) : undefined} columns={[
          { key: 'phaseId', label: 'Phase', render: (r) => <Badge tone="indigo">{phaseName(r.phaseId)}</Badge> },
          { key: 'title', label: 'Task', render: (r) => <span className="font-medium">{r.title}</span> },
          { key: 'ownerRole', label: 'Owner role', render: (r) => meta.roles[r.ownerRole]?.label },
          { key: 'startDate', label: 'Start', render: (r) => fmt.dateShort(r.startDate) },
          { key: 'dueDate', label: 'Due', render: (r) => <span className={r.overdue ? 'text-red-600 font-medium' : ''}>{fmt.dateShort(r.dueDate)}</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge value={r.status} /> },
          { key: 'sync', label: 'Change indicator', render: (r) => r.sync ? (
            <div className="text-xs max-w-xs">
              <div className="flex items-center gap-1">
                {r.flagged ? <Badge tone="amber"><Flag size={10} />{r.sync.deltaDays > 0 ? '+' : ''}{r.sync.deltaDays}d</Badge> : <Badge tone="green"><Check size={10} />Acknowledged</Badge>}
                {r.flagged && (data.canEdit || r.ownerRole === role) && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); ack(r.id); }}>Acknowledge</Button>}
              </div>
              <div className="text-slate-500 mt-0.5">{r.sync.reason}</div>
            </div>
          ) : <span className="text-slate-300">–</span> },
        ]} />
      </Card>

      <Card title="Change log" subtitle="Audit trail of timeline changes and synced tasks">
        {data.changes.length ? data.changes.map((c) => (
          <div key={c.id} className="flex gap-3 py-2 border-b border-slate-50 last:border-0 text-sm">
            <History size={15} className="text-slate-400 mt-0.5 shrink-0" />
            <div className="flex-1">
              <div className="text-slate-800">{c.summary} <span className="text-slate-400">({c.mode}{c.cascadePhases ? ', cascaded' : ''})</span></div>
              <div className="text-xs text-slate-500">{c.changedBy?.name} · {fmt.ago(c.changedAt)} · {c.affectedTaskCount} tasks · roles: {c.affectedRoles.join(', ') || '–'}</div>
            </div>
          </div>
        )) : <div className="text-sm text-slate-400">No timeline changes yet</div>}
      </Card>

      {edit && <DateChangeModal target={edit} onClose={() => setEdit(null)} onApplied={() => { setEdit(null); reload(); refresh(); }} />}
      <Modal open={!!taskEdit} onClose={() => setTaskEdit(null)} title={taskEdit?.id ? 'Edit task' : 'New task'} wide>
        {taskEdit && <EntityForm entityKey="task" initial={taskEdit} onSubmit={saveTask} onCancel={() => setTaskEdit(null)} />}
      </Modal>
      <Modal open={advance} onClose={() => setAdvance(false)} title={`Advance to Phase ${project.currentPhase + 1}`}
        footer={<><Button variant="secondary" onClick={() => setAdvance(false)}>Cancel</Button><Button onClick={doAdvance} disabled={unmet.length > 0 && !justification}>{unmet.length ? 'Override & advance' : 'Advance'}</Button></>}>
        {unmet.length ? (
          <div className="space-y-3 text-sm">
            <p className="text-amber-800">{unmet.length} gate criteria are not met:</p>
            <ul className="list-disc ml-5 text-slate-700">{unmet.map((g) => <li key={g.id}>{g.label}</li>)}</ul>
            <p className="text-slate-500 text-xs">Only Steering Committee or Platform Admin can override, with a justification (recorded and sent as an event).</p>
            <Field label="Justification"><Textarea value={justification} onChange={(e) => setJustification(e.target.value)} /></Field>
          </div>
        ) : <p className="text-sm text-slate-700">All gate criteria are met. The project will move to <b>{meta.phases[project.currentPhase]?.name}</b> and role views will update.</p>}
        <div className="mt-3"><ErrorBox error={advErr} /></div>
      </Modal>
    </div>
  );
}
