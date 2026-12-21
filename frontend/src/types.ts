export interface ModelItem {
  id: string;
  name: string;
  base_model: string;
  provider_type: 'simulator' | 'openai_compat';
  endpoint_url: string;
  api_key_env: string;
  tier: 'rented_frontier' | 'open_base' | 'owned_lora';
  status: 'active' | 'candidate' | 'archived';
  cost_per_1m_input: number;
  cost_per_1m_output: number;
  avg_latency_ms: number;
  elo_rating?: number;
  adapter_version: string;
  parent_model_id: string;
  notes: string;
  adapter_dataset_id?: string;
  modelfile_text?: string;
  created_at: string;
}

export interface PromptItem {
  id: string;
  workflow: string;
  version: number;
  name: string;
  system_prompt: string;
  output_schema: Record<string, string>;
  temperature: number;
  max_tokens: number;
  is_active: number;
  changelog: string;
  created_at: string;
}

export interface DeploymentItem {
  alias: string;
  workflow: string;
  primary_model_id: string;
  primary_model_name?: string;
  canary_model_id: string;
  canary_model_name?: string;
  canary_pct: number;
  fallback_model_id: string;
  fallback_model_name?: string;
  eval_suite_id: string;
  eval_suite_name?: string;
  min_pass_rate: number;
  prompt_id?: string;
  prompt_name?: string;
  prompt_version?: number;
  guardrail_mode?: string;
  updated_at: string;
}

export interface GuardrailPolicy {
  id: string;
  name: string;
  rule_type: string;
  pattern: string;
  action: string;
  enabled: number;
  hits_count: number;
  created_at: string;
}

export interface WebhookItem {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: number;
  last_status: string;
  created_at: string;
}

export interface ReplayRun {
  id: string;
  route_alias: string;
  candidate_model_id: string;
  candidate_model_name?: string;
  total_replayed: number;
  improved_count: number;
  unchanged_count: number;
  regressed_count: number;
  avg_latency_ms: number;
  details: Array<{
    trace_id: string;
    verdict: string;
    user_prompt: string;
    original_output: string;
    candidate_output: string;
    latency_ms: number;
  }>;
  created_at: string;
}

export interface ArenaMatch {
  id: string;
  workflow: string;
  prompt_text: string;
  model_a_id: string;
  model_b_id: string;
  model_a_name?: string;
  model_b_name?: string;
  output_a: string;
  output_b: string;
  winner: string;
  created_at: string;
}

export interface DeepAnalytics {
  latency_percentiles: { p50_ms: number; p95_ms: number; p99_ms: number };
  guardrail_total_hits: number;
  workflow_breakdown: Array<{
    workflow: string;
    total: number;
    failed_or_corrected: number;
    passed: number;
    actual_cost_usd: number;
    rented_equiv_usd: number;
    tokens: number;
    error_rate_pct: number;
  }>;
  failure_clusters: Array<{
    workflow: string;
    failure_category: string;
    model_id: string;
    model_name: string;
    count: number;
    unpromoted_count: number;
    sample_trace_id: string;
    sample_prompt: string;
  }>;
  suggested_eval_candidates: Array<{
    trace_id: string;
    workflow: string;
    failure_category: string;
    user_prompt: string;
    expert_correction: string;
    assistant_output: string;
  }>;
  elo_leaderboard: Array<{ id: string; name: string; tier: string; elo_rating: number; avg_latency_ms: number }>;
  audit_logs: Array<{ id: string; actor: string; action: string; resource: string; details: Record<string, unknown>; created_at: string }>;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  workflow_scope: string;
  requests_count: number;
  last_used_at: string;
  active: number;
  created_at: string;
  raw_key?: string;
}

export interface TraceItem {
  id: string;
  workflow: string;
  model_id: string;
  model_name?: string;
  model_tier?: string;
  route_alias?: string;
  fallback_used?: number;
  api_key_name?: string;
  guardrail_flags?: Array<{ rule: string; action: string; matches: number }>;
  system_prompt: string;
  user_prompt: string;
  assistant_output: string;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
  rented_equiv_cost_usd: number;
  status: 'unreviewed' | 'passed' | 'failed' | 'corrected';
  failure_category: string;
  expert_correction: string;
  expert_notes: string;
  promoted_to_eval_id: string;
  created_at: string;
}

export interface EvalAssertion {
  type: string;
  strict?: boolean;
  keys?: string[];
  key?: string;
  value?: string | number | boolean;
  text?: string;
  pattern?: string;
  limit?: number;
  types?: Record<string, string>;
  judge_model_id?: string;
  rubric?: string;
}

export interface EvalCase {
  id: string;
  suite_id: string;
  title: string;
  system_prompt: string;
  user_prompt: string;
  reference_output: string;
  assertions: EvalAssertion[];
  source_trace_id: string;
  created_at: string;
}

export interface EvalModelSummary {
  model_name?: string;
  tier?: string;
  pass_rate: number;
  passed: number;
  total: number;
  avg_latency_ms: number;
  total_cost_usd: number;
}

export interface EvalSuite {
  id: string;
  name: string;
  workflow: string;
  description: string;
  created_at: string;
  cases: EvalCase[];
  recent_runs: Array<{
    id: string;
    summary: Record<string, EvalModelSummary>;
    created_at: string;
  }>;
}

export interface EvalRunDetail {
  id: string;
  suite_id: string;
  summary: Record<string, EvalModelSummary>;
  created_at: string;
  results: Array<{
    id: string;
    case_id: string;
    case_title: string;
    user_prompt: string;
    model_id: string;
    model_name: string;
    output_text: string;
    passed: number;
    score: number;
    latency_ms: number;
    cost_usd: number;
    assertion_details: Array<{ type: string; passed: boolean; detail: string }>;
  }>;
}

export interface DatasetItem {
  id: string;
  name: string;
  workflow: string;
  sft_count: number;
  dpo_count: number;
  eval_holdout_count: number;
  quality?: {
    sft_count: number;
    dpo_count: number;
    json_valid_pct: number;
    avg_assistant_chars: number;
    workflow_distribution: Record<string, number>;
  };
  created_at: string;
  sft_preview: unknown[];
  dpo_preview: unknown[];
}

export interface DatasetDetail extends DatasetItem {
  sft_records: unknown[];
  dpo_records: unknown[];
}

export interface TrainingJob {
  id: string;
  model_id: string;
  model_name?: string;
  base_model: string;
  dataset_id: string;
  dataset_name?: string;
  sft_examples: number;
  dpo_pairs: number;
  lora_rank: number;
  epochs: number;
  final_loss: number;
  status: string;
  created_at: string;
}

export interface CatalogResponse {
  base_models: Array<{
    id: string;
    label: string;
    params: string;
    vram_qlora_gb: number;
    cost_in: number;
    cost_out: number;
    ollama_tag: string;
  }>;
  provider_presets: Array<{
    id: string;
    label: string;
    endpoint_url: string;
    api_key_env: string;
  }>;
  workflows: string[];
  templates: Array<{
    title: string;
    workflow: string;
    system_prompt: string;
    user_prompt: string;
  }>;
}

export interface OverviewResponse {
  metrics: {
    total_traces: number;
    corrected_count: number;
    failed_count: number;
    passed_count: number;
    unreviewed_count: number;
    eval_suites: number;
    eval_cases: number;
    datasets_compiled: number;
    training_jobs: number;
    deployments_count: number;
    prompts_count: number;
    owned_models: number;
    actual_cost_usd: number;
    rented_equiv_cost_usd: number;
    savings_pct: number;
  };
  workflows: string[];
  latest_eval_run: {
    id: string;
    suite_id: string;
    summary: Record<string, EvalModelSummary>;
    created_at: string;
  } | null;
}
