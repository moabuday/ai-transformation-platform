// Company directory (Microsoft Entra ID) inside the platform.
//   GET  /tenants/:tenantId/directory                          connection status
//   POST /tenants/:tenantId/directory/test                     check an app registration       (Enterprise Admins)
//   PUT  /tenants/:tenantId/directory                          connect / disconnect            (Enterprise Admins)
//   GET  /tenants/:tenantId/directory/search?q=&type=users|groups                              (Enterprise Setup)
//   GET  /tenants/:tenantId/directory/groups/:groupId/members                                  (Enterprise Setup)
//   POST /tenants/:tenantId/directory/import                   add people / whole groups as users (Enterprise Setup)
//   GET  /projects/:projectId/directory/search                 for assigning work               (assessment managers)
//   GET  /projects/:projectId/directory/groups/:groupId/members
import { Router } from 'express';
import { db } from '../db/store.js';
import { ROLES, ROLE_KEYS, SETUP_ROLES, TENANT_ADMIN_ROLES, isFullVisibility } from '../config/roles.js';
import { can, baseRole, userRole } from '../services/access.js';
import { HttpError, projectParam, requireAccess, actorOf } from '../middleware/context.js';
import { featureOn } from '../services/features.js';
import { directoryView, testDirectory, saveDirectory, searchDirectory, groupMembers, usersById, provision } from '../services/directory.js';
import { emit } from '../services/events.js';

export const directory = Router();
directory.param('projectId', projectParam);

export const canSetup = (u, tenantId) => can(tenantId, userRole(u), 'setup', 'manage', SETUP_ROLES);
const isTenantAdmin = (u) => TENANT_ADMIN_ROLES.includes(u.role);

function tenantFor(req, { admin = false, setup = false } = {}) {
  const u = req.user;
  const { tenantId } = req.params;
  if (!ROLES[u.role].crossTenant && u.tenantId !== tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  const t = db.get('tenant', tenantId);
  if (!t) throw new HttpError(404, 'Tenant not found');
  if (!featureOn(t.id, 'sso')) throw new HttpError(403, 'Identity & SSO is not switched on for this organization');
  if (admin && !isTenantAdmin(u)) throw new HttpError(403, 'Only Platform or Enterprise Admins can connect the company directory');
  if (setup && !canSetup(u, t.id)) throw new HttpError(403, 'Your role cannot change Enterprise Setup');
  return t;
}
const handle = (opts, work) => async (req, res, next) => {
  try { await work(req, res, tenantFor(req, opts)); } catch (e) { next(e); }
};

directory.get('/tenants/:tenantId/directory', handle({ setup: true }, (req, res, t) => res.json({ ...directoryView(t), canManage: isTenantAdmin(req.user) })));

directory.post('/tenants/:tenantId/directory/test', handle({ admin: true }, async (req, res, t) => {
  await testDirectory(t, req.body);
  res.json({ message: 'Connected. The platform can read your directory users and groups.' });
}));

directory.put('/tenants/:tenantId/directory', handle({ admin: true }, async (req, res, t) => {
  const view = await saveDirectory(t, req.body, req.user.name);
  emit('tenant.directoryUpdated', { tenantId: t.id, entity: 'tenant', record: { id: t.id, connected: view.connected, clientId: view.clientId }, actor: actorOf(req) });
  res.json({ ...view, canManage: true });
}));

directory.get('/tenants/:tenantId/directory/search', handle({ setup: true }, async (req, res, t) => {
  res.json(await searchDirectory(t, req.query));
}));

directory.get('/tenants/:tenantId/directory/groups/:groupId/members', handle({ setup: true }, async (req, res, t) => {
  res.json(await groupMembers(t, req.params.groupId));
}));

/** Tenant roles the acting user may grant (same rule as adding a user by hand). */
const assignable = (u, t) => [...ROLE_KEYS.filter((r) => r !== 'platform_admin' && (r !== 'enterprise_admin' || isTenantAdmin(u))), ...Object.keys(t.customRoles || {})];

/**
 * Add directory people as platform users.
 * Body: { userIds: [entra object id], groupIds: [entra group id], role, buId, projectIds }
 * People already registered in this enterprise are left as they are, apart from gaining the chosen projects.
 */
directory.post('/tenants/:tenantId/directory/import', handle({ setup: true }, async (req, res, t) => {
  const b = req.body || {};
  const ref = b.role || 'end_user';
  if (!assignable(req.user, t).includes(ref)) throw new HttpError(403, ref === 'enterprise_admin' ? 'Only Platform or Enterprise Admins can create Enterprise Admins' : 'Choose a valid role');
  const userIds = Array.isArray(b.userIds) ? b.userIds : [];
  const groupIds = Array.isArray(b.groupIds) ? b.groupIds.slice(0, 20) : [];
  if (!userIds.length && !groupIds.length) throw new HttpError(400, 'Choose at least one person or group from your directory');
  const people = new Map();
  for (const p of await usersById(t, userIds)) people.set(p.id, p);
  let truncated = false;
  let noEmail = 0;
  for (const g of groupIds) {
    const m = await groupMembers(t, g);
    truncated ||= m.truncated;
    noEmail += m.skipped;
    for (const p of m.users) people.set(p.id, p);
  }
  const role = baseRole(t.id, ref);
  const buId = b.buId && db.get('businessUnit', b.buId)?.tenantId === t.id ? b.buId : null;
  const projectIds = (Array.isArray(b.projectIds) ? b.projectIds : []).filter((id) => db.get('project', id)?.tenantId === t.id);
  const result = provision(t, [...people.values()], { role, customRole: role === ref ? undefined : ref, allProjects: isFullVisibility(role), buId }, projectIds);
  for (const rec of result.created) emit('user.created', { tenantId: t.id, entity: 'users', record: rec, actor: actorOf(req) });
  res.status(result.created.length ? 201 : 200).json({ created: result.created.length, existing: result.existing.length, skipped: result.skipped, noEmail, truncated });
}));

// ---- Inside a project: used when assigning work ----
const projectHandle = (work) => [requireAccess('assessments', 'manage'), async (req, res, next) => {
  try {
    const t = db.get('tenant', req.ctx.tenantId);
    if (!featureOn(t.id, 'sso')) throw new HttpError(403, 'Identity & SSO is not switched on for this organization');
    await work(req, res, t);
  } catch (e) { next(e); }
}];

directory.get('/projects/:projectId/directory', ...projectHandle((req, res, t) => {
  const v = directoryView(t);
  res.json({ connected: v.connected, canAddUsers: canSetup(req.user, t.id) });
}));
directory.get('/projects/:projectId/directory/search', ...projectHandle(async (req, res, t) => res.json(await searchDirectory(t, req.query))));
directory.get('/projects/:projectId/directory/groups/:groupId/members', ...projectHandle(async (req, res, t) => res.json(await groupMembers(t, req.params.groupId))));

