// Enterprise Setup admin panels: identity provider (SSO) integration, platform admins, enterprises overview.
import { useState } from 'react';
import { Plus, KeyRound, ShieldCheck, Copy, Building2 } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Badge, Loading, ErrorBox } from './ui.jsx';
import { usePackageField } from './FeaturePanels.jsx';

const Check = ({ checked, onChange, children, disabled }) => (
  <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
);

function Form({ fields, submitLabel = 'Create', onSubmit }) {
  const [v, setV] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.default ?? ''])));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setErr(null); setBusy(true); try { await onSubmit(v); } catch (x) { setErr(x); } finally { setBusy(false); } }}>
      <div className="grid sm:grid-cols-2 gap-3">
        {fields.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint} className={f.wide ? 'sm:col-span-2' : ''}>
            {f.options ? <Select options={f.options} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} required={f.required} />
              : <Input type={f.type || 'text'} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} required={f.required} />}
          </Field>
        ))}
      </div>
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit" disabled={busy}>{submitLabel}</Button></div>
    </form>
  );
}

/** Enterprise identity-provider integration: users sign in with their company account, no separate app account. */
export function SsoPanel({ tenantId, data, onSaved }) {
  const { meta, notify } = useApp();
  const init = data.sso;
  const [f, setF] = useState({ ...init, domains: (init.domains || []).join(', ') });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const editable = data.canManageSso;
  const set = (k) => (val) => setF((s) => ({ ...s, [k]: val }));
  const save = async () => {
    setErr(null); setBusy(true);
    try {
      await api(`/tenants/${tenantId}/sso`, { method: 'PUT', body: f });
      notify(f.enabled ? 'Single sign-on enabled' : 'Single sign-on settings saved');
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const loginUrl = `${window.location.origin}${window.location.pathname}`;
  const roleOpts = Object.entries(meta.roles).filter(([k]) => !['platform_admin', 'enterprise_admin'].includes(k)).map(([k, r]) => ({ value: k, label: r.label }));
  return (
    <div className="grid lg:grid-cols-5 gap-5">
      <Card className="lg:col-span-3" title={<span className="flex items-center gap-2"><KeyRound size={15} />Identity provider integration (SSO)</span>}
        subtitle="Let this enterprise's people sign in with their company account - no separate password or account creation in this app"
        actions={init.enabled ? <Badge tone="green">Enabled</Badge> : <Badge>Not enabled</Badge>}>
        <fieldset disabled={!editable} className="space-y-4">
          <Check checked={f.enabled} onChange={set('enabled')}><b>Enable single sign-on for this enterprise</b></Check>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Identity provider">
              <Select value={f.provider} onChange={(e) => set('provider')(e.target.value)} options={Object.entries(data.ssoProviders).map(([k, p]) => ({ value: k, label: p.label }))} />
            </Field>
            {f.provider === 'microsoft' && (
              <Field label="Microsoft Entra tenant ID" hint="Entra admin center → Overview → Tenant ID">
                <Input value={f.entraTenantId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => set('entraTenantId')(e.target.value)} />
              </Field>
            )}
            <Field label="Company email domains" hint="Comma separated, e.g. contoso.com, contoso.co.uk" className={f.provider === 'microsoft' ? 'sm:col-span-2' : ''}>
              <Input value={f.domains} placeholder="contoso.com" onChange={(e) => set('domains')(e.target.value)} />
            </Field>
          </div>
          <div className="rounded-lg border border-slate-100 p-3 space-y-3">
            <Check checked={f.autoProvision} onChange={set('autoProvision')}>
              <b>Just-in-time provisioning</b> - create the user automatically on their first company sign-in
              <div className="text-xs text-slate-500">Otherwise only people already added under Users &amp; roles can sign in.</div>
            </Check>
            {f.autoProvision && (
              <div className="grid sm:grid-cols-2 gap-3 pl-6">
                <Field label="Default role for new users"><Select value={f.defaultRole} onChange={(e) => set('defaultRole')(e.target.value)} options={roleOpts} /></Field>
                <Field label="Default project access">
                  <div className="max-h-24 overflow-y-auto border border-slate-300 rounded-lg p-2 space-y-0.5">
                    {data.projects.map((p) => <Check key={p.id} checked={(f.defaultProjectIds || []).includes(p.id)} onChange={(c) => set('defaultProjectIds')(c ? [...(f.defaultProjectIds || []), p.id] : f.defaultProjectIds.filter((x) => x !== p.id))}>{p.name}</Check>)}
                    {!data.projects.length && <span className="text-xs text-slate-400">No projects yet</span>}
                  </div>
                </Field>
              </div>
            )}
            <Check checked={f.enforce} onChange={set('enforce')}>
              <b>Require SSO</b> - block email &amp; password sign-in for users on these domains
            </Check>
          </div>
        </fieldset>
        <div className="mt-3"><ErrorBox error={err} /></div>
        {editable ? <div className="flex justify-end mt-3"><Button onClick={save} disabled={busy}>Save SSO settings</Button></div>
          : <p className="text-xs text-slate-500 mt-3">Only Platform Admins and Enterprise Admins can change single sign-on.</p>}
        {init.updatedAt && <p className="text-[11px] text-slate-400 mt-2">Last changed {fmt.ago(init.updatedAt)} by {init.updatedBy}</p>}
      </Card>
      <Card className="lg:col-span-2" title={<span className="flex items-center gap-2"><ShieldCheck size={15} />How it works</span>}>
        <ol className="text-sm text-slate-600 space-y-2 list-decimal pl-4">
          {f.provider === 'microsoft' ? <>
            <li>Enter your Microsoft Entra <b>tenant ID</b> and your company <b>email domains</b>, then enable.</li>
            <li>Users open the platform and choose <b>Sign in with your company account</b>, entering their work email.</li>
            <li>They are sent to your Microsoft sign-in page (MFA &amp; Conditional Access apply). Only accounts from <i>your</i> Entra tenant are accepted.</li>
            <li>On first sign-in an Entra admin may need to grant consent for the app once for the organization.</li>
          </> : <>
            <li>Enter your Google Workspace <b>domains</b>, then enable.</li>
            <li>Users choose <b>Sign in with your company account</b> and pick their Workspace account.</li>
            <li>Only accounts managed by your Workspace domain are accepted.</li>
          </>}
          <li>New users get the default role and projects above; adjust them anytime in Users &amp; roles.</li>
        </ol>
        <div className="mt-4 text-xs text-slate-500">Sign-in link to share with your users:</div>
        <div className="flex items-center gap-2 mt-1">
          <code className="flex-1 truncate rounded bg-slate-50 px-2 py-1 text-xs">{loginUrl}</code>
          <Button size="sm" variant="secondary" icon={Copy} onClick={() => { navigator.clipboard?.writeText(loginUrl); notify('Link copied'); }}>Copy</Button>
        </div>
        <p className="text-[11px] text-slate-400 mt-3">Identity tokens are verified against the provider's signing keys and your directory/domain before any account is linked or created. Users from other enterprises can never see this enterprise's data.</p>
      </Card>
    </div>
  );
}

/** Platform administrators (cross-tenant super admins). */
export function PlatformAdminsPanel() {
  const { notify } = useApp();
  const { data, error, loading, reload } = useApi('/platform/admins');
  const [open, setOpen] = useState(false);
  const toggle = async (u) => {
    try { await api(`/platform/admins/${u.id}`, { method: 'PATCH', body: { disabled: !u.disabled } }); notify(u.disabled ? 'Access restored' : 'Access disabled'); reload(); } catch (e) { notify(e.message, 'error'); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  return (
    <Card title="Platform administrators" subtitle="Full access to every enterprise: onboard enterprises, appoint Enterprise Admins and manage the platform"
      actions={<Button size="sm" icon={Plus} onClick={() => setOpen(true)}>Add platform admin</Button>}>
      <Table dense rows={data} columns={[
        { key: 'state', label: '', render: (r) => (r.disabled ? <Badge tone="red">Disabled</Badge> : r.active ? <Badge tone="green">Active</Badge> : <Badge tone="amber">Invited</Badge>) },
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}{r.isYou && <span className="text-xs text-slate-400"> (you)</span>}</span> },
        { key: 'email', label: 'Email' }, { key: 'title', label: 'Title' },
        { key: 'lastSignInAt', label: 'Last sign-in', render: (r) => fmt.ago(r.lastSignInAt) },
        { key: 'act', label: '', render: (r) => !r.isYou && <Button size="sm" variant={r.disabled ? 'secondary' : 'ghost'} onClick={() => toggle(r)}>{r.disabled ? 'Enable' : 'Disable'}</Button> },
      ]} />
      <p className="text-xs text-slate-500 mt-3">New admins sign in with the email you enter here (email &amp; password, verified email required).</p>
      <Modal open={open} onClose={() => setOpen(false)} title="Add platform admin">
        {open && <Form submitLabel="Add admin" fields={[{ key: 'name', label: 'Full name', required: true }, { key: 'email', label: 'Email', type: 'email', required: true }, { key: 'title', label: 'Title', default: 'Platform Admin', wide: true }]}
          onSubmit={async (v) => { await api('/platform/admins', { method: 'POST', body: v }); notify(`${v.email} can now sign in as Platform Admin`); setOpen(false); reload(); }} />}
      </Modal>
    </Card>
  );
}

/** All onboarded enterprises with their Enterprise Admins (Platform Admin only). */
export function EnterprisesPanel() {
  const { notify, reloadMe, refresh } = useApp();
  const { data, error, loading, reload } = useApi('/tenants');
  const [modal, setModal] = useState(null); // { kind: 'admin'|'project'|'tenant'|'edit', tenant }
  const packageField = usePackageField();
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const close = () => setModal(null);
  return (
    <Card title="Enterprises" subtitle="Each enterprise is an isolated tenant - its users only ever see their own enterprise, projects and data"
      actions={<Button size="sm" icon={Plus} onClick={() => setModal({ kind: 'tenant' })}>Onboard enterprise</Button>}>
      <Table rows={data} columns={[
        { key: 'name', label: 'Enterprise', render: (r) => <div><div className="font-medium flex items-center gap-1.5"><Building2 size={13} className="text-slate-400" />{r.name}</div><div className="text-xs text-slate-500">{[r.industry, r.region].filter(Boolean).join(' · ')}</div></div> },
        { key: 'admins', label: 'Enterprise admins', render: (r) => (r.admins?.length ? <div className="text-xs space-y-0.5">{r.admins.map((a) => <div key={a.id}>{a.name} <span className="text-slate-400">{a.email}</span> {a.disabled ? <Badge tone="red">disabled</Badge> : !a.active && <Badge tone="amber">invited</Badge>}</div>)}</div> : <span className="text-xs text-amber-700">None yet</span>) },
        { key: 'sso', label: 'SSO', render: (r) => (r.sso?.enabled ? <Badge tone="green">{r.sso.provider === 'microsoft' ? 'Entra ID' : 'Google'} · {r.sso.domains.join(', ')}</Badge> : <Badge>Off</Badge>) },
        { key: 'userCount', label: 'Users', right: true }, { key: 'projectCount', label: 'Projects', right: true },
        { key: 'act', label: '', render: (r) => <div className="flex gap-1 justify-end"><Button size="sm" variant="ghost" onClick={() => setModal({ kind: 'edit', tenant: r })}>Edit</Button><Button size="sm" variant="secondary" onClick={() => setModal({ kind: 'admin', tenant: r })}>Add admin</Button><Button size="sm" variant="ghost" onClick={() => setModal({ kind: 'project', tenant: r })}>New project</Button></div> },
      ]} />
      <Modal open={!!modal} onClose={close} wide title={modal?.kind === 'tenant' ? 'Onboard a new enterprise' : modal?.kind === 'edit' ? `Edit enterprise · ${modal.tenant.name}` : modal?.kind === 'admin' ? `Add Enterprise Admin · ${modal.tenant.name}` : `Create project · ${modal?.tenant?.name}`}>
        {modal?.kind === 'tenant' && <Form submitLabel="Onboard" fields={[
          { key: 'name', label: 'Enterprise name', required: true, wide: true }, { key: 'industry', label: 'Industry' }, { key: 'region', label: 'Region' }, packageField,
          { key: 'adminName', label: 'Enterprise Admin name' }, { key: 'adminEmail', label: 'Enterprise Admin email', type: 'email', hint: 'Manages this enterprise\'s users, SSO and setup' },
          { key: 'leadName', label: 'AI Transformation Lead name (optional)' }, { key: 'leadEmail', label: 'Lead email (optional)', type: 'email' },
        ]} onSubmit={async (v) => { await api('/tenants', { method: 'POST', body: v }); notify(`${v.name} onboarded`); close(); reload(); reloadMe(); }} />}
        {modal?.kind === 'edit' && <Form submitLabel="Save" fields={[
          { key: 'name', label: 'Enterprise name', required: true, wide: true, default: modal.tenant.name }, { key: 'industry', label: 'Industry', default: modal.tenant.industry || '' }, { key: 'region', label: 'Region', default: modal.tenant.region || '' },
          { key: 'videoFolderUrl', label: 'SharePoint folder for workflow videos (link)', type: 'url', wide: true, default: modal.tenant.videoFolderUrl || '' },
        ]} onSubmit={async (v) => { await api(`/tenants/${modal.tenant.id}`, { method: 'PATCH', body: v }); notify('Enterprise updated'); close(); reload(); reloadMe(); refresh(); }} />}
        {modal?.kind === 'admin' && <Form submitLabel="Add Enterprise Admin" fields={[{ key: 'name', label: 'Full name', required: true }, { key: 'email', label: 'Work email', type: 'email', required: true }, { key: 'title', label: 'Job title', default: 'Enterprise Admin', wide: true }]}
          onSubmit={async (v) => { await api(`/tenants/${modal.tenant.id}/users`, { method: 'POST', body: { ...v, role: 'enterprise_admin' } }); notify(`${v.email} is now an Enterprise Admin of ${modal.tenant.name}`); close(); reload(); }} />}
        {modal?.kind === 'project' && <Form submitLabel="Create project" fields={[{ key: 'name', label: 'Project name', required: true, wide: true }, { key: 'startDate', label: 'Start date', type: 'date', required: true, default: new Date().toISOString().slice(0, 10) }]}
          onSubmit={async (v) => { await api(`/tenants/${modal.tenant.id}/projects`, { method: 'POST', body: v }); notify('Project created - switch to it from the project selector'); close(); reload(); reloadMe(); }} />}
      </Modal>
    </Card>
  );
}
