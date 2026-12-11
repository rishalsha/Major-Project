import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Globe,
  Loader2,
  MousePointerClick,
  RotateCcw,
  ShieldCheck,
  UserCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { NodeDetailsModal } from './NodeDetailsModal';
import { SlotConfirmationModal } from './SlotConfirmationModal';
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
  AuditLogEntry,
  Candidate,
  JobPosting,
  LiveBackgroundEvent,
  ScheduledSlotItem,
  WorkflowEdgeDefinition,
  WorkflowNodeDefinition,
  WorkflowNodeId,
  WorkflowRunState,
} from '../types/hireiq';

interface WorkflowGraphViewProps {
  job: JobPosting;
  candidates: Candidate[];
  workflow: WorkflowRunState;
  auditLogs?: AuditLogEntry[];
  liveBgEvents?: LiveBackgroundEvent[];
  isLiveStreaming?: boolean;
  canStartRun?: boolean;
  isStartingRun?: boolean;
  isSubmittingSlots?: boolean;
  startError?: string | null;
  pinnedNodeId?: WorkflowNodeId | null;
  onPinNode?: (nodeId: WorkflowNodeId | null) => void;
  hasAutoPoppedReview?: boolean;
  onMarkAutoPoppedReview?: (jobId: string, popped: boolean) => void;
  onStartRun?: () => void;
  onConfirmSlots?: (slots: ScheduledSlotItem[]) => Promise<void> | void;
  onRequestNewAvailability?: (payload: {
    newIcalUrl?: string;
    manualSlots?: ScheduledSlotItem[];
  }) => Promise<void> | void;
  onReturnToRecruiter?: () => Promise<void> | void;
  onPollImapReplies?: () => Promise<any>;
  onSubmitInboundReply?: (payload: {
    candidateEmail: string;
    subject: string;
    body: string;
  }) => Promise<any>;
  onGoToCandidates: (queue?: 'human_review' | 'manual_queue') => void;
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

function getDiamondDecisions(
  nodeId: WorkflowNodeId,
  workflow: WorkflowRunState
): Array<{ label: string; countText: string; tone: 'blue' | 'emerald' | 'amber' | 'rose' | 'muted' }> {
  const outEdges = WORKFLOW_EDGES.filter((e) => e.from === nodeId);
  if (outEdges.length === 0) return [];
  const totalFromEdges = outEdges
    .map((e) => workflow.edges[e.id]?.totalCount)
    .find((t) => typeof t === 'number' && t > 0);

  return outEdges
    .map((edge) => {
      const rt = workflow.edges[edge.id];
      const passed = rt?.passedCount;
      const total = rt?.totalCount ?? totalFromEdges;
      const shortLabel =
        edge.branchKey === 'verify_yes' || edge.branchKey === 'slot_yes'
          ? 'YES'
          : edge.branchKey === 'verify_no' || edge.branchKey === 'slot_no'
            ? 'NO'
            : edge.branchKey === 'quality_pass'
              ? 'PASS'
              : edge.branchKey === 'quality_flag'
                ? 'FLAG'
                : edge.branchKey === 'approve'
                  ? 'APPROVE'
                  : edge.branchKey === 'reject'
                    ? 'REJECT'
                    : edge.label || edge.id;
      const isActive = Boolean(rt && rt.status !== 'idle' && rt.status !== 'skipped');
      if (!isActive && passed === undefined && total === undefined) return null;
      const countText =
        passed !== undefined && total !== undefined
          ? `${passed}/${total}`
          : rt?.countLabel ?? (total !== undefined ? `0/${total}` : null);
      if (!countText) return null;
      const tone: 'blue' | 'emerald' | 'amber' | 'rose' | 'muted' =
        !isActive || passed === 0
          ? 'muted'
          : edge.branchKey === 'reject'
            ? 'rose'
            : edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no'
              ? 'amber'
              : edge.branchKey === 'quality_pass' ||
                  edge.branchKey === 'approve' ||
                  edge.branchKey === 'slot_yes'
                ? 'emerald'
                : 'blue';
      return { label: shortLabel, countText, tone };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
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
  auditLogs = [],
  liveBgEvents = [],
  isLiveStreaming = false,
  canStartRun = false,
  isStartingRun = false,
  isSubmittingSlots = false,
  startError = null,
  pinnedNodeId: controlledPinnedNodeId,
  onPinNode,
  hasAutoPoppedReview,
  onMarkAutoPoppedReview,
  onStartRun,
  onConfirmSlots,
  onRequestNewAvailability,
  onReturnToRecruiter,
  onPollImapReplies,
  onSubmitInboundReply,
  onGoToCandidates,
}: WorkflowGraphViewProps) {
  const [localPinnedNodeId, setLocalPinnedNodeId] = useState<WorkflowNodeId | null>(null);
  const pinnedNodeId = controlledPinnedNodeId !== undefined ? controlledPinnedNodeId : localPinnedNodeId;
  const setPinnedNodeId = (nodeId: WorkflowNodeId | null) => {
    if (onPinNode) {
      onPinNode(nodeId);
    } else {
      setLocalPinnedNodeId(nodeId);
    }
  };
  const [showStartHint, setShowStartHint] = useState(false);
  const [reviewModalKind, setReviewModalKind] = useState<'manual' | 'human' | null>(null);
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [detailNodeId, setDetailNodeId] = useState<WorkflowNodeId | null>(null);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const panOriginRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const lastAutoPoppedJobRef = useRef<string | null>(null);
  const lastAutoPoppedSlotJobRef = useRef<string | null>(null);

  const manualQueueCandidates = useMemo(
    () =>
      candidates.filter((c) =>
        c.manualReviewStatus
          ? c.manualReviewStatus === 'pending_manual_review'
          : c.fairnessStatus === 'flagged_manual_review' && c.decision === 'pending'
      ),
    [candidates]
  );
  const humanReviewCandidates = useMemo(
    () =>
      candidates.filter((c) =>
        c.manualReviewStatus
          ? c.manualReviewStatus === 'none' ||
            c.manualReviewStatus === 'approved_for_human_review'
          : c.fairnessStatus !== 'flagged_manual_review'
      ),
    [candidates]
  );
  const pendingManualCount = useMemo(
    () => manualQueueCandidates.filter((c) => c.decision === 'pending').length,
    [manualQueueCandidates]
  );
  const pendingHumanCount = useMemo(
    () => humanReviewCandidates.filter((c) => c.decision === 'pending').length,
    [humanReviewCandidates]
  );

  useEffect(() => {
    setShowStartHint(false);
    if (!canStartRun || isStartingRun || isLiveStreaming) return;
    const timer = window.setTimeout(() => {
      setShowStartHint(true);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [canStartRun, isStartingRun, isLiveStreaming, job.id]);

  // Automatically pop up the appropriate review modal when the workflow pauses
  useEffect(() => {
    if (!workflow.awaitingRecruiterDecision) {
      setReviewModalKind(null);
      if (onMarkAutoPoppedReview) {
        if (hasAutoPoppedReview) onMarkAutoPoppedReview(job.id, false);
      } else if (lastAutoPoppedJobRef.current === job.id) {
        lastAutoPoppedJobRef.current = null;
      }
      return;
    }
    if (canStartRun || isStartingRun || isLiveStreaming) return;
    const alreadyPopped =
      hasAutoPoppedReview !== undefined
        ? hasAutoPoppedReview
        : lastAutoPoppedJobRef.current === job.id;
    if (!alreadyPopped) {
      if (onMarkAutoPoppedReview) {
        onMarkAutoPoppedReview(job.id, true);
      } else {
        lastAutoPoppedJobRef.current = job.id;
      }
      setReviewModalKind(
        humanReviewCandidates.length === 0 && manualQueueCandidates.length > 0 ? 'manual' : 'human'
      );
    }
  }, [
    workflow.awaitingRecruiterDecision,
    canStartRun,
    isStartingRun,
    isLiveStreaming,
    job.id,
    hasAutoPoppedReview,
    onMarkAutoPoppedReview,
    humanReviewCandidates.length,
    manualQueueCandidates.length,
  ]);

  useEffect(() => {
    if (!workflow.awaitingSlotConfirmation) {
      setSlotModalOpen(false);
      if (lastAutoPoppedSlotJobRef.current === job.id) {
        lastAutoPoppedSlotJobRef.current = null;
      }
      return;
    }
    if (canStartRun || isStartingRun || isLiveStreaming) return;
    if (lastAutoPoppedSlotJobRef.current !== job.id) {
      lastAutoPoppedSlotJobRef.current = job.id;
      setSlotModalOpen(true);
    }
  }, [workflow.awaitingSlotConfirmation, canStartRun, isStartingRun, isLiveStreaming, job.id]);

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
  const applicableNodesCount = Math.max(
    1,
    Object.values(workflow.nodes).filter((n) => n.status !== 'skipped').length
  );
  const pendingCandidatesCount = useMemo(
    () => candidates.filter((c) => c.decision === 'pending').length,
    [candidates]
  );
  const flowingEdges = Object.values(workflow.edges).filter((e) => e.status === 'flowing');
  const anyFlowing = flowingEdges.length > 0;

  const renderEdge = (edge: WorkflowEdgeDefinition) => {
    const rt = workflow.edges[edge.id];
    const pathData = buildPathData(edge.waypoints);
    const strokeColor = getEdgeStrokeColor(edge, rt.status);
    const tip = getPointAlongWaypoints(edge.waypoints, rt.progress);
    const midpoint = getPointAlongWaypoints(edge.waypoints, 50);
    const arrowPoints = getArrowPoints(edge.waypoints);
    const isActiveOrDone = rt.status === 'flowing' || rt.status === 'completed';
    const fullEdgeLabel = edge.label
      ? rt.countLabel
        ? `${edge.label} · ${rt.countLabel}`
        : edge.label
      : null;
    const pillFillColor =
      rt.status === 'skipped'
        ? '#f8fafc'
        : edge.branchKey === 'reject'
          ? '#fef2f2'
          : edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no'
            ? '#fffbeb'
            : '#ffffff';
    const pillStrokeColor =
      rt.status === 'skipped'
        ? '#e2e8f0'
        : edge.branchKey === 'reject'
          ? '#fecaca'
          : edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no'
            ? '#fde68a'
            : '#cbd5e1';
    const labelTextColor =
      rt.status === 'skipped'
        ? '#94a3b8'
        : edge.branchKey === 'reject'
          ? '#b91c1c'
          : edge.branchKey === 'quality_flag' || edge.branchKey === 'slot_no'
            ? '#b45309'
            : '#1e3a8a';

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

        {/* Branch condition label (YES / NO / PASS / FLAG / APPROVE / REJECT) inside an opaque halo pill */}
        {fullEdgeLabel && edge.labelPos && (() => {
          const pillW = Math.max(36, fullEdgeLabel.length * 6.2 + 14);
          return (
            <g transform={`translate(${edge.labelPos.x}, ${edge.labelPos.y - 3})`}>
              <rect
                x={-pillW / 2}
                y={-9}
                width={pillW}
                height={16}
                rx={5}
                fill={pillFillColor}
                fillOpacity={0.96}
                stroke={pillStrokeColor}
                strokeWidth={1}
              />
              <text
                x={0}
                y={2.5}
                textAnchor="middle"
                className="font-mono text-[9.5px] font-bold select-none"
                fill={labelTextColor}
              >
                {fullEdgeLabel}
              </text>
            </g>
          );
        })()}

        {/* Unlabeled active edge resume count badge */}
        {!edge.label && rt.countLabel && isActiveOrDone && (() => {
          const pillW = Math.max(30, rt.countLabel.length * 6.2 + 12);
          return (
            <g transform={`translate(${midpoint.x}, ${midpoint.y})`}>
              <rect
                x={-pillW / 2}
                y={-8}
                width={pillW}
                height={16}
                rx={5}
                fill="#ffffff"
                fillOpacity={0.95}
                stroke="#bfdbfe"
                strokeWidth={1}
              />
              <text
                x={0}
                y={3}
                textAnchor="middle"
                fill="#1d4ed8"
                className="font-mono text-[9px] font-bold select-none"
              >
                {rt.countLabel}
              </text>
            </g>
          );
        })()}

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

    const handleSelect = () => {
      setPinnedNodeId(node.id);
      setDetailNodeId(node.id);
    };

    // Decision diamond shape
    if (node.kind === 'decision') {
      const points = `${cx},${y} ${x + node.width},${cy} ${cx},${y + node.height} ${x},${cy}`;
      const decisionCounts =
        rt.status !== 'idle' && rt.status !== 'skipped'
          ? getDiamondDecisions(node.id, workflow)
          : [];
      const toneClass: Record<'blue' | 'emerald' | 'amber' | 'rose' | 'muted', string> = {
        blue: 'text-blue-900 bg-blue-100/80 border-blue-300',
        emerald: 'text-emerald-900 bg-emerald-100/80 border-emerald-300',
        amber: 'text-amber-950 bg-amber-100 border-amber-300',
        rose: 'text-rose-900 bg-rose-100/80 border-rose-300',
        muted: 'text-slate-500 bg-white/70 border-slate-200',
      };
      const clipId = `diamond-clip-${node.id}-${overridePos ? 'p2' : 'p1'}`;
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
          <defs>
            <clipPath id={clipId}>
              <polygon points={points} />
            </clipPath>
          </defs>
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
          <foreignObject
            x={x + 26}
            y={y + 16}
            width={node.width - 52}
            height={node.height - 32}
            clipPath={`url(#${clipId})`}
          >
            <div className="h-full flex flex-col items-center justify-center text-center leading-tight px-1 gap-0.5">
              <span
                className="font-display text-[10px] font-bold leading-tight max-w-[100px]"
                style={{ color: palette.titleColor }}
              >
                {node.title}
              </span>
              {rt.status === 'paused_human' ? (
                <span className="font-mono text-[8.5px] font-bold text-amber-800">
                  ACTION NEEDED
                </span>
              ) : rt.status === 'running' ? (
                <span className="font-mono text-[9px] font-semibold text-amber-800">
                  {rt.progress}%
                </span>
              ) : null}
            </div>
          </foreignObject>
          {decisionCounts.length > 0 && (
            <foreignObject
              x={x - 12}
              y={y + node.height - 13}
              width={node.width + 24}
              height={22}
            >
              <div className="h-full flex items-center justify-center gap-1">
                {decisionCounts.map((dc) => (
                  <span
                    key={dc.label}
                    className={`px-1.5 py-0.5 rounded-full border font-mono text-[8px] font-bold tabular-nums leading-none shadow-xs whitespace-nowrap ${toneClass[dc.tone]}`}
                  >
                    {dc.label} {dc.countText}
                  </span>
                ))}
              </div>
            </foreignObject>
          )}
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
          fill={palette.fill}
          stroke={palette.stroke}
          strokeWidth={rt.status === 'running' ? 2.5 : 1.75}
        />

        <foreignObject x={x + 8} y={y + 5} width={node.width - 16} height={node.height - 10}>
          <div className="h-full flex flex-col justify-between text-center">
            <div className="flex-1 flex flex-col items-center justify-center leading-tight min-h-0">
              <div
                className="font-display text-[11px] font-bold tracking-tight leading-snug"
                style={{ color: palette.titleColor }}
              >
                {node.title}
              </div>
              <div
                className="text-[9.5px] mt-0.5 line-clamp-2 leading-tight"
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
              {completedNodes}/{applicableNodesCount} nodes complete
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
          ) : workflow.awaitingSlotConfirmation ? (
            <button
              type="button"
              onClick={() => setSlotModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>
                Confirm / Reschedule Slots ({workflow.proposedSlotsList?.length ?? 0})
              </span>
            </button>
          ) : workflow.awaitingRecruiterDecision ? (
            <div className="flex flex-wrap items-center gap-2">
              {pendingManualCount > 0 && (
                <button
                  type="button"
                  onClick={() => onGoToCandidates('manual_queue')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                  <span>Manual Review Queue ({pendingManualCount})</span>
                </button>
              )}
              {pendingHumanCount > 0 || pendingManualCount === 0 ? (
                <button
                  type="button"
                  onClick={() => onGoToCandidates('human_review')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>
                    Human Review ({pendingHumanCount > 0 ? pendingHumanCount : candidates.filter((c) => c.decision === 'pending').length} pending)
                  </span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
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
              workflow.branchConfig.verificationNeeded || (workflow.resumeCounts?.bgYes ?? 0) > 0
                ? 'bg-blue-50 border-blue-200 text-blue-800'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            Background Verification:{' '}
            {workflow.resumeCounts?.bgYes !== undefined && workflow.resumeCounts?.bgNo !== undefined
              ? `${workflow.resumeCounts.bgYes} Verified · ${workflow.resumeCounts.bgNo} Direct`
              : workflow.branchConfig.verificationNeeded
                ? 'Executed'
                : 'Skipped'}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${
              workflow.branchConfig.qualityGateFlagged
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            Fairness Gate:{' '}
            {workflow.resumeCounts?.flagged !== undefined && workflow.resumeCounts?.fairnessPass !== undefined
              ? `${workflow.resumeCounts.fairnessPass} Pass · ${workflow.resumeCounts.flagged} Manual Review`
              : workflow.branchConfig.qualityGateFlagged
                ? 'Manual Review Queue'
                : 'Passed'}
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
            onClick={() => onGoToCandidates()}
            className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap self-start sm:self-auto"
          >
            {pendingCandidatesCount > 0
              ? `Review ${pendingCandidatesCount} remaining candidate${pendingCandidatesCount === 1 ? '' : 's'} →`
              : 'View finalized candidates →'}
          </button>
        </div>
      )}

      {/* Main Split: Interactive DAG Canvas + Node State Payload Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-9">
          {/* UNIFIED WORKFLOW SVG CANVAS */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-blue-950 text-white flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-sm font-semibold tracking-tight">
                HireIQ End-to-End LangGraph Workflow: Parallel Preparation, Evaluation, Review & Action
              </h2>
              <div className="flex items-center gap-3">
                <div
                  className="inline-flex items-center bg-blue-900/70 border border-blue-800 rounded-lg p-0.5 text-xs"
                  role="group"
                  aria-label="Workflow canvas zoom controls"
                >
                  <button
                    type="button"
                    aria-label="Zoom out workflow graph"
                    onClick={() => setCanvasZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
                    className="p-1 text-blue-100 hover:text-white hover:bg-blue-800/80 rounded"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-2 font-mono text-[11px] text-blue-100 tabular-nums select-none">
                    {Math.round(canvasZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label="Zoom in workflow graph"
                    onClick={() => setCanvasZoom((z) => Math.min(1.85, Number((z + 0.15).toFixed(2))))}
                    className="p-1 text-blue-100 hover:text-white hover:bg-blue-800/80 rounded"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Reset zoom and pan"
                    onClick={() => {
                      setCanvasZoom(1);
                      if (canvasScrollRef.current) {
                        canvasScrollRef.current.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="p-1 text-blue-100 hover:text-white hover:bg-blue-800/80 rounded"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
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
            </div>

            <div
              ref={canvasScrollRef}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('[role="button"], button')) return;
                const el = canvasScrollRef.current;
                if (!el) return;
                setIsPanning(true);
                panOriginRef.current = {
                  x: e.clientX,
                  y: e.clientY,
                  scrollLeft: el.scrollLeft,
                  scrollTop: el.scrollTop,
                };
              }}
              onPointerMove={(e) => {
                if (!isPanning || !panOriginRef.current || !canvasScrollRef.current) return;
                const dx = e.clientX - panOriginRef.current.x;
                const dy = e.clientY - panOriginRef.current.y;
                canvasScrollRef.current.scrollLeft = panOriginRef.current.scrollLeft - dx;
                canvasScrollRef.current.scrollTop = panOriginRef.current.scrollTop - dy;
              }}
              onPointerUp={() => {
                setIsPanning(false);
                panOriginRef.current = null;
              }}
              onPointerLeave={() => {
                setIsPanning(false);
                panOriginRef.current = null;
              }}
              className={`workflow-canvas-grid overflow-auto max-h-[780px] p-3 select-none ${
                isPanning ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <svg
                data-testid="workflow-unified-svg"
                viewBox={`0 0 ${UNIFIED_VIEWBOX.width} ${UNIFIED_VIEWBOX.height}`}
                style={{
                  width: `${Math.round(canvasZoom * 100)}%`,
                  minWidth: `${Math.round(820 * canvasZoom)}px`,
                }}
                className="h-auto block"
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
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    LangGraph Shared State Payload
                  </span>
                  <button
                    type="button"
                    onClick={() => setDetailNodeId(selectedNodeId)}
                    className="text-[11px] font-semibold text-blue-700 hover:text-blue-900"
                  >
                    Open Full Details →
                  </button>
                </div>
                {inspectedRuntime.payload ? (
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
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

      {/* Separate Manual Review Queue vs Human Recruiter Review Popup Modal */}
      {reviewModalKind && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-queue-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 border ${
                    reviewModalKind === 'manual'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                  }`}
                >
                  {reviewModalKind === 'manual' ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <UserCheck className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2
                    id="review-queue-modal-title"
                    className="font-display text-base font-bold text-slate-900 truncate"
                  >
                    {reviewModalKind === 'manual'
                      ? 'Manual Review Queue'
                      : 'Human Recruiter Review'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {job.title} ·{' '}
                    {reviewModalKind === 'manual'
                      ? 'Flagged at Quality / Fairness Gate'
                      : 'Fairness-Passed Shortlist'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setReviewModalKind(null)}
                aria-label="Close review popup"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {reviewModalKind === 'manual' ? (
              <>
                <div className="overflow-y-auto px-6 py-5 space-y-4 text-xs text-slate-700">
                  <p className="leading-relaxed text-slate-600">
                    The Quality / Fairness Gate routed{' '}
                    <span className="font-semibold text-amber-900">
                      {manualQueueCandidates.length} flagged candidate
                      {manualQueueCandidates.length === 1 ? '' : 's'}
                    </span>{' '}
                    to the <span className="font-semibold text-slate-900">Manual Review Queue</span>{' '}
                    due to low confidence, missing evidence, or scoring/fairness checks. Inspect
                    these separately from the standard Human Recruiter Review shortlist.
                  </p>

                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5">
                    <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>Manual Review Queue ({manualQueueCandidates.length})</span>
                    </div>
                    <ul className="space-y-2">
                      {manualQueueCandidates.map((c) => (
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
                </div>

                <div className="px-6 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setReviewModalKind(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    Inspect Graph
                  </button>
                  {humanReviewCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setReviewModalKind('human')}
                      className="px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                    >
                      Human Review ({humanReviewCandidates.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setReviewModalKind(null);
                      onGoToCandidates('manual_queue');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors"
                  >
                    <span>Open Manual Review Queue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="overflow-y-auto px-6 py-5 space-y-4 text-xs text-slate-700">
                  <p className="leading-relaxed text-slate-600">
                    <span className="font-semibold text-slate-900">
                      {humanReviewCandidates.length} fairness-passed candidate
                      {humanReviewCandidates.length === 1 ? '' : 's'}
                    </span>{' '}
                    reached the <span className="font-semibold text-slate-900">Human Recruiter Review</span>{' '}
                    shortlist. Review scores, verification evidence, and explanations to approve
                    interviews or reject.
                  </p>

                  {humanReviewCandidates.length > 0 && (
                    <div className="bg-blue-50/60 border border-blue-200 rounded-xl p-4 space-y-2">
                      <div className="font-semibold text-blue-950 flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                        <span>Human Review Shortlist ({humanReviewCandidates.length})</span>
                      </div>
                      <ul className="space-y-1.5">
                        {humanReviewCandidates.slice(0, 5).map((c) => (
                          <li
                            key={c.id}
                            className="bg-white border border-blue-100 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="font-semibold text-slate-900 truncate">
                              #{c.rank} · {c.fullName}
                            </span>
                            <span className="font-mono text-slate-500 tabular-nums shrink-0">
                              {c.overallScore}/100
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {manualQueueCandidates.length > 0 && (
                    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2 text-amber-950">
                        <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                        <span>
                          <span className="font-semibold">
                            {manualQueueCandidates.length} flagged candidate
                            {manualQueueCandidates.length === 1 ? '' : 's'}
                          </span>{' '}
                          held separately in the Manual Review Queue.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReviewModalKind(null);
                          onGoToCandidates('manual_queue');
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md whitespace-nowrap"
                      >
                        Open Manual Queue
                      </button>
                    </div>
                  )}
                </div>

                <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setReviewModalKind(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    Inspect Graph
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReviewModalKind(null);
                      onGoToCandidates('human_review');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                  >
                    <span>Open Human Review</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <SlotConfirmationModal
        open={slotModalOpen && Boolean(workflow.awaitingSlotConfirmation)}
        job={job}
        slots={workflow.proposedSlotsList ?? []}
        isSubmitting={isSubmittingSlots}
        onClose={() => setSlotModalOpen(false)}
        onConfirmSlots={async (slots) => {
          if (onConfirmSlots) {
            await onConfirmSlots(slots);
          }
          setSlotModalOpen(false);
        }}
        onRequestNewAvailability={async (payload) => {
          if (onRequestNewAvailability) {
            await onRequestNewAvailability(payload);
          }
        }}
        onReturnToRecruiter={async () => {
          if (onReturnToRecruiter) {
            await onReturnToRecruiter();
          }
          setSlotModalOpen(false);
        }}
        onPollImapReplies={onPollImapReplies}
        onSubmitInboundReply={onSubmitInboundReply}
      />
      <NodeDetailsModal
        open={Boolean(detailNodeId)}
        nodeDef={detailNodeId ? WORKFLOW_NODE_MAP[detailNodeId] : null}
        runtime={detailNodeId ? workflow.nodes[detailNodeId] : null}
        auditLogs={auditLogs}
        pendingManualCount={pendingManualCount}
        pendingHumanCount={pendingHumanCount}
        awaitingSlotConfirmation={Boolean(workflow.awaitingSlotConfirmation)}
        onClose={() => setDetailNodeId(null)}
        onGoToCandidates={onGoToCandidates}
        onOpenSlotModal={() => setSlotModalOpen(true)}
      />
    </div>
  );
}
