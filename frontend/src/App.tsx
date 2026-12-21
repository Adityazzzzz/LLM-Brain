import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, Database, FlaskConical, LayoutDashboard, ShieldCheck } from 'lucide-react';
import { api } from './api';
import { DatasetsPage } from './components/DatasetsPage';
import { EvalsPage } from './components/EvalsPage';
import { OverviewPage } from './components/OverviewPage';
import { PlaygroundPage } from './components/PlaygroundPage';
import { TracesPage } from './components/TracesPage';
import type { CatalogResponse, DatasetItem, EvalSuite, ModelItem, OverviewResponse, TrainingJob } from './types';

type Tab = 'overview' | 'traces' | 'evals' | 'datasets' | 'playground';

export default function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [models, setModels] = useState<ModelItem[]>([]);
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
      const [ov, cat, md, su, ds, jb] = await Promise.all([
        api.getOverview(),
        api.getCatalog(),
        api.getModels(),
        api.getSuites(),
        api.getDatasets(),
        api.getTrainingJobs(),
      ]);
      setOverview(ov);
      setCatalog(cat);
      setModels(md.models);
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

  const navGroups: Array<{
    section: string;
    items: Array<{ id: Tab; label: string; icon: JSX.Element; count?: number }>;
  }> = [
    {
      section: 'Control Plane',
      items: [
        { id: 'overview', label: 'Overview', icon: <LayoutDashboard size={16} /> },
        { id: 'playground', label: 'Playground & Models', icon: <Cpu size={16} />, count: models.length },
      ],
    },
    {
      section: 'Observe & Evaluate',
      items: [
        { id: 'traces', label: 'Traces & Failures', icon: <Activity size={16} />, count: overview?.metrics.total_traces },
        { id: 'evals', label: 'Eval Matrix', icon: <FlaskConical size={16} />, count: suites.length },
      ],
    },
    {
      section: 'Own & Upgrade',
      items: [
        { id: 'datasets', label: 'Datasets & Training', icon: <Database size={16} />, count: datasets.length },
      ],
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="brand-title">ForgeIQ</div>
            <div className="brand-sub">Own Your Intelligence</div>
          </div>
        </div>

        {navGroups.map((group) => (
          <div key={group.section}>
            <div className="nav-section-label">{group.section}</div>
            <nav className="nav-list">
              {group.items.map((item) => (
                <button
                  key={item.id}
                  className={`nav-btn ${tab === item.id ? 'active' : ''}`}
                  onClick={() => setTab(item.id)}
                >
                  <span className="nav-btn-left">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && <span className="nav-count">{item.count}</span>}
                </button>
              ))}
            </nav>
          </div>
        ))}

        <div className="sidebar-footer">
          <div className="row" style={{ gap: 8 }}>
            <span className="status-dot" />
            <span style={{ fontWeight: 600, fontSize: 12.5 }}>Local Gateway Ready</span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            POST /v1/chat/completions
          </div>
        </div>
      </aside>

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
        {tab === 'traces' && (
          <TracesPage
            suites={suites}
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
