import { useEffect, useRef, useState } from 'react';
import { Plus, ArrowLeft, Send, Copy, Download, Pencil, Trash2, Bot, ExternalLink, PlugZap, MessageCircle, Share2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Modal, Field, Input, Textarea, Select, Badge, Loading, ErrorBox, Empty, PageHeader, Tabs, cx } from '../components/ui.jsx';
import SignInButton, { AuthChoice } from '../components/SignInButton.jsx';
import { STARTERS, TONES, DESTINATIONS } from '../flows/agentKit.js';
import { AgentsList, AgentPublishExtras } from '../components/PowerPlatform.jsx';

function AgentForm({ initial, models, onSaved }) {
  const { projectId, notify } = useApp();
  const editing = !!initial?.id;
  const [f, setF] = useState(() => initial || null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  if (!f) {
    return (
      <div className="grid sm:grid-cols-2 gap-2">
        {STARTERS.map((s) => (
          <button key={s.key} type="button" onClick={() => setF({ ...s, name: s.key === 'blank' ? '' : s.name, tone: 'Friendly', knowledge: '', shared: false, modelId: '' })}
            className="text-left rounded-xl border border-slate-200 hover:border-indigo-500 p-3">
            <div className="text-sm font-semibold text-slate-900">{s.name}</div>
            <div className="text-xs text-slate-500 mt-0.5">{s.purpose || 'Describe your own agent.'}</div>
          </button>
        ))}
      </div>
    );
  }

  const setStarter = (i, value) => setF((s) => { const starters = [...(s.starters || [])]; starters[i] = value; return { ...s, starters }; });
  const readFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const content = await file.text();
    setF((s) => ({ ...s, knowledge: [s.knowledge, content].filter(Boolean).join('\n\n').slice(0, 40000) }));
  };
  const submit = async (e) => {
    e.preventDefault(); setError(null); setBusy(true);
    try {
      const saved = await api(`/projects/${projectId}/agents${editing ? `/${f.id}` : ''}`, { method: editing ? 'PATCH' : 'POST', body: f });
      notify(editing ? 'Agent saved' : 'Your agent is ready');
      onSaved(saved);
    } catch (x) { setError(x); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Name"><Input required maxLength={80} value={f.name} onChange={set('name')} placeholder="HR policy helper" /></Field>
      <Field label="One-line description"><Input maxLength={300} value={f.purpose || ''} onChange={set('purpose')} placeholder="Answers questions about leave and expenses" /></Field>
      <Field label="What should it do?" hint="Write it as you would explain it to a new colleague."><Textarea required rows={5} maxLength={8000} value={f.instructions} onChange={set('instructions')} /></Field>
      <Field label="Tone"><Select value={f.tone || ''} onChange={set('tone')} options={TONES} placeholder="No preference" /></Field>
      <Field label="Knowledge (optional)" hint="Paste text the agent should rely on, or add a text file (.txt, .md, .csv). Do not include anything its users should not see.">
        <Textarea rows={4} maxLength={40000} value={f.knowledge || ''} onChange={set('knowledge')} />
      </Field>
      <input type="file" accept=".txt,.md,.csv,text/plain" onChange={readFile} aria-label="Add a text file to the knowledge" className="block text-xs text-slate-600" />
      <div>
        <span className="block text-xs font-medium text-slate-600 mb-1">Example questions (optional)</span>
        <div className="grid sm:grid-cols-2 gap-2">
          {[0, 1].map((i) => <Input key={i} maxLength={200} aria-label={`Example question ${i + 1}`} value={f.starters?.[i] || ''} onChange={(e) => setStarter(i, e.target.value)} />)}
        </div>
      </div>
      {models.length > 1 && (
        <Field label="AI model"><Select value={f.modelId || ''} onChange={set('modelId')} placeholder="Company default" options={models.map((m) => ({ value: m.id, label: m.name }))} /></Field>
      )}
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={!!f.shared} onChange={set('shared')} />Share with everyone on this project</label>
      <ErrorBox error={error} />
      <div className="flex justify-end"><Button type="submit" disabled={busy}>{editing ? 'Save' : 'Create agent'}</Button></div>
    </form>
  );
}

function Chat({ agent, hasModel }) {
  const { projectId } = useApp();
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const end = useRef(null);
  useEffect(() => { if (messages.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);

  if (!hasModel) {
    return <Card><Empty icon={PlugZap} title="Chat is not switched on yet">An administrator needs to connect an AI model on the Agent Builder page. You can still publish this agent from the Publish tab.</Empty></Card>;
  }
  const send = async (value) => {
    const content = value.trim();
    if (!content || busy) return;
    const next = [...messages, { role: 'user', content }];
    setMessages(next); setDraft(''); setError(null); setBusy(true);
    try {
      const { reply } = await api(`/projects/${projectId}/agents/${agent.id}/chat`, { method: 'POST', body: { messages: next } });
      setMessages([...next, { role: 'assistant', content: reply }]);
    } catch (e) {
      // Put the question back so it can be sent again.
      setMessages(messages); setDraft(content); setError(e);
    } finally { setBusy(false); }
  };

  return (
    <Card>
      <div className="min-h-48 max-h-[55vh] overflow-y-auto space-y-3" aria-live="polite">
        {!messages.length && (
          <div className="flex flex-wrap gap-2 pt-2">
            <p className="w-full text-sm text-slate-500">Ask {agent.name} something.</p>
            {(agent.starters || []).map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => send(s)}>{s}</Button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cx('flex', m.role === 'user' && 'justify-end')}>
            <div className={cx('max-w-[85%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap break-words', m.role === 'user' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-800')}>{m.content}</div>
          </div>
        ))}
        {busy && <p className="text-xs text-slate-500">Thinking…</p>}
        <div ref={end} />
      </div>
      <div className="mt-3"><ErrorBox error={error} /></div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
        <Input value={draft} maxLength={8000} onChange={(e) => setDraft(e.target.value)} placeholder="Type your message" aria-label="Message" />
        <Button type="submit" icon={Send} disabled={busy || !draft.trim()}>Send</Button>
      </form>
      {messages.length > 0 && <button className="text-xs text-slate-500 underline mt-2" onClick={() => setMessages([])}>Start a new chat</button>}
    </Card>
  );
}

function Publish({ agent, canManage }) {
  const { notify, project } = useApp();
  const [key, setKey] = useState(null);
  const target = DESTINATIONS.find((d) => d.key === key);
  const copy = (s) => { navigator.clipboard?.writeText(s); notify('Copied'); };
  const download = () => {
    const href = URL.createObjectURL(new Blob([agent.knowledge], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href, download: `${agent.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-knowledge.txt` });
    a.click();
    URL.revokeObjectURL(href);
  };
  return (
    <div className="space-y-4">
      {canManage && <AgentPublishExtras agent={agent} tenantId={project.tenantId} />}
      <Card title="Where do you want to use this agent?">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {DESTINATIONS.map((d) => (
            <button key={d.key} type="button" aria-pressed={d.key === key} onClick={() => setKey(d.key)}
              className={cx('text-left rounded-xl border p-3.5', d.key === key ? 'border-indigo-600 bg-indigo-50/60' : 'border-slate-200 hover:border-slate-400')}>
              <div className="text-sm font-semibold text-slate-900">{d.name}</div>
              <div className="text-xs text-slate-500 mt-1">{d.note}</div>
            </button>
          ))}
        </div>
      </Card>
      {target && (
        <Card title={`Publish to ${target.name}`} actions={<a className="text-sm text-indigo-700 underline inline-flex items-center gap-1" href={target.url} target="_blank" rel="noreferrer">Open<ExternalLink size={12} /></a>}>
          <ol className="space-y-4">
            {target.steps(agent).map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center">{i + 1}</span>
                <div className="min-w-0 flex-1 max-w-2xl">
                  <div className="text-sm font-semibold text-slate-900">{s.title}</div>
                  <p className="text-xs text-slate-600 mt-0.5">{s.text}</p>
                  {s.copy?.map((c) => (
                    <div key={c.label} className="mt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500">{c.label}</span>
                        <Button size="sm" variant="ghost" icon={Copy} aria-label={`Copy ${c.label}`} onClick={() => copy(c.value)}>Copy</Button>
                      </div>
                      <pre className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 text-[11px] whitespace-pre-wrap break-words max-h-40 overflow-y-auto">{c.value}</pre>
                    </div>
                  ))}
                  {s.download && <Button size="sm" variant="secondary" icon={Download} className="mt-2" onClick={download}>Download knowledge file</Button>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}

function ModelForm({ providers, initial, onDone }) {
  const { projectId, notify } = useApp();
  const [f, setF] = useState(() => ({ provider: 'anthropic', model: providers.anthropic.models[0], name: '', endpoint: '', project: '', authMode: 'key', ...initial, apiKey: '', oauthHandoff: null }));
  const [error, setError] = useState(null);
  const def = providers[f.provider];
  const signIn = !!def.signIn && f.authMode === 'signin';
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    try {
      await api(`/projects/${projectId}/agent-models${initial ? `/${initial.id}` : ''}`, { method: initial ? 'PATCH' : 'POST', body: f });
      notify('AI model saved. Press Test to check it.');
      onDone();
    } catch (x) { setError(x); }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      {!initial && (
        <Field label="Provider">
          <Select value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value, model: providers[e.target.value].models?.[0] || '', oauthHandoff: null })} options={Object.entries(providers).map(([value, p]) => ({ value, label: p.label }))} />
        </Field>
      )}
      <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">{def.help} Usage is billed to that account.</p>
      <Field label="Model" hint={def.modelHint}>
        {def.models ? <Select value={f.model} onChange={set('model')} options={def.models} /> : <Input required value={f.model} onChange={set('model')} />}
      </Field>
      {def.needsEndpoint && <Field label="Endpoint"><Input required value={f.endpoint || ''} onChange={set('endpoint')} placeholder="https://your-resource.openai.azure.com" /></Field>}
      {def.signIn && <AuthChoice value={f.authMode} onChange={(authMode) => setF((s) => ({ ...s, authMode }))} />}
      {signIn ? (
        <>
          <SignInButton key={def.signIn} purpose={def.signIn} signedInAs={initial?.signedInAs} onDone={(oauthHandoff) => setF((s) => ({ ...s, oauthHandoff }))} />
          <p className="text-xs text-amber-800">Everyone's chats with this model run under your account and its access.</p>
          {f.provider === 'gemini' && <Field label="Google Cloud project ID (optional)" hint="Fill this in if Google asks for a project."><Input value={f.project || ''} onChange={set('project')} /></Field>}
        </>
      ) : (
        <Field label="API key" hint={initial?.keyHint ? `Saved (${initial.keyHint}). Leave blank to keep it.` : 'Encrypted, and never shown again.'}>
          <Input type="password" autoComplete="off" required={!initial?.keyHint} value={f.apiKey} onChange={set('apiKey')} />
        </Field>
      )}
      <Field label="Display name (optional)"><Input value={f.name} onChange={set('name')} /></Field>
      <ErrorBox error={error} />
      <div className="flex justify-end"><Button type="submit">Save</Button></div>
    </form>
  );
}

function Models({ data, reload }) {
  const { projectId, notify } = useApp();
  const [modal, setModal] = useState(null); // 'new' | model
  const [busy, setBusy] = useState(null);
  const test = async (m) => {
    setBusy(m.id);
    try { const r = await api(`/projects/${projectId}/agent-models/${m.id}/test`, { method: 'POST' }); notify(r.message); } catch (e) { notify(e.message, 'error'); } finally { setBusy(null); }
  };
  const remove = async (m) => {
    if (!window.confirm(`Remove "${m.name}"? Agents using it will use the next connected model.`)) return;
    try { await api(`/projects/${projectId}/agent-models/${m.id}`, { method: 'DELETE' }); notify('AI model removed'); reload(); } catch (e) { notify(e.message, 'error'); }
  };
  return (
    <Card title="AI models for chat" subtitle="Administrators only. The first model is the company default." actions={<Button size="sm" icon={Plus} onClick={() => setModal('new')}>Connect a model</Button>}>
      {!data.models.length && <p className="text-sm text-slate-500">Nothing connected yet. Connect Claude, ChatGPT, Azure OpenAI or Gemini so that agents can answer here.</p>}
      <ul className="divide-y divide-slate-100">
        {data.models.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="text-sm"><span className="font-medium">{m.name}</span><span className="text-xs text-slate-500 ml-2">{m.signedInAs ? `signed in as ${m.signedInAs}` : `key ${m.keyHint}`}</span></div>
            <div className="flex gap-1">
              <Button size="sm" variant="secondary" icon={PlugZap} disabled={busy === m.id} onClick={() => test(m)}>{busy === m.id ? 'Testing…' : 'Test'}</Button>
              <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${m.name}`} onClick={() => setModal(m)} />
              <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${m.name}`} onClick={() => remove(m)} />
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!modal} onClose={() => setModal(null)} title={modal === 'new' ? 'Connect an AI model' : `Edit ${modal?.name}`}>
        {modal && <ModelForm providers={data.providers} initial={modal === 'new' ? null : modal} onDone={() => { setModal(null); reload(); }} />}
      </Modal>
    </Card>
  );
}

function AgentsView() {
  const { projectId, notify, project } = useApp();
  const { data, error, loading, reload } = useApi(`/projects/${projectId}/agents`);
  const [openId, setOpenId] = useState(null);
  const [tab, setTab] = useState('chat');
  const [form, setForm] = useState(null); // 'new' | agent
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;

  const agent = data.agents.find((a) => a.id === openId);
  const open = (a, to = 'chat') => { setOpenId(a.id); setTab(to); };
  const saved = async (a) => { setForm(null); await reload(); open(a); };
  const remove = async (a) => {
    if (!window.confirm(`Delete "${a.name}"? This cannot be undone.`)) return;
    try { await api(`/projects/${projectId}/agents/${a.id}`, { method: 'DELETE' }); setOpenId(null); notify('Agent deleted'); reload(); } catch (e) { notify(e.message, 'error'); }
  };
  const formModal = (
    <Modal open={!!form} onClose={() => setForm(null)} wide title={form === 'new' ? 'New agent' : `Edit ${form?.name}`}>
      {form && <AgentForm initial={form === 'new' ? null : form} models={data.models} onSaved={saved} />}
    </Modal>
  );

  if (agent) {
    return (
      <div className="space-y-4">
        <button className="text-sm text-slate-600 inline-flex items-center gap-1" onClick={() => setOpenId(null)}><ArrowLeft size={14} />All agents</button>
        <PageHeader title={agent.name} subtitle={agent.purpose}
          actions={agent.canEdit && <><Button variant="secondary" icon={Pencil} onClick={() => setForm(agent)}>Edit</Button><Button variant="ghost" icon={Trash2} onClick={() => remove(agent)}>Delete</Button></>} />
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'chat', label: 'Chat' }, { key: 'publish', label: 'Publish' }]} />
        {/* Chat stays mounted so the conversation survives a look at the Publish tab. */}
        <div hidden={tab !== 'chat'}><Chat key={`${agent.id}:${agent.instructions}:${agent.knowledge}`} agent={agent} hasModel={data.models.length > 0} /></div>
        {tab === 'publish' && <Publish agent={agent} canManage={data.canManage} />}
        {formModal}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Agent Builder" subtitle="Describe an assistant in your own words, try it here, then use it in Copilot, ChatGPT, Claude or Gemini"
        actions={data.canCreate && <Button icon={Plus} onClick={() => setForm('new')}>New agent</Button>} />
      {!data.agents.length ? (
        <Card><Empty icon={Bot} title="No agents yet">{data.canCreate ? 'Press "New agent", pick a starting point and change the words to suit you.' : 'Shared agents will appear here.'}</Empty></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.agents.map((a) => (
            <Card key={a.id} title={a.name} subtitle={`By ${a.ownerName}`} actions={a.shared ? <Badge tone="green">Shared</Badge> : <Badge>Only me</Badge>}>
              <p className="text-sm text-slate-600 min-h-10 mb-3">{a.purpose || a.instructions.slice(0, 110)}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={MessageCircle} onClick={() => open(a)}>Chat</Button>
                <Button size="sm" variant="secondary" icon={Share2} onClick={() => open(a, 'publish')}>Publish</Button>
                {a.canEdit && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setForm(a)}>Edit</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {data.canManage && <AgentsList key={project.tenantId} tenantId={project.tenantId} />}
      {data.canManage && <Models data={data} reload={reload} />}
      {formModal}
    </div>
  );
}

/** Remounted when the project changes, so nothing from the previous project stays on screen. */
export default function Agents() {
  const { projectId } = useApp();
  return <AgentsView key={projectId} />;
}
