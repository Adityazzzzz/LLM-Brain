import { useEffect, useState } from 'react';
import { ArrowUpRight, Database, Download, Eye, Rocket, Sparkles, Trash2, Wand2, X, Zap } from 'lucide-react';
import { api } from '../api';
import type { CatalogResponse, DatasetDetail, DatasetItem, EvalSuite, ModelItem, TrainingJob } from '../types';

interface Props {
  datasets: DatasetItem[];
  models: ModelItem[];
  suites: EvalSuite[];
  jobs: TrainingJob[];
  catalog: CatalogResponse | null;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function DatasetsPage({ datasets, models, suites, jobs, catalog, onRefresh, notify }: Props) {
  const baseModels = catalog?.base_models || [];
  const workflows = catalog?.workflows || [];

  const [dsName, setDsName] = useState('');
  const [dsWorkflow, setDsWorkflow] = useState('all');
  const [excludeEval, setExcludeEval] = useState(true);
  const [compiling, setCompiling] = useState(false);

  // Synthetic data generator state
  const [synName, setSynName] = useState('');
  const [synWorkflow, setSynWorkflow] = useState('all');
  const [synTeacher, setSynTeacher] = useState('');
  const [synCount, setSynCount] = useState(10);
  const [synthesizing, setSynthesizing] = useState(false);

  const [selectedDsId, setSelectedDsId] = useState('');
  const [trainModelName, setTrainModelName] = useState('');
  const [baseModel, setBaseModel] = useState('');
  const [customBaseModel, setCustomBaseModel] = useState('');
  const [trainSuiteId, setTrainSuiteId] = useState('');
  const [loraRank, setLoraRank] = useState(16);
  const [epochs, setEpochs] = useState(3);
  const [training, setTraining] = useState(false);

  const [carryName, setCarryName] = useState('');
  const [carryBase, setCarryBase] = useState('');
  const [carryParent, setCarryParent] = useState('');
  const [carrySuite, setCarrySuite] = useState('');
  const [carrying, setCarrying] = useState(false);

  const [exportOutput, setExportOutput] = useState<{ train_script: string; notebook_json: string; modelfile?: string; model_id?: string } | null>(null);
  const [inspectedDs, setInspectedDs] = useState<DatasetDetail | null>(null);
  const [ollamaName, setOllamaName] = useState('forgeiq-owned:latest');
  const [ollamaUrl, setOllamaUrl] = useState('http://127.0.0.1:11434');

  useEffect(() => {
    if (!baseModel && baseModels.length > 0) {
      setBaseModel(baseModels[0].id);
      setCarryBase(baseModels[Math.min(2, baseModels.length - 1)].id);
    }
  }, [baseModels, baseModel]);

  useEffect(() => {
    if (!selectedDsId && datasets.length > 0) {
      setSelectedDsId(datasets[0].id);
    }
  }, [datasets, selectedDsId]);

  useEffect(() => {
    if (!carryParent && models.length > 0) {
      const owned = models.find((m) => m.tier === 'owned_lora') || models[0];
      setCarryParent(owned.id);
    }
    if (!synTeacher && models.length > 0) {
      const teacher = models.find((m) => m.tier === 'rented_frontier') || models.find((m) => m.tier === 'owned_lora') || models[0];
      setSynTeacher(teacher.id);
    }
  }, [models, carryParent, synTeacher]);

  useEffect(() => {
    if (!carrySuite && suites.length > 0) {
      setCarrySuite(suites[0].id);
      setTrainSuiteId(suites[0].id);
    }
  }, [suites, carrySuite]);

  const effectiveBaseModel = customBaseModel.trim() || baseModel || 'Qwen/Qwen2.5-3B-Instruct';

  const handleCompile = async () => {
    setCompiling(true);
    try {
      const res = await api.compileDataset({
        name: dsName.trim() || `Dataset (${dsWorkflow})`,
        workflow: dsWorkflow,
        exclude_eval_prompts: excludeEval,
      });
      await onRefresh();
      setSelectedDsId(res.dataset.id);
      setDsName('');
      notify(`Compiled ${res.dataset.sft_count} SFT & ${res.dataset.dpo_count} DPO records`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Compile failed');
    } finally {
      setCompiling(false);
    }
  };

  const handleSynthesize = async () => {
    if (!synTeacher) return;
    setSynthesizing(true);
    try {
      const res = await api.synthesizeDataset({
        name: synName.trim() || `Synthetic Edge Pack (${synWorkflow})`,
        workflow: synWorkflow,
        teacher_model_id: synTeacher,
        count: synCount,
      });
      await onRefresh();
      setSelectedDsId(res.dataset.id);
      setSynName('');
      notify(`Synthesized ${res.dataset.sft_count} SFT & ${res.dataset.dpo_count} hard-negative DPO pairs!`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Synthesis failed');
    } finally {
      setSynthesizing(false);
    }
  };

  const handleTrainAdapter = async () => {
    const dsId = selectedDsId || datasets[0]?.id;
    if (!dsId) {
      notify('Compile or synthesize a dataset first.');
      return;
    }
    setTraining(true);
    try {
      const slug = effectiveBaseModel.split('/').pop() || 'Model';
      const res = await api.trainAdapter({
        name: trainModelName.trim() || `Owned-${slug}-v${jobs.length + 1}`,
        base_model: effectiveBaseModel,
        dataset_id: dsId,
        parent_model_id: models.find((m) => m.tier === 'open_base')?.id || '',
        suite_id: trainSuiteId,
        lora_rank: loraRank,
        epochs,
      });
      setExportOutput((prev) => ({
        train_script: prev?.train_script || '',
        notebook_json: prev?.notebook_json || '',
        modelfile: res.modelfile,
        model_id: res.model.id,
      }));
      setTrainModelName('');
      await onRefresh();
      notify(`Trained & registered "${res.model.name}" (loss: ${res.job.final_loss})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Training failed');
    } finally {
      setTraining(false);
    }
  };

  const handleExportLora = async () => {
    try {
      const res = await api.exportFinetune({
        base_model: effectiveBaseModel,
        dataset_id: selectedDsId || datasets[0]?.id || '',
        lora_rank: loraRank,
        epochs,
      });
      setExportOutput((prev) => ({ ...prev, train_script: res.train_script, notebook_json: res.notebook_json }));
      notify('Generated QLoRA script & free Colab T4 notebook');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleCarryForward = async () => {
    const targetBase = carryBase || effectiveBaseModel;
    setCarrying(true);
    try {
      const slug = targetBase.split('/').pop() || 'NextGen';
      const res = await api.carryForward({
        name: carryName.trim() || `Carried-${slug}`,
        base_model: targetBase,
        parent_model_id: carryParent,
        suite_id: carrySuite,
      });
      setCarryName('');
      await onRefresh();
      notify(`Carried intelligence onto "${res.model.name}" & ran benchmark`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Carry-forward failed');
    } finally {
      setCarrying(false);
    }
  };

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-eyebrow">Data Engine, Distillation &amp; Training</div>
          <h1 className="page-title">Datasets, Synthetic Edge-Cases &amp; Carry-Forward</h1>
          <p className="page-desc">
            Compile leak-free SFT/DPO datasets, synthesize boundary edge-cases via teacher distillation, train owned checkpoints, and upgrade base models.
          </p>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card">
          <div className="card-title">
            <span className="row"><Database size={16} color="#fb651e" /> 1. Compile SFT &amp; DPO Dataset</span>
          </div>
          <div className="field">
            <label>Dataset Name</label>
            <input
              value={dsName}
              onChange={(e) => setDsName(e.target.value)}
              placeholder="e.g. Support Policy Corrections v1"
            />
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Workflow Filter</label>
              <select value={dsWorkflow} onChange={(e) => setDsWorkflow(e.target.value)}>
                <option value="all">All Workflows</option>
                {workflows.map((wf) => (
                  <option key={wf} value={wf}>{wf}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Train / Eval Leakage Guard</label>
              <select value={excludeEval ? 'yes' : 'no'} onChange={(e) => setExcludeEval(e.target.value === 'yes')}>
                <option value="yes">Exclude Eval Prompts (Recommended)</option>
                <option value="no">Include All Reviewed Traces</option>
              </select>
            </div>
          </div>
          <button className="btn btn-primary" onClick={handleCompile} disabled={compiling}>
            <Sparkles size={14} /> {compiling ? 'Compiling...' : 'Compile SFT + DPO JSONL'}
          </button>
        </div>

        <div className="card">
          <div className="card-title">
            <span className="row"><Wand2 size={16} color="#fb651e" /> 2. Synthetic Edge-Case &amp; Distillation Engine</span>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Synthetic Pack Name</label>
              <input value={synName} onChange={(e) => setSynName(e.target.value)} placeholder="e.g. Boundary Mutations x10" />
            </div>
            <div className="field">
              <label>Seed Workflow</label>
              <select value={synWorkflow} onChange={(e) => setSynWorkflow(e.target.value)}>
                <option value="all">All Workflows</option>
                {workflows.map((wf) => (
                  <option key={wf} value={wf}>{wf}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Teacher Model (For Labels)</label>
              <select value={synTeacher} onChange={(e) => setSynTeacher(e.target.value)}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Variants to Generate</label>
              <input type="number" min={1} max={30} value={synCount} onChange={(e) => setSynCount(Number(e.target.value))} />
            </div>
          </div>
          <button className="btn btn-primary" onClick={handleSynthesize} disabled={synthesizing || !synTeacher}>
            <Wand2 size={14} /> {synthesizing ? 'Synthesizing...' : 'Generate Boundary SFT + DPO'}
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 20, padding: datasets.length ? 0 : 20, overflow: 'hidden' }}>
        <div style={{ padding: datasets.length ? '14px 18px' : '0 0 12px', borderBottom: datasets.length ? '1px solid var(--border)' : 'none', fontWeight: 700, fontSize: 15 }}>
          Compiled &amp; Synthesized Datasets ({datasets.length})
        </div>
        {datasets.length === 0 ? (
          <div className="empty-state">
            <Database size={24} color="#71717a" />
            <h3>No Datasets Yet</h3>
            <p>Compile expert corrections or run the Synthetic Edge-Case Engine above.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Workflow</th>
                  <th>SFT / DPO</th>
                  <th>Quality Audit</th>
                  <th>Holdout</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((ds) => (
                  <tr key={ds.id}>
                    <td style={{ fontWeight: 600 }}>{ds.name}</td>
                    <td><span className="badge badge-neutral">{ds.workflow}</span></td>
                    <td>
                      <span className="badge badge-green" style={{ marginRight: 5 }}>{ds.sft_count} SFT</span>
                      <span className="badge badge-orange">{ds.dpo_count} DPO</span>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {ds.quality?.json_valid_pct !== undefined
                        ? `${ds.quality.json_valid_pct}% valid JSON • ${ds.quality.avg_assistant_chars} chars avg`
                        : '—'}
                    </td>
                    <td className="mono" style={{ color: 'var(--text-muted)', fontSize: 12 }}>{ds.eval_holdout_count}</td>
                    <td>
                      <div className="row">
                        <button
                          className="btn btn-sm"
                          onClick={() => api.getDatasetDetail(ds.id).then((r) => setInspectedDs(r.dataset))}
                        >
                          <Eye size={12} /> Inspect
                        </button>
                        <a className="btn btn-sm" href={`/api/datasets/${ds.id}/download?format=sft`}>
                          <Download size={12} /> SFT
                        </a>
                        <a className="btn btn-sm" href={`/api/datasets/${ds.id}/download?format=dpo`}>
                          <Download size={12} /> DPO
                        </a>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => api.deleteDataset(ds.id).then(onRefresh)}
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

      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card">
          <div className="card-title">
            <span>3. Train Owned Checkpoint &amp; Export QLoRA</span>
            <span className="badge badge-green">Local + Colab T4</span>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Owned Checkpoint Name</label>
              <input value={trainModelName} onChange={(e) => setTrainModelName(e.target.value)} placeholder="e.g. Owned-Qwen-v2" />
            </div>
            <div className="field">
              <label>Base Model (Catalog)</label>
              <select value={baseModel} onChange={(e) => setBaseModel(e.target.value)}>
                {baseModels.map((bm) => (
                  <option key={bm.id} value={bm.id}>{bm.label} (~{bm.vram_qlora_gb}GB VRAM)</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Custom HuggingFace / Ollama ID</label>
              <input value={customBaseModel} onChange={(e) => setCustomBaseModel(e.target.value)} placeholder="Optional override..." />
            </div>
            <div className="field">
              <label>Training Dataset</label>
              <select value={selectedDsId} onChange={(e) => setSelectedDsId(e.target.value)}>
                {datasets.length === 0 ? (
                  <option value="">Compile a dataset first</option>
                ) : (
                  datasets.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.sft_count} SFT)</option>
                  ))
                )}
              </select>
            </div>
          </div>
          <div className="grid-3" style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.8fr 0.8fr', gap: 10 }}>
            <div className="field">
              <label>Verify With Eval Suite</label>
              <select value={trainSuiteId} onChange={(e) => setTrainSuiteId(e.target.value)}>
                <option value="">None</option>
                {suites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>LoRA Rank</label>
              <input type="number" value={loraRank} onChange={(e) => setLoraRank(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Epochs</label>
              <input type="number" value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} />
            </div>
          </div>

          <div className="row-wrap">
            <button className="btn btn-primary" onClick={handleTrainAdapter} disabled={training || datasets.length === 0}>
              <Zap size={14} /> {training ? 'Training...' : 'Train & Register Checkpoint'}
            </button>
            <button className="btn" onClick={handleExportLora}>Export Colab (.ipynb) &amp; Script</button>
          </div>
        </div>

        <div className="card">
          <div className="card-title">
            <span className="row"><Rocket size={16} color="#fb651e" /> 4. Carry Intelligence Forward</span>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>New Checkpoint Name</label>
              <input value={carryName} onChange={(e) => setCarryName(e.target.value)} placeholder="e.g. Owned-Qwen3-4B" />
            </div>
            <div className="field">
              <label>Target Newer Base Model</label>
              <select value={carryBase} onChange={(e) => setCarryBase(e.target.value)}>
                {baseModels.map((bm) => (
                  <option key={bm.id} value={bm.id}>{bm.label} ({bm.params})</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Inherit From Parent Model</label>
              <select value={carryParent} onChange={(e) => setCarryParent(e.target.value)}>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Auto-Verify With Eval Suite</label>
              <select value={carrySuite} onChange={(e) => setCarrySuite(e.target.value)}>
                <option value="">Skip auto-eval</option>
                {suites.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <button className="btn btn-primary" onClick={handleCarryForward} disabled={carrying || models.length === 0}>
            <ArrowUpRight size={15} /> {carrying ? 'Carrying & Benchmarking...' : 'Carry Forward & Benchmark'}
          </button>
        </div>
      </div>

      {exportOutput && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-title">
            <span>Generated Training &amp; Deployment Artifacts</span>
            <div className="row-wrap">
              {exportOutput.notebook_json && (
                <button
                  className="btn btn-sm"
                  onClick={() => downloadBlob(exportOutput.notebook_json, 'forgeiq_colab_qlora.ipynb', 'application/json')}
                >
                  <Download size={12} /> Colab (.ipynb)
                </button>
              )}
              {exportOutput.train_script && (
                <button
                  className="btn btn-sm"
                  onClick={() => downloadBlob(exportOutput.train_script, 'train_lora.py', 'text/x-python')}
                >
                  <Download size={12} /> train_lora.py
                </button>
              )}
              {exportOutput.modelfile && (
                <button
                  className="btn btn-sm"
                  onClick={() => downloadBlob(exportOutput.modelfile || '', 'Modelfile', 'text/plain')}
                >
                  <Download size={12} /> Modelfile
                </button>
              )}
            </div>
          </div>
          {exportOutput.modelfile && (
            <div style={{ marginBottom: 14 }}>
              <label>Ollama Modelfile</label>
              <pre className="code-box" style={{ maxHeight: 160 }}>{exportOutput.modelfile}</pre>
              {exportOutput.model_id && (
                <div className="row-wrap" style={{ marginTop: 10 }}>
                  <input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} style={{ width: 210 }} />
                  <input value={ollamaName} onChange={(e) => setOllamaName(e.target.value)} style={{ width: 190 }} />
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() =>
                      api
                        .deployOllama({ model_id: exportOutput.model_id!, ollama_name: ollamaName, ollama_url: ollamaUrl })
                        .then((r) => {
                          onRefresh();
                          notify(`Created local Ollama model "${r.ollama_model}"`);
                        })
                        .catch((err) => notify(err instanceof Error ? err.message : 'Ollama push failed'))
                    }
                  >
                    Push Directly to Local Ollama
                  </button>
                </div>
              )}
            </div>
          )}
          {exportOutput.train_script && (
            <div>
              <label>Unsloth QLoRA Script</label>
              <pre className="code-box" style={{ maxHeight: 220 }}>{exportOutput.train_script}</pre>
            </div>
          )}
        </div>
      )}

      {jobs.length > 0 && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 15 }}>
            Training Run History ({jobs.length})
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Checkpoint</th>
                  <th>Base Model</th>
                  <th>Dataset</th>
                  <th>Config</th>
                  <th>Final Loss</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{j.id}</td>
                    <td style={{ fontWeight: 600 }}>{j.model_name || j.model_id}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{j.base_model}</td>
                    <td>{j.dataset_name || j.dataset_id} ({j.sft_examples} SFT / {j.dpo_pairs} DPO)</td>
                    <td className="mono" style={{ fontSize: 12 }}>r={j.lora_rank}, epochs={j.epochs}</td>
                    <td><span className="badge badge-green mono">{j.final_loss}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {inspectedDs && (
        <div className="modal-backdrop" onClick={() => setInspectedDs(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-title">
              <span>{inspectedDs.name} — Compiled Records</span>
              <button className="btn btn-sm" onClick={() => setInspectedDs(null)}><X size={13} /> Close</button>
            </div>
            <div className="field">
              <label>SFT ChatML Records ({inspectedDs.sft_records.length})</label>
              <pre className="code-box" style={{ maxHeight: 220 }}>
                {JSON.stringify(inspectedDs.sft_records, null, 2)}
              </pre>
            </div>
            <div className="field">
              <label>DPO Chosen/Rejected Pairs ({inspectedDs.dpo_records.length})</label>
              <pre className="code-box" style={{ maxHeight: 220 }}>
                {JSON.stringify(inspectedDs.dpo_records, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
