// Power Automate readiness:
//  - Outbound: webhook subscriptions (tenant-scoped) receive signed event payloads (see docs/POWER_AUTOMATE.md)
//  - Inbound: API-key authenticated endpoints that flows can call (approvals callback, telemetry, KPI readings, issues)
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, uid, nowIso, scoped } from '../db/store.js';
import { ENTITIES } from '../config/entities.js';
import { HttpError, projectParam, requireAccess, actorOf, entityPermissions } from '../middleware/context.js';
import { emit, EVENT_CATALOG, sign } from '../services/events.js';
import { featureOn } from '../services/features.js';

export const integrations = Router();
integrations.param('projectId', projectParam);

integrations.get('/projects/:projectId/integrations', requireAccess('integrations', 'manage'), (req, res) => {
  const { tenantId, projectId } = req.ctx;
  const tenant = db.get('tenant', tenantId);
  res.json({
    tenantId, projectId,
    apiKey: tenant.apiKey,
    webhooks: db.where('webhookSubscription', (w) => w.tenantId === tenantId),
    outbox: db.where('outbox', (e) => e.tenantId === tenantId && (!e.projectId || e.projectId === projectId)).slice(-60).reverse(),
    events: EVENT_CATALOG,
    entities: Object.keys(ENTITIES),
  });
});

integrations.post('/projects/:projectId/integrations/webhooks', requireAccess('integrations', 'manage'), (req, res) => {
  const { name, url, events = ['*'], secret } = req.body;
  if (!name || !/^https?:\/\//.test(url || '')) throw new HttpError(400, 'name and a valid http(s) url are required');
  const w = db.insert('webhookSubscription', { id: uid('whk'), tenantId: req.ctx.tenantId, name, url, events, secret: secret || crypto.randomBytes(12).toString('hex'), active: true, createdBy: req.user.name });
  res.status(201).json(w);
});

integrations.patch('/projects/:projectId/integrations/webhooks/:id', requireAccess('integrations', 'manage'), (req, res) => {
  const w = db.get('webhookSubscription', req.params.id);
  if (!w || w.tenantId !== req.ctx.tenantId) throw new HttpError(404, 'Webhook not found');
  const { name, url, events, active } = req.body;
  res.json(db.update('webhookSubscription', w.id, Object.fromEntries(Object.entries({ name, url, events, active }).filter(([, v]) => v !== undefined))));
});

integrations.delete('/projects/:projectId/integrations/webhooks/:id', requireAccess('integrations', 'manage'), (req, res) => {
  const w = db.get('webhookSubscription', req.params.id);
  if (!w || w.tenantId !== req.ctx.tenantId) throw new HttpError(404, 'Webhook not found');
  db.remove('webhookSubscription', w.id);
  res.status(204).end();
});

integrations.post('/projects/:projectId/integrations/test', requireAccess('integrations', 'manage'), (req, res) => {
  const evt = emit('test.ping', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: null, actor: actorOf(req), data: { message: 'Test event from AI Transformation Platform', at: nowIso() } });
  res.json(evt);
});

/** In-app approval decision (mirrors the inbound Power Automate callback). */
integrations.post('/projects/:projectId/signoffs/:id/decision', (req, res) => {
  const perm = entityPermissions('signOff', req.ctx);
  const so = req.ctx.repo.get('signOff', req.params.id);
  if (!so) throw new HttpError(404, 'Sign-off not found');
  if (!perm.approve && so.approverRole !== req.ctx.role) throw new HttpError(403, 'You are not an approver for this sign-off');
  const rec = decide(req.ctx.repo, so, req.body, { name: req.user.name, email: req.user.email, via: 'app' });
  emit('signoff.decided', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'signOff', record: rec, actor: actorOf(req) });
  res.json(rec);
});

function decide(repo, so, { decision, comments }, by) {
  if (!['Approved', 'Rejected', 'Conditional'].includes(decision)) throw new HttpError(400, 'decision must be Approved | Rejected | Conditional');
  return repo.update('signOff', so.id, { status: decision, comments: comments ?? so.comments, decidedBy: by.name || by.email, decidedVia: by.via, decidedAt: nowIso(), statusChangedAt: nowIso() });
}

// ---------------- Inbound (Power Automate -> platform) ----------------
export const inbound = Router();

inbound.use((req, _res, next) => {
  const key = req.header('x-aitp-api-key');
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  const tenant = key && db.all('tenant').find((t) => t.apiKey && crypto.timingSafeEqual(h(t.apiKey), h(key)));
  if (!tenant) return next(new HttpError(401, 'Invalid x-aitp-api-key'));
  if (!featureOn(tenant.id, 'integrations')) return next(new HttpError(403, 'Power Automate & API is not switched on for this organization'));
  req.tenant = tenant;
  next();
});

function projRepo(req, projectId) {
  const p = db.get('project', projectId);
  if (!p || p.tenantId !== req.tenant.id) throw new HttpError(404, 'Project not found for this tenant');
  return { project: p, repo: scoped({ tenantId: p.tenantId, projectId: p.id }) };
}
const flowActor = (name = 'Power Automate') => ({ id: 'flow', name, email: null, role: 'integration' });

inbound.post('/signoff-decision', (req, res) => {
  const { projectId, signOffId, decision, approverEmail, comments } = req.body;
  const { repo } = projRepo(req, projectId);
  const so = repo.get('signOff', signOffId);
  if (!so) throw new HttpError(404, 'Sign-off not found');
  const rec = decide(repo, so, { decision, comments }, { email: approverEmail, via: 'power-automate' });
  emit('signoff.decided', { tenantId: req.tenant.id, projectId, entity: 'signOff', record: rec, actor: flowActor(approverEmail) });
  res.json(rec);
});

inbound.post('/usage', (req, res) => {
  const { projectId, records = [] } = req.body;
  const { repo } = projRepo(req, projectId);
  if (!Array.isArray(records) || !records.length) throw new HttpError(400, 'records[] required');
  const rows = records.slice(0, 5000).map((r) => repo.insert('usageRecord', {
    id: uid('usag'), date: String(r.date).slice(0, 10), techStackId: r.techStackId, model: r.model, buId: r.buId, workflow: r.workflow || null,
    agentRequirementId: r.agentRequirementId || null, inputTokens: Number(r.inputTokens) || 0, outputTokens: Number(r.outputTokens) || 0,
    credits: Number(r.credits) || 0, activeUsers: Number(r.activeUsers) || 0, cost: Number(r.cost) || 0, source: 'power-automate',
  }));
  emit('usage.ingested', { tenantId: req.tenant.id, projectId, entity: 'usageRecord', actor: flowActor(), data: { count: rows.length } });
  res.status(201).json({ inserted: rows.length });
});

inbound.post('/kpi-readings', (req, res) => {
  const { projectId, kpiId, date, value, note } = req.body;
  const { repo } = projRepo(req, projectId);
  if (!repo.get('kpi', kpiId) || !Number.isFinite(Number(value))) throw new HttpError(400, 'valid kpiId and numeric value required');
  const r = repo.insert('kpiReading', { id: uid('kpir'), kpiId, date: (date || nowIso()).slice(0, 10), value: Number(value), note: note || 'via Power Automate', createdByName: 'Power Automate' });
  emit('kpiReading.created', { tenantId: req.tenant.id, projectId, entity: 'kpiReading', record: r, actor: flowActor() });
  res.status(201).json(r);
});

inbound.post('/issues', (req, res) => {
  const { projectId, title, category = 'Friction', severity = 'Medium', description, reporterEmail, buId } = req.body;
  const { repo } = projRepo(req, projectId);
  if (!title) throw new HttpError(400, 'title required');
  const reporter = db.all('user').find((u) => u.tenantId === req.tenant.id && u.email === reporterEmail);
  const r = repo.insert('issue', { id: uid('issu'), title, category, severity, description: description || '', buId: buId || reporter?.buId || null, status: 'Open', createdBy: reporter?.id || null, createdByName: reporter?.name || reporterEmail || 'Power Automate', source: 'power-automate' });
  emit('issue.created', { tenantId: req.tenant.id, projectId, entity: 'issue', record: r, actor: flowActor(reporterEmail) });
  res.status(201).json(r);
});

inbound.get('/projects/:projectId/tasks', (req, res) => {
  const { repo } = projRepo(req, req.params.projectId);
  let rows = repo.list('task');
  if (req.query.flagged === 'true') rows = rows.filter((t) => t.sync && !t.sync.acknowledged);
  if (req.query.ownerRole) rows = rows.filter((t) => t.ownerRole === req.query.ownerRole);
  res.json({ value: rows }); // OData-like envelope for Power Automate "Apply to each"
});

export { sign };
