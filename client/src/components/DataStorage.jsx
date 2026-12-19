// Enterprise Setup / Onboarding → Data storage: where this enterprise's business data is kept.
import { useState } from 'react';
import { PlugZap, RefreshCw, Trash2 } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Badge, Loading, ErrorBox, cx } from './ui.jsx';

const CHOICES = [
  { key: 'platform', label: 'Our database', note: 'Nothing to set up. Stored by the platform.' },
  { key: 'sharepoint', label: 'SharePoint Online', note: 'A list on your own SharePoint site. Suits smaller programmes.' },
  { key: 'sql', label: 'Your SQL database', note: 'Microsoft SQL Server or Azure SQL.' },
];

const FIELDS = {
  sharepoint: [
    { key: 'siteUrl', label: 'Site address', placeholder: 'https://yourcompany.sharepoint.com/sites/AITransformation', wide: true },
    { key: 'tenantId', label: 'Entra tenant ID' },
    { key: 'clientId', label: 'Application (client) ID' },
  ],
  sql: [
    { key: 'server', label: 'Server', placeholder: 'yourserver.database.windows.net', wide: true },
    { key: 'database', label: 'Database' },
    { key: 'port', label: 'Port', placeholder: '1433', optional: true },
    { key: 'user', label: 'User name' },
  ],
};

function Form({ tenantId, data, onSaved }) {
  const { notify } = useApp();
  const [type, setType] = useState(data.type);
  const [config, setConfig] = useState(data.type === 'platform' ? {} : data.config);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const base = `/tenants/${tenantId}/storage`;
  // Values from Enterprise Setup → Microsoft setup fill the SharePoint form in; its saved secret is used when the field is left blank.
  const ms = useApi(`/tenants/${tenantId}/ms-connect`).data;
  const made = ms?.apps?.storage && { ...ms.apps.storage, tenantId: ms.entraTenantId };
  const moving = type !== data.type;
  const body = () => ({ type, config, secret });

  const run = async (name, work) => {
    setBusy(name); setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const test = () => run('test', async () => notify((await api(`${base}/test`, { method: 'POST', body: body() })).message));
  const save = (e) => {
    e.preventDefault();
    if (moving && !window.confirm(`Move this enterprise's data to ${CHOICES.find((c) => c.key === type).label}?\n\nIt is copied and checked first, and changes are paused while that happens. The old copy stays until you delete it.`)) return;
    run('save', async () => {
      await api(base, { method: 'PUT', body: body() });
      notify(moving ? 'Data moved and checked' : 'Storage settings saved');
      onSaved();
    });
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid sm:grid-cols-3 gap-2">
        {CHOICES.map((c) => (
          <button type="button" key={c.key} aria-pressed={type === c.key} onClick={() => { setType(c.key); setConfig(c.key === data.type ? data.config : c.key === 'sharepoint' && made ? { siteUrl: made.siteUrl || '', tenantId: made.tenantId || '', clientId: made.clientId } : {}); setSecret(''); setError(null); }}
            className={cx('text-left rounded-lg border p-3', type === c.key ? 'border-indigo-600 bg-indigo-50/60' : 'border-slate-200 hover:border-slate-400')}>
            <div className="text-sm font-semibold text-slate-900">{c.label}{data.type === c.key && <Badge tone="green" className="ml-2">In use</Badge>}</div>
            <div className="text-xs text-slate-500 mt-1">{c.note}</div>
          </button>
        ))}
      </div>

      {FIELDS[type] && (
        <>
          <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
            {type === 'sharepoint'
              ? 'Register an app in your Entra admin center with the Microsoft Graph application permission Sites.Selected, give it access to this one site, and create a client secret.'
              : 'Create an empty database and a user that can read and write it. The server must accept connections from this platform (check its firewall).'}
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            {FIELDS[type].map((f) => (
              <Field key={f.key} label={f.label} className={f.wide ? 'sm:col-span-2' : ''}>
                <Input required={!f.optional} placeholder={f.placeholder} value={config[f.key] || ''} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} />
              </Field>
            ))}
            <Field label={type === 'sql' ? 'Password' : 'Client secret'} hint={data.hasSecret && !moving ? 'Saved. Leave blank to keep it.' : 'Encrypted, and never shown again.'}>
              <Input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </Field>
          </div>
        </>
      )}

      <p className="text-xs text-slate-500">Sign-in accounts, enterprise settings and stored keys always stay with the platform. Everything else (projects, assessments, KPIs, videos, agents…) goes to the database you choose.</p>
      <ErrorBox error={error} />
      <div className="flex justify-end gap-2">
        {FIELDS[type] && <Button type="button" variant="secondary" icon={PlugZap} disabled={!!busy} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>}
        {(moving || FIELDS[type]) && <Button type="submit" disabled={!!busy}>{busy === 'save' ? (moving ? 'Moving data…' : 'Saving…') : moving ? 'Move data and switch' : 'Save'}</Button>}
      </div>
    </form>
  );
}

export default function DataStorage({ tenantId, onChanged }) {
  const { notify } = useApp();
  const { data, error, reload } = useApi(`/tenants/${tenantId}/storage`);
  const [actionError, setActionError] = useState(null);
  const done = () => { reload(); onChanged?.(); };
  const act = async (path, method) => {
    setActionError(null);
    try { await api(`/tenants/${tenantId}/storage/${path}`, { method }); done(); if (method === 'DELETE') notify('Old copy deleted'); } catch (e) { setActionError(e); }
  };
  return (
    <Card title="Data storage" subtitle="Where this enterprise's data is kept">
      {error && <ErrorBox error={error} />}
      {!data && !error && <Loading />}
      {data && (
        <div className="space-y-4">
          {data.status !== 'ok' && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 space-y-1">
              <p className="font-medium">{data.status === 'unavailable' ? 'Your database cannot be reached. Its data is hidden and changes are paused.' : data.status === 'failing' ? `Your database is not accepting changes. ${data.pending} waiting to be saved.` : 'Your data is being moved.'}</p>
              {data.error && <p className="text-xs break-words">{data.error}</p>}
              <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => act('retry', 'POST')}>Try again</Button>
            </div>
          )}
          <p className="text-sm text-slate-600">{data.records} records{data.movedAt ? ` · moved ${fmt.date(data.movedAt)} by ${data.movedBy}` : ''}</p>
          <Form key={`${data.type}:${data.movedAt || ''}`} tenantId={tenantId} data={data} onSaved={done} />
          {data.previous && (
            <div className="rounded-lg border border-slate-200 px-3 py-2 text-sm flex flex-wrap items-center justify-between gap-2">
              <span>An old copy of your data is still in: <span className="font-medium">{data.previous.label}</span></span>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => window.confirm('Delete the old copy for good?') && act('old-copy', 'DELETE')}>Delete old copy</Button>
            </div>
          )}
          <ErrorBox error={actionError} />
        </div>
      )}
    </Card>
  );
}
