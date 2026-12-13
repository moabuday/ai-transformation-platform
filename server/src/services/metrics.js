// Analytics engine: readiness, assessment completion, usage/tokens, live KPI computation, ROI.
// Every function receives a scoped repo (tenant + project) so data never crosses boundaries.
import { DIMENSIONS } from '../config/assessments.js';
import { ENTITIES } from '../config/entities.js';
import { db, uid } from '../db/store.js';
import { addDays, today, diffDays } from './timeline.js';

const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const sum = (arr, fn = (x) => x) => arr.reduce((s, x) => s + (Number(fn(x)) || 0), 0);
const avg = (arr) => (arr.length ? sum(arr) / arr.length : null);
const d10 = (s) => (s || '').slice(0, 10);

export function dateOf(entityKey, rec) {
  const field = ENTITIES[entityKey]?.dateField;
  return d10((field && rec[field]) || rec.createdAt);
}
const statusDate = (rec) => d10(rec.statusChangedAt || rec.createdAt);
const upTo = (asOf) => (s) => !asOf || s <= asOf;

// Business units & tech stacks are tenant-level (not project-scoped).
const tenantBus = (repo) => db.where('businessUnit', (b) => b.tenantId === repo.tenantId);

// ---------- People / targeting ----------
export function projectUsers(project) {
  return db.where('user', (u) => u.tenantId === project.tenantId && (u.allProjects || (u.projectIds || []).includes(project.id)));
}

export function resolveTargets(assignment, users, communities) {
  const t = assignment.targets || {};
  const commMembers = new Set(communities.filter((c) => (t.communityIds || []).includes(c.id)).flatMap((c) => c.memberIds || []));
  return users.filter((u) =>
    (t.userIds || []).includes(u.id) || (t.roles || []).includes(u.role) || (t.buIds || []).includes(u.buId) || commMembers.has(u.id),
  ).map((u) => u.id);
}

// ---------- Readiness ----------
export function readiness(repo, { asOf, baselineOnly = false } = {}) {
  const assignments = repo.list('assessmentAssignment');
  const baselineIds = new Set(assignments.filter((a) => a.isBaseline).map((a) => a.id));
  let responses = repo.list('assessmentResponse', (r) => upTo(asOf)(d10(r.submittedAt)));
  if (baselineOnly) responses = responses.filter((r) => baselineIds.has(r.assignmentId));
  else {
    // latest response per user
    const latest = new Map();
    for (const r of responses.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))) latest.set(r.userId, r);
    responses = [...latest.values()];
  }
  const dims = {};
  for (const d of DIMENSIONS) {
    const vals = responses.map((r) => r.dimensionScores?.[d.key]).filter((v) => v != null);
    dims[d.key] = round(avg(vals));
  }
  const group = (keyFn) => {
    const m = {};
    for (const r of responses) {
      const k = keyFn(r) || 'unassigned';
      (m[k] ||= []).push(r.overall);
    }
    return Object.entries(m).map(([key, v]) => ({ key, overall: round(avg(v)), n: v.length }));
  };
  return {
    overall: round(avg(responses.map((r) => r.overall).filter((v) => v != null))),
    dimensions: dims,
    responses: responses.length,
    byBu: group((r) => r.buId),
    byGroup: group((r) => r.stakeholderGroup),
  };
}

export function assessmentCompletion(repo, project) {
  const users = projectUsers(project);
  const communities = repo.list('community');
  const responses = repo.list('assessmentResponse');
  const rows = repo.list('assessmentAssignment').map((a) => {
    const targetIds = resolveTargets(a, users, communities);
    const responded = new Set(responses.filter((r) => r.assignmentId === a.id).map((r) => r.userId));
    const done = targetIds.filter((id) => responded.has(id)).length;
    return { assignmentId: a.id, title: a.title, templateId: a.templateId, dueDate: a.dueDate, isBaseline: !!a.isBaseline, targeted: targetIds.length, completed: done, rate: targetIds.length ? round((done / targetIds.length) * 100) : 0 };
  });
  const targeted = sum(rows, (r) => r.targeted);
  const completed = sum(rows, (r) => r.completed);
  return { assignments: rows, targeted, completed, rate: targeted ? round((completed / targeted) * 100) : 0 };
}

// ---------- Usage / tokens ----------
export function usageSummary(repo, { from, to } = {}) {
  const end = to || today();
  const start = from || addDays(end, -180);
  const recs = repo.list('usageRecord', (r) => r.date >= start && r.date <= end);
  const bus = Object.fromEntries(tenantBus(repo).map((b) => [b.id, b.name]));
  const stacks = Object.fromEntries(db.where('techStack', (t) => t.tenantId === repo.tenantId).map((t) => [t.id, t.name]));
  const agg = (keyFn, labelFn = (k) => k) => {
    const m = new Map();
    for (const r of recs) {
      const k = keyFn(r) || 'Unassigned';
      const e = m.get(k) || { key: k, label: labelFn(k), inputTokens: 0, outputTokens: 0, totalTokens: 0, cost: 0, credits: 0, records: 0 };
      e.inputTokens += r.inputTokens || 0;
      e.outputTokens += r.outputTokens || 0;
      e.totalTokens += (r.inputTokens || 0) + (r.outputTokens || 0);
      e.cost += r.cost || 0;
      e.credits += r.credits || 0;
      e.records += 1;
      m.set(k, e);
    }
    return [...m.values()].map((e) => ({ ...e, cost: round(e.cost, 2) })).sort((a, b) => b.totalTokens - a.totalTokens);
  };
  const months = {};
  const models = new Set();
  for (const r of recs) {
    const mo = r.date.slice(0, 7);
    months[mo] ||= { month: mo, inputTokens: 0, outputTokens: 0, cost: 0 };
    const tot = (r.inputTokens || 0) + (r.outputTokens || 0);
    months[mo][r.model] = (months[mo][r.model] || 0) + tot;
    months[mo].inputTokens += r.inputTokens || 0;
    months[mo].outputTokens += r.outputTokens || 0;
    months[mo].cost = round(months[mo].cost + (r.cost || 0), 2);
    models.add(r.model);
  }
  return {
    range: { from: start, to: end },
    totals: {
      inputTokens: sum(recs, (r) => r.inputTokens),
      outputTokens: sum(recs, (r) => r.outputTokens),
      totalTokens: sum(recs, (r) => (r.inputTokens || 0) + (r.outputTokens || 0)),
      cost: round(sum(recs, (r) => r.cost), 2),
      credits: sum(recs, (r) => r.credits),
    },
    byModel: agg((r) => r.model),
    byBu: agg((r) => r.buId, (k) => bus[k] || k),
    byWorkflow: agg((r) => r.workflow),
    byTechStack: agg((r) => r.techStackId, (k) => stacks[k] || k),
    monthly: Object.values(months).sort((a, b) => a.month.localeCompare(b.month)),
    models: [...models],
    utilization: utilization(repo, end),
  };
}

/** Active (30-day peak daily active) vs licensed seats, by tech stack and BU. */
export function utilization(repo, asOf = today()) {
  const from = addDays(asOf, -30);
  const recs = repo.list('usageRecord', (r) => r.date > from && r.date <= asOf);
  const licenses = repo.list('licenseAllocation', (l) => d10(l.createdAt) <= asOf);
  const stacks = db.where('techStack', (t) => t.tenantId === repo.tenantId);
  const bus = tenantBus(repo);
  const activeFor = (tsId, buId) => {
    const byDay = {};
    for (const r of recs) if (r.techStackId === tsId && (!buId || r.buId === buId)) byDay[r.date] = (byDay[r.date] || 0) + (r.activeUsers || 0);
    return Math.max(0, ...Object.values(byDay));
  };
  const rows = [];
  for (const ts of stacks) {
    const tsLic = licenses.filter((l) => l.techStackId === ts.id);
    if (!tsLic.length && !recs.some((r) => r.techStackId === ts.id)) continue;
    const perBu = bus.map((b) => {
      const licensed = sum(tsLic.filter((l) => l.buId === b.id), (l) => l.licensedSeats);
      const active = activeFor(ts.id, b.id);
      return { buId: b.id, bu: b.name, licensed, active: licensed ? Math.min(active, licensed) : active, rate: licensed ? round((Math.min(active, licensed) / licensed) * 100) : null };
    }).filter((x) => x.licensed || x.active);
    const licensed = sum(perBu, (x) => x.licensed);
    const active = sum(perBu, (x) => x.active);
    rows.push({ techStackId: ts.id, name: ts.name, licensed, active, rate: licensed ? round((active / licensed) * 100) : null, monthlyLicenseCost: round(sum(tsLic, (l) => (l.licensedSeats || 0) * (l.monthlyCostPerSeat || 0)), 0), perBu });
  }
  const licensed = sum(rows, (r) => r.licensed);
  const active = sum(rows, (r) => r.active);
  return { rows, licensed, active, rate: licensed ? round((active / licensed) * 100) : null };
}

// ---------- Metric catalog (powers live KPIs) ----------
export const METRIC_CATALOG = [
  { key: 'readiness.overall', source: 'assessment', label: 'Overall readiness score', unit: 'pts' },
  ...DIMENSIONS.map((d) => ({ key: `readiness.${d.key}`, source: 'assessment', label: `Readiness - ${d.label}`, unit: 'pts' })),
  { key: 'assessment.completionRate', source: 'assessment', label: 'Assessment completion rate', unit: '%' },
  { key: 'usage.activeUsers', source: 'telemetry', label: 'Active AI users (30d)', unit: 'users' },
  { key: 'usage.activeRate', source: 'telemetry', label: 'Active vs licensed seats', unit: '%' },
  { key: 'usage.monthlyTokens', source: 'telemetry', label: 'Tokens consumed (30d)', unit: 'tokens' },
  { key: 'usage.tokensPerActiveUser', source: 'telemetry', label: 'Tokens per active user (30d)', unit: 'tokens' },
  { key: 'usage.monthlyCost', source: 'telemetry', label: 'Token/consumption cost (30d)', unit: 'USD' },
  { key: 'log.quickWinsDelivered', source: 'log', label: 'Quick wins delivered', unit: 'count' },
  { key: 'log.agentsDeployed', source: 'log', label: 'Agents deployed', unit: 'count' },
  { key: 'log.hoursSavedPerMonth', source: 'log', label: 'Realized hours saved / month', unit: 'hrs' },
  { key: 'log.openIssues', source: 'log', label: 'Open issues', unit: 'count' },
  { key: 'log.criticalIssues', source: 'log', label: 'Open high/critical issues', unit: 'count' },
  { key: 'log.championSessions', source: 'log', label: 'Champion sessions (90d)', unit: 'count' },
  { key: 'log.trainedUsers', source: 'log', label: 'Users trained', unit: 'users' },
  { key: 'log.onboardedUsers', source: 'log', label: 'Users onboarded (scaling)', unit: 'users' },
  { key: 'log.pulseSentiment', source: 'log', label: 'Latest pulse sentiment', unit: 'pts' },
  { key: 'log.videosUploaded', source: 'log', label: 'Workflow videos uploaded', unit: 'count' },
];

function realizedHours(repo, asOf) {
  const qw = repo.list('quickWin', (q) => q.status === 'Delivered' && upTo(asOf)(statusDate(q)));
  const ag = repo.list('agentRequirement', (a) => a.status === 'Deployed' && upTo(asOf)(statusDate(a)));
  return sum(qw, (q) => q.estHoursSavedPerMonth) + 0.85 * sum(ag, (a) => a.expectedHoursSavedPerMonth);
}
function projectedHours(repo) {
  const qw = repo.list('quickWin', (q) => ['Delivered', 'In Progress', 'Prioritized'].includes(q.status));
  const ag = repo.list('agentRequirement', (a) => ['Deployed', 'In Build', 'Approved for Design', 'Prioritized'].includes(a.status));
  return sum(qw, (q) => q.estHoursSavedPerMonth) + 0.85 * sum(ag, (a) => a.expectedHoursSavedPerMonth);
}

export function computeMetric(repo, project, key, asOf = today()) {
  const [src, name] = key.split('.');
  if (src === 'readiness') {
    const r = readiness(repo, { asOf });
    return name === 'overall' ? r.overall : r.dimensions[name] ?? null;
  }
  if (key === 'assessment.completionRate') return assessmentCompletion(repo, project).rate;
  if (src === 'usage') {
    const from = addDays(asOf, -30);
    const recs = repo.list('usageRecord', (r) => r.date > from && r.date <= asOf);
    const u = utilization(repo, asOf);
    const tokens = sum(recs, (r) => (r.inputTokens || 0) + (r.outputTokens || 0));
    if (name === 'activeUsers') return u.active;
    if (name === 'activeRate') return u.rate;
    if (name === 'monthlyTokens') return tokens;
    if (name === 'tokensPerActiveUser') return u.active ? Math.round(tokens / u.active) : 0;
    if (name === 'monthlyCost') return round(sum(recs, (r) => r.cost), 2);
  }
  if (src === 'log') {
    switch (name) {
      case 'quickWinsDelivered': return repo.list('quickWin', (q) => q.status === 'Delivered' && upTo(asOf)(statusDate(q))).length;
      case 'agentsDeployed': return repo.list('agentRequirement', (a) => a.status === 'Deployed' && upTo(asOf)(statusDate(a))).length;
      case 'hoursSavedPerMonth': return round(realizedHours(repo, asOf), 0);
      case 'openIssues': return repo.list('issue', (i) => upTo(asOf)(d10(i.createdAt)) && !(['Resolved', 'Closed'].includes(i.status) && upTo(asOf)(statusDate(i)))).length;
      case 'criticalIssues': return repo.list('issue', (i) => ['High', 'Critical'].includes(i.severity) && upTo(asOf)(d10(i.createdAt)) && !(['Resolved', 'Closed'].includes(i.status) && upTo(asOf)(statusDate(i)))).length;
      case 'championSessions': return repo.list('championLog', (c) => c.date <= asOf && c.date > addDays(asOf, -90)).length;
      case 'trainedUsers': return sum(repo.list('enablementPlan', (e) => upTo(asOf)(d10(e.createdAt))), (e) => e.trainedUsers);
      case 'onboardedUsers': return sum(repo.list('scalingWave', (w) => upTo(asOf)(w.startDate || d10(w.createdAt))), (w) => w.onboardedUsers);
      case 'pulseSentiment': return repo.list('pulseCheck', (p) => p.date <= asOf).sort((a, b) => b.date.localeCompare(a.date))[0]?.sentiment ?? null;
      case 'videosUploaded': return repo.list('workflowVideo', (v) => upTo(asOf)(d10(v.createdAt))).length;
    }
  }
  return null;
}

// ---------- KPIs ----------
function kpiValueAt(repo, project, kpi, asOf) {
  if (kpi.sourceType === 'manual') {
    const r = repo.list('kpiReading', (x) => x.kpiId === kpi.id && x.date <= asOf).sort((a, b) => b.date.localeCompare(a.date))[0];
    return r ? r.value : null;
  }
  return kpi.sourceMetric ? computeMetric(repo, project, kpi.sourceMetric, asOf) : null;
}

export function kpiStatus(kpi, value, asOf = today()) {
  const base = Number(kpi.baseline ?? 0);
  const target = Number(kpi.target);
  if (value == null || !Number.isFinite(target)) return { status: 'no_data', progress: null, expected: null };
  const span = kpi.direction === 'decrease' ? base - target : target - base;
  const moved = kpi.direction === 'decrease' ? base - value : value - base;
  const progress = span === 0 ? 1 : moved / span;
  let expected = 1;
  if (kpi.targetDate) {
    const total = diffDays(d10(kpi.createdAt), kpi.targetDate);
    expected = total > 0 ? Math.min(1, Math.max(0.05, diffDays(d10(kpi.createdAt), asOf) / total)) : 1;
  }
  const warn = (kpi.warnThresholdPct ?? 70) / 100;
  let status = 'off_track';
  if (progress >= 1) status = 'achieved';
  else if (progress >= expected * warn) status = 'on_track';
  else if (progress >= expected * warn * 0.6) status = 'at_risk';
  return { status, progress: round(progress * 100), expected: round(expected * 100) };
}

export function monthEnds(n = 6, end = today()) {
  const pts = [];
  const d = new Date(end + 'T00:00:00Z');
  for (let i = n; i >= 1; i--) {
    const me = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i + 1, 0));
    pts.push(me.toISOString().slice(0, 10));
  }
  pts.push(end);
  return pts;
}

export function kpiBoard(repo, project) {
  const users = Object.fromEntries(projectUsers(project).map((u) => [u.id, u.name]));
  return repo.list('kpi').map((k) => {
    const value = kpiValueAt(repo, project, k, today());
    const st = kpiStatus(k, value);
    const series = monthEnds(6).filter((d) => d >= d10(k.createdAt).slice(0, 8) + '01').map((d) => ({ date: d, value: kpiValueAt(repo, project, k, d) }));
    return { ...k, ownerName: users[k.ownerId] || null, current: value, ...st, series };
  });
}

// ---------- Custom baselines ----------
const numOrNull = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

export function cleanBaselines(list) {
  return (Array.isArray(list) ? list : []).slice(0, 50).flatMap((m) => {
    const label = String(m?.label || '').trim().slice(0, 80);
    if (!label) return [];
    return [{
      id: m.id || uid('bl'), label, unit: String(m.unit || '').slice(0, 20), direction: m.direction === 'up' ? 'up' : 'down',
      baseline: numOrNull(m.baseline) ?? 0, current: numOrNull(m.current), target: numOrNull(m.target),
      valuePerUnit: numOrNull(m.valuePerUnit) ?? 0, kpiId: m.kpiId || null,
    }];
  });
}

/** Custom metrics: current value (a linked KPI wins over the typed one), improvement and monthly value. */
export function customBaselines(repo, project) {
  return (project.baseline?.custom || []).map((m) => {
    const kpi = m.kpiId ? repo.get('kpi', m.kpiId) : null;
    const current = (kpi ? kpiValueAt(repo, project, kpi, today()) : null) ?? m.current;
    const sign = m.direction === 'up' ? 1 : -1;
    const improvement = current == null ? null : round((current - m.baseline) * sign, 2);
    const span = m.target == null ? 0 : (m.target - m.baseline) * sign;
    return { ...m, current, kpiName: kpi?.name || null, improvement, progress: improvement != null && span > 0 ? round((improvement / span) * 100) : null, monthlyValue: round((improvement || 0) * (m.valuePerUnit || 0), 0) };
  });
}

// ---------- ROI ----------
function aiSpendMonthly(repo, asOf) {
  const lic = repo.list('licenseAllocation', (l) => d10(l.createdAt) <= asOf);
  const licenseCost = sum(lic, (l) => (l.licensedSeats || 0) * (l.monthlyCostPerSeat || 0));
  const from = addDays(asOf, -30);
  const tokenCost = sum(repo.list('usageRecord', (r) => r.date > from && r.date <= asOf), (r) => r.cost);
  return { licenseCost: round(licenseCost, 0), tokenCost: round(tokenCost, 0), total: round(licenseCost + tokenCost, 0) };
}

function roiPoint(repo, project, asOf, hours) {
  const b = project.baseline || {};
  const rate = b.hourlyRate || 60;
  const spend = aiSpendMonthly(repo, asOf);
  const effort = Math.max(0, (b.effortHoursPerMonth || 0) - hours);
  const reduction = b.effortHoursPerMonth ? Math.min(0.7, (hours / b.effortHoursPerMonth) * 0.9) : 0;
  const grossValue = hours * rate;
  const net = grossValue - spend.total;
  return {
    date: asOf,
    readinessScore: readiness(repo, { asOf }).overall,
    hoursSavedPerMonth: round(hours, 0),
    effortHoursPerMonth: round(effort, 0),
    cycleTimeHours: round((b.cycleTimeHours || 0) * (1 - reduction), 1),
    processSpendPerMonth: round((b.spendPerMonth || 0) - grossValue + spend.total, 0),
    aiSpend: spend,
    grossValuePerMonth: round(grossValue, 0),
    netValuePerMonth: round(net, 0),
  };
}

export function roiReport(repo, project) {
  const b = project.baseline || {};
  const asOf = today();
  const current = roiPoint(repo, project, asOf, realizedHours(repo, asOf));
  const projected = roiPoint(repo, project, asOf, projectedHours(repo));
  const investment = b.investment || 0;
  const annualNet = current.netValuePerMonth * 12;
  const projectedAnnualNet = projected.netValuePerMonth * 12;
  const series = monthEnds(8).map((d) => roiPoint(repo, project, d, realizedHours(repo, d)));
  let cumulative = 0;
  for (const p of series) { cumulative += Math.max(0, p.netValuePerMonth); p.cumulativeNetValue = round(cumulative, 0); }
  const baselineReadiness = readiness(repo, { baselineOnly: true }).overall ?? b.readinessScore ?? null;
  const items = customBaselines(repo, project);
  return {
    custom: { items, monthlyValue: round(items.reduce((s, m) => s + m.monthlyValue, 0), 0) },
    baseline: { ...b, readinessScore: baselineReadiness, capturedAt: b.capturedAt },
    current,
    projected,
    investment,
    realized: {
      annualNetValue: round(annualNet, 0),
      roiPct: investment ? round(((annualNet - investment) / investment) * 100, 0) : null,
      paybackMonths: current.netValuePerMonth > 0 ? round(investment / current.netValuePerMonth, 1) : null,
      cumulativeNetValue: series.at(-1)?.cumulativeNetValue ?? 0,
    },
    projectedSummary: {
      annualNetValue: round(projectedAnnualNet, 0),
      roiPct: investment ? round(((projectedAnnualNet - investment) / investment) * 100, 0) : null,
      paybackMonths: projected.netValuePerMonth > 0 ? round(investment / projected.netValuePerMonth, 1) : null,
    },
    series,
  };
}
