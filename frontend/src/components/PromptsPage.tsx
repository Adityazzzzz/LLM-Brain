import { useState } from 'react';
import { CheckCircle2, FileCode2, GitCompare, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { CatalogResponse, DeploymentItem, EvalSuite, ModelItem, PromptItem } from '../types';
import { PlaygroundPage } from './PlaygroundPage';

interface Props {
  prompts: PromptItem[];
  models: ModelItem[];
  deployments: DeploymentItem[];
  suites: EvalSuite[];
  catalog: CatalogResponse | null;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function PromptsAndLabPage({
  prompts,
  models,
  deployments,
  suites,
  catalog,
  onRefresh,
  notify,
}: Props) {
  const [subTab, setSubTab] = useState<'prompts' | 'playground'>('prompts');

  const [workflow, setWorkflow] = useState('refund-triage');
  const [name, setName] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [temperature, setTemperature] = useState(0.1);
  const [changelog, setChangelog] = useState('');
  const [diffLeftId, setDiffLeftId] = useState('');
  const [diffRightId, setDiffRightId] = useState('');

  const leftPrompt = prompts.find((p) => p.id === diffLeftId) || prompts[1] || prompts[0];
  const rightPrompt = prompts.find((p) => p.id === diffRightId) || prompts[0];

  const handleCreatePrompt = async () => {
    if (!workflow.trim() || !name.trim() || !systemPrompt.trim()) return;
    try {
      const res = await api.createPrompt({
        workflow: workflow.trim(),
        name: name.trim(),
        system_prompt: systemPrompt.trim(),
        temperature,
        changelog: changelog.trim(),
        activate: true,
      });
      setName('');
      setChangelog('');
      await onRefresh();
      notify(`Created & activated ${res.prompt.workflow} v${res.prompt.version}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save prompt');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Prompt Engineering &amp; Model Lab</div>
          <h1 className="page-title">Prompt Versioning, Diffs &amp; Proxy Playground</h1>
          <p className="page-desc">
            Version system instructions &amp; JSON schemas per workflow, diff changes across versions, and test live models or Ollama endpoints side-by-side.
          </p>
        </div>
        <div className="pill-tabs">
          <button className={`pill-tab ${subTab === 'prompts' ? 'active' : ''}`} onClick={() => setSubTab('prompts')}>
            Prompt Registry ({prompts.length})
          </button>
          <button className={`pill-tab ${subTab === 'playground' ? 'active' : ''}`} onClick={() => setSubTab('playground')}>
            Playground &amp; Models ({models.length})
          </button>
        </div>
      </div>

      {subTab === 'playground' ? (
        <PlaygroundPage
          models={models}
          deployments={deployments}
          suites={suites}
          catalog={catalog}
          onRefresh={onRefresh}
          notify={notify}
          embedded
        />
      ) : (
        <>
          <div className="split-layout" style={{ marginBottom: 20 }}>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileCode2 size={16} color="#fb651e" /> Versioned System Prompts ({prompts.length})
              </div>
              {prompts.length === 0 ? (
                <p style={{ padding: 18, margin: 0, color: 'var(--text-muted)' }}>No prompt versions yet. Create one on the right.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Workflow / Name</th>
                        <th>Ver</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {prompts.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{p.name}</div>
                            <div className="mono" style={{ fontSize: 11.5, color: 'var(--yc-orange)' }}>{p.workflow}</div>
                            {p.changelog && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{p.changelog}</div>}
                          </td>
                          <td className="mono">v{p.version}</td>
                          <td>
                            {p.is_active ? (
                              <span className="badge badge-green"><CheckCircle2 size={11} /> Active</span>
                            ) : (
                              <span className="badge badge-neutral">Archived</span>
                            )}
                          </td>
                          <td>
                            <div className="row" style={{ gap: 6 }}>
                              {!p.is_active && (
                                <button
                                  className="btn btn-sm"
                                  onClick={() => api.activatePrompt(p.id).then(onRefresh).then(() => notify(`Activated v${p.version}`))}
                                >
                                  Activate
                                </button>
                              )}
                              <button
                                className="btn btn-sm"
                                onClick={() => setSystemPrompt(p.system_prompt)}
                                title="Load into editor to fork new version"
                              >
                                Fork
                              </button>
                              <button
                                className="btn btn-sm btn-danger"
                                onClick={() => api.deletePrompt(p.id).then(onRefresh)}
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
              )}
            </div>

            <div className="card">
              <div className="card-title">Publish New Prompt Version</div>
              <div className="grid-2">
                <div className="field">
                  <label>Workflow Tag</label>
                  <input value={workflow} onChange={(e) => setWorkflow(e.target.value)} placeholder="refund-triage" />
                </div>
                <div className="field">
                  <label>Version Label</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Strict Policy v3" />
                </div>
              </div>
              <div className="field">
                <label>System Prompt</label>
                <textarea rows={5} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} placeholder="You are Acme Support Triage..." />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Temperature</label>
                  <input type="number" step="0.1" min="0" max="2" value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} />
                </div>
                <div className="field">
                  <label>Changelog Note</label>
                  <input value={changelog} onChange={(e) => setChangelog(e.target.value)} placeholder="What changed in this version?" />
                </div>
              </div>
              <button className="btn btn-primary" onClick={handleCreatePrompt} disabled={!name.trim() || !systemPrompt.trim()}>
                <Plus size={14} /> Save &amp; Activate Version
              </button>
            </div>
          </div>

          {prompts.length >= 2 && leftPrompt && rightPrompt && (
            <div className="card">
              <div className="card-title">
                <span className="row"><GitCompare size={16} color="#fb651e" /> Prompt Version Diff Viewer</span>
                <div className="row" style={{ gap: 8 }}>
                  <select value={leftPrompt.id} onChange={(e) => setDiffLeftId(e.target.value)} style={{ width: 220, padding: '5px 8px', fontSize: 12 }}>
                    {prompts.map((p) => (
                      <option key={p.id} value={p.id}>{p.workflow} v{p.version} — {p.name}</option>
                    ))}
                  </select>
                  <span style={{ color: 'var(--text-muted)' }}>vs</span>
                  <select value={rightPrompt.id} onChange={(e) => setDiffRightId(e.target.value)} style={{ width: 220, padding: '5px 8px', fontSize: 12 }}>
                    {prompts.map((p) => (
                      <option key={p.id} value={p.id}>{p.workflow} v{p.version} — {p.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid-2">
                <div>
                  <label>{leftPrompt.workflow} v{leftPrompt.version} ({leftPrompt.name})</label>
                  <pre className="code-box">{leftPrompt.system_prompt}</pre>
                </div>
                <div>
                  <label>{rightPrompt.workflow} v{rightPrompt.version} ({rightPrompt.name})</label>
                  <pre className="code-box">{rightPrompt.system_prompt}</pre>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
