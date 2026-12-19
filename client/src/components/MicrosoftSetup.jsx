// Enterprise Setup → Microsoft setup. One script creates every Microsoft app registration the platform needs;
// the file it writes is uploaded here, every ID and URL is shown, and each feature is connected from this page.
import { useState } from 'react';
import { Download, Upload, Copy, Check, ExternalLink, PlugZap, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Badge, Loading, ErrorBox } from './ui.jsx';

const FEATURES = [
  { key: 'directory', label: 'Company directory', note: 'Search people and groups, sync people, org chart, groups and licenses (read only)', flag: 'directory' },
  { key: 'mail', label: 'Email notifications', note: 'Send notification emails from one mailbox', flag: 'notifications' },
  { key: 'storage', label: 'SharePoint data storage', note: 'Keep the enterprise data on one SharePoint site', flag: 'externalStorage' },
  { key: 'powerPlatform', label: 'Power Platform', note: 'Read and create Power Automate flows and Copilot Studio agents', flag: null },
];

function CopyValue({ value, mono = true }) {
  const [done, setDone] = useState(false);
  if (!value) return <span className="text-slate-400">-</span>;
  return (
    <span className="inline-flex items-center gap-1.5 max-w-full">
      <span className={`${mono ? 'font-mono text-xs' : 'text-sm'} break-all`}>{value}</span>
      <button type="button" title="Copy" aria-label="Copy" className="shrink-0 text-slate-400 hover:text-indigo-600"
        onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>
        {done ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </span>
  );
}

/** The command the admin pastes into PowerShell, built from the choices above it. */
function command(form, picked) {
  const q = (v) => `"${String(v).replace(/["`$]/g, '')}"`;
  const parts = ['.\\Setup-AITPApps.ps1'];
  if (form.enterpriseName.trim()) parts.push(`-EnterpriseName ${q(form.enterpriseName.trim())}`);
  parts.push(`-Features ${picked.join(',')}`);
  parts.push(`-WebAppUrl ${q(form.webAppUrl)}`);
  if (picked.includes('mail') && form.mailbox.trim()) parts.push(`-MailboxAddress ${q(form.mailbox.trim())}`);
  if (picked.includes('storage') && form.siteUrl.trim()) parts.push(`-SharePointSiteUrl ${q(form.siteUrl.trim())}`);
  if (picked.includes('powerPlatform') && form.environmentUrl.trim()) parts.push(`-EnvironmentUrl ${q(form.environmentUrl.trim())}`);
  return parts.join(' `\n   ');
}

function CreateApps({ features, tenantName }) {
  const base = `${window.location.origin}${import.meta.env.BASE_URL}`;
  const [picked, setPicked] = useState(FEATURES.filter((f) => !f.flag || features[f.flag]).map((f) => f.key));
  const [form, setForm] = useState({ enterpriseName: tenantName || '', webAppUrl: base, mailbox: '', siteUrl: '', environmentUrl: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const toggle = (k) => setPicked(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]);
  const cmd = command(form, picked);
  return (
    <Card title="1. Create the app registrations" subtitle="One script, run once by a Global Administrator of the enterprise's Microsoft 365 tenant. It creates only the apps you tick, with the minimum permissions, and grants admin consent.">
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-2">
          {FEATURES.map((f) => {
            const off = f.flag && !features[f.flag];
            return (
              <label key={f.key} className={`flex gap-2 rounded-lg border p-3 text-sm ${picked.includes(f.key) ? 'border-indigo-600 bg-indigo-50/50' : 'border-slate-200'} ${off ? 'opacity-60' : ''}`}>
                <input type="checkbox" className="mt-0.5" checked={picked.includes(f.key)} onChange={() => toggle(f.key)} />
                <span><span className="font-medium text-slate-900">{f.label}</span>{off && <Badge className="ml-2">Not in your package</Badge>}<span className="block text-xs text-slate-500">{f.note}</span></span>
              </label>
            );
          })}
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Enterprise name" hint="Part of each app's name, so it is easy to find in Entra"><Input value={form.enterpriseName} onChange={set('enterpriseName')} /></Field>
          <Field label="Platform web address" hint="Where people open this platform. Power Platform sign-in returns here."><Input value={form.webAppUrl} onChange={set('webAppUrl')} /></Field>
          {picked.includes('mail') && <Field label="Sender mailbox" hint="Notifications are sent from this address"><Input type="email" placeholder="ai-platform@yourcompany.com" value={form.mailbox} onChange={set('mailbox')} /></Field>}
          {picked.includes('storage') && <Field label="SharePoint site" hint="The only site the storage app can reach"><Input placeholder="https://yourcompany.sharepoint.com/sites/AITransformation" value={form.siteUrl} onChange={set('siteUrl')} /></Field>}
          {picked.includes('powerPlatform') && <Field label="Power Platform environment URL" hint="Power Platform admin center → Environments → your environment"><Input placeholder="https://yourorg.crm4.dynamics.com" value={form.environmentUrl} onChange={set('environmentUrl')} /></Field>}
        </div>
        {picked.length === 0 ? <p className="text-sm text-slate-500">Tick at least one feature.</p> : (
          <>
            <ol className="text-sm text-slate-700 list-decimal ml-5 space-y-1">
              <li>Download the script and open <b>PowerShell</b> in the folder where you saved it.</li>
              <li>Paste this command and sign in as a Global Administrator when Microsoft asks.</li>
              <li>It writes <code className="text-xs bg-slate-100 px-1 rounded">aitp-connections.json</code> with every ID, URL and secret. Upload that file in step 2.</li>
            </ol>
            <div className="relative">
              <pre className="bg-slate-900 text-slate-100 text-xs rounded-lg p-3 pr-10 overflow-x-auto whitespace-pre-wrap break-all">{cmd}</pre>
              <button type="button" aria-label="Copy command" title="Copy command" className="absolute top-2 right-2 text-slate-400 hover:text-white" onClick={() => navigator.clipboard?.writeText(cmd.replace(/ `\n\s+/g, ' '))}><Copy size={14} /></button>
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <a href={`${import.meta.env.BASE_URL}Setup-AITPApps.ps1`} download="Setup-AITPApps.ps1"><Button type="button" icon={Download}>Download the script</Button></a>
              <span className="text-xs text-slate-500">Needs PowerShell 5.1 or 7 and installs the small Microsoft.Graph.Authentication module for you.</span>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function UploadResult({ tenantId, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [pasted, setPasted] = useState('');
  const send = async (raw) => {
    setBusy(true); setError(null);
    try {
      let body;
      try { body = JSON.parse(raw); } catch { throw new Error('That is not the aitp-connections.json file the script wrote'); }
      onDone(await api(`/tenants/${tenantId}/ms-connect`, { method: 'PUT', body }));
      setPasted('');
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Card title="2. Upload the result" subtitle="The file stays between your browser and this platform. Secrets are encrypted when saved and are never shown again.">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3 items-center">
          <label className="inline-flex">
            <input type="file" accept=".json,application/json" className="sr-only" disabled={busy}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) f.text().then(send).catch(setError); }} />
            <span className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium bg-indigo-600 text-white cursor-pointer hover:bg-indigo-700 ${busy ? 'opacity-60 pointer-events-none' : ''}`}><Upload size={15} />{busy ? 'Reading…' : 'Choose aitp-connections.json'}</span>
          </label>
          <span className="text-xs text-slate-500">or paste its contents:</span>
        </div>
        <textarea rows={3} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder='{ "schema": "aitp-connections/1", ... }' className="w-full text-xs font-mono rounded-lg border border-slate-300 p-2" />
        {pasted.trim() && <Button size="sm" disabled={busy} onClick={() => send(pasted)}>Use pasted text</Button>}
        <ErrorBox error={error} />
        <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">The file contains client secrets. Delete it from your computer once it is uploaded.</p>
      </div>
    </Card>
  );
}

const TONE = { connected: 'green', failed: 'red', skipped: 'amber' };

function Connections({ tenantId, view, onView }) {
  const { notify, refresh } = useApp();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [results, setResults] = useState({});
  const keys = Object.keys(view.apps);

  const connect = async (key) => {
    setBusy(key); setError(null);
    try {
      const out = await api(`/tenants/${tenantId}/ms-connect/apply/${key}`, { method: 'POST' });
      setResults((r) => ({ ...r, [key]: out.results }));
      onView(out.view);
      refresh?.();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const connectAll = async () => { for (const k of keys) await connect(k); notify('Finished connecting. Check each result below.'); };
  const forget = async () => {
    if (!window.confirm('Forget the imported IDs and secrets? Features that are already connected keep working. The apps in Entra are not deleted.')) return;
    try { onView(await api(`/tenants/${tenantId}/ms-connect`, { method: 'DELETE' })); setResults({}); } catch (e) { setError(e); }
  };

  const where = (a) => a.siteUrl || a.environmentUrl || a.mailbox || '';
  return (
    <Card title="3. Your connections" subtitle={`Imported ${view.importedAt ? new Date(view.importedAt).toLocaleString() : ''}${view.importedBy ? ` by ${view.importedBy}` : ''}`}
      actions={<div className="flex gap-2"><Button size="sm" icon={PlugZap} disabled={!!busy} onClick={connectAll}>{busy ? 'Connecting…' : 'Connect everything'}</Button><Button size="sm" variant="ghost" icon={Trash2} onClick={forget}>Forget</Button></div>}>
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div><div className="text-xs text-slate-500">Tenant (directory) ID</div><CopyValue value={view.entraTenantId} /></div>
          {view.tenantName && <div><div className="text-xs text-slate-500">Organization</div>{view.tenantName}</div>}
        </div>
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {keys.map((key) => {
            const a = view.apps[key];
            return (
              <div key={key} className="p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="font-medium text-slate-900">{a.label}</div>
                  <Badge tone={a.connected ? 'green' : 'slate'}>{a.connected ? (key === 'storage' ? 'In use' : 'Connected') : 'Not connected yet'}</Badge>
                  <div className="ml-auto flex gap-2">
                    <a href={a.portalUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" icon={ExternalLink}>Open in Entra</Button></a>
                    <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => connect(key)}>{busy === key ? 'Connecting…' : a.connected ? 'Reconnect' : key === 'storage' ? 'Check access' : 'Connect'}</Button>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                  <div><span className="text-xs text-slate-500 mr-2">Application (client) ID</span><CopyValue value={a.clientId} /></div>
                  <div><span className="text-xs text-slate-500 mr-2">App name</span>{a.displayName}</div>
                  {where(a) && <div className="sm:col-span-2"><span className="text-xs text-slate-500 mr-2">{key === 'storage' ? 'SharePoint site' : key === 'mail' ? 'Sender mailbox' : 'Environment URL'}</span><CopyValue value={where(a)} mono={false} /></div>}
                  {a.redirectUri && <div className="sm:col-span-2"><span className="text-xs text-slate-500 mr-2">Sign-in address (SPA redirect)</span><CopyValue value={a.redirectUri} /></div>}
                  {a.hasSecret && <div><span className="text-xs text-slate-500 mr-2">Client secret</span>saved{a.secretExpires ? `, expires ${a.secretExpires}` : ''}</div>}
                </div>
                {results[key]?.map((r, i) => (
                  <div key={i} className="text-xs flex gap-2 items-start"><Badge tone={TONE[r.status]}>{r.status}</Badge><span><b>{r.name}.</b> {r.message}</span></div>
                ))}
              </div>
            );
          })}
        </div>
        <ErrorBox error={error} />
        <p className="text-xs text-slate-500">Connecting uses the same checks as each feature's own screen, so a missing permission is reported there in plain words. Data is never moved to SharePoint from here: choose it under Data storage, where these values are already filled in.</p>
      </div>
    </Card>
  );
}

export default function MicrosoftSetup({ tenantId, tenantName, features = {} }) {
  const { data, loading, error, reload } = useApi(`/tenants/${tenantId}/ms-connect`);
  const [override, setOverride] = useState(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;
  const view = override || data;
  const update = (v) => { setOverride(v); reload?.(); };
  return (
    <div className="space-y-4">
      <CreateApps features={features} tenantName={tenantName} />
      <UploadResult tenantId={tenantId} onDone={update} />
      {view?.imported && <Connections tenantId={tenantId} view={view} onView={update} />}
    </div>
  );
}
