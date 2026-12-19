import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard, Building2, CalendarRange, ClipboardCheck, Video, Bot, ShieldCheck, TrendingUp, Target, Cpu, Users, RefreshCw, Webhook,
  Sparkles, Mail, Radio, ChevronDown, CheckCircle2, LogOut, FolderKanban,
} from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../context/AppContext.jsx';
import { cx, Badge } from './ui.jsx';
import { fmt } from '../api.js';

export const ICONS = { LayoutDashboard, Building2, CalendarRange, ClipboardCheck, Video, Bot, ShieldCheck, TrendingUp, Target, Cpu, Users, RefreshCw, Webhook, Sparkles, Mail };

function UserMenu() {
  const { user, signOut } = useApp();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  const initials = (user.name || user.email).split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white pl-1.5 pr-2.5 h-9 text-sm hover:border-slate-300">
        <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-[11px] font-semibold grid place-items-center">{initials}</span>
        <span className="max-w-[160px] truncate">{user.name}</span>
        <ChevronDown size={14} className="text-slate-400" />
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-64 rounded-xl border border-slate-200 bg-white shadow-lg p-3 z-40" onMouseLeave={() => setOpen(false)}>
          <div className="text-sm font-medium text-slate-900 truncate">{user.name}</div>
          <div className="text-xs text-slate-500 truncate">{user.email}</div>
          <div className="mt-1.5"><Badge tone="indigo">{user.roleLabel}</Badge></div>
          <button onClick={signOut} className="mt-3 w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100"><LogOut size={14} />Sign out</button>
        </div>
      )}
    </div>
  );
}

function Picker({ icon: Icon, label, value, onChange, children }) {
  return (
    <label className="relative flex items-center rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 h-9 text-sm hover:border-slate-300">
      <Icon size={14} className="text-slate-400 mr-2" />
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="appearance-none bg-transparent focus:outline-none max-w-[260px] truncate font-medium">{children}</select>
      <ChevronDown size={14} className="absolute right-2 text-slate-400 pointer-events-none" />
    </label>
  );
}

/** Enterprise picker, then the projects of the chosen enterprise. */
function ProjectSwitcher() {
  const { me, projectId, setProjectId } = useApp();
  if (!me) return null;
  const tenantId = me.projects.find((p) => p.id === projectId)?.tenantId || '';
  const projectsOf = (id) => me.projects.filter((p) => p.tenantId === id);
  return (
    <>
      <Picker icon={Building2} label="Enterprise" value={tenantId} onChange={(id) => setProjectId(projectsOf(id)[0].id)}>
        {me.tenants.map((t) => <option key={t.id} value={t.id} disabled={!projectsOf(t.id).length}>{t.name}{projectsOf(t.id).length ? '' : ' (no projects yet)'}</option>)}
      </Picker>
      <Picker icon={FolderKanban} label="Project" value={projectId || ''} onChange={setProjectId}>
        {projectsOf(tenantId).map((p) => <option key={p.id} value={p.id}>{p.name} · P{p.currentPhase}</option>)}
      </Picker>
    </>
  );
}

function PhaseStepper() {
  const { phases, project, meta } = useApp();
  if (!project) return null;
  return (
    <div className="flex items-stretch gap-1 overflow-x-auto">
      {meta.phases.map((def) => {
        const ph = phases.find((p) => p.number === def.number);
        const state = def.number < project.currentPhase ? 'done' : def.number === project.currentPhase ? 'active' : 'todo';
        const met = ph?.gates?.filter((g) => g.met).length ?? 0;
        return (
          <div key={def.number} title={`${def.name}\n${fmt.date(ph?.startDate)} → ${fmt.date(ph?.endDate)}`}
            className={cx('flex-1 min-w-[140px] rounded-lg px-3 py-2 border text-xs',
              state === 'active' ? 'bg-indigo-600 border-indigo-600 text-white' : state === 'done' ? 'bg-white border-slate-200 text-slate-600' : 'bg-slate-50 border-slate-200 text-slate-400')}>
            <div className="flex items-center gap-1.5 font-semibold">
              {state === 'done' ? <CheckCircle2 size={13} className="text-emerald-600" /> : <span className={cx('w-4 h-4 rounded-full grid place-items-center text-[10px]', state === 'active' ? 'bg-white text-indigo-700' : 'bg-slate-200 text-slate-500')}>{def.number}</span>}
              {def.short}
            </div>
            <div className={cx('mt-0.5 truncate', state === 'active' ? 'text-indigo-100' : '')}>{fmt.dateShort(ph?.startDate)} – {fmt.dateShort(ph?.endDate)} · gates {met}/{ph?.gates?.length ?? 0}</div>
          </div>
        );
      })}
    </div>
  );
}

export function Layout({ children }) {
  const { meta, visibleModules, user, project, tenant, live, toast } = useApp();
  const total = Object.keys(meta.modules).filter((k) => tenant?.features?.[k] !== false).length;
  return (
    <div className="min-h-screen flex">
      <aside className="w-60 shrink-0 bg-slate-900 text-slate-300 flex flex-col sticky top-0 h-screen">
        <div className="px-4 h-14 flex items-center gap-2 border-b border-white/10">
          <div className="w-7 h-7 rounded-lg bg-indigo-500 grid place-items-center"><Sparkles size={15} className="text-white" /></div>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-white">AI Transformation</div>
            <div className="text-[11px] text-slate-400">Adoption & Change Platform</div>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
          {visibleModules.map((k) => {
            const m = meta.modules[k];
            const Icon = ICONS[m.icon] || LayoutDashboard;
            const relevant = project && m.phases.includes(project.currentPhase);
            return (
              <NavLink key={k} to={m.path} end={m.path === '/'}
                className={({ isActive }) => cx('flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm', isActive ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white')}>
                <Icon size={16} className="shrink-0" />
                <span className="flex-1 truncate">{m.label}</span>
                {relevant && !m.alwaysOn && <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" title="Active in current phase" />}
              </NavLink>
            );
          })}
        </nav>
        {user && (
          <div className="px-4 py-3 border-t border-white/10 text-xs">
            <div className="text-white font-medium truncate">{user.name}</div>
            <div className="text-slate-400 truncate">{user.roleLabel}{tenant ? ` · ${tenant.name}` : ''}</div>
            <div className="mt-2 text-slate-500">
              {user.fullVisibility ? 'Full visibility' : 'Phase-filtered view'} · {visibleModules.length}/{total} modules
            </div>
          </div>
        )}
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-[#f6f7f9]/95 backdrop-blur border-b border-slate-200">
          <div className="h-14 px-6 flex items-center gap-3">
            <ProjectSwitcher />
            {project && <Badge tone="indigo">Phase {project.currentPhase}: {meta.phases[project.currentPhase - 1].short}</Badge>}
            <div className="flex-1" />
            <span className={cx('inline-flex items-center gap-1 text-xs', live ? 'text-emerald-700' : 'text-slate-400')} title="Live updates (refreshes automatically when data changes)">
              <Radio size={13} /> {live ? 'Live' : 'Offline'}
            </span>
            <UserMenu />
          </div>
          <div className="px-6 pb-3"><PhaseStepper /></div>
        </header>
        <main className="flex-1 px-6 py-6 max-w-[1500px] w-full">{children}</main>
      </div>
      {toast && (
        <div className={cx('fixed bottom-5 right-5 z-50 rounded-lg px-4 py-2.5 text-sm shadow-lg', toast.tone === 'error' ? 'bg-red-600 text-white' : 'bg-slate-900 text-white')}>{toast.msg}</div>
      )}
    </div>
  );
}
