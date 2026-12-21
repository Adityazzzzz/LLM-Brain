import type {
  ApiKeyItem,
  CatalogResponse,
  DatasetDetail,
  DatasetItem,
  DeploymentItem,
  EvalRunDetail,
  EvalSuite,
  ModelItem,
  OverviewResponse,
  TraceItem,
  TrainingJob,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getCatalog: () => request<CatalogResponse>('/api/catalog'),
  getOverview: () => request<OverviewResponse>('/api/overview'),
  resetWorkspace: (mode: 'blank' | 'demo') =>
    request<{ ok: boolean; mode: string }>('/api/workspace/reset', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  getModels: () => request<{ models: ModelItem[] }>('/api/models'),
  createModel: (payload: Partial<ModelItem>) =>
    request<{ model: ModelItem }>('/api/models', { method: 'POST', body: JSON.stringify(payload) }),
  testModel: (id: string) =>
    request<{ ok: boolean; latency_ms?: number; mode?: string }>(`/api/models/${id}/test`, { method: 'POST' }),
  deleteModel: (id: string) => request<{ deleted: boolean }>(`/api/models/${id}`, { method: 'DELETE' }),

  getDeployments: () => request<{ deployments: DeploymentItem[] }>('/api/deployments'),
  upsertDeployment: (payload: Partial<DeploymentItem>) =>
    request<{ deployment: DeploymentItem }>('/api/deployments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  promoteDeployment: (alias: string, candidateModelId: string) =>
    request<{ promoted: boolean; deployment: DeploymentItem }>(
      `/api/deployments/${encodeURIComponent(alias)}/promote`,
      { method: 'POST', body: JSON.stringify({ candidate_model_id: candidateModelId }) }
    ),
  deleteDeployment: (alias: string) =>
    request<{ deleted: boolean }>(`/api/deployments/${encodeURIComponent(alias)}`, { method: 'DELETE' }),

  getApiKeys: () => request<{ keys: ApiKeyItem[]; auth_required: boolean }>('/api/keys'),
  createApiKey: (payload: { name: string; workflow_scope: string }) =>
    request<{ key: ApiKeyItem }>('/api/keys', { method: 'POST', body: JSON.stringify(payload) }),
  deleteApiKey: (id: string) => request<{ deleted: boolean }>(`/api/keys/${id}`, { method: 'DELETE' }),

  getTraces: (status = 'all', workflow = 'all', q = '') =>
    request<{ traces: TraceItem[] }>(
      `/api/traces?status=${encodeURIComponent(status)}&workflow=${encodeURIComponent(workflow)}&q=${encodeURIComponent(q)}`
    ),
  importTraces: (payload: { jsonl: string; workflow: string; model_id: string }) =>
    request<{ imported: number }>('/api/traces/import', { method: 'POST', body: JSON.stringify(payload) }),
  deleteTrace: (id: string) => request<{ deleted: boolean }>(`/api/traces/${id}`, { method: 'DELETE' }),
  reviewTrace: (
    traceId: string,
    payload: {
      status: string;
      failure_category?: string;
      expert_correction?: string;
      expert_notes?: string;
      promote_to_suite_id?: string;
      eval_title?: string;
      assertions?: unknown[];
    }
  ) =>
    request<{ trace: TraceItem; promoted_case_id: string }>(`/api/traces/${traceId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSuites: () => request<{ suites: EvalSuite[] }>('/api/evals/suites'),
  createSuite: (payload: { name: string; workflow: string; description: string }) =>
    request<{ suite: EvalSuite }>('/api/evals/suites', { method: 'POST', body: JSON.stringify(payload) }),
  deleteSuite: (id: string) => request<{ deleted: boolean }>(`/api/evals/suites/${id}`, { method: 'DELETE' }),
  addEvalCase: (
    suiteId: string,
    payload: {
      title: string;
      system_prompt: string;
      user_prompt: string;
      reference_output: string;
      assertions: unknown[];
    }
  ) =>
    request<{ case: unknown }>(`/api/evals/suites/${suiteId}/cases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteEvalCase: (id: string) => request<{ deleted: boolean }>(`/api/evals/cases/${id}`, { method: 'DELETE' }),
  runSuite: (suiteId: string, modelIds: string[]) =>
    request<{ run_id: string; summary: Record<string, unknown> }>(`/api/evals/suites/${suiteId}/run`, {
      method: 'POST',
      body: JSON.stringify({ model_ids: modelIds }),
    }),
  getEvalRun: (runId: string) => request<EvalRunDetail>(`/api/evals/runs/${runId}`),

  getDatasets: () => request<{ datasets: DatasetItem[] }>('/api/datasets'),
  getDatasetDetail: (id: string) => request<{ dataset: DatasetDetail }>(`/api/datasets/${id}`),
  deleteDataset: (id: string) => request<{ deleted: boolean }>(`/api/datasets/${id}`, { method: 'DELETE' }),
  compileDataset: (payload: { name: string; workflow: string; exclude_eval_prompts: boolean }) =>
    request<{ dataset: DatasetItem }>('/api/datasets/compile', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getTrainingJobs: () => request<{ jobs: TrainingJob[] }>('/api/finetune/jobs'),
  trainAdapter: (payload: {
    name: string;
    base_model: string;
    dataset_id: string;
    parent_model_id?: string;
    suite_id?: string;
    lora_rank: number;
    epochs: number;
  }) =>
    request<{ model: ModelItem; job: TrainingJob; modelfile: string; eval_run: { run_id: string; summary: Record<string, unknown> } | null }>(
      '/api/finetune/train',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  deployOllama: (payload: { model_id: string; ollama_name: string; ollama_url: string }) =>
    request<{ ok: boolean; ollama_model?: string; error?: string }>('/api/finetune/deploy-ollama', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  exportFinetune: (payload: { base_model: string; dataset_id: string; lora_rank: number; epochs: number }) =>
    request<{ base_model: string; dataset_name: string; train_script: string; notebook_json: string }>(
      '/api/finetune/export',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  carryForward: (payload: {
    name: string;
    base_model: string;
    parent_model_id: string;
    suite_id: string;
    provider_type?: string;
    endpoint_url?: string;
  }) =>
    request<{ model: ModelItem; eval_run: { run_id: string; summary: Record<string, unknown> } | null }>(
      '/api/finetune/carry-forward',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  chatCompletion: (payload: {
    model: string;
    workflow: string;
    messages: Array<{ role: string; content: string }>;
  }) =>
    request<{
      id: string;
      model: string;
      choices: Array<{ message: { role: string; content: string } }>;
      usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      forgeiq: {
        trace_id: string;
        workflow: string;
        route_alias?: string;
        routed_model_id?: string;
        fallback_used?: boolean;
        latency_ms: number;
        estimated_cost_usd: number;
        rented_equiv_cost_usd: number;
      };
    }>('/v1/chat/completions', { method: 'POST', body: JSON.stringify(payload) }),
};
