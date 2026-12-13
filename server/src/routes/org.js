// Enterprise (tenant), business unit, tech stack, user, project & community setup.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, uid, scoped } from '../db/store.js';
import { ROLES, ROLE_KEYS, MODULES, isFullVisibility, SETUP_ROLES, TENANT_ADMIN_ROLES } from '../config/roles.js';
import { can, canView, accessFor, roleLabel, cleanRoleConfig, cleanFieldDefs, customValues, CONFIGURABLE_ROLES, FIELD_KINDS } from '../services/access.js';
import { cleanBaselines } from '../services/metrics.js';
import { validateSsoConfig, SSO_PROVIDERS } from '../services/sso.js';
import { ENTITIES } from '../config/entities.js';
import { HttpError, tenantIdFor, projectParam, entityPermissions, requireAccess, actorOf } from '../middleware/context.js';
import { createProject } from '../services/projectFactory.js';
import { emit } from '../services/events.js';
import { projectUsers } from '../services/metrics.js';

export const org = Router();
org.param('projectId', projectParam);


function tenantGuard(req, tenantId) {
  const u = req.user;
  if (!ROLES[u.role].crossTenant && u.tenantId !== tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  const t = db.get('tenant', tenantId);
  if (!t) throw new HttpError(404, 'Tenant not found');
  return t;
}
const canSetup = (u, tenantId) => can(tenantId, u.role, 'setup', 'manage', SETUP_ROLES);
const isTenantAdmin = (u) => TENANT_ADMIN_ROLES.includes(u.role);
/** Tenant roles the acting user may grant. Only Platform/Enterprise Admins can create Enterprise Admins. */
const assignableRoles = (u) => ROLE_KEYS.filter((r) => r !== 'platform_admin' && (r !== 'enterprise_admin' || isTenantAdmin(u)));
const emailTaken = (email, exceptId) => db.all('user').some((x) => x.id !== exceptId && (x.email || '').toLowerCase() === email);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Only keep BU / project references that belong to this tenant (prevents cross-tenant linking). */
const ownBu = (tenantId, id) => (id && db.get('businessUnit', id)?.tenantId === tenantId ? id : null);
const ownProjects = (tenantId, ids) => (Array.isArray(ids) ? ids.filter((id) => db.get('project', id)?.tenantId === tenantId) : undefined);
const safeTenant = ({ apiKey, ...t }) => t;

// ---- Tenants ----
org.get('/tenants', (req, res) => {
  const u = req.user;
  const list = ROLES[u.role].crossTenant ? db.all('tenant') : db.where('tenant', (t) => t.id === u.tenantId);
  res.json(list.map((t) => ({
    ...safeTenant(t),
    ...(ROLES[u.role].crossTenant ? {
      userCount: db.where('user', (x) => x.tenantId === t.id).length,
      projectCount: db.where('project', (p) => p.tenantId === t.id).length,
      admins: db.where('user', (x) => x.tenantId === t.id && x.role === 'enterprise_admin').map((x) => ({ id: x.id, name: x.name, email: x.email, active: !!x.authUid, disabled: !!x.disabled })),
    } : {}),
  })));
});

org.post('/tenants', (req, res) => {
  if (req.user.role !== 'platform_admin') throw new HttpError(403, 'Only Platform Admins can onboard enterprises');
  const { name, industry, region, leadName, leadEmail, adminName, adminEmail } = req.body;
  if (!name) throw new HttpError(400, 'name is required');
  for (const e of [leadEmail, adminEmail].filter(Boolean)) {
    if (!EMAIL_RE.test(e.trim())) throw new HttpError(400, `${e} is not a valid email`);
    if (emailTaken(e.trim().toLowerCase())) throw new HttpError(409, `${e} is already registered on the platform`);
  }
  if (leadEmail && adminEmail && leadEmail.trim().toLowerCase() === adminEmail.trim().toLowerCase()) throw new HttpError(400, 'Use different emails for the Enterprise Admin and the Transformation Lead');
  const t = db.insert('tenant', { id: uid('ten'), name, industry, region, apiKey: 'aitp_' + crypto.randomBytes(16).toString('hex'), onboardedAt: new Date().toISOString() });
  // Optional first AI Transformation Lead (acts as the enterprise's setup owner)
  if (adminEmail) db.insert('user', { id: uid('usr'), tenantId: t.id, name: adminName || adminEmail.split('@')[0], email: adminEmail.trim().toLowerCase(), role: 'enterprise_admin', title: 'Enterprise Admin', buId: null, allProjects: true, projectIds: [] });
  if (leadEmail) db.insert('user', { id: uid('usr'), tenantId: t.id, name: leadName || leadEmail.split('@')[0], email: leadEmail.trim().toLowerCase(), role: 'transformation_lead', title: 'AI Transformation Lead', buId: null, allProjects: true, projectIds: [] });
  emit('tenant.created', { tenantId: t.id, entity: 'tenant', record: { id: t.id, name, industry, region }, actor: actorOf(req) });
  const { apiKey, ...safe } = t;
  res.status(201).json(safe);
});

/** Rename an enterprise or change its industry / region. */
org.patch('/tenants/:tenantId', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!isTenantAdmin(req.user)) throw new HttpError(403, 'Only Platform or Enterprise Admins can edit the enterprise');
  const patch = Object.fromEntries(['name', 'industry', 'region'].filter((k) => req.body?.[k] !== undefined).map((k) => [k, String(req.body[k] ?? '').trim()]));
  if (patch.name === '') throw new HttpError(400, 'name is required');
  const rec = db.update('tenant', t.id, patch);
  emit('tenant.updated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, name: rec.name, industry: rec.industry, region: rec.region }, actor: actorOf(req) });
  res.json(safeTenant(rec));
});

org.get('/tenants/:tenantId/overview',(req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  const repo = scoped({ tenantId: t.id });
  const users = repo.list('user');
  const projects = repo.list('project').filter((p) => ROLES[req.user.role].crossTenant || req.user.allProjects || (req.user.projectIds || []).includes(p.id));
  const { apiKey, ...tenant } = t;
  res.json({
    tenant: { ...tenant, apiKeyHint: canSetup(req.user, t.id) ? apiKey : undefined },
    sso: canSetup(req.user, t.id) ? (t.sso || { enabled: false, provider: 'microsoft', domains: [], entraTenantId: '', autoProvision: true, defaultRole: 'end_user', defaultProjectIds: [], enforce: false }) : undefined,
    ssoProviders: SSO_PROVIDERS,
    canManageSso: isTenantAdmin(req.user),
    assignableRoles: canSetup(req.user, t.id) ? assignableRoles(req.user) : [],
    canManageSettings: isTenantAdmin(req.user),
    configurableRoles: CONFIGURABLE_ROLES,
    roleConfig: t.roleConfig || {},
    customFields: t.customFields || {},
    businessUnits: repo.list('businessUnit').map((b) => ({ ...b, userCount: users.filter((u) => u.buId === b.id).length })),
    techStacks: repo.list('techStack'),
    users: users.map((u) => ({ ...u, roleLabel: roleLabel(t.id, u.role) })),
    projects: projects.map((p) => ({ ...p, communityCount: db.where('community', (c) => c.projectId === p.id).length })),
  });
});

org.post('/tenants/:tenantId/:kind(business-units|tech-stacks|users)', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user, t.id)) throw new HttpError(403, 'Your role cannot change Enterprise Setup');
  const repo = scoped({ tenantId: t.id });
  const b = req.body;
  const custom = customValues(t.id, { 'business-units': 'businessUnit', 'tech-stacks': 'techStack', users: 'user' }[req.params.kind], b.custom);
  let rec;
  if (req.params.kind === 'business-units') {
    if (!b.name) throw new HttpError(400, 'name is required');
    rec = repo.insert('businessUnit', { id: uid('bu'), name: b.name, code: b.code || b.name.slice(0, 3).toUpperCase(), headName: b.headName || '', headcount: Number(b.headcount) || 0, parentBuId: b.parentBuId || null, custom });
  } else if (req.params.kind === 'tech-stacks') {
    if (!b.name) throw new HttpError(400, 'name is required');
    rec = repo.insert('techStack', { id: uid('ts'), name: b.name, vendor: b.vendor || '', category: b.category || 'Assistant', models: b.models || [], status: b.status || 'Active', custom });
  } else {
    if (!b.name || !b.email || !EMAIL_RE.test(String(b.email).trim())) throw new HttpError(400, 'name and a valid email are required');
    if (!assignableRoles(req.user).includes(b.role)) throw new HttpError(403, b.role === 'enterprise_admin' ? 'Only Platform or Enterprise Admins can create Enterprise Admins' : 'A valid tenant role is required');
    const email = String(b.email).trim().toLowerCase();
    if (emailTaken(email)) throw new HttpError(409, `${email} is already registered on the platform`);
    rec = repo.insert('user', { id: uid('usr'), name: b.name, email, role: b.role, title: b.title || '', buId: ownBu(t.id, b.buId), allProjects: isFullVisibility(b.role), projectIds: ownProjects(t.id, b.projectIds) || [], custom });
  }
  emit(`${req.params.kind.replace(/-(\w)/g, (_, c) => c.toUpperCase()).replace(/s$/, '')}.created`, { tenantId: t.id, entity: req.params.kind, record: rec, actor: actorOf(req) });
  res.status(201).json(rec);
});

/** Change a user's role / BU / project access, or disable them. */
org.patch('/tenants/:tenantId/users/:userId', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user, t.id)) throw new HttpError(403, 'Your role cannot change Enterprise Setup');
  const repo = scoped({ tenantId: t.id });
  const u = repo.get('user', req.params.userId);
  if (!u) throw new HttpError(404, 'User not found');
  const b = req.body;
  if (u.role === 'enterprise_admin' && !isTenantAdmin(req.user)) throw new HttpError(403, 'Only Platform or Enterprise Admins can change an Enterprise Admin');
  if (b.role && b.role !== u.role && !assignableRoles(req.user).includes(b.role)) throw new HttpError(403, 'You cannot grant this role');
  if (u.id === req.user.id && b.disabled) throw new HttpError(400, 'You cannot disable yourself');
  if (u.id === req.user.id && b.role && b.role !== u.role) throw new HttpError(400, 'You cannot change your own role');
  const patch = Object.fromEntries(Object.entries({ name: b.name, title: b.title, buId: b.buId === undefined ? undefined : ownBu(t.id, b.buId), role: b.role, projectIds: ownProjects(t.id, b.projectIds), disabled: b.disabled, isBuHead: b.isBuHead }).filter(([, v]) => v !== undefined));
  if (patch.role) patch.allProjects = isFullVisibility(patch.role);
  if (b.custom) patch.custom = customValues(t.id, 'user', b.custom, u.custom);
  const rec = repo.update('user', u.id, patch);
  emit('user.updated', { tenantId: t.id, entity: 'user', record: rec, actor: actorOf(req) });
  res.json(rec);
});

org.post('/tenants/:tenantId/projects', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user, t.id)) throw new HttpError(403, 'Your role cannot change Enterprise Setup');
  const { name, description, startDate, buIds, techStackIds, baseline } = req.body;
  if (!name || !startDate) throw new HttpError(400, 'name and startDate are required');
  const p = createProject({ tenantId: t.id, name, description, startDate, buIds, techStackIds, baseline });
  if (req.body.custom) db.update('project', p.id, { custom: customValues(t.id, 'project', req.body.custom) });
  if (!req.user.allProjects && req.user.tenantId === t.id) db.update('user', req.user.id, { projectIds: [...(req.user.projectIds || []), p.id] });
  emit('project.created', { tenantId: t.id, projectId: p.id, entity: 'project', record: p, actor: actorOf(req) });
  res.status(201).json(p);
});

/** Edit a business unit, AI tool or project of an enterprise. */
const EDITABLE = {
  'business-units': { coll: 'businessUnit', fields: ['name', 'code', 'headName', 'headcount', 'parentBuId'] },
  'tech-stacks': { coll: 'techStack', fields: ['name', 'vendor', 'category', 'status'] },
  projects: { coll: 'project', fields: ['name', 'description', 'status'] },
};
org.patch('/tenants/:tenantId/:kind(business-units|tech-stacks|projects)/:id', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!canSetup(req.user, t.id)) throw new HttpError(403, 'Your role cannot change Enterprise Setup');
  const { coll, fields } = EDITABLE[req.params.kind];
  const cur = scoped({ tenantId: t.id }).get(coll, req.params.id);
  if (!cur) throw new HttpError(404, 'Record not found');
  const patch = Object.fromEntries(fields.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]]));
  if (patch.name !== undefined && !String(patch.name).trim()) throw new HttpError(400, 'name is required');
  if (patch.headcount !== undefined) patch.headcount = Number(patch.headcount) || 0;
  if (patch.parentBuId !== undefined) patch.parentBuId = patch.parentBuId === cur.id ? null : ownBu(t.id, patch.parentBuId);
  if (req.body.custom) patch.custom = customValues(t.id, coll, req.body.custom, cur.custom);
  const rec = db.update(coll, cur.id, patch);
  emit(`${coll}.updated`, { tenantId: t.id, projectId: coll === 'project' ? rec.id : undefined, entity: coll, record: rec, actor: actorOf(req) });
  res.json(rec);
});

// ---- Enterprise-specific roles, permissions and fields ----
function tenantAdminOnly(req) {
  const t = tenantGuard(req, req.params.tenantId);
  if (!isTenantAdmin(req.user)) throw new HttpError(403, 'Only Platform or Enterprise Admins can change these settings');
  return t;
}
org.put('/tenants/:tenantId/roles/:role', (req, res) => {
  const t = tenantAdminOnly(req);
  const { role } = req.params;
  if (!CONFIGURABLE_ROLES.includes(role)) throw new HttpError(400, 'This role cannot be changed');
  const roleConfig = { ...(t.roleConfig || {}), [role]: cleanRoleConfig(req.body) };
  if (!Object.keys(roleConfig[role]).length) delete roleConfig[role];
  db.update('tenant', t.id, { roleConfig });
  emit('tenant.rolesUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, role, config: roleConfig[role] || null }, actor: actorOf(req) });
  res.json(roleConfig[role] || {});
});
org.put('/tenants/:tenantId/fields/:kind', (req, res) => {
  const t = tenantAdminOnly(req);
  const { kind } = req.params;
  if (!FIELD_KINDS.includes(kind)) throw new HttpError(400, 'Unknown record type');
  const fields = cleanFieldDefs(req.body.fields);
  db.update('tenant', t.id, { customFields: { ...(t.customFields || {}), [kind]: fields } });
  emit('tenant.fieldsUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, kind, fields }, actor: actorOf(req) });
  res.json(fields);
});

// ---- Enterprise single sign-on (identity provider integration) ----
org.put('/tenants/:tenantId/sso', (req, res) => {
  const t = tenantGuard(req, req.params.tenantId);
  if (!isTenantAdmin(req.user)) throw new HttpError(403, 'Only Platform or Enterprise Admins can configure single sign-on');
  let cfg;
  try { cfg = validateSsoConfig(t.id, req.body || {}); } catch (e) { throw new HttpError(e.status || 400, e.message); }
  const rec = db.update('tenant', t.id, { sso: { ...cfg, updatedAt: new Date().toISOString(), updatedBy: req.user.name } });
  emit('tenant.ssoUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, sso: { ...cfg } }, actor: actorOf(req) });
  res.json(rec.sso);
});

// ---- Platform administrators (cross-tenant) ----
function requirePlatformAdmin(req) {
  if (req.user.role !== 'platform_admin') throw new HttpError(403, 'Only Platform Admins can manage platform administrators');
}
org.get('/platform/admins', (req, res) => {
  requirePlatformAdmin(req);
  res.json(db.where('user', (u) => u.role === 'platform_admin').map((u) => ({ id: u.id, name: u.name, email: u.email, title: u.title, disabled: !!u.disabled, active: !!u.authUid, lastSignInAt: u.lastSignInAt, createdAt: u.createdAt, isYou: u.id === req.user.id })));
});
org.post('/platform/admins', (req, res) => {
  requirePlatformAdmin(req);
  const { name, email: raw, title } = req.body || {};
  const email = String(raw || '').trim().toLowerCase();
  if (!name || !EMAIL_RE.test(email)) throw new HttpError(400, 'name and a valid email are required');
  if (emailTaken(email)) throw new HttpError(409, `${email} is already registered on the platform`);
  const rec = db.insert('user', { id: uid('usr'), tenantId: null, name, email, role: 'platform_admin', title: title || 'Platform Admin', allProjects: true, projectIds: [], invitedBy: req.user.id });
  emit('platformAdmin.created', { tenantId: null, entity: 'user', record: { id: rec.id, name, email }, actor: actorOf(req) });
  res.status(201).json(rec);
});
org.patch('/platform/admins/:userId', (req, res) => {
  requirePlatformAdmin(req);
  const u = db.get('user', req.params.userId);
  if (!u || u.role !== 'platform_admin') throw new HttpError(404, 'Platform admin not found');
  const { name, title, disabled } = req.body || {};
  if (u.id === req.user.id && disabled) throw new HttpError(400, 'You cannot disable yourself');
  if (disabled && db.where('user', (x) => x.role === 'platform_admin' && !x.disabled && x.id !== u.id).length === 0) throw new HttpError(400, 'At least one active Platform Admin is required');
  res.json(db.update('user', u.id, Object.fromEntries(Object.entries({ name, title, disabled }).filter(([, v]) => v !== undefined))));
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
    visibleModules: Object.keys(MODULES).filter((m) => canView(project.tenantId, role, m, phase)),
    access: accessFor(project.tenantId, role, phase),
    roleLabels: Object.fromEntries(ROLE_KEYS.map((r) => [r, roleLabel(project.tenantId, r)])),
    permissions,
  });
});

org.patch('/projects/:projectId', requireAccess('setup', 'manage'), (req, res) => {
  const { project } = req.ctx;
  const allowed = ['name', 'description', 'status', 'buIds', 'techStackIds'];
  const patch = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
  if (req.body.baseline) patch.baseline = { ...project.baseline, ...req.body.baseline, ...(req.body.baseline.custom ? { custom: cleanBaselines(req.body.baseline.custom) } : {}) };
  const updated = db.update('project', project.id, patch);
  emit('project.updated', { tenantId: project.tenantId, projectId: project.id, entity: 'project', record: updated, actor: actorOf(req) });
  res.json(updated);
});

// ---- Communities ----
org.get('/projects/:projectId/communities', (req, res) => {
  const users = Object.fromEntries(projectUsers(req.ctx.project).map((u) => [u.id, u]));
  res.json(req.ctx.repo.list('community').map((c) => ({ ...c, members: (c.memberIds || []).map((id) => users[id]).filter(Boolean).map((u) => ({ id: u.id, name: u.name, role: u.role })) })));
});

org.post('/projects/:projectId/communities', requireAccess('setup', 'contribute'), (req, res) => {
  const { name, type, buId, memberIds = [], description } = req.body;
  if (!name) throw new HttpError(400, 'name is required');
  const rec = req.ctx.repo.insert('community', { id: uid('com'), name, type: type || 'Champion Network', buId: buId || null, memberIds, description: description || '', custom: customValues(req.ctx.tenantId, 'community', req.body.custom) });
  emit('community.created', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'community', record: rec, actor: actorOf(req) });
  res.status(201).json(rec);
});

org.patch('/projects/:projectId/communities/:id', requireAccess('setup', 'contribute'), (req, res) => {
  const { name, type, buId, memberIds, description } = req.body;
  const patch = Object.fromEntries(Object.entries({ name, type, buId, memberIds, description }).filter(([, v]) => v !== undefined));
  if (req.body.custom) patch.custom = customValues(req.ctx.tenantId, 'community', req.body.custom, req.ctx.repo.get('community', req.params.id)?.custom);
  const rec = req.ctx.repo.update('community', req.params.id, patch);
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
    user: projectUsers(project).map((u) => ({ id: u.id, name: `${u.name} (${roleLabel(project.tenantId, u.role)})`, role: u.role, buId: u.buId })),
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
