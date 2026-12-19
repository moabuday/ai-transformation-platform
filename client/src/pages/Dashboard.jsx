import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line } from 'recharts';
import { Users, Building2, CalendarClock, AlertTriangle, Flag, ClipboardCheck, Cpu, Coins, Gauge, Video, Bot, Lightbulb, Bug, CheckCircle2 } from 'lucide-react';
import { useApp, useApi } from '../context/AppContext.jsx';
import { fmt } from '../api.js';
import { Card, Stat, Badge, Progress, StatusPill, Loading, ErrorBox, PageHeader, Table, kpiStatusColor, cx } from '../components/ui.jsx';
import MyTeam from '../components/MyTeam.jsx';
import { ChartBox, SERIES, colorFor, tooltip, legend, axisProps, barRadius } from '../components/charts.jsx';

function MyWork({ my, on }) {
  if (!on('timeline') && !on('assessments')) return null;
  return (
    <Card title="My work" subtitle="Tasks, assessments and issues assigned to you or your role">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {on('timeline') && <>
          <Mini label="Open tasks" value={my.openTasks} />
          <Mini label="Overdue" value={my.overdueTasks} warn={my.overdueTasks > 0} />
          <Mini label="Date changes to review" value={my.flaggedTasks} warn={my.flaggedTasks > 0} />
        </>}
        {on('assessments') && <Mini label="Pending assessments" value={my.pendingAssessments.length} warn={my.pendingAssessments.length > 0} />}
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {on('timeline') && <div>
          <div className="text-xs font-medium text-slate-500 mb-1.5">Next tasks</div>
          {my.nextTasks.length ? my.nextTasks.map((t) => (
            <Link to="/timeline" key={t.id} className="flex items-center gap-2 py-1.5 text-sm hover:text-indigo-700">
              {t.flagged ? <Flag size={13} className="text-amber-600 shrink-0" /> : <CalendarClock size={13} className="text-slate-400 shrink-0" />}
              <span className="flex-1 truncate">{t.title}</span>
              <span className="text-xs text-slate-500">{fmt.dateShort(t.dueDate)}</span>
            </Link>
          )) : <div className="text-sm text-slate-400">No open tasks 🎉</div>}
        </div>}
        {on('assessments') && <div>
          <div className="text-xs font-medium text-slate-500 mb-1.5">Assessments waiting for you</div>
          {my.pendingAssessments.length ? my.pendingAssessments.map((a) => (
            <Link to="/assessments" key={a.id} className="flex items-center gap-2 py-1.5 text-sm hover:text-indigo-700">
              <ClipboardCheck size={13} className="text-indigo-500 shrink-0" />
              <span className="flex-1 truncate">{a.title}</span>
              <span className="text-xs text-slate-500">{a.dueDate ? `due ${fmt.dateShort(a.dueDate)}` : ''}</span>
            </Link>
          )) : <div className="text-sm text-slate-400">All caught up</div>}
        </div>}
      </div>
    </Card>
  );
}

const Mini = ({ label, value, warn }) => (
  <div className={cx('rounded-lg px-3 py-2 border', warn ? 'border-amber-200 bg-amber-50/60' : 'border-slate-100 bg-slate-50')}>
    <div className="text-[11px] text-slate-500">{label}</div>
    <div className="text-lg font-semibold tabular">{value}</div>
  </div>
);

function StatusBars({ title, icon: Icon, counts, order }) {
  const entries = (order || Object.keys(counts)).filter((k) => counts[k]).map((k) => [k, counts[k]]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 mb-2"><Icon size={13} />{title}<span className="ml-auto tabular text-slate-800">{total}</span></div>
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2 text-xs py-0.5">
          <span className="w-36 truncate text-slate-600">{k}</span>
          <Progress value={(v / Math.max(1, total)) * 100} label={String(v)} color={SERIES[0]} className="flex-1" />
        </div>
      ))}
    </div>
  );
}

function Portfolio({ tenantId }) {
  const { data } = useApi(`/tenants/${tenantId}/portfolio`);
  const { setProjectId, projectId, tenant } = useApp();
  if (!data || data.length < 2) return null;
  const needs = { readiness: 'assessments', netValuePerMonth: 'roi', tokens30d: 'usage', utilizationRate: 'usage', overdueTasks: 'timeline', openIssues: 'adoption' };
  return (
    <Card title="Enterprise portfolio" subtitle="All parallel projects in this enterprise (isolated data, aggregated view)">
      <Table dense rows={data} onRowClick={(r) => setProjectId(r.id)} columns={[
        { key: 'name', label: 'Project', render: (r) => <span className={cx('font-medium', r.id === projectId && 'text-indigo-700')}>{r.name}</span> },
        { key: 'currentPhase', label: 'Phase', render: (r) => <Badge tone="indigo">P{r.currentPhase}</Badge> },
        { key: 'readiness', label: 'Readiness (base → now)', right: true, render: (r) => `${fmt.num(r.baselineReadiness, 1)} → ${fmt.num(r.readiness, 1)}` },
        { key: 'netValuePerMonth', label: 'Net value / mo', right: true, render: (r) => fmt.moneyCompact(r.netValuePerMonth) },
        { key: 'tokens30d', label: 'Tokens 30d', right: true, render: (r) => fmt.compact(r.tokens30d) },
        { key: 'utilizationRate', label: 'Active / licensed', right: true, render: (r) => fmt.pct(r.utilizationRate) },
        { key: 'overdueTasks', label: 'Overdue · flagged', right: true, render: (r) => `${r.overdueTasks} · ${r.flaggedTasks}` },
        { key: 'openIssues', label: 'Open issues', right: true },
      ].filter((c) => tenant.features?.[needs[c.key]] !== false)} />
    </Card>
  );
}

export default function Dashboard() {
  const { projectId, project, meta, user, tenant } = useApp();
  const { data: d, error, loading } = useApi(`/projects/${projectId}/dashboard`);
  if (loading && !d) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const has = (s) => d.sections.includes(s);
  const on = (feature) => tenant.features?.[feature] !== false;
  const dimLabel = Object.fromEntries(meta.dimensions.map((x) => [x.key, x.label.split(/[ ,&]/)[0]]));

  return (
    <div className="space-y-5">
      <PageHeader title={`${project.name}`} subtitle={[tenant.name, project.description].filter(Boolean).join(' · ')}
        actions={<span className="text-xs text-slate-500">Viewing as <b>{user.roleLabel}</b> · {d.sections.length} dashboard sections</span>} />

      <MyWork my={d.my} on={on} />

      {on('directory') && <MyTeam />}

      {user.fullVisibility && <Portfolio tenantId={project.tenantId} />}

      {has('onboarding') && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat icon={Building2} label="Business units" value={d.onboarding.projectBUs} sub={`${d.onboarding.businessUnits} in enterprise`} />
          <Stat icon={Users} label="Project users" value={d.onboarding.projectUsers} sub={`${d.onboarding.usersByRole.length} roles`} />
          <Stat icon={Users} label="Communities" value={d.onboarding.communities} sub={`${d.onboarding.communityMembers} members`} />
          <Stat icon={Gauge} label="Community coverage" value={fmt.pct(d.onboarding.coveragePct)} sub="users in ≥1 community" tone={d.onboarding.coveragePct >= 70 ? 'good' : undefined} />
          <Stat icon={Cpu} label="AI tech stacks" value={d.onboarding.techStacks} sub="configured for tenant" />
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-5">
        {has('timeline') && <Card title="Timeline & task sync health" subtitle={`${d.timeline.total} tasks in your scope`} className="lg:col-span-1"
          actions={<Link to="/timeline" className="text-xs text-indigo-600 hover:underline">Open timeline</Link>}>
          <div className="flex items-end gap-3 mb-3">
            <div className="text-3xl font-semibold tabular">{d.timeline.healthPct}%</div>
            <div className="text-xs text-slate-500 pb-1">tasks healthy (not overdue, blocked or awaiting date-change review)</div>
          </div>
          <div className="grid grid-cols-4 gap-2 mb-3 text-center">
            {[['Done', d.timeline.done, CheckCircle2], ['Overdue', d.timeline.overdue, AlertTriangle], ['Blocked', d.timeline.blocked, Bug], ['Flagged', d.timeline.flagged, Flag]].map(([l, v, I]) => (
              <div key={l} className="rounded-lg bg-slate-50 py-2"><I size={13} className="mx-auto text-slate-400" /><div className="text-base font-semibold tabular">{v}</div><div className="text-[10px] text-slate-500">{l}</div></div>
            ))}
          </div>
          <div className="space-y-1">
            {d.timeline.phases.map((p) => (
              <div key={p.number} className="flex items-center gap-2 text-xs">
                <span className="w-14 text-slate-500">Phase {p.number}</span>
                <Progress value={(p.gatesMet / Math.max(1, p.gatesTotal)) * 100} label={`${p.gatesMet}/${p.gatesTotal}`} color={p.status === 'Completed' ? '#0aac23' : '#4f46e5'} className="flex-1" />
              </div>
            ))}
            <div className="text-[11px] text-slate-400">Gate criteria met per phase</div>
          </div>
          {d.timeline.recentChanges.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-2">
              <div className="text-xs font-medium text-slate-500 mb-1">Recent timeline changes</div>
              {d.timeline.recentChanges.map((c) => (
                <div key={c.id} className="text-xs py-1"><span className="text-slate-800">{c.summary}</span><span className="text-slate-400"> · {c.affectedTaskCount} tasks synced · {c.by} · {fmt.ago(c.changedAt)}</span></div>
              ))}
            </div>
          )}
        </Card>}

        {has('readiness') && (
          <Card title="Readiness & assessment completion" className="lg:col-span-2"
            subtitle={`Baseline ${fmt.num(d.readiness.baseline, 1)} → current ${fmt.num(d.readiness.current, 1)} (0-100) · ${d.readiness.completion.completed}/${d.readiness.completion.targeted} assignments completed`}
            actions={<Link to="/assessments" className="text-xs text-indigo-600 hover:underline">Assessments</Link>}>
            <div className="mb-3"><Progress value={d.readiness.completion.rate} color={SERIES[0]} label={`${fmt.pct(d.readiness.completion.rate)} complete`} /></div>
            <ChartBox height={230}>
              <BarChart data={meta.dimensions.map((x) => ({ dim: dimLabel[x.key], full: x.label, Baseline: d.readiness.baselineDimensions[x.key], Current: d.readiness.dimensions[x.key] }))} barGap={2}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="dim" {...axisProps} />
                <YAxis domain={[0, 100]} {...axisProps} width={30} />
                {tooltip((v) => fmt.num(v, 1))}
                {legend}
                <Bar dataKey="Baseline" fill="#b0b7c3" radius={barRadius} maxBarSize={18} />
                <Bar dataKey="Current" fill={SERIES[0]} radius={barRadius} maxBarSize={18} />
              </BarChart>
            </ChartBox>
          </Card>
        )}

        {has('pipeline') && (
          <Card title="Video & recommendation pipeline" className={has('readiness') ? 'lg:col-span-3' : 'lg:col-span-2'}
            subtitle={`${fmt.num(d.pipeline.baselineHoursInVideos)} baseline hours/month captured in uploaded workflow videos`}
            actions={on('pipeline') && <Link to="/pipeline" className="text-xs text-indigo-600 hover:underline">Pipeline</Link>}>
            <div className="grid md:grid-cols-3 gap-6">
              {on('videos') && <StatusBars title="Workflow videos" icon={Video} counts={d.pipeline.videosByStatus} order={['Uploaded', 'Analysis Requested', 'Analyzed', 'Recommendations Logged', 'Archived']} />}
              {on('pipeline') && <StatusBars title="Copilot / AI quick wins" icon={Lightbulb} counts={d.pipeline.quickWinsByStatus} order={['Proposed', 'Prioritized', 'In Progress', 'Delivered', 'Rejected']} />}
              {on('pipeline') && <StatusBars title="Proposed agents" icon={Bot} counts={d.pipeline.agentsByStatus} order={['Draft', 'Under Review', 'Prioritized', 'Approved for Design', 'In Build', 'Deployed', 'Deferred']} />}
            </div>
          </Card>
        )}
      </div>

      {has('roi') && (
        <div className="grid lg:grid-cols-3 gap-5">
          <Card title="ROI — where they were vs. where they are now" className="lg:col-span-2" actions={<Link to="/roi" className="text-xs text-indigo-600 hover:underline">Full report</Link>}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <Mini label="Net value / month" value={fmt.moneyCompact(d.roi.current.netValuePerMonth)} />
              <Mini label="Realized ROI (annualized)" value={fmt.pct(d.roi.realized.roiPct)} />
              <Mini label="Hours saved / month" value={`${fmt.num(d.roi.current.hoursSavedPerMonth)} h`} />
              <Mini label="Projected ROI" value={fmt.pct(d.roi.projectedSummary.roiPct)} />
            </div>
            <ChartBox height={190}>
              <LineChart data={d.roi.series}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="date" tickFormatter={fmt.dateShort} {...axisProps} />
                <YAxis tickFormatter={fmt.moneyCompact} {...axisProps} width={56} />
                {tooltip(fmt.money, fmt.date)}
                <Line type="monotone" dataKey="cumulativeNetValue" name="Cumulative net value" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
              </LineChart>
            </ChartBox>
          </Card>
          <Card title="Baseline vs. now" subtitle="Key operating metrics">
            {[
              ['Readiness', fmt.num(d.roi.baseline.readinessScore, 1), fmt.num(d.roi.current.readinessScore, 1)],
              ['Cycle time (hrs)', fmt.num(d.roi.baseline.cycleTimeHours, 1), fmt.num(d.roi.current.cycleTimeHours, 1)],
              ['Manual effort (hrs/mo)', fmt.num(d.roi.baseline.effortHoursPerMonth), fmt.num(d.roi.current.effortHoursPerMonth)],
              ['Process spend / mo', fmt.moneyCompact(d.roi.baseline.spendPerMonth), fmt.moneyCompact(d.roi.current.processSpendPerMonth)],
              ['AI spend / mo', '–', fmt.moneyCompact(d.roi.current.aiSpend.total)],
              ...(d.roi.custom?.items || []).map((m) => [m.unit ? `${m.label} (${m.unit})` : m.label, fmt.num(m.baseline, 1), m.current == null ? '–' : fmt.num(m.current, 1)]),
            ].filter(([l]) => (l !== 'Readiness' || on('assessments')) && (l !== 'AI spend / mo' || on('usage'))).map(([l, a, b]) => (
              <div key={l} className="flex items-center text-sm py-1.5 border-b border-slate-50 last:border-0">
                <span className="flex-1 text-slate-600">{l}</span>
                <span className="tabular text-slate-400 w-20 text-right">{a}</span>
                <span className="text-slate-300 px-2">→</span>
                <span className="tabular font-medium w-20 text-right">{b}</span>
              </div>
            ))}
          </Card>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {has('kpis') && (
          <Card title="Live KPI progress" subtitle={Object.entries(d.kpis.counts).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(' · ')} actions={<Link to="/kpis" className="text-xs text-indigo-600 hover:underline">KPI tracker</Link>}>
            <div className="space-y-2.5">
              {d.kpis.items.map((k) => (
                <div key={k.id} className="grid grid-cols-[1fr_auto] gap-x-3 items-center">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between text-sm"><span className="truncate">{k.name}</span><span className="tabular text-xs text-slate-500 ml-2">{fmt.num(k.current, 1)} / {fmt.num(k.target, 1)} {k.unit}</span></div>
                    <Progress value={k.progress} color={kpiStatusColor(k.status)} label={false} className="mt-1" />
                  </div>
                  <div className="w-24"><StatusPill status={k.status} /></div>
                </div>
              ))}
            </div>
          </Card>
        )}
        {has('usage') && (
          <Card title="Model utilization & token consumption" subtitle="Monthly tokens by AI model (last 6 months)" actions={<Link to="/usage" className="text-xs text-indigo-600 hover:underline">Usage tracker</Link>}>
            <div className="grid grid-cols-3 gap-3 mb-3">
              <Mini label="Tokens (30d)" value={fmt.compact(d.usage.totals30d.totalTokens)} />
              <Mini label="Consumption cost (30d)" value={fmt.moneyCompact(d.usage.totals30d.cost)} />
              <Mini label="Active / licensed" value={`${fmt.num(d.usage.utilization.active)} / ${fmt.num(d.usage.utilization.licensed)}`} />
            </div>
            {d.usage.monthly.length ? (
              <ChartBox height={210}>
                <BarChart data={d.usage.monthly}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="month" {...axisProps} />
                  <YAxis tickFormatter={fmt.compact} {...axisProps} width={44} />
                  {tooltip(fmt.compact)}
                  {legend}
                  {d.usage.models.map((m) => <Bar key={m} dataKey={m} stackId="a" fill={colorFor(m, meta.models)} stroke="#fff" strokeWidth={1} maxBarSize={36} />)}
                </BarChart>
              </ChartBox>
            ) : <div className="text-sm text-slate-400 py-8 text-center">No telemetry yet</div>}
          </Card>
        )}
      </div>

      {has('adoption') && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat icon={AlertTriangle} label="Open issues" value={d.adoption.openIssues} sub={Object.entries(d.adoption.issuesBySeverity).map(([k, v]) => `${v} ${k}`).join(' · ') || 'none'} />
          <Stat icon={Users} label="Active pilot cohorts" value={d.adoption.cohortsActive} sub={d.adoption.cohortAdoptionPct != null ? `${d.adoption.cohortAdoptionPct}% participant adoption` : '—'} />
          <Stat icon={Lightbulb} label="Champion sessions (90d)" value={d.adoption.championSessions90d} />
          <Stat icon={Users} label="Users onboarded" value={fmt.num(d.adoption.onboardedUsers)} sub={`of ${fmt.num(d.adoption.targetUsers)} target across waves`} />
          <Stat icon={Coins} label="Scaling progress" value={fmt.pct(d.adoption.targetUsers ? (d.adoption.onboardedUsers / d.adoption.targetUsers) * 100 : 0)} />
        </div>
      )}
    </div>
  );
}
