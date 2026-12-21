import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  FileWarning,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DeepAnalytics, EvalSuite, ModelItem, OverviewResponse, TrainingJob } from '../types';
import { IntelligenceBrain } from './IntelligenceBrain';
import { LiveDemoRunner } from './LiveDemoRunner';

interface Props {
  overview: OverviewResponse | null;
  analytics: DeepAnalytics | null;
  models: ModelItem[];
  suites: EvalSuite[];
  jobs: TrainingJob[];
  onNavigate: (tab: 'deployments' | 'prompts' | 'traces' | 'evals' | 'datasets') => void;
  onResetWorkspace: (mode: 'blank' | 'demo') => Promise<void>;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function OverviewPage({
  overview,
  analytics,
  models,
  suites,
  jobs,
  onNavigate,
  onResetWorkspace,
  onRefresh,
  notify,
}: Props) {
  const m = overview?.metrics;
  const summaryEntries = Object.entries(overview?.latest_eval_run?.summary || {});

  const [brainPulse, setBrainPulse] = useState<'idle' | 'learning' | 'guardrail' | 'carry'>('idle');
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
    api_key="fk_live_your_key"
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

  const lat = analytics?.latency_percentiles;

  const quickSteps = [
    {
      num: 'Step 1',
      title: 'Send or Import Traffic',
      desc: 'Route prompts via Playground or import JSONL logs',
      done: (m?.total_traces ?? 0) > 0,
      tab: 'prompts' as const,
    },
    {
      num: 'Step 2',
      title: 'Fix Mistakes & Evals',
      desc: 'Correct wrong answers and lock in Eval assertions',
      done: (m?.corrected_count ?? 0) > 0 && (m?.eval_cases ?? 0) > 0,
      tab: 'traces' as const,
    },
    {
      num: 'Step 3',
      title: 'Train Your Brain',
      desc: 'Compile SFT/DPO data and train an owned model',
      done: (m?.datasets_compiled ?? 0) > 0 || (m?.owned_models ?? 0) > 0,
      tab: 'datasets' as const,
    },
    {
      num: 'Step 4',
      title: 'Ship to Production',
      desc: 'Promote behind Eval Gate + PII Guardrail shield',
      done: (m?.deployments_count ?? 0) > 0,
      tab: 'deployments' as const,
    },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">YC Winter 2027 RFS #1 • Own Your Intelligence</div>
          <h1 className="page-title">Your Living Company AI Brain</h1>
          <p className="page-desc">
            Stop renting generic intelligence. Capture daily workflow fixes, watch your private model brain improve, and carry it onto every new open-weight model.
          </p>
        </div>
        <div className="row-wrap">
          <button className="btn btn-sm" onClick={() => onResetWorkspace('blank')}>
            <Trash2 size={13} /> Blank Slate
          </button>
          <button className="btn btn-sm" onClick={() => onResetWorkspace('demo')}>
            <RotateCcw size={13} /> Sample Data
          </button>
          <button className="btn btn-primary" onClick={() => onNavigate('prompts')}>
            <Sparkles size={14} /> Try Playground
          </button>
        </div>
      </div>

      {/* Easy-to-Use 4-Step Guided Ownership Bar */}
      <div className="step-checklist">
        {quickSteps.map((st) => (
          <button
            key={st.num}
            type="button"
            className={`step-pill ${st.done ? 'done' : ''}`}
            onClick={() => onNavigate(st.tab)}
          >
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: st.done ? 'var(--green)' : 'var(--yc-orange)' }}>
                {st.num}
              </span>
              {st.done ? <CheckCircle2 size={15} color="#15803d" /> : <Circle size={15} color="#cfcbb8" />}
            </div>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 2 }}>{st.title}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{st.desc}</div>
          </button>
        ))}
      </div>

      {/* Hero Brain Animation + Interactive 1-Click Live Demos */}
      <div className="brain-stage">
        <div className="brain-grid">
          <IntelligenceBrain
            overview={overview}
            analytics={analytics}
            activePulse={brainPulse}
            onNavigate={onNavigate}
          />
          <div>
            <div className="page-eyebrow" style={{ marginBottom: 6 }}>Interactive Live Demos</div>
            <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>
              See It Work in One Click
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--text-muted)' }}>
              Trigger real API flows below and watch the neural brain capture, shield, learn, and upgrade live.
            </p>
            <LiveDemoRunner
              models={models}
              suites={suites}
              onPulseChange={setBrainPulse}
              onRefresh={onRefresh}
              notify={notify}
            />
          </div>
        </div>
      </div>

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
          <div className="stat-label">Latency (P50 / P95 / P99)</div>
          <div className="stat-value mono" style={{ fontSize: 22 }}>
            {lat ? `${lat.p50_ms} / ${lat.p95_ms} / ${lat.p99_ms}ms` : '—'}
          </div>
          <div className="stat-sub">
            Across {m?.total_traces ?? 0} captured traces
          </div>
        </div>

        <div className="metric-cell">
          <div className="stat-label">Eval &amp; Guardrail Coverage</div>
          <div className="stat-value">{m?.eval_cases ?? 0} cases</div>
          <div className="stat-sub">
            {m?.eval_suites ?? 0} suites • {analytics?.guardrail_total_hits ?? 0} PII/secret hits caught
          </div>
        </div>

        <div className="metric-cell">
          <div className="stat-label">Owned Intelligence Assets</div>
          <div className="stat-value">{m?.owned_models ?? 0} models</div>
          <div className="stat-sub">
            {m?.prompts_count ?? 0} prompt vers • {jobs.length} train runs • {m?.deployments_count ?? 0} routes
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
              <p>Click "Run Live Demo" above or run an Eval Suite to compare base vs. owned checkpoints.</p>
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

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15 }}>
            Workflow Cost &amp; Error Attribution
          </div>
          {!analytics?.workflow_breakdown?.length ? (
            <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>No workflow telemetry yet.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Workflow</th>
                    <th>Calls</th>
                    <th>Error Rate</th>
                    <th>Tokens</th>
                    <th>Actual Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.workflow_breakdown.map((w) => (
                    <tr key={w.workflow}>
                      <td className="mono" style={{ fontWeight: 600, color: 'var(--yc-orange)' }}>{w.workflow}</td>
                      <td className="mono">{w.total}</td>
                      <td>
                        <span className={`badge ${w.error_rate_pct > 25 ? 'badge-red' : 'badge-green'}`}>
                          {w.error_rate_pct}%
                        </span>
                      </td>
                      <td className="mono">{w.tokens.toLocaleString()}</td>
                      <td className="mono">${w.actual_cost_usd.toFixed(5)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="row"><ShieldAlert size={15} color="#fb651e" /> Failure Clusters &amp; Unpromoted Gaps</span>
            <button className="btn btn-sm" onClick={() => onNavigate('traces')}>Triage</button>
          </div>
          {!analytics?.failure_clusters?.length ? (
            <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>No failure clusters detected.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Workflow / Category</th>
                    <th>Model</th>
                    <th>Count</th>
                    <th>Unpromoted</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.failure_clusters.map((fc, idx) => (
                    <tr key={idx}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{fc.failure_category}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{fc.workflow}</div>
                      </td>
                      <td style={{ fontSize: 12.5 }}>{fc.model_name}</td>
                      <td className="mono">{fc.count}</td>
                      <td>
                        {fc.unpromoted_count > 0 ? (
                          <span className="badge badge-amber">{fc.unpromoted_count} needs eval</span>
                        ) : (
                          <span className="badge badge-green">Covered</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Blind Arena Elo Leaderboard</span>
            <button className="btn btn-sm" onClick={() => onNavigate('traces')}>Vote in Arena</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Tier</th>
                  <th>Elo</th>
                  <th>Avg Latency</th>
                </tr>
              </thead>
              <tbody>
                {(analytics?.elo_leaderboard || []).map((mdl) => (
                  <tr key={mdl.id}>
                    <td style={{ fontWeight: 600 }}>{mdl.name}</td>
                    <td><span className="badge badge-neutral">{mdl.tier}</span></td>
                    <td className="mono" style={{ fontWeight: 700, color: 'var(--yc-orange)' }}>{mdl.elo_rating}</td>
                    <td className="mono">{mdl.avg_latency_ms}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15 }}>
            Governance Audit Stream
          </div>
          {!analytics?.audit_logs?.length ? (
            <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>No audit events recorded yet.</p>
          ) : (
            <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Resource</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.audit_logs.slice(0, 8).map((a) => (
                    <tr key={a.id}>
                      <td className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{a.action}</td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.resource}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{a.created_at.replace('T', ' ').slice(0, 19)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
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
