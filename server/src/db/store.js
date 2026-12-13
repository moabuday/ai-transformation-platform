// Document store with a tenant/project-scoped repository.
//
// Two backends, same synchronous API:
//  - Firestore (production, single long-running instance e.g. Render): all collections are loaded into an
//    in-memory cache on start; every write updates the cache and is queued as a Firestore write.
//    `flushPending()` is awaited before each HTTP response so nothing is lost if the instance sleeps. Run exactly
//    ONE instance so the cache stays the single source of truth.
//  - JSON file (local development): server/data/db.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../../data');
export const DB_FILE = path.join(DATA_DIR, 'db.json');

export const USE_FIRESTORE = !!(process.env.K_SERVICE || process.env.FUNCTION_TARGET || process.env.USE_FIRESTORE === '1');
const FS_PREFIX = 'aitp_';

// All collections the app uses (loaded on cold start in Firestore mode).
export const COLLECTIONS = [
  'tenant', 'businessUnit', 'techStack', 'user', 'project', 'phase', 'milestone', 'task', 'timelineChange', 'community',
  'assessmentTemplate', 'assessmentAssignment', 'assessmentResponse', 'workflowVideo', 'webhookSubscription', 'outbox',
  'quickWin', 'agentRequirement', 'designSpec', 'signOff', 'enablementPlan', 'kpi', 'kpiReading', 'usageRecord',
  'licenseAllocation', 'pilotCohort', 'championLog', 'issue', 'scalingWave', 'handoverItem', 'optimizationItem', 'pulseCheck',
  'aiConnector', 'agent', 'agentModel',
];

let data = {};
let saveTimer = null;
let firestore = null;
let ops = []; // pending Firestore ops: { type: 'set'|'delete', coll, id, doc }
const pendingTasks = new Set(); // other async work to finish before responding (e.g. webhook deliveries)

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}
export function nowIso() {
  return new Date().toISOString();
}

// ---------- loading ----------
export async function initDb() {
  if (USE_FIRESTORE) {
    const { getFirestore } = await import('firebase-admin/firestore');
    const { adminApp } = await import('../services/firebaseAdmin.js');
    firestore = getFirestore(await adminApp());
    firestore.settings({ ignoreUndefinedProperties: true });
    const snaps = await Promise.all(COLLECTIONS.map((c) => firestore.collection(FS_PREFIX + c).get()));
    data = {};
    COLLECTIONS.forEach((c, i) => { data[c] = snaps[i].docs.map((d) => d.data()); });
    return true;
  }
  if (fs.existsSync(DB_FILE)) {
    data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return true;
  }
  data = {};
  return false;
}

export function saveNow() {
  if (USE_FIRESTORE) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, DB_FILE);
}

function persist(type, coll, row) {
  if (USE_FIRESTORE) ops.push({ type, coll, id: row.id, doc: type === 'set' ? JSON.parse(JSON.stringify(row)) : null });
  else { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
}

/** Register async work that must complete before the HTTP response is sent. */
export function trackPending(promise) {
  const p = Promise.resolve(promise).catch(() => {}).finally(() => pendingTasks.delete(p));
  pendingTasks.add(p);
  return p;
}

/** Write queued changes to Firestore (batched) and wait for tracked async work. */
export async function flushPending() {
  if (USE_FIRESTORE && ops.length) {
    const batchOps = ops;
    ops = [];
    // Coalesce: last op per doc wins
    const last = new Map();
    for (const o of batchOps) last.set(`${o.coll}/${o.id}`, o);
    const list = [...last.values()];
    for (let i = 0; i < list.length; i += 450) {
      const batch = firestore.batch();
      for (const o of list.slice(i, i + 450)) {
        const ref = firestore.collection(FS_PREFIX + o.coll).doc(o.id);
        if (o.type === 'set') batch.set(ref, o.doc);
        else batch.delete(ref);
      }
      await batch.commit();
    }
  }
  if (pendingTasks.size) await Promise.all([...pendingTasks]);
}

function coll(name) {
  if (!data[name]) data[name] = [];
  return data[name];
}

export const db = {
  all: (name) => coll(name),
  get: (name, id) => coll(name).find((r) => r.id === id) || null,
  where: (name, pred) => coll(name).filter(pred),
  insert(name, rec) {
    const row = { id: rec.id || uid(name.slice(0, 4)), createdAt: nowIso(), updatedAt: nowIso(), ...rec };
    coll(name).push(row);
    persist('set', name, row);
    return row;
  },
  update(name, id, patch) {
    const row = coll(name).find((r) => r.id === id);
    if (!row) return null;
    Object.assign(row, patch, { id: row.id, tenantId: row.tenantId, projectId: row.projectId, updatedAt: nowIso() });
    for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
    persist('set', name, row);
    return row;
  },
  /** Re-persist a row that was mutated in place (e.g. appended webhook deliveries). */
  touch(name, row) {
    persist('set', name, row);
  },
  remove(name, id) {
    const c = coll(name);
    const i = c.findIndex((r) => r.id === id);
    if (i < 0) return false;
    const [row] = c.splice(i, 1);
    persist('delete', name, row);
    return true;
  },
  trim(name, max) {
    const c = coll(name);
    if (c.length > max) for (const row of c.splice(0, c.length - max)) persist('delete', name, row);
  },
};

/**
 * Scoped repository: every read/write is filtered/stamped by tenantId (+ projectId when present).
 * This is the enforcement point for multi-tenant & multi-project isolation.
 */
export function scoped({ tenantId, projectId }) {
  if (!tenantId) throw new Error('scoped() requires tenantId');
  const inScope = (r) => r.tenantId === tenantId && (!projectId || r.projectId === projectId);
  return {
    tenantId,
    projectId,
    list: (name, pred = () => true) => db.all(name).filter((r) => inScope(r) && pred(r)),
    get(name, id) {
      const r = db.get(name, id);
      return r && inScope(r) ? r : null;
    },
    insert: (name, rec) => db.insert(name, { ...rec, tenantId, ...(projectId ? { projectId } : {}) }),
    update(name, id, patch) {
      const r = db.get(name, id);
      if (!r || !inScope(r)) return null;
      return db.update(name, id, patch);
    },
    remove(name, id) {
      const r = db.get(name, id);
      if (!r || !inScope(r)) return false;
      return db.remove(name, id);
    },
  };
}
