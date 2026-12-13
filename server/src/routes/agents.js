// Agent Builder: people describe an agent in plain language, chat with it through a model the enterprise
// has connected, and publish it to Copilot Studio, ChatGPT, Claude or Gemini.
// Agents belong to a project; model connections belong to the enterprise.
import { Router } from 'express';
import { db, uid, nowIso } from '../db/store.js';
import { HttpError, projectParam, requireAccess, requireModule, actorOf } from '../middleware/context.js';
import { can } from '../services/access.js';
import { encryptSecret, decryptSecret, maskSecret } from '../services/secrets.js';
import { AGENT_PROVIDERS, cleanEndpoint, complete } from '../services/agentModels.js';
import { claim } from '../services/oauth.js';
import { emit } from '../services/events.js';

export const agents = Router();
agents.param('projectId', projectParam);
const SEE = requireModule('agents');
const MANAGE_MODELS = requireAccess('agents', 'manage');

const may = (req, action) => can(req.ctx.tenantId, req.ctx.permRole, 'agents', action);
const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** A person sees their own agents and the shared ones; managers see every agent in the project. */
const visible = (req, a) => a.shared || a.ownerId === req.user.id || may(req, 'manage');
const editable = (req, a) => may(req, 'manage') || (a.ownerId === req.user.id && may(req, 'contribute'));

function loadAgent(req) {
  const a = db.get('agent', req.params.id);
  if (!a || a.tenantId !== req.ctx.tenantId || a.projectId !== req.ctx.projectId || !visible(req, a)) throw new HttpError(404, 'Agent not found');
  return a;
}

const modelsOf = (tenantId) => db.where('agentModel', (m) => m.tenantId === tenantId);
const modelView = (m, withHint) => {
  let hint;
  if (withHint && !m.oauth) { try { hint = maskSecret(decryptSecret(m.secret)); } catch { hint = '(unreadable - re-enter)'; } }
  return { id: m.id, provider: m.provider, name: m.name, model: m.model, ...(withHint ? { endpoint: m.endpoint, keyHint: hint, project: m.project, authMode: m.oauth ? 'signin' : 'key', signedInAs: m.oauth?.account } : {}) };
};
const agentView = (req, a) => ({ ...a, canEdit: editable(req, a) });

function agentFields(req, body) {
  const name = text(body.name, 80);
  const instructions = text(body.instructions, 8000);
  if (!name) throw new HttpError(400, 'Give the agent a name');
  if (!instructions) throw new HttpError(400, 'Describe what the agent should do');
  const modelId = body.modelId && modelsOf(req.ctx.tenantId).some((m) => m.id === body.modelId) ? body.modelId : null;
  return {
    name, instructions, modelId,
    purpose: text(body.purpose, 300),
    tone: text(body.tone, 60),
    knowledge: text(body.knowledge, 40000),
    starters: (Array.isArray(body.starters) ? body.starters : []).map((s) => text(s, 200)).filter(Boolean).slice(0, 4),
    shared: !!body.shared,
  };
}

agents.get('/projects/:projectId/agents', SEE, (req, res) => {
  const { tenantId, projectId } = req.ctx;
  const manage = may(req, 'manage');
  res.json({
    agents: db.where('agent', (a) => a.tenantId === tenantId && a.projectId === projectId && visible(req, a)).map((a) => agentView(req, a)),
    models: modelsOf(tenantId).map((m) => modelView(m, manage)),
    providers: manage ? AGENT_PROVIDERS : null,
    canCreate: may(req, 'contribute'),
    canManage: manage,
  });
});

agents.post('/projects/:projectId/agents', SEE, requireAccess('agents', 'contribute'), (req, res) => {
  const { tenantId, projectId } = req.ctx;
  const a = db.insert('agent', { id: uid('agt'), tenantId, projectId, ...agentFields(req, req.body || {}), ownerId: req.user.id, ownerName: req.user.name, createdAt: nowIso() });
  // Instructions and knowledge stay out of the event: webhooks leave the platform.
  emit('agent.created', { tenantId, projectId, entity: 'agent', record: { id: a.id, name: a.name, shared: a.shared }, actor: actorOf(req) });
  res.status(201).json(agentView(req, a));
});

agents.patch('/projects/:projectId/agents/:id', SEE, (req, res) => {
  const a = loadAgent(req);
  if (!editable(req, a)) throw new HttpError(403, 'Only the person who built this agent, or a manager, can change it');
  res.json(agentView(req, db.update('agent', a.id, agentFields(req, { ...a, ...req.body }))));
});

agents.delete('/projects/:projectId/agents/:id', SEE, (req, res) => {
  const a = loadAgent(req);
  if (!editable(req, a)) throw new HttpError(403, 'Only the person who built this agent, or a manager, can delete it');
  db.remove('agent', a.id);
  res.status(204).end();
});

// Every message is paid for by the enterprise's API key, so each person gets a sensible ceiling.
const recent = new Map();
function throttle(userId) {
  const now = Date.now();
  const times = (recent.get(userId) || []).filter((t) => now - t < 5 * 60000);
  if (times.length >= 30) throw new HttpError(429, 'That is a lot of messages. Please wait a few minutes and try again.');
  recent.set(userId, [...times, now]);
}

export function buildSystem(a) {
  return [
    `You are "${a.name}", an assistant built by a colleague in this company.`,
    a.instructions,
    a.tone ? `Write in a ${a.tone.toLowerCase()} tone.` : '',
    a.knowledge ? `Use this reference material when it is relevant. If the answer is not in it and you are unsure, say so.\n<reference>\n${a.knowledge}\n</reference>` : '',
  ].filter(Boolean).join('\n\n');
}

function cleanMessages(input) {
  const list = (Array.isArray(input) ? input : []).slice(-20)
    .map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: text(m?.content, 8000) }))
    .filter((m) => m.content);
  while (list.length && list[0].role !== 'user') list.shift();
  if (!list.length || list[list.length - 1].role !== 'user') throw new HttpError(400, 'Type a message first');
  return list;
}

agents.post('/projects/:projectId/agents/:id/chat', SEE, async (req, res, next) => {
  try {
    const a = loadAgent(req);
    const models = modelsOf(req.ctx.tenantId);
    const model = models.find((m) => m.id === a.modelId) || models[0];
    if (!model) throw new HttpError(400, 'No AI model is connected yet. Ask your administrator to add one.');
    const messages = cleanMessages(req.body?.messages);
    throttle(req.user.id);
    res.json({ reply: await complete(model, buildSystem(a), messages), model: model.name });
  } catch (e) {
    // Provider errors can echo parts of a key or account details, so only managers see them.
    next(e.status === 424 && !may(req, 'manage') ? new HttpError(424, 'The AI model could not answer. Ask your administrator to check the connection.') : e);
  }
});

// ---------------- Model connections (enterprise-wide) ----------------
function modelFields(req, body, existing) {
  const provider = existing?.provider || body.provider;
  const def = AGENT_PROVIDERS[provider];
  if (!def) throw new HttpError(400, 'Choose an AI provider');
  const model = text(body.model ?? existing?.model, 100);
  if (!model) throw new HttpError(400, 'Enter the model name');
  const endpoint = def.needsEndpoint ? cleanEndpoint(body.endpoint ?? existing?.endpoint) : null;
  if (def.needsEndpoint && !endpoint) throw new HttpError(400, 'The endpoint looks like https://your-resource.openai.azure.com');
  const project = provider === 'gemini' ? text(body.project ?? existing?.project, 100) : '';
  const fields = { provider, model, endpoint, project, name: text(body.name, 80) || `${def.label} · ${model}` };
  // A new endpoint needs its key or sign-in again, so stored credentials cannot be redirected to another resource.
  const sameEndpoint = endpoint === (existing?.endpoint ?? null);
  if (def.signIn && (body.authMode || (existing?.oauth ? 'signin' : 'key')) === 'signin') {
    const fresh = body.oauthHandoff ? claim(body.oauthHandoff, { userId: req.user.id, tenantId: req.ctx.tenantId, purpose: def.signIn }) : null;
    const oauth = fresh?.oauth || (sameEndpoint ? existing?.oauth : null);
    if (!oauth) throw new HttpError(400, 'Press "Sign in" first (needed again if you changed the endpoint)');
    return { fields: { ...fields, secret: null, oauth }, done: fresh?.done || (() => {}) };
  }
  const key = text(body.apiKey, 500);
  if (!key && (!existing?.secret || !sameEndpoint)) throw new HttpError(400, 'Paste the API key');
  return { fields: { ...fields, secret: key ? encryptSecret(key) : existing.secret, oauth: null }, done: () => {} };
}

function loadModel(req) {
  const m = db.get('agentModel', req.params.id);
  if (!m || m.tenantId !== req.ctx.tenantId) throw new HttpError(404, 'Model connection not found');
  return m;
}

agents.post('/projects/:projectId/agent-models', MANAGE_MODELS, (req, res) => {
  const { fields, done } = modelFields(req, req.body || {});
  const m = db.insert('agentModel', { id: uid('agm'), tenantId: req.ctx.tenantId, ...fields, createdBy: req.user.name });
  done();
  res.status(201).json(modelView(m, true));
});

agents.patch('/projects/:projectId/agent-models/:id', MANAGE_MODELS, (req, res) => {
  const m = loadModel(req);
  const { fields, done } = modelFields(req, req.body || {}, m);
  const saved = db.update('agentModel', m.id, fields);
  done();
  res.json(modelView(saved, true));
});

agents.delete('/projects/:projectId/agent-models/:id', MANAGE_MODELS, (req, res) => {
  db.remove('agentModel', loadModel(req).id);
  res.status(204).end();
});

agents.post('/projects/:projectId/agent-models/:id/test', MANAGE_MODELS, async (req, res, next) => {
  try {
    await complete(loadModel(req), 'Answer with the single word: ready', [{ role: 'user', content: 'Are you there?' }]);
    res.json({ message: 'Connected. The model answered.' });
  } catch (e) {
    next(e);
  }
});
