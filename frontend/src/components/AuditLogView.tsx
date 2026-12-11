import { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Mail, Search, Send, Settings, X } from 'lucide-react';
import {
  CalendarSettings,
  fetchCalendarSettings,
  fetchSmtpSettings,
  saveCalendarSettings,
  saveSmtpSettings,
  sendSmtpTestEmail,
  SmtpSettings,
} from '../api/hireiqApi';
import { AuditLogEntry, DispatchedEmail } from '../types/hireiq';

interface AuditLogViewProps {
  auditLogs: AuditLogEntry[];
  emails: DispatchedEmail[];
}

export function AuditLogView({ auditLogs, emails }: AuditLogViewProps) {
  const [activeTab, setActiveTab] = useState<'emails' | 'audit'>('emails');
  const [query, setQuery] = useState('');
  const [smtpSettings, setSmtpSettings] = useState<SmtpSettings | null>(null);
  const [smtpModalOpen, setSmtpModalOpen] = useState(false);
  const [smtpPasswordInput, setSmtpPasswordInput] = useState('');
  const [testRecipient, setTestRecipient] = useState('');
  const [smtpFeedback, setSmtpFeedback] = useState<string | null>(null);
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);

  const [calendarSettings, setCalendarSettings] = useState<CalendarSettings | null>(null);
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const [googleClientIdInput, setGoogleClientIdInput] = useState('');
  const [googleClientSecretInput, setGoogleClientSecretInput] = useState('');
  const [googleRefreshTokenInput, setGoogleRefreshTokenInput] = useState('');
  const [calendarFeedback, setCalendarFeedback] = useState<string | null>(null);
  const [isSavingCalendar, setIsSavingCalendar] = useState(false);

  useEffect(() => {
    fetchSmtpSettings()
      .then((cfg) => setSmtpSettings(cfg))
      .catch(() => {});
    fetchCalendarSettings()
      .then((cfg) => setCalendarSettings(cfg))
      .catch(() => {});
  }, []);

  const filteredEmails = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return emails;
    return emails.filter(
      (e) =>
        e.candidateName.toLowerCase().includes(q) ||
        e.recipientEmail.toLowerCase().includes(q) ||
        e.subject.toLowerCase().includes(q)
    );
  }, [emails, query]);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.agentOrActor.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.jobTitle.toLowerCase().includes(q) ||
        (l.candidateName?.toLowerCase().includes(q) ?? false) ||
        l.details.toLowerCase().includes(q)
    );
  }, [auditLogs, query]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            SQLite Audit Trail & Dispatched Emails
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Persistent record of scores, human decisions, fairness flags, and emails dispatched by 6. Communication Agent.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start">
          <button
            type="button"
            onClick={() => {
              setSmtpFeedback(null);
              setSmtpModalOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              smtpSettings && !smtpSettings.test_mode && smtpSettings.has_credentials
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>
              {smtpSettings && !smtpSettings.test_mode && smtpSettings.has_credentials
                ? 'SMTP / IMAP Live'
                : 'SMTP: Test Mode (.eml Outbox)'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCalendarFeedback(null);
              setCalendarModalOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              calendarSettings?.has_google_credentials || calendarSettings?.ical_url
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>
              {calendarSettings?.has_google_credentials
                ? 'Google Calendar Connected'
                : 'Calendar Settings'}
            </span>
          </button>

          <div
            role="tablist"
            aria-label="Audit and email tabs"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'emails'}
              onClick={() => setActiveTab('emails')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                activeTab === 'emails'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dispatched Emails ({emails.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              onClick={() => setActiveTab('audit')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                activeTab === 'audit'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              SQLite Audit Logs ({auditLogs.length})
            </button>
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <label htmlFor="audit-search" className="sr-only">
          Search audit logs and emails
        </label>
        <input
          id="audit-search"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search candidate, email subject, agent, or action..."
          className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
        />
      </div>

      {activeTab === 'emails' ? (
        <section className="space-y-4">
          {filteredEmails.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Mail className="h-6 w-6 text-slate-400 mx-auto" />
              <p className="mt-2 text-sm font-semibold text-slate-900">
                No dispatched emails yet
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Approve (✓) or reject (✗) a candidate in the Candidates studio to send an automated email.
              </p>
            </div>
          ) : (
            filteredEmails.map((email) => (
              <article
                key={email.id}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      {email.subject}
                    </h2>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{email.candidateName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{email.recipientEmail}</span>
                      {email.scheduledSlot && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 font-medium">
                            Slot: {email.scheduledSlot}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                        email.deliveryStatus === 'sent'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {email.deliveryStatus === 'sent' ? 'Sent via SMTP' : 'Test Mode (.eml)'}
                    </span>
                    <span
                      className={`font-semibold ${
                        email.decision === 'approved' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {email.decision === 'approved' ? 'Interview Invite' : 'Rejection Notice'}
                    </span>
                    <span className="font-mono text-slate-400 tabular-nums">{email.sentAt}</span>
                  </div>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 leading-relaxed">
                  {email.body}
                </pre>
              </article>
            ))
          )}
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100">
            {filteredLogs.map((entry) => (
              <div key={entry.id} className="p-4 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {entry.timestamp}
                  </span>
                  <span
                    className={`font-semibold ${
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
                </div>
                <div className="font-semibold text-slate-900">
                  {entry.agentOrActor} · <span className="font-normal text-slate-700">{entry.action}</span>
                </div>
                <div className="text-slate-600">
                  {entry.jobTitle}
                  {entry.candidateName ? ` · ${entry.candidateName}` : ''}
                </div>
                <div className="text-slate-500 break-words">{entry.details}</div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse table-fixed">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4 w-36">Timestamp</th>
                  <th className="py-3 px-4 w-36">Agent / Actor</th>
                  <th className="py-3 px-4 w-44">Role & Candidate</th>
                  <th className="py-3 px-4">Action & Details</th>
                  <th className="py-3 px-4 w-24 text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLogs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {entry.timestamp}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-900 break-words">
                      {entry.agentOrActor}
                    </td>
                    <td className="py-3.5 px-4 break-words">
                      <div className="text-xs font-medium text-slate-800">{entry.jobTitle}</div>
                      {entry.candidateName && (
                        <div className="text-xs text-slate-500">{entry.candidateName}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 break-words">
                      <div className="text-xs font-medium text-slate-900">{entry.action}</div>
                      <div className="text-xs text-slate-500 mt-0.5 break-words">{entry.details}</div>
                    </td>
                    <td className="py-3.5 px-4 text-right text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          entry.outcome === 'Approved'
                            ? 'text-emerald-700'
                            : entry.outcome === 'Rejected'
                              ? 'text-rose-700'
                              : entry.outcome === 'Flagged'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                        }
                      >
                        {entry.outcome}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {smtpModalOpen && smtpSettings && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="smtp-settings-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Settings className="h-4 w-4 text-blue-700" />
                <h2
                  id="smtp-settings-modal-title"
                  className="font-display text-base font-bold text-slate-900"
                >
                  SMTP Email Configuration
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSmtpModalOpen(false)}
                aria-label="Close SMTP settings dialog"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {smtpFeedback && (
                <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-blue-700 shrink-0" />
                  <span>{smtpFeedback}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Sender Name</span>
                  <input
                    type="text"
                    value={smtpSettings.sender_name}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, sender_name: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Sender Email</span>
                  <input
                    type="email"
                    value={smtpSettings.sender_email}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, sender_email: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">SMTP Server</span>
                  <input
                    type="text"
                    value={smtpSettings.smtp_server}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, smtp_server: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">SMTP Port</span>
                  <input
                    type="number"
                    value={smtpSettings.smtp_port}
                    onChange={(e) =>
                      setSmtpSettings({
                        ...smtpSettings,
                        smtp_port: Number(e.target.value) || 587,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">SMTP Username</span>
                  <input
                    type="text"
                    value={smtpSettings.smtp_username}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, smtp_username: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">
                    SMTP Password {smtpSettings.has_credentials ? '(saved)' : ''}
                  </span>
                  <input
                    type="password"
                    value={smtpPasswordInput}
                    onChange={(e) => setSmtpPasswordInput(e.target.value)}
                    placeholder={smtpSettings.has_credentials ? 'Leave blank to keep' : 'App password'}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">IMAP Server (Replies)</span>
                  <input
                    type="text"
                    value={smtpSettings.imap_server || ''}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, imap_server: e.target.value })
                    }
                    placeholder="imap.gmail.com"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">IMAP Port</span>
                  <input
                    type="number"
                    value={smtpSettings.imap_port || 993}
                    onChange={(e) =>
                      setSmtpSettings({
                        ...smtpSettings,
                        imap_port: Number(e.target.value) || 993,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpSettings.use_tls}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, use_tls: e.target.checked })
                    }
                  />
                  <span>Use STARTTLS</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smtpSettings.test_mode}
                    onChange={(e) =>
                      setSmtpSettings({ ...smtpSettings, test_mode: e.target.checked })
                    }
                  />
                  <span>Test Mode (save local .eml outbox without SMTP send)</span>
                </label>
              </div>

              <div className="border-t border-slate-200 pt-3 flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder="Send test email to..."
                  className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  disabled={isSavingSmtp || !testRecipient.trim()}
                  onClick={async () => {
                    setIsSavingSmtp(true);
                    try {
                      const res = await sendSmtpTestEmail(testRecipient.trim());
                      setSmtpFeedback(
                        res.emails_sent > 0
                          ? res.test_mode
                            ? 'Test email written to output/outbox (.eml) in Test Mode.'
                            : 'Real SMTP test email sent successfully.'
                          : `Failed: ${res.failed_emails?.[0]?.reason || 'SMTP error'}`
                      );
                    } finally {
                      setIsSavingSmtp(false);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send Test</span>
                </button>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSmtpModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isSavingSmtp}
                onClick={async () => {
                  setIsSavingSmtp(true);
                  try {
                    const updated = await saveSmtpSettings({
                      sender_email: smtpSettings.sender_email,
                      sender_name: smtpSettings.sender_name,
                      smtp_server: smtpSettings.smtp_server,
                      smtp_port: smtpSettings.smtp_port,
                      smtp_username: smtpSettings.smtp_username,
                      smtp_password: smtpPasswordInput || undefined,
                      imap_server: smtpSettings.imap_server,
                      imap_port: smtpSettings.imap_port,
                      use_tls: smtpSettings.use_tls,
                      test_mode: smtpSettings.test_mode,
                    });
                    setSmtpSettings(updated);
                    setSmtpPasswordInput('');
                    setSmtpFeedback('SMTP configuration saved.');
                  } finally {
                    setIsSavingSmtp(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
              >
                {isSavingSmtp ? 'Saving...' : 'Save SMTP Settings'}
              </button>
            </div>
          </div>
        </div>
      )}

      {calendarModalOpen && calendarSettings && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="calendar-settings-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Calendar className="h-4 w-4 text-blue-700" />
                <h2
                  id="calendar-settings-modal-title"
                  className="font-display text-base font-bold text-slate-900"
                >
                  Calendar & Google Calendar API Configuration
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCalendarModalOpen(false)}
                aria-label="Close calendar settings dialog"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {calendarFeedback && (
                <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-blue-700 shrink-0" />
                  <span>{calendarFeedback}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-medium text-slate-700">Default iCal Feed URL</span>
                  <input
                    type="url"
                    value={calendarSettings.ical_url}
                    onChange={(e) =>
                      setCalendarSettings({ ...calendarSettings, ical_url: e.target.value })
                    }
                    placeholder="https://calendar.google.com/calendar/ical/..."
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Google Calendar ID</span>
                  <input
                    type="text"
                    value={calendarSettings.google_calendar_id}
                    onChange={(e) =>
                      setCalendarSettings({
                        ...calendarSettings,
                        google_calendar_id: e.target.value,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Timezone</span>
                  <input
                    type="text"
                    value={calendarSettings.timezone}
                    onChange={(e) =>
                      setCalendarSettings({ ...calendarSettings, timezone: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Duration (mins)</span>
                  <input
                    type="number"
                    value={calendarSettings.interview_duration_minutes}
                    onChange={(e) =>
                      setCalendarSettings({
                        ...calendarSettings,
                        interview_duration_minutes: Number(e.target.value) || 60,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Buffer (mins)</span>
                  <input
                    type="number"
                    value={calendarSettings.buffer_minutes}
                    onChange={(e) =>
                      setCalendarSettings({
                        ...calendarSettings,
                        buffer_minutes: Number(e.target.value) || 15,
                      })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Work Hours Start</span>
                  <input
                    type="text"
                    value={calendarSettings.work_hours_start}
                    onChange={(e) =>
                      setCalendarSettings({ ...calendarSettings, work_hours_start: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Work Hours End</span>
                  <input
                    type="text"
                    value={calendarSettings.work_hours_end}
                    onChange={(e) =>
                      setCalendarSettings({ ...calendarSettings, work_hours_end: e.target.value })
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-medium text-slate-700">
                    Google OAuth Client ID {calendarSettings.has_google_credentials ? '(configured)' : ''}
                  </span>
                  <input
                    type="text"
                    value={googleClientIdInput}
                    onChange={(e) => setGoogleClientIdInput(e.target.value)}
                    placeholder={
                      calendarSettings.has_google_credentials
                        ? 'Leave blank to keep existing'
                        : 'xxx.apps.googleusercontent.com'
                    }
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Google Client Secret</span>
                  <input
                    type="password"
                    value={googleClientSecretInput}
                    onChange={(e) => setGoogleClientSecretInput(e.target.value)}
                    placeholder="Leave blank to keep existing"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Google Refresh Token</span>
                  <input
                    type="password"
                    value={googleRefreshTokenInput}
                    onChange={(e) => setGoogleRefreshTokenInput(e.target.value)}
                    placeholder="Leave blank to keep existing"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={calendarSettings.allow_fallback_slots}
                  onChange={(e) =>
                    setCalendarSettings({
                      ...calendarSettings,
                      allow_fallback_slots: e.target.checked,
                    })
                  }
                />
                <span>
                  Allow synthetic fallback slots when live iCal feed has no openings
                </span>
              </label>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCalendarModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isSavingCalendar}
                onClick={async () => {
                  setIsSavingCalendar(true);
                  try {
                    const updated = await saveCalendarSettings({
                      ical_url: calendarSettings.ical_url,
                      google_calendar_id: calendarSettings.google_calendar_id,
                      google_client_id: googleClientIdInput || undefined,
                      google_client_secret: googleClientSecretInput || undefined,
                      google_refresh_token: googleRefreshTokenInput || undefined,
                      timezone: calendarSettings.timezone,
                      interview_duration_minutes: calendarSettings.interview_duration_minutes,
                      buffer_minutes: calendarSettings.buffer_minutes,
                      work_hours_start: calendarSettings.work_hours_start,
                      work_hours_end: calendarSettings.work_hours_end,
                      allow_fallback_slots: calendarSettings.allow_fallback_slots,
                    });
                    setCalendarSettings(updated);
                    setGoogleClientIdInput('');
                    setGoogleClientSecretInput('');
                    setGoogleRefreshTokenInput('');
                    setCalendarFeedback('Calendar settings saved.');
                  } finally {
                    setIsSavingCalendar(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60"
              >
                {isSavingCalendar ? 'Saving...' : 'Save Calendar Settings'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
