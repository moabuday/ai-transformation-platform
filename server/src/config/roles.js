// Roles, phases and module visibility matrix.
// Single source of truth for role/phase filtering - served to the client via /api/meta.

export const ROLES = {
  platform_admin: { label: 'Platform Admin', fullVisibility: true, crossTenant: true },
  enterprise_admin: { label: 'Enterprise Admin', fullVisibility: true, tenantAdmin: true },
  steering: { label: 'Steering Committee', fullVisibility: true },
  transformation_lead: { label: 'AI Transformation Lead', fullVisibility: true },
  change_manager: { label: 'Change Manager', fullVisibility: true },
  champion: { label: 'AI Champion', fullVisibility: false },
  architect: { label: 'AI Solutions Architect', fullVisibility: false },
  end_user: { label: 'End User', fullVisibility: false },
};

export const ROLE_KEYS = Object.keys(ROLES);
export const FULL_VIS = ROLE_KEYS.filter((r) => ROLES[r].fullVisibility);
const ALL = ROLE_KEYS;
const ADMIN_LEAD = ['platform_admin', 'enterprise_admin', 'transformation_lead'];
const ADMIN_LEAD_CM = ['platform_admin', 'enterprise_admin', 'transformation_lead', 'change_manager'];
/** Roles that administer an enterprise (users incl. admins, SSO). */
export const TENANT_ADMIN_ROLES = ['platform_admin', 'enterprise_admin'];
/** Roles that can run Enterprise Setup (BUs, tech stack, users, projects). */
export const SETUP_ROLES = ['platform_admin', 'enterprise_admin', 'transformation_lead'];
/** Platform Admin rights inside a tenant are mirrored to Enterprise Admins (scoped to their own enterprise). */
export function withEnterpriseAdmin(roles) {
  return roles.includes('platform_admin') && !roles.includes('enterprise_admin') ? [...roles, 'enterprise_admin'] : roles;
}

export const PHASES = [
  {
    number: 1, key: 'mobilize', short: 'Mobilize',
    name: 'Mobilize, Align & Baseline Readiness',
    minDays: 14, recommendedDays: [21, 60],
    defaultGates: ['Steering Committee chartered', 'Sub-units & communities onboarded', 'Baseline readiness assessment ≥ 70% complete', 'Baseline metrics captured'],
  },
  {
    number: 2, key: 'discover', short: 'Discover',
    name: 'Workflow Video Upload, Copilot/AI Value & Agent Recommendations',
    minDays: 14, recommendedDays: [28, 75],
    defaultGates: ['Priority workflow videos uploaded', 'Quick wins prioritized', 'Agent requirements reviewed by architects'],
  },
  {
    number: 3, key: 'design', short: 'Design',
    name: 'Design, Govern, Measure & Prepare Rollout',
    minDays: 21, recommendedDays: [30, 90],
    defaultGates: ['Design specs approved', 'GRC & security sign-offs complete', 'KPIs & targets agreed', 'BU enablement plans ready'],
  },
  {
    number: 4, key: 'scale', short: 'Pilot & Scale',
    name: 'Pilot, Adoption & Enterprise Scaling',
    minDays: 30, recommendedDays: [45, 150],
    defaultGates: ['Pilot cohorts meet adoption target', 'Critical issues resolved', 'Scaling waves complete'],
  },
  {
    number: 5, key: 'sustain', short: 'Sustain',
    name: 'Optimize, Sustain & Evolve',
    minDays: 30, recommendedDays: [60, 365],
    defaultGates: ['BAU handover accepted', 'Optimization backlog owned', 'Pulse check cadence running'],
  },
];

// Modules = navigation entries. `phases` = when the module is relevant.
// Full-visibility roles always see every module they are allowed to view;
// other roles only see modules relevant to the project's active phase (or `alwaysOn`).
export const MODULES = {
  dashboard: { label: 'Status Dashboard', path: '/', icon: 'LayoutDashboard', phases: [1, 2, 3, 4, 5], alwaysOn: true, view: ALL },
  setup: { label: 'Enterprise Setup', path: '/setup', icon: 'Building2', phases: [1], view: [...FULL_VIS], edit: ADMIN_LEAD },
  timeline: { label: 'Timeline & Tasks', path: '/timeline', icon: 'CalendarRange', phases: [1, 2, 3, 4, 5], alwaysOn: true, view: ALL, edit: ADMIN_LEAD_CM },
  assessments: { label: 'Readiness Assessments', path: '/assessments', icon: 'ClipboardCheck', phases: [1, 5], alwaysOn: true, view: ALL, edit: ADMIN_LEAD_CM },
  videos: { label: 'Workflow Videos', path: '/videos', icon: 'Video', phases: [2], view: ALL, edit: ['platform_admin', 'transformation_lead', 'change_manager', 'champion', 'architect', 'end_user'] },
  pipeline: { label: 'Quick Wins & Agents', path: '/pipeline', icon: 'Bot', phases: [2, 3], view: [...FULL_VIS, 'champion', 'architect'] },
  agents: { label: 'Agent Builder', path: '/agents', icon: 'Sparkles', phases: [1, 2, 3, 4, 5], alwaysOn: true, view: ALL },
  design: { label: 'Design & Governance',path: '/design', icon: 'ShieldCheck', phases: [3, 4], view: [...FULL_VIS, 'architect'] },
  roi: { label: 'ROI Report', path: '/roi', icon: 'TrendingUp', phases: [3, 4, 5], view: [...FULL_VIS] },
  kpis: { label: 'KPI Tracker', path: '/kpis', icon: 'Target', phases: [3, 4, 5], view: [...FULL_VIS, 'architect', 'champion'] },
  usage: { label: 'AI Utilization & Tokens', path: '/usage', icon: 'Cpu', phases: [3, 4, 5], view: [...FULL_VIS, 'architect'] },
  adoption: { label: 'Pilot & Adoption', path: '/adoption', icon: 'Users', phases: [4, 5], view: [...FULL_VIS, 'champion', 'architect', 'end_user'] },
  sustain: { label: 'Optimize & Sustain', path: '/sustain', icon: 'RefreshCw', phases: [5], view: [...FULL_VIS, 'architect', 'champion'] },
  notifications: { label: 'Email Notifications', path: '/notifications', icon: 'Mail', phases: [1, 2, 3, 4, 5], alwaysOn: true, view: ['platform_admin', 'enterprise_admin', 'transformation_lead'], edit: ['platform_admin', 'enterprise_admin', 'transformation_lead'] },
  integrations: { label: 'Power Automate & API', path: '/integrations', icon: 'Webhook', phases: [1, 2, 3, 4, 5], alwaysOn: true, view: ['platform_admin', 'enterprise_admin', 'transformation_lead'] },
};

export function isFullVisibility(role) {
  return !!ROLES[role]?.fullVisibility;
}

export function canViewModule(role, moduleKey, phase) {
  const m = MODULES[moduleKey];
  if (!m || !m.view.includes(role)) return false;
  if (isFullVisibility(role) || m.alwaysOn) return true;
  return m.phases.includes(phase);
}

export function visibleModules(role, phase) {
  return Object.keys(MODULES).filter((k) => canViewModule(role, k, phase));
}
