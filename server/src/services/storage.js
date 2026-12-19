// Choosing and changing where an enterprise's business data is kept.
// A move copies first, reads the copy back to check it, and only then switches. The old copy is left in place
// until an administrator deletes it.
import {
  db, uid, nowIso, USE_FIRESTORE, flushPending, storageStatus, tenantRecords,
  beginMove, endMove, useStorage, reconnect, replacePlatform, clearPlatform,
} from '../db/store.js';
import { STORAGE_TYPES } from '../storage/index.js';
import { encryptSecret, decryptSecret } from './secrets.js';

/** 424, not 5xx: the reason must survive production's masking of server errors. */
const fail = (message, status = 424) => Object.assign(new Error(message), { status });
const recordOf = (tenantId) => db.where('tenantStorage', (r) => r.tenantId === tenantId)[0] || null;
const same = (a, b) => a.type === b.type && (a.type === 'platform' || STORAGE_TYPES[a.type].location(a.config) === STORAGE_TYPES[b.type].location(b.config));
const labelOf = (s) => (s.type === 'platform' ? 'Platform database' : `${STORAGE_TYPES[s.type].label} (${STORAGE_TYPES[s.type].location(s.config)})`);

export function storageView(tenantId) {
  const r = recordOf(tenantId);
  const previous = r?.previous && (USE_FIRESTORE || r.previous.type !== 'platform') ? { type: r.previous.type, label: labelOf(r.previous) } : null;
  return {
    type: r?.type || 'platform', config: r?.config || {}, hasSecret: !!r?.secret, movedAt: r?.movedAt, movedBy: r?.movedBy,
    records: tenantRecords(tenantId).length, previous, ...storageStatus(tenantId),
  };
}

/** Validate submitted settings. A blank password is reused only for the very same database. */
function prepare(tenantId, input) {
  const type = input?.type;
  if (type === 'platform') return { type };
  const kind = STORAGE_TYPES[type];
  if (!kind) throw fail('Choose where to keep the data', 400);
  let config;
  try { config = kind.clean(input.config); } catch (e) { throw fail(e.message, 400); }
  let secret = String(input.secret || '').trim();
  if (!secret) {
    const current = recordOf(tenantId);
    const identity = (c) => [c.clientId, c.tenantId, c.user].join('|');
    const known = [current, current?.previous].find((s) => s?.secret && same(s, { type, config }) && identity(s.config) === identity(config));
    try { secret = known ? decryptSecret(known.secret) : ''; } catch { secret = ''; }
  }
  if (!secret && type === 'sharepoint') {
    // The Microsoft setup screen keeps the secret of the app it created for this site.
    const made = db.where('msConnection', (r) => r.tenantId === tenantId)[0]?.apps?.storage;
    if (made?.secret && made.clientId === config.clientId) { try { secret = decryptSecret(made.secret) || ''; } catch { secret = ''; } }
  }
  if (!secret) throw fail(type === 'sql' ? 'Enter the database password' : 'Enter the client secret', 400);
  return { type, config, secret };
}

const open = (s) => STORAGE_TYPES[s.type].create(s.config, s.secret);
const attempt = async (what, work) => {
  try { return await work(); } catch (e) { throw e.status ? e : fail(`${what}: ${String(e.message || e).slice(0, 300)}`); }
};

export async function testStorage(tenantId, input) {
  const next = prepare(tenantId, input);
  if (next.type === 'platform') return;
  const adapter = open(next);
  try { await attempt('Could not connect', () => adapter.test()); } finally { await adapter.close(); }
}

/** Order-independent form of a record, to compare what was sent with what came back. */
const canonical = (v) => (v && typeof v === 'object'
  ? (Array.isArray(v) ? `[${v.map(canonical).join()}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join()}}`)
  : JSON.stringify(v));

function verify(sent, received) {
  const back = new Map(received.map(({ coll, row }) => [`${coll}/${row.id}`, canonical(row)]));
  const bad = sent.filter(({ coll, row }) => back.get(`${coll}/${row.id}`) !== canonical(row)).length;
  if (bad || back.size !== sent.length) throw fail(`The copy does not match what was sent (${sent.length} records sent, ${back.size} found, ${bad} differ), so nothing was switched`);
}

function save(tenantId, values) {
  const r = recordOf(tenantId);
  return r ? db.update('tenantStorage', r.id, values) : db.insert('tenantStorage', { id: uid('store'), tenantId, ...values });
}

const busy = new Set();
export async function switchStorage(tenantId, input, actorName) {
  if (busy.has(tenantId)) throw fail('A move is already running', 409);
  busy.add(tenantId);
  try {
    const next = prepare(tenantId, input);
    const record = recordOf(tenantId);
    const current = record ? { type: record.type, config: record.config, secret: record.secret } : { type: 'platform' };
    const stored = next.type === 'platform' ? { type: 'platform', config: null, secret: null } : { type: next.type, config: next.config, secret: encryptSecret(next.secret) };

    if (same(current, next)) {
      if (next.type !== 'platform') {
        const adapter = open(next);
        await attempt('Could not connect', () => adapter.test());
        await reconnect(tenantId, adapter);
        save(tenantId, stored);
      }
    } else {
      if (storageStatus(tenantId).status === 'unavailable') throw fail('The current database cannot be reached, so its data cannot be moved. Restore access to it first.', 409);
      const adapter = next.type === 'platform' ? null : open(next);
      if (adapter) await attempt('Could not connect', () => adapter.test());
      beginMove(tenantId);
      try {
        await flushPending(tenantId);
        if (storageStatus(tenantId).pending) throw fail('Some changes are still waiting to be saved to the current database. Try again shortly.', 409);
        const records = tenantRecords(tenantId);
        await attempt('Copying the data failed, so nothing was switched', async () => {
          if (!adapter) return replacePlatform(tenantId, records);
          await adapter.replace(tenantId, records);
          return verify(records, await adapter.load(tenantId));
        });
        useStorage(tenantId, adapter);
        save(tenantId, { ...stored, previous: current, movedAt: nowIso(), movedBy: actorName });
      } finally {
        endMove(tenantId);
      }
    }
    await flushPending(tenantId);
    return storageView(tenantId);
  } finally {
    busy.delete(tenantId);
  }
}

export async function deleteOldCopy(tenantId) {
  const r = recordOf(tenantId);
  const old = r?.previous;
  if (!old || same(old, r.type === 'platform' ? { type: 'platform' } : r)) throw fail('There is no old copy to delete', 400);
  if (storageStatus(tenantId).status !== 'ok') throw fail('Fix the current database before deleting the old copy', 409);
  if (old.type === 'platform') await clearPlatform(tenantId);
  else {
    const adapter = open({ ...old, secret: decryptSecret(old.secret) });
    try { await attempt('Could not delete the old copy', () => adapter.clear(tenantId)); } finally { await adapter.close(); }
  }
  db.update('tenantStorage', r.id, { previous: null });
  await flushPending(tenantId);
  return storageView(tenantId);
}
