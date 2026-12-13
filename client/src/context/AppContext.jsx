import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut as fbSignOut } from 'firebase/auth';
import { api, setApiContext, waitSsoGate, isFederated } from '../api.js';
import { auth } from '../firebase.js';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } },
};
const POLL_MS = 15000;

export function AppProvider({ children }) {
  const [meta, setMeta] = useState(null);
  const [authUser, setAuthUser] = useState(undefined); // undefined = resolving, null = signed out
  const [me, setMe] = useState(null);
  const [meError, setMeError] = useState(null);
  const [projectId, setProjectIdState] = useState(null);
  const [bundle, setBundle] = useState(null); // { project, tenant, phases, visibleModules, permissions }
  const [lookups, setLookups] = useState(null);
  const [tick, setTick] = useState(0);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState(null);
  const pidRef = useRef(null);
  pidRef.current = projectId;

  const notify = useCallback((msg, tone = 'ok') => {
    setToast({ msg, tone, id: Date.now() });
    setTimeout(() => setToast((t) => (t && Date.now() - t.id >= 3500 ? null : t)), 3600);
  }, []);

  // The free-tier API may be asleep: keep retrying for ~2 minutes while it wakes up.
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    let alive = true;
    const started = Date.now();
    const slow = setTimeout(() => alive && setWaking(true), 2500);
    const attempt = () => api('/meta').then((m) => { if (alive) { setMeta(m); setWaking(false); } }).catch(() => {
      if (!alive) return;
      if (Date.now() - started < 120000) setTimeout(attempt, 4000);
      else setMeError({ message: 'Cannot reach the API right now. Please refresh in a minute.' });
    });
    attempt();
    return () => { alive = false; clearTimeout(slow); };
  }, []);

  // Firebase auth state
  useEffect(() => {
    if (!auth) {
      // Local dev without Firebase config (VITE_DEV_EMAIL + server DEV_AUTH=1)
      setAuthUser(import.meta.env.VITE_DEV_EMAIL ? { email: import.meta.env.VITE_DEV_EMAIL, emailVerified: true } : null);
      return undefined;
    }
    return onAuthStateChanged(auth, (u) => setAuthUser(u));
  }, []);

  const loadMe = useCallback(async () => {
    setMeError(null);
    try {
      await waitSsoGate().catch(() => {});
      if (auth && !auth.currentUser) return null;
      const m = await api('/me');
      setMe(m);
      const saved = store.get(`aitp.project.${m.user.id}`);
      const p = m.projects.find((x) => x.id === saved) || m.projects[0];
      setProjectIdState(p?.id || null);
      if (!p) setBundle(null);
      return m;
    } catch (e) {
      setMe(null);
      setMeError(e);
      return null;
    }
  }, []);

  useEffect(() => {
    setMe(null);
    setBundle(null);
    setProjectIdState(null);
    if (authUser && (authUser.emailVerified || !auth || isFederated(authUser))) loadMe();
  }, [authUser, loadMe]);

  const loadBundle = useCallback(async (pid) => {
    if (!pid) return;
    const [b, l] = await Promise.all([api(`/projects/${pid}`), api(`/projects/${pid}/lookups`)]);
    setBundle(b);
    setLookups(l);
    setApiContext({ tenantId: b.project.tenantId });
  }, []);

  useEffect(() => {
    if (!projectId || !me) return;
    store.set(`aitp.project.${me.user.id}`, projectId);
    loadBundle(projectId).catch((e) => notify(e.message, 'error'));
  }, [projectId, me, loadBundle, notify]);

  // Live updates: poll a cheap pulse endpoint; refetch when the latest event changes.
  useEffect(() => {
    if (!me) return undefined;
    let last;
    let stop = false;
    const poll = async () => {
      if (stop || document.hidden) return;
      try {
        const p = await api('/pulse');
        setLive(true);
        if (last !== undefined && p.lastEventAt !== last) {
          setTick((t) => t + 1);
          if (/phase\.advanced|project\.|community\.|workflowVideo|video\.|agentRequirement|designSpec|kpi\.created|task\.|user\.|tenant\./.test(p.lastEventType || '') && pidRef.current) loadBundle(pidRef.current).catch(() => {});
        }
        last = p.lastEventAt;
      } catch { setLive(false); }
    };
    poll();
    const h = setInterval(poll, POLL_MS);
    const onVis = () => !document.hidden && poll();
    document.addEventListener('visibilitychange', onVis);
    return () => { stop = true; clearInterval(h); document.removeEventListener('visibilitychange', onVis); };
  }, [me, loadBundle]);

  // Enterprises can rename the built-in roles.
  const roleLabels = bundle?.roleLabels;
  const namedMeta = useMemo(() => meta && {
    ...meta,
    defaultRoles: meta.roles,
    roles: Object.fromEntries(Object.entries(meta.roles).map(([k, r]) => [k, { ...r, label: roleLabels?.[k] || r.label }])),
  }, [meta, roleLabels]);

  const value = {
    meta: namedMeta, access: bundle?.access || {}, me, meError, authUser, live, waking, tick, toast, notify, lookups,
    project: bundle?.project, tenant: bundle?.tenant, phases: bundle?.phases || [],
    visibleModules: bundle?.visibleModules || [], permissions: bundle?.permissions || {},
    user: me?.user, role: me?.user?.role, userId: me?.user?.id,
    projectId,
    setProjectId: (id) => setProjectIdState(id),
    reloadMe: loadMe,
    signOut: async () => { if (auth) await fbSignOut(auth); },
    refresh: () => { setTick((t) => t + 1); if (projectId) loadBundle(projectId).catch(() => {}); },
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

/** Fetch helper that re-runs on path change and on live update ticks. */
export function useApi(path, { skip = false } = {}) {
  const { tick } = useApp();
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (skip || !path) return undefined;
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    api(path)
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState({ data: null, error, loading: false }));
    return () => { alive = false; };
  }, [path, tick, n, skip]);
  return { ...state, reload: () => setN((x) => x + 1) };
}
