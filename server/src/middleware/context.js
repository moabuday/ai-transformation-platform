// Request context: identity, tenant/project scoping and role/phase permission checks.
// Auth = Firebase Authentication ID token (`Authorization: Bearer <idToken>`), mapped to an invited platform user.
// Local development can set DEV_AUTH=1 to use an `x-dev-email` header instead (never enabled in Cloud Functions).
import { db, scoped, USE_FIRESTORE } from '../db/store.js';
import { verifyIdToken, resolveUser } from '../services/auth.js';
import { ROLES, isFullVisibility, withEnterpriseAdmin } from '../config/roles.js';
import { levelFor, canView, can, userRole, LEVELS } from '../services/access.js';
import { ENTITIES } from '../config/entities.js';
import { featureOn } from '../services/features.js';

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export async function authenticate(req, _res, next) {
  try {
    if (req.user) return next();
    let identity;
    if (process.env.DEV_AUTH === '1' && !USE_FIRESTORE && req.header('x-dev-email')) {
      const email = req.header('x-dev-email');
      identity = { email, name: email.split('@')[0], uid: `dev-${email}`, emailVerified: true, provider: 'password' };
    } else {
      const h = req.header('authorization') || '';
      const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
      if (!token) return next(new HttpError(401, 'Sign-in required'));
      let decoded;
      try { decoded = await verifyIdToken(token); } catch { return next(new HttpError(401, 'Your session has expired - please sign in again')); }
      identity = { email: decoded.email, name: decoded.name, uid: decoded.uid, emailVerified: !!decoded.email_verified, provider: decoded.firebase?.sign_in_provider || 'password' };
    }
    const r = resolveUser(identity);
    if (r.error) return next(Object.assign(new HttpError(403, r.error), { code: r.code }));
    req.user = r.user;
    next();
  } catch (e) {
    next(e);
  }
}

export function tenantIdFor(req) {
  const u = req.user;
  if (ROLES[u.role]?.crossTenant) return req.header('x-tenant-id') || req.query.tenantId || null;
  return u.tenantId;
}

export function canAccessProject(user, project) {
  if (ROLES[user.role]?.crossTenant) return true;
  if (user.tenantId !== project.tenantId) return false;
  return user.allProjects || (user.projectIds || []).includes(project.id);
}

/** Areas whose routes are not all behind a module permission, so the whole path is checked. */
const FEATURE_PATHS = [
  [/^\/projects\/[^/]+\/(timeline|tasks|milestones|phases)\b/, 'timeline'],
  [/^\/projects\/[^/]+\/assessment/, 'assessments'],
  [/^\/projects\/[^/]+\/ai-connectors/, 'aiConnectors'],
  [/^\/projects\/[^/]+\/signoffs\//, 'design'],
];

/** router.param('projectId') handler: resolves project and builds the scoped context. */
export function projectParam(req, _res, next, projectId) {
  const project = db.get('project', projectId);
  if (!project) return next(new HttpError(404, 'Project not found'));
  if (!canAccessProject(req.user, project)) return next(new HttpError(403, 'No access to this project'));
  const area = FEATURE_PATHS.find(([re]) => re.test(req.path));
  if (area && !featureOn(project.tenantId, area[1])) return next(new HttpError(403, 'This feature is not switched on for your organization'));
  req.ctx = {
    user: req.user,
    role: req.user.role,
    permRole: userRole(req.user),
    tenantId: project.tenantId,
    projectId: project.id,
    project,
    phase: project.currentPhase,
    repo: scoped({ tenantId: project.tenantId, projectId: project.id }),
  };
  next();
}

// ---------- Entity permissions ----------
export function entityPermissions(entityKey, ctx) {
  const e = ENTITIES[entityKey];
  if (!e || !featureOn(ctx.tenantId, e.module)) return { view: false, create: false, edit: false, approve: false };
  const role = ctx.role;
  const full = isFullVisibility(role);
  const permRole = ctx.permRole || role;
  const moduleVisible = canView(ctx.tenantId, permRole, e.module, ctx.phase);
  const inPhase = e.phases.includes(ctx.phase);
  // An enterprise override replaces the built-in rules for this role and module.
  const level = levelFor(ctx.tenantId, permRole, e.module);
  if (level !== 'default') {
    const at = (l) => LEVELS.indexOf(level) >= LEVELS.indexOf(l);
    return { view: at('view'), create: at('contribute'), edit: at('manage'), approve: at('manage') && !!e.approve, ownOnly: !at('manage') && (e.ownOnlyRoles || []).includes(role), inPhase };
  }
  const view = moduleVisible && e.view.includes(role);
  // Logging forms are phase-aware: non-full-visibility roles can only log during relevant phases.
  const phaseOk = full || inPhase;
  return {
    view,
    create: view && phaseOk && e.create.includes(role),
    edit: view && (e.edit || []).includes(role),
    approve: view && (e.approve || []).includes(role),
    ownOnly: (e.ownOnlyRoles || []).includes(role),
    inPhase,
  };
}

/** Blocks a whole area when the enterprise's package does not include it, whatever the person's role. */
export function requireFeature(key) {
  return (req, _res, next) => {
    if (!featureOn(req.ctx.tenantId, key)) return next(new HttpError(403, 'This feature is not switched on for your organization'));
    next();
  };
}

export function requireModule(moduleKey) {
  return (req, _res, next) => {
    if (!canView(req.ctx.tenantId, req.ctx.permRole, moduleKey, req.ctx.phase)) return next(new HttpError(403, `Module "${moduleKey}" is not available for your role in the current phase`));
    next();
  };
}

export function requireRoles(...given) {
  const roles = withEnterpriseAdmin(given);
  return (req, _res, next) => {
    const role = req.ctx?.role || req.user.role;
    if (!roles.includes(role)) return next(new HttpError(403, `Requires one of: ${roles.map((r) => ROLES[r].label).join(', ')}`));
    next();
  };
}

/** Like requireRoles, but honours the enterprise's permission overrides. */
export function requireAccess(moduleKey, action, defaultRoles) {
  const fallback = defaultRoles && withEnterpriseAdmin(defaultRoles);
  return (req, _res, next) => {
    if (!can(req.ctx.tenantId, req.ctx.permRole, moduleKey, action, fallback)) return next(new HttpError(403, 'Your role does not have permission for this action'));
    next();
  };
}

export function actorOf(req) {
  const u = req.user;
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}
