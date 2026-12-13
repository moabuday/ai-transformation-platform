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

async function getToken({ clientId, directoryId, environmentUrl }) {
  const { PublicClientApplication } = await import('@azure/msal-browser');
  const app = new PublicClientApplication({
    auth: { clientId: clientId.trim(), authority: `https://login.microsoftonline.com/${encodeURIComponent(directoryId.trim())}`, redirectUri: redirectUri() },
    cache: { cacheLocation: 'sessionStorage' },
  });
  await app.initialize();
  try {
    const result = await app.acquireTokenPopup({ scopes: [`${environmentUrl}/user_impersonation`], prompt: 'select_account' });
    return result.accessToken;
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
