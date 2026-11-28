import { useApp } from '../context/AppContext.jsx';
import { PageHeader, Progress } from '../components/ui.jsx';
import { EntitySection } from '../components/EntitySection.jsx';
import { LiveStrip } from '../components/LiveStrip.jsx';

export default function Adoption() {
  const { permissions, role } = useApp();
  return (
    <div className="space-y-5">
      <PageHeader title="Pilot, adoption & enterprise scaling" subtitle={role === 'end_user' ? 'Report friction or issues you hit while using AI tools' : 'Pilot cohorts, champion enablement, friction logging and scaling waves with live ROI, KPI and token tracking'} phases={[4, 5]} />
      <LiveStrip />
      {permissions.pilotCohort?.view && (
        <EntitySection entityKey="pilotCohort" columns={['name', 'buId', 'participants', 'startDate', 'endDate', 'satisfaction', 'status']}
          extraColumns={[{ key: 'adopt', label: 'Adoption', render: (r) => <div className="w-32"><Progress value={(r.activeParticipants / Math.max(1, r.participants)) * 100} color="#257de0" /></div> }]} />
      )}
      {permissions.scalingWave?.view && (
        <EntitySection entityKey="scalingWave" columns={['name', 'buIds', 'targetUsers', 'onboardedUsers', 'targetDate', 'status']}
          extraColumns={[{ key: 'prog', label: 'Progress', render: (r) => <div className="w-32"><Progress value={(r.onboardedUsers / Math.max(1, r.targetUsers)) * 100} color="#257de0" /></div> }]} />
      )}
      {permissions.championLog?.view && <EntitySection entityKey="championLog" filterKey="activityType" columns={['date', 'title', 'activityType', 'buId', 'attendees', 'useCasesShared']} />}
      {permissions.issue?.view && <EntitySection entityKey="issue" filterKey="status" title={role === 'end_user' ? 'My reported issues' : undefined} columns={['title', 'category', 'severity', 'buId', 'techStackId', 'assigneeId', 'status']} />}
    </div>
  );
}
