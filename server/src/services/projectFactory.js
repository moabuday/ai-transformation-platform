// Creates a project with its 5-phase journey, default gates, milestones and starter tasks.
import { db, uid } from '../db/store.js';
import { PHASES } from '../config/roles.js';
import { addDays } from './timeline.js';

const STARTER = {
  1: { milestones: ['Steering kickoff', 'Baseline readiness complete'], tasks: [
    ['Charter Steering Committee & cadence', 'transformation_lead', 0, 7, 0],
    ['Onboard business units & communities', 'change_manager', 3, 14, 0],
    ['Configure AI tech stack & licenses', 'architect', 3, 18, 0],
    ['Launch baseline readiness assessment', 'change_manager', 10, 21, 1],
    ['Capture baseline process metrics', 'transformation_lead', 14, 28, 1],
    ['Recruit AI Champions per BU', 'change_manager', 10, 28, 1],
  ] },
  2: { milestones: ['Video collection complete', 'Recommendations reviewed'], tasks: [
    ['Record & upload priority workflow videos', 'champion', 0, 21, 0],
    ['Identify Copilot quick wins', 'champion', 7, 28, 0],
    ['Draft agent requirements', 'architect', 14, 35, 1],
    ['Prioritize backlog with Steering', 'transformation_lead', 30, 40, 1],
  ] },
  3: { milestones: ['Design approval', 'Rollout readiness'], tasks: [
    ['Produce solution/agent design specs', 'architect', 0, 21, 0],
    ['Complete GRC & security sign-offs', 'architect', 14, 35, 0],
    ['Define KPIs, targets & owners', 'transformation_lead', 0, 14, 0],
    ['Build BU enablement plans', 'change_manager', 10, 35, 1],
    ['Steering go/no-go for pilot', 'steering', 35, 42, 1],
  ] },
  4: { milestones: ['Pilot complete', 'Wave 1 scaled'], tasks: [
    ['Launch pilot cohorts', 'change_manager', 0, 10, 0],
    ['Run champion office hours', 'champion', 5, 60, 0],
    ['Triage friction & issues weekly', 'transformation_lead', 5, 60, 0],
    ['Scale to Wave 1 business units', 'change_manager', 50, 90, 1],
  ] },
  5: { milestones: ['BAU handover', 'Quarterly optimization review'], tasks: [
    ['Hand over runbooks to BAU owners', 'transformation_lead', 0, 30, 0],
    ['Optimize prompts & token usage', 'architect', 10, 60, 1],
    ['Run quarterly pulse check', 'change_manager', 20, 40, 1],
  ] },
};

export function phasePlan(startDate) {
  let cursor = startDate;
  return PHASES.map((p) => {
    const dur = Math.round((p.recommendedDays[0] + p.recommendedDays[1]) / 2);
    const s = cursor;
    const e = addDays(s, dur);
    cursor = addDays(e, 1);
    return { number: p.number, startDate: s, endDate: e };
  });
}

export function createProject({ tenantId, name, description, startDate, buIds = [], techStackIds = [], baseline = {}, currentPhase = 1, phaseDates }) {
  const project = db.insert('project', {
    id: uid('prj'), tenantId, name, description, startDate, buIds, techStackIds, currentPhase, status: 'Active',
    baseline: { readinessScore: null, cycleTimeHours: 0, effortHoursPerMonth: 0, spendPerMonth: 0, hourlyRate: 65, investment: 0, capturedAt: startDate, ...baseline },
  });
  const plan = phaseDates || phasePlan(startDate);
  const scope = { tenantId, projectId: project.id };
  for (const pd of plan) {
    const def = PHASES.find((x) => x.number === pd.number);
    const phase = db.insert('phase', {
      id: uid('ph'), ...scope, number: pd.number, name: def.name, startDate: pd.startDate, endDate: pd.endDate,
      status: pd.number < currentPhase ? 'Completed' : pd.number === currentPhase ? 'Active' : 'Not Started',
      gates: def.defaultGates.map((label) => ({ id: uid('g'), label, met: pd.number < currentPhase })),
    });
    const st = STARTER[pd.number];
    const span = Math.max(1, Math.round((new Date(pd.endDate) - new Date(pd.startDate)) / 86400000));
    const ms = st.milestones.map((mname, i) => db.insert('milestone', {
      id: uid('ms'), ...scope, phaseId: phase.id, name: mname, date: addDays(pd.startDate, Math.round(span * (i === 0 ? 0.45 : 0.95))),
    }));
    const created = [];
    st.tasks.forEach(([title, ownerRole, s, d, mi]) => {
      const scale = span / 60;
      const t = db.insert('task', {
        id: uid('tsk'), ...scope, title, phaseId: phase.id, milestoneId: ms[mi].id, ownerRole,
        startDate: addDays(pd.startDate, Math.round(s * scale)), dueDate: addDays(pd.startDate, Math.max(Math.round(s * scale) + 2, Math.round(d * scale))),
        status: pd.number < currentPhase ? 'Done' : 'Not Started', dependsOn: [],
      });
      // finish-to-start dependency on the latest earlier task that finishes before this one starts
      const dep = [...created].reverse().find((x) => x.dueDate < t.startDate);
      if (mi === 1 && dep) t.dependsOn = [dep.id];
      created.push(t);
    });
  }
  return project;
}
