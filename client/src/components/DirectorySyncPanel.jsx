// Enterprise Setup → Company directory: connect Microsoft Entra ID, review what would change, apply it, and browse
// the org chart, people, groups and licenses. Nothing changes in the platform until the admin applies the preview.
import { useMemo, useState } from 'react';
import { ChevronRight, ChevronDown, RefreshCw, CheckCircle2, XCircle, Search, PlugZap } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Select, Badge, Loading, ErrorBox, Empty, Table, Tabs } from './ui.jsx';

const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

const PERMISSIONS = [
  ['User.Read.All', 'people, departments, titles, managers'],
  ['Group.Read.All', 'groups and their members'],
  ['Organization.Read.All', 'license names (Copilot, E5 …)'],
  ['AuditLog.Read.All', 'optional: last sign-in (needs Entra ID P1)'],
];

function Connection({ tenantId, dir, onChanged }) {
  const { notify } = useApp();
  const c = dir.connection;
  const [form, setForm] = useState({ tenantId: c?.config.tenantId || '', clientId: c?.config.clientId || '', clientSecret: '' });
  const [details, setDetails] = useState(c?.options.details || { profile: true, groups: true, licenses: true, activity: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const config = { tenantId: form.tenantId, clientId: form.clientId };
  const run = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); } };

  if (!dir.canConnect) return <Card title="Connection"><p className="text-sm text-slate-600">{c ? `Connected to Entra tenant ${c.config.tenantId}.` : 'Not connected yet.'} Only an Enterprise Admin can change the connection.</p></Card>;
  return (
    <Card title="Connect your Microsoft Entra directory" subtitle="Use an app registration in your own directory. The secret is encrypted and never shown again.">
      <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 mb-4 max-w-2xl">
        <summary className="cursor-pointer font-medium text-slate-700">App registration permissions (read-only)</summary>
        <p className="mt-2">Entra admin center → App registrations → your app → API permissions → Microsoft Graph → <b>Application permissions</b>, then <b>Grant admin consent</b>:</p>
        <ul className="list-disc ml-5 mt-1 space-y-0.5">{PERMISSIONS.map(([p, why]) => <li key={p}><b>{p}</b> - {why}</li>)}</ul>
      </details>
      <div className="grid sm:grid-cols-2 gap-3 max-w-2xl">
        <Field label="Directory (tenant) ID"><Input value={form.tenantId} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setForm({ ...form, tenantId: e.target.value })} /></Field>
        <Field label="Application (client) ID"><Input value={form.clientId} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setForm({ ...form, clientId: e.target.value })} /></Field>
        <Field label="Client secret" hint={c ? `Saved: ${c.secretHint}. Leave empty to keep it.` : undefined} className="sm:col-span-2"><Input type="password" autoComplete="new-password" value={form.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} /></Field>
      </div>
      <fieldset className="mt-4 max-w-2xl">
        <legend className="text-xs font-medium text-slate-600 mb-1">What to read</legend>
        {Object.entries(dir.details).map(([k, text]) => (
          <label key={k} className="flex items-start gap-2 text-sm text-slate-700 py-0.5"><input type="checkbox" className="mt-1" checked={details[k] !== false} onChange={(e) => setDetails({ ...details, [k]: e.target.checked })} /><span>{text}</span></label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2 mt-4">
        <Button variant="secondary" icon={PlugZap} disabled={busy} onClick={() => run(async () => setResult(await api(`/tenants/${tenantId}/directory-sync/test`, { method: 'POST', body: { config, clientSecret: form.clientSecret } })))}>Test connection</Button>
        <Button disabled={busy} onClick={() => run(async () => { await api(`/tenants/${tenantId}/directory-sync`, { method: 'PUT', body: { config, clientSecret: form.clientSecret, options: { details } } }); notify('Directory connection saved'); setForm({ ...form, clientSecret: '' }); onChanged(); })}>Save connection</Button>
        {c && <Button variant="ghost" disabled={busy} onClick={() => run(async () => { if (!window.confirm('Disconnect the directory? People already synced stay in the platform.')) return; await api(`/tenants/${tenantId}/directory-sync`, { method: 'DELETE' }); notify('Directory disconnected'); onChanged(); })}>Disconnect</Button>}
      </div>
      <div className="mt-3 max-w-2xl"><ErrorBox error={error} /></div>
      {result && (
        <div className="mt-3 max-w-2xl rounded-lg border border-slate-200 p-3 text-sm">
          <div className="font-medium">{result.organization || 'Connected'}{result.userCount != null ? ` · ${result.userCount} users` : ''}</div>
          <ul className="mt-1 space-y-0.5">{result.permissions.map((p) => (
            <li key={p.label} className="flex items-start gap-1.5 text-xs">{p.ok ? <CheckCircle2 size={14} className="text-emerald-600 mt-0.5" /> : <XCircle size={14} className="text-amber-600 mt-0.5" />}<span><b>{p.label}</b> - {p.detail}</span></li>
          ))}</ul>
        </div>
      )}
    </Card>
  );
}

const CATS = [
  ['businessUnits', 'Create business units from departments', (r) => `${r.name} (${r.count} people)`],
  ['newPeople', 'Add people who are not on the platform yet', (r) => `${r.name} · ${r.department || 'no department'} · joins as ${r.role}`],
  ['updatePeople', 'Update titles, departments and details of existing users', (r) => `${r.name}: ${Object.entries(r.changes).filter(([k]) => k !== 'linked').map(([k, [from, to]]) => `${k} ${from ? `${from} → ` : ''}${to}`).join(', ') || 'link to directory'}`],
  ['reportingLines', 'Set reporting lines (who reports to whom)', (r) => `${r.name} → ${r.manager}${r.from ? ` (was ${r.from})` : ''}`],
  ['leavers', 'Disable people who left or whose account is disabled', (r) => {
    const owns = Object.entries(r.owns || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`);
    return `${r.name} - ${r.reason}${owns.length ? ` · still owns ${owns.join(', ')}` : ''}`;
  }],
  ['seats', 'Record Microsoft 365 Copilot seats per department (license tracking)', (r) => `${r.department}: ${r.seats} seat${r.seats > 1 ? 's' : ''}`],
  ['communities', 'Create or update communities from directory groups', (r) => `${r.name} · ${r.members} members · ${r.action}`],
  ['waves', 'Add a rollout wave for each department that has none', (r) => `${r.department} · ${r.people} people`],
];

function Sync({ tenantId, dir, onChanged }) {
  const { notify, refresh } = useApp();
  const plan = useApi(`/tenants/${tenantId}/directory-sync/plan`);
  const [picked, setPicked] = useState({ businessUnits: true, newPeople: true, updatePeople: true, reportingLines: true, leavers: false, seats: true, communities: true, waves: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const c = dir.connection;
  const run = async (fn) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); } };
  if (!c) return <Card><Empty title="Connect the directory first">Use the Connection tab.</Empty></Card>;
  const p = plan.data;
  const total = p ? Object.entries(p.counts).filter(([k]) => picked[k]).reduce((n, [, v]) => n + v, 0) : 0;
  return (
    <div className="space-y-4">
      <Card title="Directory sync" subtitle={`Last sync ${ago(c.lastSyncAt)}${c.lastStats ? ` · ${c.lastStats.people} people, ${c.lastStats.groups} groups` : ''}. The directory is also refreshed automatically every day; that never changes platform users.`}
        actions={<Button icon={RefreshCw} disabled={busy} onClick={() => run(async () => { const r = await api(`/tenants/${tenantId}/directory-sync/sync`, { method: 'POST' }); notify(`Synced ${r.people} people and ${r.groups} groups`); plan.reload(); onChanged(); })}>{busy ? 'Syncing…' : 'Sync now'}</Button>}>
        {c.lastStatus === 'error' && <p className="text-sm text-red-700">Last sync failed: {c.lastError}</p>}
        {(c.lastWarnings || []).map((w) => <p key={w} className="text-xs text-amber-700">{w}</p>)}
        <ErrorBox error={error} />
      </Card>
      <Card title="What would change in the platform" subtitle="Tick what you want to apply. Nothing is changed until you press Apply.">
        {plan.loading && !p ? <Loading /> : !p?.syncedAt ? <Empty title="Press Sync now">The first sync copies your directory so changes can be previewed.</Empty> : (
          <div className="space-y-3">
            {CATS.map(([key, label, line]) => (
              <details key={key} className="rounded-lg border border-slate-200 px-3 py-2">
                <summary className="flex items-center gap-2 cursor-pointer text-sm">
                  <input type="checkbox" checked={!!picked[key]} disabled={!p.counts[key]} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked({ ...picked, [key]: e.target.checked })} />
                  <span className="font-medium text-slate-800">{label}</span><Badge tone={p.counts[key] ? 'indigo' : 'slate'}>{p.counts[key]}</Badge>
                </summary>
                <ul className="mt-2 text-xs text-slate-600 space-y-0.5 max-h-48 overflow-y-auto">
                  {p[key].slice(0, 100).map((r, i) => <li key={`${r.email || r.name}-${i}`}>{line(r)}</li>)}
                  {p.counts[key] > 100 && <li className="text-slate-400">…and {p.counts[key] - 100} more</li>}
                  {!p.counts[key] && <li className="text-slate-400">Nothing to do.</li>}
                </ul>
              </details>
            ))}
            {p.notes.registeredElsewhere.length > 0 && <p className="text-xs text-amber-700">{p.notes.registeredElsewhere.length} people already use the platform in another enterprise and were skipped.</p>}
            {p.notes.notInScope > 0 && <p className="text-xs text-slate-500">{p.notes.notInScope} people are outside the groups chosen under Rules and were not listed.</p>}
            <Button disabled={busy || !total} onClick={() => run(async () => {
              if (picked.leavers && p.counts.leavers && !window.confirm(`${p.counts.leavers} people will be disabled and can no longer sign in. Continue?`)) return;
              const r = await api(`/tenants/${tenantId}/directory-sync/apply`, { method: 'POST', body: { include: Object.keys(picked).filter((k) => picked[k] && p.counts[k]) } });
              notify(`Applied: ${Object.entries(r).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing to change'}`); plan.reload(); refresh();
            })}>Apply {total} selected changes</Button>
          </div>
        )}
      </Card>
    </div>
  );
}

function Rules({ tenantId, dir, roleOptions, projects, onChanged }) {
  const { notify } = useApp();
  const c = dir.connection;
  const [o, setO] = useState(c?.options);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!c) return <Card><Empty title="Connect the directory first">Use the Connection tab.</Empty></Card>;
  const roles = roleOptions.filter((r) => r.value !== 'enterprise_admin');
  const groups = dir.groups;
  const roleOf = (gid) => o.groupRoles.find((r) => r.groupId === gid)?.role || '';
  const setRole = (gid, role) => setO({ ...o, groupRoles: [...o.groupRoles.filter((r) => r.groupId !== gid), ...(role ? [{ groupId: gid, role }] : [])] });
  const toggle = (key, id) => setO({ ...o, [key]: (o[key] || []).includes(id) ? o[key].filter((x) => x !== id) : [...(o[key] || []), id] });
  return (
    <Card title="Rules for adding people" subtitle="These decide who the sync proposes to add and what role they get.">
      <div className="space-y-4 max-w-2xl">
        <Field label="Role for new people"><Select options={roles} value={o.defaultRole} onChange={(e) => setO({ ...o, defaultRole: e.target.value })} /></Field>
        <Field label="Projects new people can open" hint="Leave empty to add them to no project; admins can add them later.">
          <div className="max-h-32 overflow-y-auto border border-slate-300 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
            {projects.map((p) => <label key={p.id} className="flex gap-2 text-sm items-center"><input type="checkbox" checked={o.defaultProjectIds.includes(p.id)} onChange={() => toggle('defaultProjectIds', p.id)} /><span className="truncate">{p.name}</span></label>)}
          </div>
        </Field>
        <label className="flex gap-2 text-sm items-center"><input type="checkbox" checked={o.includeGuests} onChange={(e) => setO({ ...o, includeGuests: e.target.checked })} />Include guest accounts (people from other companies)</label>
        <label className="flex gap-2 text-sm items-center"><input type="checkbox" checked={o.autoRefresh} onChange={(e) => setO({ ...o, autoRefresh: e.target.checked })} />Refresh the directory copy every day</label>
        <Field label="Only add people who are in these groups" hint="Leave all unticked to allow everyone in the directory.">
          {groups.length ? (
            <div className="max-h-40 overflow-y-auto border border-slate-300 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
              {groups.map((g) => <label key={g.id} className="flex gap-2 text-sm items-center"><input type="checkbox" checked={o.importGroupIds.includes(g.id)} onChange={() => toggle('importGroupIds', g.id)} /><span className="truncate">{g.name} <span className="text-slate-400">({g.memberCount ?? '?'})</span></span></label>)}
            </div>
          ) : <p className="text-xs text-slate-500">Groups appear after the first sync.</p>}
        </Field>
        <Field label="Make these groups communities" hint="Each ticked group becomes a community in your projects, and its members are kept in step with the group.">
          {groups.length ? (
            <div className="max-h-40 overflow-y-auto border border-slate-300 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
              {groups.map((g) => <label key={g.id} className="flex gap-2 text-sm items-center"><input type="checkbox" checked={(o.communityGroupIds || []).includes(g.id)} onChange={() => toggle('communityGroupIds', g.id)} /><span className="truncate">{g.name}</span></label>)}
            </div>
          ) : <p className="text-xs text-slate-500">Groups appear after the first sync.</p>}
        </Field>
        <Field label="Roles from groups" hint="A new person gets the role of the first matching group below.">
          <div className="space-y-1.5">
            {groups.slice(0, 40).map((g) => (
              <div key={g.id} className="flex items-center gap-2 text-sm"><span className="flex-1 truncate">{g.name}</span>
                <Select className="w-52" options={[{ value: '', label: 'No role change' }, ...roles]} value={roleOf(g.id)} onChange={(e) => setRole(g.id, e.target.value)} /></div>
            ))}
            {groups.length > 40 && <p className="text-xs text-slate-400">Showing the first 40 groups.</p>}
          </div>
        </Field>
        <ErrorBox error={error} />
        <Button disabled={busy} onClick={async () => { setBusy(true); setError(null); try { await api(`/tenants/${tenantId}/directory-sync/options`, { method: 'PATCH', body: o }); notify('Rules saved'); onChanged(); } catch (e) { setError(e); } finally { setBusy(false); } }}>Save rules</Button>
      </div>
    </Card>
  );
}

function Node({ node, kids, depth, query }) {
  const [open, setOpen] = useState(depth < 1);
  const list = kids.get(node.id) || [];
  const hit = query && `${node.name} ${node.title} ${node.department}`.toLowerCase().includes(query);
  const expanded = open || (query && list.length > 0);
  return (
    <li>
      <div className={`flex items-center gap-1.5 py-1 text-sm rounded ${hit ? 'bg-amber-50' : ''}`} style={{ paddingLeft: depth * 18 }}>
        {list.length ? <button type="button" aria-label={expanded ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)} className="text-slate-500">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button> : <span className="w-[15px]" />}
        <span className="font-medium text-slate-900">{node.name}</span>
        {node.title && <span className="text-slate-500">· {node.title}</span>}
        {node.department && <Badge>{node.department}</Badge>}
        {list.length > 0 && <span className="text-xs text-slate-400">{list.length} direct report{list.length > 1 ? 's' : ''}</span>}
        {!node.onPlatform && <span className="text-[11px] text-slate-400">not on platform</span>}
      </div>
      {expanded && list.length > 0 && <ul>{list.map((k) => <Node key={k.id} node={k} kids={kids} depth={depth + 1} query={query} />)}</ul>}
    </li>
  );
}

function OrgChart({ tenantId }) {
  const { data, loading, error } = useApi(`/tenants/${tenantId}/directory-sync/org-chart`);
  const [q, setQ] = useState('');
  const { roots, kids } = useMemo(() => {
    const kids = new Map();
    for (const n of data || []) if (n.managerId) kids.set(n.managerId, [...(kids.get(n.managerId) || []), n]);
    for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return { roots: (data || []).filter((n) => !n.managerId).sort((a, b) => (kids.get(b.id)?.length || 0) - (kids.get(a.id)?.length || 0)), kids };
  }, [data]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data?.length) return <Card><Empty title="No people yet">Press Sync now on the Sync tab.</Empty></Card>;
  return (
    <Card title="Organization chart" subtitle={`${data.length} people, built from the manager field in your directory.`}
      actions={<div className="relative"><Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" /><Input className="pl-8 w-56" placeholder="Find a person or department" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
      <ul>{roots.map((r) => <Node key={r.id} node={r} kids={kids} depth={0} query={q.trim().toLowerCase()} />)}</ul>
    </Card>
  );
}

function People({ tenantId, departments }) {
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const { data, loading, error } = useApi(`/tenants/${tenantId}/directory-sync/people?q=${encodeURIComponent(q)}&department=${encodeURIComponent(dept)}`);
  return (
    <Card title="People in the directory" subtitle={data ? `${data.total} people${data.total > 300 ? ' (first 300 shown, search to narrow)' : ''}` : ''}
      actions={<div className="flex gap-2"><Select className="w-44" placeholder="All departments" options={departments.map((d) => ({ value: d.name, label: d.name }))} value={dept} onChange={(e) => setDept(e.target.value)} /><Input className="w-48" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>}>
      {error ? <ErrorBox error={error} /> : loading && !data ? <Loading /> : (
        <Table dense rows={data?.people || []} columns={[
          { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'title', label: 'Title' }, { key: 'department', label: 'Department' },
          { key: 'manager', label: 'Reports to' }, { key: 'country', label: 'Country' },
          { key: 'licenses', label: 'Licenses', render: (r) => (r.hasCopilot ? <Badge tone="indigo">Copilot</Badge> : r.licenses.length ? <span className="text-xs text-slate-500">{r.licenses.length}</span> : '') },
          { key: 'status', label: 'Status', render: (r) => (!r.enabled ? <Badge tone="red">Disabled</Badge> : r.userType === 'Guest' ? <Badge>Guest</Badge> : r.onPlatform ? <Badge tone="green">On platform</Badge> : <Badge>Directory only</Badge>) },
        ]} />
      )}
    </Card>
  );
}

const Bars = ({ rows, max = 12 }) => {
  const top = rows.slice(0, max);
  const peak = Math.max(1, ...top.map((r) => r.people));
  return <ul className="space-y-1.5">{top.map((r) => <li key={r.name} className="text-xs"><div className="flex justify-between"><span className="truncate">{r.name}</span><span className="tabular-nums text-slate-500">{r.people}</span></div><div className="h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-indigo-500" style={{ width: `${(r.people / peak) * 100}%` }} /></div></li>)}</ul>;
};

const money = (n) => `$${Number(n || 0).toLocaleString()}`;

function CostCenters({ tenantId }) {
  const { data, error } = useApi(`/tenants/${tenantId}/directory-sync/cost-centers`);
  if (error || !data) return null;
  return (
    <Card title="AI cost by cost center (last 30 days)" subtitle="Spend is recorded per business unit and shared between cost centers by the people in each department.">
      <Table dense rows={data.map((r) => ({ ...r, id: r.costCenter }))} columns={[
        { key: 'costCenter', label: 'Cost center', render: (r) => <span className="font-medium">{r.costCenter}</span> }, { key: 'people', label: 'People', right: true },
        { key: 'copilotSeats', label: 'Copilot seats', right: true }, { key: 'licenseCost', label: 'Licenses / month', right: true, render: (r) => money(r.licenseCost) },
        { key: 'tokenCost', label: 'Usage cost', right: true, render: (r) => money(r.tokenCost) }, { key: 'total', label: 'Total', right: true, render: (r) => <b>{money(r.total)}</b> },
      ]} />
    </Card>
  );
}

function downloadCsv(rows) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Name', 'Email', 'Department', 'Last sign-in', 'Copilot', 'Licenses'], ...rows.map((r) => [r.name, r.email, r.department, r.lastSignIn ? r.lastSignIn.slice(0, 10) : 'never', r.copilot ? 'yes' : 'no', r.licenses.join('; ')])].map((l) => l.map(cell).join(','));
  const href = URL.createObjectURL(new Blob([`﻿${lines.join('\n')}`], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href, download: 'licensed-but-inactive.csv' }).click();
  URL.revokeObjectURL(href);
}

function Insights({ s, tenantId }) {
  if (!s) return <Card><Empty title="No data yet">Press Sync now on the Sync tab.</Empty></Card>;
  const stat = (label, value, note) => <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">{label}</div><div className="text-2xl font-semibold text-slate-900">{value}</div>{note && <div className="text-[11px] text-slate-400">{note}</div>}</div>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {stat('People', s.people, `${s.guests} guests`)}{stat('Enabled', s.enabled, `${s.disabled} disabled`)}{stat('Have a manager', s.withManager, `${Math.round((s.withManager / Math.max(s.people, 1)) * 100)}%`)}
        {stat('Copilot licensed', s.copilotLicensed)}{stat('Inactive 90+ days', s.hasSignInData ? s.inactive90d : '–', s.hasSignInData ? undefined : 'no sign-in data')}
      </div>
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        <Card title="People by department"><Bars rows={s.departments} /></Card>
        <Card title="Copilot licenses by department">{s.copilotByDepartment.length ? <Bars rows={s.copilotByDepartment} /> : <p className="text-xs text-slate-500">No Copilot licenses found.</p>}</Card>
        <Card title="Licenses">{s.licenses.length ? <Bars rows={s.licenses} /> : <p className="text-xs text-slate-500">No license data.</p>}</Card>
        <Card title="People by country"><Bars rows={s.countries} /></Card>
      </div>
      <Card title="Licensed but not signed in for 90 days" subtitle={s.hasSignInData ? `${s.licensedInactiveCount} people hold a license and have not signed in. This is Microsoft Entra's last sign-in, not Copilot usage itself. Good people to contact before the next renewal.` : 'Needs the last sign-in permission (AuditLog.Read.All, Entra ID P1). See the Connection tab.'}
        actions={s.licensedInactive.length > 0 && <Button size="sm" variant="secondary" onClick={() => downloadCsv(s.licensedInactive)}>Download CSV</Button>}>
        {s.licensedInactive.length ? (
          <Table dense rows={s.licensedInactive.slice(0, 50).map((r) => ({ ...r, id: r.email }))} columns={[
            { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> }, { key: 'department', label: 'Department' },
            { key: 'lastSignIn', label: 'Last sign-in', render: (r) => (r.lastSignIn ? r.lastSignIn.slice(0, 10) : 'never') },
            { key: 'copilot', label: 'License', render: (r) => (r.copilot ? <Badge tone="indigo">Copilot</Badge> : <span className="text-xs text-slate-500">{r.licenses.slice(0, 2).join(', ')}</span>) },
          ]} />
        ) : <p className="text-xs text-slate-500">Nobody to list.</p>}
      </Card>
      <CostCenters tenantId={tenantId} />
    </div>
  );
}

export default function DirectorySyncPanel({ tenantId, data: overview }) {
  const dir = useApi(`/tenants/${tenantId}/directory-sync`);
  const [tab, setTab] = useState('connection');
  if (dir.loading && !dir.data) return <Loading />;
  if (dir.error) return <ErrorBox error={dir.error} />;
  const d = dir.data;
  const connected = !!d.connection;
  const active = !connected ? 'connection' : tab;
  const synced = connected && !!d.summary;
  return (
    <div className="space-y-4">
      <Tabs value={active} onChange={setTab} tabs={[
        { key: 'connection', label: connected ? 'Connection' : 'Connect' },
        { key: 'sync', label: 'Sync & changes' }, { key: 'rules', label: 'Rules' }, { key: 'chart', label: 'Org chart' },
        { key: 'people', label: 'People', count: d.summary?.people }, { key: 'insights', label: 'Insights' },
      ]} />
      {active === 'connection' && <Connection key={JSON.stringify(d.connection?.config)} tenantId={tenantId} dir={d} onChanged={dir.reload} />}
      {active === 'sync' && <Sync tenantId={tenantId} dir={d} onChanged={dir.reload} />}
      {active === 'rules' && <Rules key={JSON.stringify(d.connection?.options)} tenantId={tenantId} dir={d} roleOptions={overview.roleOptions || []} projects={overview.projects} onChanged={dir.reload} />}
      {active === 'chart' && (synced ? <OrgChart tenantId={tenantId} /> : <Card><Empty title="Sync the directory first">Use Sync & changes.</Empty></Card>)}
      {active === 'people' && (synced ? <People tenantId={tenantId} departments={d.summary.departments} /> : <Card><Empty title="Sync the directory first">Use Sync & changes.</Empty></Card>)}
      {active === 'insights' && <Insights s={d.summary} tenantId={tenantId} />}
    </div>
  );
}
