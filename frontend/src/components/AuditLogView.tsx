import { useMemo, useState } from 'react';
import { Mail, Search } from 'lucide-react';
import { AuditLogEntry, DispatchedEmail } from '../types/hireiq';

interface AuditLogViewProps {
  auditLogs: AuditLogEntry[];
  emails: DispatchedEmail[];
}

export function AuditLogView({ auditLogs, emails }: AuditLogViewProps) {
  const [activeTab, setActiveTab] = useState<'emails' | 'audit'>('emails');
  const [query, setQuery] = useState('');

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

        <div
          role="tablist"
          aria-label="Audit and email tabs"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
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
                  <div className="flex items-center gap-3 shrink-0 text-xs">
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
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Timestamp</th>
                  <th className="py-3 px-4">Agent / Actor</th>
                  <th className="py-3 px-4">Role & Candidate</th>
                  <th className="py-3 px-4">Action & Details</th>
                  <th className="py-3 px-6 text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLogs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {entry.timestamp}
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {entry.agentOrActor}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-medium text-slate-800">{entry.jobTitle}</div>
                      {entry.candidateName && (
                        <div className="text-xs text-slate-500">{entry.candidateName}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 max-w-md">
                      <div className="text-xs font-medium text-slate-900">{entry.action}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{entry.details}</div>
                    </td>
                    <td className="py-3.5 px-6 text-right text-xs font-semibold whitespace-nowrap">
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
    </div>
  );
}
