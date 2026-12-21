import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  FileWarning,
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
          <div className="page-eyebrow">YC Winter 2027 RFS #1</div>
          <h1 className="page-title">Own Your Intelligence</h1>
          <p className="page-desc">
            Turn production workflows into evals, domain expertise into training data, and carry intelligence forward onto every new open-weight base model.
          </p>
        </div>
        <div className="row-wrap">
          <button className="btn btn-sm" onClick={() => onResetWorkspace('blank')}>
            <Trash2 size={13} /> Blank Slate
          </button>
          <button className="btn btn-sm" onClick={() => onResetWorkspace('demo')}>
            <RotateCcw size={13} /> Sample Data
          </button>
          <button className="btn btn-primary" onClick={() => onNavigate('playground')}>
            <Sparkles size={14} /> Open Live Proxy
          </button>
        </div>
      </div>

      {/* Single flat editorial metric strip instead of 4 dark floating boxes */}
      <div className="metric-strip">
        <div className="metric-cell">
          <div className="stat-label">Rent vs. Own Savings</div>
          <div className="stat-value" style={{ color: 'var(--green)' }}>
            {m && m.rented_equiv_cost_usd > 0 ? `${m.savings_pct}%` : '—'}
          </div>
          <div className="stat-sub mono">
            ${m?.actual_cost_usd.toFixed(5) ?? '0.00000'} vs ${m?.rented_equiv_cost_usd.toFixed(4) ?? '0.0000'} rented
          </div>
        </div>

        <div className="metric-cell">
          <div className="stat-label">Captured Traces</div>
          <div className="stat-value">{m?.total_traces ?? 0}</div>
          <div className="stat-sub">
            {m?.corrected_count ?? 0} corrected • {m?.failed_count ?? 0} failed
          </div>
        </div>

        <div className="metric-cell">
          <div className="stat-label">Eval Coverage</div>
          <div className="stat-value">{m?.eval_cases ?? 0} cases</div>
          <div className="stat-sub">Across {m?.eval_suites ?? 0} eval suites</div>
        </div>

        <div className="metric-cell">
          <div className="stat-label">Owned Checkpoints</div>
          <div className="stat-value">{m?.owned_models ?? 0}</div>
          <div className="stat-sub">
            {jobs.length} training runs • {m?.datasets_compiled ?? 0} datasets
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card">
          <div className="card-title">
            <span>Latest Carry-Forward Benchmark</span>
            <button className="btn btn-sm" onClick={() => onNavigate('evals')}>
              Eval Matrix <ArrowRight size={13} />
            </button>
          </div>

          {summaryEntries.length === 0 ? (
            <div className="empty-state">
              <FileWarning size={24} color="#71717a" />
              <h3>No Benchmark Runs Yet</h3>
              <p>Create an Eval Suite and run models side-by-side to compare base vs. owned checkpoints.</p>
              <button className="btn btn-primary btn-sm" onClick={() => onNavigate('evals')}>
                Open Eval Matrix
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {summaryEntries.map(([modelId, info]) => {
                const modelObj = models.find((x) => x.id === modelId);
                const barColor =
                  info.pass_rate >= 90 ? 'var(--green)' : info.pass_rate >= 60 ? 'var(--amber)' : 'var(--red)';
                return (
                  <div key={modelId} style={{ paddingBottom: 14, borderBottom: '1px solid var(--border)' }}>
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
            <span className="badge badge-orange">Live Registry Rates</span>
          </div>

          <div className="field">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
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
              style={{ padding: 0, accentColor: 'var(--yc-orange)' }}
            />
          </div>

          <div className="grid-2" style={{ marginTop: 18, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Rented Frontier API</div>
              <div className="stat-value num" style={{ fontSize: 24, color: 'var(--red)', marginTop: 4 }}>
                ${roi.rentedMonthly.toLocaleString(undefined, { maximumFractionDigits: 0 })}/mo
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Owned Fine-Tuned Model</div>
              <div className="stat-value num" style={{ fontSize: 24, color: 'var(--green)', marginTop: 4 }}>
                ${roi.ownedMonthly.toLocaleString(undefined, { maximumFractionDigits: 0 })}/mo
              </div>
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 500 }}>
              Projected Annual Savings
            </span>
            <span className="mono" style={{ fontSize: 17, fontWeight: 700, color: 'var(--green)' }}>
              ${(roi.savedMonthly * 12).toLocaleString(undefined, { maximumFractionDigits: 0 })}/yr
            </span>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <span>Drop-In OpenAI SDK Gateway</span>
          <div className="row-wrap" style={{ gap: 8 }}>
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
              {copiedSdk ? <Check size={12} color="#15803d" /> : <Copy size={12} />}
              {copiedSdk ? 'Copied' : 'Copy Code'}
            </button>
          </div>
        </div>
        <pre className="code-box">{sdkSnippet}</pre>
      </div>
    </div>
  );
}
