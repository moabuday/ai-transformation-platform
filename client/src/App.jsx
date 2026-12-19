import { Routes, Route } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useApp } from './context/AppContext.jsx';
import { auth } from './firebase.js';
import { isFederated } from './api.js';
import { Layout } from './components/Layout.jsx';
import { Loading, Empty } from './components/ui.jsx';
import Login, { VerifyEmail, AccessProblem } from './pages/Login.jsx';
import Onboarding from './pages/Onboarding.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Setup from './pages/Setup.jsx';
import Timeline from './pages/Timeline.jsx';
import Assessments from './pages/Assessments.jsx';
import Videos from './pages/Videos.jsx';
import Pipeline from './pages/Pipeline.jsx';
import Design from './pages/Design.jsx';
import Roi from './pages/Roi.jsx';
import Kpis from './pages/Kpis.jsx';
import Usage from './pages/Usage.jsx';
import Adoption from './pages/Adoption.jsx';
import Sustain from './pages/Sustain.jsx';
import Integrations from './pages/Integrations.jsx';
import Agents from './pages/Agents.jsx';
import Notifications from './pages/Notifications.jsx';

const PAGES = { dashboard: Dashboard, setup: Setup, timeline: Timeline, assessments: Assessments, videos: Videos, pipeline: Pipeline, design: Design, roi: Roi, kpis: Kpis, usage: Usage, adoption: Adoption, sustain: Sustain, integrations: Integrations, agents: Agents, notifications: Notifications };

function Guard({ moduleKey }) {
  const { visibleModules, meta, project, user, tenant } = useApp();
  const Page = PAGES[moduleKey];
  // A feature outside the enterprise's package does not exist for its users.
  if (tenant?.features?.[moduleKey] === false) return <Empty title="Page not found" />;
  if (!visibleModules.includes(moduleKey)) {
    const m = meta.modules[moduleKey];
    return (
      <Empty icon={Lock} title={`${m.label} isn't part of your view right now`}>
        As {user?.roleLabel}, this module is shown during Phase {m.phases.join(', ')}. The project is in Phase {project.currentPhase}.
      </Empty>
    );
  }
  return <Page />;
}

export default function App() {
  const { meta, me, meError, authUser, project, projectId, waking } = useApp();
  if (waking && !meta && !meError) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#f6f7f9] px-4 text-center">
        <div>
          <Loading />
          <p className="text-sm text-slate-600 -mt-6">Waking up the server - this can take up to a minute on the free hosting tier…</p>
        </div>
      </div>
    );
  }
  if (authUser === undefined) return <Loading />;
  if (!authUser) return auth ? <Login /> : <Empty title="Firebase is not configured for this build" />;
  if (auth && !authUser.emailVerified && !isFederated(authUser)) return <VerifyEmail />;
  if (meError) return <AccessProblem error={meError} />;
  if (!meta || !me) return <Loading />;
  if (!me.projects.length) return <Onboarding />;
  if (!project || project.id !== projectId) return <Loading />;
  return (
    <Layout>
      <Routes>
        {Object.entries(meta.modules).map(([k, m]) => <Route key={k} path={m.path} element={<Guard moduleKey={k} />} />)}
        <Route path="*" element={<Empty title="Page not found" />} />
      </Routes>
    </Layout>
  );
}
