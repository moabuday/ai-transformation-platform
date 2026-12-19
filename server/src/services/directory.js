// Enterprise directory integration: search the enterprise's own Microsoft Entra ID users and groups through
// Microsoft Graph, so admins pick people instead of copying their details, and add whole groups at once.
//
// Each enterprise registers one app in its own Entra tenant with the Graph application permissions
// User.Read.All and GroupMember.Read.All (admin consent granted) and a client secret. The tenant ID comes from
// Enterprise Setup → Identity & SSO; the client ID and secret are kept in the central `tenantDirectory`
// collection (secret encrypted), never sent back to the browser.
import { db, uid, nowIso } from '../db/store.js';
import { encryptSecret, decryptSecret } from './secrets.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USER_FIELDS = 'id,displayName,mail,userPrincipalName,jobTitle,department,accountEnabled';
const GROUP_FIELDS = 'id,displayName,description,mail,groupTypes,securityEnabled,mailEnabled';
/** Upper bound on the members read from one group, to keep a request within the API's time limit. */
export const MAX_GROUP_MEMBERS = 2000;

/** 424, not 5xx: the reason must survive production's masking of server errors. */
const fail = (message, status = 424) => Object.assign(new Error(message), { status });
const recordOf = (tenantId) => db.where('tenantDirectory', (r) => r.tenantId === tenantId)[0] || null;

/** The Entra tenant this enterprise signs in with (from its SSO settings). */
export const entraTenantOf = (tenant) => (tenant?.sso?.provider === 'microsoft' ? tenant.sso.entraTenantId || '' : '');

export function directoryView(tenant) {
  const r = recordOf(tenant.id);
  const entraTenantId = entraTenantOf(tenant);
  return {
    provider: 'microsoft',
    entraTenantId,
    clientId: r?.clientId || '',
    hasSecret: !!r?.secret,
    enabled: !!r?.enabled,
    connected: !!(r?.enabled && r?.secret && entraTenantId),
    connectedAt: r?.connectedAt || null,
    connectedBy: r?.connectedBy || null,
  };
}

export const directoryConnected = (tenant) => directoryView(tenant).connected;

// ---- Microsoft Graph client (app-only) ----
const tokens = new Map(); // `${tenantId}|${clientId}` -> { value, expires, secret } (memory only)

async function token(entraTenantId, clientId, secret) {
  const key = `${entraTenantId}|${clientId}`;
  const cached = tokens.get(key);
  if (cached && cached.secret === secret && cached.expires > Date.now()) return cached.value;
  let res;
  try {
    res = await fetch(`https://login.microsoftonline.com/${entraTenantId}/oauth2/v2.0/token`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      body: new URLSearchParams({ client_id: clientId, client_secret: secret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    });
  } catch (e) {
    throw fail(`Could not reach Microsoft sign-in: ${e.message}`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(json.error_codes?.[0] || '');
    const hint = code === '7000215' ? 'The client secret is wrong or has expired.'
      : code === '700016' ? 'No app with this client ID exists in your Entra tenant.'
        : code === '90002' ? 'The Entra tenant ID in Identity & SSO was not found.'
          : String(json.error_description || json.error || res.statusText).split('\n')[0].replace(/^AADSTS\d+:\s*/, '');
    throw fail(`Microsoft sign-in failed: ${hint}`);
  }
  tokens.set(key, { value: json.access_token, secret, expires: Date.now() + ((Number(json.expires_in) || 3600) - 120) * 1000 });
  return json.access_token;
}

function client(entraTenantId, clientId, secret) {
  return async function graph(url, { advanced = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(url.startsWith('https://') ? url : `${GRAPH}${url}`, {
          signal: AbortSignal.timeout(25000),
          headers: { authorization: `Bearer ${await token(entraTenantId, clientId, secret)}`, ...(advanced ? { ConsistencyLevel: 'eventual' } : {}) },
        });
      } catch (e) {
        if (e.status) throw e;
        throw fail(`Could not reach Microsoft Graph: ${e.message}`);
      }
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 2 ** attempt, 10) * 1000));
        continue;
      }
      const json = await res.json().catch(() => ({}));
      if (res.status === 403 || json.error?.code === 'Authorization_RequestDenied') {
        throw fail('Your app registration is missing a permission. In Entra admin center → App registrations → API permissions, add the Microsoft Graph application permissions User.Read.All and GroupMember.Read.All, then Grant admin consent.');
      }
      if (res.status === 404) throw fail('Not found in your directory', 404);
      if (!res.ok) throw fail(`Microsoft Graph ${res.status}: ${json.error?.message || res.statusText}`);
      return json;
    }
  };
}

/** Graph client for an enterprise's saved connection. */
function graphFor(tenant) {
  const view = directoryView(tenant);
  if (!view.entraTenantId) throw fail('Set your Microsoft Entra tenant ID under Identity & SSO first', 409);
  const r = recordOf(tenant.id);
  if (!r?.enabled || !r?.secret) throw fail('Your company directory is not connected yet. An Enterprise Admin can connect it in Enterprise Setup → Identity & SSO.', 409);
  let secret;
  try { secret = decryptSecret(r.secret); } catch { secret = null; }
  if (!secret) throw fail('The saved client secret can no longer be read. Enter it again in Enterprise Setup → Identity & SSO.', 409);
  return client(view.entraTenantId, r.clientId, secret);
}

// ---- Settings ----
function prepare(tenant, input) {
  const entraTenantId = entraTenantOf(tenant);
  if (!GUID.test(entraTenantId)) throw fail('Choose Microsoft Entra ID and enter your tenant ID under Identity & SSO first, then save it', 400);
  const clientId = String(input?.clientId || '').trim().toLowerCase();
  if (!GUID.test(clientId)) throw fail('Enter the application (client) ID of your app registration (it looks like 00000000-0000-0000-0000-000000000000)', 400);
  let secret = String(input?.secret || '').trim();
  const current = recordOf(tenant.id);
  if (!secret && current?.secret && current.clientId === clientId) {
    try { secret = decryptSecret(current.secret) || ''; } catch { secret = ''; }
  }
  if (!secret) throw fail('Enter the client secret', 400);
  return { entraTenantId, clientId, secret };
}

/** One call per permission, so a missing one is reported precisely. */
async function check({ entraTenantId, clientId, secret }) {
  const graph = client(entraTenantId, clientId, secret);
  await graph('/users?$top=1&$select=id');
  await graph('/groups?$top=1&$select=id');
}

export async function testDirectory(tenant, input) {
  await check(prepare(tenant, input));
}

export async function saveDirectory(tenant, input, actorName) {
  const r = recordOf(tenant.id);
  if (input?.enabled === false) {
    if (r) db.update('tenantDirectory', r.id, { enabled: false, secret: null });
    return directoryView(tenant);
  }
  const next = prepare(tenant, input);
  await check(next);
  const values = { clientId: next.clientId, secret: encryptSecret(next.secret), enabled: true, connectedAt: nowIso(), connectedBy: actorName };
  if (r) db.update('tenantDirectory', r.id, values);
  else db.insert('tenantDirectory', { id: uid('dir'), tenantId: tenant.id, ...values });
  return directoryView(tenant);
}

// ---- Reading the directory ----
/** Characters that would break out of a Graph $search phrase. */
const phrase = (q) => String(q || '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

/** The address a person signs in with: their mailbox, or their sign-in name when it is not a guest alias. */
export function emailOf(u) {
  const mail = String(u.mail || '').trim().toLowerCase();
  if (mail) return mail;
  const upn = String(u.userPrincipalName || '').trim().toLowerCase();
  return upn && !upn.includes('#ext#') ? upn : '';
}

const shapeUser = (u) => ({ id: u.id, name: u.displayName || emailOf(u), email: emailOf(u), upn: u.userPrincipalName || '', jobTitle: u.jobTitle || '', department: u.department || '', enabled: u.accountEnabled !== false });
const shapeGroup = (g) => ({
  id: g.id, name: g.displayName, description: g.description || '', mail: g.mail || '',
  kind: (g.groupTypes || []).includes('Unified') ? 'Microsoft 365' : g.securityEnabled ? (g.mailEnabled ? 'Mail-enabled security' : 'Security') : 'Distribution',
});

/** Marks people who are already platform users, so the screen can say so. */
function annotate(tenantId, users) {
  const byEmail = new Map(db.all('user').map((u) => [(u.email || '').toLowerCase(), u]));
  return users.map((u) => {
    const p = byEmail.get(u.email);
    return { ...u, platformUserId: p && p.tenantId === tenantId ? p.id : null, otherEnterprise: !!(p && p.tenantId !== tenantId) };
  });
}

export async function searchDirectory(tenant, { q, type = 'users', limit = 25 }) {
  const graph = graphFor(tenant);
  const term = phrase(q);
  const top = Math.min(Math.max(Number(limit) || 25, 1), 50);
  if (type === 'groups') {
    const url = term
      ? `/groups?$search=${encodeURIComponent(`"displayName:${term}" OR "mail:${term}"`)}&$select=${GROUP_FIELDS}&$top=${top}&$count=true`
      : `/groups?$select=${GROUP_FIELDS}&$top=${top}&$orderby=displayName&$count=true`;
    const page = await graph(url, { advanced: true });
    return { groups: (page.value || []).map(shapeGroup).sort((a, b) => a.name.localeCompare(b.name)) };
  }
  if (term.length < 2) return { users: [] };
  const url = `/users?$search=${encodeURIComponent(`"displayName:${term}" OR "mail:${term}" OR "userPrincipalName:${term}"`)}`
    + `&$filter=${encodeURIComponent('accountEnabled eq true')}&$select=${USER_FIELDS}&$top=${top}&$count=true`;
  const page = await graph(url, { advanced: true });
  const users = (page.value || []).map(shapeUser).filter((u) => u.email).sort((a, b) => a.name.localeCompare(b.name));
  return { users: annotate(tenant.id, users) };
}

export async function getGroup(tenant, groupId) {
  if (!GUID.test(String(groupId || ''))) throw fail('Unknown group', 400);
  return shapeGroup(await graphFor(tenant)(`/groups/${groupId}?$select=${GROUP_FIELDS}`));
}

/** Every enabled person in a group, including those in nested groups. */
export async function groupMembers(tenant, groupId) {
  if (!GUID.test(String(groupId || ''))) throw fail('Unknown group', 400);
  const graph = graphFor(tenant);
  let next = `/groups/${groupId}/transitiveMembers/microsoft.graph.user?$select=${USER_FIELDS}&$top=999&$count=true`;
  const found = [];
  let truncated = false;
  while (next) {
    const page = await graph(next, { advanced: true });
    found.push(...(page.value || []));
    next = page['@odata.nextLink'];
    if (found.length >= MAX_GROUP_MEMBERS) { truncated = !!next || found.length > MAX_GROUP_MEMBERS; break; }
  }
  const users = found.slice(0, MAX_GROUP_MEMBERS).map(shapeUser).filter((u) => u.enabled);
  return { users: annotate(tenant.id, users.filter((u) => u.email)), skipped: users.filter((u) => !u.email).length, truncated };
}

/** Fetch specific people by their Entra object ID (what the screen sends back after a search). */
export async function usersById(tenant, ids) {
  const clean = [...new Set((ids || []).map(String).filter((id) => GUID.test(id)))].slice(0, 500);
  const graph = graphFor(tenant);
  const out = [];
  for (let i = 0; i < clean.length; i += 15) {
    const chunk = clean.slice(i, i + 15);
    const filter = `id in (${chunk.map((id) => `'${id}'`).join(',')})`;
    const page = await graph(`/users?$filter=${encodeURIComponent(filter)}&$select=${USER_FIELDS}&$top=15`);
    out.push(...(page.value || []));
  }
  return annotate(tenant.id, out.map(shapeUser).filter((u) => u.email));
}

/**
 * Make platform users for directory people who are not registered yet.
 * @param people   directory users (from usersById / groupMembers)
 * @param defaults { role, customRole, allProjects, buId, projectIds } for new users
 * @param addProjectIds projects to also give existing users of this enterprise access to
 * @returns { created: [user], existing: [user], skipped: [{ email, reason }] }
 */
export function provision(tenant, people, defaults, addProjectIds = []) {
  const created = [];
  const existing = [];
  const skipped = [];
  const byEmail = new Map(db.all('user').map((u) => [(u.email || '').toLowerCase(), u]));
  for (const p of people) {
    const cur = byEmail.get(p.email);
    if (cur && cur.tenantId !== tenant.id) { skipped.push({ email: p.email, reason: 'Registered under another enterprise' }); continue; }
    if (cur) {
      const missing = cur.allProjects ? [] : addProjectIds.filter((id) => !(cur.projectIds || []).includes(id));
      const patch = { ...(missing.length ? { projectIds: [...(cur.projectIds || []), ...missing] } : {}), ...(!cur.entraObjectId ? { entraObjectId: p.id } : {}) };
      existing.push(Object.keys(patch).length ? db.update('user', cur.id, patch) : cur);
      continue;
    }
    const rec = db.insert('user', {
      id: uid('usr'), tenantId: tenant.id, name: p.name, email: p.email, title: p.jobTitle || '', buId: defaults.buId || null,
      role: defaults.role, ...(defaults.customRole ? { customRole: defaults.customRole } : {}), allProjects: !!defaults.allProjects,
      projectIds: [...new Set([...(defaults.projectIds || []), ...addProjectIds])], entraObjectId: p.id, provisionedVia: 'directory:microsoft',
    });
    byEmail.set(p.email, rec);
    created.push(rec);
  }
  return { created, existing, skipped };
}
