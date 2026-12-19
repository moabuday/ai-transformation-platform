// Email notifications: which emails the platform sends, to whom, with what message, and from which of the
// enterprise's own mailboxes. Set up like a flow: 1. when, 2. who, 3. the message.
import { useEffect, useRef, useState } from 'react';
import {
  Mail, Plus, Send, Pencil, Trash2, ClipboardCheck, UserPlus, CheckCircle2, ShieldCheck, CalendarClock, BellRing, AlertTriangle, ExternalLink, Sparkles,
} from 'lucide-react';
import { api, fmt } from '../api.js';
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, inputCls, Badge, Loading, ErrorBox, PageHeader, Table, Tabs, Empty, cx } from '../components/ui.jsx';

const ICONS = { ClipboardCheck, UserPlus, CheckCircle2, ShieldCheck, CalendarClock };
const link = 'text-indigo-700 underline inline-flex items-center gap-1';
const External = ({ href, children }) => <a className={link} href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={11} /></a>;

function Choice({ active, onClick, icon: Icon, title, text, disabled }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} disabled={disabled}
      className={cx('text-left rounded-xl border p-3.5 transition-colors disabled:opacity-60 disabled:cursor-not-allowed', active ? 'border-indigo-600 bg-indigo-50/60' : 'border-slate-200 hover:border-slate-400')}>
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Icon size={16} className="text-indigo-600" />{title}</div>
      {text && <div className="text-xs text-slate-500 mt-1">{text}</div>}
    </button>
  );
}

const recipientSummary = (rule, data) => {
  const parts = [];
  if (rule.recipients.primary) parts.push(data.triggers[rule.trigger]?.primaryLabel.toLowerCase());
  if (rule.recipients.roles.length) parts.push(rule.recipients.roles.map((r) => data.roles.find((x) => x.value === r)?.label || r).join(', '));
  if (rule.recipients.emails.length) parts.push(rule.recipients.emails.join(', '));
  const text = parts.filter(Boolean).join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// ---------- 1-2-3 editor ----------
function RuleEditor({ tenantId, data, initial, onCancel, onSaved }) {
  const { notify } = useApp();
  const [draft, setDraft] = useState(() => initial
    ? { ...initial, recipients: { ...initial.recipients, emails: initial.recipients.emails.join(', ') } }
    : { name: '', trigger: null, enabled: true, recipients: { primary: true, roles: [], emails: '' }, subject: '', body: '' });
  const [previewMsg, setPreviewMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const subjectRef = useRef(null);
  const bodyRef = useRef(null);
  const lastField = useRef('body');
  const trigger = draft.trigger && data.triggers[draft.trigger];
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setRecipients = (patch) => setDraft((d) => ({ ...d, recipients: { ...d.recipients, ...patch } }));

  const pickTrigger = (key) => {
    const t = data.triggers[key];
    const prev = draft.trigger && data.triggers[draft.trigger];
    // Swap in the new trigger's suggested message unless the current one was written by hand.
    const untouched = !draft.body || (prev && draft.body === prev.body && draft.subject === prev.subject);
    set({ trigger: key, ...(untouched ? { subject: t.subject, body: t.body } : {}), ...(!draft.name || draft.name === prev?.label ? { name: t.label } : {}) });
  };

  // Rendered preview with sample values (debounced).
  useEffect(() => {
    if (!draft.trigger) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      api(`/tenants/${tenantId}/notifications/preview`, { method: 'POST', body: { trigger: draft.trigger, subject: draft.subject, body: draft.body } })
        .then((m) => alive && setPreviewMsg(m)).catch(() => {});
    }, 350);
    return () => { alive = false; clearTimeout(timer); };
  }, [tenantId, draft.trigger, draft.subject, draft.body]);

  const insert = (key) => {
    const token = `{{${key}}}`;
    const field = lastField.current;
    const el = field === 'subject' ? subjectRef.current : bodyRef.current;
    const value = draft[field] || '';
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    set({ [field]: value.slice(0, start) + token + value.slice(end) });
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(start + token.length, start + token.length); } });
  };

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const body = { ...draft, recipients: { ...draft.recipients, emails: draft.recipients.emails } };
      if (draft.id) await api(`/tenants/${tenantId}/notifications/rules/${draft.id}`, { method: 'PUT', body });
      else await api(`/tenants/${tenantId}/notifications/rules`, { method: 'POST', body });
      notify(draft.id ? 'Notification saved' : 'Notification added');
      onSaved();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Card title="1. When should the email be sent?">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Object.entries(data.triggers).map(([key, t]) => (
            <Choice key={key} active={draft.trigger === key} onClick={() => pickTrigger(key)} icon={ICONS[t.icon] || BellRing} title={t.label} text={t.description} />
          ))}
        </div>
      </Card>

      {trigger && (
        <Card title="2. Who receives it?">
          <div className="space-y-3 max-w-2xl">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={draft.recipients.primary} onChange={(e) => setRecipients({ primary: e.target.checked })} />
              {trigger.primaryLabel}
            </label>
            <fieldset>
              <legend className="text-xs font-medium text-slate-600 mb-1">Also send to everyone in the project with these roles</legend>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                {data.roles.map((r) => (
                  <label key={r.value} className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={draft.recipients.roles.includes(r.value)}
                      onChange={() => setRecipients({ roles: draft.recipients.roles.includes(r.value) ? draft.recipients.roles.filter((x) => x !== r.value) : [...draft.recipients.roles, r.value] })} />
                    {r.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="And these email addresses" hint="Separate addresses with commas, for example a team mailbox.">
              <Input value={draft.recipients.emails} placeholder="ai-office@yourcompany.com" onChange={(e) => setRecipients({ emails: e.target.value })} />
            </Field>
          </div>
        </Card>
      )}

      {trigger && (
        <Card title="3. Write the message" subtitle="Click a field to insert it where your cursor is. It is filled in for each email.">
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-3 min-w-0">
              <Field label="Name (only you see this)"><Input value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="Subject">
                <input ref={subjectRef} className={inputCls} value={draft.subject} onFocus={() => { lastField.current = 'subject'; }} onChange={(e) => set({ subject: e.target.value })} />
              </Field>
              <Field label="Message" hint="Leave an empty line between paragraphs. Web addresses become links.">
                <textarea ref={bodyRef} rows={12} value={draft.body} onFocus={() => { lastField.current = 'body'; }} onChange={(e) => set({ body: e.target.value })} className={cx(inputCls, 'h-auto py-2 font-mono text-[13px]')} />
              </Field>
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1">Insert a field</div>
                <div className="flex flex-wrap gap-1.5">
                  {trigger.fields.map(([key, label]) => (
                    <button key={key} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(key)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 hover:border-indigo-400 hover:bg-indigo-50" title={`{{${key}}}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-600 mb-1">Preview with example values</div>
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-100 bg-slate-50 text-sm"><span className="text-slate-500">Subject: </span><span className="font-medium text-slate-900">{previewMsg?.subject || '…'}</span></div>
                <iframe title="Email preview" sandbox="" srcDoc={previewMsg?.html || ''} className="w-full h-[420px] bg-white" />
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Turned on
        </label>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button onClick={save} disabled={busy || !trigger}>{busy ? 'Saving…' : draft.id ? 'Save notification' : 'Add notification'}</Button>
        </div>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}

// ---------- list of notifications ----------
function RulesTab({ tenantId, data, reload, goToSender }) {
  const { notify } = useApp();
  const [editing, setEditing] = useState(null); // null | 'new' | rule
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const run = async (key, work) => {
    setBusy(key); setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const base = `/tenants/${tenantId}/notifications`;
  const toggle = (r) => run(r.id, async () => { await api(`${base}/rules/${r.id}`, { method: 'PUT', body: { enabled: !r.enabled } }); reload(); });
  const remove = (r) => window.confirm(`Delete "${r.name}"? No more of these emails will be sent.`) && run(r.id, async () => { await api(`${base}/rules/${r.id}`, { method: 'DELETE' }); notify('Notification deleted'); reload(); });
  const test = (r) => run(`test-${r.id}`, async () => notify((await api(`${base}/rules/${r.id}/test`, { method: 'POST' })).message));
  const addDefaults = () => run('defaults', async () => { await api(`${base}/rules/defaults`, { method: 'POST' }); notify('Recommended notifications added'); reload(); });
  const sending = data.sender.configured && data.sender.enabled;

  if (editing) {
    return <RuleEditor tenantId={tenantId} data={data} initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />;
  }
  return (
    <div className="space-y-4">
      {!sending && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-3">
          <span className="flex items-center gap-2"><AlertTriangle size={16} />{data.sender.configured ? 'Sending is turned off, so no emails go out.' : 'No emails go out until your enterprise\'s mailbox is connected.'}</span>
          <Button size="sm" variant="secondary" icon={Mail} onClick={goToSender}>{data.sender.configured ? 'Open sender mailbox' : 'Connect a mailbox'}</Button>
        </div>
      )}
      <Card title="Notifications" subtitle="Each one sends an email when something happens on the platform."
        actions={data.canManage && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>New notification</Button>}>
        {!data.rules.length ? (
          <Empty icon={BellRing} title="No notifications yet">
            {data.canManage && (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button icon={Sparkles} onClick={addDefaults} disabled={busy === 'defaults'}>Add the recommended ones</Button>
                <Button variant="secondary" icon={Plus} onClick={() => setEditing('new')}>Start from scratch</Button>
              </div>
            )}
            <p className="text-xs text-slate-500 mt-2">Recommended: an email when an assessment is assigned, and a welcome email for new users.</p>
          </Empty>
        ) : (
          <ul className="divide-y divide-slate-100 -mx-5">
            {data.rules.map((r) => {
              const t = data.triggers[r.trigger];
              const Icon = ICONS[t?.icon] || BellRing;
              return (
                <li key={r.id} className="px-5 py-3 flex flex-wrap items-start gap-3">
                  <span className="mt-0.5 w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 grid place-items-center shrink-0"><Icon size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900">{r.name}</span>
                      {data.canManage
                        ? <button onClick={() => toggle(r)} disabled={busy === r.id} title={r.enabled ? 'Turn off' : 'Turn on'}><Badge tone={r.enabled ? 'green' : 'slate'}>{r.enabled ? 'On' : 'Off'}</Badge></button>
                        : <Badge tone={r.enabled ? 'green' : 'slate'}>{r.enabled ? 'On' : 'Off'}</Badge>}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">When: {t?.label || r.trigger} · To: {recipientSummary(r, data)}</div>
                    <div className="text-xs text-slate-600 mt-0.5 truncate">Subject: {r.subject}</div>
                  </div>
                  {data.canManage && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" icon={Send} onClick={() => test(r)} disabled={!data.sender.configured || busy === `test-${r.id}`} title={data.sender.configured ? 'Send a sample to your own email' : 'Connect a mailbox first'}>{busy === `test-${r.id}` ? 'Sending…' : 'Send me a test'}</Button>
                      <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)}>Edit</Button>
                      <Button size="sm" variant="ghost" icon={Trash2} onClick={() => remove(r)} aria-label={`Delete ${r.name}`} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3"><ErrorBox error={error} /></div>
      </Card>
    </div>
  );
}

// ---------- the enterprise's mailbox ----------
const SENDER_CHOICES = [
  { key: 'microsoft365', icon: Mail, title: 'Microsoft 365', text: 'Send from an Exchange Online mailbox, for example ai-transformation@yourcompany.com. Recommended for Microsoft 365 companies.' },
  { key: 'smtp', icon: Send, title: 'SMTP mail server', text: 'Google Workspace, Exchange on-premises or an email service such as SendGrid.' },
];

function SenderTab({ tenantId, data, onSaved }) {
  const { notify, user } = useApp();
  const s = data.sender;
  const [type, setType] = useState(s.type || 'microsoft365');
  const [config, setConfig] = useState(() => (s.configured ? s.config : { tenantId: data.ssoEntraTenantId, port: 587 }));
  const [secret, setSecret] = useState('');
  const [enabled, setEnabled] = useState(s.configured ? s.enabled : true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const base = `/tenants/${tenantId}/notifications/sender`;
  const field = (key) => ({ value: config[key] ?? '', onChange: (e) => setConfig((c) => ({ ...c, [key]: e.target.value })) });
  const canEdit = data.canManageSender;
  const keepsSecret = s.hasSecret && s.type === type;

  const run = async (name, work) => {
    setBusy(name); setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const body = () => ({ type, config, secret, enabled });
  const test = () => run('test', async () => notify((await api(`${base}/test`, { method: 'POST', body: body() })).message));
  const save = (e) => { e.preventDefault(); run('save', async () => { await api(base, { method: 'PUT', body: body() }); setSecret(''); notify('Sender mailbox saved'); onSaved(); }); };

  return (
    <div className="space-y-4">
      <Card title="Status">
        {s.configured ? (
          <div className="text-sm text-slate-700 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={s.enabled ? 'green' : 'slate'}>{s.enabled ? 'Sending' : 'Turned off'}</Badge>
              <span>Emails are sent from <b>{s.config.fromAddress}</b> through {data.senderTypes[s.type]?.label}.</span>
            </div>
            {s.verifiedAt && <div className="text-xs text-slate-500">Last successful test {fmt.ago(s.verifiedAt)}.</div>}
            {s.lastError && <div className="text-xs text-red-700">The last email failed: {s.lastError}</div>}
          </div>
        ) : <p className="text-sm text-slate-600">No mailbox is connected yet, so no notification emails are sent.</p>}
      </Card>

      {canEdit ? (
        <Card title="Send emails from" subtitle="Your people receive notifications from your own company address, not from the platform.">
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              {SENDER_CHOICES.map((c) => <Choice key={c.key} active={type === c.key} onClick={() => { setType(c.key); setSecret(''); setError(null); }} icon={c.icon} title={c.title} text={c.text} />)}
            </div>

            {type === 'microsoft365' && (
              <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 max-w-2xl">
                <summary className="cursor-pointer font-medium text-slate-700">One-time setup (Microsoft 365 administrator)</summary>
                <ol className="list-decimal ml-4 mt-2 space-y-1">
                  <li>Choose or create the mailbox to send from (a shared mailbox works and needs no licence).</li>
                  <li>In <External href="https://entra.microsoft.com">entra.microsoft.com</External> → App registrations → New registration. Name it for example "AI Transformation Platform notifications".</li>
                  <li>API permissions → Add a permission → Microsoft Graph → Application permissions → <b>Mail.Send</b> → Grant admin consent.</li>
                  <li>Certificates &amp; secrets → New client secret. Copy its value into the box below.</li>
                  <li>Copy the Application (client) ID and Directory (tenant) ID from the app's Overview page.</li>
                  <li>Recommended: limit the app to this one mailbox with an Exchange Online application access policy (<External href="https://learn.microsoft.com/graph/auth-limit-mailbox-access">how to</External>).</li>
                </ol>
              </details>
            )}

            <div className="grid sm:grid-cols-2 gap-3 max-w-2xl">
              <Field label="Send from (email address)" className="sm:col-span-2"><Input type="email" placeholder="ai-transformation@yourcompany.com" {...field('fromAddress')} required /></Field>
              {type === 'microsoft365' ? (
                <>
                  <Field label="Directory (tenant) ID" hint={data.ssoEntraTenantId ? 'Filled in from your company sign-in settings.' : undefined}><Input placeholder="00000000-0000-0000-0000-000000000000" {...field('tenantId')} required /></Field>
                  <Field label="Application (client) ID"><Input placeholder="00000000-0000-0000-0000-000000000000" {...field('clientId')} required /></Field>
                  <Field label="Client secret" className="sm:col-span-2" hint={keepsSecret ? 'Leave empty to keep the saved secret.' : 'Stored encrypted. It is never shown again.'}>
                    <Input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={keepsSecret ? '••••••••' : ''} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Sender name"><Input placeholder="Contoso AI Transformation" {...field('fromName')} /></Field>
                  <Field label="SMTP server"><Input placeholder="smtp.gmail.com" {...field('host')} required /></Field>
                  <Field label="Port" hint="587 (STARTTLS) or 465 (SSL)"><Input type="number" {...field('port')} /></Field>
                  <Field label="User name" hint="Leave empty for a relay that needs no sign-in."><Input autoComplete="off" {...field('username')} /></Field>
                  <Field label="Password" className="sm:col-span-2" hint={keepsSecret ? 'Leave empty to keep the saved password.' : 'For Google Workspace use an app password. Stored encrypted.'}>
                    <Input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={keepsSecret ? '••••••••' : ''} />
                  </Field>
                </>
              )}
              <Field label="Replies go to (optional)" className="sm:col-span-2" hint="Where answers to a notification should land, if not the sending mailbox."><Input type="email" placeholder="ai-office@yourcompany.com" {...field('replyTo')} /></Field>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Send notification emails
            </label>
            <div className="max-w-2xl"><ErrorBox error={error} /></div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" icon={Send} onClick={test} disabled={!!busy}>{busy === 'test' ? 'Sending…' : `Send a test email to ${user.email}`}</Button>
              <Button type="submit" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
            </div>
          </form>
        </Card>
      ) : <p className="text-sm text-slate-500">Only Platform or Enterprise Admins can change the sender mailbox.</p>}
    </div>
  );
}

// ---------- page ----------
export default function Notifications() {
  const { project } = useApp();
  const tenantId = project.tenantId;
  const { data, error, loading, reload } = useApi(`/tenants/${tenantId}/notifications`);
  const [tab, setTab] = useState('rules');
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} />;

  const failed = data.log.filter((l) => l.status === 'failed').length;
  return (
    <div className="space-y-5">
      <PageHeader title="Email notifications" subtitle="Emails sent from your enterprise's own mailbox when people are assigned work or join the platform" />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'rules', label: 'Notifications', count: data.rules.length },
        { key: 'sender', label: 'Sender mailbox' },
        { key: 'log', label: 'Sent emails', count: data.log.length },
      ]} />
      {tab === 'rules' && <RulesTab key={tenantId} tenantId={tenantId} data={data} reload={reload} goToSender={() => setTab('sender')} />}
      {tab === 'sender' && <SenderTab key={`${tenantId}-${data.sender.updatedAt || ''}`} tenantId={tenantId} data={data} onSaved={reload} />}
      {tab === 'log' && (
        <Card title="Sent emails" subtitle={failed ? `${failed} of the last ${data.log.length} could not be sent. Point at a red badge to see why.` : 'The most recent 200 emails.'}>
          <Table dense rows={data.log} empty="No emails sent yet" columns={[
            { key: 'sentAt', label: 'When', render: (r) => <span className="text-xs whitespace-nowrap">{fmt.ago(r.sentAt)}</span> },
            { key: 'ruleName', label: 'Notification', render: (r) => <span className="text-xs">{r.ruleName}</span> },
            { key: 'to', label: 'To', render: (r) => <span className="text-xs text-slate-600 break-all">{r.to.slice(0, 3).join(', ')}{r.to.length > 3 ? ` +${r.to.length - 3} more` : ''}</span> },
            { key: 'subject', label: 'Subject', render: (r) => <span className="text-xs">{r.subject}</span> },
            { key: 'status', label: 'Status', render: (r) => <span title={r.error || ''}><Badge tone={r.status === 'sent' ? 'green' : r.status === 'failed' ? 'red' : 'amber'}>{r.status === 'sent' ? 'Sent' : r.status === 'failed' ? 'Failed' : 'Not sent'}</Badge></span> },
          ]} />
          {data.log.some((l) => l.status !== 'sent') && (
            <ul className="mt-3 space-y-1 text-xs text-slate-600">
              {[...new Set(data.log.filter((l) => l.error).map((l) => l.error))].slice(0, 3).map((e) => <li key={e}>• {e}</li>)}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
