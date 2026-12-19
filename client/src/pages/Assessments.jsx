import { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { CheckCircle2, ClipboardList, Plus, Trash2, Send } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Field, Input, Select, Textarea, Badge, Loading, ErrorBox, PageHeader, Tabs, Table, Progress, Empty, cx } from '../components/ui.jsx';
import { ChartBox, SERIES, tooltip, legend, axisProps, barRadius } from '../components/charts.jsx';
import { DirectoryPicker } from '../components/Directory.jsx';

const SCALE = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];

function TakeAssessment({ asg, onDone }) {
  const { meta, projectId, notify } = useApp();
  const [answers, setAnswers] = useState({});
  const [err, setErr] = useState(null);
  const qs = asg.template.questions;
  const byDim = meta.dimensions.map((d) => ({ ...d, qs: qs.filter((q) => q.dimension === d.key) })).filter((d) => d.qs.length);
  const submit = async () => {
    setErr(null);
    try {
      await api(`/projects/${projectId}/assessment-assignments/${asg.id}/responses`, { method: 'POST', body: { answers } });
      notify('Assessment submitted - thank you!');
      onDone();
    } catch (e) { setErr(e); }
  };
  return (
    <div className="space-y-5">
      <Progress value={(Object.keys(answers).length / qs.length) * 100} label={`${Object.keys(answers).length}/${qs.length}`} />
      {byDim.map((d) => (
        <div key={d.key}>
          <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700 mb-2">{d.label}</div>
          <div className="space-y-3">
            {d.qs.map((q) => (
              <div key={q.id} className="rounded-lg border border-slate-100 p-3">
                <div className="text-sm text-slate-800 mb-2">{q.text}{q.custom && <Badge tone="violet" className="ml-2">custom</Badge>}</div>
                <div className="grid grid-cols-5 gap-1">
                  {SCALE.map((s, i) => (
                    <button key={s} type="button" onClick={() => setAnswers({ ...answers, [q.id]: i + 1 })}
                      className={cx('rounded-md border px-1 py-1.5 text-[11px] leading-tight', answers[q.id] === i + 1 ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-200 text-slate-600 hover:border-indigo-300')}>
                      <div className="font-semibold">{i + 1}</div>{s}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button icon={Send} onClick={submit} disabled={Object.keys(answers).length < qs.length}>Submit responses</Button></div>
    </div>
  );
}

function Mine() {
  const { projectId, meta } = useApp();
  const { data, loading, reload } = useApi(`/projects/${projectId}/assessments/mine`);
  const [taking, setTaking] = useState(null);
  if (loading && !data) return <Loading />;
  if (!data.length) return <Card><Empty title="No assessments assigned to you">Assessments are assigned by Transformation Leads and Change Managers to users, roles, BUs or communities.</Empty></Card>;
  return (
    <div className="grid md:grid-cols-2 gap-4">
      {data.map((a) => (
        <Card key={a.id} title={a.title} subtitle={`${a.template?.name} · ${a.template?.questions.length} questions${a.dueDate ? ` · due ${fmt.date(a.dueDate)}` : ''}`}
          actions={a.response ? <Badge tone="green"><CheckCircle2 size={11} />Submitted</Badge> : <Button size="sm" onClick={() => setTaking(a)}>Start</Button>}>
          {a.response ? (
            <div className="space-y-1">
              <div className="text-sm">Your overall score: <b>{a.response.overall}</b> / 100</div>
              {Object.entries(a.response.dimensionScores).map(([k, v]) => (
                <div key={k} className="flex items-center gap-2 text-xs"><span className="w-44 truncate text-slate-500">{meta.dimensions.find((d) => d.key === k)?.label}</span><Progress value={v} color={SERIES[0]} label={String(v)} className="flex-1" /></div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">{a.template?.description}</p>}
        </Card>
      ))}
      <Modal open={!!taking} onClose={() => setTaking(null)} title={taking?.title} wide>
        {taking && <TakeAssessment asg={taking} onDone={() => { setTaking(null); reload(); }} />}
      </Modal>
    </div>
  );
}

function Results() {
  const { projectId, meta } = useApp();
  const { data, loading } = useApi(`/projects/${projectId}/assessments/results`);
  if (loading && !data) return <Loading />;
  if (data.scope === 'self') return <Card><Empty title="Aggregated results are visible to Steering, Transformation and Change roles" /></Card>;
  const dimData = meta.dimensions.map((d) => ({ dim: d.label.split(/[ ,&]/)[0], Baseline: data.baseline.dimensions[d.key], Current: data.current.dimensions[d.key] }));
  const groupLabel = Object.fromEntries(meta.stakeholderGroups.map((g) => [g.key, g.label]));
  return (
    <div className="space-y-5">
      <div className="grid sm:grid-cols-4 gap-3">
        <Card><div className="text-xs text-slate-500">Baseline readiness</div><div className="text-2xl font-semibold">{fmt.num(data.baseline.overall, 1)}</div></Card>
        <Card><div className="text-xs text-slate-500">Current readiness</div><div className="text-2xl font-semibold">{fmt.num(data.current.overall, 1)}</div><div className="text-xs text-[#006c10]">{data.current.overall && data.baseline.overall ? `${data.current.overall - data.baseline.overall >= 0 ? '+' : ''}${fmt.num(data.current.overall - data.baseline.overall, 1)} pts` : ''}</div></Card>
        <Card><div className="text-xs text-slate-500">Completion</div><div className="text-2xl font-semibold">{fmt.pct(data.completion.rate)}</div><div className="text-xs text-slate-500">{data.completion.completed}/{data.completion.targeted} targeted</div></Card>
        <Card><div className="text-xs text-slate-500">People responded (latest)</div><div className="text-2xl font-semibold">{data.current.responses}</div></Card>
      </div>
      <Card title="Readiness by dimension" subtitle="0-100 · baseline assessments vs. latest response per person">
        <ChartBox height={260}>
          <BarChart data={dimData} barGap={2}>
            <CartesianGrid vertical={false} /><XAxis dataKey="dim" {...axisProps} /><YAxis domain={[0, 100]} {...axisProps} width={30} />
            {tooltip((v) => fmt.num(v, 1))}{legend}
            <Bar dataKey="Baseline" fill="#b0b7c3" radius={barRadius} maxBarSize={22} />
            <Bar dataKey="Current" fill={SERIES[0]} radius={barRadius} maxBarSize={22} />
          </BarChart>
        </ChartBox>
      </Card>
      <div className="grid md:grid-cols-2 gap-5">
        <Card title="By business unit">{data.current.byBu.map((b) => <div key={b.key} className="flex items-center gap-2 text-sm py-1"><span className="w-40 truncate">{b.label}</span><Progress value={b.overall} color={SERIES[0]} label={fmt.num(b.overall, 1)} className="flex-1" /><span className="text-xs text-slate-400 w-10 text-right">n={b.n}</span></div>)}</Card>
        <Card title="By stakeholder group">{data.current.byGroup.map((b) => <div key={b.key} className="flex items-center gap-2 text-sm py-1"><span className="w-48 truncate">{groupLabel[b.key] || b.key}</span><Progress value={b.overall} color={SERIES[0]} label={fmt.num(b.overall, 1)} className="flex-1" /><span className="text-xs text-slate-400 w-10 text-right">n={b.n}</span></div>)}</Card>
      </div>
    </div>
  );
}

function Assignments({ templates }) {
  const { access, projectId, lookups, meta, notify, role, tenant, refresh } = useApp();
  const { data, loading, reload } = useApi(`/projects/${projectId}/assessment-assignments`);
  // Only asked when the enterprise has Identity & SSO; a 403 just hides the directory section.
  const dir = useApi(`/projects/${projectId}/directory`, { skip: !access.assessments?.manage || tenant?.features?.sso === false });
  const [picked, setPicked] = useState({ users: [], groups: [] });
  const [open, setOpen] = useState(false);
  const blank = { templateIds: [], title: '', dueDate: '', isBaseline: false, targets: { userIds: [], roles: [], buIds: [], communityIds: [] } };
  const [f, setF] = useState(blank);
  const [tplFilter, setTplFilter] = useState('');
  const [err, setErr] = useState(null);
  const toggle = (k, id) => setF({ ...f, targets: { ...f.targets, [k]: f.targets[k].includes(id) ? f.targets[k].filter((x) => x !== id) : [...f.targets[k], id] } });
  const submit = async () => {
    setErr(null);
    try {
      const body = { ...f, targets: { ...f.targets, entraUserIds: picked.users.map((u) => u.id), entraGroups: picked.groups } };
      const r = await api(`/projects/${projectId}/assessment-assignments`, { method: 'POST', body });
      const left = r.notAdded?.length ? ` · ${r.notAdded.length} from the directory not added (${r.notAdded[0].reason.toLowerCase()})` : '';
      notify((r.assignmentCount > 1 ? `${r.assignmentCount} assessments assigned to ${r.recipientCount} people each` : `Assigned to ${r.recipientCount} people`) + left, left ? 'error' : undefined);
      setOpen(false); setF(blank); setPicked({ users: [], groups: [] }); reload();
      if (picked.users.length || picked.groups.length) refresh();
    } catch (e) { setErr(e); }
  };
  if (loading && !data) return <Loading />;
  const Pick = ({ k, label, opts }) => (
    <Field label={label}>
      <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-300 p-2 space-y-0.5">
        {opts.map((o) => <label key={o.id} className="flex gap-2 text-xs items-center"><input type="checkbox" checked={f.targets[k].includes(o.id)} onChange={() => toggle(k, o.id)} /><span className="truncate">{o.name}</span></label>)}
      </div>
    </Field>
  );
  return (
    <Card title="Assignments & completion" actions={!!access.assessments?.manage && <Button size="sm" icon={Plus} onClick={() => setOpen(true)}>Assign assessment</Button>}>
      <Table rows={data} columns={[
        { key: 'title', label: 'Assignment', render: (r) => <div><div className="font-medium">{r.title}</div><div className="text-xs text-slate-500">{r.templateName}</div></div> },
        { key: 'targets', label: 'Targets', render: (r) => <div className="text-xs text-slate-600">{[r.targets.roles.length && `${r.targets.roles.length} roles`, r.targets.buIds.length && `${r.targets.buIds.length} BUs`, r.targets.communityIds.length && `${r.targets.communityIds.length} communities`, r.targets.userIds.length && `${r.targets.userIds.length} users`, r.targets.entraGroups?.length && `Entra: ${r.targets.entraGroups.map((g) => g.name).join(', ')}`].filter(Boolean).join(' · ')}</div> },
        { key: 'isBaseline', label: '', render: (r) => r.isBaseline && <Badge tone="blue">Baseline</Badge> },
        { key: 'dueDate', label: 'Due', render: (r) => fmt.date(r.dueDate) },
        { key: 'rate', label: 'Completion', render: (r) => <div className="w-44"><Progress value={r.rate} color={SERIES[0]} label={`${r.completed}/${r.targeted}`} /></div> },
      ]} />
      <Modal open={open} onClose={() => setOpen(false)} title="Assign assessment" wide footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={submit} disabled={!f.templateIds.length}>{f.templateIds.length > 1 ? `Assign ${f.templateIds.length} assessments` : 'Assign'}</Button></>}>
        <div className="grid sm:grid-cols-3 gap-3 mb-3">
          <Field label={`Templates (${f.templateIds.length} selected - one assignment is created per template)`} className="sm:col-span-3">
            <div className="rounded-lg border border-slate-300">
              <div className="flex items-center gap-2 border-b border-slate-100 p-1.5">
                <Input className="h-7 text-xs" placeholder="Filter templates…" value={tplFilter} onChange={(e) => setTplFilter(e.target.value)} />
                <Button size="sm" variant="ghost" onClick={() => setF({ ...f, templateIds: [...new Set([...f.templateIds, ...templates.filter((t) => t.name.toLowerCase().includes(tplFilter.toLowerCase())).map((t) => t.id)])] })}>Select all</Button>
                <Button size="sm" variant="ghost" onClick={() => setF({ ...f, templateIds: [] })} disabled={!f.templateIds.length}>Clear</Button>
              </div>
              <div className="max-h-44 overflow-y-auto p-2 grid sm:grid-cols-2 gap-x-4 gap-y-1">
                {templates.filter((t) => t.name.toLowerCase().includes(tplFilter.toLowerCase())).map((t) => (
                  <label key={t.id} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" checked={f.templateIds.includes(t.id)} onChange={() => setF({ ...f, templateIds: f.templateIds.includes(t.id) ? f.templateIds.filter((x) => x !== t.id) : [...f.templateIds, t.id] })} />
                    <span>{t.name} <span className="text-xs text-slate-400">· {t.kind} · {t.questions.length} q</span></span>
                  </label>
                ))}
              </div>
            </div>
          </Field>
          <Field label="Due date" className="sm:col-start-3 sm:row-start-2"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
          <Field label={f.templateIds.length > 1 ? 'Title prefix (optional)' : 'Title (optional)'} className="sm:col-span-2 sm:row-start-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm mt-5"><input type="checkbox" checked={f.isBaseline} onChange={(e) => setF({ ...f, isBaseline: e.target.checked })} />Counts as baseline</label>
        </div>
        <div className="grid sm:grid-cols-4 gap-3">
          <Pick k="roles" label="Roles" opts={Object.entries(meta.roles).filter(([k]) => !['platform_admin'].includes(k)).map(([k, r]) => ({ id: k, name: r.label }))} />
          <Pick k="buIds" label="Business units" opts={lookups.businessUnit} />
          <Pick k="communityIds" label="Communities" opts={lookups.community} />
          <Pick k="userIds" label="Specific users" opts={lookups.user} />
        </div>
        {dir.data?.connected && (
          <Field label="From your company directory (Entra ID)" className="mt-3">
            <DirectoryPicker base={`/projects/${projectId}/directory`} value={picked} onChange={setPicked} />
            <span className="block text-[11px] text-slate-400 mt-1">{dir.data.canAddUsers
              ? 'People not yet on the platform are added as users of this project. Groups are read now, including nested groups.'
              : 'Only people who are already users of this project are assigned. Groups are read now, including nested groups.'}</span>
          </Field>
        )}
        <div className="mt-3"><ErrorBox error={err} /></div>
      </Modal>
    </Card>
  );
}

function Builder({ templates, onSaved }) {
  const { meta, projectId, notify } = useApp();
  const [f, setF] = useState({ name: '', description: '', baseTemplateIds: [], dimensions: [], questionIds: [], customQuestions: [], tenantWide: false });
  const [cq, setCq] = useState({ dimension: 'strategy', text: '' });
  const [err, setErr] = useState(null);
  const tog = (k, v) => setF((s) => ({ ...s, [k]: s[k].includes(v) ? s[k].filter((x) => x !== v) : [...s[k], v] }));
  const fromBase = useMemo(() => new Set(templates.filter((t) => f.baseTemplateIds.includes(t.id)).flatMap((t) => t.questionIds)), [templates, f.baseTemplateIds]);
  const selected = meta.questionBank.filter((q) => (fromBase.has(q.id) || f.questionIds.includes(q.id)) && (!f.dimensions.length || f.dimensions.includes(q.dimension)));
  const total = selected.length + f.customQuestions.filter((c) => !f.dimensions.length || f.dimensions.includes(c.dimension)).length;
  const save = async () => {
    setErr(null);
    try { await api(`/projects/${projectId}/assessment-templates`, { method: 'POST', body: f }); notify('Custom assessment saved to library'); onSaved(); setF({ ...f, name: '', description: '', customQuestions: [], questionIds: [] }); } catch (e) { setErr(e); }
  };
  const std = templates.filter((t) => t.kind !== 'custom');
  return (
    <div className="grid lg:grid-cols-3 gap-5">
      <Card title="1 · Combine assessment types" subtitle="Pick standard & stakeholder templates to merge">
        <div className="space-y-1.5">{std.map((t) => <label key={t.id} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.baseTemplateIds.includes(t.id)} onChange={() => tog('baseTemplateIds', t.id)} /><span>{t.name}<span className="text-xs text-slate-400"> · {t.questions.length} q</span></span></label>)}</div>
        <div className="text-xs font-medium text-slate-500 mt-4 mb-1.5">2 · Limit to dimensions (optional)</div>
        <div className="space-y-1">{meta.dimensions.map((d) => <label key={d.key} className="flex gap-2 text-sm"><input type="checkbox" checked={f.dimensions.includes(d.key)} onChange={() => tog('dimensions', d.key)} />{d.label}</label>)}</div>
      </Card>
      <Card title="3 · Fine-tune questions" subtitle="Add any bank question or write your own" className="lg:col-span-2">
        <div className="max-h-72 overflow-y-auto border border-slate-100 rounded-lg divide-y divide-slate-50">
          {meta.questionBank.filter((q) => !f.dimensions.length || f.dimensions.includes(q.dimension)).map((q) => (
            <label key={q.id} className="flex gap-2 px-3 py-1.5 text-sm items-start">
              <input type="checkbox" className="mt-1" checked={fromBase.has(q.id) || f.questionIds.includes(q.id)} disabled={fromBase.has(q.id)} onChange={() => tog('questionIds', q.id)} />
              <span className="flex-1">{q.text}</span>
              <Badge>{meta.dimensions.find((d) => d.key === q.dimension)?.label.split(/[ ,&]/)[0]}</Badge>
            </label>
          ))}
        </div>
        <div className="flex gap-2 mt-3">
          <Select className="w-48" value={cq.dimension} onChange={(e) => setCq({ ...cq, dimension: e.target.value })} options={meta.dimensions.map((d) => ({ value: d.key, label: d.label }))} />
          <Input placeholder="Custom question text" value={cq.text} onChange={(e) => setCq({ ...cq, text: e.target.value })} />
          <Button variant="secondary" icon={Plus} onClick={() => { if (cq.text) { setF({ ...f, customQuestions: [...f.customQuestions, cq] }); setCq({ ...cq, text: '' }); } }}>Add</Button>
        </div>
        {f.customQuestions.map((c, i) => <div key={i} className="flex items-center gap-2 text-sm mt-1.5"><Badge tone="violet">custom</Badge><span className="flex-1">{c.text}</span><button onClick={() => setF({ ...f, customQuestions: f.customQuestions.filter((_, j) => j !== i) })} className="text-slate-400 hover:text-red-600"><Trash2 size={14} /></button></div>)}
        <div className="grid sm:grid-cols-2 gap-3 mt-4 border-t border-slate-100 pt-4">
          <Field label="Assessment name *"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        <label className="flex gap-2 text-sm mt-2"><input type="checkbox" checked={f.tenantWide} onChange={(e) => setF({ ...f, tenantWide: e.target.checked })} />Share with all projects in this enterprise</label>
        <div className="mt-3"><ErrorBox error={err} /></div>
        <div className="flex items-center justify-between mt-3"><span className="text-sm text-slate-600"><b>{total}</b> questions selected</span><Button onClick={save} disabled={!f.name || !total}>Save to library</Button></div>
      </Card>
    </div>
  );
}

export default function Assessments() {
  const { access, projectId, role, user, meta } = useApp();
  const tpl = useApi(`/projects/${projectId}/assessment-templates`);
  const [tab, setTab] = useState('mine');
  const tabs = [{ key: 'mine', label: 'My assessments' }];
  if (user.fullVisibility) tabs.push({ key: 'results', label: 'Results' }, { key: 'assign', label: 'Assignments' });
  tabs.push({ key: 'library', label: 'Template library', count: tpl.data?.length });
  if (!!access.assessments?.manage) tabs.push({ key: 'builder', label: 'Custom builder' });
  return (
    <div>
      <PageHeader title="Readiness assessments" subtitle={`7 dimensions · ${meta.stakeholderGroups.length} stakeholder-specific types · custom builder`} phases={[1, 5]} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'mine' && <Mine />}
      {tab === 'results' && <Results />}
      {tab === 'assign' && tpl.data && <Assignments templates={tpl.data} />}
      {tab === 'library' && tpl.data && (
        <Card title="Template library">
          <Table rows={tpl.data} columns={[
            { key: 'name', label: 'Template', render: (r) => <div><div className="font-medium flex items-center gap-1.5"><ClipboardList size={13} className="text-slate-400" />{r.name}</div><div className="text-xs text-slate-500">{r.description}</div></div> },
            { key: 'kind', label: 'Type', render: (r) => <Badge tone={r.kind === 'custom' ? 'violet' : r.kind === 'standard' ? 'indigo' : 'blue'}>{r.kind}</Badge> },
            { key: 'dimensions', label: 'Dimensions', render: (r) => <span className="text-xs">{r.dimensions.length}</span> },
            { key: 'questions', label: 'Questions', right: true, render: (r) => r.questions.length },
            { key: 'by', label: 'Created by', render: (r) => r.createdByName || 'Platform standard' },
          ]} />
        </Card>
      )}
      {tab === 'builder' && tpl.data && <Builder templates={tpl.data} onSaved={tpl.reload} />}
      {tpl.error && <ErrorBox error={tpl.error} />}
    </div>
  );
}
