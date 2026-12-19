// Document store with a tenant/project-scoped repository.
//
// Everything is held in an in-memory cache with one synchronous API; writes are queued and `flushPending()` is
// awaited before each HTTP response. Run exactly ONE instance so the cache stays the single source of truth.
//
// Where records are persisted:
//  - Platform database: Firestore in production, server/data/db.json in local development.
//  - An enterprise may move its business data to its own SharePoint site or SQL database (storage/*.js).
//    Sign-in accounts, enterprise settings and stored credentials (CENTRAL) always stay in the platform database.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { STORAGE_TYPES } from '../storage/index.js';
import { decryptSecret } from '../services/secrets.js';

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
  'aiConnector', 'agent', 'agentModel', 'tenantStorage', 'featurePackage', 'tenantDirectory', 'notificationSender', 'notificationRule', 'notificationLog',
  'directoryConnection', 'directoryPerson', 'directoryGroup', 'msConnection',
];

/** Never moved to an enterprise's own database (and never accepted from one). */
export const CENTRAL = new Set(['tenant', 'user', 'tenantStorage', 'aiConnector', 'agentModel', 'webhookSubscription', 'featurePackage', 'tenantDirectory',
  'notificationSender', 'notificationRule', 'notificationLog', 'directoryConnection', 'msConnection']);

let data = {};
let saveTimer = null;
let firestore = null;
let ops = []; // pending Firestore ops: { type: 'set'|'delete', coll, id, doc }
const pendingTasks = new Set(); // other async work to finish before responding (e.g. webhook deliveries)
const external = new Map(); // tenantId -> { adapter, status: 'ok'|'failing'|'unavailable', error, queue, chain }
const moving = new Set(); // tenants whose data is being copied to another database

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}
export function nowIso() {
  return new Date().toISOString();
}

const isExternal = (name, row) => !CENTRAL.has(name) && external.has(row.tenantId);
const clone = (row) => JSON.parse(JSON.stringify(row));
const withTimeout = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The database did not answer in time')), ms); })])
    .finally(() => clearTimeout(timer));
};

// ---------- loading ----------
export async function initDb() {
  let existed = true;
  if (USE_FIRESTORE) {
    const { getFirestore } = await import('firebase-admin/firestore');
    const { adminApp } = await import('../services/firebaseAdmin.js');
    firestore = getFirestore(await adminApp());
    firestore.settings({ ignoreUndefinedProperties: true });
    const snaps = await Promise.all(COLLECTIONS.map((c) => firestore.collection(FS_PREFIX + c).get()));
    data = {};
    COLLECTIONS.forEach((c, i) => { data[c] = snaps[i].docs.map((d) => d.data()); });
  } else if (fs.existsSync(DB_FILE)) {
    data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } else {
    data = {};
    existed = false;
  }
  external.clear();
  await Promise.all(coll('tenantStorage').filter((r) => STORAGE_TYPES[r.type]).map((r) => connectStorage(r)));
  return existed;
}

async function connectStorage(record) {
  const { tenantId } = record;
  // Anything of this enterprise still in the platform database is an old copy.
  for (const name of Object.keys(data)) if (!CENTRAL.has(name)) data[name] = data[name].filter((r) => r.tenantId !== tenantId);
  const entry = { adapter: null, status: 'unavailable', error: null, queue: new Map(), chain: Promise.resolve() };
  external.set(tenantId, entry);
  try {
    entry.adapter = STORAGE_TYPES[record.type].create(record.config, decryptSecret(record.secret));
  } catch (e) {
    entry.error = 'The saved database password can no longer be read. Enter it again.';
    return;
  }
  await loadExternal(tenantId, entry);
}

async function loadExternal(tenantId, entry) {
  if (!entry.adapter) return;
  try {
    merge(tenantId, await withTimeout(entry.adapter.load(tenantId), 40000));
    Object.assign(entry, { status: 'ok', error: null });
  } catch (e) {
    Object.assign(entry, { status: 'unavailable', error: String(e.message || e).slice(0, 300) });
    console.error(`Storage for ${tenantId} is unavailable: ${entry.error}`);
  }
}

/** Add an enterprise database's records to the cache. It is not trusted: it can only supply its own data. */
function merge(tenantId, records) {
  const usable = records.filter(({ coll: name, row }) => COLLECTIONS.includes(name) && !CENTRAL.has(name) && typeof row?.id === 'string');
  usable.sort((a, b) => (b.coll === 'project') - (a.coll === 'project')); // projects first, so references can be checked
  const taken = new Map();
  for (const { coll: name, row } of usable) {
    if (!taken.has(name)) taken.set(name, new Set(coll(name).map((r) => r.id)));
    if (taken.get(name).has(row.id)) continue;
    const project = name !== 'project' && row.projectId && coll('project').find((p) => p.id === row.projectId);
    if (project && project.tenantId !== tenantId) continue;
    taken.get(name).add(row.id);
    coll(name).push({ ...row, tenantId });
  }
}

export function saveNow() {
  if (USE_FIRESTORE) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  const local = external.size ? Object.fromEntries(Object.entries(data).map(([n, rows]) => [n, rows.filter((r) => !isExternal(n, r))])) : data;
  fs.writeFileSync(tmp, JSON.stringify(local));
  fs.renameSync(tmp, DB_FILE);
}

/** Refuse a change that could not be stored, before it reaches the cache. */
function guard(name, row) {
  // The event log may be skipped; it must not stop sign-ins or settings changes.
  if (CENTRAL.has(name) || name === 'outbox' || !row.tenantId) return;
  if (moving.has(row.tenantId)) throw Object.assign(new Error('Your data is being moved to another database. Try again in a few minutes.'), { status: 503 });
  const entry = external.get(row.tenantId);
  if (entry && entry.status !== 'ok') {
    throw Object.assign(new Error('Your enterprise database cannot be reached, so changes are paused. An Enterprise Admin can check it under Enterprise Setup → Data storage.'), { status: 503 });
  }
}

function persist(type, name, row) {
  const doc = type === 'set' ? clone(row) : null;
  if (isExternal(name, row)) external.get(row.tenantId).queue.set(`${name}/${row.id}`, { type, coll: name, id: row.id, doc });
  else if (USE_FIRESTORE) ops.push({ type, coll: name, id: row.id, doc });
  else { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
}

/** Register async work that must complete before the HTTP response is sent. */
export function trackPending(promise) {
  const p = Promise.resolve(promise).catch(() => {}).finally(() => pendingTasks.delete(p));
  pendingTasks.add(p);
  return p;
}

async function commitFirestore(list) {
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

/** One write at a time per enterprise database; failed changes stay queued and are tried again. */
function flushExternal(tenantId, entry) {
  entry.chain = entry.chain.then(async () => {
    if (!entry.queue.size || entry.status === 'unavailable') return;
    const batch = entry.queue;
    entry.queue = new Map();
    try {
      await entry.adapter.apply(tenantId, [...batch.values()]);
      Object.assign(entry, { status: 'ok', error: null });
    } catch (e) {
      entry.queue = new Map([...batch, ...entry.queue]); // newer changes to the same record win
      Object.assign(entry, { status: 'failing', error: String(e.message || e).slice(0, 300) });
      console.error(`Storage write for ${tenantId} failed: ${entry.error}`);
    }
  });
  return entry.chain;
}

/** Write queued changes and wait for tracked async work. With a tenantId, waits for that enterprise's database only. */
export async function flushPending(tenantId) {
  if (pendingTasks.size) await Promise.all([...pendingTasks]);
  if (USE_FIRESTORE && ops.length) {
    const batchOps = ops;
    ops = [];
    // Coalesce: last op per doc wins
    const last = new Map();
    for (const o of batchOps) last.set(`${o.coll}/${o.id}`, o);
    await commitFirestore([...last.values()]);
  }
  const writes = [...external].map(([id, entry]) => [id, flushExternal(id, entry)]);
  await Promise.all(writes.filter(([id]) => !tenantId || id === tenantId).map(([, write]) => write));
}

// ---------- enterprise databases ----------
export function storageStatus(tenantId) {
  const entry = external.get(tenantId);
  return { status: moving.has(tenantId) ? 'moving' : entry?.status || 'ok', error: entry?.error || null, pending: entry?.queue.size || 0 };
}
/** Try again where a database was unreachable or refused a write. */
export async function retryStorage() {
  await Promise.all([...external].map(([id, entry]) => (entry.status === 'unavailable' ? loadExternal(id, entry) : flushExternal(id, entry))));
}
export function tenantRecords(tenantId) {
  return COLLECTIONS.filter((n) => !CENTRAL.has(n)).flatMap((n) => coll(n).filter((r) => r.tenantId === tenantId).map((row) => ({ coll: n, row: clone(row) })));
}
export const beginMove = (tenantId) => moving.add(tenantId);
export const endMove = (tenantId) => moving.delete(tenantId);
/** From now on persist this enterprise's data with `adapter` (null = platform database). The cache already holds it. */
export function useStorage(tenantId, adapter) {
  external.get(tenantId)?.adapter?.close();
  if (!adapter) external.delete(tenantId);
  else external.set(tenantId, { adapter, status: 'ok', error: null, queue: new Map(), chain: Promise.resolve() });
  if (!USE_FIRESTORE) saveNow();
}
/** Same database, new password or account. */
export async function reconnect(tenantId, adapter) {
  const entry = external.get(tenantId);
  entry.adapter?.close();
  entry.adapter = adapter;
  if (entry.status === 'unavailable') await loadExternal(tenantId, entry);
  else await flushExternal(tenantId, entry);
}
/** Delete the enterprise's business data held in the platform database. */
export async function clearPlatform(tenantId) {
  if (!USE_FIRESTORE) return; // the local JSON file is rewritten without it
  const names = COLLECTIONS.filter((n) => !CENTRAL.has(n));
  const snaps = await Promise.all(names.map((n) => firestore.collection(FS_PREFIX + n).where('tenantId', '==', tenantId).get()));
  await commitFirestore(names.flatMap((n, i) => snaps[i].docs.map((d) => ({ type: 'delete', coll: n, id: d.id }))));
}
export async function replacePlatform(tenantId, records) {
  if (!USE_FIRESTORE) return;
  await clearPlatform(tenantId);
  await commitFirestore(records.map(({ coll: name, row }) => ({ type: 'set', coll: name, id: row.id, doc: row })));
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
    guard(name, row);
    coll(name).push(row);
    persist('set', name, row);
    return row;
  },
  update(name, id, patch) {
    const row = coll(name).find((r) => r.id === id);
    if (!row) return null;
    guard(name, row);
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
    guard(name, c[i]);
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
