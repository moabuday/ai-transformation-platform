// Encryption at rest for integration secrets (AI provider keys, client secrets) stored in Firestore.
// Key: SECRETS_KEY env var if set, otherwise derived from the Firebase service-account credential (always present on the API host).
import crypto from 'node:crypto';

function key() {
  const material = process.env.SECRETS_KEY || process.env.FIREBASE_SERVICE_ACCOUNT_B64 || process.env.FIREBASE_SERVICE_ACCOUNT || 'aitp-local-dev-key';
  return crypto.createHash('sha256').update(`aitp-secrets:${material}`).digest();
}

export function encryptSecret(plain) {
  if (plain == null || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(blob) {
  if (!blob) return null;
  const [v, iv, tag, data] = String(blob).split(':');
  if (v !== 'v1') return null;
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

/** "sk-ant-admin01-abc...wxyz" -> "••••wxyz" */
export const maskSecret = (plain) => (plain ? `••••${String(plain).slice(-4)}` : null);
