// Company directory (Microsoft Entra ID): connect it, search people and groups, and add them as users.
import { useEffect, useState } from 'react';
import { Search, Users, User, X, PlugZap, Network, UserPlus } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Select, Badge, Loading, ErrorBox, Modal, cx } from './ui.jsx';

/** Enterprise Setup → Identity & SSO: connect an app registration so the platform can read the directory. */
export function DirectoryPanel({ tenantId, entraTenantId, ssoProvider }) {
  const { notify } = useApp();
  const { data, error, reload } = useApi(`/tenants/${tenantId}/directory`);
  const [clientId, setClientId] = useState(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { if (data && clientId === null) setClientId(data.clientId); }, [data, clientId]);
  if (error) return <Card title="Company directory"><ErrorBox error={error} /></Card>;
  if (!data) return <Card title="Company directory"><Loading /></Card>;
  const base = `/tenants/${tenantId}/directory`;
  const run = async (name, work) => {
    setBusy(name); setErr(null);
    try { await work(); } catch (e) { setErr(e); } finally { setBusy(null); }
  };
  const test = () => run('test', async () => notify((await api(`${base}/test`, { method: 'POST', body: { clientId, secret } })).message));
  const save = (e) => {
    e.preventDefault();
    run('save', async () => { await api(base, { method: 'PUT', body: { clientId, secret } }); setSecret(''); notify('Company directory connected'); reload(); });
  };
  const disconnect = () => run('off', async () => { await api(base, { method: 'PUT', body: { enabled: false } }); notify('Company directory disconnected'); reload(); });
  const noTenant = ssoProvider !== 'microsoft' || !entraTenantId;
  return (
    <Card title={<span className="flex items-center gap-2"><Network size={15} />Company directory (Microsoft Entra ID)</span>}
      subtitle="Search your Entra users and groups right inside the platform when adding users or assigning work, instead of copying their details"
      actions={data.connected ? <Badge tone="green">Connected</Badge> : <Badge>Not connected</Badge>}>
      {noTenant ? (
        <p className="text-sm text-slate-600">Choose <b>Microsoft Entra ID</b> above, enter your tenant ID and save. Then connect your directory here.</p>
      ) : (
        <form onSubmit={save} className="space-y-3">
          <ol className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2 list-decimal pl-7 space-y-0.5">
            <li>In the Entra admin center, go to App registrations → New registration (single tenant, no redirect address).</li>
            <li>API permissions → Add → Microsoft Graph → <b>Application permissions</b>: <code>User.Read.All</code> and <code>GroupMember.Read.All</code>. Then <b>Grant admin consent</b>.</li>
            <li>Certificates &amp; secrets → New client secret. Paste the application (client) ID and the secret value below.</li>
          </ol>
          <fieldset disabled={!data.canManage} className="grid sm:grid-cols-3 gap-3">
            <Field label="Entra tenant ID" hint="From Identity & SSO above"><Input value={entraTenantId} readOnly className="bg-slate-50" /></Field>
            <Field label="Application (client) ID"><Input required value={clientId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setClientId(e.target.value)} /></Field>
            <Field label="Client secret" hint={data.hasSecret ? 'Saved. Leave blank to keep it.' : 'Encrypted, and never shown again.'}>
              <Input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </Field>
          </fieldset>
          <ErrorBox error={err} />
          {data.canManage ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {data.connected && <Button type="button" variant="ghost" disabled={!!busy} onClick={disconnect}>Disconnect</Button>}
              <Button type="button" variant="secondary" icon={PlugZap} disabled={!!busy || !clientId} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
              <Button type="submit" disabled={!!busy}>{busy === 'save' ? 'Connecting…' : data.connected ? 'Save' : 'Connect directory'}</Button>
            </div>
          ) : <p className="text-xs text-slate-500">Only Platform Admins and Enterprise Admins can connect the company directory.</p>}
          {data.connectedAt && <p className="text-[11px] text-slate-400">Connected {fmt.ago(data.connectedAt)} by {data.connectedBy}</p>}
        </form>
      )}
    </Card>
  );
}

/** Wait until typing pauses before searching. */
function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/**
 * Search the directory and pick people and groups.
 * @param base   '/tenants/:id/directory' or '/projects/:id/directory'
 * @param value  { users: [{ id, name, email }], groups: [{ id, name }] }
 */
export function DirectoryPicker({ base, value, onChange, allowGroups = true }) {
  const [type, setType] = useState('users');
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim());
  const [state, setState] = useState({ loading: false, error: null, results: [] });
  const [peek, setPeek] = useState(null); // { group, users, loading, error }

  useEffect(() => {
    if (type === 'users' && term.length < 2) { setState({ loading: false, error: null, results: [] }); return undefined; }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`${base}/search?type=${type}&q=${encodeURIComponent(term)}`)
      .then((r) => alive && setState({ loading: false, error: null, results: type === 'users' ? r.users : r.groups }))
      .catch((error) => alive && setState({ loading: false, error, results: [] }));
    return () => { alive = false; };
  }, [base, type, term]);

  const has = (kind, id) => value[kind].some((x) => x.id === id);
  const toggle = (kind, item) => onChange({ ...value, [kind]: has(kind, item.id) ? value[kind].filter((x) => x.id !== item.id) : [...value[kind], item] });
  const showMembers = async (group) => {
    setPeek({ group, loading: true });
    try { setPeek({ group, ...(await api(`${base}/groups/${group.id}/members`)) }); } catch (error) { setPeek({ group, error }); }
  };

  return (
    <div className="rounded-lg border border-slate-300">
      <div className="flex items-center gap-2 border-b border-slate-100 p-1.5">
        {allowGroups && (
          <div className="flex rounded-md bg-slate-100 p-0.5 text-xs shrink-0" role="tablist">
            {[['users', 'People', User], ['groups', 'Groups', Users]].map(([k, l, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={type === k} onClick={() => setType(k)}
                className={cx('flex items-center gap-1 rounded px-2 py-1', type === k ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500')}><Icon size={12} />{l}</button>
            ))}
          </div>
        )}
        <div className="relative flex-1">
          <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input className="h-7 text-xs pl-7" placeholder={type === 'users' ? 'Search by name or email…' : 'Search groups by name…'} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="max-h-52 overflow-y-auto divide-y divide-slate-50">
        {state.loading && <div className="px-3 py-2 text-xs text-slate-400">Searching your directory…</div>}
        {state.error && <div className="p-2"><ErrorBox error={state.error} /></div>}
        {!state.loading && !state.error && type === 'users' && term.length < 2 && <div className="px-3 py-2 text-xs text-slate-400">Type at least 2 letters of a name or email.</div>}
        {!state.loading && !state.error && state.results.length === 0 && (type === 'groups' || term.length >= 2) && <div className="px-3 py-2 text-xs text-slate-400">No matches in your directory.</div>}
        {!state.loading && state.results.map((r) => (type === 'users' ? (
          <label key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50">
            <input type="checkbox" checked={has('users', r.id)} disabled={r.otherEnterprise} onChange={() => toggle('users', { id: r.id, name: r.name, email: r.email })} />
            <span className="min-w-0 flex-1"><span className="font-medium">{r.name}</span> <span className="text-xs text-slate-500">{r.email}</span>
              {(r.jobTitle || r.department) && <span className="block text-[11px] text-slate-400 truncate">{[r.jobTitle, r.department].filter(Boolean).join(' · ')}</span>}</span>
            {r.platformUserId && <Badge tone="green">On platform</Badge>}
            {r.otherEnterprise && <Badge tone="amber">Another enterprise</Badge>}
          </label>
        ) : (
          <div key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50">
            <input type="checkbox" aria-label={`Select ${r.name}`} checked={has('groups', r.id)} onChange={() => toggle('groups', { id: r.id, name: r.name })} />
            <span className="min-w-0 flex-1"><span className="font-medium">{r.name}</span> <Badge className="ml-1">{r.kind}</Badge>
              {r.description && <span className="block text-[11px] text-slate-400 truncate">{r.description}</span>}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => showMembers(r)}>Members</Button>
          </div>
        )))}
      </div>
      {(value.users.length > 0 || value.groups.length > 0) && (
        <div className="flex flex-wrap gap-1 border-t border-slate-100 p-1.5">
          {value.groups.map((g) => <Chip key={g.id} icon={Users} label={g.name} onRemove={() => toggle('groups', g)} />)}
          {value.users.map((u) => <Chip key={u.id} icon={User} label={u.name} title={u.email} onRemove={() => toggle('users', u)} />)}
        </div>
      )}
      <Modal open={!!peek} onClose={() => setPeek(null)} title={peek ? `Members of ${peek.group.name}` : ''}>
        {peek?.loading && <Loading />}
        {peek?.error && <ErrorBox error={peek.error} />}
        {peek?.users && (
          <div className="space-y-2">
            <p className="text-xs text-slate-500">{peek.users.length} people, including those in nested groups{peek.truncated ? ' (only the first 2,000 are read)' : ''}.{peek.skipped ? ` ${peek.skipped} without an email address are left out.` : ''}</p>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-50 rounded-lg border border-slate-100">
              {peek.users.map((u) => (
                <div key={u.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="flex-1 min-w-0 truncate"><span className="font-medium">{u.name}</span> <span className="text-xs text-slate-500">{u.email}</span></span>
                  {u.platformUserId && <Badge tone="green">On platform</Badge>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Chip({ icon: Icon, label, title, onRemove }) {
  return (
    <span title={title} className="inline-flex items-center gap-1 rounded-md bg-indigo-50 text-indigo-800 px-1.5 py-0.5 text-xs">
      <Icon size={11} />{label}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="hover:text-red-600"><X size={11} /></button>
    </span>
  );
}

/** Users & roles → Add from directory: pick people or whole groups and create their accounts in one go. */
export function DirectoryImport({ tenantId, roleOptions, buOptions, projects, defaultProjectIds = [], onClose, onDone }) {
  const [picked, setPicked] = useState({ users: [], groups: [] });
  const [role, setRole] = useState('end_user');
  const [buId, setBuId] = useState('');
  const [projectIds, setProjectIds] = useState(defaultProjectIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api(`/tenants/${tenantId}/directory/import`, { method: 'POST', body: { userIds: picked.users.map((u) => u.id), groupIds: picked.groups.map((g) => g.id), role, buId: buId || null, projectIds } });
      const parts = [`${r.created} added`, r.existing && `${r.existing} already on the platform`, r.skipped.length && `${r.skipped.length} skipped (${r.skipped[0].reason.toLowerCase()})`, r.noEmail && `${r.noEmail} without an email address left out`, r.truncated && 'large groups were capped at 2,000 people'].filter(Boolean);
      onDone(parts.join(' · '));
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const count = picked.users.length + picked.groups.length;
  return (
    <Modal open onClose={onClose} title="Add users from your company directory" wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={UserPlus} onClick={submit} disabled={!count || busy}>{busy ? 'Adding…' : picked.groups.length ? 'Add people and group members' : `Add ${picked.users.length || ''} ${picked.users.length === 1 ? 'person' : 'people'}`}</Button></>}>
      <div className="space-y-3">
        <p className="text-xs text-slate-500">Pick people, or whole groups to add everyone in them (nested groups included). Name, email and job title come from Entra ID. People who are already users keep their role and gain the projects below.</p>
        <DirectoryPicker base={`/tenants/${tenantId}/directory`} value={picked} onChange={setPicked} />
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Role for new users"><Select value={role} onChange={(e) => setRole(e.target.value)} options={roleOptions} /></Field>
          <Field label="Business unit"><Select value={buId} onChange={(e) => setBuId(e.target.value)} options={buOptions} placeholder="—" /></Field>
          <Field label="Projects (non-leadership roles)" className="sm:col-span-2">
            <div className="max-h-28 overflow-y-auto border border-slate-300 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
              {projects.map((p) => <label key={p.id} className="flex gap-2 text-sm items-center"><input type="checkbox" checked={projectIds.includes(p.id)} onChange={(e) => setProjectIds(e.target.checked ? [...projectIds, p.id] : projectIds.filter((x) => x !== p.id))} /><span className="truncate">{p.name}</span></label>)}
            </div>
          </Field>
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
