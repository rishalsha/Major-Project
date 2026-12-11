import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  WorkflowNodeDefinition,
  WorkflowNodeId,
  WorkflowNodeRuntime,
} from '../types/hireiq';

interface NodeDetailsModalProps {
  open: boolean;
  nodeDef: WorkflowNodeDefinition | null;
  runtime: WorkflowNodeRuntime | null;
  auditLogs: AuditLogEntry[];
  pendingManualCount: number;
  pendingHumanCount: number;
  awaitingSlotConfirmation: boolean;
  onClose: () => void;
  onGoToCandidates: (queue?: 'human_review' | 'manual_queue') => void;
  onOpenSlotModal: () => void;
}

const NODE_STAGE_TERMS: Record<WorkflowNodeId, string[]> = {
  start_ui: ['start', 'workflow'],
  orchestrator: ['init', 'orchestrator', 'pipeline'],
  jd_analysis: ['jd', 'jd_analysis'],
  resume_parsing: ['parse', 'anonymize'],
  anonymization: ['anonymize', 'pii'],
  input_validation: ['validation', 'validat'],
  sync_join: ['sync_join', 'sync'],
  resume_screening: ['screen'],
  verification_gate: ['verification', 'bg_'],
  background_verification: ['verification', 'claims', 'scrap'],
  candidate_ranking: ['rank'],
  fairness_audit: ['fairness', 'audit'],
  quality_gate: ['fairness', 'quality_gate', 'gate'],
  manual_review_queue: ['manual_review'],
  human_recruiter_review: ['human_review', 'recruiter_review'],
  recruiter_decision: ['recruiter_decision', 'decision'],
  interview_scheduling: ['schedul', 'slot'],
  slot_confirmed_gate: ['slot'],
  request_new_availability: ['availability', 'resched'],
  communication_agent: ['communication', 'email', 'notif', 'invit'],
  sqlite_store: ['persist', 'sqlite', 'dashboard'],
  dashboard_output: ['dashboard', 'completed'],
};

function formatKeyLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const READABLE_TOKEN_MAP: Record<string, string> = {
  missing_evidence: 'Missing Evidence',
  low_confidence: 'Low Confidence',
  pii_leak_detected: 'PII Leak Detected',
  counterfactual_instability: 'Counterfactual Instability',
  scoring_inconsistency: 'Scoring Inconsistency',
  rank_inversion: 'Rank Inversion',
  pending_manual_review: 'Pending Manual Review',
  approved_for_human_review: 'Cleared for Human Review',
  cleared_for_human_review: 'Cleared for Human Review',
  rejected_in_manual_review: 'Rejected in Manual Review',
};

function formatScalarValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return String(val);
  const str = String(val);
  if (READABLE_TOKEN_MAP[str]) return READABLE_TOKEN_MAP[str];
  return str;
}

function renderStructuredValue(val: unknown): React.ReactNode {
  if (val === null || val === undefined || val === '') {
    return <span className="text-slate-400">—</span>;
  }
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return <span className="font-mono text-slate-900 break-words">{formatScalarValue(val)}</span>;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return <span className="text-slate-400">None</span>;
    if (val.every((item) => typeof item !== 'object' || item === null)) {
      return (
        <div className="flex flex-wrap gap-1.5">
          {val.map((item, idx) => (
            <span
              key={idx}
              className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[11px] text-slate-800"
            >
              {String(item)}
            </span>
          ))}
        </div>
      );
    }
    return (
      <div className="space-y-2">
        {val.map((item, idx) => {
          const obj = item as Record<string, unknown>;
          return (
            <div
              key={idx}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                {Object.entries(obj).map(([k, v]) => (
                  <div key={k} className="text-[11px] flex items-start gap-1.5 min-w-0">
                    <span className="text-slate-500 font-medium shrink-0">
                      {formatKeyLabel(k)}:
                    </span>
                    <span className="text-slate-900 break-words min-w-0">
                      {Array.isArray(v)
                        ? v.length === 0
                          ? 'None'
                          : v.map((sub) => (typeof sub === 'object' && sub !== null ? Object.entries(sub as Record<string, unknown>).map(([sk, sv]) => `${formatKeyLabel(sk)}: ${formatScalarValue(sv)}`).join(', ') : formatScalarValue(sub))).join(', ')
                        : typeof v === 'object' && v !== null
                          ? Object.entries(v as Record<string, unknown>)
                              .map(([sk, sv]) => `${formatKeyLabel(sk)}: ${formatScalarValue(sv)}`)
                              .join(' · ')
                          : formatScalarValue(v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const obj = val as Record<string, unknown>;
  const entries = Object.entries(obj);
  if (entries.length === 0) return <span className="text-slate-400">Empty</span>;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
      {entries.map(([k, v]) => (
        <div key={k} className="text-[11px] min-w-0">
          <span className="text-slate-500 font-medium">{formatKeyLabel(k)}: </span>
          <span className="font-mono text-slate-900 break-words">
            {Array.isArray(v)
              ? v.length === 0
                ? 'None'
                : v.map((sub) => formatScalarValue(sub)).join(', ')
              : typeof v === 'object' && v !== null
                ? Object.entries(v as Record<string, unknown>)
                    .map(([sk, sv]) => `${formatKeyLabel(sk)}: ${formatScalarValue(sv)}`)
                    .join(' · ')
                : formatScalarValue(v)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function NodeDetailsModal({
  open,
  nodeDef,
  runtime,
  auditLogs,
  pendingManualCount,
  pendingHumanCount,
  awaitingSlotConfirmation,
  onClose,
  onGoToCandidates,
  onOpenSlotModal,
}: NodeDetailsModalProps) {
  const [showRawJson, setShowRawJson] = useState(false);

  if (!open || !nodeDef || !runtime) return null;

  const payloadEntries = runtime.payload ? Object.entries(runtime.payload) : [];
  const scalarEntries = payloadEntries.filter(
    ([, v]) => v === null || v === undefined || typeof v !== 'object'
  );
  const complexEntries = payloadEntries.filter(
    ([, v]) => v !== null && v !== undefined && typeof v === 'object'
  );

  const terms = NODE_STAGE_TERMS[nodeDef.id] ?? [nodeDef.id];
  const matchingLogs = auditLogs.filter((log) => {
    const haystack = `${log.agentOrActor} ${log.action} ${log.details}`.toLowerCase();
    return terms.some((t) => haystack.includes(t));
  });

  const statusBadgeClass =
    runtime.status === 'completed'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : runtime.status === 'flagged' || runtime.status === 'paused_human'
        ? 'bg-amber-50 text-amber-900 border-amber-200'
        : runtime.status === 'running'
          ? 'bg-blue-50 text-blue-800 border-blue-200'
          : runtime.status === 'skipped'
            ? 'bg-slate-100 text-slate-500 border-slate-200'
            : 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="node-details-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase tracking-wide ${statusBadgeClass}`}
              >
                {runtime.status.replace(/_/g, ' ')}
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {runtime.progress}% complete
              </span>
              <span className="font-mono text-[11px] text-slate-400">
                Phase {nodeDef.phase} · {nodeDef.id}
              </span>
            </div>
            <h2
              id="node-details-modal-title"
              className="font-display text-lg font-bold text-slate-900 mt-1"
            >
              {nodeDef.title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{nodeDef.subtitle}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close node details modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-6 py-5 space-y-5 text-xs text-slate-700">
          {/* Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1">
            <div className="font-semibold text-slate-800 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-blue-700 shrink-0" />
              <span>What Happened at This Step</span>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed">
              {runtime.outputSummary ||
                (runtime.status === 'idle'
                  ? 'This node has not executed yet.'
                  : runtime.status === 'skipped'
                    ? 'This branch was skipped based on upstream routing conditions.'
                    : 'Executing step in LangGraph pipeline.')}
            </p>
          </div>

          {/* Scalar Key-Value Metrics */}
          {scalarEntries.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                Execution Metrics
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {scalarEntries.map(([key, val]) => (
                  <div
                    key={key}
                    className="bg-white border border-slate-200 rounded-lg px-3 py-2 min-w-0"
                  >
                    <div className="text-[11px] text-slate-500 truncate">
                      {formatKeyLabel(key)}
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-900 mt-0.5 break-words">
                      {formatScalarValue(val)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Structured Lists / Objects */}
          {complexEntries.length > 0 && (
            <div className="space-y-4">
              {complexEntries.map(([key, val]) => (
                <div key={key} className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                    {formatKeyLabel(key)}
                  </h3>
                  {renderStructuredValue(val)}
                </div>
              ))}
            </div>
          )}

          {payloadEntries.length === 0 && (
            <div className="border border-slate-200 rounded-xl p-4 space-y-1.5 bg-slate-50/50">
              <div className="font-semibold text-slate-700">Tracked LangGraph State Keys</div>
              <div className="flex flex-wrap gap-1.5">
                {nodeDef.stateKeys.map((k) => (
                  <span
                    key={k}
                    className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-600"
                  >
                    {k}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Matching Audit Events */}
          {matchingLogs.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-slate-500" />
                <span>Audit Events ({matchingLogs.length})</span>
              </h3>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-48 overflow-y-auto">
                {matchingLogs.slice(0, 12).map((log) => (
                  <div key={log.id} className="px-4 py-2.5 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{log.action}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {log.timestamp}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 break-words">{log.details}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Collapsible Raw JSON */}
          {runtime.payload && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowRawJson((v) => !v)}
                className="w-full px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-semibold text-slate-700"
              >
                <span>Raw LangGraph State JSON</span>
                {showRawJson ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
              {showRawJson && (
                <pre className="p-4 bg-slate-900 text-slate-100 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                  {JSON.stringify(runtime.payload, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Footer with context-aware actions */}
        <div className="px-6 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5">
          {nodeDef.id === 'manual_review_queue' && pendingManualCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToCandidates('manual_queue');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Open Manual Review Queue ({pendingManualCount})</span>
            </button>
          )}
          {(nodeDef.id === 'human_recruiter_review' || nodeDef.id === 'recruiter_decision') &&
            pendingHumanCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToCandidates('human_review');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                <UserCheck className="h-3.5 w-3.5" />
                <span>Open Human Review ({pendingHumanCount})</span>
              </button>
            )}
          {(nodeDef.id === 'slot_confirmed_gate' || nodeDef.id === 'request_new_availability') &&
            awaitingSlotConfirmation && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSlotModal();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg"
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>Confirm / Reschedule Slots</span>
              </button>
            )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
