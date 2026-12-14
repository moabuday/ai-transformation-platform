import { Router } from 'express';
import { roleLabel, userRole } from '../services/access.js';
import { db } from '../db/store.js';
import { ROLES, PHASES, MODULES } from '../config/roles.js';
import { ENTITIES, AI_MODELS, AGENT_PLATFORMS } from '../config/entities.js';
import { DIMENSIONS, STAKEHOLDER_GROUPS, QUESTION_BANK } from '../config/assessments.js';
import { METRIC_CATALOG } from '../services/metrics.js';
import { EVENT_CATALOG } from '../services/events.js';
import { authenticate, canAccessProject } from '../middleware/context.js';
import { featuresOf } from '../services/features.js';

export const publicMeta = Router();
export const meta = Router();

/** Static platform metadata (roles, phases, modules, entity field definitions, frameworks). */
publicMeta.get('/meta', (_req, res) => {
  const metricOptions = METRIC_CATALOG.map((m) => ({ value: m.key, label: `${m.label} [${m.source}]`, source: m.source, unit: m.unit }));
  const entities = Object.fromEntries(Object.entries(ENTITIES).map(([k, e]) => [k, {
    ...e,
    key: k,
    fields: e.fields.map((fld) => (fld.options === 'METRICS' ? { ...fld, options: metricOptions } : fld)),
  }]));
  res.json({
    roles: ROLES, phases: PHASES, modules: MODULES, entities,
    dimensions: DIMENSIONS, stakeholderGroups: STAKEHOLDER_GROUPS, questionBank: QUESTION_BANK,
    models: AI_MODELS, agentPlatforms: AGENT_PLATFORMS, metrics: METRIC_CATALOG, events: EVENT_CATALOG,
  });
});

meta.use(authenticate);

/** Live-update pulse: clients poll this cheaply and refetch when the latest event timestamp changes. */
meta.get('/pulse', (req, res) => {
  const u = req.user;
  const cross = ROLES[u.role].crossTenant;
  const evts = db.all('outbox');
  let last = null;
  for (let i = evts.length - 1; i >= 0; i--) {
    if (cross || evts[i].tenantId === u.tenantId) { last = evts[i]; break; }
  }
  res.json({ lastEventAt: last?.occurredAt || null, lastEventType: last?.eventType || null, projectId: last?.projectId || null });
});

meta.get('/me', (req, res) => {
  const u = req.user;
  const tenants = ROLES[u.role].crossTenant ? db.all('tenant') : db.where('tenant', (t) => t.id === u.tenantId);
  const projects = db.where('project', (p) => tenants.some((t) => t.id === p.tenantId) && canAccessProject(u, p));
  res.json({
    user: { ...u, roleLabel: roleLabel(u.tenantId, userRole(u)), fullVisibility: !!ROLES[u.role].fullVisibility, crossTenant: !!ROLES[u.role].crossTenant },
    tenants: tenants.map(({ apiKey, ...t }) => ({ ...t, features: featuresOf(t) })),
    projects: projects.map((p) => ({ id: p.id, tenantId: p.tenantId, name: p.name, currentPhase: p.currentPhase, status: p.status })),
  });
});
