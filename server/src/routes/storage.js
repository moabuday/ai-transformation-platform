// Enterprise Setup → Data storage. Only Platform Admins and the enterprise's own Enterprise Admins.
import { Router } from 'express';
import { db, retryStorage } from '../db/store.js';
import { ROLES, TENANT_ADMIN_ROLES } from '../config/roles.js';
import { HttpError, actorOf } from '../middleware/context.js';
import { storageView, testStorage, switchStorage, deleteOldCopy } from '../services/storage.js';
import { emit } from '../services/events.js';
import { featureOn } from '../services/features.js';

export const storage = Router();

function admin(req) {
  const u = req.user;
  const { tenantId } = req.params;
  if (!TENANT_ADMIN_ROLES.includes(u.role) || (!ROLES[u.role].crossTenant && u.tenantId !== tenantId)) throw new HttpError(403, 'Only Platform or Enterprise Admins can manage data storage');
  if (!db.get('tenant', tenantId)) throw new HttpError(404, 'Tenant not found');
  // Moving back to our database is always possible; connecting an external one needs the feature.
  if (req.body?.type && req.body.type !== 'platform' && !featureOn(tenantId, 'externalStorage')) throw new HttpError(403, 'This feature is not switched on for your organization');
  return tenantId;
}
const handle = (work) => async (req, res, next) => {
  try { await work(req, res, admin(req)); } catch (e) { next(e); }
};

storage.get('/tenants/:tenantId/storage', handle((req, res, id) => res.json(storageView(id))));

storage.post('/tenants/:tenantId/storage/test', handle(async (req, res, id) => {
  await testStorage(id, req.body);
  res.json({ message: 'Connected. The database is ready to use.' });
}));

storage.put('/tenants/:tenantId/storage', handle(async (req, res, id) => {
  const before = storageView(id).type;
  const view = await switchStorage(id, req.body, req.user.name);
  if (view.type !== before) emit('tenant.storageChanged', { tenantId: id, entity: 'tenant', record: { id, type: view.type }, actor: actorOf(req) });
  res.json(view);
}));

storage.post('/tenants/:tenantId/storage/retry', handle(async (req, res, id) => {
  await retryStorage();
  res.json(storageView(id));
}));

storage.delete('/tenants/:tenantId/storage/old-copy', handle(async (req, res, id) => res.json(await deleteOldCopy(id))));
