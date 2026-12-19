// Email notifications for one enterprise.
//   GET    /api/tenants/:tenantId/notifications                 rules, sender mailbox (no secret), triggers, recent emails
//   PUT    /api/tenants/:tenantId/notifications/sender          save the mailbox emails are sent from (Platform / Enterprise Admins)
//   POST   /api/tenants/:tenantId/notifications/sender/test     send a test email to yourself with the submitted settings
//   POST   /api/tenants/:tenantId/notifications/rules           add a notification   (PUT/DELETE .../rules/:id to change or remove)
//   POST   /api/tenants/:tenantId/notifications/rules/defaults  add the recommended notifications
//   POST   /api/tenants/:tenantId/notifications/preview         render a message with sample values
//   POST   /api/tenants/:tenantId/notifications/rules/:id/test  send yourself a sample of a saved notification
import { Router } from 'express';
import { db, uid, nowIso } from '../db/store.js';
import { ROLES, ROLE_KEYS, TENANT_ADMIN_ROLES } from '../config/roles.js';
import { HttpError, actorOf } from '../middleware/context.js';
import { can, canView, roleLabel, userRole } from '../services/access.js';
import { featureOn } from '../services/features.js';
import { emit } from '../services/events.js';
import {
  TRIGGERS, COMMON_FIELDS, SENDERS, senderOf, senderView, prepareSender, saveSender, sendDirect, cleanRule, defaultRules, preview, renderHtml,
} from '../services/notifications.js';

export const notifications = Router();

const LEAD = ['platform_admin', 'enterprise_admin', 'transformation_lead'];
const fail = (e, status = 400) => new HttpError(e.status || status, e.message);

function access(req, action = 'view') {
  const u = req.user;
  const t = db.get('tenant', req.params.tenantId);
  if (!t) throw new HttpError(404, 'Enterprise not found');
  if (!ROLES[u.role].crossTenant && u.tenantId !== t.id) throw new HttpError(403, 'Cross-tenant access denied');
  if (!featureOn(t.id, 'notifications')) throw new HttpError(403, 'This feature is not switched on for your organization');
  const role = userRole(u);
  const ok = action === 'sender' ? TENANT_ADMIN_ROLES.includes(u.role)
    : action === 'manage' ? can(t.id, role, 'notifications', 'manage', LEAD)
      : canView(t.id, role, 'notifications', null);
  if (!ok) throw new HttpError(403, action === 'sender' ? 'Only Platform or Enterprise Admins can change the sender mailbox' : 'Your role does not have permission for this action');
  return t;
}

const rulesOf = (tenantId) => db.where('notificationRule', (r) => r.tenantId === tenantId).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

function overview(req, t) {
  const role = userRole(req.user);
  return {
    sender: senderView(t.id),
    senderTypes: SENDERS,
    canManage: can(t.id, role, 'notifications', 'manage', LEAD),
    canManageSender: TENANT_ADMIN_ROLES.includes(req.user.role),
    ssoEntraTenantId: t.sso?.provider === 'microsoft' ? t.sso.entraTenantId || '' : '',
    triggers: Object.fromEntries(Object.entries(TRIGGERS).map(([k, tr]) => [k, {
      label: tr.label, description: tr.description, icon: tr.icon, primaryLabel: tr.primaryLabel, subject: tr.subject, body: tr.body,
      fields: [...tr.fields, ...COMMON_FIELDS],
    }])),
    roles: [...ROLE_KEYS.filter((r) => r !== 'platform_admin'), ...Object.keys(t.customRoles || {})].map((r) => ({ value: r, label: roleLabel(t.id, r) })),
    rules: rulesOf(t.id),
    log: db.where('notificationLog', (l) => l.tenantId === t.id).slice(-200).reverse(),
  };
}

notifications.get('/tenants/:tenantId/notifications', (req, res) => {
  const t = access(req);
  res.json(overview(req, t));
});

// ---- sender mailbox ----
notifications.put('/tenants/:tenantId/notifications/sender', (req, res) => {
  const t = access(req, 'sender');
  let prepared;
  try { prepared = prepareSender(t.id, req.body); } catch (e) { throw fail(e); }
  saveSender(t.id, prepared, { enabled: req.body.enabled !== false, actorName: req.user.name });
  emit('tenant.notificationSenderUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, type: prepared.type, fromAddress: prepared.config.fromAddress, enabled: req.body.enabled !== false }, actor: actorOf(req) });
  res.json(overview(req, t));
});

notifications.post('/tenants/:tenantId/notifications/sender/test', async (req, res, next) => {
  try {
    const t = access(req, 'sender');
    let prepared;
    try { prepared = prepareSender(t.id, req.body); } catch (e) { throw fail(e); }
    const to = req.user.email;
    if (!to) throw new HttpError(400, 'Your account has no email address to send the test to');
    const text = `Hello ${req.user.name || ''},\n\nThis is a test email from the ${t.name} AI Transformation Platform. Notifications will be sent from ${prepared.config.fromAddress}.\n\nIf you can read this, the mailbox is set up correctly.`;
    try {
      await sendDirect(prepared, { to: [to], subject: `Test email from ${t.name}`, html: renderHtml(text, { enterprise: t.name }), text });
    } catch (e) {
      throw new HttpError(424, String(e.message || e));
    }
    // A successful test with the saved account proves it works.
    const saved = senderOf(t.id);
    if (saved && saved.type === prepared.type && saved.config.fromAddress === prepared.config.fromAddress) db.update('notificationSender', saved.id, { verifiedAt: nowIso(), lastError: null });
    res.json({ message: `Test email sent to ${to}. Check that inbox (and the junk folder).` });
  } catch (e) { next(e); }
});

// ---- rules ----
notifications.post('/tenants/:tenantId/notifications/preview', (req, res) => {
  const t = access(req);
  try { res.json(preview(t.id, { trigger: req.body.trigger, subject: req.body.subject || '', body: req.body.body || '' }, req.user)); } catch (e) { throw fail(e); }
});

notifications.post('/tenants/:tenantId/notifications/rules', (req, res) => {
  const t = access(req, 'manage');
  let rule;
  try { rule = cleanRule(t.id, req.body); } catch (e) { throw fail(e); }
  if (rulesOf(t.id).length >= 50) throw new HttpError(409, 'An enterprise can have up to 50 notifications');
  const rec = db.insert('notificationRule', { id: uid('nrule'), tenantId: t.id, ...rule, createdBy: req.user.id, createdByName: req.user.name });
  res.status(201).json({ rule: rec, ...overview(req, t) });
});

notifications.post('/tenants/:tenantId/notifications/rules/defaults', (req, res) => {
  const t = access(req, 'manage');
  const existing = new Set(rulesOf(t.id).map((r) => r.trigger));
  for (const r of defaultRules().filter((d) => !existing.has(d.trigger))) {
    db.insert('notificationRule', { id: uid('nrule'), tenantId: t.id, ...r, createdBy: req.user.id, createdByName: req.user.name });
  }
  res.json(overview(req, t));
});

const ruleOf = (t, id) => {
  const r = db.get('notificationRule', id);
  if (!r || r.tenantId !== t.id) throw new HttpError(404, 'Notification not found');
  return r;
};

notifications.put('/tenants/:tenantId/notifications/rules/:id', (req, res) => {
  const t = access(req, 'manage');
  const current = ruleOf(t, req.params.id);
  let rule;
  try { rule = cleanRule(t.id, { ...current, ...req.body }); } catch (e) { throw fail(e); }
  db.update('notificationRule', current.id, { ...rule, updatedByName: req.user.name });
  res.json(overview(req, t));
});

notifications.delete('/tenants/:tenantId/notifications/rules/:id', (req, res) => {
  const t = access(req, 'manage');
  db.remove('notificationRule', ruleOf(t, req.params.id).id);
  res.json(overview(req, t));
});

notifications.post('/tenants/:tenantId/notifications/rules/:id/test', async (req, res, next) => {
  try {
    const t = access(req, 'manage');
    const rule = ruleOf(t, req.params.id);
    const sender = senderOf(t.id);
    if (!sender) throw new HttpError(409, 'Set up the sender mailbox first');
    if (!req.user.email) throw new HttpError(400, 'Your account has no email address to send the test to');
    let prepared;
    try { prepared = prepareSender(t.id, { type: sender.type, config: sender.config }); } catch (e) { throw fail(e, 409); }
    const msg = preview(t.id, rule, req.user);
    try {
      await sendDirect(prepared, { to: [req.user.email], subject: `[Test] ${msg.subject}`, html: msg.html, text: msg.text });
    } catch (e) {
      throw new HttpError(424, String(e.message || e));
    }
    res.json({ message: `A sample of "${rule.name}" was sent to ${req.user.email}.` });
  } catch (e) { next(e); }
});
