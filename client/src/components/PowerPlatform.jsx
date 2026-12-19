// The enterprise's Power Platform environment: shared connection settings, the flows and Copilot Studio agents that
// already exist there, creating an agent from Agent Builder, and a Microsoft 365 Copilot agent package.
// Sign-in happens in the browser as the admin (see flows/dataverse.js); no Microsoft token reaches our server.
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, RefreshCw, Download, Wand2, CheckCircle2, Search } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Badge, ErrorBox, Empty, Table } from './ui.jsx';
import { cleanEnvironmentUrl, redirectUri, listFlows, listAgents, createAgent } from '../flows/dataverse.js';
import { declarativeAgentPackage } from '../flows/m365Package.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const link = 'text-indigo-700 underline inline-flex items-center gap-1';
const External = ({ href, children }) => <a className={link} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={11} /></a>;

function valid(s) {
  try { cleanEnvironmentUrl(s.environmentUrl); } catch { return false; }
  return GUID.test(String(s.directoryId || '').trim()) && GUID.test(String(s.clientId || '').trim());
}

/** Settings are saved for the whole enterprise, so the next admin does not have to find them again. */
export function usePowerSettings(tenantId) {
  const local = `aitp.flowSettings.${tenantId}`;
  const [settings, setSettings] = useState(() => { try { return JSON.parse(localStorage.getItem(local)) || {}; } catch { return {}; } });
  const saved = useRef('');
  const loaded = useRef(false);
  useEffect(() => {
    let alive = true;
    api(`/tenants/${tenantId}/power-platform`).then((s) => {
      if (!alive) return;
      if (s.environmentUrl || s.clientId) { saved.current = JSON.stringify(s); setSettings(s); }
      loaded.current = true;
    }).catch(() => { loaded.current = true; });
    return () => { alive = false; };
  }, [tenantId]);
  useEffect(() => {
    if (!loaded.current || !valid(settings) || JSON.stringify(settings) === saved.current) return undefined;
    const t = setTimeout(() => {
      const body = { environmentUrl: settings.environmentUrl.trim(), directoryId: settings.directoryId.trim(), clientId: settings.clientId.trim() };
      api(`/tenants/${tenantId}/power-platform`, { method: 'PUT', body }).then(() => { saved.current = JSON.stringify(settings); }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
  }, [settings, tenantId]);
  const setSetting = (key, value) => {
    const next = { ...settings, [key]: value };
    setSettings(next);
    localStorage.setItem(local, JSON.stringify(next));
  };
  return { settings, setSetting, ready: valid(settings) };
}

export function EnvironmentConnect({ settings, setSetting }) {
  const { notify } = useApp();
  return (
    <div className="space-y-3 max-w-xl">
      <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-700">One-time setup (Microsoft 365 administrator)</summary>
        <ol className="list-decimal ml-4 mt-2 space-y-1">
          <li>Open <External href="https://entra.microsoft.com">entra.microsoft.com</External> → App registrations → New registration.</li>
          <li>Under Authentication add a platform "Single-page application" with the redirect address below.</li>
          <li>API permissions → Add → Dynamics CRM → Delegated → user_impersonation → Grant admin consent.</li>
          <li>Copy the Application (client) ID and Directory (tenant) ID into the boxes below.</li>
          <li>In <External href="https://make.powerautomate.com">Power Automate</External> → ⚙ → Session details, copy the "Instance url". That is the environment URL.</li>
        </ol>
        <div className="mt-2 flex items-center gap-2"><code className="flex-1 rounded bg-slate-50 border border-slate-100 px-2 py-1 break-all">{redirectUri()}</code><Button size="sm" variant="ghost" onClick={() => { navigator.clipboard?.writeText(redirectUri()); notify('Copied'); }}>Copy</Button></div>
      </details>
      <Field label="Environment URL"><Input value={settings.environmentUrl || ''} placeholder="https://yourorg.crm4.dynamics.com" onChange={(e) => setSetting('environmentUrl', e.target.value)} /></Field>
      <Field label="Directory (tenant) ID"><Input value={settings.directoryId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setSetting('directoryId', e.target.value)} /></Field>
      <Field label="Application (client) ID" hint="Saved for your whole enterprise once all three boxes are filled in."><Input value={settings.clientId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setSetting('clientId', e.target.value)} /></Field>
    </div>
  );
}

function Listing({ tenantId, title, subtitle, noun, load, columns, openLink }) {
  const { settings, setSetting, ready } = usePowerSettings(tenantId);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const run = async () => { setBusy(true); setError(null); try { setRows(await load(settings)); } catch (e) { setError(e); } finally { setBusy(false); } };
  const shown = (rows || []).filter((r) => !q.trim() || `${r.name} ${r.owner} ${r.trigger || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-4">
      {!ready && <Card title="Connect your Power Platform environment"><EnvironmentConnect settings={settings} setSetting={setSetting} /></Card>}
      <Card title={title} subtitle={subtitle}
        actions={<div className="flex gap-2 items-center">{openLink}<Button icon={RefreshCw} disabled={!ready || busy} onClick={run}>{busy ? 'Loading…' : rows ? 'Refresh' : `Sign in & load ${noun}`}</Button></div>}>
        <ErrorBox error={error} />
        {!rows ? <Empty title={ready ? `Press "Sign in & load ${noun}"` : 'Fill in the connection first'}>You sign in with your own work account. Only what you are allowed to see in the environment is shown.</Empty> : (
          <>
            <div className="relative max-w-xs mb-3"><Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" /><Input className="pl-8" placeholder={`Search ${noun}`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Table dense rows={shown} empty={`No ${noun} found`} columns={columns} />
            <p className="text-xs text-slate-400 mt-2">{rows.length} {noun}{rows.length >= 200 ? ' (the first 200 are shown)' : ''}</p>
          </>
        )}
      </Card>
    </div>
  );
}

export function FlowsList({ tenantId }) {
  return (
    <Listing tenantId={tenantId} title="Flows in your environment" subtitle="Cloud flows that already exist in your Power Automate environment, whoever built them." noun="flows" load={listFlows}
      openLink={<External href="https://make.powerautomate.com">Open Power Automate</External>}
      columns={[
        { key: 'name', label: 'Flow', render: (r) => <span><span className="font-medium">{r.name}</span>{r.fromPlatform && <Badge tone="indigo" className="ml-1.5">Built here</Badge>}{r.description && <div className="text-xs text-slate-400 max-w-md truncate">{r.description}</div>}</span> },
        { key: 'on', label: 'Status', render: (r) => <Badge tone={r.on ? 'green' : 'slate'}>{r.on ? 'On' : 'Off'}</Badge> },
        { key: 'trigger', label: 'Starts when' }, { key: 'owner', label: 'Owner' },
        { key: 'modified', label: 'Changed', render: (r) => <span className="text-xs whitespace-nowrap">{fmt.ago(r.modified)}</span> },
      ]} />
  );
}

export function AgentsList({ tenantId }) {
  return (
    <Listing tenantId={tenantId} title="Agents in your Copilot Studio environment" subtitle="Copilot Studio agents that already exist in your Power Platform environment." noun="agents" load={listAgents}
      openLink={<External href="https://copilotstudio.microsoft.com">Open Copilot Studio</External>}
      columns={[
        { key: 'name', label: 'Agent', render: (r) => <span><span className="font-medium">{r.name}</span>{r.fromPlatform && <Badge tone="indigo" className="ml-1.5">Created here</Badge>}</span> },
        { key: 'published', label: 'Status', render: (r) => <Badge tone={r.published ? 'green' : 'amber'}>{r.published ? 'Published' : 'Not published'}</Badge> },
        { key: 'owner', label: 'Owner' },
        { key: 'modified', label: 'Changed', render: (r) => <span className="text-xs whitespace-nowrap">{fmt.ago(r.modified)}</span> },
      ]} />
  );
}

/** Extra ways to use an Agent Builder agent in the enterprise's Microsoft environment. */
export function AgentPublishExtras({ agent, tenantId }) {
  const { notify } = useApp();
  const { settings, setSetting, ready } = usePowerSettings(tenantId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [made, setMade] = useState(null);
  const create = async () => {
    setBusy(true); setError(null); setMade(null);
    try { setMade(await createAgent({ settings, name: agent.name, description: agent.purpose, instructions: agent.instructions, starters: agent.starters })); notify('Agent created in Copilot Studio'); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const pack = async () => {
    setBusy(true); setError(null);
    try {
      const { blob, fileName } = await declarativeAgentPackage(agent);
      const href = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href, download: fileName }).click();
      URL.revokeObjectURL(href);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Card title="Straight into your Microsoft environment" subtitle="Needs your Microsoft 365 administrator. Both options keep the agent's instructions exactly as written here.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="text-sm font-semibold text-slate-900">Create it in Copilot Studio</div>
          <p className="text-xs text-slate-600">Creates the agent and its instructions in your Power Platform environment. Microsoft does not officially support creating agents this way, so open it in Copilot Studio afterwards, check it and publish it from there.</p>
          {!ready ? <EnvironmentConnect settings={settings} setSetting={setSetting} /> : <Button icon={Wand2} disabled={busy} onClick={create}>{busy ? 'Working…' : 'Create in Copilot Studio'}</Button>}
          {made && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              <div className="font-medium flex items-center gap-1.5"><CheckCircle2 size={15} />"{agent.name}" was created, not yet published.</div>
              {!made.instructionsSaved && <p className="text-xs mt-1 text-amber-800">The instructions could not be saved automatically ({made.problem}). Open the agent and paste them from the other publish options.</p>}
              <p className="text-xs mt-1">Open <External href="https://copilotstudio.microsoft.com">Copilot Studio</External> → Agents → "{agent.name}", check it, then Publish.</p>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div className="text-sm font-semibold text-slate-900">Microsoft 365 Copilot app package</div>
          <p className="text-xs text-slate-600">Downloads a ready package. Your administrator uploads it once in the <External href="https://admin.microsoft.com/#/Settings/IntegratedApps">Microsoft 365 admin center</External> → Settings → Integrated apps → Upload custom apps, then chooses who can use it. Needs Microsoft 365 Copilot licenses.</p>
          <Button variant="secondary" icon={Download} disabled={busy} onClick={pack}>Download package (.zip)</Button>
        </div>
      </div>
      <div className="mt-3"><ErrorBox error={error} /></div>
    </Card>
  );
}
