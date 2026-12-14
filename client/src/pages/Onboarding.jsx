// First-run experience when the signed-in user has no project yet (no demo data exists).
import { useState } from 'react';
import { Building2, FolderPlus, Sparkles, LogOut, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../context/AppContext.jsx';
import { Card, Button, Field, Input, Select, Textarea, ErrorBox } from '../components/ui.jsx';
import DataStorage from '../components/DataStorage.jsx';
import { usePackageField } from '../components/FeaturePanels.jsx';

export default function Onboarding() {
  const { me, reloadMe, signOut, notify } = useApp();
  const u = me.user;
  const isAdmin = u.role === 'platform_admin';
  const canCreateProject = isAdmin || ['enterprise_admin', 'transformation_lead'].includes(u.role);
  const [t, setT] = useState({ name: '', industry: '', region: '', adminName: '', adminEmail: '', leadName: '', leadEmail: '' });
  const packageField = usePackageField();
  const [p, setP] = useState({ tenantId: me.tenants[0]?.id || '', name: '', description: '', startDate: new Date().toISOString().slice(0, 10) });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const go = (fn) => async (e) => {
    e.preventDefault();
    setErr(null); setBusy(true);
    try { await fn(); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const createTenant = go(async () => {
    const r = await api('/tenants', { method: 'POST', body: t });
    notify(`${r.name} onboarded`);
    setT({ name: '', industry: '', region: '', adminName: '', adminEmail: '', leadName: '', leadEmail: '' });
    const m = await reloadMe();
    setP((s) => ({ ...s, tenantId: s.tenantId || m?.tenants.find((x) => x.id === r.id)?.id || r.id }));
  });
  const createProject = go(async () => {
    await api(`/tenants/${p.tenantId}/projects`, { method: 'POST', body: { name: p.name, description: p.description, startDate: p.startDate } });
    notify('Project created with its 5-phase journey');
    await reloadMe();
  });

  return (
    <div className="min-h-screen bg-[#f6f7f9]">
      <header className="h-14 bg-slate-900 text-white flex items-center px-6 gap-2">
        <Sparkles size={18} className="text-indigo-300" />
        <span className="font-semibold">AI Transformation Platform</span>
        <span className="flex-1" />
        <span className="text-sm text-slate-300">{u.name} · {u.roleLabel}</span>
        <Button size="sm" variant="ghost" icon={LogOut} className="text-slate-300 hover:bg-white/10" onClick={signOut}>Sign out</Button>
      </header>
      <main className="max-w-3xl mx-auto px-4 py-10 space-y-5">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Welcome{u.bootstrap ? ', Platform Admin' : ''} 👋</h1>
          <p className="text-slate-600 mt-1">
            {isAdmin ? 'Set up your first enterprise and transformation project. You can add business units, AI tech stack, users and communities next.'
              : canCreateProject ? 'Create your first transformation project to begin Phase 1.'
                : 'You are signed in, but you have not been added to a project yet. Your AI Transformation Lead will add you.'}
          </p>
        </div>

        {isAdmin && (
          <Card title={<span className="flex items-center gap-2"><Building2 size={16} />1 · Onboard an enterprise</span>}
            subtitle={me.tenants.length ? `Already onboarded: ${me.tenants.map((x) => x.name).join(', ')}` : 'Each enterprise is an isolated tenant'}>
            <form onSubmit={createTenant} className="grid sm:grid-cols-3 gap-3">
              <Field label="Enterprise name *" className="sm:col-span-3"><Input required value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field>
              <Field label="Industry"><Input value={t.industry} onChange={(e) => setT({ ...t, industry: e.target.value })} /></Field>
              <Field label="Region"><Input value={t.region} onChange={(e) => setT({ ...t, region: e.target.value })} /></Field>
              <Field label={packageField.label}><Select value={t.packageId || packageField.default} onChange={(e) => setT({ ...t, packageId: e.target.value })} options={packageField.options} /></Field>
              <Field label="Enterprise Admin name (optional)"><Input value={t.adminName} onChange={(e) => setT({ ...t, adminName: e.target.value })} /></Field>
              <Field label="Enterprise Admin email - manages users, SSO & setup" className="sm:col-span-2"><Input type="email" value={t.adminEmail} onChange={(e) => setT({ ...t, adminEmail: e.target.value })} /></Field>
              <Field label="AI Transformation Lead name (optional)"><Input value={t.leadName} onChange={(e) => setT({ ...t, leadName: e.target.value })} /></Field>
              <Field label="Lead email (they can then sign in)" className="sm:col-span-2"><Input type="email" value={t.leadEmail} onChange={(e) => setT({ ...t, leadEmail: e.target.value })} /></Field>
              <div className="sm:col-span-3 flex justify-end"><Button type="submit" disabled={busy}>Onboard enterprise</Button></div>
            </form>
          </Card>
        )}

        {/* Chosen before the first project, so nothing has to be moved later. */}
        {['platform_admin', 'enterprise_admin'].includes(u.role) && me.tenants.find((x) => x.id === (p.tenantId || u.tenantId))?.features?.externalStorage !== false && (p.tenantId || u.tenantId) && (
          <DataStorage key={p.tenantId || u.tenantId} tenantId={p.tenantId || u.tenantId} onChanged={reloadMe} />
        )}

        {canCreateProject && (
          <Card title={<span className="flex items-center gap-2"><FolderPlus size={16} />{isAdmin ? '2 · ' : ''}Create a transformation project</span>}
            subtitle="Phases, default gate criteria, milestones and starter tasks are generated from the start date - you can edit everything later">
            {me.tenants.length ? (
              <form onSubmit={createProject} className="grid sm:grid-cols-2 gap-3">
                {isAdmin && <Field label="Enterprise"><Select value={p.tenantId} onChange={(e) => setP({ ...p, tenantId: e.target.value })} options={me.tenants.map((x) => ({ value: x.id, label: x.name }))} /></Field>}
                <Field label="Start date *"><Input type="date" required value={p.startDate} onChange={(e) => setP({ ...p, startDate: e.target.value })} /></Field>
                <Field label="Project name *" className="sm:col-span-2"><Input required value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} placeholder="e.g. Enterprise Copilot Adoption" /></Field>
                <Field label="Description" className="sm:col-span-2"><Textarea value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>
                <div className="sm:col-span-2 flex justify-end"><Button type="submit" disabled={busy || !p.tenantId}>Create project</Button></div>
              </form>
            ) : <p className="text-sm text-slate-500">Onboard an enterprise first.</p>}
          </Card>
        )}
        <ErrorBox error={err} />
        <Card title="What happens next">
          <ul className="text-sm text-slate-600 space-y-1.5">
            {['Enterprise Setup: add business units, AI tech stack, users (by email) and communities', 'Capture baseline metrics and launch the readiness assessment (Phase 1)', 'Invited users sign in with the same email - or with company SSO once your Enterprise Admin links your directory'].map((s) => (
              <li key={s} className="flex gap-2"><CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />{s}</li>
            ))}
          </ul>
        </Card>
      </main>
    </div>
  );
}
