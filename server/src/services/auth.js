// Firebase Authentication: verifies ID tokens and maps the signed-in email to a platform user.
// Access model: users are invited by email (Enterprise Setup → Users). The very first verified sign-in on an
// empty platform becomes Platform Admin (bootstrap). ADMIN_EMAILS (comma separated) can also grant admin.
import { db, uid } from '../db/store.js';

let authClient = null;
async function getAuthClient() {
  if (!authClient) {
    const { getApps, initializeApp } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    if (!getApps().length) initializeApp(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : undefined);
    authClient = getAuth();
  }
  return authClient;
}

export async function verifyIdToken(token) {
  const auth = await getAuthClient();
  return auth.verifyIdToken(token);
}

const adminEmails = () => (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Resolve (or bootstrap) the platform user for a verified identity. Returns { user } or { error, code }. */
export function resolveUser({ email, name, uid: authUid, emailVerified }) {
  if (!email) return { error: 'Your account has no email address', code: 'NO_EMAIL' };
  if (!emailVerified) return { error: 'Please verify your email address first (check your inbox), then sign in again.', code: 'EMAIL_NOT_VERIFIED' };
  const e = email.toLowerCase();
  let user = db.all('user').find((u) => (u.email || '').toLowerCase() === e);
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
