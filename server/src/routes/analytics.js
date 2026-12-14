import { Router } from 'express';
import { db, scoped } from '../db/store.js';
import { ROLES, isFullVisibility } from '../config/roles.js';
import { HttpError, projectParam, requireModule, canAccessProject } from '../middleware/context.js';
import { readiness, assessmentCompletion, usageSummary, kpiBoard, roiReport, projectUsers, resolveTargets, utilization } from '../services/metrics.js';
import { today, addDays } from '../services/timeline.js';
import { canView, roleLabel } from '../services/access.js';
import { featureOn } from '../services/features.js';

export const analytics = Router();
analytics.param('projectId', projectParam);

const countBy = (arr, key) => arr.reduce((m, x) => ((m[x[key] || 'Unknown'] = (m[x[key] || 'Unknown'] || 0) + 1), m), {});

/** Role-filtered status dashboard. Only sections the role may see are computed & returned. */
analytics.get('/projects/:projectId/dashboard', (req, res) => {
  const { repo, project, role, phase, user } = req.ctx;
  const full = isFullVisibility(role);
  const can = (m) => canView(project.tenantId, req.ctx.permRole, m, phase);
  const t0 = today();
  const out = { generatedAt: new Date().toISOString(), phase, role, sections: [] };
  const users = projectUsers(project);
  const on = (feature) => featureOn(project.tenantId, feature);

  // My work (everyone)
  const comms = repo.list('community');
  const myTasks = on('timeline') ? repo.list('task', (t) => t.status !== 'Done' && (t.assigneeId === user.id || t.ownerRole === role)) : [];
  const pendingAssess = (on('assessments') ? repo.list('assessmentAssignment') : []).filter((a) => resolveTargets(a, users, comms).includes(user.id) && !repo.list('assessmentResponse', (r) => r.assignmentId === a.id && r.userId === user.id).length);
  out.my = {
    openTasks: myTasks.length,
    overdueTasks: myTasks.filter((t) => t.dueDate < t0).length,
    flaggedTasks: myTasks.filter((t) => t.sync && !t.sync.acknowledged).length,
    pendingAssessments: pendingAssess.map((a) => ({ id: a.id, title: a.title, dueDate: a.dueDate })),
    myIssues: on('adoption') ? repo.list('issue', (i) => i.createdBy === user.id && !['Resolved', 'Closed'].includes(i.status)).length : 0,
    nextTasks: myTasks.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5).map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate, status: t.status, flagged: !!t.sync && !t.sync.acknowledged })),
  };

  if (full) {
    const memberIds = new Set(comms.flatMap((c) => c.memberIds || []));
    const bus = db.where('businessUnit', (b) => b.tenantId === project.tenantId);
    out.onboarding = {
      businessUnits: bus.length,
      projectBUs: (project.buIds || []).length,
      communities: comms.length,
      communityMembers: memberIds.size,
      projectUsers: users.length,
      coveragePct: users.length ? Math.round((users.filter((u) => memberIds.has(u.id)).length / users.length) * 100) : 0,
      usersByRole: Object.entries(countBy(users, 'role')).map(([k, v]) => ({ role: k, label: roleLabel(project.tenantId, k), count: v })),
      techStacks: db.where('techStack', (t) => t.tenantId === project.tenantId).length,
      communityList: comms.map((c) => ({ name: c.name, type: c.type, members: (c.memberIds || []).length })),
    };
    out.sections.push('onboarding');
  }

  // Timeline health (role-filtered tasks)
  if (on('timeline')) {
  const phases = repo.list('phase').sort((a, b) => a.number - b.number);
  const tasks = full ? repo.list('task') : repo.list('task', (t) => t.ownerRole === role || t.assigneeId === user.id);
  out.timeline = {
    phases: phases.map((p) => ({ number: p.number, status: p.status, startDate: p.startDate, endDate: p.endDate, gatesMet: p.gates.filter((g) => g.met).length, gatesTotal: p.gates.length })),
    total: tasks.length,
    done: tasks.filter((t) => t.status === 'Done').length,
    inProgress: tasks.filter((t) => t.status === 'In Progress').length,
    blocked: tasks.filter((t) => t.status === 'Blocked').length,
    overdue: tasks.filter((t) => t.status !== 'Done' && t.dueDate < t0).length,
    flagged: tasks.filter((t) => t.sync && !t.sync.acknowledged).length,
    recentChanges: repo.list('timelineChange').sort((a, b) => b.changedAt.localeCompare(a.changedAt)).slice(0, 4).map((c) => ({ id: c.id, summary: c.summary, affectedTaskCount: c.affectedTaskCount, changedAt: c.changedAt, by: c.changedBy?.name })),
  };
  out.timeline.healthPct = out.timeline.total ? Math.round(((out.timeline.total - out.timeline.overdue - out.timeline.blocked - out.timeline.flagged) / out.timeline.total) * 100) : 100;
  out.sections.push('timeline');
  }

  if (full && on('assessments')) {
    const cur = readiness(repo);
    const base = readiness(repo, { baselineOnly: true });
    out.readiness = { current: cur.overall, baseline: base.overall, dimensions: cur.dimensions, baselineDimensions: base.dimensions, completion: assessmentCompletion(repo, project), responses: cur.responses };
    out.sections.push('readiness');
  }

  if (can('pipeline') || can('videos')) {
    const vids = on('videos') ? repo.list('workflowVideo') : [];
    const qw = on('pipeline') ? repo.list('quickWin') : [];
    const ag = on('pipeline') ? repo.list('agentRequirement') : [];
    out.pipeline = {
      videos: vids.length,
      videosByStatus: countBy(vids, 'status'),
      quickWins: qw.length,
      quickWinsByStatus: countBy(qw, 'status'),
      agents: ag.length,
      agentsByStatus: countBy(ag, 'status'),
      agentsByPlatform: countBy(ag, 'targetPlatform'),
      baselineHoursInVideos: Math.round(vids.reduce((s, v) => s + ((v.baselineMinutes || 0) * (v.occurrencesPerMonth || 0)) / 60, 0)),
    };
    out.sections.push('pipeline');
  }

  if (can('roi')) {
    const r = roiReport(repo, project);
    out.roi = { baseline: r.baseline, current: r.current, projected: r.projected, realized: r.realized, projectedSummary: r.projectedSummary, investment: r.investment, custom: r.custom, series: r.series.map((p) => ({ date: p.date, netValuePerMonth: p.netValuePerMonth, cumulativeNetValue: p.cumulativeNetValue })) };
    out.sections.push('roi');
  }

  if (can('kpis')) {
    const k = kpiBoard(repo, project);
    out.kpis = { counts: countBy(k, 'status'), items: k.map((x) => ({ id: x.id, name: x.name, unit: x.unit, current: x.current, target: x.target, baseline: x.baseline, status: x.status, progress: x.progress, series: x.series })) };
    out.sections.push('kpis');
  }

  if (can('usage')) {
    const u = usageSummary(repo, { from: addDays(t0, -30), to: t0 });
    const u6 = usageSummary(repo, { from: addDays(t0, -180), to: t0 });
    out.usage = { totals30d: u.totals, byModel30d: u.byModel.slice(0, 6), utilization: u.utilization, monthly: u6.monthly, models: u6.models };
    out.sections.push('usage');
  }

  if (can('adoption')) {
    const issues = repo.list('issue', (i) => !['Resolved', 'Closed'].includes(i.status));
    const visibleIssues = full || role !== 'end_user' ? issues : issues.filter((i) => i.createdBy === user.id);
    const cohorts = repo.list('pilotCohort');
    const waves = repo.list('scalingWave');
    out.adoption = {
      openIssues: visibleIssues.length,
      issuesBySeverity: countBy(visibleIssues, 'severity'),
      issuesByCategory: countBy(visibleIssues, 'category'),
      cohortsActive: cohorts.filter((c) => c.status === 'Active').length,
      cohortAdoptionPct: cohorts.length ? Math.round((cohorts.reduce((s, c) => s + (c.activeParticipants || 0), 0) / Math.max(1, cohorts.reduce((s, c) => s + (c.participants || 0), 0))) * 100) : null,
      championSessions90d: repo.list('championLog', (c) => c.date > addDays(t0, -90)).length,
      onboardedUsers: waves.reduce((s, w) => s + (w.onboardedUsers || 0), 0),
      targetUsers: waves.reduce((s, w) => s + (w.targetUsers || 0), 0),
    };
    out.sections.push('adoption');
  }
  res.json(out);
});

/** Enterprise portfolio view across all projects in a tenant (full-visibility roles). */
analytics.get('/tenants/:tenantId/portfolio', (req, res) => {
  const u = req.user;
  if (!ROLES[u.role].crossTenant && u.tenantId !== req.params.tenantId) throw new HttpError(403, 'Cross-tenant access denied');
  if (!isFullVisibility(u.role)) throw new HttpError(403, 'Portfolio view requires Steering, Transformation Lead, Change Manager or Admin');
  const projects = db.where('project', (p) => p.tenantId === req.params.tenantId && canAccessProject(u, p));
  res.json(projects.map((p) => {
    const repo = scoped({ tenantId: p.tenantId, projectId: p.id });
    const r = roiReport(repo, p);
    const tasks = repo.list('task');
    const t0 = today();
    const u30 = usageSummary(repo, { from: addDays(t0, -30), to: t0 });
    const row = {
      id: p.id, name: p.name, currentPhase: p.currentPhase, status: p.status,
      readiness: readiness(repo).overall, baselineReadiness: r.baseline.readinessScore,
      netValuePerMonth: r.current.netValuePerMonth, roiPct: r.realized.roiPct,
      tokens30d: u30.totals.totalTokens, cost30d: u30.totals.cost, utilizationRate: utilization(repo).rate,
      overdueTasks: tasks.filter((t) => t.status !== 'Done' && t.dueDate < t0).length,
      flaggedTasks: tasks.filter((t) => t.sync && !t.sync.acknowledged).length,
      openIssues: repo.list('issue', (i) => !['Resolved', 'Closed'].includes(i.status)).length,
    };
    // Figures from features the enterprise does not have are left out.
    const needs = { assessments: ['readiness', 'baselineReadiness'], roi: ['netValuePerMonth', 'roiPct'], usage: ['tokens30d', 'cost30d', 'utilizationRate'], timeline: ['overdueTasks', 'flaggedTasks'], adoption: ['openIssues'] };
    for (const [feature, keys] of Object.entries(needs)) if (!featureOn(p.tenantId, feature)) for (const k of keys) delete row[k];
    return row;
  }));
});

analytics.get('/projects/:projectId/roi', requireModule('roi'), (req, res) => {
  res.json(roiReport(req.ctx.repo, req.ctx.project));
});

analytics.get('/projects/:projectId/kpis/board', requireModule('kpis'), (req, res) => {
  res.json(kpiBoard(req.ctx.repo, req.ctx.project));
});

analytics.get('/projects/:projectId/usage', requireModule('usage'), (req, res) => {
  const { from, to, buId, model } = req.query;
  const base = req.ctx.repo;
  // optional filters applied through a filtered view of the scoped repo
  const repo = (buId || model) ? { ...base, list: (name, pred = () => true) => base.list(name, (r) => pred(r) && (name !== 'usageRecord' || ((!buId || r.buId === buId) && (!model || r.model === model)))) } : base;
  res.json(usageSummary(repo, { from, to }));
});
