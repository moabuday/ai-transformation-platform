// Packages & features, managed by the Platform Admin only.
import { Router } from 'express';
import { db, uid } from '../db/store.js';
import { HttpError, actorOf } from '../middleware/context.js';
import { FEATURES, BUILT_IN_IDS, packages, packageById, packageOf, cleanFeatureList, resolveFeatures, featuresOf } from '../services/features.js';
import { emit } from '../services/events.js';

export const features = Router();

function platformAdmin(req) {
  if (req.user.role !== 'platform_admin') throw new HttpError(403, 'Only Platform Admins can manage packages and features');
}

const storageType = (tenantId) => db.where('tenantStorage', (r) => r.tenantId === tenantId)[0]?.type || 'platform';

/** Data kept in an enterprise's own database cannot simply be switched off; it has to be moved back first. */
function keepStorageReachable(tenant, next) {
  if (!next.externalStorage && storageType(tenant.id) !== 'platform') {
    throw new HttpError(409, `${tenant.name} keeps its data in its own database. Move it back to "Our database" (Enterprise Setup → Data storage) before switching that feature off.`);
  }
}

const announce = (req, tenantId) => emit('tenant.featuresUpdated', { tenantId, entity: 'tenant', record: { id: tenantId, features: featuresOf(db.get('tenant', tenantId)) }, actor: actorOf(req) });

const overview = () => ({
  catalog: FEATURES,
  packages: packages().map((p) => ({ ...p, enterprises: db.all('tenant').filter((t) => packageOf(t).id === p.id).length })),
  tenants: db.all('tenant').map((t) => ({ id: t.id, name: t.name, packageId: packageOf(t).id, overrides: t.featureOverrides || {}, features: featuresOf(t), storage: storageType(t.id) })),
});

features.get('/platform/features', (req, res) => {
  platformAdmin(req);
  res.json(overview());
});

function packageFields(body, existingId) {
  const name = String(body?.name || '').trim().slice(0, 60);
  if (!name) throw new HttpError(400, 'Give the package a name');
  if (packages().some((p) => p.id !== existingId && p.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `A package called "${name}" already exists`);
  return { name, features: cleanFeatureList(body.features) };
}

features.post('/platform/packages', (req, res) => {
  platformAdmin(req);
  db.insert('featurePackage', { id: uid('pkg'), ...packageFields(req.body) });
  res.status(201).json(overview());
});

/** A change applies to every enterprise on the package; their own exceptions still win. */
features.put('/platform/packages/:id', (req, res) => {
  platformAdmin(req);
  const { id } = req.params;
  if (!packageById(id)) throw new HttpError(404, 'Package not found');
  const fields = packageFields(req.body, id);
  const affected = db.all('tenant').filter((t) => packageOf(t).id === id);
  for (const t of affected) keepStorageReachable(t, resolveFeatures(fields, t.featureOverrides));
  if (db.get('featurePackage', id)) db.update('featurePackage', id, fields);
  else db.insert('featurePackage', { id, ...fields }); // first change to a built-in package
  for (const t of affected) announce(req, t.id);
  res.json(overview());
});

features.delete('/platform/packages/:id', (req, res) => {
  platformAdmin(req);
  const { id } = req.params;
  if (BUILT_IN_IDS.includes(id)) throw new HttpError(400, 'Basic, Standard and Full cannot be deleted');
  if (!packageById(id)) throw new HttpError(404, 'Package not found');
  if (db.all('tenant').some((t) => t.packageId === id)) throw new HttpError(409, 'Move the enterprises on this package to another one first');
  db.remove('featurePackage', id);
  res.json(overview());
});

/** Put an enterprise on a package, with any features switched on or off just for them. */
features.put('/platform/tenants/:tenantId/features', (req, res) => {
  platformAdmin(req);
  const t = db.get('tenant', req.params.tenantId);
  if (!t) throw new HttpError(404, 'Enterprise not found');
  const pkg = packageById(req.body?.packageId);
  if (!pkg) throw new HttpError(400, 'Choose a package');
  // Store only what differs from the package, so later package changes still reach this enterprise.
  const overrides = Object.fromEntries(Object.keys(FEATURES)
    .filter((k) => typeof req.body.features?.[k] === 'boolean' && req.body.features[k] !== pkg.features.includes(k))
    .map((k) => [k, req.body.features[k]]));
  keepStorageReachable(t, resolveFeatures(pkg, overrides));
  db.update('tenant', t.id, { packageId: pkg.id, featureOverrides: overrides });
  announce(req, t.id);
  res.json(overview());
});
