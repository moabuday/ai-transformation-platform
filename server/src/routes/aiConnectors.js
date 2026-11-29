// AI model / platform connectors control panel (AI Utilization & Tokens → Connectors).
import { Router } from 'express';
import { db, uid } from '../db/store.js';
import { HttpError, projectParam, requireRoles, actorOf } from '../middleware/context.js';
import { encryptSecret, decryptSecret, maskSecret } from '../services/secrets.js';
import { AI_PROVIDERS, testConnector, syncConnector } from '../services/aiConnectors.js';
import { emit } from '../services/events.js';

export const aiConnectors = Router();
aiConnectors.param('projectId', projectParam);
const MANAGE = requireRoles('platform_admin', 'transformation_lead');

const view = (c) => {
  const { secrets, ...rest } = c;
  return { ...rest, secretHints: Object.fromEntries(Object.entries(secrets || {}).map(([k, v]) => { let p = null; try { p = decryptSecret(v); } catch { /* key rotated */ } return [k, maskSecret(p) || '(unreadable - re-enter)']; })) };
};

function load(req) {
  const c = db.get('aiConnector', req.params.id);
  if (!c || c.tenantId !== req.ctx.tenantId || c.projectId !== req.ctx.projectId) throw new HttpError(404, 'Connector not found');
  return c;
}

/** Split submitted values into plain config and encrypted secrets according to the provider's field list. */
function buildFields(provider, body, existing = {}) {
  const def = AI_PROVIDERS[provider];
  const config = { ...(existing.config || {}) };
  const secrets = { ...(existing.secrets || {}) };
  for (const f of def.fields) {
    const v = typeof body.values?.[f.key] === 'string' ? body.values[f.key].trim() : undefined;
    if (f.secret) { if (v) secrets[f.key] = encryptSecret(v); } else if (v !== undefined) config[f.key] = v;
    const present = f.secret ? secrets[f.key] : config[f.key];
    if (f.required && !present) throw new HttpError(400, `${f.label} is required`);
  }
  return { config, secrets };
}

function refs(req, { techStackId, buId }) {
  const ts = techStackId && db.get('techStack', techStackId);
  if (!ts || ts.tenantId !== req.ctx.tenantId) throw new HttpError(400, 'Choose the AI tech stack entry this connector reports for (add it in Enterprise Setup → AI tech stack)');
  const bu = buId ? db.get('businessUnit', buId) : null;
  if (buId && (!bu || bu.tenantId !== req.ctx.tenantId)) throw new HttpError(400, 'Invalid business unit');
  return { techStackId, buId: buId || null };
}

aiConnectors.get('/projects/:projectId/ai-connectors', MANAGE, (req, res) => {
  res.json({
    providers: AI_PROVIDERS,
    connectors: db.where('aiConnector', (c) => c.tenantId === req.ctx.tenantId && c.projectId === req.ctx.projectId).map(view),
  });
});

aiConnectors.post('/projects/:projectId/ai-connectors', MANAGE, (req, res) => {
  const b = req.body || {};
  if (!AI_PROVIDERS[b.provider]) throw new HttpError(400, 'Unknown provider');
  const { config, secrets } = buildFields(b.provider, b);
  const c = db.insert('aiConnector', {
    id: uid('aic'), tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, provider: b.provider, name: b.name || AI_PROVIDERS[b.provider].label,
    ...refs(req, b), workflow: b.workflow || null, enabled: b.enabled !== false, autoSync: b.autoSync !== false,
    config, secrets, createdBy: req.user.name, lastStatus: AI_PROVIDERS[b.provider].push ? 'push' : 'never',
  });
  emit('aiConnector.created', { tenantId: c.tenantId, projectId: c.projectId, entity: 'aiConnector', record: { id: c.id, name: c.name, provider: c.provider }, actor: actorOf(req) });
  res.status(201).json(view(c));
});

aiConnectors.patch('/projects/:projectId/ai-connectors/:id', MANAGE, (req, res) => {
  const c = load(req);
  const b = req.body || {};
  const patch = { ...buildFields(c.provider, b, c) };
  if (b.techStackId !== undefined || b.buId !== undefined) Object.assign(patch, refs(req, { techStackId: b.techStackId ?? c.techStackId, buId: b.buId === undefined ? c.buId : b.buId }));
  for (const k of ['name', 'workflow', 'enabled', 'autoSync']) if (b[k] !== undefined) patch[k] = b[k];
  res.json(view(db.update('aiConnector', c.id, patch)));
});

aiConnectors.delete('/projects/:projectId/ai-connectors/:id', MANAGE, (req, res) => {
  const c = load(req);
  if (req.query.purge === 'true') {
    for (const r of req.ctx.repo.list('usageRecord', (x) => x.source === `connector:${c.id}`)) req.ctx.repo.remove('usageRecord', r.id);
  }
  db.remove('aiConnector', c.id);
  res.status(204).end();
});

aiConnectors.post('/projects/:projectId/ai-connectors/:id/test', MANAGE, async (req, res, next) => {
  try {
    res.json(await testConnector(load(req)));
  } catch (e) {
    next(e.status ? e : new HttpError(502, e.message));
  }
});

aiConnectors.post('/projects/:projectId/ai-connectors/:id/sync', MANAGE, async (req, res, next) => {
  try {
    const c = load(req);
    res.json(await syncConnector(c, { days: req.body?.days, actor: actorOf(req) }));
  } catch (e) {
    next(e.status ? e : new HttpError(502, e.message));
  }
});
