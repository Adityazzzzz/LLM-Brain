import { useState } from 'react';
import type { DeepAnalytics, OverviewResponse } from '../types';

interface Props {
  overview: OverviewResponse | null;
  analytics: DeepAnalytics | null;
  activePulse: 'idle' | 'learning' | 'guardrail' | 'carry';
  onNavigate: (tab: 'deployments' | 'prompts' | 'traces' | 'evals' | 'datasets') => void;
}

export function IntelligenceBrain({ overview, analytics, activePulse, onNavigate }: Props) {
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);

  const m = overview?.metrics;
  const summaryValues = Object.values(overview?.latest_eval_run?.summary || {});
  const bestPassRate = summaryValues.length > 0 ? Math.max(...summaryValues.map((s) => s.pass_rate)) : 0;
  const flowClass = activePulse !== 'idle' ? 'neural-flow-fast' : 'neural-flow';

  const pulseColor =
    activePulse === 'guardrail'
      ? '#b45309'
      : activePulse === 'carry'
      ? '#15803d'
      : '#fb651e';

  const nodeTips: Record<string, string> = {
    traces: `${m?.total_traces ?? 0} live traces captured — click to inspect or fix`,
    guardrails: `${analytics?.guardrail_total_hits ?? 0} PII/secret redactions — click to configure`,
    prompts: `${m?.prompts_count ?? 0} prompt versions — click to edit & diff`,
    brain: `Owned Brain Mastery: ${bestPassRate}% eval pass rate across ${m?.owned_models ?? 0} checkpoints`,
    evals: `${m?.eval_cases ?? 0} eval cases — click to run benchmark matrix`,
    datasets: `${m?.datasets_compiled ?? 0} SFT/DPO datasets — click to train or synthesize`,
    deployments: `${m?.deployments_count ?? 0} live production routes — click to promote`,
  };

  return (
    <div className="brain-svg-wrap">
      <svg viewBox="0 0 640 310" width="100%" style={{ display: 'block', maxHeight: 300 }} aria-label="Interactive Neural Brain Architecture">
        <defs>
          <radialGradient id="brainCoreGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fb651e" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#fb651e" stopOpacity="0.03" />
          </radialGradient>
        </defs>

        {/* Left -> Brain Signal Pathways */}
        <path d="M 118 68 C 195 68, 215 135, 275 148" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 118 68 C 195 68, 215 135, 275 148" fill="none" stroke={pulseColor} strokeWidth="2.2" className={flowClass} />

        <path d="M 118 155 C 190 155, 215 155, 272 155" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 118 155 C 190 155, 215 155, 272 155" fill="none" stroke="#b45309" strokeWidth="2.2" className={flowClass} />

        <path d="M 118 242 C 195 242, 215 175, 275 162" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 118 242 C 195 242, 215 175, 275 162" fill="none" stroke={pulseColor} strokeWidth="2.2" className={flowClass} />

        {/* Brain -> Right Signal Pathways */}
        <path d="M 368 148 C 425 135, 445 68, 520 68" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 368 148 C 425 135, 445 68, 520 68" fill="none" stroke="#15803d" strokeWidth="2.2" className={flowClass} />

        <path d="M 370 155 C 430 155, 455 155, 520 155" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 370 155 C 430 155, 455 155, 520 155" fill="none" stroke={pulseColor} strokeWidth="2.2" className={flowClass} />

        <path d="M 368 162 C 425 175, 445 242, 520 242" fill="none" stroke="#e4e2d8" strokeWidth="2.5" />
        <path d="M 368 162 C 425 175, 445 242, 520 242" fill="none" stroke="#15803d" strokeWidth="2.2" className={flowClass} />

        {/* Center Animated Brain Core */}
        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('brain')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('datasets')}
        >
          <circle cx="320" cy="155" r="56" fill="url(#brainCoreGrad)" stroke="#fb651e" strokeWidth="1.6" strokeDasharray="4 4" />
          <circle cx="320" cy="155" r="46" fill="#ffffff" stroke="#e4e2d8" strokeWidth="1.5" />

          {/* Stylized Neural Brain SVG Paths */}
          <g className="brain-core-anim">
            <path
              d="M320 123 C305 123 295 131 294 142 C287 144 283 151 285 159 C282 166 286 175 294 177 C298 184 308 188 317 186 L317 123 Z"
              fill="rgba(251, 101, 30, 0.14)"
              stroke="#fb651e"
              strokeWidth="2"
            />
            <path
              d="M323 123 C338 123 348 131 349 142 C356 144 360 151 358 159 C361 166 357 175 349 177 C345 184 335 188 323 186 L323 123 Z"
              fill="rgba(21, 128, 61, 0.12)"
              stroke="#15803d"
              strokeWidth="2"
            />
            {/* Synapses */}
            <circle cx="305" cy="146" r="3" fill="#fb651e" />
            <circle cx="302" cy="165" r="3" fill="#fb651e" />
            <circle cx="335" cy="146" r="3" fill="#15803d" />
            <circle cx="338" cy="165" r="3" fill="#15803d" />
            <line x1="305" y1="146" x2="335" y2="146" stroke="#18181b" strokeWidth="1.2" strokeOpacity="0.4" />
            <line x1="302" y1="165" x2="338" y2="165" stroke="#18181b" strokeWidth="1.2" strokeOpacity="0.4" />
          </g>

          <text x="320" y="226" textAnchor="middle" fontSize="12" fontWeight="700" fill="#18181b">
            Owned AI Brain ({bestPassRate}%)
          </text>
        </g>

        {/* Left Nodes: Inputs */}
        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('traces')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('traces')}
        >
          <circle cx="110" cy="68" r="6" fill="#fb651e" className="node-ping" />
          <rect x="18" y="46" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="70" y="65" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">Live Traces</text>
          <text x="70" y="81" textAnchor="middle" fontSize="10.5" fill="#71717a">{m?.total_traces ?? 0} captured</text>
        </g>

        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('guardrails')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('deployments')}
        >
          <rect x="18" y="133" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="70" y="152" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">PII Guard</text>
          <text x="70" y="168" textAnchor="middle" fontSize="10.5" fill="#b45309">{analytics?.guardrail_total_hits ?? 0} shielded</text>
        </g>

        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('prompts')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('prompts')}
        >
          <rect x="18" y="220" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="70" y="239" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">Prompts</text>
          <text x="70" y="255" textAnchor="middle" fontSize="10.5" fill="#71717a">{m?.prompts_count ?? 0} versions</text>
        </g>

        {/* Right Nodes: Outputs */}
        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('evals')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('evals')}
        >
          <rect x="518" y="46" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="570" y="65" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">Eval Gates</text>
          <text x="570" y="81" textAnchor="middle" fontSize="10.5" fill="#15803d">{m?.eval_cases ?? 0} assertions</text>
        </g>

        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('datasets')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('datasets')}
        >
          <circle cx="526" cy="155" r="6" fill="#15803d" className="node-ping" />
          <rect x="518" y="133" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="570" y="152" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">SFT / DPO</text>
          <text x="570" y="168" textAnchor="middle" fontSize="10.5" fill="#fb651e">{m?.datasets_compiled ?? 0} datasets</text>
        </g>

        <g
          className="brain-node-btn"
          onMouseEnter={() => setHoveredNode('deployments')}
          onMouseLeave={() => setHoveredNode(null)}
          onClick={() => onNavigate('deployments')}
        >
          <rect x="518" y="220" width="104" height="44" rx="7" fill="#ffffff" stroke="#cfcbb8" />
          <text x="570" y="239" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#18181b">Prod Routes</text>
          <text x="570" y="255" textAnchor="middle" fontSize="10.5" fill="#15803d">{m?.deployments_count ?? 0} live</text>
        </g>
      </svg>

      <div style={{ marginTop: 8, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', minHeight: 18 }}>
        {hoveredNode
          ? nodeTips[hoveredNode]
          : 'Click any node in the neural brain to jump directly to that workflow.'}
      </div>
    </div>
  );
}
