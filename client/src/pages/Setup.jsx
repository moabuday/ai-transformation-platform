import { useState } from 'react';
import { Plus, Pencil, Network } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Textarea, Badge, Loading, ErrorBox, PageHeader, Tabs } from '../components/ui.jsx';
import { SsoPanel, PlatformAdminsPanel, EnterprisesPanel } from '../components/AdminPanels.jsx';
import { FieldsManager, ConfirmDelete, RolesPanel, CustomBaselines, customInputs, splitCustom, customColumns } from '../components/SetupExtras.jsx';
import DataStorage from '../components/DataStorage.jsx';
import DirectorySyncPanel from '../components/DirectorySyncPanel.jsx';
import MicrosoftSetup from '../components/MicrosoftSetup.jsx';
import { FeaturesPanel, usePackageField } from '../components/FeaturePanels.jsx';
import { DirectoryPanel, DirectoryImport } from '../components/Directory.jsx';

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
  const { project, user, meta, access, notify, refresh, projectId, me, reloadMe } = useApp();
  const [editUser, setEditUser] = useState(null);
  const tenantId = project.tenantId;
  const { data, error, loading, reload } = useApi(`/tenants/${tenantId}/overview`);
  const comms = useApi(`/projects/${projectId}/communities`);
  const [tab, setTab] = useState('units');
  const [modal, setModal] = useState(null);
  const [edit, setEdit] = useState(null); // { kind, row }
  const [fieldsFor, setFieldsFor] = useState(null); // { kind, title }
  const [del, setDel] = useState(null); // { url, name, message, typeName, kind }
  const canSetup = !!access.setup?.manage;
  const isPlatformAdmin = user.role === 'platform_admin';
  const canComm = !!access.setup?.contribute;
  const packageField = usePackageField();
  const dir = useApi(`/tenants/${tenantId}/directory`, { skip: !canSetup });
  const [importing, setImporting] = useState(false);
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
  const defs = data.customFields || {};
  // What this enterprise's package includes. Anything the server does not mention counts as included.
  const features = { sso: true, customRoles: true, externalStorage: true, videos: true, ...data.tenant.features };
  const saveUser = async (form) => {
    const v = splitCustom(form);
    await api(`/tenants/${tenantId}/users/${editUser.id}`, { method: 'PATCH', body: { ...v, disabled: v.disabled === 'yes' } });
    notify('User updated'); setEditUser(null); reload(); refresh();
  };
  const post = (kind) => async (v) => { await api(`/tenants/${tenantId}/${kind}`, { method: 'POST', body: splitCustom(v) }); done('Created'); };
  const roleOpts = data.roleOptions || [];
  const editRoleOpts = (u) => (roleOpts.some((o) => o.value === u.roleRef) ? roleOpts : [{ value: u.roleRef, label: u.roleLabel }, ...roleOpts]);

  const canEditTenant = ['platform_admin', 'enterprise_admin'].includes(user.role);
  const FORMS = {
    editTenant: { title: 'Edit enterprise', fields: [{ key: 'name', label: 'Enterprise name', required: true, wide: true, default: data.tenant.name }, { key: 'industry', label: 'Industry', default: data.tenant.industry || '' }, { key: 'region', label: 'Region', default: data.tenant.region || '' }, ...(features.videos === false ? [] : [{ key: 'videoFolderUrl', label: 'SharePoint folder for workflow videos (link)', type: 'url', wide: true, default: data.tenant.videoFolderUrl || '' }])], submitLabel: 'Save', submit: async (v) => { await api(`/tenants/${tenantId}`, { method: 'PATCH', body: v }); done('Enterprise updated'); reloadMe(); } },
    tenant: { title: 'Onboard a new enterprise', fields: [{ key: 'name', label: 'Enterprise name', required: true }, { key: 'industry', label: 'Industry' }, { key: 'region', label: 'Region' }, packageField, { key: 'adminName', label: 'Enterprise Admin name' }, { key: 'adminEmail', label: 'Enterprise Admin email (manages users & SSO)', type: 'email' }, { key: 'leadName', label: 'AI Transformation Lead name' }, { key: 'leadEmail', label: 'Lead email (can sign in)', type: 'email' }], submit: async (v) => { await api('/tenants', { method: 'POST', body: v }); done('Enterprise onboarded - create its first project next'); reloadMe(); } },
    bu: { title: 'Add business / sub-unit', fields: [{ key: 'name', label: 'Name', required: true }, { key: 'code', label: 'Code' }, { key: 'headName', label: 'BU head' }, { key: 'headcount', label: 'Headcount', type: 'number' }, { key: 'parentBuId', label: 'Parent unit', options: buOpts }, ...customInputs(defs.businessUnit)], submit: post('business-units') },
    ts: { title: 'Configure AI tech stack', fields: [{ key: 'name', label: 'Name (e.g. Microsoft 365 Copilot)', required: true }, { key: 'vendor', label: 'Vendor' }, { key: 'category', label: 'Category', options: ['Assistant', 'Agent Platform', 'Model Platform', 'Assistant / Agents', 'Custom Tool'], default: 'Assistant' }, ...customInputs(defs.techStack)], submit: post('tech-stacks') },
    user: { title: 'Add user', fields: [{ key: 'name', label: 'Full name', required: true }, { key: 'email', label: 'Email / UPN', type: 'email', required: true }, { key: 'role', label: 'Role', options: roleOpts, required: true, default: 'end_user' }, { key: 'title', label: 'Job title' }, { key: 'buId', label: 'Business unit', options: buOpts }, { key: 'projectIds', label: 'Projects (non-leadership roles)', multi: true, wide: true, options: data.projects.map((p) => ({ value: p.id, label: p.name })) }, ...customInputs(defs.user)], submit: post('users') },
    project: { title: 'Create project (5-phase journey auto-generated)', fields: [{ key: 'name', label: 'Project name', required: true, wide: true }, { key: 'description', label: 'Description', textarea: true, wide: true }, { key: 'startDate', label: 'Start date', type: 'date', required: true }, { key: 'buIds', label: 'Business units in scope', multi: true, wide: true, options: buOpts }, { key: 'techStackIds', label: 'AI tech stack in scope', multi: true, wide: true, options: tsOpts }, ...customInputs(defs.project)], submit: async (v) => { await api(`/tenants/${tenantId}/projects`, { method: 'POST', body: splitCustom(v) }); done('Project created - switch to it from the project selector'); reloadMe(); } },
    community: { title: 'Create community', fields: [{ key: 'name', label: 'Name', required: true }, { key: 'type', label: 'Type', options: ['Steering Committee', 'Champion Network', 'Change Network', 'Practice Community', 'BU Community'], default: 'Champion Network' }, { key: 'buId', label: 'Business unit', options: buOpts }, { key: 'memberIds', label: 'Members', multi: true, wide: true, options: data.users.filter((u) => u.allProjects || (u.projectIds || []).includes(projectId)).map((u) => ({ value: u.id, label: `${u.name} (${u.roleLabel})` })) }, ...customInputs(defs.community)], submit: async (v) => { await api(`/projects/${projectId}/communities`, { method: 'POST', body: splitCustom(v) }); done('Community created'); } },
    baseline: { title: 'Baseline metrics (Phase 1)', fields: [
      { key: 'cycleTimeHours', label: 'Avg. cycle time (hrs)', type: 'number', default: project.baseline.cycleTimeHours },
      { key: 'effortHoursPerMonth', label: 'Manual effort (hrs / month)', type: 'number', default: project.baseline.effortHoursPerMonth },
      { key: 'spendPerMonth', label: 'Process spend / month (USD)', type: 'number', default: project.baseline.spendPerMonth },
      { key: 'hourlyRate', label: 'Loaded hourly rate (USD)', type: 'number', default: project.baseline.hourlyRate },
      { key: 'investment', label: 'Programme investment (USD)', type: 'number', default: project.baseline.investment },
      { key: 'capturedAt', label: 'Captured on', type: 'date', default: project.baseline.capturedAt },
    ], submit: async (v) => { await api(`/projects/${projectId}`, { method: 'PATCH', body: { baseline: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'capturedAt' ? x : Number(x)])) } }); done('Baseline updated'); } },
  };

  // ---- editing existing records ----
  const members = data.users.filter((u) => u.allProjects || (u.projectIds || []).includes(projectId)).map((u) => ({ value: u.id, label: `${u.name} (${u.roleLabel})` }));
  const text = (key, label, row, extra = {}) => ({ key, label, default: row[key] ?? '', ...extra });
  const EDITS = {
    units: (r) => ({ url: `/tenants/${tenantId}/business-units/${r.id}`, fields: [text('name', 'Name', r, { required: true }), text('code', 'Code', r), text('headName', 'BU head', r), text('headcount', 'Headcount', r, { type: 'number' }), text('parentBuId', 'Parent unit', r, { options: buOpts.filter((o) => o.value !== r.id) }), ...customInputs(defs.businessUnit, r.custom)] }),
    stack: (r) => ({ url: `/tenants/${tenantId}/tech-stacks/${r.id}`, fields: [text('name', 'Name', r, { required: true }), text('vendor', 'Vendor', r), text('category', 'Category', r), text('status', 'Status', r), ...customInputs(defs.techStack, r.custom)] }),
    projects: (r) => ({ url: `/tenants/${tenantId}/projects/${r.id}`, fields: [text('name', 'Project name', r, { required: true, wide: true }), text('description', 'Description', r, { textarea: true, wide: true }), text('status', 'Status', r), ...customInputs(defs.project, r.custom)] }),
    communities: (r) => ({ url: `/projects/${projectId}/communities/${r.id}`, fields: [text('name', 'Name', r, { required: true }), text('type', 'Type', r), text('buId', 'Business unit', r, { options: buOpts }), { key: 'memberIds', label: 'Members', multi: true, wide: true, default: r.memberIds || [], options: members }, ...customInputs(defs.community, r.custom)] }),
  };
  const saveEdit = (url) => async (v) => {
    await api(url, { method: 'PATCH', body: splitCustom(v) });
    notify('Saved'); setEdit(null); reload(); comms.reload(); refresh(); reloadMe();
  };
  const DELETES = {
    units: (r) => ({ url: `/tenants/${tenantId}/business-units/${r.id}`, message: 'Its users and communities stay, without a business unit.' }),
    stack: (r) => ({ url: `/tenants/${tenantId}/tech-stacks/${r.id}`, message: 'It is removed from every project that uses it.' }),
    projects: (r) => ({ url: `/tenants/${tenantId}/projects/${r.id}`, typeName: true, message: 'This permanently deletes the project and everything in it: phases, tasks, assessments, KPIs, videos and reports. It cannot be undone.' }),
    communities: (r) => ({ url: `/projects/${projectId}/communities/${r.id}`, message: 'Its members stay as users.' }),
    users: (r) => ({ url: `/tenants/${tenantId}/users/${r.id}`, message: `${r.email} will no longer be able to access this enterprise.` }),
  };
  const askDelete = (kind, row) => setDel({ kind, name: row.name, ...DELETES[kind](row) });
  const afterDelete = async () => {
    const { kind } = del;
    setDel(null); notify('Deleted');
    await reloadMe(); reload();
    // Deleting a project may remove the one being viewed; reloadMe already moves to another.
    if (kind !== 'projects') { comms.reload(); refresh(); }
  };
  const editColumn = (kind, allowed = canSetup) => ({ key: 'edit', label: '', render: (r) => allowed && (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="ghost" onClick={() => setEdit({ kind, row: r })}>Edit</Button>
      {(kind === 'projects' ? data.canDeleteProjects : canSetup) && <Button size="sm" variant="ghost" onClick={() => askDelete(kind, r)}>Delete</Button>}
    </div>
  ) });
  const userColumn = { key: 'act', label: '', render: (r) => canSetup && (r.role !== 'enterprise_admin' || data.canManageSettings) && (
    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
      <Button size="sm" variant="ghost" onClick={() => setEditUser(r)}>Edit</Button>
      {r.id !== user.id && <Button size="sm" variant="ghost" onClick={() => askDelete('users', r)}>Delete</Button>}
    </div>
  ) };
  const fieldsButton = (kind, title) => data.canManageSettings && <Button size="sm" variant="secondary" onClick={() => setFieldsFor({ kind, title })}>Custom fields</Button>;
  const editDef = edit && EDITS[edit.kind](edit.row);

  const add = (key) => canSetup && <Button size="sm" icon={Plus} onClick={() => setModal(key)}>Add</Button>;

  return (
    <div className="space-y-5">
      <PageHeader title="Enterprise setup" subtitle={[data.tenant.name, data.tenant.industry, data.tenant.region].filter(Boolean).join(' · ')} phases={[1]}
        actions={<>
          {canEditTenant && <Button variant="secondary" icon={Pencil} onClick={() => setModal('editTenant')}>Edit enterprise</Button>}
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
        ...(data.canManageSettings ? [{ key: 'microsoft', label: 'Microsoft setup' }] : []),
        ...(canSetup && features.directory ? [{ key: 'directory', label: 'Company directory' }] : []),
        ...(canSetup && features.sso ? [{ key: 'sso', label: 'Identity & SSO' }] : []),
        ...(data.canManageSettings && features.customRoles ? [{ key: 'roles', label: 'Roles & permissions' }] : []),
        ...(data.canManageSettings && features.externalStorage ? [{ key: 'storage', label: 'Data storage' }] : []),
        ...(isPlatformAdmin ? [{ key: 'enterprises', label: 'All enterprises', count: me.tenants.length }, { key: 'features', label: 'Packages & features' }, { key: 'admins', label: 'Platform admins' }] : []),
      ]} />

      {tab === 'sso' && canSetup && features.sso && <SsoPanel key={JSON.stringify(data.sso)} tenantId={tenantId} data={data} onSaved={reload} />}
      {tab === 'sso' && canSetup && features.sso && <DirectoryPanel tenantId={tenantId} entraTenantId={data.sso?.entraTenantId || ''} ssoProvider={data.sso?.provider} />}
      {tab === 'microsoft' && data.canManageSettings && <MicrosoftSetup key={tenantId} tenantId={tenantId} tenantName={data.tenant.name} features={features} />}
      {tab === 'directory' && canSetup && features.directory && <DirectorySyncPanel key={tenantId} tenantId={tenantId} data={data} />}
      {tab === 'features' && isPlatformAdmin && <FeaturesPanel />}
      {tab === 'storage' && data.canManageSettings && features.externalStorage && <DataStorage key={tenantId} tenantId={tenantId} onChanged={() => { reload(); refresh(); }} />}
      {tab === 'enterprises' && isPlatformAdmin && <EnterprisesPanel />}
      {tab === 'admins' && isPlatformAdmin && <PlatformAdminsPanel />}
      {tab === 'roles' && data.canManageSettings && features.customRoles && <RolesPanel key={tenantId} tenantId={tenantId} data={data} onSaved={() => { reload(); refresh(); }} />}

      {tab === 'units' && <Card title="Business / sub-units" actions={<div className="flex gap-2">{fieldsButton('businessUnit', 'Business units')}{add('bu')}</div>}><Table rows={data.businessUnits} columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'code', label: 'Code' }, { key: 'headName', label: 'Head' },
        { key: 'headcount', label: 'Headcount', right: true, render: (r) => fmt.num(r.headcount) }, { key: 'userCount', label: 'Platform users', right: true },
        { key: 'inProject', label: 'In this project', render: (r) => (canSetup
          ? <button onClick={() => toggleScope('buIds', r.id)}>{project.buIds.includes(r.id) ? <Badge tone="green">In scope ✓</Badge> : <Badge>Add to project</Badge>}</button>
          : project.buIds.includes(r.id) ? <Badge tone="green">In scope</Badge> : '') },
        ...customColumns(defs.businessUnit), editColumn('units'),
      ]} empty="No business units yet - add the enterprise's sub-units" /></Card>}

      {tab === 'stack' && <Card title="Configured AI tech stack" actions={<div className="flex gap-2">{fieldsButton('techStack', 'AI tech stack')}{add('ts')}</div>}><Table rows={data.techStacks} columns={[
        { key: 'name', label: 'Tool / platform', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'vendor', label: 'Vendor' }, { key: 'category', label: 'Category' },
        { key: 'models', label: 'Models', render: (r) => <div className="flex flex-wrap gap-1">{(r.models || []).map((m) => <Badge key={m}>{m}</Badge>)}</div> },
        { key: 'status', label: 'Status', render: (r) => <Badge tone="green">{r.status}</Badge> },
        { key: 'inProject', label: 'In this project', render: (r) => (canSetup
          ? <button onClick={() => toggleScope('techStackIds', r.id)}>{project.techStackIds.includes(r.id) ? <Badge tone="green">In scope ✓</Badge> : <Badge>Add to project</Badge>}</button>
          : project.techStackIds.includes(r.id) ? <Badge tone="green">In scope</Badge> : '') },
        ...customColumns(defs.techStack), editColumn('stack'),
      ]} empty="No AI tools configured yet (e.g. Microsoft 365 Copilot, Copilot Studio, Claude, Azure OpenAI)" /></Card>}

      {tab === 'users' && <Card title="Users & roles" subtitle={data.sso?.enabled ? `Company SSO is on for ${data.sso.domains.join(', ')} - those users are created automatically on first sign-in${data.sso.autoProvision ? '' : ' (JIT provisioning off: add them here first)'}. Others: invite by email.` : 'Invite people by email - they sign in with that email. Admins, Steering, Transformation Leads and Change Managers see all projects.'} actions={<div className="flex gap-2">{fieldsButton('user', 'Users')}{canSetup && features.sso && dir.data?.connected && <Button size="sm" variant="secondary" icon={Network} onClick={() => setImporting(true)}>Add from directory</Button>}{add('user')}</div>}><Table dense rows={data.users} onRowClick={canSetup ? (r) => (r.role === 'enterprise_admin' && !roleOpts.some((o) => o.value === 'enterprise_admin') ? notify('Only Platform or Enterprise Admins can change an Enterprise Admin', 'error') : setEditUser(r)) : undefined} columns={[
        { key: 'state', label: '', render: (r) => (r.disabled ? <Badge tone="red">Disabled</Badge> : r.authUid ? <Badge tone="green">Active</Badge> : <Badge tone="amber">Invited</Badge>) },
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'email', label: 'Email', render: (r) => <span>{r.email}{r.ssoProvider && <Badge tone="blue" className="ml-1.5">SSO</Badge>}{r.entraObjectId && <Badge tone="violet" className="ml-1.5">Entra</Badge>}</span> }, { key: 'roleLabel', label: 'Role', render: (r) => <Badge tone={r.role === 'enterprise_admin' ? 'violet' : r.allProjects ? 'indigo' : 'slate'}>{r.roleLabel}</Badge> },
        { key: 'title', label: 'Title' }, { key: 'buId', label: 'BU', render: (r) => data.businessUnits.find((b) => b.id === r.buId)?.name || '–' },
        { key: 'projects', label: 'Projects', render: (r) => (r.allProjects ? 'All' : (r.projectIds || []).map((id) => data.projects.find((p) => p.id === id)?.name).filter(Boolean).join(', ')) },
        ...customColumns(defs.user), userColumn,
      ]} /></Card>}

      {tab === 'projects' && <Card title="Projects (isolated workspaces)" actions={fieldsButton('project', 'Projects')}><Table rows={data.projects} columns={[
        { key: 'name', label: 'Project', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'currentPhase', label: 'Phase', render: (r) => <Badge tone="indigo">Phase {r.currentPhase}</Badge> },
        { key: 'startDate', label: 'Start', render: (r) => fmt.date(r.startDate) }, { key: 'buIds', label: 'BUs', right: true, render: (r) => r.buIds.length },
        { key: 'communityCount', label: 'Communities', right: true }, { key: 'status', label: 'Status' },
        ...customColumns(defs.project), editColumn('projects'),
      ]} /></Card>}

      {tab === 'communities' && <Card title="Communities" subtitle="Used for role-based targeting of assessments, enablement and notifications" actions={<div className="flex gap-2">{fieldsButton('community', 'Communities')}{canComm && <Button size="sm" icon={Plus} onClick={() => setModal('community')}>Add</Button>}</div>}>
        {comms.data ? <Table rows={comms.data} columns={[
          { key: 'name', label: 'Community', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'type', label: 'Type', render: (r) => <Badge tone="violet">{r.type}</Badge> },
          { key: 'members', label: 'Members', render: (r) => <span className="text-xs text-slate-600">{r.members.map((m) => m.name).join(', ')}</span> },
          { key: 'count', label: '#', right: true, render: (r) => r.members.length },
          ...customColumns(defs.community), editColumn('communities', canComm),
        ]} /> : <Loading />}
      </Card>}

      {tab === 'baseline' && <CustomBaselines canEdit={canSetup} />}

      {tab === 'baseline' && <Card title="Baseline metrics" subtitle="“Where they were” - feeds the ROI report" actions={canSetup && <Button size="sm" onClick={() => setModal('baseline')}>Edit baseline</Button>}>
        <div className="grid sm:grid-cols-3 gap-4 text-sm">
          {[['Cycle time', `${project.baseline.cycleTimeHours} hrs`], ['Manual effort', `${fmt.num(project.baseline.effortHoursPerMonth)} hrs/mo`], ['Process spend', fmt.money(project.baseline.spendPerMonth) + '/mo'], ['Hourly rate', fmt.money(project.baseline.hourlyRate)], ['Investment', fmt.money(project.baseline.investment)], ['Captured', fmt.date(project.baseline.capturedAt)]].map(([l, v]) => (
            <div key={l} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">{l}</div><div className="font-semibold">{v}</div></div>
          ))}
        </div>
      </Card>}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Edit ${edit?.row.name || ''}`} wide>
        {edit && <QuickForm key={edit.row.id} submitLabel="Save" fields={editDef.fields} onSubmit={saveEdit(editDef.url)} />}
      </Modal>
      {importing && <DirectoryImport tenantId={tenantId} roleOptions={roleOpts} buOptions={buOpts} projects={data.projects} defaultProjectIds={[projectId]}
        onClose={() => setImporting(false)} onDone={(msg) => { notify(msg); setImporting(false); reload(); refresh(); }} />}
      {del && <ConfirmDelete key={del.url} target={del} onClose={() => setDel(null)} onDone={afterDelete} />}
      {fieldsFor && <FieldsManager tenantId={tenantId} kind={fieldsFor.kind} title={fieldsFor.title} defs={defs[fieldsFor.kind]} onClose={() => setFieldsFor(null)} onSaved={() => { notify('Fields saved'); setFieldsFor(null); reload(); }} />}
      <Modal open={!!editUser} onClose={() => setEditUser(null)} title={`Edit ${editUser?.name}`} wide>
        {editUser && <QuickForm key={editUser.id} submitLabel="Save" onSubmit={saveUser} fields={[
          { key: 'name', label: 'Full name', required: true, default: editUser.name },
          { key: 'title', label: 'Job title', default: editUser.title || '' },
          { key: 'role', label: 'Role', options: editRoleOpts(editUser), required: true, default: editUser.roleRef },
          { key: 'buId', label: 'Business unit', options: buOpts, default: editUser.buId || '' },
          { key: 'disabled', label: 'Access', options: [{ value: 'no', label: 'Enabled' }, { value: 'yes', label: 'Disabled' }], required: true, default: editUser.disabled ? 'yes' : 'no' },
          { key: 'projectIds', label: 'Projects (non-leadership roles)', multi: true, wide: true, default: editUser.projectIds || [], options: data.projects.map((p) => ({ value: p.id, label: p.name })) },
          ...customInputs(defs.user, editUser.custom),
        ]} />}
      </Modal>
      <Modal open={!!modal} onClose={() => setModal(null)} title={modal && FORMS[modal].title} wide={modal === 'user' || modal === 'project' || modal === 'community'}>
        {modal && <QuickForm key={modal} fields={FORMS[modal].fields} onSubmit={FORMS[modal].submit} submitLabel={FORMS[modal].submitLabel} />}
      </Modal>
    </div>
  );
}
