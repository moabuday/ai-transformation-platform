// AI Utilization & Tokens → Connectors control panel: link AI platforms (Claude, OpenAI, Copilot…) and pull usage.
import { useState } from 'react';
import { Plug, Plus, RefreshCw, PlugZap, Trash2, Pencil, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Table, Button, Modal, Field, Input, Select, Badge, Loading, ErrorBox, Empty } from './ui.jsx';
import SignInButton, { AuthChoice } from './SignInButton.jsx';


function ConnectorForm({ providers, initial, onDone }) {
  const { projectId, lookups, notify } = useApp();
  const editing = !!initial;
  const [f, setF] = useState(() => ({
    provider: initial?.provider || 'anthropic', name: initial?.name || '', techStackId: initial?.techStackId || '', buId: initial?.buId || '',
    workflow: initial?.workflow || '', autoSync: initial ? initial.autoSync !== false : true, enabled: initial ? initial.enabled !== false : true,
    values: { ...(initial?.config || {}) }, authMode: initial?.authMode || 'key', oauthHandoff: null,
  }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const def = providers[f.provider];
  const signIn = !!def.signIn && f.authMode === 'signin';
  const setV = (k, v) => setF((s) => ({ ...s, values: { ...s.values, [k]: v } }));
  const submit = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const body = { ...f, name: f.name || def.label };
      if (editing) await api(`/projects/${projectId}/ai-connectors/${initial.id}`, { method: 'PATCH', body });
      else await api(`/projects/${projectId}/ai-connectors`, { method: 'POST', body });
      notify(editing ? 'Connector updated' : 'Connector added - run "Sync now" to pull usage');
      onDone();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {!editing && (
        <div className="grid sm:grid-cols-3 gap-2">
          {Object.entries(providers).map(([k, p]) => (
            <button type="button" key={k} onClick={() => setF({ ...f, provider: k, values: {}, oauthHandoff: null })}
              className={`text-left rounded-lg border p-2.5 ${f.provider === k ? 'border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/40' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="text-sm font-medium text-slate-900">{p.label}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">{p.metrics}</div>
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">{def.help}</p>
      {def.signIn && <AuthChoice value={f.authMode} onChange={(authMode) => setF((s) => ({ ...s, authMode }))} keyLabel="Use keys" />}
      {signIn && <SignInButton key={def.signIn} purpose={def.signIn} signedInAs={initial?.signedInAs} onDone={(oauthHandoff) => setF((s) => ({ ...s, oauthHandoff }))} />}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Connection name"><Input value={f.name} placeholder={def.label} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Reports usage for (AI tech stack) *" hint={!lookups.techStack.length ? 'Add the tool first in Enterprise Setup → AI tech stack' : undefined}>
          <Select required value={f.techStackId} onChange={(e) => setF({ ...f, techStackId: e.target.value })} placeholder="Choose…" options={lookups.techStack.map((t) => ({ value: t.id, label: t.name }))} />
        </Field>
        <Field label="Attribute to business unit"><Select value={f.buId} onChange={(e) => setF({ ...f, buId: e.target.value })} placeholder="— Enterprise-wide —" options={lookups.businessUnit.map((b) => ({ value: b.id, label: b.name }))} /></Field>
        <Field label="Workflow / agent label (optional)"><Input value={f.workflow} onChange={(e) => setF({ ...f, workflow: e.target.value })} /></Field>
        {def.fields.filter((fld) => !(signIn && fld.auth)).map((fld) => (
          <Field key={fld.key} label={`${fld.label}${fld.required ? ' *' : ''}`} className={fld.key === 'resourceId' ? 'sm:col-span-2' : ''}
            hint={fld.secret && initial?.secretHints?.[fld.key] ? `Saved (${initial.secretHints[fld.key]}) - leave blank to keep` : fld.secret ? 'Encrypted at rest, never shown again' : undefined}>
            <Input type={fld.secret ? 'password' : 'text'} autoComplete="off" value={f.values[fld.key] || ''} required={fld.required && !(fld.secret && initial?.secretHints?.[fld.key])} onChange={(e) => setV(fld.key, e.target.value)} />
          </Field>
        ))}
      </div>
      {!def.push && (
        <div className="flex flex-wrap gap-5 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.autoSync} onChange={(e) => setF({ ...f, autoSync: e.target.checked })} />Auto-sync twice a day</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />Enabled</label>
        </div>
      )}
      <ErrorBox error={err} />
      <div className="flex justify-end"><Button type="submit" disabled={busy}>{editing ? 'Save' : 'Add connector'}</Button></div>
    </form>
  );
}

const statusBadge = (c) => {
  if (c.lastStatus === 'push') return <Badge tone="blue">Push API</Badge>;
  if (!c.enabled) return <Badge>Paused</Badge>;
  if (c.lastStatus === 'ok') return <Badge tone="green"><CheckCircle2 size={11} />Synced</Badge>;
  if (c.lastStatus === 'error') return <Badge tone="red"><AlertTriangle size={11} />Error</Badge>;
  return <Badge tone="amber"><Clock size={11} />Not synced yet</Badge>;
};

export function AiConnectorsPanel({ onSynced }) {
  const { projectId, access, lookups, notify } = useApp();
  const can = !!access.usage?.manage;
  const { data, error, loading, reload } = useApi(can ? `/projects/${projectId}/ai-connectors` : null, { skip: !can });
  const [modal, setModal] = useState(null); // 'new' | connector
  const [busy, setBusy] = useState(null);
  if (!can) return null;
  const act = (c, kind) => async () => {
    setBusy(`${c.id}:${kind}`);
    try {
      if (kind === 'test') { const r = await api(`/projects/${projectId}/ai-connectors/${c.id}/test`, { method: 'POST' }); notify(r.message); }
      if (kind === 'sync') { const r = await api(`/projects/${projectId}/ai-connectors/${c.id}/sync`, { method: 'POST', body: { days: 30 } }); notify(`Synced ${r.inserted} daily rows (${fmt.date(r.from)} – today)${r.seats != null ? ` · ${r.seats} seats` : ''}`); onSynced?.(); }
      if (kind === 'delete') {
        if (!window.confirm(`Remove "${c.name}"? Usage it already imported is kept unless you also choose to purge it.`)) return;
        const purge = window.confirm('Also delete the usage data imported by this connector?');
        await api(`/projects/${projectId}/ai-connectors/${c.id}${purge ? '?purge=true' : ''}`, { method: 'DELETE' }); notify('Connector removed'); onSynced?.();
      }
    } catch (e) { notify(e.message, 'error'); } finally { setBusy(null); reload(); }
  };
  const ts = Object.fromEntries(lookups.techStack.map((t) => [t.id, t.name]));
  const bu = Object.fromEntries(lookups.businessUnit.map((b) => [b.id, b.name]));
  return (
    <Card title={<span className="flex items-center gap-2"><Plug size={15} />AI model connectors</span>}
      subtitle="Connect AI platforms to pull token usage, cost and active users automatically - feeds every chart on this page"
      actions={<Button size="sm" icon={Plus} onClick={() => setModal('new')}>Add connector</Button>}>
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} /> : !data.connectors.length ? (
        <Empty icon={PlugZap} title="No AI platforms connected yet">Connect Anthropic Claude, OpenAI, GitHub Copilot, Microsoft 365 Copilot or Azure OpenAI by signing in or with read-only admin keys.</Empty>
      ) : (
        <Table dense rows={data.connectors} columns={[
          { key: 'name', label: 'Connector', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{data.providers[r.provider]?.label}</div>{r.signedInAs && <div className="text-xs text-slate-400">Signed in as {r.signedInAs}</div>}</div> },
          { key: 'scope', label: 'Reports as', render: (r) => <div className="text-xs">{ts[r.techStackId] || '–'}<div className="text-slate-400">{bu[r.buId] || 'Enterprise-wide'}</div></div> },
          { key: 'status', label: 'Status', render: (r) => <div>{statusBadge(r)}{r.lastError && <div className="text-[11px] text-red-700 max-w-xs truncate" title={r.lastError}>{r.lastError}</div>}</div> },
          { key: 'lastSyncAt', label: 'Last sync', render: (r) => <div className="text-xs">{fmt.ago(r.lastSyncAt)}{r.lastStatus === 'ok' && <div className="text-slate-400">{r.lastCount} rows{r.lastSeats != null ? ` · ${r.lastSeats} seats` : ''}</div>}</div> },
          { key: 'act', label: '', render: (r) => (
            <div className="flex gap-1 justify-end">
              {r.lastStatus !== 'push' && <>
                <Button size="sm" variant="secondary" icon={PlugZap} disabled={!!busy} onClick={act(r, 'test')}>{busy === `${r.id}:test` ? 'Testing…' : 'Test'}</Button>
                <Button size="sm" icon={RefreshCw} disabled={!!busy || !r.enabled} onClick={act(r, 'sync')}>{busy === `${r.id}:sync` ? 'Syncing…' : 'Sync now'}</Button>
              </>}
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setModal(r)} aria-label="Edit" />
              <Button size="sm" variant="ghost" icon={Trash2} disabled={!!busy} onClick={act(r, 'delete')} aria-label="Remove" />
            </div>) },
        ]} />
      )}
      <Modal open={!!modal} onClose={() => setModal(null)} wide title={modal === 'new' ? 'Connect an AI platform' : `Edit ${modal?.name}`}>
        {modal && data && <ConnectorForm providers={data.providers} initial={modal === 'new' ? null : modal} onDone={() => { setModal(null); reload(); }} />}
      </Modal>
    </Card>
  );
}
