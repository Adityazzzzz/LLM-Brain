import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, Database, FlaskConical, GitBranch, LayoutDashboard } from 'lucide-react';
import { api } from './api';
import { DatasetsPage } from './components/DatasetsPage';
import { DeploymentsPage } from './components/DeploymentsPage';
import { EvalsPage } from './components/EvalsPage';
import { OverviewPage } from './components/OverviewPage';
import { PlaygroundPage } from './components/PlaygroundPage';
import { TracesPage } from './components/TracesPage';
import type {
  ApiKeyItem,
  CatalogResponse,
  DatasetItem,
  DeploymentItem,
  EvalSuite,
  ModelItem,
  OverviewResponse,
  TrainingJob,
} from './types';

type Tab = 'overview' | 'deployments' | 'playground' | 'traces' | 'evals' | 'datasets';

export default function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [deployments, setDeployments] = useState<DeploymentItem[]>([]);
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
      const [ov, cat, md, dep, keys, su, ds, jb] = await Promise.all([
        api.getOverview(),
        api.getCatalog(),
        api.getModels(),
        api.getDeployments(),
        api.getApiKeys(),
        api.getSuites(),
        api.getDatasets(),
        api.getTrainingJobs(),
      ]);
      setOverview(ov);
      setCatalog(cat);
      setModels(md.models);
      setDeployments(dep.deployments);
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
    { id: 'deployments', label: 'Deployments', icon: <GitBranch size={15} />, count: deployments.length },
    { id: 'playground', label: 'Playground', icon: <Cpu size={15} />, count: models.length },
    { id: 'traces', label: 'Traces', icon: <Activity size={15} />, count: overview?.metrics.total_traces },
    { id: 'evals', label: 'Eval Matrix', icon: <FlaskConical size={15} />, count: suites.length },
    { id: 'datasets', label: 'Datasets & Train', icon: <Database size={15} />, count: datasets.length },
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
            models={models}
            jobs={jobs}
            onNavigate={setTab}
            onResetWorkspace={handleResetWorkspace}
          />
        )}
        {tab === 'deployments' && (
          <DeploymentsPage
            deployments={deployments}
            apiKeys={apiKeys}
            authRequired={authRequired}
            models={models}
            suites={suites}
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
            onNavigatePlayground={() => setTab('playground')}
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
        {tab === 'playground' && (
          <PlaygroundPage
            models={models}
            deployments={deployments}
            suites={suites}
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
