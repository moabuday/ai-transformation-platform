// Per-enterprise settings layered over the built-in role matrix: role names, per-module permissions
// and custom fields. Everything here is stored on the tenant record.
import { db } from '../db/store.js';
import { ROLES, ROLE_KEYS, MODULES, canViewModule, withEnterpriseAdmin } from '../config/roles.js';
import { featureOn } from './features.js';

export const LEVELS = ['default', 'none', 'view', 'contribute', 'manage'];
/** Admin roles can never be restricted, so an enterprise cannot lock itself out. */
export const CONFIGURABLE_ROLES = ROLE_KEYS.filter((r) => !ROLES[r].crossTenant && !ROLES[r].tenantAdmin);
export const FIELD_KINDS = ['businessUnit', 'techStack', 'user', 'project', 'community'];
export const FIELD_TYPES = ['text', 'number', 'date', 'select'];

const LEAD = ['platform_admin', 'enterprise_admin', 'transformation_lead'];
/** Who may do what when the enterprise has not overridden a permission. */
const DEFAULT_ROLES = {
  setup: { contribute: [...LEAD, 'change_manager'], manage: LEAD },
  timeline: { manage: withEnterpriseAdmin(MODULES.timeline.edit) },
  assessments: { manage: [...LEAD, 'change_manager'] },
  videos: { contribute: withEnterpriseAdmin(MODULES.videos.edit) },
  usage: { manage: LEAD },
  integrations: { manage: LEAD },
  notifications: { manage: LEAD },
  agents: { contribute: ROLE_KEYS, manage: LEAD },
};

const tenantOf = (tenantId) => (tenantId ? db.get('tenant', tenantId) : null);
/** A "role ref" is a built-in role key or the key of a role the enterprise created. */
export const baseRole = (tenantId, ref) => tenantOf(tenantId)?.customRoles?.[ref]?.basedOn || ref;
/** The role ref that decides a user's permissions. */
export const userRole = (u) => (u.customRole && tenantOf(u.tenantId)?.customRoles?.[u.customRole] ? u.customRole : u.role);

function roleConfig(tenantId, ref) {
  const base = baseRole(tenantId, ref);
  if (!CONFIGURABLE_ROLES.includes(base)) return null;
  const all = tenantOf(tenantId)?.roleConfig;
  return { label: all?.[ref]?.label, modules: { ...all?.[base]?.modules, ...all?.[ref]?.modules } };
}

export const levelFor = (tenantId, role, moduleKey) => roleConfig(tenantId, role)?.modules?.[moduleKey] || 'default';
export const roleLabel = (tenantId, role) => roleConfig(tenantId, role)?.label || ROLES[role]?.label || role;

export function canView(tenantId, role, moduleKey, phase) {
  if (!featureOn(tenantId, moduleKey)) return false;
  const level = levelFor(tenantId, role, moduleKey);
  if (level === 'default') return canViewModule(baseRole(tenantId, role), moduleKey, phase);
  return level !== 'none';
}

/** action: 'contribute' (add records) or 'manage' (change them). */
export function can(tenantId, role, moduleKey, action, defaultRoles = DEFAULT_ROLES[moduleKey]?.[action] || []) {
  if (!featureOn(tenantId, moduleKey)) return false;
  const level = levelFor(tenantId, role, moduleKey);
  if (level === 'default') return defaultRoles.includes(baseRole(tenantId, role));
  return LEVELS.indexOf(level) >= LEVELS.indexOf(action);
}

export function accessFor(tenantId, role, phase) {
  return Object.fromEntries(Object.keys(MODULES).map((m) => [m, {
    view: canView(tenantId, role, m, phase),
    contribute: can(tenantId, role, m, 'contribute'),
    manage: can(tenantId, role, m, 'manage'),
  }]));
}

export function cleanRoleConfig(input = {}) {
  const label = String(input.label || '').trim().slice(0, 60);
  const modules = Object.fromEntries(Object.entries(input.modules || {}).filter(([m, l]) => MODULES[m] && LEVELS.includes(l) && l !== 'default' && !(m === 'dashboard' && l === 'none')));
  return { ...(label ? { label } : {}), ...(Object.keys(modules).length ? { modules } : {}) };
}

export function cleanFieldDefs(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 30).flatMap((f) => {
    const label = String(f?.label || '').trim().slice(0, 60);
    if (!label) return [];
    const base = String(f.key || label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
    let key = base;
    for (let i = 2; seen.has(key); i++) key = `${base}_${i}`;
    seen.add(key);
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    const options = type === 'select' ? (Array.isArray(f.options) ? f.options : []).map((o) => String(o).trim()).filter(Boolean) : [];
    return [{ key, label, type, options }];
  });
}

/** Keep only values for fields the enterprise has defined, merged over what is already stored. */
export function customValues(tenantId, kind, input, existing = {}) {
  const out = { ...existing };
  for (const f of db.get('tenant', tenantId)?.customFields?.[kind] || []) {
    const raw = input?.[f.key];
    if (raw === undefined) continue;
    if (raw === '' || raw === null) delete out[f.key];
    else if (f.type === 'number') { if (Number.isFinite(Number(raw))) out[f.key] = Number(raw); }
    else if (f.type !== 'select' || f.options.includes(String(raw))) out[f.key] = String(raw).slice(0, 500);
  }
  return out;
}
