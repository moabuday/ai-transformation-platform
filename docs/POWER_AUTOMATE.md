# Power Automate integration guide

The platform is designed so workflow triggers, approvals and notifications can move into a Power Automate Solution
without changing the app's data model.

## 1. Outbound: platform → flow (webhooks)

Every domain event is written to an outbox, POSTed to matching webhook subscriptions, and pushed to live UIs.

**Set up:** create a flow with the trigger *When an HTTP request is received*. Paste its URL in
**Power Automate & API → Add webhook**, then choose event types (exact, `aitp.issue.*`, or `*`).

**Headers:** `x-aitp-event: <eventType>`, `x-aitp-signature: sha256=<HMAC-SHA256(secret, rawBody)>`

**Payload (envelope, schemaVersion 1.0):**
```json
{
  "id": "evt_…",
  "eventType": "aitp.timeline.changed",
  "schemaVersion": "1.0",
  "occurredAt": "2026-11-28T10:00:00.000Z",
  "tenantId": "ten_…",
  "projectId": "prj_…",
  "entity": "timelineChange",
  "entityLogicalName": "aitp_timelinechange",
  "recordId": "tlc_…",
  "actor": { "id": "usr_…", "name": "…", "email": "…", "role": "transformation_lead" },
  "data": { "...": "full record (or event-specific data)" }
}
```
Use *Parse JSON* with this envelope, then `Switch` on `eventType`.

### Recommended flows
| Event | Flow |
|---|---|
| `aitp.signoff.requested` | Start and wait for an approval (approver = role mailbox), then call `POST /api/inbound/signoff-decision` |
| `aitp.timeline.changed` | For each `data.affectedTasks`, post an Adaptive Card in Teams to the owner role channel/assignee |
| `aitp.assessment.assigned` | For each `data.recipients`, send an Outlook/Teams notification with the link |
| `aitp.video.uploaded` | Copy metadata to SharePoint and trigger external analysis; write back via `PATCH /projects/:id/videos/:vid` |
| `aitp.kpi.thresholdBreached` | Notify the KPI owner and Steering channel |
| `aitp.phase.advanced` | Announce in Teams, create a Planner bucket for the next phase |
| `aitp.issue.created` (severity High/Critical) | Create a ServiceNow / DevOps ticket |

## 2. Inbound: flow → platform (API key)

Header: `x-aitp-api-key: <tenant key>` (shown in **Power Automate & API**; store in an environment variable or Key Vault).
A key can only reach its own tenant's projects.

| Method | Path | Body |
|---|---|---|
| POST | `/api/inbound/signoff-decision` | `{projectId, signOffId, decision: Approved\|Rejected\|Conditional, approverEmail, comments}` |
| POST | `/api/inbound/usage` | `{projectId, records:[{date, techStackId, model, buId, workflow, agentRequirementId, inputTokens, outputTokens, credits, activeUsers, cost}]}` (max 5,000 per call) |
| POST | `/api/inbound/kpi-readings` | `{projectId, kpiId, value, date, note}` |
| POST | `/api/inbound/issues` | `{projectId, title, category, severity, description, reporterEmail, buId}` |
| GET | `/api/inbound/projects/{projectId}/tasks?flagged=true&ownerRole=…` | returns `{ value: [...] }` (OData-like, for *Apply to each*) |

Typical scheduled flow: daily, pull Copilot / Copilot Studio / model-provider usage exports, map them to records, then POST to `/api/inbound/usage`.
KPIs with source `telemetry` and the token tracker update live.

## 3. Dataverse migration

`docs/SCHEMA.md` lists every table and column with `aitp_` logical names, types, choices and lookups. Keep
`tenantId`/`projectId` as lookups on every table and enforce them via business units / security roles that mirror the
platform roles. The event envelope already carries `entityLogicalName` so flows can upsert into Dataverse directly.

## 4. Local testing

The seed creates an active subscription per tenant pointing to `http://localhost:4000/api/dev/webhook-sink`.
Open `GET /api/dev/webhook-sink` to see received payloads and signatures, or click **Send test event**.
