import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Globe,
  Loader2,
  MousePointerClick,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import {
  UNIFIED_VIEWBOX,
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
  canStartRun?: boolean;
  isStartingRun?: boolean;
  startError?: string | null;
  onStartRun?: () => void;
  onGoToCandidates: () => void;
}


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
  canStartRun = false,
  isStartingRun = false,
  startError = null,
  onStartRun,
  onGoToCandidates,
}: WorkflowGraphViewProps) {
  const [pinnedNodeId, setPinnedNodeId] = useState<WorkflowNodeId | null>(null);
  const [showStartHint, setShowStartHint] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const lastAutoPoppedJobRef = useRef<string | null>(null);

  useEffect(() => {
    setShowStartHint(false);
    if (!canStartRun || isStartingRun || isLiveStreaming) return;
    const timer = window.setTimeout(() => {
      setShowStartHint(true);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [canStartRun, isStartingRun, isLiveStreaming, job.id]);

  // Automatically pop up the review modal when the workflow pauses for Manual / Human Recruiter review
  useEffect(() => {
    if (!workflow.awaitingRecruiterDecision) {
      setReviewModalOpen(false);
      if (lastAutoPoppedJobRef.current === job.id) {
        lastAutoPoppedJobRef.current = null;
      }
      return;
    }
    if (canStartRun || isStartingRun || isLiveStreaming) return;
    if (lastAutoPoppedJobRef.current !== job.id) {
      lastAutoPoppedJobRef.current = job.id;
      setReviewModalOpen(true);
    }
  }, [workflow.awaitingRecruiterDecision, canStartRun, isStartingRun, isLiveStreaming, job.id]);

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
  const anyFlowing = flowingEdges.length > 0;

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

    const isReviewNode =
      node.id === 'manual_review_queue' ||
      node.id === 'human_recruiter_review' ||
      node.id === 'recruiter_decision';

    const handleSelect = () => {
      setPinnedNodeId(node.id);
      if (
        isReviewNode &&
        (workflow.awaitingRecruiterDecision || rt.status === 'flagged' || rt.status === 'paused_human')
      ) {
        setReviewModalOpen(true);
      }
    };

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
    const isClickableStart = node.id === 'start_ui' && canStartRun && !isStartingRun;

    const handleNodeAction = () => {
      if (isClickableStart && onStartRun) {
        setShowStartHint(false);
        onStartRun();
        return;
      }
      handleSelect();
    };

    return (
      <g
        key={node.id}
        role="button"
        tabIndex={0}
        aria-label={isClickableStart ? 'Start workflow — click to launch pipeline' : `${node.title} — ${rt.status}`}
        onClick={handleNodeAction}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleNodeAction();
          }
        }}
        className="cursor-pointer focus:outline-none"
      >
        {isClickableStart && (
          <>
            <rect
              x={x - 6}
              y={y - 6}
              width={node.width + 12}
              height={node.height + 12}
              rx={radius + 5}
              fill="none"
              stroke={showStartHint ? '#2563eb' : '#60a5fa'}
              strokeWidth={showStartHint ? 3 : 2}
              className={showStartHint ? 'animate-pulse' : undefined}
            />
            {showStartHint && (
              <g transform={`translate(${x + node.width + 14}, ${cy})`}>
                <polygon points="0,-5 0,5 -6,0" fill="#1d4ed8" />
                <rect
                  x={0}
                  y={-13}
                  width={154}
                  height={26}
                  rx={6}
                  fill="#1d4ed8"
                />
                <text
                  x={77}
                  y={3.5}
                  textAnchor="middle"
                  fill="#ffffff"
                  className="font-sans text-[10.5px] font-semibold select-none"
                >
                  Click START to begin
                </text>
              </g>
            )}
          </>
        )}
        {isSelected && !isClickableStart && (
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
          fill={isClickableStart ? '#eff6ff' : palette.fill}
          stroke={isClickableStart ? '#2563eb' : palette.stroke}
          strokeWidth={isClickableStart || rt.status === 'running' ? 2.5 : 1.75}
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
          {isStartingRun || isLiveStreaming ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{isStartingRun ? 'Launching Pipeline...' : 'Executing Real Pipeline...'}</span>
            </span>
          ) : canStartRun ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg">
              <MousePointerClick className="h-3.5 w-3.5" />
              <span>Click START node to begin</span>
            </span>
          ) : workflow.awaitingRecruiterDecision ? (
            <button
              type="button"
              onClick={onGoToCandidates}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Review Candidates ({candidates.filter((c) => c.decision === 'pending').length} pending)</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : workflow.completed ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              <span>Run Completed</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Actual Execution Branches & Legend Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-semibold text-slate-700 mr-1">Actual Pipeline Route:</span>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${
              workflow.branchConfig.verificationNeeded
                ? 'bg-blue-50 border-blue-200 text-blue-800'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            Background Verification (Agent 3):{' '}
            {workflow.branchConfig.verificationNeeded ? 'Executed' : 'Skipped'}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${
              workflow.branchConfig.qualityGateFlagged
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            Fairness Gate:{' '}
            {workflow.branchConfig.qualityGateFlagged ? 'Manual Review Queue' : 'Passed'}
          </span>

          {workflow.branchConfig.slotRequiresReschedule && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium bg-amber-50 border-amber-200 text-amber-800">
              Slot Reschedule Loop: Triggered
            </span>
          )}
        </div>

        <div className="flex items-center gap-4 text-slate-500 font-mono">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1.5 rounded-full bg-blue-600 inline-block" />
            Active / Propagating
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

      {/* Error or Staged Start Hint Banner */}
      {startError && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-5 py-3 text-xs font-medium"
        >
          {startError}
        </div>
      )}

      {canStartRun && showStartHint && !isStartingRun && (
        <div
          role="status"
          className="bg-blue-50 border border-blue-300 rounded-xl px-5 py-3.5 flex items-center justify-between gap-3 text-xs text-blue-950"
        >
          <div className="flex items-center gap-2.5">
            <MousePointerClick className="h-4 w-4 text-blue-700 shrink-0" />
            <span>
              <span className="font-semibold">Hint:</span> Click the{' '}
              <span className="font-mono font-bold text-blue-800">START: Recruiter UI</span>{' '}
              node on the workflow graph below to start running the multi-agent pipeline.
            </span>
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
        <div className="xl:col-span-9">
          {/* UNIFIED WORKFLOW SVG CANVAS */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-blue-950 text-white flex items-center justify-between gap-4">
              <h2 className="font-display text-sm font-semibold tracking-tight">
                HireIQ End-to-End LangGraph Workflow: Parallel Preparation, Evaluation, Review & Action
              </h2>
              <span className="font-mono text-xs text-blue-200 tabular-nums whitespace-nowrap">
                {workflow.completed
                  ? 'Persisted to SQLite & Dashboard'
                  : workflow.awaitingRecruiterDecision
                    ? 'Paused at Recruiter Decision'
                    : activeRunningNode
                      ? `Active: ${activeRunningNode.title}`
                      : anyFlowing
                        ? 'Propagating state...'
                        : workflow.phase1Complete
                          ? 'Phase 1 Complete'
                          : 'Ready'}
              </span>
            </div>

            <div className="workflow-canvas-grid overflow-x-auto p-3">
              <svg
                data-testid="workflow-unified-svg"
                viewBox={`0 0 ${UNIFIED_VIEWBOX.width} ${UNIFIED_VIEWBOX.height}`}
                className="w-full min-w-[820px] h-auto block"
                role="img"
                aria-label="HireIQ Unified End-to-End Multi-Agent Workflow graph"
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

                {/* Subtle Phase Divider */}
                <line
                  x1={20}
                  y1={444}
                  x2={1100}
                  y2={444}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                  strokeDasharray="6 4"
                />
                <text
                  x={28}
                  y={438}
                  className="font-mono text-[9.5px] font-semibold select-none"
                  fill="#64748b"
                >
                  Phase 1: Parallel Preparation & Evaluation
                </text>
                <text
                  x={28}
                  y={460}
                  className="font-mono text-[9.5px] font-semibold select-none"
                  fill="#64748b"
                >
                  Phase 2: Human Review, Scheduling & Action
                </text>

                {/* Render All Unified Edges */}
                {WORKFLOW_EDGES.map(renderEdge)}

                {/* Render All Unified Nodes */}
                {WORKFLOW_NODES.map((n) => renderNode(n))}
              </svg>
            </div>
          </section>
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

      {/* Manual / Human Recruiter Review Popup Modal */}
      {reviewModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-review-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 border ${
                    workflow.branchConfig.qualityGateFlagged
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                  }`}
                >
                  {workflow.branchConfig.qualityGateFlagged ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <UserCheck className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2
                    id="manual-review-modal-title"
                    className="font-display text-base font-bold text-slate-900 truncate"
                  >
                    {workflow.branchConfig.qualityGateFlagged
                      ? 'Manual Fairness Review Required'
                      : 'Human Recruiter Review Required'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">{job.title}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setReviewModalOpen(false)}
                aria-label="Close review popup"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-6 py-5 space-y-4 text-xs text-slate-700">
              <p className="leading-relaxed text-slate-600">
                Phase 1 evaluation and fairness auditing completed for{' '}
                <span className="font-semibold text-slate-900">
                  {candidates.length} ranked applicant{candidates.length === 1 ? '' : 's'}
                </span>
                . Review the scores, evidence, and decide which candidates to interview or reject.
              </p>

              {(() => {
                const flagged = candidates.filter(
                  (c) => c.fairnessStatus === 'flagged_manual_review'
                );
                if (flagged.length === 0) return null;
                return (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5">
                    <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>
                        Flagged for Manual Review ({flagged.length})
                      </span>
                    </div>
                    <ul className="space-y-2">
                      {flagged.map((c) => (
                        <li
                          key={c.id}
                          className="bg-white border border-amber-200 rounded-lg px-3 py-2 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              #{c.rank} · {c.fullName}
                            </span>
                            <span className="font-mono text-slate-500 tabular-nums">
                              {c.overallScore}/100
                            </span>
                          </div>
                          {c.fairnessNote && (
                            <p className="text-[11px] text-amber-900">{c.fairnessNote}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setReviewModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Inspect Graph
              </button>
              <button
                type="button"
                onClick={() => {
                  setReviewModalOpen(false);
                  onGoToCandidates();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
              >
                <span>Open Ranked Candidates</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
