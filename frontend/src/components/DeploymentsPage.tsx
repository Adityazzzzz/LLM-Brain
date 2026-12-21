import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Copy, GitBranch, Key, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { ApiKeyItem, DeploymentItem, EvalSuite, ModelItem } from '../types';

interface Props {
  deployments: DeploymentItem[];
  apiKeys: ApiKeyItem[];
  authRequired: boolean;
  models: ModelItem[];
  suites: EvalSuite[];
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function DeploymentsPage({
  deployments,
  apiKeys,
  authRequired,
  models,
  suites,
  onRefresh,
  notify,
}: Props) {
  const [alias, setAlias] = useState('');
  const [workflow, setWorkflow] = useState('');
  const [primaryId, setPrimaryId] = useState('');
  const [canaryId, setCanaryId] = useState('');
  const [canaryPct, setCanaryPct] = useState(10);
  const [fallbackId, setFallbackId] = useState('');
  const [suiteId, setSuiteId] = useState('');
  const [minPassRate, setMinPassRate] = useState(95);

  const [promoteTargets, setPromoteTargets] = useState<Record<string, string>>({});
  const [promotingAlias, setPromotingAlias] = useState('');

  const [keyName, setKeyName] = useState('');
  const [keyScope, setKeyScope] = useState('*');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  useEffect(() => {
    if (!primaryId && models.length > 0) {
      const owned = models.find((m) => m.tier === 'owned_lora') || models[0];
      setPrimaryId(owned.id);
      const rented = models.find((m) => m.tier === 'rented_frontier');
      if (rented) setFallbackId(rented.id);
    }
    if (!suiteId && suites.length > 0) {
      setSuiteId(suites[0].id);
    }
  }, [models, suites, primaryId, suiteId]);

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
          <div className="page-eyebrow">Production Routing &amp; Security</div>
          <h1 className="page-title">Deployment Aliases, Eval Gates &amp; API Keys</h1>
          <p className="page-desc">
            Point production apps at stable route aliases (with canary splits, automatic frontier fallback, and Eval Suite promotion gates) instead of hardcoding model IDs.
          </p>
        </div>
        <span className={`badge ${authRequired ? 'badge-green' : 'badge-amber'}`}>
          {authRequired ? 'Gateway Auth Enforced (FORGEIQ_REQUIRE_AUTH=1)' : 'Gateway Auth Optional (Dev Mode)'}
        </span>
      </div>

      <div className="card" style={{ marginBottom: 20, padding: deployments.length ? 0 : 20, overflow: 'hidden' }}>
        <div style={{ padding: deployments.length ? '14px 18px' : '0 0 12px', borderBottom: deployments.length ? '1px solid var(--border)' : 'none', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
          <GitBranch size={16} color="#fb651e" /> Active Production Routes ({deployments.length})
        </div>

        {deployments.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>
            No deployment aliases configured yet. Create one below so your app can pass <span className="mono">model="your-route-alias"</span>.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Route Alias / Workflow</th>
                  <th>Primary &amp; Canary</th>
                  <th>Fallback</th>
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
                    </td>
                    <td style={{ fontSize: 12.5 }}>{d.fallback_model_name || d.fallback_model_id || 'None'}</td>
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
                          style={{ width: 170, padding: '5px 8px', fontSize: 12 }}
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

      <div className="split-layout">
        <div className="card">
          <div className="card-title">Create / Update Production Route</div>
          <div className="grid-2">
            <div className="field">
              <label>Route Alias (`model` param in SDK)</label>
              <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="e.g. support-triage-prod" />
            </div>
            <div className="field">
              <label>Workflow Tag</label>
              <input value={workflow} onChange={(e) => setWorkflow(e.target.value)} placeholder="e.g. refund-triage" />
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Primary Model</label>
              <select value={primaryId} onChange={(e) => setPrimaryId(e.target.value)}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Fallback Model (On Upstream Error)</label>
              <select value={fallbackId} onChange={(e) => setFallbackId(e.target.value)}>
                <option value="">No fallback</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>Canary Model (Optional Shadow Split)</label>
              <select value={canaryId} onChange={(e) => setCanaryId(e.target.value)}>
                <option value="">No canary</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Canary Traffic %</label>
              <input
                type="number"
                min={0}
                max={100}
                value={canaryPct}
                onChange={(e) => setCanaryPct(Number(e.target.value))}
                disabled={!canaryId}
              />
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
              <input
                type="number"
                min={0}
                max={100}
                value={minPassRate}
                onChange={(e) => setMinPassRate(Number(e.target.value))}
              />
            </div>
          </div>

          <button className="btn btn-primary" onClick={handleSaveRoute} disabled={!alias.trim() || !primaryId}>
            <Plus size={14} /> Save Production Route
          </button>
        </div>

        <div className="card">
          <div className="card-title">
            <span className="row"><Key size={16} color="#fb651e" /> Gateway API Keys ({apiKeys.length})</span>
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
              <input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="e.g. billing-service-prod" />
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
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => api.deleteApiKey(k.id).then(onRefresh)}
                        >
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
      </div>
    </div>
  );
}
