import { useApp } from '../context/AppContext.jsx';
import { PageHeader } from '../components/ui.jsx';
import { EntitySection } from '../components/EntitySection.jsx';

export default function Pipeline() {
  const { permissions } = useApp();
  return (
    <div className="space-y-5">
      <PageHeader title="Copilot / AI value & agent recommendations" subtitle="Quick wins on existing tools and proposed agent requirements, traced back to workflow videos" phases={[2, 3]} />
      {permissions.quickWin?.view && (
        <EntitySection entityKey="quickWin" filterKey="status"
          columns={['title', 'buId', 'techStackId', 'estHoursSavedPerMonth', 'priority', 'status']} />
      )}
      {permissions.agentRequirement?.view && (
        <EntitySection entityKey="agentRequirement" filterKey="status"
          columns={['name', 'targetPlatform', 'buId', 'connectors', 'hitlCheckpoints', 'expectedHoursSavedPerMonth', 'expectedProductivityPct', 'priority', 'status']} />
      )}
    </div>
  );
}
