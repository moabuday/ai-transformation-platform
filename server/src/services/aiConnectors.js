// AI provider connectors: pull token usage, cost and active users from AI platforms into usageRecord telemetry.
// Each connector belongs to a project (tenant + project scoped). Secrets are encrypted at rest (services/secrets.js)
// and never returned to the browser. Rows written by a connector carry source "connector:<id>" so a re-sync replaces them.
import Anthropic from '@anthropic-ai/sdk';
import { db, uid, nowIso, scoped, flushPending } from '../db/store.js';
import { decryptSecret } from './secrets.js';
import { accessToken } from './oauth.js';
import { emit } from './events.js';
import { featureOn } from './features.js';

const DAY = 86400000;
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const utcMidnight = (t) => { const d = new Date(t); d.setUTCHours(0, 0, 0, 0); return d; };

/** Provider catalogue - drives the connector form on the client. */
export const AI_PROVIDERS = {
  anthropic: {
    label: 'Anthropic Claude (Claude API / Console)', vendor: 'Anthropic', metrics: 'Tokens per model per day + USD cost',
    fields: [{ key: 'adminKey', label: 'Admin API key (sk-ant-admin…)', secret: true, required: true }],
    help: 'Claude Console → Settings → Admin keys → Create admin key. Read-only use of the Usage & Cost Analytics API. Data lands within ~4-24h; ranges start 2026-01-01.',
  },
  openai: {
    label: 'OpenAI (API platform)', vendor: 'OpenAI', metrics: 'Tokens per model per day + USD cost',
    fields: [{ key: 'adminKey', label: 'Admin API key (sk-admin-…)', secret: true, required: true }],
    help: 'platform.openai.com → Organization settings → Admin keys. Uses the Organization Usage & Costs APIs.',
  },
  github_copilot: {
    label: 'GitHub Copilot', vendor: 'GitHub', metrics: 'Daily active / engaged users, suggestions & chats, seats',
    signIn: 'github_copilot',
    fields: [{ key: 'org', label: 'GitHub organization (login)', required: true }, { key: 'token', label: 'Token with the read:org scope', secret: true, required: true, auth: true }],
    help: 'Requires Copilot Business/Enterprise and the "Copilot usage metrics" policy enabled for the organization. Reports cover the last 28 days.',
  },
  m365_copilot: {
    label: 'Microsoft 365 Copilot', vendor: 'Microsoft', metrics: 'Daily active users vs. enabled (licensed) users',
    signIn: 'm365_copilot',
    fields: [
      { key: 'tenantId', label: 'Entra tenant ID', required: true, auth: true },
      { key: 'clientId', label: 'App registration (client) ID', required: true, auth: true },
      { key: 'clientSecret', label: 'Client secret', secret: true, required: true, auth: true },
    ],
    help: 'Sign in with a work account that has the Reports Reader role, or use an app registration: API permissions → Microsoft Graph Reports.Read.All (application) → Grant admin consent → Certificates & secrets.',
  },
  azure_openai: {
    label: 'Azure OpenAI / AI Foundry', vendor: 'Microsoft', metrics: 'Prompt & generated tokens per deployment per day',
    signIn: 'azure_openai_usage',
    fields: [
      { key: 'tenantId', label: 'Entra tenant ID', required: true, auth: true },
      { key: 'clientId', label: 'App registration (client) ID', required: true, auth: true },
      { key: 'clientSecret', label: 'Client secret', secret: true, required: true, auth: true },
      { key: 'resourceId', label: 'Resource ID (/subscriptions/…/providers/Microsoft.CognitiveServices/accounts/…)', required: true },
    ],
    help: 'The account you sign in with, or the app registration, needs the "Monitoring Reader" role on the Azure OpenAI resource.',
  },
  custom_push: {
    label: 'Other / custom (push via API)', vendor: 'Custom', metrics: 'Anything you post to /api/inbound/usage',
    fields: [],
    help: 'For Gemini, Bedrock, Copilot Studio exports or internal gateways: post daily rows to POST /api/inbound/usage with the enterprise API key (Power Automate & API page).',
    push: true,
  },
};

/** Map provider model ids onto the platform's model catalogue where possible ("claude-opus-5-5" -> "Claude Opus 5.5"). */
export function normalizeModel(raw) {
  const m = String(raw || '').toLowerCase();
  let x = m.match(/^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  if (x) return `Claude ${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}`;
  x = m.match(/^claude-(\d)-(\d)-(opus|sonnet|haiku)/);
  if (x) return `Claude ${x[3][0].toUpperCase()}${x[3].slice(1)} ${x[1]}.${x[2]}`;
  x = m.match(/^gpt-([\d.]+)(-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$/);
  if (x) return `GPT-${x[1]}${x[2] ? ` ${x[2].slice(1)}` : ''}`;
  return raw || 'Unknown model';
}

const getJson = async (url, init = {}, label = 'Provider') => {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  const text = await r.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const msg = body?.error?.message || body?.error_description || body?.message || body?.error || body?.raw || r.statusText;
    throw new Error(`${label} ${r.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return body;
};

async function entraToken({ tenantId, clientId }, clientSecret, scope) {
  const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials', scope });
  const t = await getJson(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, { method: 'POST', body }, 'Microsoft Entra');
  return t.access_token;
}

// ---------------- Providers ----------------
// Each fetcher returns { rows: [{ date, model, inputTokens, outputTokens, credits, activeUsers, cost }], seats? }

async function fetchAnthropic(cfg, sec, { from, to }) {
  const client = new Anthropic({ apiKey: sec.adminKey, maxRetries: 2 });
  const start = new Date(Math.max(from.getTime(), Date.UTC(2026, 0, 1), to.getTime() - 31 * DAY));
  const base = { starting_at: start.toISOString(), ending_at: to.toISOString(), time_bucket_width: '1d', group_by: ['model'], limit: 1000 };
  const byKey = new Map();
  const row = (date, model) => {
    const k = `${date}|${model}`;
    if (!byKey.has(k)) byKey.set(k, { date, model: normalizeModel(model), inputTokens: 0, outputTokens: 0, credits: 0, activeUsers: 0, cost: 0 });
    return byKey.get(k);
  };
  for await (const r of client.beta.organization.analytics.usage.list(base)) {
    const u = r.usage || {};
    const cc = u.cache_creation || {};
    const x = row(isoDay(r.starting_at), r.group?.model);
    x.inputTokens += (u.uncached_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (cc.ephemeral_1h_input_tokens || 0) + (cc.ephemeral_5m_input_tokens || 0);
    x.outputTokens += u.output_tokens || 0;
    x.credits += u.requests || 0;
  }
  for await (const r of client.beta.organization.analytics.cost.list(base)) {
    const amount = Number(r.cost?.amount || 0) / 100; // decimal string in cents
    if (amount) row(isoDay(r.starting_at), r.group?.model || 'Other Claude services').cost += amount;
  }
  return { rows: [...byKey.values()] };
}

async function pagedOpenAI(path, params, key) {
  const out = [];
  let page;
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams(params);
    if (page) q.set('page', page);
    const r = await getJson(`https://api.openai.com/v1/organization/${path}?${q}`, { headers: { Authorization: `Bearer ${key}` } }, 'OpenAI');
    out.push(...(r.data || []));
    if (!r.has_more || !r.next_page) break;
    page = r.next_page;
  }
  return out;
}

async function fetchOpenAI(cfg, sec, { from, to }) {
  const start = Math.floor(from.getTime() / 1000);
  const end = Math.floor(to.getTime() / 1000);
  const usage = await pagedOpenAI('usage/completions', { start_time: start, end_time: end, bucket_width: '1d', group_by: 'model', limit: 31 }, sec.adminKey);
  const rows = [];
  const tokensByDay = {};
  for (const b of usage) {
    const date = isoDay(b.start_time * 1000);
    for (const r of b.results || []) {
      const row = { date, model: normalizeModel(r.model), inputTokens: r.input_tokens || 0, outputTokens: r.output_tokens || 0, credits: r.num_model_requests || 0, activeUsers: 0, cost: 0 };
      rows.push(row);
      tokensByDay[date] = (tokensByDay[date] || 0) + row.inputTokens + row.outputTokens;
    }
  }
  // Costs are reported per day (by line item); allocate each day's spend across models by token share.
  const costs = await pagedOpenAI('costs', { start_time: start, end_time: end, bucket_width: '1d', limit: 31 }, sec.adminKey).catch(() => []);
  for (const b of costs) {
    const date = isoDay(b.start_time * 1000);
    const total = (b.results || []).reduce((s, r) => s + Number(r.amount?.value || 0), 0);
    const dayRows = rows.filter((r) => r.date === date);
    if (!total) continue;
    if (!dayRows.length) { rows.push({ date, model: 'OpenAI (other services)', inputTokens: 0, outputTokens: 0, credits: 0, activeUsers: 0, cost: total }); continue; }
    for (const r of dayRows) r.cost = tokensByDay[date] ? total * ((r.inputTokens + r.outputTokens) / tokensByDay[date]) : total / dayRows.length;
  }
  return { rows };
}

async function fetchGitHubCopilot(cfg, sec) {
  const h = { Authorization: `Bearer ${sec.accessToken || sec.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'aitp-connector' };
  const org = encodeURIComponent(cfg.org);
  // The API answers with links to report files covering the latest 28 days (empty when there is no data yet).
  const report = await getJson(`https://api.github.com/orgs/${org}/copilot/metrics/reports/organization-28-day/latest`, { headers: h }, 'GitHub');
  const records = [];
  for (const link of report.download_links || []) {
    if (!String(link).startsWith('https://')) continue;
    // Signed download links: the GitHub token is deliberately not sent with them.
    const res = await fetch(link, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`GitHub report download ${res.status}: ${res.statusText}`);
    records.push(...parseReport(await res.text()));
  }
  const rows = records.flatMap((x) => x.day_totals || [x]).filter((d) => d.day).map((d) => ({
    date: String(d.day).slice(0, 10), model: 'GitHub Copilot', inputTokens: 0, outputTokens: 0,
    credits: (d.code_generation_activity_count || 0) + (d.user_initiated_interaction_count || 0), activeUsers: d.daily_active_users || 0, cost: 0,
  }));
  let seats;
  try {
    const b = await getJson(`https://api.github.com/orgs/${org}/copilot/billing`, { headers: h }, 'GitHub');
    seats = b.seat_breakdown?.total;
  } catch { /* billing scope optional */ }
  // `since` limits what a sync replaces, so days older than the report are kept.
  return { rows, seats, since: rows.length ? rows.reduce((min, r) => (r.date < min ? r.date : min), rows[0].date) : '9999-12-31' };
}

/** A report file is either one JSON document or one JSON record per line. */
function parseReport(body) {
  try { return [].concat(JSON.parse(body)); } catch { return body.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); }
}

async function fetchM365Copilot(cfg, sec) {
  const token = sec.accessToken || await entraToken(cfg, sec.clientSecret, 'https://graph.microsoft.com/.default');
  const h = { Authorization: `Bearer ${token}` };
  const urls = [
    "https://graph.microsoft.com/v1.0/copilot/reports/getMicrosoft365CopilotUserCountTrend(period='D30')?$format=application/json",
    "https://graph.microsoft.com/beta/copilot/reports/getMicrosoft365CopilotUserCountTrend(period='D30')?$format=application/json",
    "https://graph.microsoft.com/beta/reports/getMicrosoft365CopilotUserCountTrend(period='D30')?$format=application/json",
  ];
  let body;
  let lastErr;
  for (const u of urls) {
    try { body = await getJson(u, { headers: h }, 'Microsoft Graph'); break; } catch (e) { lastErr = e; }
  }
  if (!body) throw lastErr;
  const entries = (body.value || []).flatMap((v) => v.adoptionByDate || []);
  const rows = entries.map((e) => ({ date: String(e.reportDate).slice(0, 10), model: 'M365 Copilot (orchestrated)', inputTokens: 0, outputTokens: 0, credits: 0, activeUsers: e.anyAppActiveUsers || 0, cost: 0 }));
  const latest = [...entries].sort((a, b) => String(b.reportDate).localeCompare(String(a.reportDate)))[0];
  return { rows, seats: latest?.anyAppEnabledUsers };
}

async function fetchAzureOpenAI(cfg, sec, { from, to }) {
  const token = sec.accessToken || await entraToken(cfg, sec.clientSecret, 'https://management.azure.com/.default');
  const q = new URLSearchParams({
    'api-version': '2023-10-01', metricnames: 'ProcessedPromptTokens,GeneratedTokens', timespan: `${from.toISOString()}/${to.toISOString()}`,
    interval: 'P1D', aggregation: 'Total', $filter: "ModelDeploymentName eq '*'",
  });
  const rid = cfg.resourceId.startsWith('/') ? cfg.resourceId : `/${cfg.resourceId}`;
  const body = await getJson(`https://management.azure.com${rid}/providers/Microsoft.Insights/metrics?${q}`, { headers: { Authorization: `Bearer ${token}` } }, 'Azure Monitor');
  const byKey = new Map();
  for (const metric of body.value || []) {
    const field = metric.name?.value === 'GeneratedTokens' ? 'outputTokens' : 'inputTokens';
    for (const ts of metric.timeseries || []) {
      const dep = (ts.metadatavalues || []).find((m) => /deployment/i.test(m.name?.value))?.value || 'Azure OpenAI';
      for (const p of ts.data || []) {
        if (!p.total) continue;
        const date = isoDay(p.timeStamp);
        const k = `${date}|${dep}`;
        if (!byKey.has(k)) byKey.set(k, { date, model: normalizeModel(dep), inputTokens: 0, outputTokens: 0, credits: 0, activeUsers: 0, cost: 0 });
        byKey.get(k)[field] += p.total;
      }
    }
  }
  return { rows: [...byKey.values()] };
}

async function fetchAnthropicSafe(...args) {
  try {
    return await fetchAnthropic(...args);
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw new Error(`Anthropic ${e.status ?? ''}: ${e.error?.error?.message || e.message}`.trim());
    throw e;
  }
}

const FETCHERS = { anthropic: fetchAnthropicSafe, openai: fetchOpenAI, github_copilot: fetchGitHubCopilot, m365_copilot: fetchM365Copilot, azure_openai: fetchAzureOpenAI };

/** What a fetcher authenticates with: a token from the person's sign-in, or the stored keys. */
async function secretsOf(c) {
  if (c.oauth) return { accessToken: await accessToken(c.oauth, (oauth) => { c.oauth = oauth; db.update('aiConnector', c.id, { oauth }); }) };
  return Object.fromEntries(Object.entries(c.secrets || {}).map(([k, v]) => [k, decryptSecret(v)]));
}

/** Call the provider without writing anything. */
export async function testConnector(c) {
  const f = FETCHERS[c.provider];
  if (!f) return { ok: true, message: 'Push connector - nothing to test. Post rows to /api/inbound/usage.' };
  const to = utcMidnight(Date.now());
  const r = await f(c.config || {}, await secretsOf(c), { from: new Date(to.getTime() - 7 * DAY), to });
  return { ok: true, message: `Connected. ${r.rows.length} daily rows available for the last 7 days${r.seats != null ? `, ${r.seats} seats` : ''}.` };
}

/** Pull the last `days` days and replace this connector's telemetry for that window. */
export async function syncConnector(c, { days = 30, actor } = {}) {
  const f = FETCHERS[c.provider];
  if (!f) throw Object.assign(new Error('Push connectors receive data via /api/inbound/usage'), { status: 400 });
  const repo = scoped({ tenantId: c.tenantId, projectId: c.projectId });
  const to = utcMidnight(Date.now() + DAY); // include today's partial data where the provider has it
  const from = new Date(utcMidnight(Date.now()).getTime() - Math.min(Math.max(Number(days) || 30, 1), 90) * DAY);
  try {
    const { rows, seats, since } = await f(c.config || {}, await secretsOf(c), { from, to });
    const source = `connector:${c.id}`;
    const fromDay = isoDay(from);
    for (const old of repo.list('usageRecord', (r) => r.source === source && r.date >= (since > fromDay ? since : fromDay))) repo.remove('usageRecord', old.id);
    const clean = rows.filter((r) => r.date && r.date >= fromDay && (r.inputTokens || r.outputTokens || r.credits || r.activeUsers || r.cost));
    for (const r of clean) {
      repo.insert('usageRecord', {
        id: uid('usag'), date: r.date, techStackId: c.techStackId, model: r.model, buId: c.buId || null, workflow: c.workflow || null, agentRequirementId: null,
        inputTokens: Math.round(r.inputTokens || 0), outputTokens: Math.round(r.outputTokens || 0), credits: Math.round(r.credits || 0), activeUsers: Math.round(r.activeUsers || 0),
        cost: Math.round((r.cost || 0) * 100) / 100, source, connectorId: c.id, provider: c.provider,
      });
    }
    // Seat-licensed tools: keep the license allocation for this tool/BU in step with the provider's seat count.
    if (seats != null && c.buId && c.techStackId) {
      const la = repo.list('licenseAllocation', (l) => l.techStackId === c.techStackId && l.buId === c.buId)[0];
      if (la) repo.update('licenseAllocation', la.id, { licensedSeats: seats });
      else repo.insert('licenseAllocation', { id: uid('lic'), techStackId: c.techStackId, buId: c.buId, licensedSeats: seats, monthlyCostPerSeat: null, source });
    }
    const status = { lastSyncAt: nowIso(), lastStatus: 'ok', lastError: null, lastCount: clean.length, ...(seats != null ? { lastSeats: seats } : {}) };
    db.update('aiConnector', c.id, status);
    emit('usage.ingested', { tenantId: c.tenantId, projectId: c.projectId, entity: 'usageRecord', actor: actor || { id: 'connector', name: c.name, role: 'integration' }, data: { connectorId: c.id, provider: c.provider, count: clean.length } });
    return { inserted: clean.length, seats, from: fromDay, to: isoDay(to) };
  } catch (e) {
    db.update('aiConnector', c.id, { lastSyncAt: nowIso(), lastStatus: 'error', lastError: String(e.message || e).slice(0, 500) });
    // 424 keeps the provider's reason visible in production, where 5xx messages are masked.
    throw Object.assign(new Error(`Sync failed: ${e.message}`), { status: 424 });
  }
}

/** Background auto-sync (single API instance): every enabled pull connector, at most every 12 hours. */
export function startAutoSync() {
  const run = async () => {
    const due = db.all('aiConnector').filter((c) => featureOn(c.tenantId, 'aiConnectors') && c.enabled && c.autoSync !== false && FETCHERS[c.provider] && (!c.lastSyncAt || Date.now() - new Date(c.lastSyncAt).getTime() > 12 * 3600000));
    for (const c of due) {
      try { await syncConnector(c, { days: 7 }); } catch (e) { console.warn(`[connectors] ${c.id} ${e.message}`); }
    }
    if (due.length) await flushPending().catch((e) => console.error('Persist failed', e));
  };
  setTimeout(run, 60000);
  return setInterval(run, 3600000);
}
