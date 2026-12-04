import { useEffect, useState } from 'react';
import { Calendar, Check, Mail, Send, X } from 'lucide-react';
import { draftDecisionEmail } from '../engine/workflowEngine';
import { Candidate, JobPosting } from '../types/hireiq';

interface DecisionEmailModalProps {
  candidate: Candidate | null;
  job: JobPosting;
  decision: 'approved' | 'rejected' | null;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmSend: (payload: {
    candidateId: string;
    decision: 'approved' | 'rejected';
    subject: string;
    body: string;
    scheduledSlot?: string;
    navigateToWorkflow: boolean;
  }) => Promise<void> | void;
}

export function DecisionEmailModal({
  candidate,
  job,
  decision,
  isSubmitting = false,
  onClose,
  onConfirmSend,
}: DecisionEmailModalProps) {
  const [selectedSlot, setSelectedSlot] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [watchFlowAfter, setWatchFlowAfter] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!candidate || !decision) return;
    const defaultSlot = candidate.proposedSlots[0] ?? 'Thu, Oct 29 · 10:30 AM IST';
    setSelectedSlot(defaultSlot);
    const draft = draftDecisionEmail(candidate, job, decision, defaultSlot);
    setSubject(draft.subject);
    setBody(draft.body);
    setSubmitError(null);
  }, [candidate, job, decision]);

  if (!candidate || !decision) return null;

  const handleSlotChange = (slot: string) => {
    setSelectedSlot(slot);
    const draft = draftDecisionEmail(candidate, job, decision, slot);
    setSubject(draft.subject);
    setBody(draft.body);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) return;
    setSubmitError(null);
    try {
      await onConfirmSend({
        candidateId: candidate.id,
        decision,
        subject: subject.trim(),
        body: body.trim(),
        scheduledSlot: decision === 'approved' ? selectedSlot : undefined,
        navigateToWorkflow: watchFlowAfter,
      });
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to dispatch decision via backend.');
    }
  };

  const isApprove = decision === 'approved';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="decision-email-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
                isApprove
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              {isApprove ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <h2
                id="decision-email-modal-title"
                className="font-display text-base font-bold text-slate-900 truncate"
              >
                {isApprove
                  ? `Approve Interview & Dispatch Invite — ${candidate.fullName}`
                  : `Reject Candidate & Dispatch Status Email — ${candidate.fullName}`}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isApprove
                  ? 'Triggers 5. Interview Scheduling Agent → 6. Communication Agent → SQLite → Dashboard'
                  : 'Triggers REJECT / HOLD → 6. Communication Agent → SQLite → Dashboard'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close decision modal"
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
          {/* Recipient Metadata */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
              <Mail className="h-3.5 w-3.5 text-slate-400" />
              To: {candidate.email}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>Role: {job.title}</span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums">Score: {candidate.overallScore}/100</span>
          </div>

          {/* Slot Picker for Approved Interviews */}
          {isApprove && (
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                <Calendar className="h-3.5 w-3.5 text-blue-700" />
                <span>Proposed Slots (5. Interview Scheduling Agent)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {candidate.proposedSlots.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => handleSlotChange(slot)}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                      selectedSlot === slot
                        ? 'bg-blue-50 border-blue-600 text-blue-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="decision-email-subject"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Email Subject (6. Communication Agent Draft)
            </label>
            <input
              id="decision-email-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="decision-email-body"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Email Message
            </label>
            <textarea
              id="decision-email-body"
              rows={7}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 leading-relaxed focus:outline-none focus:border-blue-600"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={watchFlowAfter}
              onChange={(e) => setWatchFlowAfter(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Jump to Workflow Graph to watch Phase 2 edges propagate to SQLite & Dashboard</span>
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
                isApprove
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              <Send className="h-4 w-4" />
              <span>
                {isSubmitting
                  ? 'Dispatching...'
                  : isApprove
                    ? 'Confirm Approval & Send Email'
                    : 'Confirm Rejection & Send Email'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
