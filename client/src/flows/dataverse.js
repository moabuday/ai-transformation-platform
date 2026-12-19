// Creates a cloud flow in the admin's own Power Automate environment through the Dataverse Web API,
// signed in as that admin. Nothing is sent through our server and no Microsoft token is stored by us.

/** Only ever send a Microsoft token to a real Dataverse address. */
export function cleanEnvironmentUrl(input) {
  let url;
  try { url = new URL(String(input || '').trim()); } catch { url = null; }
  if (!url || url.protocol !== 'https:' || !/^[a-z0-9-]+\.crm\d*\.dynamics\.com$/i.test(url.hostname)) {
    throw new Error('The environment URL looks like https://yourorg.crm4.dynamics.com');
  }
  return url.origin;
}

export const redirectUri = () => `${window.location.origin}${import.meta.env.BASE_URL}ms-auth.html`;

const tokens = new Map(); // "client|environment" -> { value, expires }; one sign-in serves a whole visit

async function getToken(settings) {
  const key = `${settings.clientId}|${settings.environmentUrl}`;
  const hit = tokens.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const fresh = await signIn(settings);
  tokens.set(key, { value: fresh.accessToken, expires: (fresh.expiresOn ? new Date(fresh.expiresOn).getTime() : Date.now() + 45 * 60000) - 120000 });
  return fresh.accessToken;
}

async function signIn({ clientId, directoryId, environmentUrl }) {
  const { PublicClientApplication } = await import('@azure/msal-browser');
  const app = new PublicClientApplication({
    auth: { clientId: clientId.trim(), authority: `https://login.microsoftonline.com/${encodeURIComponent(directoryId.trim())}`, redirectUri: redirectUri() },
    cache: { cacheLocation: 'sessionStorage' },
  });
  await app.initialize();
  try {
    return await app.acquireTokenPopup({ scopes: [`${environmentUrl}/user_impersonation`], prompt: 'select_account' });
  } catch (e) {
    if (e.errorCode === 'popup_window_error') throw new Error('Your browser blocked the Microsoft sign-in window. Allow pop-ups for this site and try again.');
    if (e.errorCode === 'user_cancelled') throw new Error('Sign-in was cancelled.');
    throw e;
  }
}

const shortName = (connector) => connector.replace('shared_', '');

export async function createFlow({ settings, name, description, definition, connectors }) {
  const environmentUrl = cleanEnvironmentUrl(settings.environmentUrl);
  const token = await getToken({ ...settings, environmentUrl });
  const post = async (table, body) => {
    const res = await fetch(`${environmentUrl}/api/data/v9.2/${table}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json', 'OData-Version': '4.0', Prefer: 'return=representation' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Power Automate refused the request (${res.status}): ${json.error?.message || res.statusText}`);
    return json;
  };

  // Each connector the flow uses needs a connection reference; the admin links their account to it once.
  const connectionReferences = {};
  for (const connector of connectors) {
    const logicalName = `aitp_${shortName(connector)}_${crypto.randomUUID().slice(0, 8)}`;
    await post('connectionreferences', {
      connectionreferencelogicalname: logicalName,
      connectionreferencedisplayname: `AI Transformation - ${shortName(connector)}`,
      connectorid: `/providers/Microsoft.PowerApps/apis/${connector}`,
    });
    connectionReferences[connector] = { runtimeSource: 'embedded', connection: { connectionReferenceLogicalName: logicalName }, api: { name: connector } };
  }
  const flow = await post('workflows', {
    category: 5, type: 1, primaryentity: 'none', name, description,
    clientdata: JSON.stringify({ properties: { connectionReferences, definition }, schemaVersion: '1.0.0.0' }),
  });
  return { id: flow.workflowid };
}

// ---- Reading what already exists, and creating Copilot Studio agents ----
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
const OWNER = '_ownerid_value@OData.Community.Display.V1.FormattedValue';

async function request(settings, method, path, body, headers = {}) {
  const environmentUrl = cleanEnvironmentUrl(settings.environmentUrl);
  const token = await getToken({ ...settings, environmentUrl });
  const res = await fetch(`${environmentUrl}/api/data/v9.2/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'OData-Version': '4.0', 'OData-MaxVersion': '4.0', ...(body ? { 'content-type': 'application/json', Prefer: 'return=representation' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) tokens.clear();
    throw new Error(`Power Platform refused the request (${res.status}): ${json.error?.message || res.statusText}`);
  }
  return json;
}

/** What starts a flow, in words an admin recognises. */
function triggerOf(clientdata) {
  try {
    const triggers = JSON.parse(clientdata)?.properties?.definition?.triggers || {};
    const [name, t] = Object.entries(triggers)[0] || [];
    if (!t) return '';
    if (t.type === 'Request') return t.kind === 'Button' ? 'Manual (button)' : t.kind === 'Http' ? 'HTTP request' : `Request (${t.kind || 'manual'})`;
    if (t.type === 'Recurrence') return 'Schedule';
    if (t.type === 'OpenApiConnection') return String(t.inputs?.host?.operationId || name).replace(/([a-z])([A-Z])/g, '$1 $2');
    return t.type || name;
  } catch { return ''; }
}

export async function listFlows(settings) {
  const q = 'workflows?$select=workflowid,name,description,statecode,createdon,modifiedon,clientdata,_ownerid_value&$filter=category eq 5&$orderby=modifiedon desc&$top=200';
  const { value = [] } = await request(settings, 'GET', q, null, FORMATTED);
  return value.map((f) => ({
    id: f.workflowid, name: f.name, description: f.description || '', on: f.statecode === 1, created: f.createdon, modified: f.modifiedon,
    owner: f[OWNER] || '', trigger: triggerOf(f.clientdata), fromPlatform: /^AI Transformation/.test(f.name || ''),
  }));
}

export async function listAgents(settings) {
  const q = 'bots?$select=botid,name,schemaname,statecode,publishedon,createdon,modifiedon,language,_ownerid_value&$orderby=modifiedon desc&$top=200';
  const { value = [] } = await request(settings, 'GET', q, null, FORMATTED);
  return value.map((b) => ({ id: b.botid, name: b.name, schemaName: b.schemaname, published: !!b.publishedon, publishedOn: b.publishedon, active: b.statecode === 0, created: b.createdon, modified: b.modifiedon, owner: b[OWNER] || '', fromPlatform: /^aitp_/.test(b.schemaname || '') }));
}

const yamlBlock = (text) => String(text || '').split('\n').map((l) => `  ${l}`).join('\n');

/**
 * Creates a Copilot Studio agent record and its instructions. Microsoft does not document this as a supported way to
 * create agents, so the result is reported step by step and the admin finishes and publishes it in Copilot Studio.
 */
export async function createAgent({ settings, name, description, instructions, starters = [] }) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'agent';
  const schemaname = `aitp_${slug}_${crypto.randomUUID().slice(0, 4)}`;
  const bot = await request(settings, 'POST', 'bots', { name, schemaname, language: 1033 });
  const id = bot.botid;
  const yaml = ['kind: GptComponentMetadata', `displayName: ${JSON.stringify(name)}`, 'instructions: |-', yamlBlock(instructions || description),
    ...(starters.length ? ['conversationStarters:', ...starters.slice(0, 6).map((s) => `  - title: ${JSON.stringify(String(s).slice(0, 60))}\n    text: ${JSON.stringify(s)}`)] : [])].join('\n');
  try {
    await request(settings, 'POST', 'botcomponents', { name: 'Instructions', schemaname: `${schemaname}.gpt.default`, componenttype: 15, data: yaml, 'parentbotid@odata.bind': `/bots(${id})` });
    return { id, instructionsSaved: true };
  } catch (e) {
    return { id, instructionsSaved: false, problem: e.message };
  }
}
