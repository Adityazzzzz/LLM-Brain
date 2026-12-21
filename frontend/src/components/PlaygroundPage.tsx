import { useEffect, useState } from 'react';
import { CheckCircle2, Flag, Play, Plus, Server, Trash2, Wifi } from 'lucide-react';
import { api } from '../api';
import type { CatalogResponse, DeploymentItem, EvalSuite, ModelItem } from '../types';
import { JsonView } from './JsonView';

interface Props {
  models: ModelItem[];
  deployments: DeploymentItem[];
  suites: EvalSuite[];
  catalog: CatalogResponse | null;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  embedded?: boolean;
}

interface PlaygroundResult {
  modelId: string;
  content: string;
  latency: number;
  cost: number;
  traceId: string;
}

export function PlaygroundPage({ models, deployments, suites, catalog, onRefresh, notify, embedded = false }: Props) {
  const presets = catalog?.provider_presets || [];
  const templates = catalog?.templates || [];

  const [workflow, setWorkflow] = useState('custom-workflow');
  const [systemPrompt, setSystemPrompt] = useState('Reply in strict JSON with keys: decision, reason.');
  const [userPrompt, setUserPrompt] = useState('');
  const [modelA, setModelA] = useState('');
  const [modelB, setModelB] = useState('');
  const [running, setRunning] = useState(false);
  const [resA, setResA] = useState<PlaygroundResult | null>(null);
  const [resB, setResB] = useState<PlaygroundResult | null>(null);

  const [fixingTrace, setFixingTrace] = useState<PlaygroundResult | null>(null);
  const [fixCorrection, setFixCorrection] = useState('');
  const [fixSuiteId, setFixSuiteId] = useState('');

  const [presetId, setPresetId] = useState('ollama');
  const [newName, setNewName] = useState('');
  const [newBase, setNewBase] = useState('');
  const [newEndpoint, setNewEndpoint] = useState('http://127.0.0.1:11434/v1');
  const [newApiKeyEnv, setNewApiKeyEnv] = useState('');
  const [newTier, setNewTier] = useState<'open_base' | 'owned_lora' | 'rented_frontier'>('open_base');

  useEffect(() => {
    if (models.length === 0) return;
    if (!modelA || !models.some((m) => m.id === modelA)) {
      const base = models.find((m) => m.tier === 'open_base') || models[0];
      setModelA(base.id);
    }
    if (!modelB || !models.some((m) => m.id === modelB)) {
      const owned = models.find((m) => m.tier === 'owned_lora') || models[Math.min(1, models.length - 1)];
      setModelB(owned.id);
    }
  }, [models, modelA, modelB]);

  useEffect(() => {
    if (!userPrompt && templates.length > 0) {
      setWorkflow(templates[0].workflow);
      setSystemPrompt(templates[0].system_prompt);
      setUserPrompt(templates[0].user_prompt);
    }
  }, [templates, userPrompt]);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const p = presets.find((x) => x.id === id);
    if (p) {
      setNewEndpoint(p.endpoint_url);
      setNewApiKeyEnv(p.api_key_env);
    }
  };

  const runComparison = async () => {
    if (!userPrompt.trim() || !modelA) return;
    setRunning(true);
    setFixingTrace(null);
    try {
      const messages = [
        ...(systemPrompt.trim() ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: userPrompt },
      ];
      const calls = [api.chatCompletion({ model: modelA, workflow, messages })];
      if (modelB && modelB !== modelA) {
        calls.push(api.chatCompletion({ model: modelB, workflow, messages }));
      }
      const results = await Promise.all(calls);
      setResA({
        modelId: modelA,
        content: results[0].choices[0].message.content,
        latency: results[0].forgeiq.latency_ms,
        cost: results[0].forgeiq.estimated_cost_usd,
        traceId: results[0].forgeiq.trace_id,
      });
      if (results[1]) {
        setResB({
          modelId: modelB,
          content: results[1].choices[0].message.content,
          latency: results[1].forgeiq.latency_ms,
          cost: results[1].forgeiq.estimated_cost_usd,
          traceId: results[1].forgeiq.trace_id,
        });
      } else {
        setResB(null);
      }
      await onRefresh();
      notify('Completions logged to Production Traces');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Completion error');
    } finally {
      setRunning(false);
    }
  };

  const handleSaveInlineFix = async () => {
    if (!fixingTrace) return;
    try {
      await api.reviewTrace(fixingTrace.traceId, {
        status: 'corrected',
        failure_category: 'policy_violation',
        expert_correction: fixCorrection,
        promote_to_suite_id: fixSuiteId,
      });
      setFixingTrace(null);
      await onRefresh();
      notify('Saved expert correction & updated dataset pipeline!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save correction');
    }
  };

  const handleRegisterModel = async () => {
    if (!newName.trim() || !newBase.trim()) return;
    const isSim = presetId === 'simulator';
    try {
      await api.createModel({
        name: newName,
        base_model: newBase,
        provider_type: isSim ? 'simulator' : 'openai_compat',
        endpoint_url: isSim ? '' : newEndpoint,
        api_key_env: newApiKeyEnv,
        tier: newTier,
      });
      setNewName('');
      setNewBase('');
      await onRefresh();
      notify(`Registered model "${newName}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to register model');
    }
  };

  const handleTestEndpoint = async (id: string) => {
    try {
      const res = await api.testModel(id);
      notify(`Endpoint reachable (${res.latency_ms}ms)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Connection failed');
    }
  };

  return (
    <div>
      {!embedded && (
        <div className="page-header">
          <div>
            <div className="page-eyebrow">Proxy &amp; Registry</div>
            <h1 className="page-title">Live Proxy Playground &amp; Model Registry</h1>
            <p className="page-desc">
              Compare base vs. owned models side-by-side, capture live traces, flag outputs immediately, or connect local Ollama / vLLM / Groq endpoints.
            </p>
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-title">
          <span>Side-by-Side Gateway Test</span>
          {templates.length > 0 && (
            <div className="row-wrap">
              {templates.slice(0, 3).map((tpl, idx) => (
                <button
                  key={idx}
                  className="btn btn-sm"
                  onClick={() => {
                    setWorkflow(tpl.workflow);
                    setSystemPrompt(tpl.system_prompt);
                    setUserPrompt(tpl.user_prompt);
                  }}
                >
                  {tpl.title}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Workflow Tag</label>
            <input value={workflow} onChange={(e) => setWorkflow(e.target.value)} placeholder="e.g. refund-triage" />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Model A (Baseline)</label>
              <select value={modelA} onChange={(e) => setModelA(e.target.value)}>
                {models.length === 0 && deployments.length === 0 ? (
                  <option value="">Register a model below</option>
                ) : (
                  <>
                    {deployments.map((d) => (
                      <option key={`dep-${d.alias}`} value={d.alias}>Route: {d.alias} ({d.primary_model_name || d.primary_model_id})</option>
                    ))}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </>
                )}
              </select>
            </div>
            <div className="field">
              <label>Model B (Challenger / Owned)</label>
              <select value={modelB} onChange={(e) => setModelB(e.target.value)}>
                {models.length === 0 && deployments.length === 0 ? (
                  <option value="">Register a model below</option>
                ) : (
                  <>
                    {deployments.map((d) => (
                      <option key={`dep-${d.alias}`} value={d.alias}>Route: {d.alias} ({d.primary_model_name || d.primary_model_id})</option>
                    ))}
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </>
                )}
              </select>
            </div>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label>System Prompt</label>
            <textarea rows={3} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
          </div>
          <div className="field">
            <label>User Prompt</label>
            <textarea rows={3} value={userPrompt} onChange={(e) => setUserPrompt(e.target.value)} placeholder="Enter any prompt to route through /v1/chat/completions..." />
          </div>
        </div>

        <button className="btn btn-primary" onClick={runComparison} disabled={running || models.length === 0 || !userPrompt.trim()}>
          <Play size={14} /> {running ? 'Running Proxy...' : 'Run Live Comparison'}
        </button>

        {(resA || resB) && (
          <div className="grid-2" style={{ marginTop: 18 }}>
            {[resA, resB].filter((x): x is PlaygroundResult => Boolean(x)).map((item, idx) => (
              <div key={item.traceId} className="card-subtle">
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                  <strong>{models.find((m) => m.id === item.modelId)?.name || `Model ${idx + 1}`}</strong>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--green)' }}>
                    {item.latency}ms • ${item.cost.toFixed(6)}
                  </span>
                </div>
                <JsonView value={item.content} maxHeight={180} />
                <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Trace: {item.traceId}
                  </span>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => api.reviewTrace(item.traceId, { status: 'passed' }).then(() => { onRefresh(); notify('Marked golden pass'); })}
                    >
                      <CheckCircle2 size={12} color="#15803d" /> Mark Passed
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setFixingTrace(item);
                        setFixCorrection(item.content);
                        setFixSuiteId(suites[0]?.id || '');
                      }}
                    >
                      <Flag size={12} color="#b45309" /> Flag &amp; Fix
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {fixingTrace && (
          <div className="card-subtle" style={{ marginTop: 14, borderColor: 'var(--yc-orange)' }}>
            <div className="card-title">Write Expert Correction for {fixingTrace.traceId}</div>
            <div className="field">
              <label>Expected Target Output</label>
              <textarea rows={4} value={fixCorrection} onChange={(e) => setFixCorrection(e.target.value)} />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Promote to Eval Suite</label>
                <select value={fixSuiteId} onChange={(e) => setFixSuiteId(e.target.value)}>
                  <option value="">Do not promote yet</option>
                  {suites.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', alignItems: 'flex-end', paddingBottom: 13 }}>
                <button className="btn" onClick={() => setFixingTrace(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={handleSaveInlineFix}>Save Expert Fix</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="split-layout">
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Server size={16} color="#fb651e" /> Model Registry ({models.length})
          </div>
          {models.length === 0 ? (
            <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>No models registered yet. Add one on the right.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Model / Base</th>
                    <th>Provider</th>
                    <th>Tier</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{m.name}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{m.base_model}</div>
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        {m.provider_type === 'openai_compat' ? m.endpoint_url : 'adapter-simulator'}
                      </td>
                      <td><span className="badge badge-orange">{m.tier}</span></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {m.provider_type === 'openai_compat' && (
                            <button className="btn btn-sm" onClick={() => handleTestEndpoint(m.id)} title="Ping endpoint">
                              <Wifi size={12} />
                            </button>
                          )}
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() => api.deleteModel(m.id).then(onRefresh)}
                            title="Delete model"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Register Local / External Model</div>
          <div className="field">
            <label>Provider Preset</label>
            <select value={presetId} onChange={(e) => applyPreset(e.target.value)}>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Display Name</label>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Ollama Qwen 2.5 3B" />
            </div>
            <div className="field">
              <label>Model ID (Ollama/HF/API)</label>
              <input value={newBase} onChange={(e) => setNewBase(e.target.value)} placeholder="e.g. qwen2.5:3b" />
            </div>
          </div>
          {presetId !== 'simulator' && (
            <div className="grid-2">
              <div className="field">
                <label>Endpoint Base URL</label>
                <input value={newEndpoint} onChange={(e) => setNewEndpoint(e.target.value)} />
              </div>
              <div className="field">
                <label>API Key Env Var (Optional)</label>
                <input value={newApiKeyEnv} onChange={(e) => setNewApiKeyEnv(e.target.value)} placeholder="GROQ_API_KEY" />
              </div>
            </div>
          )}
          <div className="field">
            <label>Ownership Tier</label>
            <select value={newTier} onChange={(e) => setNewTier(e.target.value as 'open_base' | 'owned_lora' | 'rented_frontier')}>
              <option value="open_base">Open-Weight Base</option>
              <option value="owned_lora">Owned LoRA / Fine-Tuned</option>
              <option value="rented_frontier">Rented Frontier Reference</option>
            </select>
          </div>
          <button className="btn btn-primary" onClick={handleRegisterModel}>
            <Plus size={14} /> Register Model
          </button>
        </div>
      </div>
    </div>
  );
}
