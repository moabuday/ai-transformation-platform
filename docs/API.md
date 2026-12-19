# REST API

Base: `/api`. User calls send `x-user-id` (MVP; swap for `Authorization: Bearer <Entra token>`). The platform admin may send
`x-tenant-id`. Errors: `{ "error": string, "details"?: string[] }` with 400/401/403/404/409/415/422.

## Meta & identity
| Method | Path | Notes |
|---|---|---|
| GET | `/meta` | roles, phases, modules matrix, entity field metadata, dimensions, question bank, models, metric & event catalogs |
| GET | `/demo-users` | demo sign-in list |
| GET | `/me` | current user, accessible tenants & projects |
| GET | `/stream?as=<userId>` | Server-Sent Events: `{type:'change', eventType, projectId, entity, recordId}` |

## Enterprise setup
| Method | Path | Roles |
|---|---|---|
| GET/POST | `/tenants` | POST: platform admin (onboard enterprise, generates API key; optional `adminEmail` → Enterprise Admin, `leadEmail` → Transformation Lead) |
| PATCH | `/tenants/:tenantId` | Platform/Enterprise Admin: `{name, industry, region}` |
| PATCH/DELETE | `/tenants/:tenantId/business-units/:id`, `/tech-stacks/:id`, `/projects/:id`, `/users/:id` | setup roles; deleting a project requires Platform/Enterprise Admin |
| POST/PUT/DELETE | `/tenants/:tenantId/roles[/:role]` | Platform/Enterprise Admin: create, change permissions, delete custom roles |
| PUT | `/tenants/:tenantId/fields/:kind` | Platform/Enterprise Admin: custom fields |
| PATCH | `/tenants/:tenantId/users/:userId` | setup roles; only Platform/Enterprise Admins can grant or change `enterprise_admin` |
| PUT | `/tenants/:tenantId/sso` | Platform/Enterprise Admin: `{enabled, provider: "microsoft"/"google", domains[], entraTenantId, autoProvision, defaultRole, defaultProjectIds[], enforce}` |
| GET/PUT | `/tenants/:tenantId/directory` | GET: setup roles; PUT: Platform/Enterprise Admin `{clientId, secret}` connects the company directory (Entra ID), `{enabled:false}` disconnects. See DIRECTORY.md |
| POST | `/tenants/:tenantId/directory/test` | Platform/Enterprise Admin: check an app registration without saving |
| GET | `/tenants/:tenantId/directory/search?type=users\|groups&q=` | setup roles: search Entra people (2+ letters) or groups |
| GET | `/tenants/:tenantId/directory/groups/:groupId/members` | setup roles: everyone in a group, nested groups included |
| POST | `/tenants/:tenantId/directory/import` | setup roles: `{userIds[], groupIds[], role, buId, projectIds[]}` adds directory people as users |
| GET | `/projects/:projectId/directory[/search\|/groups/:groupId/members]` | assessment managers: the same search, for assigning work |
| GET/POST/PATCH | `/platform/admins[/:userId]` | Platform Admin only: list / add / enable-disable platform admins |
| GET | `/tenants/:tenantId/overview` | BUs, tech stacks, users, projects |
| POST | `/tenants/:tenantId/business-units` \| `/tech-stacks` \| `/users` \| `/projects` | admin, transformation lead (project creation generates 5 phases, gates, milestones, starter tasks) |
| GET | `/tenants/:tenantId/portfolio` | full-visibility roles; cross-project summary |
| GET/PATCH | `/projects/:projectId` | GET returns project, phases, `visibleModules`, per-entity `permissions`; PATCH (lead) incl. `baseline` |
| GET/POST/PATCH | `/projects/:projectId/communities[/:id]` | admin, lead, change manager |
| GET | `/projects/:projectId/lookups` | id/name lists for form references |

## Generic log entities
`/projects/:projectId/e/:entity` — `GET` (returns `{rows, permissions}`), `POST`, `PATCH /:id`, `DELETE /:id`.
Entities: `task, quickWin, agentRequirement, designSpec, signOff, enablementPlan, kpi, kpiReading, usageRecord,
licenseAllocation, pilotCohort, championLog, issue, scalingWave, handoverItem, optimizationItem, pulseCheck`.
Field definitions: `GET /meta` → `entities` (see SCHEMA.md). Writes emit `aitp.<entity>.created|updated|deleted|statusChanged`.

## Timeline
| Method | Path | Notes |
|---|---|---|
| GET | `/projects/:id/timeline` | phases, milestones, tasks (role-filtered, `overdue`/`flagged`), change log, validation |
| POST | `/projects/:id/timeline/preview` | `{entityType:'phase'\|'milestone', id, startDate, endDate \| date, mode:'shift'\|'flag', cascadePhases}` → impact + validation |
| POST | `/projects/:id/timeline/apply` | same body (+`force`) → persists, flags tasks, emits `aitp.timeline.changed` |
| POST | `/projects/:id/tasks/:taskId/acknowledge` | owner acknowledges a date change |
| POST | `/projects/:id/milestones` | create milestone |
| PATCH/POST | `/projects/:id/phases/:phaseId/gates[/:gateId]` | toggle / add gate criteria |
| POST | `/projects/:id/phases/advance` | gate check; `{override, justification}` for Steering/Admin |

## Assessments
| Method | Path | Notes |
|---|---|---|
| GET/POST | `/projects/:id/assessment-templates` | POST = custom builder `{name, baseTemplateIds[], dimensions[], questionIds[], customQuestions[{dimension,text}], tenantWide}` |
| GET/POST | `/projects/:id/assessment-assignments` | POST `{templateIds[] (or templateId), title, dueDate, isBaseline, targets:{userIds, roles, buIds, communityIds}}` - one assignment per template |
| GET | `/projects/:id/assessments/mine` | assignments targeting me + my response |
| POST | `/projects/:id/assessment-assignments/:aid/responses` | `{answers:{qid:1-5}}` |
| GET | `/projects/:id/assessments/results` | baseline vs current, by dimension / BU / stakeholder group, completion |

## Videos (upload-only)
`GET /projects/:id/videos` · `POST` multipart (`file` video/* up to 2 GB + metadata fields) · `PATCH /:vid` · `GET /:vid/file` · `DELETE /:vid`

## Analytics
`GET /projects/:id/dashboard` (role-filtered sections) · `/roi` · `/kpis/board` · `/usage?from&to&buId&model`

## Enterprise single sign-on (public)
| Method | Path | Notes |
|---|---|---|
| GET | `/sso/discover?email=` | identity provider + sign-in parameters (Entra `tenant` / Workspace `hd`) for this work email |
| POST | `/sso/exchange` | `Authorization: Bearer <Firebase ID token>`, body `{idpToken}`: verifies the Microsoft/Google ID token signature, directory (`tid`/`hd`) and domain, then links or just-in-time creates the user in that enterprise |

## AI model connectors
`/projects/:id/ai-connectors` (admins & transformation lead): `GET` (provider catalogue + connectors, secrets masked), `POST {provider, techStackId, buId?, values:{...}}`, `PATCH /:cid`, `DELETE /:cid[?purge=true]`, `POST /:cid/test`, `POST /:cid/sync {days}`.
Providers: `anthropic` (Usage & Cost Analytics API, admin key), `openai` (organization usage & costs), `github_copilot`, `m365_copilot` (Graph reports), `azure_openai` (Azure Monitor token metrics), `custom_push` (use `/inbound/usage`). Synced rows are `usageRecord`s with `source: connector:<id>`; enabled connectors auto-sync every 12 h. Secrets are AES-256-GCM encrypted at rest.

## Integrations
See [POWER_AUTOMATE.md](POWER_AUTOMATE.md): `/projects/:id/integrations[/webhooks|/test]`, `/projects/:id/signoffs/:sid/decision`, `/inbound/*`.
