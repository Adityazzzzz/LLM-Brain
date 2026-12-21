import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, FileCode2, FlaskConical, GitBranch, LayoutDashboard } from 'lucide-react';
import { api } from './api';
import { DatasetsPage } from './components/DatasetsPage';
import { DeploymentsPage } from './components/DeploymentsPage';
import { EvalsPage } from './components/EvalsPage';
import { OverviewPage } from './components/OverviewPage';
import { PromptsAndLabPage } from './components/PromptsPage';
import { TracesPage } from './components/TracesPage';
import type {
  ApiKeyItem,
  CatalogResponse,
  DatasetItem,
  DeepAnalytics,
  DeploymentItem,
  EvalSuite,
  GuardrailPolicy,
  ModelItem,
  OverviewResponse,
  PromptItem,
  ReplayRun,
  TrainingJob,
  WebhookItem,
} from './types';

type Tab = 'overview' | 'deployments' | 'prompts' | 'traces' | 'evals' | 'datasets';

export default function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [analytics, setAnalytics] = useState<DeepAnalytics | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [deployments, setDeployments] = useState<DeploymentItem[]>([]);
  const [replays, setReplays] = useState<ReplayRun[]>([]);
  const [guardrails, setGuardrails] = useState<GuardrailPolicy[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [authRequired, setAuthRequired] = useState(false);
  const [suites, setSuites] = useState<EvalSuite[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [jobs, setJobs] = useState<TrainingJob[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [ov, an, cat, md, prm, dep, rep, grd, whk, keys, su, ds, jb] = await Promise.all([
        api.getOverview(),
        api.getDeepAnalytics(),
        api.getCatalog(),
        api.getModels(),
        api.getPrompts(),
        api.getDeployments(),
        api.getReplays(),
        api.getGuardrails(),
        api.getWebhooks(),
        api.getApiKeys(),
        api.getSuites(),
        api.getDatasets(),
        api.getTrainingJobs(),
      ]);
      setOverview(ov);
      setAnalytics(an);
      setCatalog(cat);
      setModels(md.models);
      setPrompts(prm.prompts);
      setDeployments(dep.deployments);
      setReplays(rep.replays);
      setGuardrails(grd.policies);
      setWebhooks(whk.webhooks);
      setApiKeys(keys.keys);
      setAuthRequired(keys.auth_required);
      setSuites(su.suites);
      setDatasets(ds.datasets);
      setJobs(jb.jobs);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Backend connection failed');
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleResetWorkspace = async (mode: 'blank' | 'demo') => {
    try {
      await api.resetWorkspace(mode);
      await refreshAll();
      notify(mode === 'blank' ? 'Workspace cleared to a blank slate' : 'Loaded sample enterprise workflows');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reset failed');
    }
  };

  const navItems: Array<{ id: Tab; label: string; icon: JSX.Element; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={15} /> },
    { id: 'deployments', label: 'Deploy & Guard', icon: <GitBranch size={15} />, count: deployments.length },
    { id: 'prompts', label: 'Prompts & Lab', icon: <FileCode2 size={15} />, count: prompts.length },
    { id: 'traces', label: 'Traces & Arena', icon: <Activity size={15} />, count: overview?.metrics.total_traces },
    { id: 'evals', label: 'Eval Matrix', icon: <FlaskConical size={15} />, count: suites.length },
    { id: 'datasets', label: 'Data & Train', icon: <Database size={15} />, count: datasets.length },
  ];

  return (
    <div>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand" onClick={() => setTab('overview')}>
            <div className="yc-mark">F</div>
            <div>
              <div className="brand-title">ForgeIQ</div>
              <div className="brand-sub">Own Your Intelligence</div>
            </div>
          </div>

          <nav className="topnav-links">
            {navItems.map((item) => (
              <button
                key={item.id}
                className={`topnav-btn ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.count !== undefined && <span className="nav-count">{item.count}</span>}
              </button>
            ))}
          </nav>

          <div className="topbar-status">
            <span className="status-dot" />
            <span className="mono">/v1/chat/completions</span>
          </div>
        </div>
      </header>

      <main className="main-area">
        {tab === 'overview' && (
          <OverviewPage
            overview={overview}
            analytics={analytics}
            models={models}
            suites={suites}
            jobs={jobs}
            onNavigate={setTab}
            onResetWorkspace={handleResetWorkspace}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {tab === 'deployments' && (
          <DeploymentsPage
            deployments={deployments}
            apiKeys={apiKeys}
            authRequired={authRequired}
            models={models}
            suites={suites}
            prompts={prompts}
            guardrails={guardrails}
            webhooks={webhooks}
            replays={replays}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {tab === 'prompts' && (
          <PromptsAndLabPage
            prompts={prompts}
            models={models}
            deployments={deployments}
            suites={suites}
            catalog={catalog}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {tab === 'traces' && (
          <TracesPage
            suites={suites}
            models={models}
            workflows={overview?.workflows || []}
            onUpdated={refreshAll}
            notify={notify}
            onNavigatePlayground={() => setTab('prompts')}
          />
        )}
        {tab === 'evals' && (
          <EvalsPage
            suites={suites}
            models={models}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {tab === 'datasets' && (
          <DatasetsPage
            datasets={datasets}
            models={models}
            suites={suites}
            jobs={jobs}
            catalog={catalog}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
