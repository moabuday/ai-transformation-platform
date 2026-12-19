# AI Transformation, Adoption & Change Management Platform

Multi-tenant, multi-project web app that guides enterprises through a 5-phase AI transformation journey,
with role- and phase-filtered views, live KPI / ROI / token tracking, and Power Automate-ready APIs.

**Live app:** https://moabuday.github.io/ai-transformation-platform/

## Hosting architecture

All free tiers, no credit card:

| Part | Where |
|---|---|
| Web app (React + Vite) | GitHub Pages - built & deployed by `.github/workflows/pages.yml` on every push to `main` |
| API (Express) | Render free web service (`render.yaml`), single instance - https://aitp-api-moabuday.onrender.com |
| Database | Cloud Firestore on the Firebase Spark plan (collections prefixed `aitp_`), server-only access (`firestore.rules`) |
| Sign-in | Firebase Authentication (email/password with verification, Google) |
| Workflow videos | Registered as links (SharePoint / OneDrive / Stream / Drive) with metadata |
| Keep-alive | `.github/workflows/keepalive.yml` pings the API every 10 min so the free instance rarely sleeps |

## Getting started (first use)

1. Open the live app and **create an account**. The first verified user becomes **Platform Admin**.
2. Onboard an enterprise (optionally inviting its AI Transformation Lead by email) and create the first project.
3. In **Enterprise Setup**, add business units, the AI tech stack, users (invited by email, each with a role) and communities.
4. Invited users sign in with the same email. Their role and the project phase decide what they see.
5. Optional: in **Email Notifications**, connect the enterprise's mailbox and choose which emails go out (see `docs/NOTIFICATIONS.md`).

There is no demo data: everything is created by your users. The built-in 7-dimension readiness framework and
stakeholder assessment templates are installed automatically.

## Deploying changes

```bash
git push                                   # web app (GitHub Actions → Pages) + API (Render auto-deploy)
firebase deploy --only firestore:rules     # only when firestore.rules changes
```
Config: `client/.env.production` (public Firebase web config + API URL). API env vars are set on Render
(`USE_FIRESTORE=1`, `CORS_ORIGINS`, `FIREBASE_PROJECT_ID`, `APP_URL` for links in emails, secret `FIREBASE_SERVICE_ACCOUNT_B64`).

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
  services/    auth, events (outbox + signed webhooks), notifications + mail (emails from the enterprise's own mailbox), timeline (validation + task sync), metrics (readiness, KPIs, ROI, usage)
  routes/      meta · org · entities · timeline · assessments · videos · analytics · integrations
client/src     pages (Login, Onboarding, Dashboard, Setup, Timeline, Assessments, Videos, …), components, context
docs/          API.md · POWER_AUTOMATE.md · SCHEMA.md · SIGN_IN.md · DATA_STORAGE.md · DIRECTORY.md · DIRECTORY-SYNC.md · MICROSOFT_SETUP.md · NOTIFICATIONS.md
```

### Notes
- **Isolation:** every record carries `tenantId` + `projectId`; all access goes through `scoped()`. Inbound API keys only reach their own tenant.
- **Scale:** the API runs as one instance with an in-memory cache loaded from Firestore on start (write-through on every change).
  This suits demo/MVP volumes and stays within Firestore's free quotas. For large telemetry volumes, move `usageRecord`
  aggregation to Firestore queries or BigQuery.
- **Live updates:** clients poll `/api/pulse` every 15 s and refresh when data changes.
