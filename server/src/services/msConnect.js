// Microsoft setup: the values produced by the app-registration script (client/public/Setup-AITPApps.ps1) are
// imported once, kept (secrets encrypted) and then pushed into each feature that needs them, so an Enterprise Admin
// does not copy tenant IDs, client IDs and secrets between screens.
//
// Import file (schema "aitp-connections/1"), one entry per app registration the script created:
//   { schema, tenantId, tenantName, createdAt,
//     apps: { directory:     { displayName, clientId, secret, secretExpires },
//             mail:          { displayName, clientId, secret, secretExpires, mailbox },
//             storage:       { displayName, clientId, secret, secretExpires, siteUrl },
//             powerPlatform: { displayName, clientId, environmentUrl, redirectUri } } }
import { db, uid, nowIso } from '../db/store.js';
import { encryptSecret, decryptSecret } from './secrets.js';
import { featureOn } from './features.js';
import { saveDirectory, directoryView } from './directory.js';
import { saveConnection, connectionOf } from './directorySync.js';
import { prepareSender, saveSender, senderOf } from './notifications.js';
import { testStorage } from './storage.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENV_URL = /^https:\/\/[a-z0-9-]+\.crm\d*\.dynamics\.com$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SCHEMA = 'aitp-connections/1';

/** What each app is for, in the order the screen lists them. */
export const APPS = {
  directory: { label: 'Company directory', secret: true },
  mail: { label: 'Email notifications', secret: true },
  storage: { label: 'SharePoint data storage', secret: true },
  powerPlatform: { label: 'Power Platform (flows and agents)', secret: false },
};

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const recordOf = (tenantId) => db.where('msConnection', (r) => r.tenantId === tenantId)[0] || null;

/** Check the uploaded file and keep only what is understood. Nothing is saved here. */
export function parseImport(input) {
  if (!input || typeof input !== 'object' || input.schema !== SCHEMA) throw bad('This is not a file made by the Microsoft setup script. Run the script and upload the aitp-connections.json it writes.');
  const entraTenantId = text(input.tenantId, 40).toLowerCase();
  if (!GUID.test(entraTenantId)) throw bad('The file has no valid tenant ID');
  const apps = {};
  for (const [key, def] of Object.entries(APPS)) {
    const a = input.apps?.[key];
    if (!a) continue;
    const clientId = text(a.clientId, 40).toLowerCase();
    if (!GUID.test(clientId)) throw bad(`The ${def.label} app has no valid application (client) ID`);
    const secret = text(a.secret, 400);
    if (def.secret && !secret) throw bad(`The ${def.label} app has no client secret. Run the script again, which creates a new one.`);
    const entry = { displayName: text(a.displayName, 120), clientId, secretExpires: text(a.secretExpires, 40) || null };
    if (def.secret) entry.secret = secret;
    if (key === 'mail') {
      const mailbox = text(a.mailbox, 200).toLowerCase();
      if (mailbox && !EMAIL.test(mailbox)) throw bad('The mailbox address in the file is not a valid email address');
      entry.mailbox = mailbox;
    }
    if (key === 'storage') {
      const siteUrl = text(a.siteUrl, 300);
      if (siteUrl && !/^https:\/\/[a-z0-9-]+\.sharepoint\.com\/(sites|teams)\/[^/\s]+/i.test(siteUrl)) throw bad('The SharePoint site address in the file looks like https://yourcompany.sharepoint.com/sites/AITransformation');
      entry.siteUrl = siteUrl;
    }
    if (key === 'powerPlatform') {
      const environmentUrl = text(a.environmentUrl, 200).replace(/\/+$/, '');
      if (environmentUrl && !ENV_URL.test(environmentUrl)) throw bad('The environment URL in the file looks like https://yourorg.crm4.dynamics.com');
      entry.environmentUrl = environmentUrl;
      entry.redirectUri = text(a.redirectUri, 300);
    }
    apps[key] = entry;
  }
  if (!Object.keys(apps).length) throw bad('The file has no app registrations in it');
  return { entraTenantId, tenantName: text(input.tenantName, 120), apps };
}

/** Keep what was uploaded. Apps missing from a later file stay as they were, so the script can be run for one feature. */
export function importConnections(tenantId, input, actor) {
  const parsed = parseImport(input);
  const cur = recordOf(tenantId);
  // A different directory replaces the old values completely, rather than mixing two organizations.
  const apps = cur && cur.entraTenantId === parsed.entraTenantId ? { ...(cur.apps || {}) } : {};
  for (const [key, a] of Object.entries(parsed.apps)) {
    const { secret, ...rest } = a;
    apps[key] = { ...rest, ...(secret ? { secret: encryptSecret(secret) } : {}), importedAt: nowIso() };
  }
  const values = { entraTenantId: parsed.entraTenantId, tenantName: parsed.tenantName, apps, importedBy: actor?.name, importedAt: nowIso() };
  return cur ? db.update('msConnection', cur.id, values) : db.insert('msConnection', { id: uid('msc'), tenantId, ...values });
}

export function forgetConnections(tenantId) {
  const cur = recordOf(tenantId);
  if (cur) db.remove('msConnection', cur.id);
}

const portal = (entraTenantId, clientId) => `https://entra.microsoft.com/${entraTenantId}/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/${clientId}`;

/** Is each feature already using the values from the file? */
function statusOf(tenant, rec) {
  const a = rec?.apps || {};
  const same = (x, y) => !!x && String(x).toLowerCase() === String(y || '').toLowerCase();
  const out = {};
  if (a.directory) {
    const search = directoryView(tenant);
    out.directory = { connected: search.connected && same(search.clientId, a.directory.clientId), sync: same(connectionOf(tenant.id)?.config?.clientId, a.directory.clientId) };
  }
  if (a.mail) {
    const s = senderOf(tenant.id);
    out.mail = { connected: !!s && s.type === 'microsoft365' && s.enabled && same(s.config?.clientId, a.mail.clientId) };
  }
  if (a.storage) {
    const s = db.where('tenantStorage', (r) => r.tenantId === tenant.id)[0];
    out.storage = { connected: !!s && s.type === 'sharepoint' && same(s.config?.clientId, a.storage.clientId) };
  }
  if (a.powerPlatform) out.powerPlatform = { connected: same(tenant.powerPlatform?.clientId, a.powerPlatform.clientId) };
  return out;
}

/** What the screen shows. Secrets never leave the server. */
export function connectionView(tenant) {
  const rec = recordOf(tenant.id);
  if (!rec) return { imported: false };
  const status = statusOf(tenant, rec);
  const apps = {};
  for (const [key, a] of Object.entries(rec.apps || {})) {
    apps[key] = {
      label: APPS[key].label, displayName: a.displayName, clientId: a.clientId, hasSecret: !!a.secret, secretExpires: a.secretExpires,
      mailbox: a.mailbox, siteUrl: a.siteUrl, environmentUrl: a.environmentUrl, redirectUri: a.redirectUri,
      portalUrl: portal(rec.entraTenantId, a.clientId), connected: !!status[key]?.connected, syncConnected: status[key]?.sync,
    };
  }
  return { imported: true, entraTenantId: rec.entraTenantId, tenantName: rec.tenantName, importedAt: rec.importedAt, importedBy: rec.importedBy, apps };
}

const secretOf = (a) => { try { return decryptSecret(a.secret) || ''; } catch { return ''; } };
const one = (name, status, message) => ({ name, status, message });
const reason = (e) => String(e?.message || e).split('\n')[0].slice(0, 300);

/** Connect one feature with the saved values, using the same code as the feature's own screen. */
export async function applyFeature(tenant, feature, actor) {
  if (!Object.hasOwn(APPS, feature)) throw bad('Unknown feature');
  const rec = recordOf(tenant.id);
  const a = rec?.apps?.[feature];
  if (!a) throw bad('Upload the script result first, with this feature included', 409);
  const results = [];
  const attempt = async (name, work) => {
    try { results.push(one(name, 'connected', (await work()) || 'Connected')); } catch (e) { results.push(one(name, 'failed', reason(e))); }
  };

  if (feature === 'directory') {
    await attempt('People and groups search', async () => {
      await saveDirectory(tenant, { clientId: a.clientId, secret: secretOf(a) }, actor?.name);
      return 'Connected. People and groups can be searched when adding users and assigning assessments.';
    });
    if (!featureOn(tenant.id, 'directory')) results.push(one('Directory sync', 'skipped', 'Company directory sync is not switched on for this organization'));
    else await attempt('Directory sync', async () => {
      saveConnection(tenant.id, { config: { tenantId: rec.entraTenantId, clientId: a.clientId }, clientSecret: secretOf(a) }, actor);
      return 'Saved. Open Company directory and press Sync now to read your people.';
    });
  } else if (feature === 'mail') {
    if (!featureOn(tenant.id, 'notifications')) results.push(one('Email notifications', 'skipped', 'Email notifications are not switched on for this organization'));
    else if (!a.mailbox) results.push(one('Email notifications', 'skipped', 'No sender mailbox was given to the script. Enter it on the Notifications screen.'));
    else await attempt('Email notifications', async () => {
      const cur = senderOf(tenant.id);
      const keep = cur?.config?.fromAddress === a.mailbox ? { fromName: cur.config.fromName, replyTo: cur.config.replyTo } : {};
      const prepared = prepareSender(tenant.id, { type: 'microsoft365', config: { ...keep, fromAddress: a.mailbox, tenantId: rec.entraTenantId, clientId: a.clientId }, secret: secretOf(a) });
      saveSender(tenant.id, prepared, { enabled: true, actorName: actor?.name });
      return `Saved. Emails will be sent from ${a.mailbox}. Send a test email on the Notifications screen.`;
    });
  } else if (feature === 'storage') {
    if (!featureOn(tenant.id, 'externalStorage')) results.push(one('SharePoint data storage', 'skipped', 'Choosing where data is kept is not switched on for this organization'));
    else if (!a.siteUrl) results.push(one('SharePoint data storage', 'skipped', 'No SharePoint site was given to the script'));
    else await attempt('SharePoint data storage', async () => {
      await testStorage(tenant.id, { type: 'sharepoint', config: { tenantId: rec.entraTenantId, clientId: a.clientId, siteUrl: a.siteUrl }, secret: secretOf(a) });
      return 'The site can be reached. Data is only moved when you choose SharePoint under Data storage, where these values are already filled in.';
    });
  } else if (feature === 'powerPlatform') {
    if (!a.environmentUrl) results.push(one('Power Platform', 'skipped', 'No environment URL was given to the script. Enter it under Power Automate & API.'));
    else await attempt('Power Platform', async () => {
      db.update('tenant', tenant.id, { powerPlatform: { environmentUrl: a.environmentUrl, directoryId: rec.entraTenantId, clientId: a.clientId } });
      return 'Saved. Flows and agents in your environment are read when you sign in on those screens.';
    });
  } else throw bad('Unknown feature');

  return { feature, results };
}
