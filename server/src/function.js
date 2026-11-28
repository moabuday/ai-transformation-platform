// Cloud Functions (2nd gen) entry point. URL: https://<region>-<project>.cloudfunctions.net/aitp/api/...
// maxInstances: 1 keeps the in-memory write-through cache authoritative (see db/store.js).
import { onRequest } from 'firebase-functions/v2/https';
import { createApp } from './app.js';

export const aitp = onRequest({
  region: 'us-central1',
  maxInstances: 1,
  concurrency: 80,
  memory: '1GiB',
  cpu: 1,
  timeoutSeconds: 300,
  invoker: 'public', // auth is enforced in-app via Firebase ID tokens / tenant API keys
}, createApp());
