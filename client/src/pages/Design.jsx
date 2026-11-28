import { useState } from 'react';
import { Check, X, AlertTriangle } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../context/AppContext.jsx';
import { PageHeader, Button, Modal, Field, Textarea } from '../components/ui.jsx';
import { EntitySection } from '../components/EntitySection.jsx';

export default function Design() {
  const { permissions, projectId, notify, role } = useApp();
  const [decide, setDecide] = useState(null);
  const [comments, setComments] = useState('');
  const submit = async () => {
    await api(`/projects/${projectId}/signoffs/${decide.row.id}/decision`, { method: 'POST', body: { decision: decide.decision, comments } });
    notify(`Sign-off ${decide.decision.toLowerCase()}`);
    decide.reload();
    setDecide(null);
    setComments('');
  };
  return (
    <div className="space-y-5">
      <PageHeader title="Design, governance & rollout prep" subtitle="Solution/agent design specs, GRC & security sign-offs and BU enablement plans" phases={[3, 4]} />
      {permissions.designSpec?.view && <EntitySection entityKey="designSpec" columns={['title', 'agentRequirementId', 'ownerId', 'model', 'guardrails', 'status']} />}
      {permissions.signOff?.view && (
        <EntitySection entityKey="signOff" filterKey="status" columns={['designSpecId', 'type', 'approverRole', 'dueDate', 'status', 'comments']}
          extraColumns={[{ key: 'decidedBy', label: 'Decided by', render: (r) => <span className="text-xs text-slate-500">{r.decidedBy || '–'}{r.decidedVia === 'power-automate' ? ' (via Power Automate)' : ''}</span> }]}
          rowActions={(r, { reload, perm }) => (r.status === 'Pending' && (perm.approve || r.approverRole === role)) && (
            <>
              <Button size="sm" variant="success" icon={Check} onClick={() => setDecide({ row: r, decision: 'Approved', reload })}>Approve</Button>
              <Button size="sm" variant="secondary" icon={AlertTriangle} onClick={() => setDecide({ row: r, decision: 'Conditional', reload })}>Conditional</Button>
              <Button size="sm" variant="secondary" icon={X} onClick={() => setDecide({ row: r, decision: 'Rejected', reload })}>Reject</Button>
            </>
          )} />
      )}
      {permissions.enablementPlan?.view && <EntitySection entityKey="enablementPlan" columns={['title', 'buId', 'trainingSessions', 'sessionsCompleted', 'targetUsers', 'trainedUsers', 'targetDate', 'status']} />}
      <Modal open={!!decide} onClose={() => setDecide(null)} title={`${decide?.decision} sign-off`} footer={<Button onClick={submit}>Confirm</Button>}>
        <Field label="Comments"><Textarea value={comments} onChange={(e) => setComments(e.target.value)} /></Field>
        <p className="text-xs text-slate-400 mt-2">The same decision can come from a Power Automate Approvals flow via <code>POST /api/inbound/signoff-decision</code>.</p>
      </Modal>
    </div>
  );
}
