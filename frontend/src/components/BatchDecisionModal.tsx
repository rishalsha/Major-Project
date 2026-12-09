import { useEffect, useState } from 'react';
import { Calendar, Check, Mail, Send, Users, X } from 'lucide-react';
import { Candidate, JobPosting } from '../types/hireiq';

export interface BatchDecisionConfirmPayload {
  approvedIds: string[];
  rejectedIds: string[];
  inviteSubject?: string;
  inviteBody?: string;
  rejectSubject?: string;
  rejectBody?: string;
  autoConfirmSlots: boolean;
  navigateToWorkflow: boolean;
}

interface BatchDecisionModalProps {
  open: boolean;
  job: JobPosting;
  approvedCandidates: Candidate[];
  rejectedCandidates: Candidate[];
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmSend: (payload: BatchDecisionConfirmPayload) => Promise<void> | void;
}

export function BatchDecisionModal({
  open,
  job,
  approvedCandidates,
  rejectedCandidates,
  isSubmitting = false,
  onClose,
  onConfirmSend,
}: BatchDecisionModalProps) {
  const [customizeTemplates, setCustomizeTemplates] = useState(false);
  const [inviteSubject, setInviteSubject] = useState('');
  const [inviteBody, setInviteBody] = useState('');
  const [rejectSubject, setRejectSubject] = useState('');
  const [rejectBody, setRejectBody] = useState('');
  const [confirmSlotsInteractively, setConfirmSlotsInteractively] = useState(true);
  const [watchFlowAfter, setWatchFlowAfter] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCustomizeTemplates(false);
    setInviteSubject(`Interview Invitation: ${job.title}`);
    setInviteBody(
      `Dear {candidate_name},\n\n` +
        `Congratulations! Following our evaluation for ${job.title}, we are pleased to invite you for an interview.\n\n` +
        `Date: {interview_date}\n` +
        `Time: {interview_time}\n` +
        `Meeting Link: {meeting_link}\n\n` +
        `Best regards,\nHireIQ Recruiting Team`
    );
    setRejectSubject(`Application Update: ${job.title}`);
    setRejectBody(
      `Dear {candidate_name},\n\n` +
        `Thank you for applying for the ${job.title} position.\n\n` +
        `After carefully reviewing all applications, we have decided to move forward with other candidates at this stage. ` +
        `We appreciate your time and encourage you to apply again for future openings.\n\n` +
        `Best regards,\nHireIQ Recruiting Team`
    );
    setSubmitError(null);
  }, [open, job.title]);

  const totalCount = approvedCandidates.length + rejectedCandidates.length;
  if (!open || totalCount === 0) return null;

  const hasApproved = approvedCandidates.length > 0;
  const hasRejected = rejectedCandidates.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    try {
      await onConfirmSend({
        approvedIds: approvedCandidates.map((c) => c.id),
        rejectedIds: rejectedCandidates.map((c) => c.id),
        inviteSubject: customizeTemplates && hasApproved ? inviteSubject.trim() || undefined : undefined,
        inviteBody: customizeTemplates && hasApproved ? inviteBody.trim() || undefined : undefined,
        rejectSubject: customizeTemplates && hasRejected ? rejectSubject.trim() || undefined : undefined,
        rejectBody: customizeTemplates && hasRejected ? rejectBody.trim() || undefined : undefined,
        autoConfirmSlots: hasApproved ? !confirmSlotsInteractively : true,
        navigateToWorkflow: watchFlowAfter,
      });
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to dispatch batch decisions.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-decision-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
                hasApproved
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="batch-decision-modal-title"
                className="font-display text-base font-bold text-slate-900 truncate"
              >
                Confirm Final Decisions &amp; Dispatch All Emails
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {hasApproved
                  ? 'Schedules interviews for ticked (✓) candidates and sends all invite + rejection emails together.'
                  : 'Dispatches rejection status emails for all unselected/crossed candidates.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch decision modal"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-5">
          {submitError && (
            <div className="p-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
              {submitError}
            </div>
          )}

          {/* Selected / Shortlisted (✓) */}
          {hasApproved && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-900">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-emerald-700" />
                  Selected for Interview ({approvedCandidates.length})
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-normal text-emerald-800">
                  <Calendar className="h-3.5 w-3.5" />
                  Auto-scheduled via Agent 5 + Invite Email
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {approvedCandidates.map((cand) => (
                  <span
                    key={cand.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-emerald-200 rounded-md text-xs text-slate-800"
                  >
                    <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                      #{cand.rank}
                    </span>
                    <span className="font-medium">{cand.fullName}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {cand.overallScore}/100
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Rejected (✗ or not ticked) */}
          {hasRejected && (
            <div className="bg-rose-50/60 border border-rose-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-rose-900">
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-4 w-4 text-rose-700" />
                  Rejected / Not Selected ({rejectedCandidates.length})
                </span>
                <span className="text-[11px] font-normal text-rose-800">
                  Receives Rejection Email via Agent 6
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {rejectedCandidates.map((cand) => (
                  <span
                    key={cand.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-rose-200 rounded-md text-xs text-slate-700"
                  >
                    <span className="font-mono text-[11px] text-rose-600 font-semibold">
                      #{cand.rank}
                    </span>
                    <span>{cand.fullName}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {cand.overallScore}/100
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Optional Custom Email Template Overrides */}
          <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
            <label className="flex items-center justify-between gap-2 cursor-pointer text-xs font-semibold text-slate-700">
              <span>Customize email templates (optional)</span>
              <input
                type="checkbox"
                checked={customizeTemplates}
                onChange={(e) => setCustomizeTemplates(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
            </label>
            {!customizeTemplates ? (
              <p className="text-xs text-slate-500">
                Agent 6 will automatically personalize invites (with scheduled date, time, and Meet link) and rejection emails for each candidate.
              </p>
            ) : (
              <div className="space-y-4 pt-1">
                {hasApproved && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                      Interview Invite Template (supports {'{candidate_name}'}, {'{interview_date}'}, {'{interview_time}'}, {'{meeting_link}'})
                    </div>
                    <input
                      type="text"
                      value={inviteSubject}
                      onChange={(e) => setInviteSubject(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                    <textarea
                      rows={4}
                      value={inviteBody}
                      onChange={(e) => setInviteBody(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                )}

                {hasRejected && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-800">
                      Rejection Email Template (supports {'{candidate_name}'})
                    </div>
                    <input
                      type="text"
                      value={rejectSubject}
                      onChange={(e) => setRejectSubject(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                    <textarea
                      rows={4}
                      value={rejectBody}
                      onChange={(e) => setRejectBody(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {hasApproved && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmSlotsInteractively}
                onChange={(e) => setConfirmSlotsInteractively(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>Review &amp; confirm proposed interview slots at Slot Confirmation gate before sending invites</span>
            </label>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={watchFlowAfter}
              onChange={(e) => setWatchFlowAfter(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Jump to Workflow Graph after dispatch</span>
          </label>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className={`inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white rounded-lg transition-colors disabled:opacity-60 ${
                hasApproved
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              <Send className="h-4 w-4" />
              <span>
                {isSubmitting
                  ? 'Processing...'
                  : hasApproved && confirmSlotsInteractively
                    ? `Proceed · Propose Slots for ${approvedCandidates.length} Approved`
                    : hasApproved && hasRejected
                      ? `Proceed · Send ${approvedCandidates.length} Invite & ${rejectedCandidates.length} Rejection Emails`
                      : hasApproved
                        ? `Proceed · Send ${approvedCandidates.length} Interview Invites`
                        : `Proceed · Send ${rejectedCandidates.length} Rejection Emails`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
