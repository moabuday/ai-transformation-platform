// Enterprise (tenant), business unit, tech stack, user, project & community setup.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, uid, scoped } from '../db/store.js';
import { ROLES, ROLE_KEYS, visibleModules, isFullVisibility } from '../config/roles.js';
import { ENTITIES } from '../config/entities.js';
import { HttpError, tenantIdFor, projectParam, entityPermissions, requireRoles, actorOf } from '../middleware/context.js';
import { createProject } from '../services/projectFactory.js';
import { emit } from '../services/events.js';
import { projectUsers } from '../services/metrics.js';

export const org = Router();
org.param('projectId', projectParam);

const SETUP_ROLES = ['platform_admin', 'transformation_lead'];

function tenantGuard(req, tenantId) {
  const u = req.user;
  if (!ROLES[u.role].crossTenant && u.tenantId !== tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  const t = db.get('tenant', tenantId);
  if (!t) throw new HttpError(404, 'Tenant not found');
  return t;
}
const canSetup = (u) => SETUP_ROLES.includes(u.role);

// ---- Tenants ----
org.get('/tenants', (req, res) => {
  const u = req.user;
  const list = ROLES[u.role].crossTenant ? db.all('tenant') : db.where('tenant', (t) => t.id === u.tenantId);
  res.json(list.map(({ apiKey, ...t }) => t));
});

org.post('/tenants', (req, res) => {
  if (req.user.role !== 'platform_admin') throw new HttpError(403, 'Only Platform Admins can onboard enterprises');
  const { name, industry, region, leadName, leadEmail } = req.body;
  if (!name) throw new HttpError(400, 'name is required');
  if (leadEmail && db.all('user').some((u) => (u.email || '').toLowerCase() === leadEmail.trim().toLowerCase())) throw new HttpError(409, `${leadEmail} is already a platform user`);
  const t = db.insert('tenant', { id: uid('ten'), name, industry, region, apiKey: 'aitp_' + crypto.randomBytes(16).toString('hex'), onboardedAt: new Date().toISOString() });
  // Optional first AI Transformation Lead (acts as the enterprise's setup owner)
  if (leadEmail) db.insert('user', { id: uid('usr'), tenantId: t.id, name: leadName || leadEmail.split('@')[0], email: leadEmail.trim().toLowerCase(), role: 'transformation_lead', title: 'AI Transformation Lead', buId: null, allProjects: true, projectIds: [] });
  emit('tenant.created', { tenantId: t.id, entity: 'tenant', record: { id: t.id, name, industry, region }, actor: actorOf(req) });
  const { apiKey, ...safe } = t;
  res.status(201).json(safe);
});

org.get('/tenants/:tenantId/overview', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  const repo = scoped({ tenantId: t.id });
  const users = repo.list('user');
  const projects = repo.list('project').filter((p) => ROLES[req.user.role].crossTenant || req.user.allProjects || (req.user.projectIds || []).includes(p.id));
  const { apiKey, ...tenant } = t;
  res.json({
    tenant: { ...tenant, apiKeyHint: canSetup(req.user) ? apiKey : undefined },
    businessUnits: repo.list('businessUnit').map((b) => ({ ...b, userCount: users.filter((u) => u.buId === b.id).length })),
    techStacks: repo.list('techStack'),
    users: users.map((u) => ({ ...u, roleLabel: ROLES[u.role].label })),
    projects: projects.map((p) => ({ ...p, communityCount: db.where('community', (c) => c.projectId === p.id).length })),
  });
});

org.post('/tenants/:tenantId/:kind(business-units|tech-stacks|users)', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user)) throw new HttpError(403, 'Setup requires Platform Admin or AI Transformation Lead');
  const repo = scoped({ tenantId: t.id });
  const b = req.body;
  let rec;
  if (req.params.kind === 'business-units') {
    if (!b.name) throw new HttpError(400, 'name is required');
    rec = repo.insert('businessUnit', { id: uid('bu'), name: b.name, code: b.code || b.name.slice(0, 3).toUpperCase(), headName: b.headName || '', headcount: Number(b.headcount) || 0, parentBuId: b.parentBuId || null });
  } else if (req.params.kind === 'tech-stacks') {
    if (!b.name) throw new HttpError(400, 'name is required');
    rec = repo.insert('techStack', { id: uid('ts'), name: b.name, vendor: b.vendor || '', category: b.category || 'Assistant', models: b.models || [], status: b.status || 'Active' });
  } else {
    if (!b.name || !b.email || !ROLE_KEYS.includes(b.role) || b.role === 'platform_admin') throw new HttpError(400, 'name, email and a valid tenant role are required');
    const email = String(b.email).trim().toLowerCase();
    if (db.all('user').some((u) => (u.email || '').toLowerCase() === email)) throw new HttpError(409, `${email} is already a platform user`);
    rec = repo.insert('user', { id: uid('usr'), name: b.name, email, role: b.role, title: b.title || '', buId: b.buId || null, allProjects: isFullVisibility(b.role), projectIds: b.projectIds || [] });
  }
  emit(`${req.params.kind.replace(/-(\w)/g, (_, c) => c.toUpperCase()).replace(/s$/, '')}.created`, { tenantId: t.id, entity: req.params.kind, record: rec, actor: actorOf(req) });
  res.status(201).json(rec);
});

/** Change a user's role / BU / project access, or disable them. */
org.patch('/tenants/:tenantId/users/:userId', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user)) throw new HttpError(403, 'Setup requires Platform Admin or AI Transformation Lead');
  const repo = scoped({ tenantId: t.id });
  const u = repo.get('user', req.params.userId);
  if (!u) throw new HttpError(404, 'User not found');
  const b = req.body;
  if (b.role && (!ROLE_KEYS.includes(b.role) || b.role === 'platform_admin')) throw new HttpError(400, 'Invalid role');
  if (u.id === req.user.id && b.disabled) throw new HttpError(400, 'You cannot disable yourself');
  const patch = Object.fromEntries(Object.entries({ name: b.name, title: b.title, buId: b.buId, role: b.role, projectIds: b.projectIds, disabled: b.disabled, isBuHead: b.isBuHead }).filter(([, v]) => v !== undefined));
  if (patch.role) patch.allProjects = isFullVisibility(patch.role);
  const rec = repo.update('user', u.id, patch);
  emit('user.updated', { tenantId: t.id, entity: 'user', record: rec, actor: actorOf(req) });
  res.json(rec);
});

org.post('/tenants/:tenantId/projects', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user)) throw new HttpError(403, 'Setup requires Platform Admin or AI Transformation Lead');
  const { name, description, startDate, buIds, techStackIds, baseline } = req.body;
  if (!name || !startDate) throw new HttpError(400, 'name and startDate are required');
  const p = createProject({ tenantId: t.id, name, description, startDate, buIds, techStackIds, baseline });
  if (!req.user.allProjects && req.user.tenantId === t.id) db.update('user', req.user.id, { projectIds: [...(req.user.projectIds || []), p.id] });
  emit('project.created', { tenantId: t.id, projectId: p.id, entity: 'project', record: p, actor: actorOf(req) });
  res.status(201).json(p);
});

// ---- Project context ----
org.get('/projects', (req, res) => {
  const tenantId = tenantIdFor(req);
  const u = req.user;
  const list = db.where('project', (p) => (!tenantId || p.tenantId === tenantId) && (ROLES[u.role].crossTenant || (p.tenantId === u.tenantId && (u.allProjects || (u.projectIds || []).includes(p.id)))));
  res.json(list);
});

org.get('/projects/:projectId', (req, res) => {
  const { project, role, phase, repo } = req.ctx;
  const permissions = Object.fromEntries(Object.keys(ENTITIES).map((k) => [k, entityPermissions(k, req.ctx)]));
  res.json({
    project,
    tenant: (({ apiKey, ...t }) => t)(db.get('tenant', project.tenantId)),
    phases: repo.list('phase').sort((a, b) => a.number - b.number),
    visibleModules: visibleModules(role, phase),
    permissions,
  });
});

org.patch('/projects/:projectId', requireRoles('platform_admin', 'transformation_lead'), (req, res) => {
  const { project } = req.ctx;
  const allowed = ['name', 'description', 'status', 'buIds', 'techStackIds'];
  const patch = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
  if (req.body.baseline) patch.baseline = { ...project.baseline, ...req.body.baseline };
  const updated = db.update('project', project.id, patch);
  emit('project.updated', { tenantId: project.tenantId, projectId: project.id, entity: 'project', record: updated, actor: actorOf(req) });
  res.json(updated);
});

// ---- Communities ----
org.get('/projects/:projectId/communities', (req, res) => {
  const users = Object.fromEntries(projectUsers(req.ctx.project).map((u) => [u.id, u]));
  res.json(req.ctx.repo.list('community').map((c) => ({ ...c, members: (c.memberIds || []).map((id) => users[id]).filter(Boolean).map((u) => ({ id: u.id, name: u.name, role: u.role })) })));
});

org.post('/projects/:projectId/communities', requireRoles('platform_admin', 'transformation_lead', 'change_manager'), (req, res) => {
  const { name, type, buId, memberIds = [], description } = req.body;
  if (!name) throw new HttpError(400, 'name is required');
  const rec = req.ctx.repo.insert('community', { id: uid('com'), name, type: type || 'Champion Network', buId: buId || null, memberIds, description: description || '' });
  emit('community.created', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'community', record: rec, actor: actorOf(req) });
  res.status(201).json(rec);
});

org.patch('/projects/:projectId/communities/:id', requireRoles('platform_admin', 'transformation_lead', 'change_manager'), (req, res) => {
  const { name, type, buId, memberIds, description } = req.body;
  const rec = req.ctx.repo.update('community', req.params.id, Object.fromEntries(Object.entries({ name, type, buId, memberIds, description }).filter(([, v]) => v !== undefined)));
  if (!rec) throw new HttpError(404, 'Community not found');
  res.json(rec);
});

// ---- Lookups for forms ----
org.get('/projects/:projectId/lookups', (req, res) => {
  const { repo, project } = req.ctx;
  const nm = (arr, key = 'name') => arr.map((x) => ({ id: x.id, name: x[key] }));
  res.json({
    businessUnit: nm(db.where('businessUnit', (b) => b.tenantId === project.tenantId)),
    techStack: nm(db.where('techStack', (t) => t.tenantId === project.tenantId)),
    user: projectUsers(project).map((u) => ({ id: u.id, name: `${u.name} (${ROLES[u.role].label})`, role: u.role, buId: u.buId })),
    community: nm(repo.list('community')),
    phase: repo.list('phase').sort((a, b) => a.number - b.number).map((p) => ({ id: p.id, name: `Phase ${p.number}`, number: p.number })),
    milestone: nm(repo.list('milestone')),
    task: nm(repo.list('task'), 'title'),
    workflowVideo: nm(repo.list('workflowVideo'), 'title'),
    agentRequirement: nm(repo.list('agentRequirement')),
    designSpec: nm(repo.list('designSpec'), 'title'),
    kpi: nm(repo.list('kpi')),
  });
});
