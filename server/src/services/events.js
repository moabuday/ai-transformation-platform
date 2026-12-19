// Domain event bus: persists to an outbox, delivers to webhook subscribers
// (e.g. Power Automate "When an HTTP request is received" triggers), and pushes SSE to live UIs.
import crypto from 'node:crypto';
import { db, uid, nowIso, trackPending } from '../db/store.js';
import { featureOn } from './features.js';
import { notifyFromEvent } from './notifications.js';

const sseClients = new Set();
const OUTBOX_MAX = 1000;

export function addSseClient(client) {
  sseClients.add(client);
  return () => sseClients.delete(client);
}

function matches(patterns, eventType) {
  return (patterns || []).some((p) => p === '*' || p === eventType || (p.endsWith('.*') && eventType.startsWith(p.slice(0, -1))));
}

export function sign(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret || '').update(body).digest('hex');
}

/**
 * Emit a domain event.
 * @param {string} type e.g. "issue.created", "timeline.changed", "signoff.requested"
 * @param {object} p { tenantId, projectId, entity, record, actor, data }
 */
export function emit(type, { tenantId, projectId = null, entity = null, record = null, actor = null, data = null }) {
  const evt = {
    id: uid('evt'),
    eventType: `aitp.${type}`,
    schemaVersion: '1.0',
    occurredAt: nowIso(),
    tenantId,
    projectId,
    entity,
    entityLogicalName: entity ? `aitp_${entity.toLowerCase()}` : null,
    recordId: record?.id || null,
    actor: actor ? { id: actor.id, name: actor.name, email: actor.email, role: actor.role } : null,
    data: data ?? record,
  };
  const row = db.insert('outbox', { ...evt, deliveries: [] });
  db.trim('outbox', OUTBOX_MAX);

  // Webhook delivery (fire and forget, results recorded on the outbox row)
  const subs = featureOn(tenantId, 'integrations') ? db.where('webhookSubscription', (s) => s.active && s.tenantId === tenantId && matches(s.events, evt.eventType)) : [];
  // Delivery is tracked so the response waits for it (serverless instances throttle CPU after responding).
  for (const sub of subs) trackPending(deliver(sub, evt, row).then(() => db.touch('outbox', row)));

  // Email notifications set up by the enterprise (sent in the background from its own mailbox)
  try { notifyFromEvent(evt); } catch (e) { console.error('Notification failed', e); }

  // Live UI push
  for (const c of sseClients) {
    if (c.crossTenant || c.tenantId === tenantId) {
      c.send({ type: 'change', eventType: evt.eventType, projectId, entity, recordId: evt.recordId });
    }
  }
  return evt;
}

async function deliver(sub, evt, row) {
  const body = JSON.stringify(evt);
  const started = Date.now();
  try {
    const res = await fetch(sub.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aitp-event': evt.eventType, 'x-aitp-signature': sign(sub.secret, body) },
      body,
      signal: AbortSignal.timeout(6000),
    });
    row.deliveries.push({ subscriptionId: sub.id, status: res.status, ok: res.ok, ms: Date.now() - started, at: nowIso() });
  } catch (err) {
    row.deliveries.push({ subscriptionId: sub.id, status: 0, ok: false, error: String(err.message || err), ms: Date.now() - started, at: nowIso() });
  }
}

export const EVENT_CATALOG = [
  { type: 'aitp.<entity>.created', description: 'Any logged record created (issue, quickWin, agentRequirement, championLog, ...)' },
  { type: 'aitp.<entity>.updated', description: 'Any logged record updated; data contains the full record and `changes`' },
  { type: 'aitp.<entity>.deleted', description: 'Record deleted' },
  { type: 'aitp.<entity>.statusChanged', description: 'Status field transitioned - ideal Power Automate approval/notification trigger' },
  { type: 'aitp.timeline.changed', description: 'Phase/milestone dates changed; includes affected tasks and owner roles to notify' },
  { type: 'aitp.phase.advanced', description: 'Project advanced to the next phase after gate check' },
  { type: 'aitp.signoff.requested', description: 'GRC/security sign-off requested - start an Approvals flow' },
  { type: 'aitp.signoff.decided', description: 'Sign-off approved/rejected (from UI or Power Automate callback)' },
  { type: 'aitp.assessment.assigned', description: 'Assessment assigned; includes resolved recipient list for notifications' },
  { type: 'aitp.user.created', description: 'User added in Enterprise Setup' },
  { type: 'aitp.user.provisioned', description: 'User created automatically on first company (SSO) sign-in' },
  { type: 'aitp.assessment.submitted', description: 'Assessment response submitted' },
  { type: 'aitp.video.uploaded', description: 'Workflow video uploaded - trigger external analysis' },
  { type: 'aitp.directory.leaverOwnsItems', description: 'Someone leaving the company (per the directory) still owns agents, tasks, issues or KPIs; data.people lists who and what, once per person' },
  { type: 'aitp.directory.synced', description: 'The company directory was copied (people and group counts)' },
  { type: 'aitp.kpi.thresholdBreached', description: 'KPI moved to at-risk/off-track status' },
  { type: 'aitp.usage.ingested', description: 'Telemetry batch ingested' },
];
