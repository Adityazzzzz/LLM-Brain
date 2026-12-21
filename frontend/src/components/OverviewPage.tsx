import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  FileWarning,
  Layers,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ModelItem, OverviewResponse, TrainingJob } from '../types';

interface Props {
  overview: OverviewResponse | null;
  models: ModelItem[];
  jobs: TrainingJob[];
  onNavigate: (tab: 'traces' | 'evals' | 'datasets' | 'playground') => void;
  onResetWorkspace: (mode: 'blank' | 'demo') => Promise<void>;
}

export function OverviewPage({ overview, models, jobs, onNavigate, onResetWorkspace }: Props) {
  const m = overview?.metrics;
  const summaryEntries = Object.entries(overview?.latest_eval_run?.summary || {});

  const [monthlyCalls, setMonthlyCalls] = useState(500_000);
  const [selectedSdkModel, setSelectedSdkModel] = useState('');
  const [selectedSdkWorkflow, setSelectedSdkWorkflow] = useState('');
  const [copiedSdk, setCopiedSdk] = useState(false);

  const ownedDefault = useMemo(
    () => models.find((x) => x.tier === 'owned_lora') || models[0],
    [models]
  );
  const rentedRef = useMemo(
    () => models.find((x) => x.tier === 'rented_frontier'),
    [models]
  );

  const activeModelId = selectedSdkModel || ownedDefault?.id || 'your-model-id';
  const activeWorkflow = selectedSdkWorkflow || overview?.workflows?.[0] || 'default-workflow';
  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8000';

  const roi = useMemo(() => {
    const ownedModel = models.find((x) => x.id === activeModelId) || ownedDefault;
    const rentedIn = rentedRef?.cost_per_1m_input ?? 5.0;
    const rentedOut = rentedRef?.cost_per_1m_output ?? 15.0;
    const ownedIn = ownedModel?.cost_per_1m_input ?? 0.08;
    const ownedOut = ownedModel?.cost_per_1m_output ?? 0.16;

    // Assume 600 input tokens + 180 output tokens per workflow request
    const rentedPerCall = (600 / 1_000_000) * rentedIn + (180 / 1_000_000) * rentedOut;
    const ownedPerCall = (600 / 1_000_000) * ownedIn + (180 / 1_000_000) * ownedOut;
    const rentedMonthly = rentedPerCall * monthlyCalls;
    const ownedMonthly = ownedPerCall * monthlyCalls;
    return {
      rentedMonthly,
      ownedMonthly,
      savedMonthly: Math.max(0, rentedMonthly - ownedMonthly),
    };
  }, [activeModelId, monthlyCalls, models, ownedDefault, rentedRef]);

  const sdkSnippet = `from openai import OpenAI

client = OpenAI(
    base_url="${originUrl}/v1",
    api_key="forgeiq-local"
)

response = client.chat.completions.create(
    model="${activeModelId}",
    extra_headers={"X-ForgeIQ-Workflow": "${activeWorkflow}"},
    messages=[{"role": "user", "content": "Your workflow payload here"}]
)`;

  const copySdk = () => {
    navigator.clipboard?.writeText(sdkSnippet);
    setCopiedSdk(true);
    setTimeout(() => setCopiedSdk(false), 1500);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Model Ownership Control Plane</div>
          <h1 className="page-title">Own Your Intelligence</h1>
          <p className="page-desc">
            Capture workflow traffic, turn production failures into deterministic evals and SFT/DPO datasets, and carry intelligence forward onto every new open-weight base model.
          </p>
        </div>
        <div className="row-wrap">
          <button className="btn btn-sm" onClick={() => onResetWorkspace('blank')} title="Start with an empty database">
            <Trash2 size={13} /> Blank Slate
          </button>
          <button className="btn btn-sm" onClick={() => onResetWorkspace('demo')} title="Load sample enterprise workflows">
            <RotateCcw size={13} /> Load Sample Data
          </button>
          <button className="btn btn-primary" onClick={() => onNavigate('playground')}>
            <Sparkles size={15} /> Open Live Proxy
          </button>
        </div>
      </div>

      <div className="grid-4">
        <div className="card stat-card">
          <div className="stat-label">
            <span>Rent vs. Own Savings</span>
            <Coins size={14} color="#34d399" />
          </div>
          <div className="stat-value" style={{ color: '#34d399' }}>
            {m && m.rented_equiv_cost_usd > 0 ? `${m.savings_pct}%` : '—'}
          </div>
          <div className="stat-sub mono">
            ${m?.actual_cost_usd.toFixed(5) ?? '0.00000'} vs ${m?.rented_equiv_cost_usd.toFixed(4) ?? '0.0000'} rented
          </div>
        </div>

        <div className="card stat-card">
          <div className="stat-label">
            <span>Production Traces</span>
            <Cpu size={14} color="#22d3ee" />
          </div>
          <div className="stat-value">{m?.total_traces ?? 0}</div>
          <div className="stat-sub">
            {m?.corrected_count ?? 0} corrected • {m?.unreviewed_count ?? 0} unreviewed • {m?.failed_count ?? 0} failed
          </div>
        </div>

        <div className="card stat-card">
          <div className="stat-label">
            <span>Eval Suite Coverage</span>
            <CheckCircle2 size={14} color="#818cf8" />
          </div>
          <div className="stat-value">{m?.eval_cases ?? 0} cases</div>
          <div className="stat-sub">Across {m?.eval_suites ?? 0} workflow eval suites</div>
        </div>

        <div className="card stat-card">
          <div className="stat-label">
            <span>Owned Checkpoints</span>
            <Layers size={14} color="#f59e0b" />
          </div>
          <div className="stat-value">{m?.owned_models ?? 0}</div>
          <div className="stat-sub">
            {jobs.length} training runs • {m?.datasets_compiled ?? 0} compiled datasets
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="card-title">
            <span>Latest Benchmark Across Base &amp; Owned Models</span>
            <button className="btn btn-sm" onClick={() => onNavigate('evals')}>
              Eval Matrix <ArrowRight size={13} />
            </button>
          </div>

          {summaryEntries.length === 0 ? (
            <div className="empty-state">
              <FileWarning size={26} color="#8896ab" />
              <h3>No Benchmark Runs Yet</h3>
              <p>Create an Eval Suite and run models side-by-side to track how owned checkpoints outperform raw open weights.</p>
              <button className="btn btn-primary btn-sm" onClick={() => onNavigate('evals')}>
                Go to Eval Matrix
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {summaryEntries.map(([modelId, info]) => {
                const modelObj = models.find((x) => x.id === modelId);
                const barColor =
                  info.pass_rate >= 90 ? 'var(--green)' : info.pass_rate >= 60 ? 'var(--amber)' : 'var(--red)';
                return (
                  <div key={modelId} className="card-subtle">
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                          {info.model_name || modelObj?.name || modelId}
                        </span>
                        <span className="badge badge-neutral">{modelObj?.tier || info.tier || 'model'}</span>
                      </div>
                      <div className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {info.pass_rate}% ({info.passed}/{info.total}) • {info.avg_latency_ms}ms
                      </div>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${info.pass_rate}%`, background: barColor }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">
            <span>Monthly Rent vs. Own Cost Simulator</span>
            <span className="badge badge-green">Live Registry Rates</span>
          </div>
          <div className="field">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <label style={{ margin: 0 }}>Monthly Workflow Requests</label>
              <span className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
                {monthlyCalls.toLocaleString()} req/mo
              </span>
            </div>
            <input
              type="range"
              min={10000}
              max={5000000}
              step={10000}
              value={monthlyCalls}
              onChange={(e) => setMonthlyCalls(Number(e.target.value))}
              style={{ padding: 0, accentColor: 'var(--accent)' }}
            />
          </div>

          <div className="grid-2" style={{ marginTop: 14 }}>
            <div className="card-subtle">
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Rented Frontier API</div>
              <div className="stat-value num" style={{ fontSize: 22, color: '#fb7185', marginTop: 4 }}>
                ${roi.rentedMonthly.toLocaleString(undefined, { maximumFractionDigits: 0 })}/mo
              </div>
            </div>
            <div className="card-subtle">
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Owned Fine-Tuned Model</div>
              <div className="stat-value num" style={{ fontSize: 22, color: '#34d399', marginTop: 4 }}>
                ${roi.ownedMonthly.toLocaleString(undefined, { maximumFractionDigits: 0 })}/mo
              </div>
            </div>
          </div>

          <div className="card-subtle" style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Projected Annual Savings</span>
            <span className="mono" style={{ fontSize: 16, fontWeight: 700, color: '#34d399' }}>
              ${(roi.savedMonthly * 12).toLocaleString(undefined, { maximumFractionDigits: 0 })}/yr
            </span>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <span>Dynamic Drop-In SDK Integration</span>
          <div className="row" style={{ gap: 8 }}>
            <select
              value={activeModelId}
              onChange={(e) => setSelectedSdkModel(e.target.value)}
              style={{ width: 220, padding: '5px 9px', fontSize: 12 }}
            >
              {models.length === 0 ? (
                <option value="your-model-id">Register a model first</option>
              ) : (
                models.map((mdl) => (
                  <option key={mdl.id} value={mdl.id}>{mdl.name}</option>
                ))
              )}
            </select>
            <select
              value={activeWorkflow}
              onChange={(e) => setSelectedSdkWorkflow(e.target.value)}
              style={{ width: 170, padding: '5px 9px', fontSize: 12 }}
            >
              {(overview?.workflows.length ? overview.workflows : ['default-workflow']).map((wf) => (
                <option key={wf} value={wf}>{wf}</option>
              ))}
            </select>
            <button className="btn btn-sm" onClick={copySdk}>
              {copiedSdk ? <Check size={12} color="#34d399" /> : <Copy size={12} />}
              {copiedSdk ? 'Copied' : 'Copy Code'}
            </button>
          </div>
        </div>
        <pre className="code-box">{sdkSnippet}</pre>
      </div>
    </div>
  );
}
