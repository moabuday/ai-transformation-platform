import { useApp } from '../context/AppContext.jsx';
import { fmt } from '../api.js';
import { PageHeader, Badge } from '../components/ui.jsx';
import { EntitySection } from '../components/EntitySection.jsx';
import { LiveStrip } from '../components/LiveStrip.jsx';

export default function Sustain() {
  const { permissions } = useApp();
  return (
    <div className="space-y-5">
      <PageHeader title="Optimize, sustain & evolve" subtitle="BAU handover, continuous agent / prompt / token optimization and ongoing pulse checks" phases={[5]} />
      <LiveStrip />
      {permissions.handoverItem?.view && <EntitySection entityKey="handoverItem" columns={['area', 'bauOwnerId', 'ownerRole', 'dueDate', 'runbookUrl', 'status']} />}
      {permissions.optimizationItem?.view && (
        <EntitySection entityKey="optimizationItem" filterKey="status" columns={['title', 'targetType', 'model', 'tokensBeforeMonthly', 'tokensAfterMonthly', 'status']}
          extraColumns={[{
            key: 'saving', label: 'Token saving', render: (r) => (r.tokensAfterMonthly != null && r.tokensBeforeMonthly
              ? <Badge tone="green">−{fmt.pct((1 - r.tokensAfterMonthly / r.tokensBeforeMonthly) * 100)} · {fmt.compact(r.tokensBeforeMonthly - r.tokensAfterMonthly)}/mo</Badge>
              : <span className="text-slate-300">–</span>),
          }, {
            key: 'quality', label: 'Quality', render: (r) => (r.qualityAfter != null ? <span className="text-xs tabular">{r.qualityBefore} → {r.qualityAfter}</span> : <span className="text-xs text-slate-400">{r.qualityBefore ?? '–'}</span>),
          }]} />
      )}
      {permissions.pulseCheck?.view && <EntitySection entityKey="pulseCheck" columns={['date', 'title', 'responses', 'sentiment', 'adoptionConfidence', 'eNps', 'topThemes']} />}
    </div>
  );
}
