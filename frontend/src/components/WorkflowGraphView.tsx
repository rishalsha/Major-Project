import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Globe,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  StepForward,
  X,
} from 'lucide-react';
import {
  PHASE_1_VIEWBOX,
  PHASE_2_VIEWBOX,
  WORKFLOW_EDGES,
  WORKFLOW_NODES,
  WORKFLOW_NODE_MAP,
  buildPathData,
  getPointAlongWaypoints,
  getSyncBranchProgress,
} from '../engine/workflowEngine';
import {
  Candidate,
  JobPosting,
  LiveBackgroundEvent,
  WorkflowBranchConfig,
  WorkflowEdgeDefinition,
  WorkflowNodeDefinition,
  WorkflowNodeId,
  WorkflowRunState,
} from '../types/hireiq';

interface WorkflowGraphViewProps {
  job: JobPosting;
  candidates: Candidate[];
  workflow: WorkflowRunState;
  liveBgEvents?: LiveBackgroundEvent[];
  isLiveStreaming?: boolean;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onResetWorkflow: () => void;
  onSetSpeed: (speed: 1 | 2 | 4) => void;
  onUpdateBranchConfig: (patch: Partial<WorkflowBranchConfig>) => void;
  onGoToCandidates: () => void;
  onQuickSimulateDecision: (branch: 'approve' | 'reject') => void;
}

type PhaseFilter = 'both' | 'phase1' | 'phase2';

function getEdgeStrokeColor(
  edge: WorkflowEdgeDefinition,
  status: string
): string {
  if (status === 'skipped') return '#cbd5e1';
  if (edge.branchKey === 'reject') return '#dc2626';
  if (edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no') {
    return '#d97706';
  }
  if (status === 'completed') {
    return edge.branchKey === 'approve' || edge.branchKey === 'quality_pass' || edge.branchKey === 'slot_yes'
      ? '#15803d'
      : '#1d4ed8';
  }
  return '#2563eb';
}

function getArrowPoints(
  waypoints: Array<{ x: number; y: number }>
): string {
  if (waypoints.length < 2) return '';
  const end = waypoints[waypoints.length - 1];
  const prev = waypoints[waypoints.length - 2];
  const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
  const size = 8;
  const x1 = end.x - size * Math.cos(angle - Math.PI / 6);
  const y1 = end.y - size * Math.sin(angle - Math.PI / 6);
  const x2 = end.x - size * Math.cos(angle + Math.PI / 6);
  const y2 = end.y - size * Math.sin(angle + Math.PI / 6);
  return `${end.x},${end.y} ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

function getNodePalette(node: WorkflowNodeDefinition, status: string) {
  if (status === 'skipped') {
    return {
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      titleColor: '#94a3b8',
      subtitleColor: '#94a3b8',
      barColor: '#cbd5e1',
    };
  }

  if (node.kind === 'terminal') {
    return {
      fill: status === 'idle' ? '#1e293b' : '#1e3a8a',
      stroke: status === 'running' ? '#3b82f6' : '#1e3a8a',
      titleColor: '#ffffff',
      subtitleColor: '#cbd5e1',
      barColor: '#60a5fa',
    };
  }

  if (node.kind === 'decision') {
    return {
      fill:
        status === 'paused_human'
          ? '#fef3c7'
          : status === 'running'
            ? '#fffbeb'
            : status === 'completed'
              ? '#fef3c7'
              : '#fffbeb',
      stroke:
        status === 'paused_human' || status === 'running'
          ? '#d97706'
          : status === 'completed'
            ? '#b45309'
            : '#f59e0b',
      titleColor: '#78350f',
      subtitleColor: '#92400e',
      barColor: '#d97706',
    };
  }

  if (node.kind === 'review') {
    return {
      fill: status === 'flagged' ? '#fef3c7' : status === 'completed' ? '#ecfdf5' : '#f0fdf4',
      stroke:
        status === 'flagged'
          ? '#d97706'
          : status === 'running'
            ? '#16a34a'
            : status === 'completed'
              ? '#15803d'
              : '#86efac',
      titleColor: '#14532d',
      subtitleColor: '#166534',
      barColor: status === 'flagged' ? '#d97706' : '#16a34a',
    };
  }

  if (node.kind === 'agent') {
    return {
      fill: status === 'running' ? '#eff6ff' : status === 'completed' ? '#eef2ff' : '#ffffff',
      stroke:
        status === 'running'
          ? '#2563eb'
          : status === 'completed'
            ? '#1d4ed8'
            : '#93c5fd',
      titleColor: '#0f172a',
      subtitleColor: '#475569',
      barColor: '#2563eb',
    };
  }

  if (node.kind === 'database') {
    return {
      fill: status === 'running' ? '#f1f5f9' : status === 'completed' ? '#eef2ff' : '#f8fafc',
      stroke:
        status === 'running'
          ? '#2563eb'
          : status === 'completed'
            ? '#1d4ed8'
            : '#94a3b8',
      titleColor: '#0f172a',
      subtitleColor: '#475569',
      barColor: '#2563eb',
    };
  }

  // orchestrator, process, sync, dashboard
  return {
    fill:
      status === 'running'
        ? '#eff6ff'
        : status === 'waiting_sync'
          ? '#fffbeb'
          : status === 'completed'
            ? '#f8fafc'
            : '#ffffff',
    stroke:
      status === 'running'
        ? '#2563eb'
        : status === 'waiting_sync'
          ? '#d97706'
          : status === 'completed'
            ? '#475569'
            : '#cbd5e1',
    titleColor: '#0f172a',
    subtitleColor: '#475569',
    barColor: status === 'waiting_sync' ? '#d97706' : '#2563eb',
  };
}

function StatusLabel({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    idle: { label: 'Idle', cls: 'text-slate-500' },
    waiting_sync: { label: 'Waiting for Sync', cls: 'text-amber-700 font-semibold' },
    running: { label: 'Processing', cls: 'text-blue-700 font-semibold' },
    completed: { label: 'Completed', cls: 'text-emerald-700 font-semibold' },
    paused_human: { label: 'Awaiting Recruiter', cls: 'text-amber-700 font-semibold' },
    flagged: { label: 'Flagged for Review', cls: 'text-amber-700 font-semibold' },
    skipped: { label: 'Branch Skipped', cls: 'text-slate-400' },
  };
  const info = map[status] ?? map.idle;
  return <span className={`text-xs ${info.cls}`}>{info.label}</span>;
}

export function WorkflowGraphView({
  job,
  candidates,
  workflow,
  liveBgEvents = [],
  isLiveStreaming = false,
  onTogglePlay,
  onStepForward,
  onResetWorkflow,
  onSetSpeed,
  onUpdateBranchConfig,
  onGoToCandidates,
  onQuickSimulateDecision,
}: WorkflowGraphViewProps) {
  const [phaseView, setPhaseView] = useState<PhaseFilter>('both');
  const [pinnedNodeId, setPinnedNodeId] = useState<WorkflowNodeId | null>(null);

  const syncProgress = getSyncBranchProgress(workflow);

  // Determine the currently active node for live highlight summary
  const activeRunningNode = useMemo(() => {
    const running = WORKFLOW_NODES.find(
      (n) =>
        workflow.nodes[n.id].status === 'running' ||
        workflow.nodes[n.id].status === 'paused_human'
    );
    return running ?? null;
  }, [workflow.nodes]);

  const latestLoggedNodeId = workflow.activeLog[0]?.nodeId ?? 'orchestrator';
  const selectedNodeId: WorkflowNodeId =
    pinnedNodeId ?? activeRunningNode?.id ?? latestLoggedNodeId;

  const inspectedNodeDef = WORKFLOW_NODE_MAP[selectedNodeId];
  const inspectedRuntime = workflow.nodes[selectedNodeId];

  const completedNodes = Object.values(workflow.nodes).filter(
    (n) => n.status === 'completed' || n.status === 'flagged'
  ).length;
  const flowingEdges = Object.values(workflow.edges).filter((e) => e.status === 'flowing');
  const phase1Flowing = WORKFLOW_EDGES.some(
    (e) => e.phase === 1 && workflow.edges[e.id].status === 'flowing'
  );
  const phase2Flowing = WORKFLOW_EDGES.some(
    (e) => e.phase === 2 && workflow.edges[e.id].status === 'flowing'
  );

  const renderEdge = (edge: WorkflowEdgeDefinition) => {
    const rt = workflow.edges[edge.id];
    const pathData = buildPathData(edge.waypoints);
    const strokeColor = getEdgeStrokeColor(edge, rt.status);
    const tip = getPointAlongWaypoints(edge.waypoints, rt.progress);
    const arrowPoints = getArrowPoints(edge.waypoints);
    const isActiveOrDone = rt.status === 'flowing' || rt.status === 'completed';

    return (
      <g key={edge.id} data-testid={`edge-${edge.id}`} data-progress={rt.progress}>
        {/* Progress bar outer track */}
        <path
          d={pathData}
          fill="none"
          stroke={rt.status === 'skipped' ? '#e2e8f0' : '#dbe3ee'}
          strokeWidth={rt.status === 'skipped' ? 2.5 : 6}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={rt.status === 'skipped' ? '4 4' : undefined}
        />

        {/* Animated directional progress fill (0 -> 100%) */}
        {isActiveOrDone && (
          <path
            d={pathData}
            fill="none"
            stroke={strokeColor}
            strokeWidth={6}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={100}
            strokeDasharray={`${rt.progress} 100`}
            style={{ transition: 'stroke-dasharray 140ms linear' }}
          />
        )}

        {/* Inner light highlight sheen when flowing */}
        {rt.status === 'flowing' && (
          <path
            d={pathData}
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.45}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={100}
            strokeDasharray={`${rt.progress} 100`}
            style={{ transition: 'stroke-dasharray 140ms linear' }}
          />
        )}

        {/* Leading data packet bead while propagating */}
        {rt.status === 'flowing' && rt.progress > 2 && rt.progress < 99 && (
          <g transform={`translate(${tip.x}, ${tip.y})`}>
            <circle r={6.5} fill={strokeColor} fillOpacity={0.22} />
            <circle r={4} fill={strokeColor} stroke="#ffffff" strokeWidth={1.5} />
          </g>
        )}

        {/* Directional arrowhead */}
        <polygon
          points={arrowPoints}
          fill={rt.progress >= 95 ? strokeColor : '#cbd5e1'}
        />

        {/* Branch condition label (YES / NO / PASS / FLAG / APPROVE / REJECT) */}
        {edge.label && edge.labelPos && (
          <text
            x={edge.labelPos.x}
            y={edge.labelPos.y}
            textAnchor="middle"
            className="font-mono text-[10px] font-bold select-none"
            paintOrder="stroke"
            stroke="#f8fafc"
            strokeWidth={5}
            strokeLinejoin="round"
            fill={
              rt.status === 'skipped'
                ? '#94a3b8'
                : edge.branchKey === 'reject'
                  ? '#b91c1c'
                  : edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no'
                    ? '#b45309'
                    : '#1e3a8a'
            }
          >
            {edge.label}
          </text>
        )}

        {/* Live % readout on actively flowing progress edge */}
        {rt.status === 'flowing' && rt.progress > 0 && rt.progress < 100 && (
          <g transform={`translate(${tip.x}, ${tip.y - 14})`}>
            <rect
              x={-18}
              y={-9}
              width={36}
              height={16}
              rx={4}
              fill="#0f172a"
            />
            <text
              x={0}
              y={2}
              textAnchor="middle"
              fill="#ffffff"
              className="font-mono text-[9px] font-semibold"
            >
              {rt.progress}%
            </text>
          </g>
        )}
      </g>
    );
  };

  const renderNode = (
    node: WorkflowNodeDefinition,
    overridePos?: { x: number; y: number }
  ) => {
    const x = overridePos ? overridePos.x : node.x;
    const y = overridePos ? overridePos.y : node.y;
    const rt = workflow.nodes[node.id];
    const palette = getNodePalette(node, rt.status);
    const isSelected = selectedNodeId === node.id;
    const cx = x + node.width / 2;
    const cy = y + node.height / 2;

    const handleSelect = () => setPinnedNodeId(node.id);

    // Decision diamond shape
    if (node.kind === 'decision') {
      const points = `${cx},${y} ${x + node.width},${cy} ${cx},${y + node.height} ${x},${cy}`;
      return (
        <g
          key={`${node.id}-${overridePos ? 'p2' : 'p1'}`}
          role="button"
          tabIndex={0}
          aria-label={`${node.title} — ${rt.status}`}
          onClick={handleSelect}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleSelect();
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          {isSelected && (
            <polygon
              points={`${cx},${y - 4} ${x + node.width + 5},${cy} ${cx},${y + node.height + 4} ${x - 5},${cy}`}
              fill="none"
              stroke="#2563eb"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
          )}
          <polygon
            points={points}
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth={rt.status === 'running' || rt.status === 'paused_human' ? 2.5 : 1.75}
          />
          <foreignObject x={x + 22} y={y + 14} width={node.width - 44} height={node.height - 28}>
            <div className="h-full flex flex-col items-center justify-center text-center leading-tight px-1">
              <span
                className="font-display text-[11px] font-bold"
                style={{ color: palette.titleColor }}
              >
                {node.title}
              </span>
              {rt.status === 'paused_human' && (
                <span className="mt-1 font-mono text-[9px] font-bold text-amber-800">
                  ACTION NEEDED
                </span>
              )}
              {rt.status === 'running' && (
                <span className="mt-1 font-mono text-[9px] font-semibold text-amber-800">
                  {rt.progress}%
                </span>
              )}
            </div>
          </foreignObject>
        </g>
      );
    }

    // SQLite Database Cylinder
    if (node.kind === 'database') {
      const rx = node.width / 2;
      const ry = 10;
      return (
        <g
          key={node.id}
          role="button"
          tabIndex={0}
          aria-label={`${node.title} — ${rt.status}`}
          onClick={handleSelect}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleSelect();
            }
          }}
          className="cursor-pointer focus:outline-none"
        >
          {isSelected && (
            <rect
              x={x - 4}
              y={y - 4}
              width={node.width + 8}
              height={node.height + 8}
              rx={12}
              fill="none"
              stroke="#2563eb"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
          )}
          {/* Cylinder body */}
          <path
            d={`M ${x} ${y + ry} L ${x} ${y + node.height - ry} A ${rx} ${ry} 0 0 0 ${x + node.width} ${y + node.height - ry} L ${x + node.width} ${y + ry} Z`}
            fill={palette.fill}
            stroke={palette.stroke}
            strokeWidth={rt.status === 'running' ? 2.5 : 1.75}
          />
          {/* Cylinder top ellipse */}
          <ellipse
            cx={cx}
            cy={y + ry}
            rx={rx}
            ry={ry}
            fill={rt.status === 'completed' ? '#e0e7ff' : '#e2e8f0'}
            stroke={palette.stroke}
            strokeWidth={rt.status === 'running' ? 2.5 : 1.75}
          />
          <foreignObject x={x + 10} y={y + 20} width={node.width - 20} height={node.height - 26}>
            <div className="h-full flex flex-col items-center justify-center text-center leading-tight">
              <div className="font-display text-[12px] font-bold text-slate-900">
                {node.title}
              </div>
              <div className="text-[10px] text-slate-600 mt-0.5">{node.subtitle}</div>
              {rt.status === 'running' && (
                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1.5">
                  <div
                    className="h-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${rt.progress}%` }}
                  />
                </div>
              )}
            </div>
          </foreignObject>
        </g>
      );
    }

    // Standard rectangular / capsule node
    const radius = node.kind === 'terminal' ? 32 : 10;
    const isSync = node.id === 'sync_join';

    return (
      <g
        key={node.id}
        role="button"
        tabIndex={0}
        aria-label={`${node.title} — ${rt.status}`}
        onClick={handleSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleSelect();
          }
        }}
        className="cursor-pointer focus:outline-none"
      >
        {isSelected && (
          <rect
            x={x - 4}
            y={y - 4}
            width={node.width + 8}
            height={node.height + 8}
            rx={radius + 3}
            fill="none"
            stroke="#2563eb"
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        )}
        <rect
          x={x}
          y={y}
          width={node.width}
          height={node.height}
          rx={radius}
          fill={palette.fill}
          stroke={palette.stroke}
          strokeWidth={rt.status === 'running' ? 2.5 : 1.75}
        />

        <foreignObject x={x + 10} y={y + 6} width={node.width - 20} height={node.height - 12}>
          <div className="h-full flex flex-col justify-between text-center">
            <div className="flex-1 flex flex-col items-center justify-center leading-tight">
              <div
                className="font-display text-[11.5px] font-bold tracking-tight"
                style={{ color: palette.titleColor }}
              >
                {node.title}
              </div>
              <div
                className="text-[9.5px] mt-0.5 line-clamp-2"
                style={{ color: palette.subtitleColor }}
              >
                {node.subtitle}
              </div>
            </div>

            {/* Bottom status/progress bar inside node */}
            {node.kind !== 'terminal' && (
              <div className="pt-1">
                {rt.status === 'running' && (
                  <div className="flex items-center gap-1.5">
                    <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${rt.progress}%`,
                          backgroundColor: palette.barColor,
                        }}
                      />
                    </div>
                    <span className="font-mono text-[9px] font-semibold text-blue-700 tabular-nums">
                      {rt.progress}%
                    </span>
                  </div>
                )}

                {isSync && rt.status === 'waiting_sync' && (
                  <div className="font-mono text-[9px] font-semibold text-amber-700 tabular-nums">
                    Syncing {syncProgress.ready}/{syncProgress.total} branches...
                  </div>
                )}

                {(rt.status === 'completed' || rt.status === 'flagged') && (
                  <div
                    className={`font-mono text-[9px] font-semibold ${
                      rt.status === 'flagged' ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {rt.status === 'flagged' ? 'FLAGGED · QUEUED' : 'COMPLETE · 100%'}
                  </div>
                )}
              </div>
            )}
          </div>
        </foreignObject>
      </g>
    );
  };

  const phase1Nodes = WORKFLOW_NODES.filter((n) => n.phase === 1);
  const phase1Edges = WORKFLOW_EDGES.filter((e) => e.phase === 1);
  const phase2Nodes = WORKFLOW_NODES.filter((n) => n.phase === 2);
  const phase2Edges = WORKFLOW_EDGES.filter((e) => e.phase === 2);

  const qualityGateDone =
    workflow.nodes.quality_gate.status === 'completed';

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
      {/* Header + Playback Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            LangGraph Multi-Agent Workflow
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {job.title} ·{' '}
            <span className="font-mono text-xs text-slate-700 tabular-nums">
              {completedNodes}/{WORKFLOW_NODES.length} nodes complete
            </span>
            {flowingEdges.length > 0 && (
              <>
                {' · '}
                <span className="font-mono text-xs text-blue-700 font-semibold tabular-nums">
                  {flowingEdges.length} edge{flowingEdges.length > 1 ? 's' : ''} propagating
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Play / Pause / Step / Reset */}
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1 gap-1">
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={workflow.awaitingRecruiterDecision || workflow.completed}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
            >
              {workflow.isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>{workflow.stepCount === 0 ? 'Start' : 'Resume'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onStepForward}
              disabled={workflow.awaitingRecruiterDecision || workflow.completed}
              aria-label="Step workflow forward"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:text-slate-300 rounded-md transition-colors whitespace-nowrap"
            >
              <StepForward className="h-3.5 w-3.5" />
              <span>Step</span>
            </button>

            <button
              type="button"
              onClick={onResetWorkflow}
              aria-label="Restart workflow from beginning"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Replay</span>
            </button>
          </div>

          {/* Speed Selector */}
          <div
            role="group"
            aria-label="Simulation speed"
            className="inline-flex items-center bg-slate-100 p-1 rounded-lg gap-0.5"
          >
            {([1, 2, 4] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onSetSpeed(spd)}
                className={`px-2.5 py-1.5 font-mono text-xs font-medium rounded-md transition-colors tabular-nums ${
                  workflow.speedMultiplier === spd
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          {/* Phase View Filter */}
          <div
            role="group"
            aria-label="Workflow diagram phase view"
            className="inline-flex items-center bg-slate-100 p-1 rounded-lg gap-0.5 max-w-full overflow-x-auto"
          >
            {(
              [
                { id: 'both', label: 'Full (1/2 + 2/2)' },
                { id: 'phase1', label: 'Phase 1: Prep & Eval' },
                { id: 'phase2', label: 'Phase 2: Review & Action' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPhaseView(opt.id)}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  phaseView === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Conditional Branch Toggles Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-5">
          <span className="font-semibold text-slate-700">Conditional Routing Branches:</span>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={workflow.branchConfig.verificationNeeded}
              onChange={(e) =>
                onUpdateBranchConfig({ verificationNeeded: e.target.checked })
              }
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Verification needed (Agent 3)</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={workflow.branchConfig.qualityGateFlagged}
              onChange={(e) =>
                onUpdateBranchConfig({ qualityGateFlagged: e.target.checked })
              }
              className="rounded border-slate-300 text-amber-600 focus:ring-amber-600"
            />
            <span>Fairness flag (Manual Review Queue)</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={workflow.branchConfig.slotRequiresReschedule}
              onChange={(e) =>
                onUpdateBranchConfig({ slotRequiresReschedule: e.target.checked })
              }
              className="rounded border-slate-300 text-amber-600 focus:ring-amber-600"
            />
            <span>Simulate slot reschedule loop</span>
          </label>
        </div>

        <div className="flex items-center gap-4 text-slate-500 font-mono">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1.5 rounded-full bg-blue-600 inline-block" />
            Propagating
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1.5 rounded-full bg-emerald-600 inline-block" />
            Pass / Approved
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1.5 rounded-full bg-amber-600 inline-block" />
            Flag / Retry
          </span>
        </div>
      </div>

      {/* Human-in-the-Loop Pause Action Banner */}
      {workflow.awaitingRecruiterDecision && (
        <div
          role="status"
          className="bg-amber-50 border border-amber-300 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
        >
          <div>
            <div className="font-display text-sm font-bold text-amber-950">
              Workflow Paused at Human Recruiter Decision Gate
            </div>
            <p className="text-xs text-amber-900 mt-0.5">
              All Phase 1 evaluation agents and fairness audits are complete for{' '}
              <span className="font-semibold">{candidates.length} ranked applicants</span>. Open the Candidate Studio to review explanations and click Accept (✓) or Reject (✗), or trigger a Phase 2 path directly.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGoToCandidates}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Review Ranked Candidates</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onQuickSimulateDecision('approve')}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-emerald-800 bg-white border border-emerald-300 hover:bg-emerald-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Demo Approve Path</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickSimulateDecision('reject')}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-rose-800 bg-white border border-rose-300 hover:bg-rose-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" />
              <span>Demo Reject Path</span>
            </button>
          </div>
        </div>
      )}

      {/* Completed Banner */}
      {workflow.completed && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-sm text-emerald-950">
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>
              <span className="font-semibold">End-to-End Cycle Persisted to SQLite & Dashboard</span>
              {workflow.lastDecidedCandidateName && (
                <>
                  {' · '}Decision for{' '}
                  <span className="font-semibold">{workflow.lastDecidedCandidateName}</span> (
                  {workflow.lastDecisionBranch === 'approve' ? 'Interview Invitation Sent' : 'Status Email Sent'})
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToCandidates}
            className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap self-start sm:self-auto"
          >
            Review remaining candidates →
          </button>
        </div>
      )}

      {/* Main Split: Interactive DAG Canvas + Node State Payload Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-9 space-y-5">
          {/* PHASE 1 SVG CANVAS */}
          {(phaseView === 'both' || phaseView === 'phase1') && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 bg-blue-950 text-white flex items-center justify-between gap-4">
                <h2 className="font-display text-sm font-semibold tracking-tight">
                  HireIQ Workflow (1/2): Parallel Preparation and Evaluation
                </h2>
                <span className="font-mono text-xs text-blue-200 tabular-nums whitespace-nowrap">
                  {workflow.phase1Complete
                    ? 'Phase 1 Complete'
                    : activeRunningNode?.phase === 1
                      ? `Active: ${activeRunningNode.title}`
                      : phase1Flowing
                        ? 'Propagating state...'
                        : 'Ready'}
                </span>
              </div>

              <div className="workflow-canvas-grid overflow-x-auto p-3">
                <svg
                  data-testid="workflow-phase1-svg"
                  viewBox={`0 0 ${PHASE_1_VIEWBOX.width} ${PHASE_1_VIEWBOX.height}`}
                  className="w-full min-w-[820px] h-auto block"
                  role="img"
                  aria-label="HireIQ Workflow Phase 1: Parallel Preparation and Evaluation graph"
                >
                  {/* Parallel Branch Bracket Highlight */}
                  <rect
                    x={236}
                    y={8}
                    width={416}
                    height={306}
                    rx={14}
                    fill="#eff6ff"
                    fillOpacity={0.45}
                    stroke="#bfdbfe"
                    strokeWidth={1}
                    strokeDasharray="5 4"
                  />
                  <text
                    x={448}
                    y={24}
                    className="font-mono text-[9.5px] font-semibold select-none"
                    fill="#2563eb"
                  >
                    Parallel Fan-Out (3 concurrent branches)
                  </text>

                  {/* Connector to Phase 2 Continuation Capsule */}
                  <g>
                    <path
                      d="M 248 381 L 192 381"
                      fill="none"
                      stroke={qualityGateDone ? '#1e3a8a' : '#dbe3ee'}
                      strokeWidth={6}
                      strokeLinecap="round"
                    />
                    <polygon
                      points="192,381 200,377 200,385"
                      fill={qualityGateDone ? '#1e3a8a' : '#cbd5e1'}
                    />
                    <rect
                      x={24}
                      y={349}
                      width={168}
                      height={64}
                      rx={32}
                      fill={qualityGateDone ? '#1e3a8a' : '#334155'}
                    />
                    <foreignObject x={34} y={355} width={148} height={52}>
                      <div className="h-full flex flex-col items-center justify-center text-center leading-tight text-white">
                        <span className="font-display text-[10.5px] font-bold">
                          PASS / FLAG
                        </span>
                        <span className="text-[9px] text-blue-100 mt-0.5">
                          Continues in Workflow (2/2)
                        </span>
                      </div>
                    </foreignObject>
                  </g>

                  {/* Render All Phase 1 Progress-Bar Edges */}
                  {phase1Edges.map(renderEdge)}

                  {/* Render All Phase 1 Nodes */}
                  {phase1Nodes.map((n) => renderNode(n))}
                </svg>
              </div>
            </section>
          )}

          {/* PHASE 2 SVG CANVAS */}
          {(phaseView === 'both' || phaseView === 'phase2') && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 bg-blue-950 text-white flex items-center justify-between gap-4">
                <h2 className="font-display text-sm font-semibold tracking-tight">
                  HireIQ Workflow (2/2): Decisions, Human Review, and Action
                </h2>
                <span className="font-mono text-xs text-blue-200 tabular-nums whitespace-nowrap">
                  {workflow.completed
                    ? 'Persisted to SQLite & Dashboard'
                    : workflow.awaitingRecruiterDecision
                      ? 'Paused at Recruiter Decision'
                      : activeRunningNode?.phase === 2
                        ? `Active: ${activeRunningNode.title}`
                        : phase2Flowing || workflow.phase1Complete
                          ? 'Propagating Phase 2...'
                          : 'Waiting for Phase 1'}
                </span>
              </div>

              <div className="workflow-canvas-grid overflow-x-auto p-3">
                <svg
                  data-testid="workflow-phase2-svg"
                  viewBox={`0 0 ${PHASE_2_VIEWBOX.width} ${PHASE_2_VIEWBOX.height}`}
                  className="w-full min-w-[820px] h-auto block"
                  role="img"
                  aria-label="HireIQ Workflow Phase 2: Decisions, Human Review, and Action graph"
                >
                  {/* Continuation Capsule from Workflow 1/2 -> Phase 2 Quality Gate */}
                  <g>
                    <rect
                      x={24}
                      y={32}
                      width={158}
                      height={62}
                      rx={31}
                      fill={qualityGateDone ? '#1e3a8a' : '#334155'}
                    />
                    <foreignObject x={34} y={38} width={138} height={50}>
                      <div className="h-full flex flex-col items-center justify-center text-center leading-tight text-white">
                        <span className="font-display text-[10.5px] font-bold">
                          Continued from
                        </span>
                        <span className="text-[9px] text-blue-100 mt-0.5">
                          Workflow (1/2)
                        </span>
                      </div>
                    </foreignObject>
                    <path
                      d="M 182 63 L 224 63"
                      fill="none"
                      stroke={qualityGateDone ? '#1e3a8a' : '#dbe3ee'}
                      strokeWidth={6}
                      strokeLinecap="round"
                    />
                    <polygon
                      points="224,63 216,59 216,67"
                      fill={qualityGateDone ? '#1e3a8a' : '#cbd5e1'}
                    />
                  </g>

                  {/* Render All Phase 2 Progress-Bar Edges */}
                  {phase2Edges.map(renderEdge)}

                  {/* Shared Quality Gate Reference Diamond in Phase 2 */}
                  {renderNode(WORKFLOW_NODE_MAP.quality_gate, { x: 224, y: 22 })}

                  {/* Render All Phase 2 Nodes */}
                  {phase2Nodes.map((n) => renderNode(n))}
                </svg>
              </div>
            </section>
          )}
        </div>

        {/* Right Side: Live LangGraph Shared State Inspector & Propagation Feed */}
        <aside className="xl:col-span-3 space-y-5">
          {/* Selected Node State Card */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Node State Inspector
                </span>
                <div className="flex items-center gap-2">
                  {pinnedNodeId && (
                    <button
                      type="button"
                      onClick={() => setPinnedNodeId(null)}
                      className="text-[11px] font-medium text-blue-700 hover:text-blue-900"
                    >
                      Follow active
                    </button>
                  )}
                  <StatusLabel status={inspectedRuntime.status} />
                </div>
              </div>
              <h3 className="font-display text-base font-bold text-slate-900 mt-1">
                {inspectedNodeDef.title}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{inspectedNodeDef.subtitle}</p>
            </div>

            <div className="p-5 space-y-4">
              {/* Node Progress Bar */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-600 font-medium">Execution Progress</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {inspectedRuntime.progress}%
                  </span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      inspectedRuntime.status === 'flagged' || inspectedRuntime.status === 'paused_human'
                        ? 'bg-amber-500'
                        : inspectedRuntime.status === 'completed'
                          ? 'bg-emerald-600'
                          : 'bg-blue-600'
                    }`}
                    style={{ width: `${inspectedRuntime.progress}%` }}
                  />
                </div>
              </div>

              {/* Propagated Output Summary */}
              {inspectedRuntime.outputSummary ? (
                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-1">
                    Propagated Output
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {inspectedRuntime.outputSummary}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Click any node in the graph to pin and inspect its shared LangGraph state keys and propagated payload.
                </p>
              )}

              {/* Shared State Keys / JSON Payload */}
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1.5">
                  LangGraph Shared State Payload
                </div>
                {inspectedRuntime.payload ? (
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words">
                    {JSON.stringify(inspectedRuntime.payload, null, 2)}
                  </pre>
                ) : (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] text-slate-500 space-y-1">
                    {inspectedNodeDef.stateKeys.map((key) => (
                      <div key={key}>
                        {key}: <span className="text-slate-400">pending</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Live Background Scraping Feed (Agent 3) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0" />
                <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                  Live Background Scraping (Agent 3)
                </h3>
              </div>
              {isLiveStreaming ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 shrink-0">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Live</span>
                </span>
              ) : (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                  {liveBgEvents.length > 0
                    ? `${liveBgEvents.length} events`
                    : `${candidates.filter((c) => c.verificationDetails?.sourceChecks?.length).length} checked`}
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {liveBgEvents.length > 0 ? (
                liveBgEvents.map((evt) => (
                  <div key={evt.id} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5 min-w-0 truncate">
                        <Globe className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {evt.candidateUid || 'Candidate'}
                          {evt.sourceType ? ` · ${evt.sourceType.toUpperCase()}` : ''}
                        </span>
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                          evt.eventType === 'scraping_source_started'
                            ? 'bg-blue-50 text-blue-700'
                            : evt.status === 'scraped' || evt.eventType === 'candidate_verification_completed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : evt.status === 'auth_gated'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {evt.eventType === 'scraping_source_started'
                          ? 'SCRAPING...'
                          : evt.httpStatus
                            ? `${evt.status?.toUpperCase()} (${evt.httpStatus})`
                            : evt.status?.toUpperCase() || evt.eventType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {evt.url && (
                      <div className="font-mono text-[11px] text-blue-700 truncate">
                        {evt.url}
                      </div>
                    )}
                    {evt.summary && (
                      <p className="text-slate-600 leading-relaxed">{evt.summary}</p>
                    )}
                    {evt.matchedSkills && evt.matchedSkills.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {evt.matchedSkills.map((sk) => (
                          <span
                            key={sk}
                            className="px-1.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded text-[10px] font-medium"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              ) : candidates.some((c) => c.verificationDetails?.sourceChecks?.length) ? (
                candidates.flatMap((c) =>
                  (c.verificationDetails?.sourceChecks || []).map((sc, idx) => (
                    <div key={`${c.id}-${sc.sourceType}-${idx}`} className="px-5 py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">
                          {c.anonymizedToken} · {sc.sourceType.toUpperCase()}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                            sc.status === 'scraped'
                              ? 'bg-emerald-50 text-emerald-700'
                              : sc.status === 'auth_gated'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {sc.status.toUpperCase()}
                          {sc.httpStatus ? ` (${sc.httpStatus})` : ''}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{sc.summary}</p>
                    </div>
                  ))
                )
              ) : (
                <div className="p-5 text-xs text-slate-500">
                  When resumes include GitHub, LinkedIn, or portfolio links, Agent 3 scrapes them live and streams results here.
                </div>
              )}
            </div>
          </section>

          {/* Live Data Propagation Log */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Agent Propagation Trace
              </h3>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Step {workflow.stepCount}
              </span>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {workflow.activeLog.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  Press Start to watch agents execute and propagate data across edges.
                </div>
              ) : (
                workflow.activeLog.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setPinnedNodeId(entry.nodeId)}
                    className="w-full text-left px-5 py-3 hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 truncate">
                        {entry.title}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                        T+{entry.step}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                      {entry.detail}
                    </p>
                  </button>
                ))
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
