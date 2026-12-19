import { useState } from 'react';
import { Plus, Send, CheckCircle2, XCircle, Copy, Webhook } from 'lucide-react';
import { api, fmt, API_BASE } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Field, Input, Badge, Loading, ErrorBox, PageHeader, Table, Tabs } from '../components/ui.jsx';
import FlowBuilder from '../components/FlowBuilder.jsx';
import { FlowsList } from '../components/PowerPlatform.jsx';

const INBOUND = [
  ['POST', '/api/inbound/signoff-decision', 'Approvals flow callback', '{ "projectId": "…", "signOffId": "…", "decision": "Approved", "approverEmail": "ciso@contoso.com", "comments": "OK" }'],
  ['POST', '/api/inbound/usage', 'Scheduled telemetry ingestion', '{ "projectId": "…", "records": [{ "date": "2026-11-27", "techStackId": "…", "model": "Claude Sonnet 5.5", "buId": "…", "workflow": "KYC Refresh Agent", "inputTokens": 120000, "outputTokens": 40000, "activeUsers": 0, "cost": 0.96 }] }'],
  ['POST', '/api/inbound/kpi-readings', 'Push KPI value (e.g. from Power BI / process mining)', '{ "projectId": "…", "kpiId": "…", "value": 4.1, "date": "2026-11-28" }'],
  ['POST', '/api/inbound/issues', 'Log issue from Teams / Forms', '{ "projectId": "…", "title": "Copilot not available", "category": "Access / License", "severity": "High", "reporterEmail": "user@contoso.com" }'],
  ['GET', '/api/inbound/projects/{projectId}/tasks?flagged=true', 'List date-change flagged tasks for reminders', ''],
];

export default function Integrations() {
  const { projectId, notify } = useApp();
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/integrations`);
  const [tab, setTab] = useState('build');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', url: '', events: '*' });
  const [err, setErr] = useState(null);
  const [selected, setSelected] = useState(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;
  const add = async () => {
    setErr(null);
    try { await api(`/projects/${projectId}/integrations/webhooks`, { method: 'POST', body: { ...f, events: f.events.split(',').map((s) => s.trim()).filter(Boolean) } }); setOpen(false); notify('Webhook added'); reload(); } catch (e) { setErr(e); }
  };
  const toggle = async (w) => { await api(`/projects/${projectId}/integrations/webhooks/${w.id}`, { method: 'PATCH', body: { active: !w.active } }); reload(); };
  const test = async () => { await api(`/projects/${projectId}/integrations/test`, { method: 'POST' }); notify('Test event emitted'); setTimeout(reload, 600); };
  const copy = (s) => { navigator.clipboard?.writeText(s); notify('Copied'); };

  return (
    <div className="space-y-5">
      <PageHeader title="Power Automate & API" subtitle="Outbound signed webhooks for every domain event + API-key inbound endpoints for approvals, telemetry, KPIs and issues"
        actions={<><Button variant="secondary" icon={Send} onClick={test}>Send test event</Button><Button icon={Plus} onClick={() => setOpen(true)}>Add webhook</Button></>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'build', label: 'Create a flow' }, { key: 'existing', label: 'Flows in your environment' },{ key: 'connections', label: 'Connections & API key', count: data.webhooks.length }, { key: 'outbox', label: 'Event outbox', count: data.outbox.length }, { key: 'catalog', label: 'Event catalog' }, { key: 'inbound', label: 'Inbound endpoints' }]} />
      {/* Kept mounted so a half-filled wizard survives a look at another tab. */}
      <div hidden={tab !== 'build'}><FlowBuilder key={projectId} apiKey={data.apiKey} tenantId={data.tenantId} onConnected={reload} /></div>
      {tab === 'existing' && <FlowsList key={data.tenantId} tenantId={data.tenantId} />}
      {tab === 'connections' && (
        <div className="space-y-5">
          <Card title="Tenant API key" subtitle="Send as the x-aitp-api-key header from Power Automate HTTP actions (store in an environment variable / Key Vault)">
            <div className="flex items-center gap-2"><code className="flex-1 rounded-lg bg-slate-900 text-emerald-300 px-3 py-2 text-xs">{data.apiKey}</code><Button size="sm" variant="secondary" icon={Copy} onClick={() => copy(data.apiKey)}>Copy</Button></div>
            <div className="text-xs text-slate-500 mt-2">Tenant ID <code>{data.tenantId}</code> · Project ID <code>{data.projectId}</code></div>
          </Card>
          <Card title="Webhook subscriptions">
            <Table rows={data.webhooks} columns={[
              { key: 'name', label: 'Name', render: (r) => <span className="font-medium flex items-center gap-1.5"><Webhook size={13} className="text-slate-400" />{r.name}</span> },
              { key: 'url', label: 'URL', render: (r) => <span className="text-xs text-slate-500 break-all">{r.url}</span> },
              { key: 'events', label: 'Events', render: (r) => <div className="flex flex-wrap gap-1">{r.events.map((e) => <Badge key={e}>{e}</Badge>)}</div> },
              { key: 'active', label: 'Status', render: (r) => <button onClick={() => toggle(r)}><Badge tone={r.active ? 'green' : 'slate'}>{r.active ? 'Active' : 'Disabled'}</Badge></button> },
            ]} />
          </Card>
        </div>
      )}
      {tab === 'outbox' && (
        <Card title="Recent events" subtitle="Each event is persisted, delivered to matching subscriptions (HMAC-SHA256 signed) and pushed live to dashboards">
          <Table dense rows={data.outbox} onRowClick={setSelected} columns={[
            { key: 'occurredAt', label: 'When', render: (r) => <span className="text-xs whitespace-nowrap">{fmt.ago(r.occurredAt)}</span> },
            { key: 'eventType', label: 'Event', render: (r) => <code className="text-xs">{r.eventType}</code> },
            { key: 'actor', label: 'Actor', render: (r) => <span className="text-xs">{r.actor?.name || '–'}</span> },
            { key: 'deliveries', label: 'Deliveries', render: (r) => <div className="flex gap-1">{r.deliveries.map((d, i) => <span key={i} title={`${d.status} · ${d.ms}ms`}>{d.ok ? <CheckCircle2 size={14} className="text-emerald-600" /> : <XCircle size={14} className="text-red-500" />}</span>)}{!r.deliveries.length && <span className="text-xs text-slate-400">none</span>}</div> },
          ]} />
        </Card>
      )}
      {tab === 'catalog' && <Card><Table rows={data.events.map((e) => ({ ...e, id: e.type }))} columns={[{ key: 'type', label: 'Event type', render: (r) => <code className="text-xs">{r.type}</code> }, { key: 'description', label: 'Description' }]} /><p className="text-xs text-slate-500 mt-3">Entities: {data.entities.join(', ')}. Subscriptions support exact types, prefix wildcards (<code>aitp.issue.*</code>) or <code>*</code>.</p></Card>}
      {tab === 'inbound' && (
        <Card title="Inbound endpoints (Power Automate → platform)">
          <div className="space-y-4">{INBOUND.map(([m, path, desc, body]) => (
            <div key={path}>
              <div className="flex items-center gap-2 flex-wrap"><Badge tone={m === 'GET' ? 'blue' : 'green'}>{m}</Badge><code className="text-xs font-semibold break-all">{(API_BASE || window.location.origin) + path}</code><span className="text-xs text-slate-500">— {desc}</span></div>
              {body && <pre className="mt-1.5 rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] overflow-x-auto">{body.replaceAll('"…"', `"${projectId}"`).replace(`"projectId": "${projectId}", "signOffId": "${projectId}"`, `"projectId": "${projectId}", "signOffId": "…"`)}</pre>}
            </div>
          ))}</div>
        </Card>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add webhook subscription" footer={<Button onClick={add}>Add</Button>}>
        <div className="space-y-3">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Power Automate - Timeline notifications" /></Field>
          <Field label="URL" hint="Paste the HTTP POST URL from the 'When an HTTP request is received' trigger"><Input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
          <Field label="Events" hint="Comma separated, e.g. aitp.timeline.changed, aitp.signoff.requested, aitp.issue.*"><Input value={f.events} onChange={(e) => setF({ ...f, events: e.target.value })} /></Field>
          <ErrorBox error={err} />
        </div>
      </Modal>
      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.eventType} wide>
        <pre className="text-[11px] bg-slate-50 rounded-lg p-3 overflow-x-auto max-h-[60vh]">{JSON.stringify(selected && { ...selected, deliveries: undefined }, null, 2)}</pre>
        {selected?.deliveries?.length > 0 && <div className="text-xs text-slate-500 mt-2">Deliveries: {selected.deliveries.map((d) => `${d.status} (${d.ms}ms)`).join(', ')}</div>}
      </Modal>
    </div>
  );
}
