import { useState } from 'react';
import { BellRing, ClipboardCheck, CalendarClock, Blocks, Copy,Wand2, ListChecks, CheckCircle2, ExternalLink } from 'lucide-react';
import { api, API_BASE } from '../api.js';
import { useApp } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Select, ErrorBox, cx } from './ui.jsx';
import { TEMPLATES, EVENT_CHOICES } from '../flows/templates.js';
import { CUSTOM } from '../flows/custom.js';
import { createFlow, redirectUri } from '../flows/dataverse.js';

const ICONS = { notify: BellRing, approval: ClipboardCheck, reminder: CalendarClock, custom: Blocks };
const ALL_TEMPLATES = [...TEMPLATES, CUSTOM];
// Template settings are either fixed or depend on the answers so far.
const resolve = (setting, values) => (typeof setting === 'function' ? setting(values) : setting);
const link = 'text-indigo-700 underline inline-flex items-center gap-1';
const External = ({ href, children }) => <a className={link} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={11} /></a>;

function loadSettings(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

function Choice({ active, onClick, icon: Icon, title, text }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cx('text-left rounded-xl border p-3.5 transition-colors', active ? 'border-indigo-600 bg-indigo-50/60' : 'border-slate-200 hover:border-slate-400')}>
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Icon size={16} className="text-indigo-600" />{title}</div>
      <div className="text-xs text-slate-500 mt-1">{text}</div>
    </button>
  );
}

function Question({ q, value, onChange }) {
  if (q.type === 'toggle') {
    return <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{q.label}</label>;
  }
  if (q.type === 'checks' || q.type === 'events') {
    return (
      <fieldset>
        <legend className="text-xs font-medium text-slate-600 mb-1">{q.label}</legend>
        <div className="grid sm:grid-cols-2 gap-1.5">
          {(q.options || EVENT_CHOICES).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={value.includes(key)} onChange={() => onChange(value.includes(key) ? value.filter((x) => x !== key) : [...value, key])} />{label}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <Field label={q.label} hint={q.hint}>
      {q.type === 'select'
        ? <Select value={value} onChange={(e) => onChange(e.target.value)} options={q.options} />
        : <Input value={value} placeholder={q.placeholder} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

function CopyRow({ label, value, secret, onCopy }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
        <Button size="sm" variant="ghost" icon={Copy} aria-label={`Copy ${label}`} onClick={() => onCopy(value)}>Copy</Button>
      </div>
      <pre className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] whitespace-pre-wrap break-all">{secret ? '•••••••••••• (hidden, use Copy)' : value}</pre>
    </div>
  );
}

export default function FlowBuilder({ apiKey, tenantId, onConnected }) {
  const { projectId, project, notify } = useApp();
  const settingsKey = `aitp.flowSettings.${tenantId}`;
  const [templateKey, setTemplateKey] = useState(null);
  const [values, setValues] = useState({});
  const [method, setMethod] = useState(null);
  const [settings, setSettings] = useState(() => loadSettings(settingsKey));
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const [url, setUrl] = useState('');
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState(null);

  const template = ALL_TEMPLATES.find((t) => t.key === templateKey);
  const ctx = { apiBase: API_BASE || window.location.origin, apiKey, projectId };
  const problem = template ? template.validate(values) : null;
  const local = /\/\/(localhost|127\.)/.test(ctx.apiBase);
  const flowName = template ? `AI Transformation - ${template.name}${project?.name ? ` (${project.name})` : ''}` : '';

  const reset = () => { setCreated(false); setUrl(''); setConnected(false); setError(null); };
  const pick = (t) => { setTemplateKey(t.key); setValues(t.defaults); setMethod(null); reset(); };
  const set = (key, value) => { setValues((v) => ({ ...v, [key]: value })); reset(); };
  const setSetting = (key, value) => {
    const next = { ...settings, [key]: value };
    setSettings(next);
    localStorage.setItem(settingsKey, JSON.stringify(next));
  };
  const copy = (s) => { navigator.clipboard?.writeText(s); notify('Copied'); };

  const create = async () => {
    setError(null); setBusy(true);
    try {
      await createFlow({ settings, name: flowName, description: template.summary, definition: template.build(values, ctx), connectors: resolve(template.connectors, values) });
      setCreated(true);
      notify('Flow created in Power Automate');
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const connect = async () => {
    setError(null); setBusy(true);
    try {
      if (!/^https:\/\//.test(url.trim())) throw new Error('Paste the full HTTP URL from the flow trigger. It starts with https://');
      await api(`/projects/${projectId}/integrations/webhooks`, { method: 'POST', body: { name: flowName, url: url.trim(), events: template.events(values) } });
      setConnected(true);
      if (sendsTest) await api(`/projects/${projectId}/integrations/test`, { method: 'POST' });
      notify('Flow connected');
      setTimeout(onConnected, 800);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const sendsTest = template ? template.sendsTest?.(values) ?? template.key === 'notify' : false;
  const needsUrl = template ? resolve(template.needsUrl, values) : false;
  const settingsReady = settings.environmentUrl && settings.directoryId && settings.clientId;
  const showConnect = needsUrl && !problem && (method === 'guide' || (method === 'auto' && created));

  return (
    <div className="space-y-4">
      <Card title="1. What should the flow do?">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {ALL_TEMPLATES.map((t) => <Choice key={t.key} active={t.key === templateKey} onClick={() => pick(t)} icon={ICONS[t.key]} title={t.name} text={t.summary} />)}
        </div>
      </Card>

      {template && (
        <Card title="2. A few details">
          <div className="space-y-3 max-w-xl">
            {resolve(template.questions, values).filter((q) => !q.showIf || q.showIf(values)).map((q) => <Question key={q.key} q={q} value={values[q.key]} onChange={(value) => set(q.key, value)} />)}
            {problem && <p className="text-xs text-amber-700">{problem}</p>}
          </div>
        </Card>
      )}

      {template && !problem && (
        <Card title="3. How do you want to build it?">
          {local && <p className="text-xs text-amber-700 mb-3">You are on a local copy of the app. Power Automate cannot reach {ctx.apiBase}, so use the live site to build real flows.</p>}
          <div className="grid gap-3 md:grid-cols-2">
            <Choice active={method === 'auto'} onClick={() => { setMethod('auto'); setError(null); }} icon={Wand2} title="Create it for me" text="Sign in with your work account and the flow is created in your Power Automate. Needs Power Automate premium and a one-time setup by your Microsoft 365 administrator." />
            <Choice active={method === 'guide'} onClick={() => { setMethod('guide'); setError(null); }} icon={ListChecks} title="Guide me step by step" text="Build it yourself in Power Automate, copying each value from here. No app setup needed." />
          </div>

          {method === 'auto' && (
            <div className="mt-4 space-y-3 max-w-xl">
              <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
                <summary className="cursor-pointer font-medium text-slate-700">One-time setup (Microsoft 365 administrator)</summary>
                <ol className="list-decimal ml-4 mt-2 space-y-1">
                  <li>Open <External href="https://entra.microsoft.com">entra.microsoft.com</External> → App registrations → New registration.</li>
                  <li>Under Authentication add a platform "Single-page application" with the redirect address below.</li>
                  <li>API permissions → Add → Dynamics CRM → Delegated → user_impersonation → Grant admin consent.</li>
                  <li>Copy the Application (client) ID and Directory (tenant) ID into the boxes below.</li>
                  <li>In <External href="https://make.powerautomate.com">Power Automate</External> → ⚙ → Session details, copy the "Instance url". That is the environment URL.</li>
                </ol>
                <div className="mt-2"><CopyRow label="Redirect address" value={redirectUri()} onCopy={copy} /></div>
              </details>
              <Field label="Environment URL"><Input value={settings.environmentUrl || ''} placeholder="https://yourorg.crm4.dynamics.com" onChange={(e) => setSetting('environmentUrl', e.target.value)} /></Field>
              <Field label="Directory (tenant) ID"><Input value={settings.directoryId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setSetting('directoryId', e.target.value)} /></Field>
              <Field label="Application (client) ID"><Input value={settings.clientId || ''} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setSetting('clientId', e.target.value)} /></Field>
              <Button icon={Wand2} onClick={create} disabled={busy || !settingsReady || created}>{busy && !created ? 'Creating…' : 'Create flow in Power Automate'}</Button>
              {created && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                  <div className="font-medium flex items-center gap-1.5"><CheckCircle2 size={15} />"{flowName}" is created, and still turned off.</div>
                  <ol className="list-decimal ml-5 mt-1 text-xs space-y-1">
                    <li>Open <External href="https://make.powerautomate.com">make.powerautomate.com</External> → Solutions → Default Solution → Cloud flows → open the flow → Edit.</li>
                    <li>Sign in to each connection it asks for, save, then Turn on.</li>
                    {needsUrl && <li>Open the first step, copy its "HTTP URL" and paste it below.</li>}
                  </ol>
                </div>
              )}
            </div>
          )}

          {method === 'guide' && (
            <ol className="mt-4 space-y-4">
              {template.steps(values, ctx).map((s, i) => (
                <li key={s.title} className="flex gap-3">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center">{i + 1}</span>
                  <div className="min-w-0 flex-1 max-w-2xl">
                    <div className="text-sm font-semibold text-slate-900">{s.title}</div>
                    <p className="text-xs text-slate-600 mt-0.5">{s.text}</p>
                    {s.copy?.map((c) => <div key={c.label} className="mt-2"><CopyRow {...c} onCopy={copy} /></div>)}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-3 max-w-xl"><ErrorBox error={error} /></div>
        </Card>
      )}

      {showConnect && (
        <Card title="4. Connect the flow to this platform">
          <div className="flex flex-wrap items-end gap-2 max-w-2xl">
            <Field label="HTTP URL from the flow's trigger" className="flex-1 min-w-64">
              <Input value={url} placeholder="https://…" onChange={(e) => { setUrl(e.target.value); setConnected(false); }} />
            </Field>
            <Button onClick={connect} disabled={busy || !url.trim() || connected}>Connect</Button>
          </div>
          {connected && (
            <p className="text-sm text-emerald-800 mt-2 flex items-center gap-1.5"><CheckCircle2 size={15} />
              {sendsTest ? 'Connected. A test event is on its way to the flow.' : 'Connected. Do the thing you chose (for example request a sign-off) to try it.'}
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
