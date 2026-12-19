// Enterprise directory (Microsoft Entra ID) sync: users, departments, reporting lines, groups, licenses, activity.
//
// Nothing here changes platform users by itself. `syncDirectory` copies the directory into a read-only mirror
// (directoryPerson / directoryGroup). `buildPlan` compares the mirror with the enterprise's platform users and lists
// what would change. `applyPlan` performs only the change types the Enterprise Admin approves.
//
// The app registration is the enterprise's own (application permissions, admin consent):
//   User.Read.All, Group.Read.All, Organization.Read.All  (+ AuditLog.Read.All for sign-in activity, needs Entra P1)
import { db, uid, nowIso, scoped, flushPending } from '../db/store.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { ROLE_KEYS, isFullVisibility } from '../config/roles.js';
import { baseRole } from './access.js';
import { emit } from './events.js';
import { featureOn } from './features.js';

const GRAPH = () => process.env.GRAPH_BASE_URL || 'https://graph.microsoft.com/v1.0';
const LOGIN = () => process.env.ENTRA_LOGIN_BASE || 'https://login.microsoftonline.com';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAGES = 60;
const MAX_GROUP_MEMBER_FETCH = 150;
/** 424 keeps the reason visible in production, where 5xx messages are masked. */
const fail = (message, status = 424) => Object.assign(new Error(message), { status });

export const DETAIL_SETS = {
  profile: 'Department, job title, manager (reporting line), office, country, company, employee ID, cost center, member or guest',
  groups: 'Security and Microsoft 365 group memberships (can decide the role of new people)',
  licenses: 'Assigned Microsoft 365 licenses, including Copilot',
  activity: 'Account enabled or disabled, hire date and last sign-in (sign-in needs AuditLog.Read.All and Entra P1)',
};

export const DEFAULT_OPTIONS = {
  details: { profile: true, groups: true, licenses: true, activity: true },
  includeGuests: false,
  importGroupIds: [], // empty = everyone in the directory may be added
  groupRoles: [], // [{ groupId, role }] first match decides a new person's role
  defaultRole: 'end_user',
  defaultProjectIds: [],
  communityGroupIds: [], // directory groups that become communities (members kept in step)
  autoRefresh: true, // refreshes the mirror daily; never changes platform users
};

// ---------------- Microsoft Graph ----------------
async function token(config, clientSecret) {
  const res = await fetch(`${LOGIN()}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: config.clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
  }).catch((e) => { throw fail(`Microsoft Entra could not be reached: ${e.message}`); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw fail(`Microsoft Entra: ${String(json.error_description || json.error || res.statusText).split('\n')[0]}`);
  return json.access_token;
}

async function get(accessToken, url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url.startsWith('http') ? url : `${GRAPH()}${url}`, { headers: { authorization: `Bearer ${accessToken}`, ...headers }, signal: AbortSignal.timeout(45000) })
      .catch((e) => { throw fail(`Microsoft Graph could not be reached: ${e.message}`); });
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 2, 20) * 1000));
      continue;
    }
    const text = await res.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = text; }
    if (!res.ok) throw Object.assign(fail(`Microsoft Graph ${res.status}: ${body?.error?.message || res.statusText}`), { graphStatus: res.status });
    return body;
  }
}

async function all(accessToken, url, headers) {
  const out = [];
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const page = await get(accessToken, url, headers);
    out.push(...(page.value || []));
    url = page['@odata.nextLink'];
  }
  return out;
}

const BASE_FIELDS = ['id', 'displayName', 'mail', 'userPrincipalName', 'userType', 'accountEnabled'];
const PROFILE_FIELDS = ['department', 'jobTitle', 'officeLocation', 'country', 'companyName', 'employeeId', 'employeeType', 'employeeOrgData'];

/** What the app registration is allowed to read. Used by "Test connection". */
export async function testConnection(config, clientSecret) {
  const t = await token(config, clientSecret);
  const check = async (label, fn) => { try { return { label, ok: true, detail: await fn() }; } catch (e) { return { label, ok: false, detail: e.message.replace(/^Microsoft Graph \d+: /, '') }; } };
  const results = [
    await check('Users (User.Read.All)', async () => { const r = await get(t, '/users?$top=1&$select=id'); return r.value?.length ? 'readable' : 'no users returned'; }),
    await check('Groups (Group.Read.All)', async () => { await get(t, '/groups?$top=1&$select=id'); return 'readable'; }),
    await check('Licenses (Organization.Read.All)', async () => `${(await get(t, '/subscribedSkus')).value?.length ?? 0} license types`),
    await check('Sign-in activity (AuditLog.Read.All, optional)', async () => { await get(t, '/users?$top=1&$select=id,signInActivity'); return 'readable'; }),
  ];
  const org = await get(t, '/organization?$select=displayName').then((r) => r.value?.[0]?.displayName).catch(() => null);
  const count = await get(t, '/users/$count', { ConsistencyLevel: 'eventual' }).then((n) => Number(n)).catch(() => NaN);
  return { ok: results[0].ok, organization: org, userCount: Number.isFinite(count) ? count : undefined, permissions: results };
}

function personOf(u, skuNames) {
  const licenses = (u.assignedLicenses || []).map((l) => skuNames.get(l.skuId)).filter(Boolean);
  return {
    oid: u.id,
    email: String(u.mail || u.userPrincipalName || '').trim().toLowerCase(),
    upn: String(u.userPrincipalName || '').toLowerCase(),
    name: u.displayName || '',
    department: u.department || '',
    title: u.jobTitle || '',
    officeLocation: u.officeLocation || '',
    country: u.country || '',
    company: u.companyName || '',
    employeeId: u.employeeId || '',
    costCenter: u.employeeOrgData?.costCenter || '',
    division: u.employeeOrgData?.division || '',
    employeeType: u.employeeType || '',
    userType: u.userType || 'Member',
    enabled: u.accountEnabled !== false,
    hireDate: u.employeeHireDate ? String(u.employeeHireDate).slice(0, 10) : '',
    lastSignIn: u.signInActivity?.lastSuccessfulSignInDateTime || u.signInActivity?.lastSignInDateTime || '',
    managerOid: u.manager?.id || '',
    licenses,
    hasCopilot: licenses.some((l) => /copilot/i.test(l)),
    groupIds: [],
  };
}

/** Entra gives part numbers like "SPE_E5"; keep them readable rather than guessing product names. */
const prettySku = (part) => String(part || '').replace(/_/g, ' ').trim();

export async function fetchDirectory(config, clientSecret, options) {
  const d = { ...DEFAULT_OPTIONS.details, ...(options.details || {}) };
  const accessToken = await token(config, clientSecret);
  const warnings = [];

  const skuNames = new Map();
  if (d.licenses) {
    try { for (const s of (await get(accessToken, '/subscribedSkus')).value || []) skuNames.set(s.skuId, prettySku(s.skuPartNumber)); } catch (e) { warnings.push(`Licenses were skipped: ${e.message}`); }
  }

  const fields = [...BASE_FIELDS, ...(d.profile ? PROFILE_FIELDS : []), ...(d.licenses ? ['assignedLicenses'] : []), ...(d.activity ? ['employeeHireDate'] : [])];
  const query = (extra = []) => `/users?$top=100&$select=${[...fields, ...extra].join(',')}${d.profile ? '&$expand=manager($select=id)' : ''}`;
  let users;
  if (d.activity) {
    try { users = await all(accessToken, query(['signInActivity'])); } catch (e) {
      if (e.graphStatus !== 403 && e.graphStatus !== 400) throw e;
      warnings.push('Last sign-in was skipped: the app needs AuditLog.Read.All and the directory needs Microsoft Entra ID P1.');
      users = await all(accessToken, query());
    }
  } else users = await all(accessToken, query());

  const people = users.map((u) => personOf(u, skuNames)).filter((p) => p.email);
  const byOid = new Map(people.map((p) => [p.oid, p]));

  let groups = [];
  if (d.groups) {
    try {
      const raw = await all(accessToken, '/groups?$top=200&$select=id,displayName,mail,description,groupTypes,securityEnabled,mailEnabled');
      groups = raw.map((g) => ({ oid: g.id, name: g.displayName || '', mail: g.mail || '', description: g.description || '', kind: g.groupTypes?.includes('Unified') ? 'Microsoft 365' : g.securityEnabled ? 'Security' : g.mailEnabled ? 'Distribution' : 'Other', memberOids: null }));
      // Memberships need one call per group. Groups the admin picked come first, the rest up to a cap.
      const picked = new Set([...(options.importGroupIds || []), ...(options.groupRoles || []).map((r) => r.groupId)]);
      const order = [...groups.filter((g) => picked.has(g.oid)), ...groups.filter((g) => !picked.has(g.oid))].slice(0, MAX_GROUP_MEMBER_FETCH);
      if (groups.length > order.length) warnings.push(`Only the first ${MAX_GROUP_MEMBER_FETCH} of ${groups.length} groups had their members read. Pick the groups you need under "People to add" and "Roles from groups" to be sure they are included.`);
      let next = 0;
      await Promise.all(Array.from({ length: 5 }, async () => {
        while (next < order.length) {
          const g = order[next++];
          try { g.memberOids = (await all(accessToken, `/groups/${g.oid}/members/microsoft.graph.user?$select=id&$top=999`)).map((m) => m.id); } catch (e) { warnings.push(`Members of "${g.name}" could not be read: ${e.message}`); }
        }
      }));
      for (const g of groups) for (const oid of g.memberOids || []) byOid.get(oid)?.groupIds.push(g.oid);
    } catch (e) { warnings.push(`Groups were skipped: ${e.message}`); groups = []; }
  }
  return { people, groups: groups.map(({ memberOids, ...g }) => ({ ...g, memberCount: memberOids ? memberOids.length : null })), warnings };
}

// ---------------- Mirror ----------------
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** True when every mirrored field already holds the directory's value (the store adds its own bookkeeping fields). */
const unchanged = (cur, item) => Object.keys(item).every((k) => same(cur[k], item[k]));

/** Writes only what changed, so a daily refresh of a large directory stays cheap. */
function upsert(coll, tenantId, prefix, items, now) {
  const existing = new Map(db.where(coll, (r) => r.tenantId === tenantId).map((r) => [r.oid, r]));
  let added = 0; let changed = 0; let removed = 0;
  for (const item of items) {
    const cur = existing.get(item.oid);
    existing.delete(item.oid);
    if (!cur) { db.insert(coll, { id: `${prefix}_${item.oid}`, tenantId, ...item, removed: false, syncedAt: now }); added++; }
    else if (cur.removed || !unchanged(cur, item)) { db.update(coll, cur.id, { ...item, removed: false, syncedAt: now }); changed++; }
  }
  for (const gone of existing.values()) if (!gone.removed) { db.update(coll, gone.id, { removed: true, syncedAt: now }); removed++; }
  return { added, changed, removed };
}

const secretOf = (c) => decryptSecret(c.secrets?.clientSecret);
export const connectionOf = (tenantId) => db.where('directoryConnection', (c) => c.tenantId === tenantId)[0] || null;

export async function syncDirectory(conn, { actor } = {}) {
  const t = conn.tenantId;
  try {
    const secret = secretOf(conn);
    if (!secret) throw fail('The client secret is unreadable. Enter it again.');
    const { people, groups, warnings } = await fetchDirectory(conn.config, secret, { ...DEFAULT_OPTIONS, ...conn.options });
    const now = nowIso();
    const p = upsert('directoryPerson', t, 'dp', people, now);
    const g = upsert('directoryGroup', t, 'dg', groups, now);
    const stats = { people: people.length, groups: groups.length, added: p.added, changed: p.changed, removed: p.removed };
    db.update('directoryConnection', conn.id, { lastSyncAt: now, lastStatus: 'ok', lastError: null, lastStats: stats, lastWarnings: warnings.slice(0, 10) });
    emit('directory.synced', { tenantId: t, entity: 'directory', record: { people: people.length, groups: groups.length }, actor: actor || { id: 'directory', name: 'Directory sync', role: 'integration' } });
    try { alertLeavers(t); } catch (e) { console.warn(`[directory] leaver alert ${e.message}`); }
    return { ...stats, groupChanges: g, warnings };
  } catch (e) {
    db.update('directoryConnection', conn.id, { lastSyncAt: nowIso(), lastStatus: 'error', lastError: String(e.message || e).slice(0, 500) });
    throw e.status ? e : fail(e.message);
  }
}

/**
 * Tells subscribers (for example a Power Automate flow) once per person when someone who is leaving still owns agents,
 * tasks, issues or KPIs, so the work can be handed over.
 */
function alertLeavers(tenantId) {
  const conn = connectionOf(tenantId);
  const seen = new Set(conn?.alertedLeavers || []);
  const fresh = buildPlan(tenantId).leavers.filter((l) => Object.values(l.owns).some(Boolean) && !seen.has(l.email));
  if (!fresh.length) return;
  db.update('directoryConnection', conn.id, { alertedLeavers: [...seen, ...fresh.map((l) => l.email)] });
  emit('directory.leaverOwnsItems', { tenantId, entity: 'directory', record: { people: fresh.map(({ name, email, reason, owns }) => ({ name, email, reason, owns })) }, actor: { id: 'directory', name: 'Directory sync', role: 'integration' } });
}

/** A role the directory may give: any built-in except the admin roles, or one of the enterprise's own. */
function assignable(tenantId, role) {
  const t = db.get('tenant', tenantId);
  return !!role && ((ROLE_KEYS.includes(role) && !['platform_admin', 'enterprise_admin'].includes(role)) || !!t?.customRoles?.[role]);
}

export function cleanOptions(o, tenantId) {
  if (!o || typeof o !== 'object') return {};
  const out = {};
  if (o.details && typeof o.details === 'object') out.details = Object.fromEntries(Object.keys(DETAIL_SETS).map((k) => [k, o.details[k] !== false]));
  if (o.includeGuests !== undefined) out.includeGuests = !!o.includeGuests;
  if (o.autoRefresh !== undefined) out.autoRefresh = !!o.autoRefresh;
  if (Array.isArray(o.importGroupIds)) out.importGroupIds = [...new Set(o.importGroupIds.map(String))].slice(0, 200);
  if (Array.isArray(o.groupRoles)) out.groupRoles = o.groupRoles.filter((r) => r?.groupId && assignable(tenantId, r.role)).map((r) => ({ groupId: String(r.groupId), role: r.role })).slice(0, 100);
  if (o.defaultRole !== undefined) { if (!assignable(tenantId, o.defaultRole)) throw fail('Choose a valid default role', 400); out.defaultRole = o.defaultRole; }
  if (Array.isArray(o.communityGroupIds)) out.communityGroupIds = [...new Set(o.communityGroupIds.map(String))].slice(0, 100);
  if (Array.isArray(o.defaultProjectIds)) out.defaultProjectIds = o.defaultProjectIds.filter((id) => db.get('project', id)?.tenantId === tenantId);
  return out;
}

export function saveConnection(tenantId, { config, clientSecret, options }, actor) {
  const cur = connectionOf(tenantId);
  if (!GUID.test(String(config?.tenantId || '').trim()) || !GUID.test(String(config?.clientId || '').trim())) throw fail('Enter the Entra tenant ID and the application (client) ID. Both look like 00000000-0000-0000-0000-000000000000', 400);
  const secret = String(clientSecret || '').trim();
  if (!secret && !cur?.secrets?.clientSecret) throw fail('Enter the client secret', 400);
  const patch = {
    config: { tenantId: config.tenantId.trim().toLowerCase(), clientId: config.clientId.trim().toLowerCase() },
    secrets: { clientSecret: secret ? encryptSecret(secret) : cur.secrets.clientSecret },
    options: { ...DEFAULT_OPTIONS, ...(cur?.options || {}), ...cleanOptions(options, tenantId) },
    updatedBy: actor?.name,
  };
  return cur ? db.update('directoryConnection', cur.id, patch) : db.insert('directoryConnection', { id: uid('dirc'), tenantId, ...patch, lastStatus: 'never', createdBy: actor?.name });
}

// ---------------- Plan ----------------
const PROFILE_TO_USER = { department: 'department', officeLocation: 'officeLocation', country: 'country', employeeType: 'employeeType', costCenter: 'costCenter', employeeId: 'employeeId' };
export const CATEGORIES = ['businessUnits', 'newPeople', 'updatePeople', 'reportingLines', 'leavers', 'seats', 'communities', 'waves'];
const lc = (s) => String(s || '').trim().toLowerCase();

/** Projects that directory-driven records (communities, seats, waves) are written to. */
const targetProjects = (tenantId, options) => {
  const all = db.where('project', (p) => p.tenantId === tenantId);
  return options.defaultProjectIds?.length ? all.filter((p) => options.defaultProjectIds.includes(p.id)) : all;
};
/** The enterprise's Microsoft 365 Copilot entry in the AI tech stack, if it has one. */
const copilotStack = (tenantId) => db.where('techStack', (t) => t.tenantId === tenantId && /copilot/i.test(t.name) && /365|microsoft/i.test(`${t.name} ${t.vendor}`))[0] || null;

/** What a person who is leaving still owns on the platform. */
function ownedBy(tenantId, userId) {
  const mine = (coll, pred = () => true) => db.where(coll, (r) => r.tenantId === tenantId && pred(r)).length;
  return {
    agents: mine('agent', (a) => a.ownerId === userId),
    tasks: mine('task', (t) => t.assigneeId === userId && t.status !== 'Done'),
    issues: mine('issue', (i) => i.assigneeId === userId && !['Resolved', 'Closed'].includes(i.status)),
    kpis: mine('kpi', (k) => k.ownerId === userId),
  };
}

function roleFor(options, person) {
  const hit = (options.groupRoles || []).find((r) => person.groupIds.includes(r.groupId));
  return hit?.role || options.defaultRole || 'end_user';
}

export function buildPlan(tenantId) {
  const conn = connectionOf(tenantId);
  const options = { ...DEFAULT_OPTIONS, ...(conn?.options || {}) };
  const people = db.where('directoryPerson', (p) => p.tenantId === tenantId);
  const live = people.filter((p) => !p.removed);
  const users = db.where('user', (u) => u.tenantId === tenantId);
  const byEmail = new Map(users.map((u) => [lc(u.email), u]));
  const personByOid = new Map(people.map((p) => [p.oid, p]));
  const bus = db.where('businessUnit', (b) => b.tenantId === tenantId);
  const buByName = new Map(bus.map((b) => [lc(b.name), b]));
  const scope = new Set(options.importGroupIds || []);
  const inScope = (p) => !scope.size || p.groupIds.some((g) => scope.has(g));

  const matched = live.map((p) => ({ p, u: byEmail.get(p.email) })).filter((x) => x.u);
  const eligible = live.filter((p) => !byEmail.has(p.email) && p.enabled && (options.includeGuests || p.userType !== 'Guest'));
  const candidates = eligible.filter(inScope);
  const platformEmails = new Set(db.all('user').filter((x) => x.tenantId !== tenantId).map((x) => lc(x.email)));
  const takenElsewhere = candidates.filter((p) => platformEmails.has(p.email));
  const creatable = candidates.filter((p) => !platformEmails.has(p.email));

  const departments = new Map();
  for (const p of [...creatable, ...matched.map((x) => x.p)]) {
    const d = p.department.trim();
    if (d) departments.set(lc(d), { name: d, count: (departments.get(lc(d))?.count || 0) + 1 });
  }
  const newBus = [...departments].filter(([k]) => !buByName.has(k)).map(([, v]) => v).sort((a, b) => b.count - a.count);

  const managerEmail = (p) => personByOid.get(p.managerOid)?.email || '';
  const updates = [];
  const lines = [];
  for (const { p, u } of matched) {
    const changes = {};
    if (p.title && p.title !== u.title) changes.title = [u.title || '', p.title];
    for (const [from, to] of Object.entries(PROFILE_TO_USER)) if (p[from] && p[from] !== u[to]) changes[to] = [u[to] || '', p[from]];
    const bu = p.department && buByName.get(lc(p.department));
    if (bu && bu.id !== u.buId) changes.businessUnit = [bus.find((b) => b.id === u.buId)?.name || '', bu.name];
    if (!u.directoryOid) changes.linked = ['', 'linked to directory'];
    if (Object.keys(changes).length) updates.push({ email: u.email, name: u.name, changes });
    const mEmail = managerEmail(p);
    const mgr = byEmail.get(mEmail);
    // The manager may be someone who is about to be added; the line is then set when both exist.
    if (mEmail && mEmail !== u.email && (mgr ? mgr.id !== u.managerId : creatable.some((c) => c.email === mEmail))) {
      lines.push({ email: u.email, name: u.name, manager: personByOid.get(p.managerOid).name, managerEmail: mEmail, from: users.find((x) => x.id === u.managerId)?.name || '' });
    }
  }
  const creatableEmails = new Set(creatable.map((c) => c.email));
  const newLines = creatable.filter((p) => byEmail.has(managerEmail(p)) || creatableEmails.has(managerEmail(p))).map((p) => ({ email: p.email, name: p.name, manager: personByOid.get(p.managerOid).name, managerEmail: managerEmail(p), from: '' }));

  const protectedRole = (u) => ['platform_admin', 'enterprise_admin'].includes(u.role);
  const leavers = matched.filter(({ p, u }) => !u.disabled && !protectedRole(u) && !p.enabled).map(({ u }) => ({ id: u.id, email: u.email, name: u.name, reason: 'Account disabled in the directory' }))
    .concat(users.filter((u) => u.directoryOid && !u.disabled && !protectedRole(u) && personByOid.get(u.directoryOid)?.removed).map((u) => ({ id: u.id, email: u.email, name: u.name, reason: 'Removed from the directory' })))
    .map(({ id, ...l }) => ({ ...l, owns: ownedBy(tenantId, id) }));

  // Copilot seats per department, communities from groups, and a rollout wave per department.
  const projects = targetProjects(tenantId, options);
  const stack = copilotStack(tenantId);
  const seatCount = new Map();
  for (const p of live) if (p.enabled && p.hasCopilot && p.department.trim()) seatCount.set(lc(p.department), { department: p.department.trim(), seats: (seatCount.get(lc(p.department))?.seats || 0) + 1 });
  const seats = !projects.length ? [] : [...seatCount].filter(([k, s]) => {
    const bu = buByName.get(k);
    return !(stack && bu && projects.every((pr) => db.where('licenseAllocation', (l) => l.tenantId === tenantId && l.projectId === pr.id && l.techStackId === stack.id && l.buId === bu.id && l.licensedSeats === s.seats).length));
  }).map(([, s]) => s);

  const groupByOid = new Map(db.where('directoryGroup', (g) => g.tenantId === tenantId && !g.removed).map((g) => [g.oid, g]));
  const communities = !projects.length ? [] : (options.communityGroupIds || []).map((oid) => groupByOid.get(oid)).filter(Boolean).map((g) => {
    const emails = live.filter((p) => p.groupIds.includes(g.oid) && (byEmail.has(p.email) || creatableEmails.has(p.email))).map((p) => p.email);
    const wanted = new Set(emails.map((e) => byEmail.get(e)?.id));
    const existing = projects.map((pr) => db.where('community', (c) => c.tenantId === tenantId && c.projectId === pr.id && c.groupOid === g.oid)[0]);
    const stale = existing.some((c) => !c || (c.memberIds || []).length !== wanted.size || (c.memberIds || []).some((id) => !wanted.has(id)));
    return { name: g.name, groupOid: g.oid, members: emails.length, action: existing.every((c) => !c) ? 'create' : 'update', stale };
  }).filter((r) => r.stale && r.members > 0).map(({ stale, ...r }) => r);

  const waves = [...departments].filter(([k]) => {
    const bu = buByName.get(k);
    return projects.some((pr) => !bu || !db.where('scalingWave', (w) => w.tenantId === tenantId && w.projectId === pr.id && (w.buIds || []).includes(bu.id)).length);
  }).map(([, v]) => ({ department: v.name, people: v.count })).sort((a, b) => b.people - a.people).slice(0, 30);

  return {
    options, connected: !!conn, syncedAt: conn?.lastSyncAt || null,
    businessUnits: newBus,
    newPeople: creatable.map((p) => ({ email: p.email, name: p.name, title: p.title, department: p.department, role: roleFor(options, p) })),
    updatePeople: updates,
    reportingLines: [...lines, ...newLines],
    leavers, seats, communities, waves,
    notes: { notInScope: eligible.length - candidates.length, registeredElsewhere: takenElsewhere.map((p) => p.email) },
  };
}

/** Applies only the approved categories. Returns what was done. */
export function applyPlan(tenantId, include, actor) {
  const want = new Set((include || []).filter((c) => CATEGORIES.includes(c)));
  if (!want.size) throw fail('Choose what to apply', 400);
  const plan = buildPlan(tenantId);
  const opts = plan.options;
  const done = { businessUnits: 0, newPeople: 0, updatePeople: 0, reportingLines: 0, leavers: 0, seats: 0, communities: 0, waves: 0 };
  const repo = scoped({ tenantId });
  const now = nowIso();

  if (want.has('businessUnits')) {
    for (const b of plan.businessUnits) {
      repo.insert('businessUnit', { id: uid('bu'), name: b.name, code: b.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'BU', headName: '', headcount: b.count, parentBuId: null, source: 'directory' });
      done.businessUnits++;
    }
  }
  const bus = db.where('businessUnit', (b) => b.tenantId === tenantId);
  const buFor = (department) => bus.find((b) => lc(b.name) === lc(department))?.id || null;
  const userBy = (email) => db.where('user', (r) => r.tenantId === tenantId && lc(r.email) === email)[0];
  const personBy = (email) => db.where('directoryPerson', (p) => p.tenantId === tenantId && p.email === email)[0];
  const stamp = (p) => ({ directoryOid: p.oid, directorySyncedAt: now });
  const profileFields = (p) => Object.fromEntries(Object.entries(PROFILE_TO_USER).filter(([from]) => p[from]).map(([from, to]) => [to, p[from]]));

  if (want.has('newPeople')) {
    for (const n of plan.newPeople) {
      const p = personBy(n.email);
      if (!p || db.all('user').some((x) => lc(x.email) === n.email)) continue;
      const role = baseRole(tenantId, n.role);
      db.insert('user', {
        id: uid('usr'), tenantId, name: p.name || n.email.split('@')[0], email: n.email, role, ...(role === n.role ? {} : { customRole: n.role }),
        title: p.title, buId: buFor(p.department), allProjects: isFullVisibility(role), projectIds: isFullVisibility(role) ? [] : [...(opts.defaultProjectIds || [])],
        ...profileFields(p), ...stamp(p), source: 'directory',
      });
      done.newPeople++;
    }
  }
  if (want.has('updatePeople')) {
    for (const x of plan.updatePeople) {
      const u = userBy(x.email); const p = personBy(x.email);
      if (!u || !p) continue;
      db.update('user', u.id, { ...(p.title ? { title: p.title } : {}), ...profileFields(p), ...(buFor(p.department) ? { buId: buFor(p.department) } : {}), ...stamp(p) });
      done.updatePeople++;
    }
  }
  if (want.has('reportingLines')) {
    // Recomputed after people were added, so new people get their manager in the same step.
    for (const l of buildPlan(tenantId).reportingLines) {
      const u = userBy(l.email); const m = userBy(l.managerEmail);
      if (u && m && u.id !== m.id) { db.update('user', u.id, { managerId: m.id }); done.reportingLines++; }
    }
  }
  if (want.has('leavers')) {
    for (const l of plan.leavers) {
      const u = userBy(l.email);
      if (u) { db.update('user', u.id, { disabled: true, disabledReason: l.reason }); done.leavers++; }
    }
  }
  const projects = targetProjects(tenantId, opts);
  const buNamed = (name) => db.where('businessUnit', (b) => b.tenantId === tenantId && lc(b.name) === lc(name))[0];
  if (want.has('seats') && plan.seats.length) {
    const stack = copilotStack(tenantId) || repo.insert('techStack', { id: uid('ts'), name: 'Microsoft 365 Copilot', vendor: 'Microsoft', category: 'Assistant', models: [], status: 'Active', source: 'directory' });
    for (const pr of projects) {
      const r = scoped({ tenantId, projectId: pr.id });
      for (const s of plan.seats) {
        const bu = buNamed(s.department);
        if (!bu) continue;
        const cur = r.list('licenseAllocation', (l) => l.techStackId === stack.id && l.buId === bu.id)[0];
        if (cur) r.update('licenseAllocation', cur.id, { licensedSeats: s.seats });
        else r.insert('licenseAllocation', { id: uid('lic'), techStackId: stack.id, buId: bu.id, licensedSeats: s.seats, monthlyCostPerSeat: null, source: 'directory' });
        done.seats++;
      }
    }
  }
  if (want.has('communities')) {
    const live = db.where('directoryPerson', (p) => p.tenantId === tenantId && !p.removed);
    const idByEmail = new Map(db.where('user', (u) => u.tenantId === tenantId).map((u) => [lc(u.email), u.id]));
    for (const c of plan.communities) {
      const memberIds = live.filter((p) => p.groupIds.includes(c.groupOid)).map((p) => idByEmail.get(p.email)).filter(Boolean);
      for (const pr of projects) {
        const r = scoped({ tenantId, projectId: pr.id });
        const cur = r.list('community', (x) => x.groupOid === c.groupOid)[0];
        if (cur) r.update('community', cur.id, { memberIds });
        else r.insert('community', { id: uid('com'), name: c.name, type: 'Directory group', buId: null, memberIds, description: `Kept in step with the directory group "${c.name}"`, groupOid: c.groupOid, source: 'directory' });
      }
      done.communities++;
    }
  }
  if (want.has('waves')) {
    for (const w of plan.waves) {
      const bu = buNamed(w.department);
      if (!bu) continue;
      for (const pr of projects) {
        const r = scoped({ tenantId, projectId: pr.id });
        if (r.list('scalingWave', (x) => (x.buIds || []).includes(bu.id)).length) continue;
        r.insert('scalingWave', { id: uid('wav'), name: `${bu.name} rollout`, buIds: [bu.id], targetUsers: w.people, onboardedUsers: 0, status: 'Planned', source: 'directory' });
      }
      done.waves++;
    }
  }
  emit('directory.applied', { tenantId, entity: 'directory', record: done, actor });
  return done;
}

// ---------------- Views ----------------
export function orgChart(tenantId) {
  const live = db.where('directoryPerson', (p) => p.tenantId === tenantId && !p.removed && p.enabled);
  const ids = new Set(live.map((p) => p.oid));
  const onPlatform = new Set(db.where('user', (u) => u.tenantId === tenantId).map((u) => lc(u.email)));
  return live.map((p) => ({ id: p.oid, name: p.name, title: p.title, department: p.department, managerId: ids.has(p.managerOid) ? p.managerOid : null, onPlatform: onPlatform.has(p.email), guest: p.userType === 'Guest' }));
}

export function summary(tenantId) {
  const live = db.where('directoryPerson', (p) => p.tenantId === tenantId && !p.removed);
  const count = (fn) => {
    const m = new Map();
    for (const p of live) for (const k of [].concat(fn(p))) if (k) m.set(k, (m.get(k) || 0) + 1);
    return [...m].map(([name, people]) => ({ name, people })).sort((a, b) => b.people - a.people);
  };
  const stale = Date.now() - 90 * 86400000;
  const withSignIn = live.filter((p) => p.lastSignIn);
  // People who hold a license but have not signed in for 90 days (Copilot licenses first). Sign-in is Entra's, not Copilot's own usage.
  const idle = !withSignIn.length ? [] : live.filter((p) => p.enabled && p.userType !== 'Guest' && p.licenses.length && (!p.lastSignIn || new Date(p.lastSignIn).getTime() < stale))
    .sort((a, b) => (b.hasCopilot - a.hasCopilot) || String(a.lastSignIn).localeCompare(String(b.lastSignIn)));
  return {
    licensedInactiveCount: idle.length,
    licensedInactive: idle.slice(0, 200).map((p) => ({ name: p.name, email: p.email, department: p.department, lastSignIn: p.lastSignIn, copilot: p.hasCopilot, licenses: p.licenses })),
    people: live.length, enabled: live.filter((p) => p.enabled).length, disabled: live.filter((p) => !p.enabled).length, guests: live.filter((p) => p.userType === 'Guest').length,
    withManager: live.filter((p) => p.managerOid).length, copilotLicensed: live.filter((p) => p.hasCopilot).length,
    inactive90d: withSignIn.filter((p) => p.enabled && new Date(p.lastSignIn).getTime() < stale).length, hasSignInData: withSignIn.length > 0,
    departments: count((p) => p.department), countries: count((p) => p.country), licenses: count((p) => p.licenses),
    copilotByDepartment: count((p) => (p.hasCopilot ? p.department || 'No department' : null)),
  };
}

/**
 * AI spend of the last 30 days per cost center. Usage and licenses are recorded per business unit, so each business
 * unit's spend is shared between cost centers in proportion to the cost centers of the people in that department.
 */
export function costCenters(tenantId) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const people = db.where('directoryPerson', (p) => p.tenantId === tenantId && !p.removed && p.enabled);
  const bus = db.where('businessUnit', (b) => b.tenantId === tenantId);
  const rows = new Map();
  const row = (cc) => { if (!rows.has(cc)) rows.set(cc, { costCenter: cc, people: 0, copilotSeats: 0, tokenCost: 0, licenseCost: 0 }); return rows.get(cc); };
  for (const p of people) { const r = row(p.costCenter || '(none)'); r.people++; if (p.hasCopilot) r.copilotSeats++; }
  for (const bu of bus) {
    const inBu = people.filter((p) => lc(p.department) === lc(bu.name));
    if (!inBu.length) continue;
    const token = db.where('usageRecord', (r) => r.tenantId === tenantId && r.buId === bu.id && r.date > since).reduce((n, r) => n + (r.cost || 0), 0);
    const license = db.where('licenseAllocation', (l) => l.tenantId === tenantId && l.buId === bu.id).reduce((n, l) => n + (l.licensedSeats || 0) * (l.monthlyCostPerSeat || 0), 0);
    for (const p of inBu) { const r = row(p.costCenter || '(none)'); r.tokenCost += token / inBu.length; r.licenseCost += license / inBu.length; }
  }
  return [...rows.values()].map((r) => ({ ...r, tokenCost: Math.round(r.tokenCost), licenseCost: Math.round(r.licenseCost), total: Math.round(r.tokenCost + r.licenseCost) })).sort((a, b) => b.total - a.total || b.people - a.people);
}

/** Everyone who reports to a person, directly or through others (reporting lines set by the directory or by hand). */
export function reportsOf(tenantId, userId) {
  const users = db.where('user', (u) => u.tenantId === tenantId && !u.disabled);
  const kids = new Map();
  for (const u of users) if (u.managerId) kids.set(u.managerId, [...(kids.get(u.managerId) || []), u]);
  const out = [];
  const seen = new Set([userId]);
  let level = [userId];
  for (let depth = 1; depth <= 6 && level.length; depth++) {
    level = level.flatMap((id) => kids.get(id) || []).filter((u) => !seen.has(u.id)).map((u) => { seen.add(u.id); out.push({ user: u, depth }); return u.id; });
  }
  return out;
}

// ---------------- Daily refresh ----------------
/** Refreshes the mirror only. Platform users change only when an admin applies a plan. */
export function startDirectoryRefresh() {
  const run = async () => {
    const due = db.all('directoryConnection').filter((c) => featureOn(c.tenantId, 'directory') && c.options?.autoRefresh !== false && (!c.lastSyncAt || Date.now() - new Date(c.lastSyncAt).getTime() > 24 * 3600000));
    for (const c of due) {
      try { await syncDirectory(c); } catch (e) { console.warn(`[directory] ${c.tenantId} ${e.message}`); }
    }
    if (due.length) await flushPending().catch((e) => console.error('Persist failed', e));
  };
  setTimeout(run, 90000);
  return setInterval(run, 3600000);
}
