// API client. Identity = Firebase Auth ID token (Authorization: Bearer). Base URL points at the Cloud Function.
import { auth } from './firebase.js';

export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
const ctx = { tenantId: null };

export function setApiContext(c) {
  Object.assign(ctx, c);
}

export async function idToken() {
  return auth?.currentUser ? auth.currentUser.getIdToken() : null;
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = await idToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ctx.tenantId) headers['x-tenant-id'] = ctx.tenantId;
  if (import.meta.env.VITE_DEV_EMAIL) headers['x-dev-email'] = import.meta.env.VITE_DEV_EMAIL;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}/api${path}`, { method, headers, body: payload });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || res.statusText);
    e.details = data.details;
    e.status = res.status;
    e.code = data.code;
    throw e;
  }
  return data;
}

/** Authenticated URL for opening a file in a new tab (token passed as query parameter). */
export async function fileUrl(path) {
  const token = await idToken();
  return `${API_BASE}/api${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`;
}

export const fmt = {
  num: (n, d = 0) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d })),
  compact: (n) => (n == null ? '–' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n)),
  money: (n) => (n == null ? '–' : Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)),
  moneyCompact: (n) => (n == null ? '–' : Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n)),
  pct: (n, d = 0) => (n == null ? '–' : `${Number(n).toFixed(d)}%`),
  date: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '–'),
  dateShort: (s) => (s ? new Date(s.length === 10 ? s + 'T00:00:00' : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '–'),
  ago: (s) => {
    if (!s) return '–';
    const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    if (m < 1440) return `${Math.round(m / 60)}h ago`;
    return `${Math.round(m / 1440)}d ago`;
  },
};

// ---- Enterprise SSO hand-off ----
// While a company sign-in is being verified (/sso/exchange), profile loading waits so the user record exists first.
let ssoGate = Promise.resolve();
let ssoError = null;
export const setSsoGate = (p) => { ssoGate = p; };
export const waitSsoGate = () => ssoGate;
export const takeSsoError = () => { const e = ssoError; ssoError = null; return e; };
export const setSsoError = (e) => { ssoError = e; };
/** Signed in with a company identity provider (Microsoft / Google) rather than email & password. */
export const isFederated = (u) => !!u?.providerData?.some((p) => p.providerId !== 'password');
