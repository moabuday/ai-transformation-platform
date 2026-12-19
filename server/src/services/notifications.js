// Email notifications: rules an enterprise sets up ("when X happens, email these people this message"),
// sent from the enterprise's own mailbox (services/mail.js).
//
// Every domain event passes through notifyFromEvent(). For each enabled rule whose trigger matches, the recipients are
// resolved, the subject and body are filled in, and the emails are queued. Sending happens in the background, one
// enterprise at a time, so a large assignment never holds up the request that caused it.
import { db, uid, nowIso, flushPending } from '../db/store.js';
import { featureOn } from './features.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { createMailer, cleanSenderConfig, secretIdentity, SENDER_TYPES } from './mail.js';
import { projectUsers } from './metrics.js';
import { roleLabel, userRole, baseRole } from './access.js';
import { ROLE_KEYS } from '../config/roles.js';

const LOG_MAX = 2000;
const MAX_RECIPIENTS = 500;
const BCC_CHUNK = 50;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const appUrl = (path = '') => `${(process.env.APP_URL || 'https://moabuday.github.io/ai-transformation-platform/').replace(/\/$/, '')}${path}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'no due date');
const person = (u) => (u?.email ? { id: u.id || null, name: u.name || u.email.split('@')[0], email: String(u.email).toLowerCase() } : null);
const userById = (id) => (id ? db.get('user', id) : null);
const projectName = (evt) => (evt.projectId && db.get('project', evt.projectId)?.name) || '';

// Placeholders every message can use.
export const COMMON_FIELDS = [
  ['recipient.name', 'Recipient name'],
  ['recipient.email', 'Recipient email'],
  ['enterprise.name', 'Enterprise name'],
  ['project.name', 'Project name'],
  ['actor.name', 'Who did it'],
  ['link', 'Link to the platform'],
];

/**
 * What can send an email. `events` are the domain events (without the aitp. prefix) that fire it,
 * `primary` is who naturally receives it, `fields` are its own placeholders and `sample` fills them in previews.
 */
export const TRIGGERS = {
  'assessment.assigned': {
    label: 'An assessment is assigned',
    description: 'Tell people they have a readiness assessment to fill in.',
    icon: 'ClipboardCheck',
    events: ['assessment.assigned'],
    primaryLabel: 'The people it is assigned to',
    path: '/assessments',
    fields: [['assessment.title', 'Assessment title'], ['assessment.template', 'Template name'], ['assessment.dueDate', 'Due date']],
    vars: (evt) => ({ assessment: { title: evt.data?.title, template: evt.data?.templateName, dueDate: fmtDate(evt.data?.dueDate) } }),
    primary: (evt) => (evt.data?.recipients || []).map((r) => person(userById(r.id) || r)),
    sample: { assessment: { title: 'Baseline AI readiness', template: 'Standard readiness (7 dimensions)', dueDate: fmtDate(new Date(Date.now() + 14 * 864e5)) } },
    subject: 'New assessment: {{assessment.title}}',
    body: 'Hello {{recipient.name}},\n\n{{actor.name}} has asked you to complete the "{{assessment.title}}" assessment for {{project.name}}. It is due by {{assessment.dueDate}}.\n\nOpen the assessment: {{link}}\n\nThank you,\n{{enterprise.name}} AI Transformation team',
  },
  'user.onboarded': {
    label: 'A user is added to the platform',
    description: 'Welcome people when they are invited or join through company sign-in.',
    icon: 'UserPlus',
    events: ['user.created', 'user.provisioned'],
    primaryLabel: 'The new user',
    path: '/',
    fields: [['user.name', 'New user name'], ['user.email', 'New user email'], ['user.role', 'New user role']],
    vars: (evt) => ({ user: { name: evt.data?.name, email: evt.data?.email, role: roleLabel(evt.tenantId, userRole(evt.data || {})) } }),
    primary: (evt) => [person(evt.data)],
    sample: { user: { name: 'Sara Ahmed', email: 'sara.ahmed@contoso.com', role: 'AI Champion' } },
    subject: 'Welcome to the {{enterprise.name}} AI Transformation Platform',
    body: 'Hello {{recipient.name}},\n\nYou now have access to the {{enterprise.name}} AI Transformation Platform as {{user.role}}.\n\nSign in with your work email ({{recipient.email}}): {{link}}\n\nWelcome aboard,\n{{enterprise.name}} AI Transformation team',
  },
  'assessment.submitted': {
    label: 'An assessment is submitted',
    description: 'Let the person who assigned it know a response came in.',
    icon: 'CheckCircle2',
    events: ['assessment.submitted'],
    primaryLabel: 'The person who assigned it',
    path: '/assessments',
    fields: [['assessment.title', 'Assessment title'], ['respondent.name', 'Who submitted it'], ['assessment.score', 'Overall score']],
    vars: (evt) => {
      const a = db.get('assessmentAssignment', evt.data?.assignmentId);
      return { assessment: { title: a?.title || '', score: evt.data?.overall != null ? `${evt.data.overall}%` : '' }, respondent: { name: evt.actor?.name || '' } };
    },
    primary: (evt) => [person(userById(db.get('assessmentAssignment', evt.data?.assignmentId)?.assignedBy))],
    sample: { assessment: { title: 'Baseline AI readiness', score: '72.5%' }, respondent: { name: 'Sara Ahmed' } },
    subject: '{{respondent.name}} submitted "{{assessment.title}}"',
    body: 'Hello {{recipient.name}},\n\n{{respondent.name}} has submitted the "{{assessment.title}}" assessment in {{project.name}} (overall score {{assessment.score}}).\n\nSee the results: {{link}}',
  },
  'signoff.requested': {
    label: 'A sign-off is requested',
    description: 'Ask approvers to review a GRC, security or privacy sign-off.',
    icon: 'ShieldCheck',
    events: ['signoff.requested'],
    primaryLabel: 'People with the approver role in the project',
    path: '/design',
    fields: [['signoff.type', 'Sign-off type'], ['signoff.dueDate', 'Due date']],
    vars: (evt) => ({ signoff: { type: evt.data?.type || '', dueDate: fmtDate(evt.data?.dueDate) } }),
    primary: (evt) => usersWithRoles(evt, [evt.data?.approverRole].filter(Boolean)),
    sample: { signoff: { type: 'Security', dueDate: fmtDate(new Date(Date.now() + 7 * 864e5)) } },
    subject: '{{signoff.type}} sign-off requested for {{project.name}}',
    body: 'Hello {{recipient.name}},\n\n{{actor.name}} has requested a {{signoff.type}} sign-off in {{project.name}}, due by {{signoff.dueDate}}.\n\nReview it: {{link}}',
  },
  'timeline.changed': {
    label: 'Timeline dates change',
    description: 'Tell task owners when phase or milestone dates move.',
    icon: 'CalendarClock',
    events: ['timeline.changed'],
    primaryLabel: 'Owners of the affected tasks (by role)',
    path: '/timeline',
    fields: [['change.summary', 'What changed'], ['change.taskCount', 'Number of affected tasks']],
    vars: (evt) => ({ change: { summary: evt.data?.summary || '', taskCount: String(evt.data?.affectedTaskCount ?? (evt.data?.affectedTasks || []).length) } }),
    primary: (evt) => usersWithRoles(evt, evt.data?.affectedRoles || []),
    sample: { change: { summary: 'Phase 2 end date moved from 14 March to 28 March', taskCount: '6' } },
    subject: 'Timeline update for {{project.name}}',
    body: 'Hello {{recipient.name}},\n\n{{actor.name}} changed the timeline of {{project.name}}: {{change.summary}}.\n{{change.taskCount}} tasks are affected. Please check your due dates: {{link}}',
  },
};
export const TRIGGER_KEYS = Object.keys(TRIGGERS);

/** Users of the event's project (or enterprise) whose role, built-in or the enterprise's own, is in `roles`. */
function usersWithRoles(evt, roles) {
  if (!roles.length) return [];
  const project = evt.projectId && db.get('project', evt.projectId);
  const pool = project ? projectUsers(project) : db.where('user', (u) => u.tenantId === evt.tenantId);
  return pool.filter((u) => roles.includes(userRole(u)) || roles.includes(u.role) || roles.includes(baseRole(evt.tenantId, userRole(u)))).map(person);
}

// ---------- message rendering ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const lookup = (vars, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), vars);
export const fill = (template, vars) => String(template || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path) => {
  const v = lookup(vars, path);
  return v == null || typeof v === 'object' ? '' : String(v);
});
const usesRecipient = (rule) => /\{\{\s*recipient\./.test(`${rule.subject} ${rule.body}`);

/** Plain text with blank-line paragraphs → simple, email-client-safe HTML. Links become clickable. */
export function renderHtml(text, { enterprise, preheader = '' } = {}) {
  const paragraphs = String(text).trim().split(/\n{2,}/).map((p) => {
    const inner = esc(p).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#4338ca">$1</a>').replace(/\n/g, '<br>');
    return `<p style="margin:0 0 14px">${inner}</p>`;
  }).join('');
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f6f7f9">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
<tr><td style="padding:18px 24px;border-bottom:1px solid #e2e8f0;font:600 15px Segoe UI,Arial,sans-serif;color:#0f172a">${esc(enterprise)}</td></tr>
<tr><td style="padding:22px 24px 10px;font:14px/1.6 Segoe UI,Arial,sans-serif;color:#1e293b">${paragraphs}</td></tr>
<tr><td style="padding:12px 24px 18px;border-top:1px solid #f1f5f9;font:12px Segoe UI,Arial,sans-serif;color:#64748b">Sent by ${esc(enterprise)} through the AI Transformation Platform.</td></tr>
</table></td></tr></table></body></html>`;
}

function baseVars(evt, trigger) {
  const tenant = db.get('tenant', evt.tenantId);
  return { enterprise: { name: tenant?.name || '' }, project: { name: projectName(evt) }, actor: { name: evt.actor?.name || 'Someone' }, link: appUrl(trigger.path) };
}

export function compose(rule, vars, recipient, enterprise) {
  const all = { ...vars, recipient: recipient || { name: 'there', email: '' } };
  const subject = fill(rule.subject, all).replace(/\s+/g, ' ').trim().slice(0, 250) || TRIGGERS[rule.trigger].label;
  const text = fill(rule.body, all);
  return { subject, text, html: renderHtml(text, { enterprise, preheader: text.split('\n').find((l) => l.trim() && !/^hello|^hi|^dear/i.test(l.trim())) || '' }) };
}

/** Rendered example of a rule with sample values, for the editor's preview. */
export function preview(tenantId, rule, viewer) {
  const trigger = TRIGGERS[rule.trigger];
  if (!trigger) throw Object.assign(new Error('Choose when the email is sent'), { status: 400 });
  const tenant = db.get('tenant', tenantId);
  const vars = { enterprise: { name: tenant?.name || '' }, project: { name: 'AI Transformation 2027' }, actor: { name: viewer?.name || 'Your Transformation Lead' }, link: appUrl(trigger.path), ...trigger.sample };
  return compose(rule, vars, person(viewer) || { name: 'Sara Ahmed', email: 'sara.ahmed@contoso.com' }, tenant?.name || '');
}

// ---------- rules ----------
export function cleanRule(tenantId, input = {}) {
  const err = (m) => Object.assign(new Error(m), { status: 400 });
  const trigger = String(input.trigger || '');
  if (!TRIGGERS[trigger]) throw err('Choose when the email is sent');
  const name = String(input.name || '').trim().slice(0, 80) || TRIGGERS[trigger].label;
  const subject = String(input.subject || '').trim().slice(0, 250);
  const body = String(input.body || '').replace(/\r\n/g, '\n').trim().slice(0, 10000);
  if (!subject) throw err('Write a subject line');
  if (!body) throw err('Write the message');
  const tenant = db.get('tenant', tenantId);
  const validRoles = [...ROLE_KEYS.filter((r) => r !== 'platform_admin'), ...Object.keys(tenant?.customRoles || {})];
  const r = input.recipients || {};
  const emails = [...new Set((Array.isArray(r.emails) ? r.emails : [r.emails]).flatMap((e) => String(e || '').split(/[\s,;]+/)).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const wrong = emails.find((e) => !EMAIL.test(e));
  if (wrong) throw err(`${wrong} is not a valid email address`);
  const recipients = { primary: r.primary !== false, roles: (Array.isArray(r.roles) ? r.roles : []).filter((x) => validRoles.includes(x)), emails: emails.slice(0, 50) };
  if (!recipients.primary && !recipients.roles.length && !recipients.emails.length) throw err('Choose who receives the email');
  return { name, trigger, enabled: input.enabled !== false, recipients, subject, body };
}

/** The recommended starting set for an enterprise that has none yet. */
export function defaultRules() {
  return ['assessment.assigned', 'user.onboarded'].map((key) => ({
    name: TRIGGERS[key].label, trigger: key, enabled: true, recipients: { primary: true, roles: [], emails: [] }, subject: TRIGGERS[key].subject, body: TRIGGERS[key].body,
  }));
}

// ---------- sender (the enterprise's mailbox) ----------
export const senderOf = (tenantId) => db.where('notificationSender', (s) => s.tenantId === tenantId)[0] || null;

export function senderView(tenantId) {
  const s = senderOf(tenantId);
  if (!s) return { configured: false, enabled: false, type: 'microsoft365', config: {}, hasSecret: false };
  return { configured: true, enabled: !!s.enabled, type: s.type, config: s.config, hasSecret: !!s.secret, verifiedAt: s.verifiedAt || null, lastError: s.lastError || null, updatedBy: s.updatedBy, updatedAt: s.updatedAt };
}

/** Settings plus the secret to use: a blank secret keeps the saved one while the account stays the same. */
export function prepareSender(tenantId, input = {}) {
  const type = input.type;
  const config = cleanSenderConfig(type, input.config);
  let secret = String(input.secret || '').trim();
  const saved = senderOf(tenantId);
  if (!secret && saved?.secret && saved.type === type && secretIdentity(type, saved.config) === secretIdentity(type, config)) {
    try { secret = decryptSecret(saved.secret) || ''; } catch { secret = ''; }
  }
  if (!secret && (type === 'microsoft365' || config.username)) throw Object.assign(new Error(type === 'microsoft365' ? 'Enter the client secret' : 'Enter the SMTP password'), { status: 400 });
  return { type, config, secret };
}

export function saveSender(tenantId, { type, config, secret }, { enabled, actorName, verified }) {
  const values = { type, config, secret: encryptSecret(secret), enabled: !!enabled, updatedBy: actorName, ...(verified ? { verifiedAt: nowIso(), lastError: null } : {}) };
  const s = senderOf(tenantId);
  return s ? db.update('notificationSender', s.id, values) : db.insert('notificationSender', { id: uid('mail'), tenantId, ...values });
}

function mailerFor(sender) {
  return createMailer(sender.type, sender.config, sender.secret ? decryptSecret(sender.secret) : '');
}

/** Send one email now (tests). Throws with a readable reason. */
export async function sendDirect(prepared, message) {
  const mailer = createMailer(prepared.type, prepared.config, prepared.secret);
  try { await mailer.send(message); } finally { mailer.close(); }
}

// ---------- delivery ----------
const queues = new Map(); // tenantId -> promise chain

function log(entry) {
  db.insert('notificationLog', { id: uid('ntf'), sentAt: nowIso(), ...entry });
  db.trim('notificationLog', LOG_MAX);
}

/** Who a rule sends to for this event: deduplicated, valid addresses of enabled users, capped. */
function recipientsFor(rule, trigger, evt) {
  const list = [];
  if (rule.recipients.primary) list.push(...trigger.primary(evt));
  if (rule.recipients.roles.length) list.push(...usersWithRoles(evt, rule.recipients.roles));
  for (const email of rule.recipients.emails) list.push(person(db.all('user').find((u) => u.tenantId === evt.tenantId && u.email === email) || { email }));
  const seen = new Set();
  return list.filter((p) => {
    if (!p || !EMAIL.test(p.email) || seen.has(p.email)) return false;
    const u = p.id && db.get('user', p.id);
    if (u?.disabled) return false;
    seen.add(p.email);
    return true;
  }).slice(0, MAX_RECIPIENTS);
}

/** Called for every domain event. Cheap when nothing is configured. */
export function notifyFromEvent(evt) {
  const { tenantId } = evt;
  if (!tenantId || !featureOn(tenantId, 'notifications')) return;
  const type = evt.eventType.replace(/^aitp\./, '');
  const triggers = TRIGGER_KEYS.filter((k) => TRIGGERS[k].events.includes(type));
  if (!triggers.length) return;
  const rules = db.where('notificationRule', (r) => r.tenantId === tenantId && r.enabled && triggers.includes(r.trigger));
  if (!rules.length) return;
  const sender = senderOf(tenantId);
  const enterprise = db.get('tenant', tenantId)?.name || '';
  const jobs = [];
  for (const rule of rules) {
    const trigger = TRIGGERS[rule.trigger];
    let recipients;
    let vars;
    try {
      recipients = recipientsFor(rule, trigger, evt);
      vars = { ...baseVars(evt, trigger), ...trigger.vars(evt) };
    } catch (e) {
      log({ tenantId, ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, eventId: evt.id, to: [], subject: rule.subject, status: 'failed', error: String(e.message || e).slice(0, 300) });
      continue;
    }
    if (!recipients.length) continue;
    const base = { tenantId, ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, eventId: evt.id, projectId: evt.projectId || null };
    if (!sender?.enabled) {
      log({ ...base, to: recipients.map((r) => r.email), subject: compose(rule, vars, null, enterprise).subject, status: 'skipped', error: sender ? 'Sending is turned off for your mailbox' : 'No sender mailbox is set up yet' });
      continue;
    }
    if (usesRecipient(rule)) {
      for (const r of recipients) jobs.push({ base, to: [r.email], bcc: [], message: compose(rule, vars, r, enterprise) });
    } else {
      // The same message for everyone: send in small batches, addressed to the mailbox itself, recipients hidden.
      const message = compose(rule, vars, null, enterprise);
      for (let i = 0; i < recipients.length; i += BCC_CHUNK) {
        const chunk = recipients.slice(i, i + BCC_CHUNK).map((r) => r.email);
        jobs.push(chunk.length === 1 ? { base, to: chunk, bcc: [], message } : { base, to: [sender.config.fromAddress], bcc: chunk, message });
      }
    }
  }
  if (!jobs.length) return;
  const run = async () => {
    const current = senderOf(tenantId);
    let mailer;
    try {
      mailer = mailerFor(current);
    } catch (e) {
      for (const j of jobs) log({ ...j.base, to: [...j.to, ...j.bcc], subject: j.message.subject, status: 'failed', error: 'The saved mailbox password can no longer be read. Enter it again.' });
      return;
    }
    let lastError = null;
    for (const j of jobs) {
      try {
        await mailer.send({ to: j.to, bcc: j.bcc, subject: j.message.subject, html: j.message.html, text: j.message.text });
        log({ ...j.base, to: j.bcc.length ? j.bcc : j.to, subject: j.message.subject, status: 'sent' });
        lastError = null;
      } catch (e) {
        lastError = String(e.message || e).slice(0, 300);
        log({ ...j.base, to: j.bcc.length ? j.bcc : j.to, subject: j.message.subject, status: 'failed', error: lastError });
      }
    }
    mailer.close();
    if (current && (current.lastError || null) !== lastError) db.update('notificationSender', current.id, { lastError });
  };
  const chain = (queues.get(tenantId) || Promise.resolve()).then(run).catch((e) => console.error('Notification delivery failed', e)).finally(() => flushPending().catch(() => {}));
  queues.set(tenantId, chain);
  chain.finally(() => { if (queues.get(tenantId) === chain) queues.delete(tenantId); });
}

export const SENDERS = SENDER_TYPES;
