// Express application (shared by the local dev server and the Cloud Function).
import express from 'express';
import { initDb, flushPending, storageStatus, USE_FIRESTORE } from './db/store.js';
import { storage } from './routes/storage.js';
import { features } from './routes/features.js';
import { directorySync } from './routes/directorySync.js';
import { msConnect } from './routes/msConnect.js';
import { bootstrap } from './db/bootstrap.js';
import { authenticate } from './middleware/context.js';
import { publicMeta, meta } from './routes/meta.js';
import { org } from './routes/org.js';
import { entities } from './routes/entities.js';
import { timeline } from './routes/timeline.js';
import { assessments } from './routes/assessments.js';
import { videos } from './routes/videos.js';
import { analytics } from './routes/analytics.js';
import { integrations, inbound } from './routes/integrations.js';
import { sso } from './routes/sso.js';
import { directory } from './routes/directory.js';
import { aiConnectors } from './routes/aiConnectors.js';
import { agents } from './routes/agents.js';
import { oauth, oauthCallback } from './routes/oauth.js';
import { notifications } from './routes/notifications.js';

let ready = null;
export function ensureReady() {
  if (!ready) {
    ready = (async () => {
      await initDb();
      bootstrap();
      await flushPending();
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // CORS: the SPA is served from GitHub Pages (different origin than the API).
  const allowed = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowed.includes(origin) || /^https?:\/\/localhost(:\d+)?$/.test(origin) || allowed.includes('*'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, x-tenant-id, x-aitp-api-key, x-dev-email');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '3600');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  // Load data (cold start) before handling requests.
  app.use((_req, _res, next) => { ensureReady().then(() => next(), next); });

  // Persist queued writes (and finish webhook deliveries) before the response is completed.
  // (Applies to GETs too: first sign-in creates/links the user record.)
  app.use((req, res, next) => {
    const end = res.end.bind(res);
    let flushed = false;
    res.end = (...args) => {
      if (flushed) return end(...args);
      flushed = true;
      const tenantId = req.ctx?.tenantId || req.originalUrl.match(/^\/api\/tenants\/([^/?]+)/)?.[1] || req.user?.tenantId;
      flushPending(tenantId).catch((e) => console.error('Persist failed', e)).finally(() => {
        // Do not report success when the enterprise's own database refused the change.
        if (req.method !== 'GET' && res.statusCode < 300 && !res.headersSent && tenantId && storageStatus(tenantId).status === 'failing') {
          const body = JSON.stringify({ error: 'Your enterprise database did not accept this change. It is being retried; check Enterprise Setup → Data storage.' });
          res.statusCode = 503;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', Buffer.byteLength(body));
          res.removeHeader('ETag');
          return end(body);
        }
        return end(...args);
      });
      return res;
    };
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true, store: USE_FIRESTORE ? 'firestore' : 'json', time: new Date().toISOString() }));
  app.use('/api', publicMeta, sso, oauthCallback); // the provider redirects the browser to the callback
  app.use('/api/inbound', inbound); // API-key auth (Power Automate)
  app.use('/api', meta);
  app.use('/api', authenticate, org, entities, timeline, assessments, videos, analytics, integrations, aiConnectors, agents, oauth, storage, features, directory, directorySync, msConnect, notifications);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 && USE_FIRESTORE ? 'Server error' : err.message || 'Server error', code: err.code, details: err.details });
  });
  return app;
}
