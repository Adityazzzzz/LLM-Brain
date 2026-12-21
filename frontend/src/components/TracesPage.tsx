import { useEffect, useState } from 'react';
import { Activity, Check, Copy, Flag, Search, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api';
import type { EvalSuite, ModelItem, TraceItem } from '../types';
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

  useEffect(() => {
    loadTraces();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, workflowFilter, searchQuery]);

  useEffect(() => {
    if (!importModelId && models.length > 0) {
      setImportModelId(models[0].id);
    }
  }, [models, importModelId]);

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
          <div className="page-eyebrow">Observe &amp; Curate</div>
          <h1 className="page-title">Production Traces &amp; Failure Triage</h1>
          <p className="page-desc">
            Inspect captured gateway calls or import historical JSONL logs, author expert corrections, and promote regressions into Eval Suites.
          </p>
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
          <button className="btn btn-primary" onClick={() => setShowImport(true)}>
            <Upload size={14} /> Import JSONL Logs
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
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
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.id}</span>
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
