import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Textarea, Badge, Loading, ErrorBox, PageHeader, Tabs } from '../components/ui.jsx';
import { SsoPanel, PlatformAdminsPanel, EnterprisesPanel } from '../components/AdminPanels.jsx';

function QuickForm({ fields, onSubmit, submitLabel = 'Create' }) {
  const [v, setV] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.default ?? (f.multi ? [] : '')])));
  const [err, setErr] = useState(null);
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setErr(null); try { await onSubmit(v); } catch (x) { setErr(x); } }}>
      <div className="grid sm:grid-cols-2 gap-3">
        {fields.map((f) => (
          <Field key={f.key} label={f.label} className={f.wide ? 'sm:col-span-2' : ''}>
            {f.options && !f.multi ? <Select options={f.options} placeholder={f.required ? undefined : '—'} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} required={f.required} />
              : f.multi ? (
                <div className="max-h-40 overflow-y-auto border border-slate-300 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
                  {f.options.map((o) => <label key={o.value} className="flex gap-2 text-sm items-center"><input type="checkbox" checked={v[f.key].includes(o.value)} onChange={(e) => setV({ ...v, [f.key]: e.target.checked ? [...v[f.key], o.value] : v[f.key].filter((x) => x !== o.value) })} /><span className="truncate">{o.label}</span></label>)}
                </div>
              ) : f.textarea ? <Textarea value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
                : <Input type={f.type || 'text'} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} required={f.required} />}
          </Field>
        ))}
      </div>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit">{submitLabel}</Button></div>
    </form>
  );
}

export default function Setup() {
  const { project, user, meta, notify, refresh, projectId, me, reloadMe } = useApp();
  const [editUser, setEditUser] = useState(null);
  const tenantId = project.tenantId;
  const { data, error, loading, reload } = useApi(`/tenants/${tenantId}/overview`);
  const comms = useApi(`/projects/${projectId}/communities`);
  const [tab, setTab] = useState('units');
  const [modal, setModal] = useState(null);
  const canSetup = ['platform_admin', 'enterprise_admin', 'transformation_lead'].includes(user.role);
  const isPlatformAdmin = user.role === 'platform_admin';
  const canComm = canSetup || user.role === 'change_manager';
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const buOpts = data.businessUnits.map((b) => ({ value: b.id, label: b.name }));
  const tsOpts = data.techStacks.map((t) => ({ value: t.id, label: t.name }));
  const done = (msg) => { notify(msg); setModal(null); reload(); comms.reload(); refresh(); };
  const toggleScope = async (key, id) => {
    const cur = project[key] || [];
    await api(`/projects/${projectId}`, { method: 'PATCH', body: { [key]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } });
    notify('Project scope updated'); refresh(); reload();
  };
  const saveUser = async (v) => {
    await api(`/tenants/${tenantId}/users/${editUser.id}`, { method: 'PATCH', body: { ...v, disabled: v.disabled === 'yes' } });
    notify('User updated'); setEditUser(null); reload(); refresh();
  };
  const post = (kind) => async (v) => { await api(`/tenants/${tenantId}/${kind}`, { method: 'POST', body: v }); done('Created'); };
  const roleOpts = (data.assignableRoles || []).map((k) => ({ value: k, label: meta.roles[k].label }));
  const editRoleOpts = (u) => (roleOpts.some((o) => o.value === u.role) ? roleOpts : [{ value: u.role, label: meta.roles[u.role].label }, ...roleOpts]);

  const FORMS = {
    tenant: { title: 'Onboard a new enterprise', fields: [{ key: 'name', label: 'Enterprise name', required: true }, { key: 'industry', label: 'Industry' }, { key: 'region', label: 'Region' }, { key: 'adminName', label: 'Enterprise Admin name' }, { key: 'adminEmail', label: 'Enterprise Admin email (manages users & SSO)', type: 'email' }, { key: 'leadName', label: 'AI Transformation Lead name' }, { key: 'leadEmail', label: 'Lead email (can sign in)', type: 'email' }], submit: async (v) => { await api('/tenants', { method: 'POST', body: v }); done('Enterprise onboarded - create its first project next'); reloadMe(); } },
    bu: { title: 'Add business / sub-unit', fields: [{ key: 'name', label: 'Name', required: true }, { key: 'code', label: 'Code' }, { key: 'headName', label: 'BU head' }, { key: 'headcount', label: 'Headcount', type: 'number' }, { key: 'parentBuId', label: 'Parent unit', options: buOpts }], submit: post('business-units') },
    ts: { title: 'Configure AI tech stack', fields: [{ key: 'name', label: 'Name (e.g. Microsoft 365 Copilot)', required: true }, { key: 'vendor', label: 'Vendor' }, { key: 'category', label: 'Category', options: ['Assistant', 'Agent Platform', 'Model Platform', 'Assistant / Agents', 'Custom Tool'], default: 'Assistant' }], submit: post('tech-stacks') },
    user: { title: 'Add user', fields: [{ key: 'name', label: 'Full name', required: true }, { key: 'email', label: 'Email / UPN', type: 'email', required: true }, { key: 'role', label: 'Role', options: roleOpts, required: true, default: 'end_user' }, { key: 'title', label: 'Job title' }, { key: 'buId', label: 'Business unit', options: buOpts }, { key: 'projectIds', label: 'Projects (non-leadership roles)', multi: true, wide: true, options: data.projects.map((p) => ({ value: p.id, label: p.name })) }], submit: post('users') },
    project: { title: 'Create project (5-phase journey auto-generated)', fields: [{ key: 'name', label: 'Project name', required: true, wide: true }, { key: 'description', label: 'Description', textarea: true, wide: true }, { key: 'startDate', label: 'Start date', type: 'date', required: true }, { key: 'buIds', label: 'Business units in scope', multi: true, wide: true, options: buOpts }, { key: 'techStackIds', label: 'AI tech stack in scope', multi: true, wide: true, options: tsOpts }], submit: async (v) => { await api(`/tenants/${tenantId}/projects`, { method: 'POST', body: v }); done('Project created - switch to it from the project selector'); reloadMe(); } },
    community: { title: 'Create community', fields: [{ key: 'name', label: 'Name', required: true }, { key: 'type', label: 'Type', options: ['Steering Committee', 'Champion Network', 'Change Network', 'Practice Community', 'BU Community'], default: 'Champion Network' }, { key: 'buId', label: 'Business unit', options: buOpts }, { key: 'memberIds', label: 'Members', multi: true, wide: true, options: data.users.filter((u) => u.allProjects || (u.projectIds || []).includes(projectId)).map((u) => ({ value: u.id, label: `${u.name} (${u.roleLabel})` })) }], submit: async (v) => { await api(`/projects/${projectId}/communities`, { method: 'POST', body: v }); done('Community created'); } },
    baseline: { title: 'Baseline metrics (Phase 1)', fields: [
      { key: 'cycleTimeHours', label: 'Avg. cycle time (hrs)', type: 'number', default: project.baseline.cycleTimeHours },
      { key: 'effortHoursPerMonth', label: 'Manual effort (hrs / month)', type: 'number', default: project.baseline.effortHoursPerMonth },
      { key: 'spendPerMonth', label: 'Process spend / month (USD)', type: 'number', default: project.baseline.spendPerMonth },
      { key: 'hourlyRate', label: 'Loaded hourly rate (USD)', type: 'number', default: project.baseline.hourlyRate },
      { key: 'investment', label: 'Programme investment (USD)', type: 'number', default: project.baseline.investment },
      { key: 'capturedAt', label: 'Captured on', type: 'date', default: project.baseline.capturedAt },
    ], submit: async (v) => { await api(`/projects/${projectId}`, { method: 'PATCH', body: { baseline: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'capturedAt' ? x : Number(x)])) } }); done('Baseline updated'); } },
  };

  const add = (key) => canSetup && <Button size="sm" icon={Plus} onClick={() => setModal(key)}>Add</Button>;

  return (
    <div className="space-y-5">
      <PageHeader title="Enterprise setup" subtitle={`${data.tenant.name} · ${data.tenant.industry} · ${data.tenant.region}`} phases={[1]}
        actions={<>
          {isPlatformAdmin && <Button variant="secondary" icon={Plus} onClick={() => setModal('tenant')}>Onboard enterprise</Button>}
          {canSetup && <Button icon={Plus} onClick={() => setModal('project')}>New project</Button>}
        </>} />
      {isPlatformAdmin && <div className="text-xs text-slate-500">Platform admin: {me.tenants.length} enterprises onboarded. Other enterprises' data is never visible to this enterprise's users.</div>}

      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'units', label: 'Business units', count: data.businessUnits.length },
        { key: 'stack', label: 'AI tech stack', count: data.techStacks.length },
        { key: 'users', label: 'Users & roles', count: data.users.length },
        { key: 'projects', label: 'Projects', count: data.projects.length },
        { key: 'communities', label: 'Communities (this project)', count: comms.data?.length },
        { key: 'baseline', label: 'Baseline' },
        ...(canSetup ? [{ key: 'sso', label: 'Identity & SSO' }] : []),
        ...(isPlatformAdmin ? [{ key: 'enterprises', label: 'All enterprises', count: me.tenants.length }, { key: 'admins', label: 'Platform admins' }] : []),
      ]} />

      {tab === 'sso' && canSetup && <SsoPanel key={JSON.stringify(data.sso)} tenantId={tenantId} data={data} onSaved={reload} />}
      {tab === 'enterprises' && isPlatformAdmin && <EnterprisesPanel />}
      {tab === 'admins' && isPlatformAdmin && <PlatformAdminsPanel />}

      {tab === 'units' && <Card title="Business / sub-units" actions={add('bu')}><Table rows={data.businessUnits} columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'code', label: 'Code' }, { key: 'headName', label: 'Head' },
        { key: 'headcount', label: 'Headcount', right: true, render: (r) => fmt.num(r.headcount) }, { key: 'userCount', label: 'Platform users', right: true },
        { key: 'inProject', label: 'In this project', render: (r) => (canSetup
          ? <button onClick={() => toggleScope('buIds', r.id)}>{project.buIds.includes(r.id) ? <Badge tone="green">In scope ✓</Badge> : <Badge>Add to project</Badge>}</button>
          : project.buIds.includes(r.id) ? <Badge tone="green">In scope</Badge> : '') },
      ]} empty="No business units yet - add the enterprise's sub-units" /></Card>}

      {tab === 'stack' && <Card title="Configured AI tech stack" actions={add('ts')}><Table rows={data.techStacks} columns={[
        { key: 'name', label: 'Tool / platform', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'vendor', label: 'Vendor' }, { key: 'category', label: 'Category' },
        { key: 'models', label: 'Models', render: (r) => <div className="flex flex-wrap gap-1">{(r.models || []).map((m) => <Badge key={m}>{m}</Badge>)}</div> },
        { key: 'status', label: 'Status', render: (r) => <Badge tone="green">{r.status}</Badge> },
        { key: 'inProject', label: 'In this project', render: (r) => (canSetup
          ? <button onClick={() => toggleScope('techStackIds', r.id)}>{project.techStackIds.includes(r.id) ? <Badge tone="green">In scope ✓</Badge> : <Badge>Add to project</Badge>}</button>
          : project.techStackIds.includes(r.id) ? <Badge tone="green">In scope</Badge> : '') },
      ]} empty="No AI tools configured yet (e.g. Microsoft 365 Copilot, Copilot Studio, Claude, Azure OpenAI)" /></Card>}

      {tab === 'users' && <Card title="Users & roles" subtitle={data.sso?.enabled ? `Company SSO is on for ${data.sso.domains.join(', ')} - those users are created automatically on first sign-in${data.sso.autoProvision ? '' : ' (JIT provisioning off: add them here first)'}. Others: invite by email.` : 'Invite people by email - they sign in with that email. Admins, Steering, Transformation Leads and Change Managers see all projects.'} actions={add('user')}><Table dense rows={data.users} onRowClick={canSetup ? (r) => (r.role === 'enterprise_admin' && !roleOpts.some((o) => o.value === 'enterprise_admin') ? notify('Only Platform or Enterprise Admins can change an Enterprise Admin', 'error') : setEditUser(r)) : undefined} columns={[
        { key: 'state', label: '', render: (r) => (r.disabled ? <Badge tone="red">Disabled</Badge> : r.authUid ? <Badge tone="green">Active</Badge> : <Badge tone="amber">Invited</Badge>) },
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'email', label: 'Email', render: (r) => <span>{r.email}{r.ssoProvider && <Badge tone="blue" className="ml-1.5">SSO</Badge>}</span> }, { key: 'roleLabel', label: 'Role', render: (r) => <Badge tone={r.role === 'enterprise_admin' ? 'violet' : r.allProjects ? 'indigo' : 'slate'}>{r.roleLabel}</Badge> },
        { key: 'title', label: 'Title' }, { key: 'buId', label: 'BU', render: (r) => data.businessUnits.find((b) => b.id === r.buId)?.name || '–' },
        { key: 'projects', label: 'Projects', render: (r) => (r.allProjects ? 'All' : (r.projectIds || []).map((id) => data.projects.find((p) => p.id === id)?.name).filter(Boolean).join(', ')) },
      ]} /></Card>}

      {tab === 'projects' && <Card title="Projects (isolated workspaces)"><Table rows={data.projects} columns={[
        { key: 'name', label: 'Project', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'currentPhase', label: 'Phase', render: (r) => <Badge tone="indigo">Phase {r.currentPhase}</Badge> },
        { key: 'startDate', label: 'Start', render: (r) => fmt.date(r.startDate) }, { key: 'buIds', label: 'BUs', right: true, render: (r) => r.buIds.length },
        { key: 'communityCount', label: 'Communities', right: true }, { key: 'status', label: 'Status' },
      ]} /></Card>}

      {tab === 'communities' && <Card title="Communities" subtitle="Used for role-based targeting of assessments, enablement and notifications" actions={canComm && <Button size="sm" icon={Plus} onClick={() => setModal('community')}>Add</Button>}>
        {comms.data ? <Table rows={comms.data} columns={[
          { key: 'name', label: 'Community', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'type', label: 'Type', render: (r) => <Badge tone="violet">{r.type}</Badge> },
          { key: 'members', label: 'Members', render: (r) => <span className="text-xs text-slate-600">{r.members.map((m) => m.name).join(', ')}</span> },
          { key: 'count', label: '#', right: true, render: (r) => r.members.length },
        ]} /> : <Loading />}
      </Card>}

      {tab === 'baseline' && <Card title="Baseline metrics" subtitle="“Where they were” - feeds the ROI report" actions={canSetup && <Button size="sm" onClick={() => setModal('baseline')}>Edit baseline</Button>}>
        <div className="grid sm:grid-cols-3 gap-4 text-sm">
          {[['Cycle time', `${project.baseline.cycleTimeHours} hrs`], ['Manual effort', `${fmt.num(project.baseline.effortHoursPerMonth)} hrs/mo`], ['Process spend', fmt.money(project.baseline.spendPerMonth) + '/mo'], ['Hourly rate', fmt.money(project.baseline.hourlyRate)], ['Investment', fmt.money(project.baseline.investment)], ['Captured', fmt.date(project.baseline.capturedAt)]].map(([l, v]) => (
            <div key={l} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">{l}</div><div className="font-semibold">{v}</div></div>
          ))}
        </div>
      </Card>}

      <Modal open={!!editUser} onClose={() => setEditUser(null)} title={`Edit ${editUser?.name}`} wide>
        {editUser && <QuickForm key={editUser.id} submitLabel="Save" onSubmit={saveUser} fields={[
          { key: 'name', label: 'Full name', required: true, default: editUser.name },
          { key: 'title', label: 'Job title', default: editUser.title || '' },
          { key: 'role', label: 'Role', options: editRoleOpts(editUser), required: true, default: editUser.role },
          { key: 'buId', label: 'Business unit', options: buOpts, default: editUser.buId || '' },
          { key: 'disabled', label: 'Access', options: [{ value: 'no', label: 'Enabled' }, { value: 'yes', label: 'Disabled' }], required: true, default: editUser.disabled ? 'yes' : 'no' },
          { key: 'projectIds', label: 'Projects (non-leadership roles)', multi: true, wide: true, default: editUser.projectIds || [], options: data.projects.map((p) => ({ value: p.id, label: p.name })) },
        ]} />}
      </Modal>
      <Modal open={!!modal} onClose={() => setModal(null)} title={modal && FORMS[modal].title} wide={modal === 'user' || modal === 'project' || modal === 'community'}>
        {modal && <QuickForm key={modal} fields={FORMS[modal].fields} onSubmit={FORMS[modal].submit} />}
      </Modal>
    </div>
  );
}
