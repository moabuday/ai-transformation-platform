// Local development server (JSON file store). Production runs src/function.js on Cloud Functions + Firestore.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, ensureReady } from './app.js';
import { db, retryStorage } from './db/store.js';
import { startAutoSync } from './services/aiConnectors.js';
import { startDirectoryRefresh } from './services/directorySync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4000;

const app = createApp();
const dist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(dist)) {
  const root = express();
  root.use(app);
  root.use(express.static(dist));
  root.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  start(root);
} else start(app);

async function start(server) {
  await ensureReady();
  startAutoSync();
  startDirectoryRefresh();
  setInterval(() => retryStorage().catch((e) => console.error('Storage retry failed', e)), 60000); // enterprise databases that were down
  server.listen(PORT, () => console.log(`AI Transformation Platform API on http://localhost:${PORT} (${db.all('tenant').length} tenants, ${db.all('user').length} users)`));
}
