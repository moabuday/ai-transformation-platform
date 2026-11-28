// Firebase Admin SDK initialisation, usable on any host (e.g. Render free tier).
// Credentials: FIREBASE_SERVICE_ACCOUNT_B64 (base64 of the service-account JSON) or FIREBASE_SERVICE_ACCOUNT (raw JSON).
// Without credentials only ID-token verification works (needs just FIREBASE_PROJECT_ID).
let appPromise = null;

function serviceAccount() {
  const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_B64;
  const raw = b64 ? Buffer.from(b64, 'base64').toString('utf8') : process.env.FIREBASE_SERVICE_ACCOUNT;
  return raw ? JSON.parse(raw) : null;
}

export function adminApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const { getApps, initializeApp, cert } = await import('firebase-admin/app');
      if (getApps().length) return getApps()[0];
      const sa = serviceAccount();
      if (sa) return initializeApp({ credential: cert(sa), projectId: sa.project_id });
      return initializeApp(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : undefined);
    })();
  }
  return appPromise;
}
