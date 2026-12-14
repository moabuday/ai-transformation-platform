// Firebase Authentication: verifies ID tokens and maps the signed-in email to a platform user.
// Access model: users are invited by email (Enterprise Setup → Users). The very first verified sign-in on an
// empty platform becomes Platform Admin (bootstrap). ADMIN_EMAILS (comma separated) can also grant admin.
import { db, uid } from '../db/store.js';
import { tenantForEmail, SSO_PROVIDERS } from './sso.js';
import { featureOn } from './features.js';

/** Enterprises can require company SSO: password sign-in is then refused for their users (platform admins exempt). */
function ssoEnforced(user, provider) {
  if (user.role === 'platform_admin' || !user.tenantId) return null;
  const sso = db.get('tenant', user.tenantId)?.sso;
  if (!sso?.enabled) return null;
  if (!featureOn(user.tenantId, 'sso')) {
    // Company sign-in stops, and so does "SSO only", or nobody there could get in.
    return provider === SSO_PROVIDERS[sso.provider].firebaseId ? { error: 'Company single sign-on is switched off for your organization. Sign in with your email and password.', code: 'SSO_DISABLED' } : null;
  }
  if (!sso.enforce) return null;
  const domain = String(user.email || '').toLowerCase().split('@')[1];
  if (!sso.domains.includes(domain) || provider === SSO_PROVIDERS[sso.provider].firebaseId) return null;
  return { error: `Your organization requires single sign-on. Use "Sign in with your company account" (${SSO_PROVIDERS[sso.provider].label}).`, code: 'SSO_REQUIRED' };
}

let authClient = null;
async function getAuthClient() {
  if (!authClient) {
    const { getAuth } = await import('firebase-admin/auth');
    const { adminApp } = await import('./firebaseAdmin.js');
    authClient = getAuth(await adminApp());
  }
  return authClient;
}

export async function verifyIdToken(token) {
  const auth = await getAuthClient();
  return auth.verifyIdToken(token);
}

const adminEmails = () => (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Resolve (or bootstrap) the platform user for a verified identity. Returns { user } or { error, code }. */
export function resolveUser({ email, name, uid: authUid, emailVerified, provider = 'password' }) {
  // Accounts already linked to this Firebase identity (e.g. via enterprise SSO, whose emails Firebase may mark unverified).
  const linked = authUid && db.all('user').find((u) => u.authUid === authUid);
  if (linked) {
    if (linked.disabled) return { error: 'Your access has been disabled', code: 'DISABLED' };
    const ssoErr = ssoEnforced(linked, provider);
    if (ssoErr) return ssoErr;
    return { user: linked };
  }
  if (!email) return { error: 'Your account has no email address', code: 'NO_EMAIL' };
  const e = email.toLowerCase();
  const ssoTenant = tenantForEmail(e);
  if (ssoTenant && provider !== 'password' && SSO_PROVIDERS[ssoTenant.sso.provider]?.firebaseId === provider) {
    return { error: `Finish signing in with ${ssoTenant.name} single sign-on.`, code: 'SSO_REQUIRED' };
  }
  if (!emailVerified) return { error: 'Please verify your email address first (check your inbox), then sign in again.', code: 'EMAIL_NOT_VERIFIED' };
  let user = db.all('user').find((u) => (u.email || '').toLowerCase() === e);
  if (user) {
    const ssoErr = ssoEnforced(user, provider);
    if (ssoErr) return ssoErr;
  }
  const noAdmin = !db.all('user').some((u) => u.role === 'platform_admin');
  if (!user && (noAdmin || adminEmails().includes(e))) {
    user = db.insert('user', { id: uid('usr'), tenantId: null, name: name || e.split('@')[0], email: e, role: 'platform_admin', title: 'Platform Admin', allProjects: true, projectIds: [], authUid, bootstrap: noAdmin });
  }
  if (!user) return { error: `${e} has not been invited yet. Ask your AI Transformation Lead or Platform Admin to add you in Enterprise Setup → Users.`, code: 'NOT_INVITED' };
  if (user.disabled) return { error: 'Your access has been disabled', code: 'DISABLED' };
  if (user.authUid !== authUid || (!user.name && name)) {
    user = db.update('user', user.id, { authUid, lastSignInAt: new Date().toISOString(), ...(!user.name && name ? { name } : {}) });
  }
  return { user };
}
