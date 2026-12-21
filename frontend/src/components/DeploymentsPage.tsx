import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Check,
  Copy,
  GitBranch,
  History,
  Key,
  Play,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  ApiKeyItem,
  DeploymentItem,
  EvalSuite,
  GuardrailPolicy,
  ModelItem,
  PromptItem,
  ReplayRun,
  WebhookItem,
} from '../types';

interface Props {
  deployments: DeploymentItem[];
  apiKeys: ApiKeyItem[];
  authRequired: boolean;
  models: ModelItem[];
  suites: EvalSuite[];
  prompts: PromptItem[];
  guardrails: GuardrailPolicy[];
  webhooks: WebhookItem[];
  replays: ReplayRun[];
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function DeploymentsPage({
  deployments,
  apiKeys,
  authRequired,
  models,
  suites,
  prompts,
  guardrails,
  webhooks,
  replays,
  onRefresh,
  notify,
}: Props) {
  const [subTab, setSubTab] = useState<'routes' | 'replay' | 'guardrails' | 'keys'>('routes');

  const [alias, setAlias] = useState('');
  const [workflow, setWorkflow] = useState('');
  const [primaryId, setPrimaryId] = useState('');
  const [canaryId, setCanaryId] = useState('');
  const [canaryPct, setCanaryPct] = useState(10);
  const [fallbackId, setFallbackId] = useState('');
  const [suiteId, setSuiteId] = useState('');
  const [promptId, setPromptId] = useState('');
  const [guardrailMode, setGuardrailMode] = useState('redact');
  const [minPassRate, setMinPassRate] = useState(95);

  const [promoteTargets, setPromoteTargets] = useState<Record<string, string>>({});
  const [promotingAlias, setPromotingAlias] = useState('');

  // Replay state
  const [replayAlias, setReplayAlias] = useState('');
  const [replayCandidate, setReplayCandidate] = useState('');
  const [replaying, setReplaying] = useState(false);

  // Guardrails state
  const [grdName, setGrdName] = useState('');
  const [grdType, setGrdType] = useState('regex');
  const [grdPattern, setGrdPattern] = useState('');
  const [grdAction, setGrdAction] = useState('redact');

  // Keys & Webhooks state
  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState('*');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');

  useEffect(() => {
    if (!primaryId && models.length > 0) {
      const owned = models.find((m) => m.tier === 'owned_lora') || models[0];
      setPrimaryId(owned.id);
      setReplayCandidate(owned.id);
      const rented = models.find((m) => m.tier === 'rented_frontier');
      if (rented) setFallbackId(rented.id);
    }
    if (!suiteId && suites.length > 0) {
      setSuiteId(suites[0].id);
    }
    if (!replayAlias && deployments.length > 0) {
      setReplayAlias(deployments[0].alias);
    }
  }, [models, suites, deployments, primaryId, suiteId, replayAlias]);

  const handleSaveRoute = async () => {
    if (!alias.trim() || !primaryId) return;
    try {
      await api.upsertDeployment({
        alias: alias.trim(),
        workflow: workflow.trim() || alias.trim(),
        primary_model_id: primaryId,
        canary_model_id: canaryId,
        canary_pct: canaryId ? canaryPct : 0,
        fallback_model_id: fallbackId,
        eval_suite_id: suiteId,
        prompt_id: promptId,
        guardrail_mode: guardrailMode,
        min_pass_rate: minPassRate,
      });
      setAlias('');
      setWorkflow('');
      await onRefresh();
      notify(`Saved production route "${alias.trim()}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save deployment route');
    }
  };

  const handlePromote = async (routeAlias: string) => {
    const candidate = promoteTargets[routeAlias];
    if (!candidate) return;
    setPromotingAlias(routeAlias);
    try {
      await api.promoteDeployment(routeAlias, candidate);
      await onRefresh();
      notify(`Eval Gate passed! Promoted ${candidate} to ${routeAlias}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Promotion blocked by Eval Gate');
    } finally {
      setPromotingAlias('');
    }
  };

  const handleReplay = async () => {
    if (!replayAlias || !replayCandidate) return;
    setReplaying(true);
    try {
      const res = await api.replayDeployment(replayAlias, replayCandidate, 10);
      await onRefresh();
      notify(
        `Replayed ${res.replay.total_replayed} traces: ${res.replay.improved_count} improved, ${res.replay.regressed_count} regressed`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Shadow replay failed');
    } finally {
      setReplaying(false);
    }
  };

  const handleCreateKey = async () => {
    if (!keyName.trim()) return;
    try {
      const res = await api.createApiKey({ name: keyName.trim(), workflow_scope: keyScope.trim() || '*' });
      setRevealedKey(res.key.raw_key || null);
      setKeyName('');
      await onRefresh();
      notify(`Created API key "${res.key.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create API key');
    }
  };

  const copyRawKey = () => {
    if (!revealedKey) return;
    navigator.clipboard?.writeText(revealedKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1500);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Production Gateway &amp; Governance</div>
          <h1 className="page-title">Deployments, Shadow Replay, Guardrails &amp; Keys</h1>
          <p className="page-desc">
            Manage production route aliases with Eval Gates, shadow-replay traffic before promotion, enforce PII/secret guardrails, and issue Bearer keys.
          </p>
        </div>
        <div className="pill-tabs">
          <button className={`pill-tab ${subTab === 'routes' ? 'active' : ''}`} onClick={() => setSubTab('routes')}>
            Routes ({deployments.length})
          </button>
          <button className={`pill-tab ${subTab === 'replay' ? 'active' : ''}`} onClick={() => setSubTab('replay')}>
            Shadow Replay ({replays.length})
          </button>
          <button className={`pill-tab ${subTab === 'guardrails' ? 'active' : ''}`} onClick={() => setSubTab('guardrails')}>
            Guardrails ({guardrails.length})
          </button>
          <button className={`pill-tab ${subTab === 'keys' ? 'active' : ''}`} onClick={() => setSubTab('keys')}>
            Keys &amp; Webhooks ({apiKeys.length})
          </button>
        </div>
      </div>

      {subTab === 'routes' && (
        <>
          <div className="card" style={{ marginBottom: 20, padding: deployments.length ? 0 : 20, overflow: 'hidden' }}>
            <div style={{ padding: deployments.length ? '14px 18px' : '0 0 12px', borderBottom: deployments.length ? '1px solid var(--border)' : 'none', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
              <GitBranch size={16} color="#fb651e" /> Active Production Routes ({deployments.length})
            </div>

            {deployments.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>
                No deployment aliases configured yet. Create one below.
              </p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Alias / Workflow</th>
                      <th>Primary &amp; Canary</th>
                      <th>Prompt &amp; Guardrail</th>
                      <th>Eval Gate</th>
                      <th>Promote Candidate</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {deployments.map((d) => (
                      <tr key={d.alias}>
                        <td>
                          <div className="mono" style={{ fontWeight: 700, color: 'var(--yc-orange)' }}>{d.alias}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{d.workflow}</div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{d.primary_model_name || d.primary_model_id}</div>
                          {d.canary_model_id && d.canary_pct > 0 && (
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                              Canary ({d.canary_pct}%): {d.canary_model_name || d.canary_model_id}
                            </div>
                          )}
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Fallback: {d.fallback_model_name || d.fallback_model_id || 'None'}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: 12.5 }}>
                            {d.prompt_name ? `${d.prompt_name} (v${d.prompt_version})` : 'Auto workflow prompt'}
                          </div>
                          <span className="badge badge-neutral" style={{ marginTop: 3 }}>
                            Guardrail: {d.guardrail_mode || 'redact'}
                          </span>
                        </td>
                        <td>
                          {d.eval_suite_id ? (
                            <span className="badge badge-green">
                              <ShieldCheck size={11} /> {d.eval_suite_name || d.eval_suite_id} ≥ {d.min_pass_rate}%
                            </span>
                          ) : (
                            <span className="badge badge-neutral">No Gate</span>
                          )}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <select
                              value={promoteTargets[d.alias] || ''}
                              onChange={(e) => setPromoteTargets((prev) => ({ ...prev, [d.alias]: e.target.value }))}
                              style={{ width: 165, padding: '5px 8px', fontSize: 12 }}
                            >
                              <option value="">Pick candidate...</option>
                              {models
                                .filter((m) => m.id !== d.primary_model_id)
                                .map((m) => (
                                  <option key={m.id} value={m.id}>{m.name}</option>
                                ))}
                            </select>
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={!promoteTargets[d.alias] || promotingAlias === d.alias}
                              onClick={() => handlePromote(d.alias)}
                            >
                              <ArrowUpRight size={12} /> {promotingAlias === d.alias ? 'Checking...' : 'Promote'}
                            </button>
                          </div>
                        </td>
                        <td>
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() => api.deleteDeployment(d.alias).then(onRefresh)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">Create / Update Production Route</div>
            <div className="grid-4" style={{ marginBottom: 0 }}>
              <div className="field">
                <label>Route Alias (`model` param)</label>
                <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="support-triage-prod" />
              </div>
              <div className="field">
                <label>Workflow Tag</label>
                <input value={workflow} onChange={(e) => setWorkflow(e.target.value)} placeholder="refund-triage" />
              </div>
              <div className="field">
                <label>Primary Model</label>
                <select value={primaryId} onChange={(e) => setPrimaryId(e.target.value)}>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Fallback Model</label>
                <select value={fallbackId} onChange={(e) => setFallbackId(e.target.value)}>
                  <option value="">No fallback</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid-4" style={{ marginBottom: 0 }}>
              <div className="field">
                <label>Canary Model</label>
                <select value={canaryId} onChange={(e) => setCanaryId(e.target.value)}>
                  <option value="">No canary</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Canary Traffic %</label>
                <input type="number" min={0} max={100} value={canaryPct} onChange={(e) => setCanaryPct(Number(e.target.value))} disabled={!canaryId} />
              </div>
              <div className="field">
                <label>Linked Prompt Version</label>
                <select value={promptId} onChange={(e) => setPromptId(e.target.value)}>
                  <option value="">Auto active prompt</option>
                  {prompts.map((p) => (
                    <option key={p.id} value={p.id}>{p.workflow} v{p.version} — {p.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Guardrail Mode</label>
                <select value={guardrailMode} onChange={(e) => setGuardrailMode(e.target.value)}>
                  <option value="redact">Redact PII &amp; Secrets</option>
                  <option value="monitor">Monitor Only</option>
                  <option value="block">Block Violations</option>
                  <option value="off">Off</option>
                </select>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Promotion Eval Gate Suite</label>
                <select value={suiteId} onChange={(e) => setSuiteId(e.target.value)}>
                  <option value="">No Eval Gate</option>
                  {suites.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Minimum Pass Rate (%)</label>
                <input type="number" min={0} max={100} value={minPassRate} onChange={(e) => setMinPassRate(Number(e.target.value))} />
              </div>
            </div>

            <button className="btn btn-primary" onClick={handleSaveRoute} disabled={!alias.trim() || !primaryId}>
              <Plus size={14} /> Save Production Route
            </button>
          </div>
        </>
      )}

      {subTab === 'replay' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="card">
            <div className="card-title">
              <span className="row"><History size={16} color="#fb651e" /> Shadow Replay Against Historical Production Traces</span>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Target Route / Workflow</label>
                <select value={replayAlias} onChange={(e) => setReplayAlias(e.target.value)}>
                  {deployments.map((d) => (
                    <option key={d.alias} value={d.alias}>{d.alias} ({d.workflow})</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Candidate Model to Replay</label>
                <select value={replayCandidate} onChange={(e) => setReplayCandidate(e.target.value)}>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <button className="btn btn-primary" onClick={handleReplay} disabled={replaying || !replayAlias || !replayCandidate}>
              <Play size={14} /> {replaying ? 'Replaying Traces...' : 'Run Shadow Replay (Last 10 Traces)'}
            </button>
          </div>

          {replays.map((rep) => (
            <div key={rep.id} className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong>{rep.route_alias}</strong> → <span className="mono">{rep.candidate_model_name || rep.candidate_model_id}</span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <span className="badge badge-green">{rep.improved_count} improved</span>
                  <span className="badge badge-neutral">{rep.unchanged_count} unchanged</span>
                  <span className="badge badge-red">{rep.regressed_count} regressed</span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>{rep.avg_latency_ms}ms avg</span>
                </div>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Trace</th>
                      <th>Verdict</th>
                      <th>Prompt</th>
                      <th>Candidate Output</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rep.details.map((d) => (
                      <tr key={d.trace_id}>
                        <td className="mono" style={{ fontSize: 12 }}>{d.trace_id}</td>
                        <td>
                          <span className={`badge ${d.verdict === 'improved' ? 'badge-green' : d.verdict === 'regressed' ? 'badge-red' : 'badge-neutral'}`}>
                            {d.verdict}
                          </span>
                        </td>
                        <td style={{ fontSize: 12 }}>{d.user_prompt}</td>
                        <td className="mono" style={{ fontSize: 11.5 }}>{d.candidate_output}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'guardrails' && (
        <div className="split-layout">
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Shield size={16} color="#fb651e" /> Active PII &amp; Policy Guardrails ({guardrails.length})
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Type</th>
                    <th>Action</th>
                    <th>Hits</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {guardrails.map((g) => (
                    <tr key={g.id}>
                      <td style={{ fontWeight: 600 }}>{g.name}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{g.rule_type}</td>
                      <td>
                        <span className={`badge ${g.action === 'block' ? 'badge-red' : 'badge-orange'}`}>
                          {g.action}
                        </span>
                      </td>
                      <td className="mono">{g.hits_count}</td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => api.updateGuardrail(g.id, { enabled: g.enabled ? 0 : 1 }).then(onRefresh)}
                          >
                            {g.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() => api.deleteGuardrail(g.id).then(onRefresh)}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-title">Add Custom Guardrail Policy</div>
            <div className="field">
              <label>Policy Name</label>
              <input value={grdName} onChange={(e) => setGrdName(e.target.value)} placeholder="e.g. Block Internal Project Codenames" />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Rule Type</label>
                <select value={grdType} onChange={(e) => setGrdType(e.target.value)}>
                  <option value="regex">Custom Regex</option>
                  <option value="pii_email">Email PII</option>
                  <option value="pii_ssn">SSN / Tax ID</option>
                  <option value="pii_card">Credit Card</option>
                  <option value="secret_key">API / Secret Key</option>
                </select>
              </div>
              <div className="field">
                <label>Action</label>
                <select value={grdAction} onChange={(e) => setGrdAction(e.target.value)}>
                  <option value="redact">Redact</option>
                  <option value="block">Block Request</option>
                  <option value="monitor">Monitor Only</option>
                </select>
              </div>
            </div>
            {grdType === 'regex' && (
              <div className="field">
                <label>Regex Pattern</label>
                <input value={grdPattern} onChange={(e) => setGrdPattern(e.target.value)} placeholder="e.g. (PROJECT_TITAN|CONFIDENTIAL)" />
              </div>
            )}
            <button
              className="btn btn-primary"
              onClick={() =>
                api
                  .createGuardrail({ name: grdName, rule_type: grdType, pattern: grdPattern, action: grdAction })
                  .then(() => {
                    setGrdName('');
                    setGrdPattern('');
                    onRefresh();
                    notify('Guardrail policy added');
                  })
              }
              disabled={!grdName.trim()}
            >
              <Plus size={14} /> Add Policy
            </button>
          </div>
        </div>
      )}

      {subTab === 'keys' && (
        <div className="split-layout">
          <div className="card">
            <div className="card-title">
              <span className="row"><Key size={16} color="#fb651e" /> Gateway API Keys ({apiKeys.length})</span>
              <span className={`badge ${authRequired ? 'badge-green' : 'badge-amber'}`}>
                {authRequired ? 'Auth Enforced' : 'Auth Optional'}
              </span>
            </div>

            {revealedKey && (
              <div className="card-subtle field" style={{ borderColor: 'var(--green)' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--green)', marginBottom: 6 }}>
                  Copy your new API key now — it will not be shown in full again:
                </div>
                <div className="row">
                  <input readOnly value={revealedKey} className="mono" />
                  <button className="btn btn-sm" onClick={copyRawKey}>
                    {copiedKey ? <Check size={12} color="#15803d" /> : <Copy size={12} />}
                    {copiedKey ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            <div className="grid-2" style={{ marginBottom: 12 }}>
              <div>
                <label>Key Name</label>
                <input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="billing-service-prod" />
              </div>
              <div>
                <label>Workflow Scope</label>
                <input value={keyScope} onChange={(e) => setKeyScope(e.target.value)} placeholder="* or refund-triage" />
              </div>
            </div>

            <button className="btn btn-primary" onClick={handleCreateKey} style={{ marginBottom: 16 }}>
              <Plus size={14} /> Generate `fk_live_` Key
            </button>

            {apiKeys.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Prefix</th>
                      <th>Requests</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {apiKeys.map((k) => (
                      <tr key={k.id}>
                        <td style={{ fontWeight: 600 }}>{k.name}</td>
                        <td className="mono" style={{ fontSize: 12 }}>{k.key_prefix}</td>
                        <td className="mono" style={{ fontSize: 12 }}>{k.requests_count}</td>
                        <td>
                          <button className="btn btn-sm btn-danger" onClick={() => api.deleteApiKey(k.id).then(onRefresh)}>
                            <Trash2 size={11} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">
              <span className="row"><Bell size={16} color="#fb651e" /> Alert Webhooks ({webhooks.length})</span>
            </div>
            <div className="grid-2" style={{ marginBottom: 12 }}>
              <div>
                <label>Webhook Name</label>
                <input value={whName} onChange={(e) => setWhName(e.target.value)} placeholder="Slack #ai-ops" />
              </div>
              <div>
                <label>Target URL</label>
                <input value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://hooks.slack.com/services/..." />
              </div>
            </div>
            <button
              className="btn btn-primary"
              style={{ marginBottom: 16 }}
              onClick={() =>
                api
                  .createWebhook({ name: whName, url: whUrl, events: ['eval_gate.failed', 'deployment.promoted', 'guardrail.blocked'] })
                  .then(() => {
                    setWhName('');
                    setWhUrl('');
                    onRefresh();
                    notify('Webhook saved');
                  })
              }
              disabled={!whName.trim() || !whUrl.trim()}
            >
              <Plus size={14} /> Add Webhook
            </button>

            {webhooks.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Name / URL</th>
                      <th>Last Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {webhooks.map((w) => (
                      <tr key={w.id}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{w.name}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{w.url}</div>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>{w.last_status || 'Never sent'}</td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <button className="btn btn-sm" onClick={() => api.testWebhook(w.id).then(onRefresh)}>
                              Test
                            </button>
                            <button className="btn btn-sm btn-danger" onClick={() => api.deleteWebhook(w.id).then(onRefresh)}>
                              <Trash2 size={11} />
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
        </div>
      )}
    </div>
  );
}
