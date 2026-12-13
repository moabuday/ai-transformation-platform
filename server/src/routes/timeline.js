import { Router } from 'express';
import { db, uid } from '../db/store.js';
import { isFullVisibility } from '../config/roles.js';
import { HttpError, projectParam, requireAccess, actorOf } from '../middleware/context.js';
import { planDateChange, commitDateChange, validatePhases, today } from '../services/timeline.js';
import { emit } from '../services/events.js';
import { can } from '../services/access.js';

export const timeline = Router();
timeline.param('projectId', projectParam);

const GATE_ROLES = ['platform_admin', 'enterprise_admin', 'steering', 'transformation_lead'];

timeline.get('/projects/:projectId/timeline', (req, res) => {
  const { repo, role, user } = req.ctx;
  const phases = repo.list('phase').sort((a, b) => a.number - b.number);
  let tasks = repo.list('task');
  if (!isFullVisibility(role)) tasks = tasks.filter((t) => t.ownerRole === role || t.assigneeId === user.id);
  const t0 = today();
  const decorated = tasks.map((t) => ({ ...t, overdue: t.status !== 'Done' && t.dueDate < t0, flagged: !!t.sync && !t.sync.acknowledged }));
  res.json({
    phases,
    milestones: repo.list('milestone').sort((a, b) => a.date.localeCompare(b.date)),
    tasks: decorated.sort((a, b) => a.startDate.localeCompare(b.startDate)),
    changes: repo.list('timelineChange').sort((a, b) => b.changedAt.localeCompare(a.changedAt)).slice(0, 25),
    validation: validatePhases(phases),
    canEdit: can(req.ctx.tenantId, req.ctx.permRole, 'timeline', 'manage'),
    canManageGates: can(req.ctx.tenantId, req.ctx.permRole, 'timeline', 'manage', GATE_ROLES),
    stats: {
      total: decorated.length,
      done: decorated.filter((t) => t.status === 'Done').length,
      overdue: decorated.filter((t) => t.overdue).length,
      flagged: decorated.filter((t) => t.flagged).length,
      blocked: decorated.filter((t) => t.status === 'Blocked').length,
    },
  });
});

function plan(req) {
  const { entityType, id, startDate, endDate, date, mode, cascadePhases } = req.body;
  return planDateChange({ repo: req.ctx.repo, project: req.ctx.project, entityType, id, startDate, endDate, date, mode, cascadePhases, actor: actorOf(req) });
}

/** Dry-run: shows impact (affected tasks, roles, validation) before committing. */
timeline.post('/projects/:projectId/timeline/preview', requireAccess('timeline', 'manage'), (req, res) => {
  const r = plan(req);
  res.json({ change: r.change, validation: r.validation, phases: r.phases, milestones: r.milestones });
});

timeline.post('/projects/:projectId/timeline/apply', requireAccess('timeline', 'manage'), (req, res) => {
  const r = plan(req);
  if (r.validation.errors.length && !req.body.force) throw new HttpError(422, 'Timeline validation failed', r.validation.errors.map((e) => e.message));
  const { repo, tenantId, projectId } = req.ctx;
  const change = commitDateChange(repo, r);
  emit('timeline.changed', { tenantId, projectId, entity: 'timelineChange', record: change, actor: actorOf(req) });
  res.json({ change, validation: r.validation });
});

timeline.post('/projects/:projectId/tasks/:id/acknowledge', (req, res) => {
  const { repo, role, user } = req.ctx;
  const t = repo.get('task', req.params.id);
  if (!t) throw new HttpError(404, 'Task not found');
  if (!(isFullVisibility(role) || t.ownerRole === role || t.assigneeId === user.id)) throw new HttpError(403, 'Only the task owner can acknowledge');
  const updated = repo.update('task', t.id, { sync: { ...(t.sync || {}), acknowledged: true, acknowledgedBy: user.name, acknowledgedAt: new Date().toISOString() } });
  res.json(updated);
});

timeline.post('/projects/:projectId/milestones', requireAccess('timeline', 'manage'), (req, res) => {
  const { name, phaseId, date } = req.body;
  if (!name || !phaseId || !date) throw new HttpError(400, 'name, phaseId and date are required');
  const ph = req.ctx.repo.get('phase', phaseId);
  if (!ph) throw new HttpError(404, 'Phase not found');
  const ms = req.ctx.repo.insert('milestone', { id: uid('ms'), name, phaseId, date });
  res.status(201).json(ms);
});

timeline.patch('/projects/:projectId/phases/:id/gates/:gateId', requireAccess('timeline', 'manage', GATE_ROLES), (req, res) => {
  const ph = req.ctx.repo.get('phase', req.params.id);
  if (!ph) throw new HttpError(404, 'Phase not found');
  const gates = ph.gates.map((g) => (g.id === req.params.gateId ? { ...g, met: !!req.body.met, by: req.user.name, at: new Date().toISOString() } : g));
  res.json(req.ctx.repo.update('phase', ph.id, { gates }));
});

timeline.post('/projects/:projectId/phases/:id/gates', requireAccess('timeline', 'manage', GATE_ROLES), (req, res) => {
  const ph = req.ctx.repo.get('phase', req.params.id);
  if (!ph || !req.body.label) throw new HttpError(400, 'phase and label required');
  res.json(req.ctx.repo.update('phase', ph.id, { gates: [...ph.gates, { id: uid('g'), label: req.body.label, met: false }] }));
});

/** Gate check + advance to next phase. Steering can override unmet gates with a justification. */
timeline.post('/projects/:projectId/phases/advance', requireAccess('timeline', 'manage', GATE_ROLES), (req, res) => {
  const { repo, project, tenantId, projectId, role } = req.ctx;
  const cur = repo.list('phase').find((p) => p.number === project.currentPhase);
  if (project.currentPhase >= 5) throw new HttpError(400, 'Project is already in the final phase');
  const unmet = cur.gates.filter((g) => !g.met);
  if (unmet.length && !(req.body.override && ['steering', 'platform_admin', 'enterprise_admin'].includes(role) && req.body.justification)) {
    throw new HttpError(422, 'Gate check failed - unmet criteria', unmet.map((g) => g.label));
  }
  const next = repo.list('phase').find((p) => p.number === project.currentPhase + 1);
  repo.update('phase', cur.id, { status: 'Completed', completedAt: new Date().toISOString(), gateOverride: unmet.length ? { by: req.user.name, justification: req.body.justification } : null });
  repo.update('phase', next.id, { status: 'Active' });
  const updated = db.update('project', project.id, { currentPhase: next.number });
  emit('phase.advanced', { tenantId, projectId, entity: 'project', record: updated, actor: actorOf(req), data: { projectId, from: cur.number, to: next.number, overridden: unmet.length > 0, unmetGates: unmet.map((g) => g.label) } });
  res.json(updated);
});
