# AI Transformation, Adoption & Change Management Platform

Multi-tenant, multi-project web app that guides enterprises through a 5-phase AI transformation journey,
with role- and phase-filtered views, live KPI / ROI / token tracking, and Power Automate-ready APIs.

**Live app:** https://moabuday.github.io/ai-transformation-platform/

## Hosting architecture

| Part | Where |
|---|---|
| Web app (React + Vite) | GitHub Pages - built & deployed by `.github/workflows/pages.yml` on every push to `main` |
| API (Express) | Firebase Cloud Functions 2nd gen - function `aitp` (`server/src/function.js`), us-central1 |
| Database | Cloud Firestore (collections prefixed `aitp_`), server-only access (`firestore.rules`) |
| Sign-in | Firebase Authentication (email/password with verification, Google) |
| Workflow videos | Firebase Storage (`storage.rules`: browsers may only create under `uploads/<tenant>/<project>/`) |

## Getting started (first use)

1. Open the live app and **create an account**. The first verified user becomes **Platform Admin**.
2. Onboard an enterprise (optionally inviting its AI Transformation Lead by email) and create the first project.
3. In **Enterprise Setup**, add business units, the AI tech stack, users (invited by email, each with a role) and communities.
4. Invited users sign in with the same email. Their role and the project phase decide what they see.

There is no demo data: everything is created by your users. The built-in 7-dimension readiness framework and
stakeholder assessment templates are installed automatically.

## Deploying changes

```bash
npm install
firebase deploy --only functions,firestore:rules,storage   # API + security rules
git push                                                   # web app (GitHub Actions → Pages)
```
Config: `client/.env.production` (public Firebase web config + API URL) and `server/.env.<projectId>` (`CORS_ORIGINS`).

## Local development

```bash
cp server/.env.example server/.env   # set DEV_AUTH=1 for header-based local sign-in
npm run dev                          # API :4000 (JSON file store), web :5173
```
With `DEV_AUTH=1`, set `VITE_DEV_EMAIL=you@example.com` in `client/.env.local` to sign in without Firebase locally.

## Code map

```
server/src
  app.js / function.js / index.js  Express app · Cloud Function entry · local server
  config/      roles × modules × phases matrix, entity metadata (forms + Dataverse schema), assessment framework
  db/          store.js (Firestore write-through cache / JSON file, scoped tenant+project repository), bootstrap.js
  middleware/  Firebase ID-token auth → invited user, project scoping, role/phase permissions
  services/    auth, events (outbox + signed webhooks), timeline (validation + task sync), metrics (readiness, KPIs, ROI, usage)
  routes/      meta · org · entities · timeline · assessments · videos · analytics · integrations
client/src     pages (Login, Onboarding, Dashboard, Setup, Timeline, Assessments, Videos, …), components, context
docs/          API.md · POWER_AUTOMATE.md · SCHEMA.md
```

### Notes
- **Isolation:** every record carries `tenantId` + `projectId`; all access goes through `scoped()`. Inbound API keys only reach their own tenant.
- **Scale:** the function runs with `maxInstances: 1` and an in-memory cache loaded from Firestore on cold start. This is ideal for MVP-scale
  data volumes. For large telemetry volumes, move `usageRecord` aggregation to Firestore queries or BigQuery.
- **Live updates:** clients poll `/api/pulse` every 15 s and refresh when data changes.
