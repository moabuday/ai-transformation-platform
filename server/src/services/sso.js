// Enterprise single sign-on (SSO) with just-in-time (JIT) user provisioning.
//
// Each enterprise (tenant) can link its identity provider in Enterprise Setup → Identity & SSO:
//   tenant.sso = { enabled, provider: 'microsoft' | 'google', domains: ['contoso.com'], entraTenantId, autoProvision,
//                  defaultRole, defaultProjectIds, enforce }
// Users of that enterprise sign in with their company account (Microsoft Entra ID / Google Workspace via Firebase Auth).
// The browser then posts the identity provider's own ID token to /api/sso/exchange. We verify that token's signature
// against the provider's published keys and check it belongs to the enterprise's directory (Entra `tid` / Workspace `hd`)
// before linking or auto-creating the platform user - so a matching email domain alone never grants access.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { db, uid } from '../db/store.js';
import { featureOn } from './features.js';

/** Set up by the enterprise and included in what they have bought. */
const ssoActive = (t) => !!t?.sso?.enabled && featureOn(t.id, 'sso');
import { ROLE_KEYS, isFullVisibility } from '../config/roles.js';

export const SSO_PROVIDERS = {
  microsoft: { label: 'Microsoft Entra ID (Azure AD / Microsoft 365)', firebaseId: 'microsoft.com' },
  google: { label: 'Google Workspace', firebaseId: 'google.com' },
};

const domainOf = (email) => String(email || '').toLowerCase().split('@')[1] || '';
export const normalizeDomain = (d) => String(d || '').trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');

/** Tenant whose SSO configuration claims this email's domain (enabled configs only). */
export function tenantForEmail(email) {
  const d = domainOf(email);
  if (!d) return null;
  return db.all('tenant').find((t) => ssoActive(t) && (t.sso.domains || []).includes(d)) || null;
}

/** Validate + normalise an SSO config submitted by an admin. Throws { status, message } errors. */
export function validateSsoConfig(tenantId, body) {
  const err = (m) => Object.assign(new Error(m), { status: 400 });
  const provider = body.provider || 'microsoft';
  if (!SSO_PROVIDERS[provider]) throw err('provider must be microsoft or google');
  const domains = [...new Set((Array.isArray(body.domains) ? body.domains : String(body.domains || '').split(/[\s,;]+/)).map(normalizeDomain).filter(Boolean))];
  if (body.enabled && !domains.length) throw err('Add at least one verified email domain (e.g. contoso.com)');
  for (const d of domains) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw err(`"${d}" is not a valid domain`);
    if (['gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com'].includes(d)) throw err(`${d} is a public email domain and cannot be claimed by an enterprise`);
    const other = db.all('tenant').find((t) => t.id !== tenantId && (t.sso?.domains || []).includes(d));
    if (other) throw err(`${d} is already linked to another enterprise`);
  }
  const entraTenantId = String(body.entraTenantId || '').trim().toLowerCase();
  if (provider === 'microsoft' && body.enabled && !/^[0-9a-f-]{36}$/.test(entraTenantId)) throw err('Enter the Microsoft Entra tenant ID (a GUID, found in Entra admin center → Overview)');
  const defaultRole = body.defaultRole || 'end_user';
  if (!ROLE_KEYS.includes(defaultRole) || ['platform_admin', 'enterprise_admin'].includes(defaultRole)) throw err('Invalid default role for auto-provisioned users');
  const projectIds = (body.defaultProjectIds || []).filter((id) => db.get('project', id)?.tenantId === tenantId);
  return {
    enabled: !!body.enabled, provider, domains, entraTenantId: provider === 'microsoft' ? entraTenantId : '',
    autoProvision: body.autoProvision !== false, defaultRole, defaultProjectIds: projectIds, enforce: !!body.enforce,
  };
}

// ---- Identity-provider token verification ----
const jwks = new Map();
const keySet = (url) => { if (!jwks.has(url)) jwks.set(url, createRemoteJWKSet(new URL(url))); return jwks.get(url); };

async function verifyMicrosoft(idToken, sso) {
  const tid = sso.entraTenantId;
  const { payload } = await jwtVerify(idToken, keySet(`https://login.microsoftonline.com/${tid}/discovery/v2.0/keys`), {
    issuer: `https://login.microsoftonline.com/${tid}/v2.0`,
    ...(process.env.MS_SSO_CLIENT_ID ? { audience: process.env.MS_SSO_CLIENT_ID } : {}),
    clockTolerance: 120,
  });
  if (payload.tid !== tid) throw new Error('This Microsoft account belongs to a different organization');
  const email = String(payload.email || payload.preferred_username || payload.upn || '').toLowerCase();
  return { email, name: payload.name, subjects: [payload.oid, payload.sub].filter(Boolean) };
}

async function verifyGoogle(idToken, sso) {
  const { payload } = await jwtVerify(idToken, keySet('https://www.googleapis.com/oauth2/v3/certs'), {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    ...(process.env.GOOGLE_SSO_CLIENT_ID ? { audience: process.env.GOOGLE_SSO_CLIENT_ID } : {}),
    clockTolerance: 120,
  });
  if (!payload.email_verified) throw new Error('Google account email is not verified');
  if (!payload.hd || !sso.domains.includes(String(payload.hd).toLowerCase())) throw new Error('This Google account is not part of your company Google Workspace');
  return { email: String(payload.email).toLowerCase(), name: payload.name, subjects: [payload.sub] };
}

/**
 * Verify an SSO sign-in and link/provision the platform user.
 * @param decoded Firebase ID token claims of the signed-in user
 * @param idpToken the identity provider's ID token (from the Firebase OAuth credential)
 */
export async function exchangeSso(decoded, idpToken) {
  const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
  if (!idpToken) throw fail(400, 'Missing identity-provider token');
  const fbProvider = decoded.firebase?.sign_in_provider;
  const providerKey = Object.keys(SSO_PROVIDERS).find((k) => SSO_PROVIDERS[k].firebaseId === fbProvider);
  if (!providerKey) throw fail(400, 'Sign in with your company Microsoft or Google account first');
  const tenant = tenantForEmail(decoded.email) || null;
  // Microsoft accounts may sign in with a UPN that differs from the Firebase email; fall back on the token's domain below.
  let claims;
  let t = tenant;
  try {
    if (providerKey === 'microsoft') {
      const candidates = t ? [t] : db.all('tenant').filter((x) => ssoActive(x) && x.sso.provider === 'microsoft');
      let lastErr;
      for (const c of candidates) {
        try { claims = await verifyMicrosoft(idpToken, c.sso); t = c; break; } catch (e) { lastErr = e; }
      }
      if (!claims) throw lastErr || new Error('No enterprise is linked to this Microsoft organization');
    } else {
      if (!t) throw new Error('No enterprise is linked to this email domain');
      claims = await verifyGoogle(idpToken, t.sso);
    }
  } catch (e) {
    throw fail(403, `Company sign-in could not be verified: ${e.message}`, 'SSO_INVALID');
  }
  if (!ssoActive(t) || t.sso.provider !== providerKey) throw fail(403, 'Single sign-on is not enabled for your organization on this platform', 'SSO_DISABLED');
  if (!t.sso.domains.includes(domainOf(claims.email))) throw fail(403, `${domainOf(claims.email)} is not a verified domain of ${t.name}`, 'SSO_DOMAIN');
  // Bind the identity-provider token to this Firebase user (same email or same provider subject).
  const fbIds = decoded.firebase?.identities?.[SSO_PROVIDERS[providerKey].firebaseId] || [];
  const sameEmail = String(decoded.email || '').toLowerCase() === claims.email;
  if (!sameEmail && !claims.subjects.some((s) => fbIds.includes(s))) throw fail(403, 'Identity-provider token does not match the signed-in account', 'SSO_MISMATCH');

  let user = db.all('user').find((u) => (u.email || '').toLowerCase() === claims.email);
  if (user && user.tenantId !== t.id) throw fail(403, 'This account is registered under a different enterprise', 'SSO_TENANT');
  if (user?.disabled) throw fail(403, 'Your access has been disabled', 'DISABLED');
  if (!user) {
    if (!t.sso.autoProvision) throw fail(403, `${claims.email} signed in with ${t.name} SSO but has not been added yet. Ask your Enterprise Admin to add you.`, 'NOT_INVITED');
    const role = t.sso.defaultRole || 'end_user';
    user = db.insert('user', {
      id: uid('usr'), tenantId: t.id, name: claims.name || decoded.name || claims.email.split('@')[0], email: claims.email, role, title: '', buId: null,
      allProjects: isFullVisibility(role), projectIds: t.sso.defaultProjectIds || [], provisionedVia: `sso:${providerKey}`,
    });
  }
  return db.update('user', user.id, { authUid: decoded.uid, ssoProvider: providerKey, lastSignInAt: new Date().toISOString(), ...(!user.name && claims.name ? { name: claims.name } : {}) });
}
