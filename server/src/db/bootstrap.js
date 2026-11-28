// Production bootstrap: no demo data. Only installs the built-in assessment framework
// (7-dimension enterprise template + 5 stakeholder templates), which is product configuration.
import { db } from './store.js';
import { standardTemplates } from '../config/assessments.js';

export function bootstrap() {
  let added = 0;
  for (const t of standardTemplates()) {
    const existing = db.get('assessmentTemplate', t.id);
    if (!existing) { db.insert('assessmentTemplate', t); added++; }
    else if (JSON.stringify(existing.questionIds) !== JSON.stringify(t.questionIds)) db.update('assessmentTemplate', t.id, { questionIds: t.questionIds, name: t.name, description: t.description });
  }
  return added;
}
