// "Sign in" as an alternative to pasting API keys (Microsoft, GitHub, Google).
// The person signs in on the provider's own page; we only ever receive tokens, never a password.
//
// Flow: start() -> provider -> callback() -> browser gets a one-time "handoff" code -> claim() when the
// connection is saved. claim() requires the same platform user who started, so a sign-in link sent to
// somebody else cannot attach their account to the sender.
import crypto from 'node:crypto';
import { encryptSecret, decryptSecret } from './secrets.js';

const env = (k) => process.env[k] || '';
const MS_TENANT = () => env('MS_OAUTH_TENANT') || 'organizations';

export const PROVIDERS = {
  microsoft: {
    label: 'Microsoft', idVar: 'MS_OAUTH_CLIENT_ID', secretVar: 'MS_OAUTH_CLIENT_SECRET',
    authorize: () => `https://login.microsoftonline.com/${MS_TENANT()}/oauth2/v2.0/authorize`,
    token: () => `https://login.microsoftonline.com/${MS_TENANT()}/oauth2/v2.0/token`,
    extraScopes: 'openid email profile offline_access', params: { prompt: 'select_account' },
  },
  github: {
    label: 'GitHub', idVar: 'GITHUB_OAUTH_CLIENT_ID', secretVar: 'GITHUB_OAUTH_CLIENT_SECRET',
    authorize: () => 'https://github.com/login/oauth/authorize',
    token: () => 'https://github.com/login/oauth/access_token',
    extraScopes: '', params: {},
  },
  google: {
    label: 'Google', idVar: 'GOOGLE_OAUTH_CLIENT_ID', secretVar: 'GOOGLE_OAUTH_CLIENT_SECRET',
    authorize: () => 'https://accounts.google.com/o/oauth2/v2/auth',
    token: () => 'https://oauth2.googleapis.com/token',
    extraScopes: 'openid email', params: { access_type: 'offline', prompt: 'consent' },
  },
};

/** What a sign-in is for decides the provider and the permission asked for. `module` = who may start it. */
export const PURPOSES = {
  m365_copilot: { provider: 'microsoft', module: 'usage', scope: () => 'https://graph.microsoft.com/Reports.Read.All' },
  azure_openai_usage: { provider: 'microsoft', module: 'usage', scope: () => 'https://management.azure.com/user_impersonation' },
  azure_openai_chat: { provider: 'microsoft', module: 'agents', scope: () => env('MS_AZURE_OPENAI_SCOPE') || 'https://cognitiveservices.azure.com/.default' },
  github_copilot: { provider: 'github', module: 'usage', scope: () => 'read:org' },
  gemini_chat: { provider: 'google', module: 'agents', scope: () => 'https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/generative-language.retriever' },
};

export const configured = (provider) => !!(env(PROVIDERS[provider].idVar) && env(PROVIDERS[provider].secretVar));

/** 424 keeps the reason visible in production, where 5xx messages are masked. */
const fail = (message, status = 424) => Object.assign(new Error(message), { status });

const pending = new Map(); // state -> who started
const handoffs = new Map(); // one-time code -> tokens waiting to be saved
const cache = new Map(); // encrypted token -> short-lived access token
const TTL = 15 * 60000;
const random = () => crypto.randomBytes(32).toString('base64url');
const sweep = (map) => { for (const [k, v] of map) if (v.expires < Date.now()) map.delete(k); };

/** Sign-in results may only be sent back to this application. */
function cleanReturnTo(input) {
  let url;
  try { url = new URL(input); } catch { url = null; }
  const allowed = env('CORS_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = url && url.pathname.endsWith('/oauth-done.html') && (allowed.includes(url.origin) || /^https?:\/\/localhost(:\d+)?$/.test(url.origin));
  if (!ok) throw fail('Sign-in cannot return to this address', 400);
  return `${url.origin}${url.pathname}`;
}

export function start({ purpose, userId, tenantId, returnTo, redirectUri }) {
  const p = PURPOSES[purpose];
  if (!p) throw fail('Unknown sign-in type', 400);
  const provider = PROVIDERS[p.provider];
  if (!configured(p.provider)) throw fail(`Sign in with ${provider.label} has not been set up on the server yet`, 400);
  sweep(pending);
  const state = random();
  const verifier = random();
  pending.set(state, { purpose, userId, tenantId, redirectUri, returnTo: cleanReturnTo(returnTo), verifier, expires: Date.now() + TTL });
  const url = new URL(provider.authorize());
  url.search = new URLSearchParams({
    client_id: env(provider.idVar), redirect_uri: redirectUri, response_type: 'code', state,
    scope: `${p.scope()} ${provider.extraScopes}`.trim(),
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    ...provider.params,
  }).toString();
  return url.toString();
}

async function tokenRequest(providerKey, params) {
  const provider = PROVIDERS[providerKey];
  const res = await fetch(provider.token(), {
    method: 'POST', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: env(provider.idVar), client_secret: env(provider.secretVar), ...params }),
  }).catch((e) => { throw fail(`${provider.label} could not be reached: ${e.message}`); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error || !json.access_token) throw fail(`${provider.label}: ${String(json.error_description || json.error || res.statusText).split('\n')[0]}`);
  return json;
}

/** Display name of the signed-in account (not used for any access decision). */
async function accountOf(providerKey, tokens) {
  if (providerKey === 'github') {
    const res = await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${tokens.access_token}`, 'user-agent': 'aitp-connector' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    return (res?.ok && (await res.json()).login) || 'GitHub account';
  }
  try {
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString('utf8'));
    return claims.preferred_username || claims.email || claims.name || PROVIDERS[providerKey].label;
  } catch { return `${PROVIDERS[providerKey].label} account`; }
}

/** Handles the provider's redirect. Returns the address to send the browser to, or null for an unknown state. */
export async function callback({ state, code, error, error_description: description }) {
  const p = pending.get(String(state || ''));
  if (!p || p.expires < Date.now()) return null;
  pending.delete(String(state));
  const back = (fields) => `${p.returnTo}#${new URLSearchParams({ purpose: p.purpose, ...fields })}`;
  try {
    if (error || !code) throw fail(String(description || error || 'Sign-in was cancelled').split('\n')[0]);
    const providerKey = PURPOSES[p.purpose].provider;
    const tokens = await tokenRequest(providerKey, { grant_type: 'authorization_code', code: String(code), redirect_uri: p.redirectUri, code_verifier: p.verifier });
    const longLived = providerKey === 'github' ? tokens.access_token : tokens.refresh_token;
    if (!longLived) throw fail('The provider did not allow offline access, so the connection could not be kept');
    const account = await accountOf(providerKey, tokens);
    sweep(handoffs);
    const handoff = random();
    handoffs.set(handoff, { purpose: p.purpose, userId: p.userId, tenantId: p.tenantId, oauth: { purpose: p.purpose, provider: providerKey, account, token: encryptSecret(longLived) }, expires: Date.now() + TTL });
    return back({ handoff, account });
  } catch (e) {
    return back({ error: e.message.slice(0, 300) });
  }
}

/** The result of a sign-in, for the same person, enterprise and purpose that started it. Call done() once saved. */
export function claim(handoff, { userId, tenantId, purpose }) {
  const h = handoffs.get(String(handoff || ''));
  if (!h || h.expires < Date.now() || h.userId !== userId || h.tenantId !== tenantId || h.purpose !== purpose) {
    throw fail('The sign-in has expired. Press Sign in again.', 400);
  }
  return { oauth: h.oauth, done: () => handoffs.delete(String(handoff)) };
}

/** A current access token for a stored sign-in. `onRotate` persists a replaced refresh token. */
export async function accessToken(oauth, onRotate) {
  const stored = decryptSecret(oauth.token);
  if (oauth.provider === 'github') return stored;
  const hit = cache.get(oauth.token);
  if (hit && hit.expires > Date.now()) return hit.value;
  let tokens;
  try {
    tokens = await tokenRequest(oauth.provider, { grant_type: 'refresh_token', refresh_token: stored, ...(oauth.provider === 'microsoft' ? { scope: `${PURPOSES[oauth.purpose].scope()} offline_access` } : {}) });
  } catch (e) {
    throw fail(`The ${PROVIDERS[oauth.provider].label} sign-in no longer works, so sign in again. (${e.message})`);
  }
  let blob = oauth.token;
  if (tokens.refresh_token && tokens.refresh_token !== stored) {
    cache.delete(blob);
    blob = encryptSecret(tokens.refresh_token);
    onRotate?.({ ...oauth, token: blob });
  }
  sweep(cache);
  cache.set(blob, { value: tokens.access_token, expires: Date.now() + Math.max((Number(tokens.expires_in) || 3600) - 120, 60) * 1000 });
  return tokens.access_token;
}
