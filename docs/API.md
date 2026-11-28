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
| GET/POST | `/tenants` | POST: platform admin (onboard enterprise, generates API key) |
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
| GET/POST | `/projects/:id/assessment-assignments` | POST `{templateId, title, dueDate, isBaseline, targets:{userIds, roles, buIds, communityIds}}` |
| GET | `/projects/:id/assessments/mine` | assignments targeting me + my response |
| POST | `/projects/:id/assessment-assignments/:aid/responses` | `{answers:{qid:1-5}}` |
| GET | `/projects/:id/assessments/results` | baseline vs current, by dimension / BU / stakeholder group, completion |

## Videos (upload-only)
`GET /projects/:id/videos` · `POST` multipart (`file` video/* up to 2 GB + metadata fields) · `PATCH /:vid` · `GET /:vid/file` · `DELETE /:vid`

## Analytics
`GET /projects/:id/dashboard` (role-filtered sections) · `/roi` · `/kpis/board` · `/usage?from&to&buId&model`

## Integrations
See [POWER_AUTOMATE.md](POWER_AUTOMATE.md): `/projects/:id/integrations[/webhooks|/test]`, `/projects/:id/signoffs/:sid/decision`, `/inbound/*`.
