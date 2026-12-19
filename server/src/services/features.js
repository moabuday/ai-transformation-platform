// What each enterprise has bought: a package of features, plus per-enterprise exceptions.
// Only the Platform Admin changes these. A feature that is off is hidden and stops working for everyone
// in that enterprise; its data is kept and comes back when the feature is switched on again.
import { db } from '../db/store.js';

/** `page` features are menu entries (same key as the module); `addon` features live inside a page. */
export const FEATURES = {
  timeline: { label: 'Timeline & Tasks', kind: 'page' },
  assessments: { label: 'Readiness Assessments', kind: 'page' },
  videos: { label: 'Workflow Videos', kind: 'page' },
  adoption: { label: 'Pilot & Adoption', kind: 'page' },
  pipeline: { label: 'Quick Wins & Agents', kind: 'page' },
  design: { label: 'Design & Governance', kind: 'page' },
  kpis: { label: 'KPI Tracker', kind: 'page' },
  roi: { label: 'ROI Report', kind: 'page' },
  sustain: { label: 'Optimize & Sustain', kind: 'page' },
  agents: { label: 'Agent Builder', kind: 'page' },
  integrations: { label: 'Power Automate & API', kind: 'page' },
  usage: { label: 'AI Utilization & Tokens', kind: 'page' },
  notifications: { label: 'Email notifications', kind: 'page' },
  customRoles: { label: 'Custom roles & permissions', kind: 'addon' },
  aiConnectors: { label: 'AI connectors (automatic token sync)', kind: 'addon', requires: 'usage' },
  sso: { label: 'Identity & SSO', kind: 'addon' },
  externalStorage: { label: 'SharePoint / SQL data storage', kind: 'addon' },
  directory: { label: 'Company directory sync (users, org chart, groups)', kind: 'addon' },
};

const BASIC = ['timeline', 'assessments', 'videos', 'adoption'];
const STANDARD = [...BASIC, 'pipeline', 'design', 'kpis', 'roi', 'sustain', 'customRoles', 'notifications'];
/** Packages that always exist. The Platform Admin can rename them and change what they contain. */
const BUILT_IN = [
  { id: 'basic', name: 'Basic', features: BASIC },
  { id: 'standard', name: 'Standard', features: STANDARD },
  { id: 'full', name: 'Full', features: Object.keys(FEATURES) },
];
export const BUILT_IN_IDS = BUILT_IN.map((p) => p.id);
/** Enterprises onboarded before packages existed have none recorded, which means this one. */
const LEGACY = 'full';
export const DEFAULT_FOR_NEW = 'standard';

export function packages() {
  const saved = db.all('featurePackage');
  return [
    ...BUILT_IN.map((p) => ({ ...p, ...saved.find((s) => s.id === p.id), builtIn: true })),
    ...saved.filter((s) => !BUILT_IN_IDS.includes(s.id)).map((s) => ({ ...s, builtIn: false })),
  ];
}
export const packageById = (id) => packages().find((p) => p.id === id);
export const packageOf = (tenant) => packageById(tenant?.packageId) || packageById(LEGACY);

export const cleanFeatureList = (list) => Object.keys(FEATURES).filter((k) => Array.isArray(list) && list.includes(k));

/** The effective on/off map for a package and a set of exceptions. */
export function resolveFeatures(pkg, overrides = {}) {
  const on = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, overrides[k] ?? pkg.features.includes(k)]));
  for (const [k, f] of Object.entries(FEATURES)) if (f.requires && !on[f.requires]) on[k] = false;
  return on;
}
export const featuresOf = (tenant) => resolveFeatures(packageOf(tenant), tenant?.featureOverrides);

/** Keys outside the catalogue (dashboard, setup) are always on. */
export function featureOn(tenantId, key) {
  if (!FEATURES[key] || !tenantId) return true;
  const t = db.get('tenant', tenantId);
  return t ? featuresOf(t)[key] : true;
}
