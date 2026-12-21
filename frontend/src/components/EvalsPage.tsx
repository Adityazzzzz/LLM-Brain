import { useEffect, useState } from 'react';
import { CheckCircle2, FlaskConical, Play, Plus, Trash2, X, XCircle } from 'lucide-react';
import { api } from '../api';
import type { EvalAssertion, EvalRunDetail, EvalSuite, ModelItem } from '../types';
import { JsonView } from './JsonView';

interface Props {
  suites: EvalSuite[];
  models: ModelItem[];
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function EvalsPage({ suites, models, onRefresh, notify }: Props) {
  const [selectedSuiteId, setSelectedSuiteId] = useState<string>('');
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [activeRun, setActiveRun] = useState<EvalRunDetail | null>(null);
  const [inspectedCell, setInspectedCell] = useState<EvalRunDetail['results'][number] | null>(null);

  const [showNewSuite, setShowNewSuite] = useState(false);
  const [newSuiteName, setNewSuiteName] = useState('');
  const [newSuiteWorkflow, setNewSuiteWorkflow] = useState('');
  const [newSuiteDesc, setNewSuiteDesc] = useState('');

  const [showNewCase, setShowNewCase] = useState(false);
  const [caseTitle, setCaseTitle] = useState('');
  const [caseSysPrompt, setCaseSysPrompt] = useState('');
  const [casePrompt, setCasePrompt] = useState('');
  const [assertions, setAssertions] = useState<EvalAssertion[]>([{ type: 'json_valid', strict: true }]);
  const [newAssertType, setNewAssertType] = useState('exact_field');
  const [newAssertKey, setNewAssertKey] = useState('');
  const [newAssertVal, setNewAssertVal] = useState('');

  const suite = suites.find((s) => s.id === selectedSuiteId) || suites[0] || null;

  useEffect(() => {
    const validIds = new Set(models.map((m) => m.id));
    setSelectedModels((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return models.filter((m) => m.tier !== 'rented_frontier').slice(0, 4).map((m) => m.id);
    });
  }, [models]);

  useEffect(() => {
    if ((!selectedSuiteId || !suites.some((s) => s.id === selectedSuiteId)) && suites.length > 0) {
      setSelectedSuiteId(suites[0].id);
    }
  }, [suites, selectedSuiteId]);

  useEffect(() => {
    const latestRunId = suite?.recent_runs?.[0]?.id;
    if (latestRunId) {
      api.getEvalRun(latestRunId).then(setActiveRun).catch(() => setActiveRun(null));
    } else {
      setActiveRun(null);
    }
  }, [suite?.id, suite?.recent_runs]);

  const toggleModel = (id: string) => {
    setSelectedModels((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRunMatrix = async () => {
    if (!suite || selectedModels.length === 0) return;
    setRunning(true);
    try {
      const res = await api.runSuite(suite.id, selectedModels);
      const detail = await api.getEvalRun(res.run_id);
      setActiveRun(detail);
      await onRefresh();
      notify(`Eval matrix completed across ${selectedModels.length} models`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to run evals');
    } finally {
      setRunning(false);
    }
  };

  const handleCreateSuite = async () => {
    if (!newSuiteName.trim()) return;
    try {
      const res = await api.createSuite({
        name: newSuiteName,
        workflow: newSuiteWorkflow.trim() || 'custom-workflow',
        description: newSuiteDesc,
      });
      await onRefresh();
      setSelectedSuiteId(res.suite.id);
      setShowNewSuite(false);
      setNewSuiteName('');
      setNewSuiteWorkflow('');
      setNewSuiteDesc('');
      notify(`Created eval suite "${res.suite.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error creating suite');
    }
  };

  const handleDeleteSuite = async (id: string) => {
    try {
      await api.deleteSuite(id);
      if (selectedSuiteId === id) setSelectedSuiteId('');
      await onRefresh();
      notify('Eval suite deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleAddAssertionRow = () => {
    if (newAssertType === 'json_valid') {
      setAssertions((prev) => [...prev, { type: 'json_valid', strict: true }]);
    } else if (newAssertType === 'exact_field' && newAssertKey.trim()) {
      let parsedVal: string | number | boolean = newAssertVal.trim();
      if (parsedVal === 'true') parsedVal = true;
      else if (parsedVal === 'false') parsedVal = false;
      else if (parsedVal !== '' && !Number.isNaN(Number(parsedVal))) parsedVal = Number(parsedVal);
      setAssertions((prev) => [...prev, { type: 'exact_field', key: newAssertKey.trim(), value: parsedVal }]);
    } else if (newAssertType === 'json_keys' && newAssertVal.trim()) {
      setAssertions((prev) => [
        ...prev,
        { type: 'json_keys', keys: newAssertVal.split(',').map((k) => k.trim()).filter(Boolean) },
      ]);
    } else if ((newAssertType === 'must_contain' || newAssertType === 'must_not_contain') && newAssertVal.trim()) {
      setAssertions((prev) => [...prev, { type: newAssertType, text: newAssertVal.trim() }]);
    } else if (newAssertType === 'regex_match' && newAssertVal.trim()) {
      setAssertions((prev) => [...prev, { type: 'regex_match', pattern: newAssertVal.trim() }]);
    }
    setNewAssertKey('');
    setNewAssertVal('');
  };

  const handleCreateCase = async () => {
    if (!suite || !caseTitle.trim() || !casePrompt.trim()) return;
    try {
      await api.addEvalCase(suite.id, {
        title: caseTitle,
        system_prompt: caseSysPrompt,
        user_prompt: casePrompt,
        reference_output: '',
        assertions,
      });
      await onRefresh();
      setShowNewCase(false);
      setCaseTitle('');
      setCasePrompt('');
      setCaseSysPrompt('');
      setAssertions([{ type: 'json_valid', strict: true }]);
      notify('Added new eval case');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error adding case');
    }
  };

  const summaryEntries = Object.entries(activeRun?.summary || {});
  const runModelIds = summaryEntries.map(([mid]) => mid);

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Evaluate &amp; Carry Forward</div>
          <h1 className="page-title">Eval Suites &amp; Cross-Model Matrix</h1>
          <p className="page-desc">
            Benchmark raw open weights, your owned LoRA checkpoints, and newer base models side-by-side.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowNewSuite((v) => !v)}>
          <Plus size={15} /> New Eval Suite
        </button>
      </div>

      {showNewSuite && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-title">Create Workflow Eval Suite</div>
          <div className="grid-2">
            <div className="field">
              <label>Suite Name</label>
              <input value={newSuiteName} onChange={(e) => setNewSuiteName(e.target.value)} placeholder="e.g. Prior Auth Compliance" />
            </div>
            <div className="field">
              <label>Workflow Tag</label>
              <input value={newSuiteWorkflow} onChange={(e) => setNewSuiteWorkflow(e.target.value)} placeholder="e.g. medical-prior-auth" />
            </div>
          </div>
          <div className="field">
            <label>Description</label>
            <input value={newSuiteDesc} onChange={(e) => setNewSuiteDesc(e.target.value)} placeholder="Business rules and schema guarantees enforced by this suite" />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setShowNewSuite(false)}>Cancel</button>
            <button className="btn btn-primary" onClick={handleCreateSuite}>Create Suite</button>
          </div>
        </div>
      )}

      {suites.length === 0 ? (
        <div className="empty-state">
          <FlaskConical size={26} color="#71717a" />
          <h3>No Eval Suites Yet</h3>
          <p>Create your first workflow Eval Suite to test open-weight models against deterministic business rules.</p>
          <button className="btn btn-primary" onClick={() => setShowNewSuite(true)}>
            <Plus size={14} /> Create Eval Suite
          </button>
        </div>
      ) : (
        <div className="split-layout" style={{ gridTemplateColumns: '280px 1fr' }}>
          <div className="card" style={{ padding: 14 }}>
            <div className="card-title" style={{ padding: '4px 6px', marginBottom: 10 }}>
              Eval Suites ({suites.length})
            </div>
            <div className="suite-list">
              {suites.map((s) => (
                <div
                  key={s.id}
                  className={`suite-item ${suite?.id === s.id ? 'active' : ''}`}
                  onClick={() => setSelectedSuiteId(s.id)}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {s.workflow} • {s.cases.length} cases
                    </div>
                  </div>
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSuite(s.id);
                    }}
                    title="Delete suite"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            {suite && (
              <>
                <div className="card">
                  <div className="card-title">
                    <div>
                      <div>{suite.name}</div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-muted)', fontWeight: 400, marginTop: 3 }}>
                        {suite.description || `Workflow: ${suite.workflow}`}
                      </div>
                    </div>
                    <div className="row">
                      <button className="btn btn-sm" onClick={() => setShowNewCase((v) => !v)}>
                        <Plus size={13} /> Add Case
                      </button>
                      <button
                        className="btn btn-primary"
                        onClick={handleRunMatrix}
                        disabled={running || selectedModels.length === 0 || suite.cases.length === 0}
                      >
                        <Play size={14} /> {running ? 'Running Matrix...' : 'Run Eval Matrix'}
                      </button>
                    </div>
                  </div>

                  <label style={{ marginTop: 8 }}>Select Models to Benchmark ({selectedModels.length} selected)</label>
                  {models.length === 0 ? (
                    <p style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>Register at least one model in Playground first.</p>
                  ) : (
                    <div className="row-wrap">
                      {models.map((m) => {
                        const active = selectedModels.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                            onClick={() => toggleModel(m.id)}
                          >
                            {m.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {showNewCase && (
                  <div className="card">
                    <div className="card-title">Add Eval Case &amp; Deterministic Assertions</div>
                    <div className="grid-2">
                      <div className="field">
                        <label>Case Title</label>
                        <input value={caseTitle} onChange={(e) => setCaseTitle(e.target.value)} placeholder="e.g. Urgent MRI with 6w PT" />
                      </div>
                      <div className="field">
                        <label>System Prompt</label>
                        <input value={caseSysPrompt} onChange={(e) => setCaseSysPrompt(e.target.value)} placeholder="Return strict JSON with keys: ..." />
                      </div>
                    </div>
                    <div className="field">
                      <label>User Prompt</label>
                      <textarea rows={2} value={casePrompt} onChange={(e) => setCasePrompt(e.target.value)} placeholder="Input payload to test across all selected models..." />
                    </div>

                    <div className="card-subtle field">
                      <label>Assertions ({assertions.length})</label>
                      <div className="row-wrap" style={{ marginBottom: 10 }}>
                        {assertions.map((a, idx) => (
                          <span key={idx} className="badge badge-orange">
                            {a.type}
                            {a.key ? `(${a.key}=${String(a.value)})` : a.text ? `("${a.text}")` : a.keys ? `(${a.keys.join(',')})` : ''}
                            <button
                              type="button"
                              onClick={() => setAssertions((prev) => prev.filter((_, i) => i !== idx))}
                              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, marginLeft: 4 }}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="row-wrap">
                        <select value={newAssertType} onChange={(e) => setNewAssertType(e.target.value)} style={{ width: 165 }}>
                          <option value="json_valid">json_valid</option>
                          <option value="exact_field">exact_field</option>
                          <option value="json_keys">json_keys (comma)</option>
                          <option value="must_contain">must_contain</option>
                          <option value="must_not_contain">must_not_contain</option>
                          <option value="regex_match">regex_match</option>
                        </select>
                        {newAssertType === 'exact_field' && (
                          <input
                            value={newAssertKey}
                            onChange={(e) => setNewAssertKey(e.target.value)}
                            placeholder="JSON key (e.g. decision)"
                            style={{ width: 170 }}
                          />
                        )}
                        {newAssertType !== 'json_valid' && (
                          <input
                            value={newAssertVal}
                            onChange={(e) => setNewAssertVal(e.target.value)}
                            placeholder={newAssertType === 'json_keys' ? 'key1, key2, key3' : 'Expected value / substring'}
                            style={{ width: 220 }}
                          />
                        )}
                        <button type="button" className="btn btn-sm" onClick={handleAddAssertionRow}>
                          <Plus size={12} /> Add Rule
                        </button>
                      </div>
                    </div>

                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn" onClick={() => setShowNewCase(false)}>Cancel</button>
                      <button className="btn btn-primary" onClick={handleCreateCase}>Save Case</button>
                    </div>
                  </div>
                )}

                {summaryEntries.length > 0 && (
                  <div className="card">
                    <div className="card-title">
                      <span>Case × Model Pass Matrix</span>
                      <div className="row" style={{ gap: 8 }}>
                        {suite.recent_runs.length > 1 && (
                          <select
                            value={activeRun?.id || ''}
                            onChange={(e) => api.getEvalRun(e.target.value).then(setActiveRun)}
                            style={{ width: 185, padding: '4px 8px', fontSize: 12 }}
                          >
                            {suite.recent_runs.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.id} ({r.created_at.slice(11, 19)})
                              </option>
                            ))}
                          </select>
                        )}
                        <span className="badge badge-neutral mono">{activeRun?.id}</span>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 10, marginBottom: 16 }}>
                      {summaryEntries.map(([mid, s]) => (
                        <div key={mid} className="card-subtle">
                          <div style={{ fontSize: 12.5, fontWeight: 600 }}>{s.model_name || mid}</div>
                          <div
                            className="stat-value num"
                            style={{
                              fontSize: 24,
                              margin: '4px 0',
                              color: s.pass_rate >= 90 ? 'var(--green)' : s.pass_rate >= 60 ? 'var(--amber)' : 'var(--red)',
                            }}
                          >
                            {s.pass_rate}%
                          </div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {s.passed}/{s.total} passed • {s.avg_latency_ms}ms
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Eval Case</th>
                            {runModelIds.map((mid) => (
                              <th key={mid}>{activeRun?.summary[mid]?.model_name || mid}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {suite.cases.map((c) => (
                            <tr key={c.id}>
                              <td style={{ fontWeight: 600, maxWidth: 230 }}>{c.title}</td>
                              {runModelIds.map((mid) => {
                                const cell = activeRun?.results.find(
                                  (r) => r.case_id === c.id && r.model_id === mid
                                );
                                if (!cell) return <td key={mid}>—</td>;
                                return (
                                  <td key={mid}>
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      onClick={() => setInspectedCell(cell)}
                                      style={{ width: '100%', justifyContent: 'space-between' }}
                                    >
                                      {cell.passed ? (
                                        <span className="badge badge-green"><CheckCircle2 size={11} /> PASS</span>
                                      ) : (
                                        <span className="badge badge-red"><XCircle size={11} /> FAIL</span>
                                      )}
                                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                        {cell.latency_ms}ms
                                      </span>
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                  <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15 }}>
                    Suite Cases ({suite.cases.length})
                  </div>
                  {suite.cases.length === 0 ? (
                    <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)', fontSize: 13 }}>
                      No cases in this suite yet. Click <strong>Add Case</strong> above or promote a failed trace.
                    </p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Title</th>
                            <th>Prompt</th>
                            <th>Assertions</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {suite.cases.map((c) => (
                            <tr key={c.id}>
                              <td style={{ fontWeight: 600 }}>{c.title}</td>
                              <td style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{c.user_prompt}</td>
                              <td>
                                <div className="row-wrap">
                                  {c.assertions.map((a, idx) => (
                                    <span key={idx} className="badge badge-neutral">
                                      {a.type}{a.key ? `(${a.key}=${String(a.value)})` : ''}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td>
                                <button
                                  className="btn btn-sm btn-danger"
                                  onClick={() => api.deleteEvalCase(c.id).then(onRefresh)}
                                  title="Delete case"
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
              </>
            )}
          </div>
        </div>
      )}

      {inspectedCell && (
        <div className="modal-backdrop" onClick={() => setInspectedCell(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-title">
              <span>{inspectedCell.case_title} — {inspectedCell.model_name}</span>
              <button className="btn btn-sm" onClick={() => setInspectedCell(null)}>
                <X size={13} /> Close
              </button>
            </div>
            <div className="field">
              <JsonView label="Prompt" value={inspectedCell.user_prompt} maxHeight={120} />
            </div>
            <div className="field">
              <JsonView label="Model Output" value={inspectedCell.output_text} maxHeight={200} />
            </div>
            <div>
              <label>Assertion Breakdown</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {inspectedCell.assertion_details.map((d, idx) => (
                  <div key={idx} className="card-subtle row" style={{ justifyContent: 'space-between' }}>
                    <span className="mono" style={{ fontSize: 12 }}>{d.type}: {d.detail}</span>
                    {d.passed ? (
                      <span className="badge badge-green">PASS</span>
                    ) : (
                      <span className="badge badge-red">FAIL</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
