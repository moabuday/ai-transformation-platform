// Microsoft connection of an enterprise: company directory (users, org chart, groups, licenses) and
// the Power Platform environment settings used to read and create flows and agents.
import { Router } from 'express';
import { db } from '../db/store.js';
import { ROLES, SETUP_ROLES, TENANT_ADMIN_ROLES } from '../config/roles.js';
import { can, userRole } from '../services/access.js';
import { HttpError, actorOf, projectParam } from '../middleware/context.js';
import { projectUsers, resolveTargets } from '../services/metrics.js';
import { featureOn } from '../services/features.js';
import { maskSecret, decryptSecret } from '../services/secrets.js';
import { emit } from '../services/events.js';
import {
  DETAIL_SETS, DEFAULT_OPTIONS, CATEGORIES, connectionOf, saveConnection, testConnection, syncDirectory, buildPlan, applyPlan, orgChart, summary, costCenters, reportsOf,
} from '../services/directorySync.js';

export const directorySync = Router();
directorySync.param('projectId', projectParam);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function tenantOf(req) {
  const u = req.user;
  const { tenantId } = req.params;
  if (!ROLES[u.role].crossTenant && u.tenantId !== tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  const t = db.get('tenant', tenantId);
  if (!t) throw new HttpError(404, 'Tenant not found');
  return t;
}
/** Directory data holds personal details, so only people who run Enterprise Setup may use it. */
function setupAccess(req, { admin = false } = {}) {
  const t = tenantOf(req);
  if (!featureOn(t.id, 'directory')) throw new HttpError(403, 'Company directory sync is not switched on for this organization');
  const allowed = admin ? TENANT_ADMIN_ROLES.includes(req.user.role) : can(t.id, userRole(req.user), 'setup', 'manage', SETUP_ROLES);
  if (!allowed) throw new HttpError(403, admin ? 'Only Platform or Enterprise Admins can change the directory connection' : 'Your role cannot use the company directory');
  return t;
}
/** Service errors carry a status; anything else is reported as a provider problem. */
const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (e) { next(e.status ? e : new HttpError(424, e.message)); }
};

const view = (c) => c && ({
  config: c.config, options: { ...DEFAULT_OPTIONS, ...c.options }, secretHint: maskSecret(decryptSecret(c.secrets?.clientSecret)) || '(unreadable - re-enter)',
  lastSyncAt: c.lastSyncAt, lastStatus: c.lastStatus, lastError: c.lastError, lastStats: c.lastStats, lastWarnings: c.lastWarnings || [],
});

directorySync.get('/tenants/:tenantId/directory-sync', wrap((req, res) => {
  const t = setupAccess(req);
  const c = connectionOf(t.id);
  res.json({
    connection: view(c),
    details: DETAIL_SETS,
    groups: db.where('directoryGroup', (g) => g.tenantId === t.id && !g.removed).map((g) => ({ id: g.oid, name: g.name, kind: g.kind, memberCount: g.memberCount })).sort((a, b) => a.name.localeCompare(b.name)),
    canConnect: TENANT_ADMIN_ROLES.includes(req.user.role),
    summary: c?.lastSyncAt ? summary(t.id) : null,
  });
}));

directorySync.put('/tenants/:tenantId/directory-sync', wrap((req, res) => {
  const t = setupAccess(req, { admin: true });
  const rec = saveConnection(t.id, req.body || {}, { name: req.user.name });
  emit('directory.connected', { tenantId: t.id, entity: 'directory', record: { id: rec.id }, actor: actorOf(req) });
  res.json(view(rec));
}));

/** Options only (people to add, role mapping, refresh). The secret is not touched. */
directorySync.patch('/tenants/:tenantId/directory-sync/options', wrap((req, res) => {
  const t = setupAccess(req);
  const c = connectionOf(t.id);
  if (!c) throw new HttpError(404, 'Connect the directory first');
  res.json(view(saveConnection(t.id, { config: c.config, options: req.body || {} }, { name: req.user.name })));
}));

directorySync.delete('/tenants/:tenantId/directory-sync', wrap((req, res) => {
  const t = setupAccess(req, { admin: true });
  const c = connectionOf(t.id);
  if (c) db.remove('directoryConnection', c.id);
  if (req.query.purge === 'true') {
    for (const coll of ['directoryPerson', 'directoryGroup']) for (const r of db.where(coll, (x) => x.tenantId === t.id)) db.remove(coll, r.id);
  }
  res.status(204).end();
}));

/** Test with the saved connection, or with values typed in the form before saving. */
directorySync.post('/tenants/:tenantId/directory-sync/test', wrap(async (req, res) => {
  const t = setupAccess(req, { admin: true });
  const c = connectionOf(t.id);
  const b = req.body || {};
  const config = { tenantId: String(b.config?.tenantId || c?.config?.tenantId || '').trim(), clientId: String(b.config?.clientId || c?.config?.clientId || '').trim() };
  const secret = String(b.clientSecret || '').trim() || decryptSecret(c?.secrets?.clientSecret);
  if (!GUID.test(config.tenantId) || !GUID.test(config.clientId)) throw new HttpError(400, 'Enter the Entra tenant ID and the application (client) ID');
  if (!secret) throw new HttpError(400, 'Enter the client secret');
  res.json(await testConnection(config, secret));
}));

const planCounts = (p) => Object.fromEntries(CATEGORIES.map((k) => [k, p[k].length]));

directorySync.post('/tenants/:tenantId/directory-sync/sync', wrap(async (req, res) => {
  const t = setupAccess(req);
  const c = connectionOf(t.id);
  if (!c) throw new HttpError(404, 'Connect the directory first');
  const result = await syncDirectory(c, { actor: actorOf(req) });
  res.json({ ...result, plan: planCounts(buildPlan(t.id)) });
}));

directorySync.get('/tenants/:tenantId/directory-sync/plan', wrap((req, res) => {
  const t = setupAccess(req);
  const plan = buildPlan(t.id);
  const cap = (list) => list.slice(0, 200);
  res.json({
    connected: plan.connected, syncedAt: plan.syncedAt, notes: plan.notes, counts: planCounts(plan),
    businessUnits: cap(plan.businessUnits), newPeople: cap(plan.newPeople), updatePeople: cap(plan.updatePeople), reportingLines: cap(plan.reportingLines), leavers: cap(plan.leavers), seats: cap(plan.seats), communities: cap(plan.communities), waves: cap(plan.waves),
  });
}));

directorySync.post('/tenants/:tenantId/directory-sync/apply', wrap((req, res) => {
  const t = setupAccess(req);
  res.json(applyPlan(t.id, req.body?.include, actorOf(req)));
}));

directorySync.get('/tenants/:tenantId/directory-sync/cost-centers', wrap((req, res) => {
  res.json(costCenters(setupAccess(req).id));
}));

/** Managers see how the people who report to them are getting on. Nobody else's team is visible. */
directorySync.get('/projects/:projectId/my-team', wrap((req, res) => {
  const { project, repo, user } = req.ctx;
  if (!featureOn(project.tenantId, 'directory')) return res.json({ reports: [] });
  const users = projectUsers(project);
  const inProject = new Set(users.map((u) => u.id));
  const reports = reportsOf(project.tenantId, user.id).filter((r) => inProject.has(r.user.id));
  const on = (f) => featureOn(project.tenantId, f);
  const assignments = on('assessments') ? repo.list('assessmentAssignment') : [];
  const comms = repo.list('community');
  const people = new Map(db.where('directoryPerson', (p) => p.tenantId === project.tenantId && !p.removed).map((p) => [p.email, p]));
  res.json({
    reports: reports.map(({ user: u, depth }) => {
      const assigned = assignments.filter((a) => resolveTargets(a, users, comms).includes(u.id));
      const done = assigned.filter((a) => repo.list('assessmentResponse', (r) => r.assignmentId === a.id && r.userId === u.id).length).length;
      const p = people.get(String(u.email).toLowerCase());
      return {
        id: u.id, name: u.name, title: u.title || '', depth, businessUnit: db.get('businessUnit', u.buId)?.name || '',
        assessmentsAssigned: assigned.length, assessmentsDone: done,
        openTasks: on('timeline') ? repo.list('task', (t) => t.assigneeId === u.id && t.status !== 'Done').length : 0,
        copilot: p ? p.hasCopilot : null, lastSignIn: p?.lastSignIn || null,
      };
    }),
  });
}));

directorySync.get('/tenants/:tenantId/directory-sync/org-chart', wrap((req, res) => {
  res.json(orgChart(setupAccess(req).id));
}));

directorySync.get('/tenants/:tenantId/directory-sync/people', wrap((req, res) => {
  const t = setupAccess(req);
  const q = String(req.query.q || '').trim().toLowerCase();
  const dept = String(req.query.department || '');
  const rows = db.where('directoryPerson', (p) => p.tenantId === t.id && !p.removed && (!dept || p.department === dept)
    && (!q || `${p.name} ${p.email} ${p.title} ${p.department}`.toLowerCase().includes(q)));
  const names = new Map(db.where('directoryPerson', (p) => p.tenantId === t.id).map((p) => [p.oid, p.name]));
  const onPlatform = new Set(db.where('user', (u) => u.tenantId === t.id).map((u) => String(u.email).toLowerCase()));
  res.json({
    total: rows.length,
    people: rows.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 300).map(({ id, tenantId, syncedAt, removed, groupIds, ...p }) => ({ ...p, manager: names.get(p.managerOid) || '', groupCount: groupIds.length, onPlatform: onPlatform.has(p.email) })),
  });
}));

// ---- Power Platform environment (flows and Copilot Studio agents). Not secret: sign-in happens in the browser. ----
const ENV_URL = /^https:\/\/[a-z0-9-]+\.crm\d*\.dynamics\.com$/i;

function powerAccess(req) {
  const t = tenantOf(req);
  if (!featureOn(t.id, 'integrations') && !featureOn(t.id, 'agents')) throw new HttpError(403, 'This feature is not switched on for your organization');
  return t;
}

directorySync.get('/tenants/:tenantId/power-platform', wrap((req, res) => {
  res.json(powerAccess(req).powerPlatform || {});
}));

directorySync.put('/tenants/:tenantId/power-platform', wrap((req, res) => {
  const t = powerAccess(req);
  const role = userRole(req.user);
  if (!can(t.id, role, 'integrations', 'manage') && !can(t.id, role, 'agents', 'manage')) throw new HttpError(403, 'Your role does not have permission for this action');
  const b = req.body || {};
  const environmentUrl = String(b.environmentUrl || '').trim().replace(/\/+$/, '');
  const directoryId = String(b.directoryId || '').trim().toLowerCase();
  const clientId = String(b.clientId || '').trim().toLowerCase();
  if (environmentUrl && !ENV_URL.test(environmentUrl)) throw new HttpError(400, 'The environment URL looks like https://yourorg.crm4.dynamics.com');
  if ((directoryId && !GUID.test(directoryId)) || (clientId && !GUID.test(clientId))) throw new HttpError(400, 'The directory (tenant) ID and application (client) ID look like 00000000-0000-0000-0000-000000000000');
  const powerPlatform = { environmentUrl, directoryId, clientId };
  db.update('tenant', t.id, { powerPlatform });
  emit('tenant.powerPlatformUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, powerPlatform }, actor: actorOf(req) });
  res.json(powerPlatform);
}));
