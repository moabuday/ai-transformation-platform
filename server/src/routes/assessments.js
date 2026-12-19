import { Router } from 'express';
import { db, uid, nowIso } from '../db/store.js';
import { isFullVisibility } from '../config/roles.js';
import { DIMENSIONS, QUESTION_BANK, stakeholderGroupForRole } from '../config/assessments.js';
import { HttpError, projectParam, requireAccess, actorOf } from '../middleware/context.js';
import { emit } from '../services/events.js';
import { projectUsers, resolveTargets, readiness, assessmentCompletion } from '../services/metrics.js';
import { featureOn } from '../services/features.js';
import { usersById, groupMembers, provision } from '../services/directory.js';
import { canSetup } from './directory.js';

export const assessments = Router();
assessments.param('projectId', projectParam);

const bankById = Object.fromEntries(QUESTION_BANK.map((q) => [q.id, q]));

function templatesFor(ctx) {
  return db.where('assessmentTemplate', (t) => t.tenantId === null || (t.tenantId === ctx.tenantId && (!t.projectId || t.projectId === ctx.projectId)));
}
export function expandTemplate(t) {
  const questions = [
    ...t.questionIds.map((id) => bankById[id]).filter(Boolean),
    ...(t.customQuestions || []).map((q) => ({ ...q, custom: true })),
  ];
  return { ...t, questions };
}

assessments.get('/projects/:projectId/assessment-templates', (req, res) => {
  res.json(templatesFor(req.ctx).map(expandTemplate));
});

/** Custom Assessment Builder: combine stakeholder types / dimensions / bank questions + custom questions. */
assessments.post('/projects/:projectId/assessment-templates', requireAccess('assessments', 'manage'), (req, res) => {
  const { name, description, dimensions = [], stakeholderGroups = [], questionIds = [], customQuestions = [], baseTemplateIds = [], tenantWide = false } = req.body;
  if (!name) throw new HttpError(400, 'name is required');
  const fromBase = templatesFor(req.ctx).filter((t) => baseTemplateIds.includes(t.id)).flatMap((t) => t.questionIds);
  let ids = [...new Set([...fromBase, ...questionIds])].filter((id) => bankById[id]);
  if (dimensions.length) ids = ids.filter((id) => dimensions.includes(bankById[id].dimension));
  const custom = customQuestions.filter((q) => q.text && DIMENSIONS.some((d) => d.key === q.dimension)).map((q) => ({ id: uid('cq'), dimension: q.dimension, text: q.text }));
  if (!ids.length && !custom.length) throw new HttpError(422, 'Template must contain at least one question');
  const t = db.insert('assessmentTemplate', {
    id: uid('tpl'), tenantId: req.ctx.tenantId, projectId: tenantWide ? null : req.ctx.projectId, kind: 'custom', name, description: description || '',
    dimensions: dimensions.length ? dimensions : [...new Set([...ids.map((i) => bankById[i].dimension), ...custom.map((c) => c.dimension)])],
    stakeholderGroups, baseTemplateIds, questionIds: ids, customQuestions: custom, createdBy: req.user.id, createdByName: req.user.name,
  });
  emit('assessmentTemplate.created', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'assessmentTemplate', record: t, actor: actorOf(req) });
  res.status(201).json(expandTemplate(t));
});

assessments.get('/projects/:projectId/assessment-assignments', (req, res) => {
  const completion = assessmentCompletion(req.ctx.repo, req.ctx.project);
  const tpl = Object.fromEntries(templatesFor(req.ctx).map((t) => [t.id, t.name]));
  res.json(req.ctx.repo.list('assessmentAssignment').map((a) => ({ ...a, templateName: tpl[a.templateId], ...completion.assignments.find((c) => c.assignmentId === a.id) })));
});

/**
 * Assign one or more templates to specific users, roles, BUs and/or communities.
 * Body: { templateIds: [...] } (or legacy { templateId }) - one assignment is created per template.
 */
/**
 * People picked from the company directory (Entra ID): single people and whole groups, read at assignment time.
 * Those already in the project are targeted. With Enterprise Setup rights, the rest are added to the platform
 * (SSO default role) and to this project; otherwise they are reported as not added.
 */
async function directoryTargets(req, targets) {
  const entraUserIds = Array.isArray(targets.entraUserIds) ? targets.entraUserIds : [];
  const groups = (Array.isArray(targets.entraGroups) ? targets.entraGroups : []).filter((g) => g?.id).slice(0, 20);
  if (!entraUserIds.length && !groups.length) return { userIds: [], groups: [], notAdded: [] };
  const t = db.get('tenant', req.ctx.tenantId);
  if (!featureOn(t.id, 'sso')) throw new HttpError(403, 'Identity & SSO is not switched on for this organization');
  const people = new Map();
  for (const p of await usersById(t, entraUserIds)) people.set(p.id, p);
  const groupInfo = [];
  for (const g of groups) {
    const m = await groupMembers(t, g.id);
    for (const p of m.users) people.set(p.id, p);
    groupInfo.push({ id: g.id, name: String(g.name || 'Group').slice(0, 200), memberCount: m.users.length });
  }
  const inProject = new Map(projectUsers(req.ctx.project).map((u) => [(u.email || '').toLowerCase(), u]));
  const ids = [];
  const missing = [];
  for (const p of people.values()) {
    const u = inProject.get(p.email);
    if (u) ids.push(u.id); else missing.push(p);
  }
  let notAdded = [];
  if (missing.length && canSetup(req.user, t.id)) {
    const role = t.sso?.defaultRole || 'end_user';
    const r = provision(t, missing, { role, allProjects: isFullVisibility(role) }, [req.ctx.projectId]);
    for (const rec of r.created) emit('user.created', { tenantId: t.id, entity: 'users', record: rec, actor: actorOf(req) });
    ids.push(...r.created.map((u) => u.id), ...r.existing.map((u) => u.id));
    notAdded = r.skipped;
  } else {
    notAdded = missing.map((p) => ({ email: p.email, reason: 'Not a user of this project yet' }));
  }
  return { userIds: ids, groups: groupInfo, notAdded };
}

assessments.post('/projects/:projectId/assessment-assignments', requireAccess('assessments', 'manage'), async (req, res, next) => {
  try {
    const { templateId, templateIds, title, dueDate, targets = {}, isBaseline = false } = req.body;
    const ids = [...new Set((Array.isArray(templateIds) && templateIds.length ? templateIds : [templateId]).filter(Boolean))];
    if (!ids.length) throw new HttpError(400, 'Select at least one assessment template');
    const available = templatesFor(req.ctx);
    const tpls = ids.map((id) => available.find((t) => t.id === id));
    if (tpls.some((t) => !t)) throw new HttpError(404, 'Template not found');
    const fromDirectory = await directoryTargets(req, targets);
    const cleanTargets = {
      userIds: [...new Set([...(targets.userIds || []), ...fromDirectory.userIds])], roles: targets.roles || [], buIds: targets.buIds || [], communityIds: targets.communityIds || [],
      ...(fromDirectory.groups.length ? { entraGroups: fromDirectory.groups } : {}),
    };
    if (!['userIds', 'roles', 'buIds', 'communityIds'].some((k) => cleanTargets[k].length)) {
      throw new HttpError(400, fromDirectory.notAdded.length ? 'None of the people you picked from the directory are users of this project yet. Ask an Enterprise Admin to add them.' : 'Choose at least one target (role, business unit, community, user or directory group)');
    }
    const users = projectUsers(req.ctx.project);
    const communities = req.ctx.repo.list('community');
    const created = tpls.map((tpl) => {
      const a = req.ctx.repo.insert('assessmentAssignment', {
        id: uid('asg'), templateId: tpl.id, title: title ? (tpls.length > 1 ? `${title} – ${tpl.name}` : title) : tpl.name, dueDate: dueDate || null, isBaseline: !!isBaseline,
        targets: cleanTargets, assignedBy: req.user.id, assignedByName: req.user.name, status: 'Open',
      });
      const recipients = resolveTargets(a, users, communities).map((id) => users.find((u) => u.id === id)).map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role }));
      emit('assessment.assigned', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'assessmentAssignment', record: a, actor: actorOf(req), data: { ...a, templateName: tpl.name, recipients } });
      return { ...a, recipientCount: recipients.length };
    });
    res.status(201).json({ ...created[0], assignments: created, assignmentCount: created.length, recipientCount: created[0].recipientCount, notAdded: fromDirectory.notAdded });
  } catch (e) { next(e); }
});

/** Assessments assigned to the current user. */
assessments.get('/projects/:projectId/assessments/mine', (req, res) => {
  const { repo, project, user } = req.ctx;
  const users = projectUsers(project);
  const comms = repo.list('community');
  const tpls = Object.fromEntries(templatesFor(req.ctx).map((t) => [t.id, t]));
  const mine = repo.list('assessmentAssignment').filter((a) => resolveTargets(a, users, comms).includes(user.id));
  res.json(mine.map((a) => {
    const resp = repo.list('assessmentResponse', (r) => r.assignmentId === a.id && r.userId === user.id)[0];
    return { ...a, template: tpls[a.templateId] ? expandTemplate(tpls[a.templateId]) : null, response: resp || null };
  }));
});

assessments.post('/projects/:projectId/assessment-assignments/:id/responses', (req, res) => {
  const { repo, project, user } = req.ctx;
  const a = repo.get('assessmentAssignment', req.params.id);
  if (!a) throw new HttpError(404, 'Assignment not found');
  if (!resolveTargets(a, projectUsers(project), repo.list('community')).includes(user.id)) throw new HttpError(403, 'This assessment is not assigned to you');
  if (repo.list('assessmentResponse', (r) => r.assignmentId === a.id && r.userId === user.id).length) throw new HttpError(409, 'Already submitted');
  const tpl = expandTemplate(templatesFor(req.ctx).find((t) => t.id === a.templateId));
  const answers = req.body.answers || {};
  const missing = tpl.questions.filter((q) => ![1, 2, 3, 4, 5].includes(Number(answers[q.id])));
  if (missing.length) throw new HttpError(422, `Please answer all ${tpl.questions.length} questions (1-5)`, missing.map((q) => q.text));
  const byDim = {};
  for (const q of tpl.questions) (byDim[q.dimension] ||= []).push(Number(answers[q.id]));
  const dimensionScores = Object.fromEntries(Object.entries(byDim).map(([d, v]) => [d, Math.round(((v.reduce((s, x) => s + x, 0) / v.length - 1) / 4) * 1000) / 10]));
  const dv = Object.values(dimensionScores);
  const r = repo.insert('assessmentResponse', {
    id: uid('rsp'), assignmentId: a.id, templateId: a.templateId, userId: user.id, buId: user.buId,
    stakeholderGroup: user.isBuHead ? 'bu_head' : stakeholderGroupForRole(user.role),
    answers: Object.fromEntries(tpl.questions.map((q) => [q.id, Number(answers[q.id])])), comments: req.body.comments || '',
    dimensionScores, overall: Math.round((dv.reduce((s, x) => s + x, 0) / dv.length) * 10) / 10, submittedAt: nowIso(),
  });
  emit('assessment.submitted', { tenantId: req.ctx.tenantId, projectId: req.ctx.projectId, entity: 'assessmentResponse', record: { ...r, answers: undefined }, actor: actorOf(req) });
  res.status(201).json(r);
});

assessments.get('/projects/:projectId/assessments/results', (req, res) => {
  const { repo, project, role } = req.ctx;
  if (!isFullVisibility(role)) {
    const own = repo.list('assessmentResponse', (r) => r.userId === req.user.id);
    return res.json({ scope: 'self', responses: own });
  }
  const bus = Object.fromEntries(db.where('businessUnit', (b) => b.tenantId === project.tenantId).map((b) => [b.id, b.name]));
  const current = readiness(repo);
  const baseline = readiness(repo, { baselineOnly: true });
  current.byBu = current.byBu.map((x) => ({ ...x, label: bus[x.key] || x.key }));
  res.json({ scope: 'project', current, baseline, completion: assessmentCompletion(repo, project), dimensions: DIMENSIONS });
});
