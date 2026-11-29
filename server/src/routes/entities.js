// Generic, metadata-driven CRUD for project-scoped log entities.
//   GET    /api/projects/:projectId/e/:entity
//   POST   /api/projects/:projectId/e/:entity
//   PATCH  /api/projects/:projectId/e/:entity/:id
//   DELETE /api/projects/:projectId/e/:entity/:id
import { Router } from 'express';
import { uid, nowIso } from '../db/store.js';
import { ENTITIES } from '../config/entities.js';
import { HttpError, projectParam, entityPermissions, actorOf } from '../middleware/context.js';
import { emit } from '../services/events.js';
import { kpiBoard } from '../services/metrics.js';

export const entities = Router();
entities.param('projectId', projectParam);

function def(req) {
  const e = ENTITIES[req.params.entity];
  if (!e) throw new HttpError(404, `Unknown entity "${req.params.entity}"`);
  return e;
}

function sanitize(e, body, { partial = false } = {}) {
  const out = {};
  const errors = [];
  for (const fld of e.fields) {
    let v = body[fld.key];
    if (v === undefined) {
      if (!partial && fld.default !== undefined) out[fld.key] = fld.default;
      if (!partial && fld.required) errors.push(`${fld.label} is required`);
      continue;
    }
    if (fld.type === 'number') v = v === '' || v === null ? null : Number(v);
    if (['multiref', 'tags'].includes(fld.type) && !Array.isArray(v)) v = String(v).split(',').map((s) => s.trim()).filter(Boolean);
    if (fld.required && (v === '' || v === null || (Array.isArray(v) && !v.length))) errors.push(`${fld.label} is required`);
    if (fld.type === 'number' && v !== null && !Number.isFinite(v)) errors.push(`${fld.label} must be a number`);
    out[fld.key] = v;
  }
  if (errors.length) throw new HttpError(422, 'Validation failed', errors);
  return out;
}

entities.get('/projects/:projectId/e/:entity', (req, res) => {
  const e = def(req);
  const perm = entityPermissions(req.params.entity, req.ctx);
  if (!perm.view) throw new HttpError(403, `${e.plural} are not visible for your role in the current phase`);
  let rows = req.ctx.repo.list(req.params.entity);
  if (perm.ownOnly) rows = rows.filter((r) => r.createdBy === req.user.id || r.assigneeId === req.user.id);
  // Non-full-visibility roles only see tasks for their role or assigned to them.
  if (req.params.entity === 'task' && !req.user.allProjects && !['platform_admin', 'enterprise_admin'].includes(req.ctx.role)) {
    rows = rows.filter((t) => t.ownerRole === req.ctx.role || t.assigneeId === req.user.id);
  }
  rows = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  res.json({ rows, permissions: perm });
});

entities.post('/projects/:projectId/e/:entity', (req, res) => {
  const e = def(req);
  const perm = entityPermissions(req.params.entity, req.ctx);
  if (!perm.create) throw new HttpError(403, `Your role cannot log ${e.plural} in Phase ${req.ctx.phase}`);
  const data = sanitize(e, req.body);
  for (const fld of e.fields) if (fld.readOnlyOnCreate && fld.default !== undefined) data[fld.key] = fld.default;
  const rec = req.ctx.repo.insert(req.params.entity, { id: uid(req.params.entity.slice(0, 4)), ...data, createdBy: req.user.id, createdByName: req.user.name, phaseAtCreation: req.ctx.phase });
  emit(`${req.params.entity}.created`, { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: req.params.entity, record: rec, actor: actorOf(req) });
  if (req.params.entity === 'signOff') emit('signoff.requested', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'signOff', record: rec, actor: actorOf(req) });
  res.status(201).json(rec);
});

entities.patch('/projects/:projectId/e/:entity/:id', (req, res) => {
  const e = def(req);
  const perm = entityPermissions(req.params.entity, req.ctx);
  const existing = req.ctx.repo.get(req.params.entity, req.params.id);
  if (!existing) throw new HttpError(404, 'Record not found');
  const isOwner = existing.createdBy === req.user.id;
  if (!perm.edit && !(perm.view && isOwner)) throw new HttpError(403, `Your role cannot edit ${e.plural}`);
  const patch = sanitize(e, req.body, { partial: true });
  if (req.params.entity === 'signOff' && 'status' in patch && !perm.approve) delete patch.status;
  const changes = Object.keys(patch).filter((k) => JSON.stringify(patch[k]) !== JSON.stringify(existing[k]));
  const statusChanged = 'status' in patch && patch.status !== existing.status;
  if (statusChanged) patch.statusChangedAt = nowIso();
  const before = req.params.entity === 'kpi' ? kpiBoard(req.ctx.repo, req.ctx.project).find((k) => k.id === existing.id)?.status : null;
  const rec = req.ctx.repo.update(req.params.entity, req.params.id, patch);
  const evtBase = { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: req.params.entity, actor: actorOf(req) };
  emit(`${req.params.entity}.updated`, { ...evtBase, record: rec, data: { ...rec, changes } });
  if (statusChanged) emit(`${req.params.entity}.statusChanged`, { ...evtBase, record: rec, data: { ...rec, previousStatus: existing.status, newStatus: rec.status } });
  if (before) {
    const after = kpiBoard(req.ctx.repo, req.ctx.project).find((k) => k.id === rec.id);
    if (after && after.status !== before && ['at_risk', 'off_track'].includes(after.status)) emit('kpi.thresholdBreached', { ...evtBase, record: rec, data: { kpi: rec, previous: before, status: after.status, current: after.current } });
  }
  res.json(rec);
});

entities.delete('/projects/:projectId/e/:entity/:id', (req, res) => {
  const e = def(req);
  const perm = entityPermissions(req.params.entity, req.ctx);
  const existing = req.ctx.repo.get(req.params.entity, req.params.id);
  if (!existing) throw new HttpError(404, 'Record not found');
  if (!perm.edit) throw new HttpError(403, `Your role cannot delete ${e.plural}`);
  req.ctx.repo.remove(req.params.entity, req.params.id);
  emit(`${req.params.entity}.deleted`, { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: req.params.entity, record: existing, actor: actorOf(req) });
  res.status(204).end();
});
