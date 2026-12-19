// Dashboard card for managers: how the people who report to them are getting on.
// Shown only to people who have reports (reporting lines come from the company directory or from setup).
import { useApp, useApi } from '../context/AppContext.jsx';
import { Card, Badge, Table } from './ui.jsx';

export default function MyTeam() {
  const { projectId } = useApp();
  const { data } = useApi(`/projects/${projectId}/my-team`);
  if (!data?.reports?.length) return null;
  const done = data.reports.filter((r) => r.assessmentsAssigned && r.assessmentsDone === r.assessmentsAssigned).length;
  return (
    <Card title="My team" subtitle={`${data.reports.length} people report to you${done ? `, ${done} have finished all their assessments` : ''}. Only you and your managers see this.`}>
      <Table dense rows={data.reports} columns={[
        { key: 'name', label: 'Name', render: (r) => <span style={{ paddingLeft: (r.depth - 1) * 14 }} className="font-medium">{r.name}{r.title && <span className="font-normal text-slate-500"> · {r.title}</span>}</span> },
        { key: 'businessUnit', label: 'Business unit' },
        { key: 'assessments', label: 'Assessments', render: (r) => (r.assessmentsAssigned ? <Badge tone={r.assessmentsDone === r.assessmentsAssigned ? 'green' : 'amber'}>{r.assessmentsDone}/{r.assessmentsAssigned} done</Badge> : <span className="text-xs text-slate-400">none</span>) },
        { key: 'openTasks', label: 'Open tasks', right: true },
        { key: 'copilot', label: 'Copilot', render: (r) => (r.copilot == null ? <span className="text-xs text-slate-400">–</span> : r.copilot ? <Badge tone="indigo">Licensed</Badge> : <span className="text-xs text-slate-500">No license</span>) },
        { key: 'lastSignIn', label: 'Last sign-in', render: (r) => <span className="text-xs">{r.lastSignIn ? r.lastSignIn.slice(0, 10) : '–'}</span> },
      ]} />
    </Card>
  );
}
