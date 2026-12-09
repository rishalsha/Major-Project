import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Mail, RefreshCw, RotateCcw, Send, X } from 'lucide-react';
import { JobPosting, ScheduledSlotItem } from '../types/hireiq';

interface SlotConfirmationModalProps {
  open: boolean;
  job: JobPosting;
  slots: ScheduledSlotItem[];
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmSlots: (slots: ScheduledSlotItem[]) => Promise<void> | void;
  onRequestNewAvailability: (payload: {
    newIcalUrl?: string;
    manualSlots?: ScheduledSlotItem[];
  }) => Promise<void> | void;
  onReturnToRecruiter: () => Promise<void> | void;
  onPollImapReplies?: () => Promise<any>;
  onSubmitInboundReply?: (payload: {
    candidateEmail: string;
    subject: string;
    body: string;
  }) => Promise<any>;
}

export function SlotConfirmationModal({
  open,
  job,
  slots,
  isSubmitting = false,
  onClose,
  onConfirmSlots,
  onRequestNewAvailability,
  onReturnToRecruiter,
  onPollImapReplies,
  onSubmitInboundReply,
}: SlotConfirmationModalProps) {
  const [editableSlots, setEditableSlots] = useState<ScheduledSlotItem[]>([]);
  const [newIcalUrl, setNewIcalUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [replyCandidateEmail, setReplyCandidateEmail] = useState('');
  const [replySubject, setReplySubject] = useState('Re: Interview Invitation');
  const [replyBody, setReplyBody] = useState('');
  const [replyFeedback, setReplyFeedback] = useState<string | null>(null);
  const [isProcessingReply, setIsProcessingReply] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEditableSlots(slots.map((s) => ({ ...s })));
    setNewIcalUrl(job.icalUrl || '');
    setReplyCandidateEmail(slots[0]?.candidate_email || '');
    setReplyFeedback(null);
    setErrorMsg(null);
  }, [open, slots, job.icalUrl]);

  if (!open) return null;

  const updateField = (
    idx: number,
    field: 'interview_date' | 'interview_time' | 'meeting_link',
    value: string
  ) => {
    setEditableSlots((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const handleConfirm = async () => {
    setErrorMsg(null);
    try {
      await onConfirmSlots(editableSlots);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to confirm interview slots.');
    }
  };

  const handleRequestAvailability = async () => {
    setErrorMsg(null);
    try {
      const trimmedUrl = newIcalUrl.trim();
      await onRequestNewAvailability({
        newIcalUrl: trimmedUrl || undefined,
        manualSlots: trimmedUrl ? undefined : editableSlots,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to re-schedule availability.');
    }
  };

  const handleReturn = async () => {
    setErrorMsg(null);
    try {
      await onReturnToRecruiter();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to return to recruiter review.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="slot-confirmation-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg flex items-center justify-center shrink-0 bg-amber-50 text-amber-700 border border-amber-200">
              <Calendar className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="slot-confirmation-modal-title"
                className="font-display text-base font-bold text-slate-900 truncate"
              >
                Slot Confirmation &amp; Availability Gate
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {job.title} · Confirm proposed interview slots or loop back with new availability
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close slot confirmation modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5 space-y-5 text-xs text-slate-700">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg">
              {errorMsg}
            </div>
          )}

          {editableSlots.length === 0 ? (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-950">
              No slots were automatically allocated from the calendar feed. Provide a new iCal URL
              below to re-run scheduling.
            </div>
          ) : (
            <div className="space-y-3">
              {editableSlots.map((slot, idx) => (
                <div
                  key={slot.candidate_uid || idx}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 text-sm">
                      {slot.candidate_name || slot.candidate_uid}
                    </div>
                    <div className="flex items-center gap-2">
                      {slot.panel_name && (
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-600">
                          Panel {slot.panel_name}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                          slot.calendar_source === 'google_calendar'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {slot.calendar_source === 'google_calendar'
                          ? 'iCal Feed'
                          : 'Fallback / Manual'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <label className="space-y-1">
                      <span className="block text-[11px] font-medium text-slate-500">Date</span>
                      <input
                        type="text"
                        value={slot.interview_date || ''}
                        onChange={(e) => updateField(idx, 'interview_date', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] font-medium text-slate-500">Time</span>
                      <input
                        type="text"
                        value={slot.interview_time || ''}
                        onChange={(e) => updateField(idx, 'interview_time', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] font-medium text-slate-500">
                        Meeting Link
                      </span>
                      <input
                        type="text"
                        value={slot.meeting_link || ''}
                        onChange={(e) => updateField(idx, 'meeting_link', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="border border-slate-200 rounded-xl p-4 space-y-2.5 bg-slate-50/60">
            <div className="font-semibold text-slate-800">
              Request New Availability (optional new calendar iCal URL)
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={newIcalUrl}
                onChange={(e) => setNewIcalUrl(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/..."
                className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleRequestAvailability}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Re-run Scheduling</span>
              </button>
            </div>
          </div>

          {(onPollImapReplies || onSubmitInboundReply) && (
            <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Mail className="h-3.5 w-3.5 text-blue-700" />
                  <span>Candidate Email Replies (IMAP Poll / Inbound Reply)</span>
                </div>
                {onPollImapReplies && (
                  <button
                    type="button"
                    disabled={isSubmitting || isProcessingReply}
                    onClick={async () => {
                      setErrorMsg(null);
                      setReplyFeedback(null);
                      setIsProcessingReply(true);
                      try {
                        const res = await onPollImapReplies();
                        if (res?.configured === false) {
                          setReplyFeedback(
                            res?.reason || 'IMAP not configured in SMTP/IMAP Settings.'
                          );
                        } else {
                          setReplyFeedback(
                            `Polled IMAP inbox: ${res?.matched_replies ?? 0} candidate reply(ies) processed.`
                          );
                        }
                      } catch (err: any) {
                        setErrorMsg(err?.message || 'Failed to poll IMAP replies.');
                      } finally {
                        setIsProcessingReply(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Poll IMAP Inbox</span>
                  </button>
                )}
              </div>

              {replyFeedback && (
                <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">
                  {replyFeedback}
                </div>
              )}

              {onSubmitInboundReply && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="email"
                    value={replyCandidateEmail}
                    onChange={(e) => setReplyCandidateEmail(e.target.value)}
                    placeholder="Candidate email address"
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    value={replySubject}
                    onChange={(e) => setReplySubject(e.target.value)}
                    placeholder="Email subject"
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <textarea
                    rows={2}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Paste candidate reply (e.g., 'Confirmed!' or 'Can we reschedule to 2026-12-20 at 14:30?')"
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      disabled={
                        isSubmitting ||
                        isProcessingReply ||
                        !replyCandidateEmail.trim() ||
                        !replyBody.trim()
                      }
                      onClick={async () => {
                        setErrorMsg(null);
                        setReplyFeedback(null);
                        setIsProcessingReply(true);
                        try {
                          const res = await onSubmitInboundReply({
                            candidateEmail: replyCandidateEmail.trim(),
                            subject: replySubject.trim() || 'Re: Interview Invitation',
                            body: replyBody.trim(),
                          });
                          const intent = res?.parsed_reply?.intent || 'processed';
                          setReplyFeedback(`Inbound reply classified as "${intent}".`);
                          setReplyBody('');
                        } catch (err: any) {
                          setErrorMsg(err?.message || 'Failed to process inbound candidate reply.');
                        } finally {
                          setIsProcessingReply(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-50"
                    >
                      <Send className="h-3 w-3" />
                      <span>Process Inbound Reply</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleReturn}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Return to Recruiter</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Inspect Graph
            </button>
            <button
              type="button"
              disabled={isSubmitting || editableSlots.length === 0}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isSubmitting ? 'Confirming...' : 'Confirm Slots & Send Invites'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
