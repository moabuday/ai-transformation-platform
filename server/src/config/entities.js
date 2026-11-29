// Metadata-driven entity definitions for project-scoped "log" records.
// Drives: generic CRUD API, role/phase-filtered logging forms on the client,
// and Dataverse-friendly schema documentation (see docs/SCHEMA.md).
import { ROLE_KEYS, FULL_VIS, ROLES, withEnterpriseAdmin } from './roles.js';

export const AI_MODELS = [
  'Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5',
  'GPT-5', 'GPT-5 mini', 'GPT-4.1',
  'M365 Copilot (orchestrated)', 'Copilot Studio (generative answers)', 'Phi-4 (custom)',
];

export const AGENT_PLATFORMS = ['Copilot Studio', 'M365 Copilot (Declarative Agent)', 'Claude', 'Azure OpenAI / AI Foundry', 'Custom'];

const roleOptions = ROLE_KEYS.map((r) => ({ value: r, label: ROLES[r].label }));
const PRIORITY = ['P1 - Critical', 'P2 - High', 'P3 - Medium', 'P4 - Low'];
const A = 'platform_admin', L = 'transformation_lead', C = 'change_manager', S = 'steering', CH = 'champion', AR = 'architect', E = 'end_user';

const f = {
  text: (key, label, extra = {}) => ({ key, label, type: 'text', ...extra }),
  area: (key, label, extra = {}) => ({ key, label, type: 'textarea', ...extra }),
  num: (key, label, extra = {}) => ({ key, label, type: 'number', ...extra }),
  date: (key, label, extra = {}) => ({ key, label, type: 'date', ...extra }),
  url: (key, label, extra = {}) => ({ key, label, type: 'url', ...extra }),
  sel: (key, label, options, extra = {}) => ({ key, label, type: 'select', options, ...extra }),
  ref: (key, label, ref, extra = {}) => ({ key, label, type: 'ref', ref, ...extra }),
  refs: (key, label, ref, extra = {}) => ({ key, label, type: 'multiref', ref, ...extra }),
  tags: (key, label, extra = {}) => ({ key, label, type: 'tags', ...extra }),
};

export const ENTITIES = {
  task: {
    label: 'Task', plural: 'Tasks', module: 'timeline', phases: [1, 2, 3, 4, 5],
    view: ROLE_KEYS, create: [A, L, C], edit: [A, L, C], dateField: 'dueDate',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.ref('phaseId', 'Phase', 'phase', { required: true }),
      f.ref('milestoneId', 'Milestone', 'milestone'),
      f.sel('ownerRole', 'Owner role', roleOptions, { required: true }),
      f.ref('assigneeId', 'Assignee', 'user'),
      f.date('startDate', 'Start date', { required: true }),
      f.date('dueDate', 'Due date', { required: true }),
      f.sel('status', 'Status', ['Not Started', 'In Progress', 'Blocked', 'Done'], { default: 'Not Started' }),
      f.refs('dependsOn', 'Depends on', 'task'),
    ],
  },
  quickWin: {
    label: 'Quick Win', plural: 'Existing Copilot / AI Optimizations (Quick Wins)', module: 'pipeline', phases: [2, 3],
    view: [...FULL_VIS, CH, AR], create: [A, L, C, CH, AR], edit: [A, L, AR], dateField: 'createdAt',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.ref('techStackId', 'AI tool', 'techStack', { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.text('process', 'Process / workflow'),
      f.ref('sourceVideoId', 'Source video', 'workflowVideo'),
      f.area('description', 'Optimization description'),
      f.num('estHoursSavedPerMonth', 'Est. hours saved / month'),
      f.num('affectedUsers', 'Affected users'),
      f.sel('priority', 'Priority', PRIORITY, { default: 'P3 - Medium' }),
      f.sel('status', 'Status', ['Proposed', 'Prioritized', 'In Progress', 'Delivered', 'Rejected'], { default: 'Proposed' }),
    ],
  },
  agentRequirement: {
    label: 'Agent Requirement', plural: 'Proposed Agent Requirements', module: 'pipeline', phases: [2, 3],
    view: [...FULL_VIS, CH, AR], create: [A, L, AR], edit: [A, L, AR], dateField: 'createdAt',
    fields: [
      f.text('name', 'Agent name', { required: true }),
      f.sel('targetPlatform', 'Target platform', AGENT_PLATFORMS, { required: true }),
      f.ref('techStackId', 'Tech stack', 'techStack'),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.ref('sourceVideoId', 'Source video', 'workflowVideo'),
      f.area('problemStatement', 'Problem statement'),
      f.tags('requiredData', 'Required data sources'),
      f.tags('connectors', 'Connectors'),
      f.tags('hitlCheckpoints', 'Human-in-the-loop checkpoints'),
      f.num('expectedHoursSavedPerMonth', 'Expected hours saved / month'),
      f.num('expectedProductivityPct', 'Expected productivity impact (%)'),
      f.num('estMonthlyTokens', 'Est. monthly tokens'),
      f.sel('priority', 'Priority', PRIORITY, { default: 'P3 - Medium' }),
      f.sel('status', 'Status', ['Draft', 'Under Review', 'Prioritized', 'Approved for Design', 'In Build', 'Deployed', 'Deferred'], { default: 'Draft' }),
    ],
  },
  designSpec: {
    label: 'Design Spec', plural: 'Solution / Agent Design Specs', module: 'design', phases: [3, 4],
    view: [...FULL_VIS, AR], create: [A, L, AR], edit: [A, L, AR], dateField: 'createdAt',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.ref('agentRequirementId', 'Agent requirement', 'agentRequirement'),
      f.ref('ownerId', 'Owner', 'user'),
      f.sel('model', 'Primary model', AI_MODELS),
      f.area('architecture', 'Architecture notes'),
      f.area('dataFlows', 'Data flows & connectors'),
      f.tags('guardrails', 'Guardrails'),
      f.url('specUrl', 'Spec document URL'),
      f.sel('status', 'Status', ['Draft', 'In Review', 'Approved', 'Changes Requested'], { default: 'Draft' }),
    ],
  },
  signOff: {
    label: 'Sign-off', plural: 'GRC / Security Sign-offs', module: 'design', phases: [3, 4],
    view: [...FULL_VIS, AR], create: [A, L, AR], edit: [A, L], approve: [A, S, L], dateField: 'dueDate',
    fields: [
      f.ref('designSpecId', 'Design spec', 'designSpec', { required: true }),
      f.sel('type', 'Sign-off type', ['GRC', 'Security', 'Privacy', 'Legal', 'Responsible AI', 'Data Protection'], { required: true }),
      f.sel('approverRole', 'Approver role', roleOptions, { default: 'steering' }),
      f.date('dueDate', 'Due date'),
      f.sel('status', 'Status', ['Pending', 'Approved', 'Conditional', 'Rejected'], { default: 'Pending', readOnlyOnCreate: true }),
      f.area('comments', 'Comments'),
    ],
  },
  enablementPlan: {
    label: 'Enablement Plan', plural: 'BU Enablement Plans', module: 'design', phases: [3, 4],
    view: [...FULL_VIS, AR], create: [A, L, C], edit: [A, L, C], dateField: 'targetDate',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.text('audience', 'Audience'),
      f.num('trainingSessions', 'Training sessions planned'),
      f.num('sessionsCompleted', 'Sessions completed'),
      f.num('targetUsers', 'Target users'),
      f.num('trainedUsers', 'Trained users'),
      f.date('targetDate', 'Target date'),
      f.ref('ownerId', 'Owner', 'user'),
      f.sel('status', 'Status', ['Planned', 'In Progress', 'Completed', 'At Risk'], { default: 'Planned' }),
    ],
  },
  kpi: {
    label: 'KPI', plural: 'Custom KPIs', module: 'kpis', phases: [3, 4, 5],
    view: [...FULL_VIS, AR, CH], create: [A, L, C], edit: [A, L, C], dateField: 'createdAt',
    fields: [
      f.text('name', 'KPI name', { required: true }),
      f.area('description', 'Description'),
      f.sel('sourceType', 'Data source', [
        { value: 'manual', label: 'Manual readings' },
        { value: 'assessment', label: 'Assessments' },
        { value: 'telemetry', label: 'Usage telemetry' },
        { value: 'log', label: 'Platform logs' },
      ], { required: true, default: 'manual' }),
      f.sel('sourceMetric', 'Source metric (non-manual)', 'METRICS'),
      f.text('unit', 'Unit (e.g. %, hrs, users)'),
      f.sel('direction', 'Good direction', [{ value: 'increase', label: 'Higher is better' }, { value: 'decrease', label: 'Lower is better' }], { default: 'increase' }),
      f.num('baseline', 'Baseline value'),
      f.num('target', 'Target value', { required: true }),
      f.num('warnThresholdPct', 'At-risk threshold (% of target progress)', { default: 70 }),
      f.ref('ownerId', 'Owner', 'user'),
      f.date('targetDate', 'Target date'),
    ],
  },
  kpiReading: {
    label: 'KPI Reading', plural: 'Manual KPI Readings', module: 'kpis', phases: [3, 4, 5],
    view: [...FULL_VIS, AR, CH], create: [A, L, C, CH], edit: [A, L, C], dateField: 'date',
    fields: [
      f.ref('kpiId', 'KPI', 'kpi', { required: true }),
      f.date('date', 'Date', { required: true }),
      f.num('value', 'Value', { required: true }),
      f.text('note', 'Note'),
    ],
  },
  usageRecord: {
    label: 'Usage Record', plural: 'Usage & Token Telemetry', module: 'usage', phases: [3, 4, 5],
    view: [...FULL_VIS, AR], create: [A, L, AR], edit: [A, L], dateField: 'date',
    fields: [
      f.date('date', 'Date', { required: true }),
      f.ref('techStackId', 'Tech stack', 'techStack', { required: true }),
      f.sel('model', 'AI model', AI_MODELS, { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.text('workflow', 'Workflow / agent name'),
      f.ref('agentRequirementId', 'Linked agent', 'agentRequirement'),
      f.num('inputTokens', 'Input tokens'),
      f.num('outputTokens', 'Output tokens'),
      f.num('credits', 'Credits / messages'),
      f.num('activeUsers', 'Active users'),
      f.num('cost', 'Cost (USD)'),
    ],
  },
  licenseAllocation: {
    label: 'License Allocation', plural: 'License Allocations', module: 'usage', phases: [3, 4, 5],
    view: [...FULL_VIS, AR], create: [A, L], edit: [A, L], dateField: 'createdAt',
    fields: [
      f.ref('techStackId', 'Tech stack', 'techStack', { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.num('licensedSeats', 'Licensed seats', { required: true }),
      f.num('monthlyCostPerSeat', 'Monthly cost / seat (USD)'),
    ],
  },
  pilotCohort: {
    label: 'Pilot Cohort', plural: 'Pilot Cohorts', module: 'adoption', phases: [4],
    view: [...FULL_VIS, CH, AR], create: [A, L, C], edit: [A, L, C], dateField: 'startDate',
    fields: [
      f.text('name', 'Cohort name', { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit', { required: true }),
      f.refs('techStackIds', 'Tools in scope', 'techStack'),
      f.num('participants', 'Participants'),
      f.num('activeParticipants', 'Active participants'),
      f.date('startDate', 'Start date'),
      f.date('endDate', 'End date'),
      f.num('satisfaction', 'Satisfaction (1-5)'),
      f.sel('status', 'Status', ['Planned', 'Active', 'Completed', 'Extended'], { default: 'Planned' }),
    ],
  },
  championLog: {
    label: 'Champion Activity', plural: 'Champion Community Enablement Log', module: 'adoption', phases: [4, 5],
    view: [...FULL_VIS, CH], create: [A, L, C, CH], edit: [A, L, C], dateField: 'date',
    fields: [
      f.text('title', 'Activity title', { required: true }),
      f.sel('activityType', 'Activity type', ['Office Hours', 'Training Session', 'Use-Case Showcase', 'Prompt-a-thon', '1:1 Coaching', 'Newsletter'], { required: true }),
      f.ref('communityId', 'Community', 'community'),
      f.ref('buId', 'Business unit', 'businessUnit'),
      f.date('date', 'Date', { required: true }),
      f.num('attendees', 'Attendees'),
      f.num('useCasesShared', 'Use cases shared'),
      f.area('notes', 'Notes'),
    ],
  },
  issue: {
    label: 'Issue', plural: 'Issues & Friction Log', module: 'adoption', phases: [4, 5],
    view: ROLE_KEYS, create: [A, L, C, CH, AR, E], edit: [A, L, C, AR], ownOnlyRoles: [E], dateField: 'createdAt',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.sel('category', 'Category', ['Friction', 'Bug', 'Access / License', 'Training Gap', 'Data Quality', 'Governance', 'Performance'], { required: true }),
      f.sel('severity', 'Severity', ['Low', 'Medium', 'High', 'Critical'], { default: 'Medium' }),
      f.ref('buId', 'Business unit', 'businessUnit'),
      f.ref('techStackId', 'AI tool', 'techStack'),
      f.area('description', 'Description'),
      f.ref('assigneeId', 'Assignee', 'user'),
      f.sel('status', 'Status', ['Open', 'Triaged', 'In Progress', 'Resolved', 'Closed'], { default: 'Open' }),
    ],
  },
  scalingWave: {
    label: 'Scaling Wave', plural: 'Enterprise Scaling Waves', module: 'adoption', phases: [4],
    view: [...FULL_VIS, CH, AR], create: [A, L, C], edit: [A, L, C], dateField: 'startDate',
    fields: [
      f.text('name', 'Wave name', { required: true }),
      f.refs('buIds', 'Business units', 'businessUnit'),
      f.num('targetUsers', 'Target users'),
      f.num('onboardedUsers', 'Onboarded users'),
      f.date('startDate', 'Start date'),
      f.date('targetDate', 'Target date'),
      f.sel('status', 'Status', ['Planned', 'In Progress', 'Completed', 'Paused'], { default: 'Planned' }),
    ],
  },
  handoverItem: {
    label: 'BAU Handover Item', plural: 'BAU Handover', module: 'sustain', phases: [5],
    view: [...FULL_VIS, AR, CH], create: [A, L, C], edit: [A, L, C], dateField: 'dueDate',
    fields: [
      f.text('area', 'Area', { required: true }),
      f.area('description', 'Description'),
      f.ref('bauOwnerId', 'BAU owner', 'user'),
      f.sel('ownerRole', 'Owner role', roleOptions),
      f.url('runbookUrl', 'Runbook URL'),
      f.date('dueDate', 'Due date'),
      f.sel('status', 'Status', ['Not Started', 'In Progress', 'Handed Over', 'Accepted'], { default: 'Not Started' }),
    ],
  },
  optimizationItem: {
    label: 'Optimization', plural: 'Agent / Prompt / Token Optimization', module: 'sustain', phases: [4, 5],
    view: [...FULL_VIS, AR, CH], create: [A, L, AR], edit: [A, L, AR], dateField: 'createdAt',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.sel('targetType', 'Optimization type', ['Agent', 'Prompt', 'Token Efficiency', 'Model Routing', 'Retrieval / Grounding'], { required: true }),
      f.ref('agentRequirementId', 'Agent', 'agentRequirement'),
      f.sel('model', 'Model', AI_MODELS),
      f.num('tokensBeforeMonthly', 'Monthly tokens before'),
      f.num('tokensAfterMonthly', 'Monthly tokens after'),
      f.num('qualityBefore', 'Quality score before (0-100)'),
      f.num('qualityAfter', 'Quality score after (0-100)'),
      f.sel('status', 'Status', ['Identified', 'Testing', 'Implemented', 'Rejected'], { default: 'Identified' }),
    ],
  },
  pulseCheck: {
    label: 'Pulse Check', plural: 'Ongoing Pulse Checks', module: 'sustain', phases: [4, 5],
    view: [...FULL_VIS, AR, CH], create: [A, L, C], edit: [A, L, C], dateField: 'date',
    fields: [
      f.text('title', 'Title', { required: true }),
      f.date('date', 'Date', { required: true }),
      f.ref('buId', 'Business unit', 'businessUnit'),
      f.num('responses', 'Responses'),
      f.num('sentiment', 'Sentiment (0-100)'),
      f.num('adoptionConfidence', 'Adoption confidence (0-100)'),
      f.num('eNps', 'AI eNPS (-100..100)'),
      f.tags('topThemes', 'Top themes'),
      f.area('notes', 'Notes'),
    ],
  },
};

// Dataverse-friendly logical names (publisher prefix "aitp_").
export const DV_PREFIX = 'aitp_';
export function dvTableName(entityKey) {
  return DV_PREFIX + entityKey.toLowerCase();
}
export function dvColumnName(fieldKey) {
  return DV_PREFIX + fieldKey.toLowerCase();
}
export function dvType(field) {
  return ({
    text: 'Single line of text', textarea: 'Multiple lines of text', number: 'Decimal number',
    date: 'Date only', url: 'Single line of text (URL)', select: 'Choice', ref: 'Lookup',
    multiref: 'Multiple lines of text (JSON id array) / N:N relationship', tags: 'Multiple lines of text (JSON array)',
  })[field.type] || 'Single line of text';
}

// Enterprise Admins get the same entity rights as Platform Admins (within their own enterprise).
for (const e of Object.values(ENTITIES)) {
  for (const k of ['view', 'create', 'edit', 'approve', 'ownOnlyRoles']) if (Array.isArray(e[k])) e[k] = withEnterpriseAdmin(e[k]);
}
