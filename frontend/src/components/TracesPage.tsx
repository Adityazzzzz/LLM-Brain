import { useEffect, useState } from 'react';
import { Activity, Check, Copy, Flag, Scale, Search, ShieldAlert, ShieldCheck, Trash2, Trophy, Upload, X } from 'lucide-react';
import { api } from '../api';
import type { ArenaMatch, EvalSuite, ModelItem, TraceItem } from '../types';
import { JsonView } from './JsonView';

interface Props {
  suites: EvalSuite[];
  models: ModelItem[];
  workflows: string[];
  onUpdated: () => Promise<void>;
  notify: (msg: string) => void;
  onNavigatePlayground: () => void;
}

export function TracesPage({ suites, models, workflows, onUpdated, notify, onNavigatePlayground }: Props) {
  const [subTab, setSubTab] = useState<'traces' | 'arena'>('traces');

  const [traces, setTraces] = useState<TraceItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [workflowFilter, setWorkflowFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selected, setSelected] = useState<TraceItem | null>(null);

  const [reviewStatus, setReviewStatus] = useState<'passed' | 'failed' | 'corrected'>('corrected');
  const [failureCategory, setFailureCategory] = useState('policy_violation');
  const [expertCorrection, setExpertCorrection] = useState('');
  const [expertNotes, setExpertNotes] = useState('');
  const [promoteSuiteId, setPromoteSuiteId] = useState('');
  const [evalTitle, setEvalTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [importJsonl, setImportJsonl] = useState('');
  const [importWorkflow, setImportWorkflow] = useState('imported-logs');
  const [importModelId, setImportModelId] = useState('');
  const [importing, setImporting] = useState(false);

  // Blind A/B Arena state
  const [arenaModelA, setArenaModelA] = useState('');
  const [arenaModelB, setArenaModelB] = useState('');
  const [arenaWorkflow, setArenaWorkflow] = useState('refund-triage');
  const [arenaPrompt, setArenaPrompt] = useState('Order #A-740: Customer bought a $680 dock 8 days ago, unopened, wants a refund.');
  const [arenaSysPrompt, setArenaSysPrompt] = useState('Reply in valid JSON with keys: decision, reason_code, customer_reply.');
  const [arenaMatch, setArenaMatch] = useState<{
    workflow: string;
    prompt_text: string;
    model_a_id: string;
    model_b_id: string;
    output_a: string;
    output_b: string;
    latency_a: number;
    latency_b: number;
  } | null>(null);
  const [arenaRevealed, setArenaRevealed] = useState(false);
  const [saveAsDpo, setSaveAsDpo] = useState(true);
  const [arenaHistory, setArenaHistory] = useState<ArenaMatch[]>([]);
  const [eloBoard, setEloBoard] = useState<Array<{ id: string; name: string; tier: string; elo_rating: number }>>([]);
  const [matching, setMatching] = useState(false);

  const pickTrace = (t: TraceItem) => {
    setSelected(t);
    setReviewStatus(t.status === 'passed' ? 'passed' : t.status === 'failed' ? 'failed' : 'corrected');
    setFailureCategory(t.failure_category || 'policy_violation');
    setExpertCorrection(t.expert_correction || t.assistant_output);
    setExpertNotes(t.expert_notes || '');
    setPromoteSuiteId('');
    setEvalTitle(`Fix ${t.workflow} (${t.id})`);
  };

  const loadTraces = async () => {
    const res = await api.getTraces(statusFilter, workflowFilter, searchQuery);
    setTraces(res.traces);
    if (selected) {
      const updated = res.traces.find((t) => t.id === selected.id) || null;
      if (updated) {
        setSelected(updated);
      } else if (res.traces.length > 0) {
        pickTrace(res.traces[0]);
      } else {
        setSelected(null);
      }
    } else if (res.traces.length > 0) {
      pickTrace(res.traces[0]);
    }
  };

  const loadArena = async () => {
    const res = await api.getArena();
    setArenaHistory(res.matches);
    setEloBoard(res.leaderboard);
  };

  useEffect(() => {
    loadTraces();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, workflowFilter, searchQuery]);

  useEffect(() => {
    loadArena();
  }, []);

  useEffect(() => {
    if (!importModelId && models.length > 0) {
      setImportModelId(models[0].id);
    }
    if (!arenaModelA && models.length >= 2) {
      setArenaModelA(models[1]?.id || models[0].id);
      setArenaModelB(models[2]?.id || models[1].id);
    }
  }, [models, importModelId, arenaModelA]);

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await api.reviewTrace(selected.id, {
        status: reviewStatus,
        failure_category: reviewStatus === 'passed' ? '' : failureCategory,
        expert_correction: reviewStatus === 'corrected' ? expertCorrection : '',
        expert_notes: expertNotes,
        promote_to_suite_id: promoteSuiteId,
        eval_title: evalTitle,
      });
      notify(
        res.promoted_case_id
          ? `Saved correction & promoted eval case ${res.promoted_case_id}`
          : 'Expert review saved'
      );
      await loadTraces();
      await onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save review');
    } finally {
      setSaving(false);
    }
  };

  const handleImport = async () => {
    if (!importJsonl.trim()) return;
    setImporting(true);
    try {
      const res = await api.importTraces({
        jsonl: importJsonl,
        workflow: importWorkflow.trim() || 'imported',
        model_id: importModelId,
      });
      setShowImport(false);
      setImportJsonl('');
      await loadTraces();
      await onUpdated();
      notify(`Imported ${res.imported} traces into pipeline`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImportJsonl(String(reader.result || ''));
    reader.readAsText(file);
  };

  const handleDeleteTrace = async (id: string) => {
    try {
      await api.deleteTrace(id);
      if (selected?.id === id) setSelected(null);
      await loadTraces();
      await onUpdated();
      notify('Trace deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleStartMatch = async () => {
    if (!arenaModelA || !arenaModelB || !arenaPrompt.trim()) return;
    setMatching(true);
    setArenaRevealed(false);
    try {
      const res = await api.runArenaMatch({
        workflow: arenaWorkflow,
        model_a_id: arenaModelA,
        model_b_id: arenaModelB,
        system_prompt: arenaSysPrompt,
        user_prompt: arenaPrompt,
      });
      setArenaMatch(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Arena match failed');
    } finally {
      setMatching(false);
    }
  };

  const handleVote = async (winner: 'a' | 'b' | 'tie' | 'both_bad') => {
    if (!arenaMatch) return;
    try {
      await api.voteArena({
        ...arenaMatch,
        winner,
        save_as_dpo: saveAsDpo,
      });
      setArenaRevealed(true);
      await loadArena();
      await loadTraces();
      await onUpdated();
      notify(saveAsDpo && (winner === 'a' || winner === 'b') ? 'Elo updated & DPO preference pair saved!' : 'Elo ratings updated!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Vote failed');
    }
  };

  const statusBadge = (s: string) => {
    if (s === 'corrected') return <span className="badge badge-orange">corrected</span>;
    if (s === 'passed') return <span className="badge badge-green">passed</span>;
    if (s === 'failed') return <span className="badge badge-red">failed</span>;
    return <span className="badge badge-amber">unreviewed</span>;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Observe, Curate &amp; Grade</div>
          <h1 className="page-title">Production Traces &amp; Blind A/B Arena</h1>
          <p className="page-desc">
            Inspect gateway traces, bulk-import JSONL logs, triage failures, and run blind A/B Elo battles that generate DPO training pairs.
          </p>
        </div>
        <div className="row-wrap">
          <div className="pill-tabs">
            <button className={`pill-tab ${subTab === 'traces' ? 'active' : ''}`} onClick={() => setSubTab('traces')}>
              Trace Inspector ({traces.length})
            </button>
            <button className={`pill-tab ${subTab === 'arena' ? 'active' : ''}`} onClick={() => setSubTab('arena')}>
              Blind A/B Arena ({arenaHistory.length})
            </button>
          </div>
          {subTab === 'traces' && (
            <button className="btn btn-primary" onClick={() => setShowImport(true)}>
              <Upload size={14} /> Import JSONL
            </button>
          )}
        </div>
      </div>

      {subTab === 'arena' ? (
        <div className="split-layout">
          <div className="card">
            <div className="card-title">
              <span className="row"><Scale size={16} color="#fb651e" /> Blind Side-by-Side Battle</span>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Contender X (Hidden During Vote)</label>
                <select value={arenaModelA} onChange={(e) => setArenaModelA(e.target.value)}>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Contender Y (Hidden During Vote)</label>
                <select value={arenaModelB} onChange={(e) => setArenaModelB(e.target.value)}>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Workflow</label>
                <input value={arenaWorkflow} onChange={(e) => setArenaWorkflow(e.target.value)} />
              </div>
              <div className="field">
                <label>System Prompt</label>
                <input value={arenaSysPrompt} onChange={(e) => setArenaSysPrompt(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>Prompt to Battle</label>
              <textarea rows={3} value={arenaPrompt} onChange={(e) => setArenaPrompt(e.target.value)} />
            </div>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
              <label className="row" style={{ margin: 0, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={saveAsDpo}
                  onChange={(e) => setSaveAsDpo(e.target.checked)}
                  style={{ width: 'auto' }}
                />
                <span>Convert winning response into DPO Chosen/Rejected training pair</span>
              </label>
              <button className="btn btn-primary" onClick={handleStartMatch} disabled={matching}>
                {matching ? 'Generating...' : 'Run Blind Match'}
              </button>
            </div>

            {arenaMatch && (
              <div>
                <div className="grid-2" style={{ marginBottom: 12 }}>
                  <div className="card-subtle">
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                      <strong>{arenaRevealed ? models.find((m) => m.id === arenaMatch.model_a_id)?.name : 'Model X (Blind)'}</strong>
                      <span className="mono" style={{ fontSize: 11.5 }}>{arenaMatch.latency_a}ms</span>
                    </div>
                    <JsonView value={arenaMatch.output_a} maxHeight={160} />
                  </div>
                  <div className="card-subtle">
                    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                      <strong>{arenaRevealed ? models.find((m) => m.id === arenaMatch.model_b_id)?.name : 'Model Y (Blind)'}</strong>
                      <span className="mono" style={{ fontSize: 11.5 }}>{arenaMatch.latency_b}ms</span>
                    </div>
                    <JsonView value={arenaMatch.output_b} maxHeight={160} />
                  </div>
                </div>
                {!arenaRevealed && (
                  <div className="row-wrap" style={{ justifyContent: 'center' }}>
                    <button className="btn btn-primary" onClick={() => handleVote('a')}>X is Better</button>
                    <button className="btn btn-primary" onClick={() => handleVote('b')}>Y is Better</button>
                    <button className="btn" onClick={() => handleVote('tie')}>Tie</button>
                    <button className="btn btn-danger" onClick={() => handleVote('both_bad')}>Both Bad</button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Trophy size={16} color="#fb651e" /> Live Elo Leaderboard
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Model</th>
                    <th>Tier</th>
                    <th>Elo Rating</th>
                  </tr>
                </thead>
                <tbody>
                  {eloBoard.map((m, idx) => (
                    <tr key={m.id}>
                      <td className="mono">{idx + 1}</td>
                      <td style={{ fontWeight: 600 }}>{m.name}</td>
                      <td><span className="badge badge-neutral">{m.tier}</span></td>
                      <td className="mono" style={{ fontWeight: 700, color: 'var(--yc-orange)' }}>{m.elo_rating}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <div className="pill-tabs">
              {(['all', 'unreviewed', 'failed', 'corrected', 'passed'] as const).map((st) => (
                <button
                  key={st}
                  className={`pill-tab ${statusFilter === st ? 'active' : ''}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st.charAt(0).toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
            <div className="row-wrap">
              <div style={{ position: 'relative', width: 210 }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search prompts or IDs..."
                  style={{ paddingLeft: 32 }}
                />
              </div>
              <select value={workflowFilter} onChange={(e) => setWorkflowFilter(e.target.value)} style={{ width: 165 }}>
                <option value="all">All Workflows</option>
                {workflows.map((wf) => (
                  <option key={wf} value={wf}>{wf}</option>
                ))}
              </select>
            </div>
          </div>

          {traces.length === 0 ? (
            <div className="empty-state">
              <Activity size={26} color="#71717a" />
              <h3>No Traces Captured Yet</h3>
              <p>Run a completion in Playground, import existing JSONL logs, or send traffic to <span className="mono">/v1/chat/completions</span>.</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn" onClick={() => setShowImport(true)}>Import JSONL Logs</button>
                <button className="btn btn-primary" onClick={onNavigatePlayground}>Open Playground</button>
              </div>
            </div>
          ) : (
            <div className="split-layout">
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15 }}>
                  Captured Traces ({traces.length})
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Workflow &amp; Prompt</th>
                        <th>Model / Route</th>
                        <th>Status</th>
                        <th>Cost</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {traces.map((t) => (
                        <tr
                          key={t.id}
                          className={`clickable ${selected?.id === t.id ? 'selected-row' : ''}`}
                          onClick={() => pickTrace(t)}
                        >
                          <td>
                            <div className="row" style={{ gap: 6, marginBottom: 2 }}>
                              <span style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--yc-orange)' }}>{t.workflow}</span>
                              {t.guardrail_flags && t.guardrail_flags.length > 0 && (
                                <span className="badge badge-amber"><ShieldAlert size={10} /> PII</span>
                              )}
                            </div>
                            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 240, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {t.user_prompt}
                            </div>
                          </td>
                          <td style={{ fontSize: 12 }}>
                            <div>{t.model_name || t.model_id}</div>
                            {t.route_alias && <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>via {t.route_alias}</div>}
                          </td>
                          <td>{statusBadge(t.status)}</td>
                          <td className="mono" style={{ fontSize: 12, color: 'var(--green)' }}>
                            ${t.estimated_cost_usd.toFixed(5)}
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <button
                              className="btn btn-sm btn-danger"
                              onClick={() => handleDeleteTrace(t.id)}
                              title="Delete trace"
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                {!selected ? (
                  <p style={{ color: 'var(--text-muted)' }}>Select a trace on the left to inspect or author an expert fix.</p>
                ) : (
                  <div>
                    <div className="card-title">
                      <span>Expert Triage &amp; Correction</span>
                      {statusBadge(selected.status)}
                    </div>

                    {selected.guardrail_flags && selected.guardrail_flags.length > 0 && (
                      <div className="card-subtle field" style={{ borderColor: 'var(--amber)' }}>
                        <span className="badge badge-amber">Guardrail Triggered</span>{' '}
                        <span style={{ fontSize: 12.5 }}>
                          {selected.guardrail_flags.map((f) => `${f.rule} (${f.action})`).join(', ')}
                        </span>
                      </div>
                    )}

                    <div className="field">
                      <JsonView label={`User Prompt (${selected.workflow})`} value={selected.user_prompt} maxHeight={140} />
                    </div>

                    <div className="field">
                      <JsonView
                        label={`Model Output • ${selected.model_name || selected.model_id} (${selected.latency_ms}ms)`}
                        value={selected.assistant_output}
                        maxHeight={180}
                      />
                    </div>

                    <div className="grid-2">
                      <div className="field">
                        <label>Review Verdict</label>
                        <select
                          value={reviewStatus}
                          onChange={(e) => setReviewStatus(e.target.value as 'passed' | 'failed' | 'corrected')}
                        >
                          <option value="corrected">Corrected (Feeds SFT + DPO)</option>
                          <option value="passed">Passed (Golden SFT Example)</option>
                          <option value="failed">Failed (Flagged Only)</option>
                        </select>
                      </div>

                      <div className="field">
                        <label>Failure Category</label>
                        <select
                          value={failureCategory}
                          onChange={(e) => setFailureCategory(e.target.value)}
                          disabled={reviewStatus === 'passed'}
                        >
                          <option value="policy_violation">Policy Violation</option>
                          <option value="schema_violation">Schema / JSON Violation</option>
                          <option value="logic_error">Reasoning / Logic Error</option>
                          <option value="hallucination">Hallucination</option>
                          <option value="tone_style">Style / Voice Issue</option>
                        </select>
                      </div>
                    </div>

                    {reviewStatus === 'corrected' && (
                      <div className="field">
                        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 5 }}>
                          <label style={{ marginBottom: 0 }}>Expert Correction (Target Output)</label>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setExpertCorrection(selected.assistant_output)}
                          >
                            <Copy size={12} /> Copy Model Output
                          </button>
                        </div>
                        <textarea
                          rows={5}
                          value={expertCorrection}
                          onChange={(e) => setExpertCorrection(e.target.value)}
                        />
                      </div>
                    )}

                    <div className="field">
                      <label>Expert Notes (Domain Rule Learned)</label>
                      <input
                        value={expertNotes}
                        onChange={(e) => setExpertNotes(e.target.value)}
                        placeholder="Document the exact business rule or formatting constraint..."
                      />
                    </div>

                    <div className="card-subtle field">
                      <label style={{ color: 'var(--text)' }}>
                        <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 5, color: 'var(--yc-orange)' }} />
                        Promote to Eval Suite (Locks in Regression Protection)
                      </label>
                      <div className="grid-2" style={{ marginTop: 8 }}>
                        <select
                          value={promoteSuiteId}
                          onChange={(e) => setPromoteSuiteId(e.target.value)}
                          disabled={Boolean(selected.promoted_to_eval_id)}
                        >
                          <option value="">
                            {selected.promoted_to_eval_id
                              ? `Promoted (${selected.promoted_to_eval_id})`
                              : 'Do not promote yet'}
                          </option>
                          {suites.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}</option>
                          ))}
                        </select>
                        <input
                          value={evalTitle}
                          onChange={(e) => setEvalTitle(e.target.value)}
                          placeholder="Eval case title"
                          disabled={!promoteSuiteId || Boolean(selected.promoted_to_eval_id)}
                        />
                      </div>
                    </div>

                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
                        {reviewStatus === 'passed' ? <Check size={14} /> : <Flag size={14} />}
                        {saving ? 'Saving...' : 'Save Expert Review'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {showImport && (
        <div className="modal-backdrop" onClick={() => setShowImport(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-title">
              <span>Bulk Import Production Traces (JSON / JSONL)</span>
              <button className="btn btn-sm" onClick={() => setShowImport(false)}><X size={13} /> Close</button>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Default Workflow Tag</label>
                <input value={importWorkflow} onChange={(e) => setImportWorkflow(e.target.value)} />
              </div>
              <div className="field">
                <label>Default Model</label>
                <select value={importModelId} onChange={(e) => setImportModelId(e.target.value)}>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label>Upload `.jsonl` or `.json` file</label>
              <input type="file" accept=".jsonl,.json,.txt" onChange={(e) => handleFileUpload(e.target.files?.[0])} />
            </div>
            <div className="field">
              <label>Or paste JSONL lines (`user_prompt`, `assistant_output`, optional `expert_correction`)</label>
              <textarea
                rows={7}
                value={importJsonl}
                onChange={(e) => setImportJsonl(e.target.value)}
                placeholder={'{"workflow":"support","user_prompt":"Order $650 refund","assistant_output":"Approved","expert_correction":"{\\"decision\\":\\"escalate\\"}"}'}
              />
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setShowImport(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleImport} disabled={importing || !importJsonl.trim()}>
                <Upload size={14} /> {importing ? 'Importing...' : 'Import Traces'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
