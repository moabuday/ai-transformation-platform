// Microsoft setup (Enterprise Setup → Microsoft setup): import the app registrations made by the setup script and
// connect each feature with them.
//   GET    /api/tenants/:tenantId/ms-connect                    what was imported (no secrets) and what is already connected
//   PUT    /api/tenants/:tenantId/ms-connect                    import the aitp-connections.json written by the script
//   POST   /api/tenants/:tenantId/ms-connect/apply/:feature     connect directory | mail | storage | powerPlatform
//   DELETE /api/tenants/:tenantId/ms-connect                    forget the imported values and secrets
import { Router } from 'express';
import { db } from '../db/store.js';
import { ROLES, TENANT_ADMIN_ROLES } from '../config/roles.js';
import { HttpError, actorOf } from '../middleware/context.js';
import { emit } from '../services/events.js';
import { connectionView, importConnections, applyFeature, forgetConnections, parseImport } from '../services/msConnect.js';

export const msConnect = Router();

/** App secrets are involved, so only Platform and Enterprise Admins may use this. */
function adminTenant(req) {
  const u = req.user;
  const { tenantId } = req.params;
  if (!ROLES[u.role].crossTenant && u.tenantId !== tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  const t = db.get('tenant', tenantId);
  if (!t) throw new HttpError(404, 'Tenant not found');
  if (!TENANT_ADMIN_ROLES.includes(u.role)) throw new HttpError(403, 'Only Platform or Enterprise Admins can set up the Microsoft connections');
  return t;
}
const wrap = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (e) { next(e.status ? e : new HttpError(424, e.message)); }
};

msConnect.get('/tenants/:tenantId/ms-connect', wrap((req, res) => res.json(connectionView(adminTenant(req)))));

msConnect.put('/tenants/:tenantId/ms-connect', wrap((req, res) => {
  const t = adminTenant(req);
  parseImport(req.body); // reject a bad file before anything is stored
  importConnections(t.id, req.body, actorOf(req));
  emit('tenant.microsoftSetupImported', { tenantId: t.id, entity: 'tenant', record: { id: t.id }, actor: actorOf(req) });
  res.json(connectionView(t));
}));

msConnect.post('/tenants/:tenantId/ms-connect/apply/:feature', wrap(async (req, res) => {
  const t = adminTenant(req);
  const out = await applyFeature(db.get('tenant', t.id), req.params.feature, actorOf(req));
  emit('tenant.microsoftSetupApplied', { tenantId: t.id, entity: 'tenant', record: { id: t.id, feature: out.feature, results: out.results.map((r) => ({ name: r.name, status: r.status })) }, actor: actorOf(req) });
  res.json({ ...out, view: connectionView(db.get('tenant', t.id)) });
}));

msConnect.delete('/tenants/:tenantId/ms-connect', wrap((req, res) => {
  const t = adminTenant(req);
  forgetConnections(t.id);
  res.json(connectionView(t));
}));
