// Timeline validation + dependent task synchronization with change indicators.
import { PHASES } from '../config/roles.js';
import { uid, nowIso } from '../db/store.js';

const DAY = 86400000;
export const toDate = (s) => new Date(s + 'T00:00:00Z');
export const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => fmt(new Date(toDate(s).getTime() + n * DAY));
export const diffDays = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY); // b - a
export const today = () => fmt(new Date());

/** Validate a set of phases (sorted by number). Returns { errors: [], warnings: [] } */
export function validatePhases(phases) {
  const errors = [];
  const warnings = [];
  const sorted = [...phases].sort((a, b) => a.number - b.number);
  sorted.forEach((p, i) => {
    const def = PHASES.find((d) => d.number === p.number);
    if (!p.startDate || !p.endDate) {
      errors.push({ phase: p.number, message: `Phase ${p.number} needs both a start and end date.` });
      return;
    }
    const dur = diffDays(p.startDate, p.endDate);
    if (dur < 0) errors.push({ phase: p.number, message: `Phase ${p.number} ends before it starts.` });
    else if (def && dur < def.minDays) errors.push({ phase: p.number, message: `Phase ${p.number} (${def.short}) is ${dur} days - minimum realistic duration is ${def.minDays} days.` });
    else if (def && dur < def.recommendedDays[0]) warnings.push({ phase: p.number, message: `Phase ${p.number} (${def.short}) at ${dur} days is shorter than the recommended ${def.recommendedDays[0]}-${def.recommendedDays[1]} days.` });
    else if (def && dur > def.recommendedDays[1]) warnings.push({ phase: p.number, message: `Phase ${p.number} (${def.short}) at ${dur} days is longer than the recommended maximum of ${def.recommendedDays[1]} days.` });
    const prev = sorted[i - 1];
    if (prev?.endDate && p.startDate) {
      if (diffDays(prev.startDate, p.startDate) < 0) errors.push({ phase: p.number, message: `Phase ${p.number} cannot start before Phase ${prev.number}.` });
      const overlap = diffDays(p.startDate, prev.endDate);
      if (overlap > 14) warnings.push({ phase: p.number, message: `Phase ${p.number} overlaps Phase ${prev.number} by ${overlap} days.` });
      const gap = diffDays(prev.endDate, p.startDate);
      if (gap > 30) warnings.push({ phase: p.number, message: `${gap}-day gap between Phase ${prev.number} and Phase ${p.number}.` });
    }
  });
  if (sorted[0]?.startDate && sorted.at(-1)?.endDate) {
    const total = diffDays(sorted[0].startDate, sorted.at(-1).endDate);
    if (total > 730) warnings.push({ phase: null, message: `Total programme length is ${total} days (> 24 months).` });
  }
  return { errors, warnings };
}

/** Persist a planned change (phases, milestones, tasks w/ sync flags + history, change record). */
export function commitDateChange(repo, r) {
  for (const p of r.phases) repo.update('phase', p.id, { startDate: p.startDate, endDate: p.endDate });
  for (const m of r.milestones) repo.update('milestone', m.id, { date: m.date });
  for (const t of r.tasks) {
    const prev = repo.get('task', t.id);
    repo.update('task', t.id, {
      startDate: t.startDate, dueDate: t.dueDate, sync: t.sync,
      changeHistory: [...(prev.changeHistory || []), { changeId: t.sync.changeId, at: t.sync.at, from: { startDate: prev.startDate, dueDate: prev.dueDate }, to: { startDate: t.startDate, dueDate: t.dueDate }, reason: t.sync.reason }],
    });
  }
  return repo.insert('timelineChange', r.change);
}

/**
 * Apply a date change to a phase or milestone and sync dependent tasks.
 * @returns { change, phases, milestones, tasks, validation }
 */
export function planDateChange({ repo, project, entityType, id, startDate, endDate, date, mode = 'shift', cascadePhases = false, actor }) {
  const phases = repo.list('phase').map((p) => ({ ...p }));
  const milestones = repo.list('milestone').map((m) => ({ ...m }));
  const tasks = repo.list('task').map((t) => ({ ...t }));
  const affected = new Map(); // taskId -> { deltaDays, reason }
  const changedPhases = new Set();
  const changedMilestones = new Set();
  let summary = '';
  const flag = (t, deltaDays, reason) => {
    const prev = affected.get(t.id);
    affected.set(t.id, { deltaDays: (prev?.deltaDays || 0) + deltaDays, reason: prev ? prev.reason + '; ' + reason : reason });
  };
  const shiftTask = (t, n, reason) => {
    if (mode === 'shift' && n !== 0) {
      t.startDate = addDays(t.startDate, n);
      t.dueDate = addDays(t.dueDate, n);
    }
    flag(t, mode === 'shift' ? n : 0, reason);
  };

  if (entityType === 'phase') {
    const ph = phases.find((p) => p.id === id);
    if (!ph) throw Object.assign(new Error('Phase not found'), { status: 404 });
    const dStart = diffDays(ph.startDate, startDate);
    const dEnd = diffDays(ph.endDate, endDate);
    summary = `Phase ${ph.number} dates ${ph.startDate}→${startDate}, ${ph.endDate}→${endDate}`;
    ph.startDate = startDate;
    ph.endDate = endDate;
    changedPhases.add(ph.id);

    for (const m of milestones.filter((m) => m.phaseId === ph.id)) {
      if (dStart !== 0) { m.date = addDays(m.date, dStart); changedMilestones.add(m.id); }
      if (m.date > endDate) { m.date = endDate; changedMilestones.add(m.id); }
    }
    for (const t of tasks.filter((t) => t.phaseId === ph.id && t.status !== 'Done')) {
      if (dStart !== 0) shiftTask(t, dStart, `Phase ${ph.number} start moved ${dStart > 0 ? '+' : ''}${dStart}d`);
      if (t.dueDate > endDate) flag(t, 0, `Due date now after Phase ${ph.number} end (${endDate})`);
    }
    if (cascadePhases && dEnd !== 0) {
      for (const np of phases.filter((p) => p.number > ph.number)) {
        np.startDate = addDays(np.startDate, dEnd);
        np.endDate = addDays(np.endDate, dEnd);
        changedPhases.add(np.id);
        for (const m of milestones.filter((m) => m.phaseId === np.id)) { m.date = addDays(m.date, dEnd); changedMilestones.add(m.id); }
        for (const t of tasks.filter((t) => t.phaseId === np.id && t.status !== 'Done')) shiftTask(t, dEnd, `Cascaded from Phase ${ph.number} end change`);
      }
    }
  } else if (entityType === 'milestone') {
    const ms = milestones.find((m) => m.id === id);
    if (!ms) throw Object.assign(new Error('Milestone not found'), { status: 404 });
    const d = diffDays(ms.date, date);
    summary = `Milestone "${ms.name}" ${ms.date}→${date}`;
    ms.date = date;
    changedMilestones.add(ms.id);
    for (const t of tasks.filter((t) => t.milestoneId === ms.id && t.status !== 'Done')) shiftTask(t, d, `Milestone "${ms.name}" moved ${d > 0 ? '+' : ''}${d}d`);
  } else {
    throw Object.assign(new Error('entityType must be phase or milestone'), { status: 400 });
  }

  // Cascade through task dependencies (finish-to-start).
  let guard = 0;
  let changed = true;
  while (changed && guard++ < 50) {
    changed = false;
    for (const t of tasks) {
      if (t.status === 'Done' || !t.dependsOn?.length) continue;
      const latestDep = t.dependsOn.map((did) => tasks.find((x) => x.id === did)).filter(Boolean).reduce((mx, x) => (x.dueDate > mx ? x.dueDate : mx), '');
      if (latestDep && latestDep >= t.startDate) {
        const n = diffDays(t.startDate, latestDep) + 1;
        if (mode === 'shift') { t.startDate = addDays(t.startDate, n); t.dueDate = addDays(t.dueDate, n); changed = true; }
        const dep = tasks.find((x) => x.dueDate === latestDep && t.dependsOn.includes(x.id));
        if (!affected.has(t.id) || mode === 'shift') flag(t, mode === 'shift' ? n : 0, `Dependency "${dep?.title}" now finishes ${latestDep}`);
      }
    }
  }

  // Validate tasks against their phase windows after the change.
  for (const t of tasks) {
    const ph = phases.find((p) => p.id === t.phaseId);
    if (ph && t.status !== 'Done' && (t.dueDate > ph.endDate || t.startDate < ph.startDate) && affected.has(t.id)) {
      const a = affected.get(t.id);
      if (!a.reason.includes('outside')) a.reason += `; outside Phase ${ph.number} window`;
    }
  }

  const changeId = uid('tlc');
  const affectedTasks = [...affected.entries()].map(([taskId, a]) => {
    const t = tasks.find((x) => x.id === taskId);
    return { taskId, title: t.title, ownerRole: t.ownerRole, assigneeId: t.assigneeId, deltaDays: a.deltaDays, reason: a.reason, newStartDate: t.startDate, newDueDate: t.dueDate };
  });
  const change = {
    id: changeId,
    entityType,
    entityId: id,
    summary,
    mode,
    cascadePhases,
    affectedTaskCount: affectedTasks.length,
    affectedRoles: [...new Set(affectedTasks.map((a) => a.ownerRole))],
    affectedTasks,
    changedBy: actor ? { id: actor.id, name: actor.name, role: actor.role } : null,
    changedAt: nowIso(),
  };
  return {
    change,
    phases: phases.filter((p) => changedPhases.has(p.id)),
    milestones: milestones.filter((m) => changedMilestones.has(m.id)),
    tasks: tasks.filter((t) => affected.has(t.id)).map((t) => ({
      ...t,
      sync: { changeId, deltaDays: affected.get(t.id).deltaDays, reason: affected.get(t.id).reason, at: change.changedAt, acknowledged: false },
    })),
    validation: validatePhases(phases),
  };
}
