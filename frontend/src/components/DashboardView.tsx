import { ArrowRight, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import {
  AuditLogEntry,
  Candidate,
  DispatchedEmail,
  JobPosting,
  NavSection,
  WorkflowRunState,
} from '../types/hireiq';

interface DashboardViewProps {
  jobs: JobPosting[];
  candidates: Candidate[];
  emails: DispatchedEmail[];
  auditLogs: AuditLogEntry[];
  activeJob: JobPosting | null;
  activeWorkflow: WorkflowRunState | null;
  onNavigate: (section: NavSection) => void;
  onOpenJobWorkflow: (jobId: string) => void;
  onInspectCandidate: (jobId: string, candidateId: string) => void;
}

export function DashboardView({
  jobs,
  candidates,
  emails,
  auditLogs,
  activeJob,
  activeWorkflow,
  onNavigate,
  onOpenJobWorkflow,
  onInspectCandidate,
}: DashboardViewProps) {
  const totalResumesScreened = jobs.reduce((sum, j) => sum + j.validResumesCount, 0);
  const pendingCandidates = candidates.filter((c) => c.decision === 'pending');
  const approvedCount = candidates.filter((c) => c.decision === 'approved').length;
  const avgFairnessRate =
    jobs.length > 0
      ? Math.round(jobs.reduce((sum, j) => sum + j.fairnessPassRate, 0) / jobs.length)
      : null;

  const fairnessToneClass = (rate: number | null) =>
    rate === null
      ? 'text-slate-500'
      : rate >= 80
        ? 'text-emerald-700'
        : rate >= 50
          ? 'text-amber-700'
          : 'text-rose-700';

  const completedNodesCount = activeWorkflow
    ? Object.values(activeWorkflow.nodes).filter(
        (n) => n.status === 'completed' || n.status === 'flagged'
      ).length
    : 0;
  const totalNodesCount = activeWorkflow
    ? Math.max(
        1,
        Object.values(activeWorkflow.nodes).filter((n) => n.status !== 'skipped').length
      )
    : 22;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Hiring Command Overview
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
            Monitor active LangGraph agent pipelines, inspect fairness audit pass rates, and finalize recruiter decisions across open roles.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('workflow')}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-blue-700 bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <span>Inspect Live Workflow</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      <section aria-label="Key hiring metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Active Job Pipelines</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-display text-3xl font-bold text-slate-900 tabular-nums">
              {jobs.length}
            </span>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {totalResumesScreened} valid resumes
            </span>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
            Deduplicated & anonymized pre-screening
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Awaiting Human Decision</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-display text-3xl font-bold text-slate-900 tabular-nums">
              {pendingCandidates.length}
            </span>
            <span className="text-xs font-mono text-amber-700 font-medium tabular-nums">
              {candidates.filter((c) => c.fairnessStatus === 'flagged_manual_review' && c.decision === 'pending').length}{' '}
              flagged
            </span>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
            Paused at Recruiter Decision gate
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Fairness Audit Consistency</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-display text-3xl font-bold text-slate-900 tabular-nums">
              {avgFairnessRate === null ? '—' : `${avgFairnessRate}%`}
            </span>
            <span className={`text-xs font-mono font-medium ${fairnessToneClass(avgFairnessRate)}`}>
              {avgFairnessRate === null
                ? 'No runs yet'
                : avgFairnessRate >= 80
                  ? 'Pass rate'
                  : 'Needs review'}
            </span>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
            Counterfactual & PII-masked evaluation
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Decisions & Emails Sent</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-display text-3xl font-bold text-slate-900 tabular-nums">
              {emails.length}
            </span>
            <span className="text-xs font-mono text-emerald-700 font-medium tabular-nums">
              {approvedCount} approved
            </span>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
            Logged to SQLite via Communication Agent
          </div>
        </div>
      </section>

      {/* Main Split: Active Pipelines Table + Pending Decisions Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Open Jobs & Agent Pipeline Status */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Active Hiring Pipelines
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Select any role to inspect its live multi-agent DAG state.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('jobs')}
              className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              View all jobs
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Role & Department</th>
                  <th className="py-3 px-4 text-right">Resumes</th>
                  <th className="py-3 px-4 text-right">Fairness</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {jobs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 px-6 text-center text-sm text-slate-500">
                      No real hiring runs yet. Click <span className="font-semibold text-slate-800">New Hiring Run</span> to upload a job description and resumes.
                    </td>
                  </tr>
                ) : (
                  jobs.map((job) => {
                  const isCurrent = activeJob ? job.id === activeJob.id : false;
                  return (
                    <tr
                      key={job.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isCurrent ? 'bg-blue-50/30' : ''
                      }`}
                    >
                      <td className="py-3.5 px-6">
                        <div className="font-medium text-slate-900">{job.title}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {job.department} · {job.location}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {job.validResumesCount}/{job.uploadedResumesCount}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono text-xs font-medium tabular-nums ${fairnessToneClass(
                          job.fairnessPassRate
                        )}`}
                      >
                        {job.fairnessPassRate}%
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {job.status === 'awaiting_review' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            Recruiter review
                          </span>
                        )}
                        {job.status === 'screening' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-blue-700">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                            Agents running
                          </span>
                        )}
                        {job.status === 'completed' && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            Completed
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenJobWorkflow(job.id)}
                          className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
                        >
                          Open graph
                        </button>
                      </td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>

          {/* Active Workflow Quick Summary Strip */}
          {activeJob && (
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-900">Selected Graph:</span>{' '}
                {activeJob.title} ·{' '}
                <span className="font-mono tabular-nums">
                  {completedNodesCount}/{totalNodesCount} nodes processed
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('workflow')}
                className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap self-start sm:self-auto"
              >
                Watch agent propagation →
              </button>
            </div>
          )}
        </section>

        {/* Shortlisted Candidates Awaiting Decision */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Top Candidates Ready for Decision
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ranked by weighted evidence and audited for fairness.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('candidates')}
              className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              Review all
            </button>
          </div>

          {pendingCandidates.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <p className="text-sm font-medium text-slate-900">All shortlisted candidates reviewed</p>
              <p className="text-xs text-slate-500 mt-1">
                Launch a new hiring run to evaluate additional resumes.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {pendingCandidates.slice(0, 5).map((cand) => {
                const job = jobs.find((j) => j.id === cand.jobId);
                return (
                  <li key={cand.id}>
                    <button
                      type="button"
                      onClick={() => onInspectCandidate(cand.jobId, cand.id)}
                      className="w-full text-left px-6 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {cand.fullName}
                          </span>
                          <span className="font-mono text-xs text-slate-400">
                            {cand.anonymizedToken}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 truncate">
                          {job?.title} ·{' '}
                          {cand.fairnessStatus === 'flagged_manual_review' ? (
                            <span className="text-amber-700 font-medium">Manual review flag</span>
                          ) : (
                            <span className="text-emerald-700">Fairness pass</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                          {cand.overallScore}
                          <span className="text-xs font-normal text-slate-400">/100</span>
                        </div>
                        <div className="text-xs text-blue-700 font-medium">Review</div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Recent SQLite Audit Trail */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Agent & SQLite Audit Activity
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable trace of validations, fairness gates, recruiter approvals, and outgoing emails.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('audit')}
            className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
          >
            Open full audit log
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {auditLogs.slice(0, 4).map((entry) => (
            <div
              key={entry.id}
              className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-medium text-slate-900">{entry.agentOrActor}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-700">{entry.action}</span>
                  {entry.candidateName && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-slate-900">{entry.candidateName}</span>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5 truncate">{entry.details}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0 text-xs">
                <span
                  className={`font-medium ${
                    entry.outcome === 'Approved'
                      ? 'text-emerald-700'
                      : entry.outcome === 'Rejected'
                        ? 'text-rose-700'
                        : entry.outcome === 'Flagged'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                  }`}
                >
                  {entry.outcome}
                </span>
                <span className="font-mono text-slate-400 tabular-nums">{entry.timestamp}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
