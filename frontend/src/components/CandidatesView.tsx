import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { Candidate, DispatchedEmail, JobPosting } from '../types/hireiq';

interface CandidatesViewProps {
  job: JobPosting;
  candidates: Candidate[];
  emails: DispatchedEmail[];
  initialSelectedCandidateId?: string | null;
  onStartDecision: (candidate: Candidate, decision: 'approved' | 'rejected') => void;
  onViewWorkflow: () => void;
}

type CandidateFilter = 'all' | 'pending' | 'flagged' | 'approved' | 'rejected';

export function CandidatesView({
  job,
  candidates,
  emails,
  initialSelectedCandidateId,
  onStartDecision,
  onViewWorkflow,
}: CandidatesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<CandidateFilter>('all');
  const [anonymizedPreview, setAnonymizedPreview] = useState(false);

  const sortedCandidates = useMemo(
    () => [...candidates].sort((a, b) => a.rank - b.rank),
    [candidates]
  );

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedCandidates.filter((c) => {
      if (filter === 'pending' && c.decision !== 'pending') return false;
      if (filter === 'flagged' && c.fairnessStatus !== 'flagged_manual_review') return false;
      if (filter === 'approved' && c.decision !== 'approved') return false;
      if (filter === 'rejected' && c.decision !== 'rejected') return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.anonymizedToken.toLowerCase().includes(q) ||
        c.currentRole.toLowerCase().includes(q) ||
        c.skills.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [sortedCandidates, searchQuery, filter]);

  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedCandidateId ?? sortedCandidates[0]?.id ?? null
  );

  useEffect(() => {
    if (
      initialSelectedCandidateId &&
      sortedCandidates.some((c) => c.id === initialSelectedCandidateId)
    ) {
      setSelectedId(initialSelectedCandidateId);
      return;
    }
    if (!selectedId || !sortedCandidates.some((c) => c.id === selectedId)) {
      setSelectedId(sortedCandidates[0]?.id ?? null);
    }
  }, [initialSelectedCandidateId, sortedCandidates, selectedId]);

  const selectedCandidate =
    filteredCandidates.find((c) => c.id === selectedId) ??
    filteredCandidates[0] ??
    null;

  const sentEmailForSelected = selectedCandidate
    ? emails.find((e) => e.candidateId === selectedCandidate.id)
    : undefined;

  const displayName = (c: Candidate) =>
    anonymizedPreview ? c.anonymizedToken : c.fullName;

  return (
    <div className="max-w-[1520px] mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Ranked Applicants & Final Decisions
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {job.title} · Final shortlist evaluated by Agents 1–4 and audited for counterfactual fairness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAnonymizedPreview((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {anonymizedPreview ? (
              <>
                <Eye className="h-3.5 w-3.5 text-blue-700" />
                <span>Show Candidate Identities</span>
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5 text-slate-500" />
                <span>Blind Review Mode</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onViewWorkflow}
            className="px-3.5 py-2 text-xs font-semibold text-blue-700 bg-white border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 rounded-lg transition-colors whitespace-nowrap"
          >
            View Workflow Graph
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="candidate-search" className="sr-only">
            Search candidates
          </label>
          <input
            id="candidate-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by name, token, role, or skill..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
        </div>

        <div
          role="group"
          aria-label="Filter candidates by status"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start overflow-x-auto max-w-full"
        >
          {(
            [
              { id: 'all', label: `All (${sortedCandidates.length})` },
              {
                id: 'pending',
                label: `Pending (${sortedCandidates.filter((c) => c.decision === 'pending').length})`,
              },
              {
                id: 'flagged',
                label: `Manual Queue (${sortedCandidates.filter((c) => c.fairnessStatus === 'flagged_manual_review').length})`,
              },
              {
                id: 'approved',
                label: `Approved (${sortedCandidates.filter((c) => c.decision === 'approved').length})`,
              },
              {
                id: 'rejected',
                label: `Rejected (${sortedCandidates.filter((c) => c.decision === 'rejected').length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Master-Detail Split */}
      {filteredCandidates.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <h2 className="font-display text-base font-semibold text-slate-900">
            No candidates match this filter
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Reset the status filter or search query to inspect the full ranked shortlist.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setSearchQuery('');
            }}
            className="mt-4 px-4 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg"
          >
            Show all candidates
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Ranked Applicant List */}
          <section
            aria-label="Ranked applicant list"
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold text-slate-700">Ranked Shortlist</span>
              <span className="font-mono tabular-nums">Ordered by Weighted Score</span>
            </div>

            <ul className="divide-y divide-slate-100">
              {filteredCandidates.map((cand) => {
                const isSelected = selectedCandidate?.id === cand.id;
                return (
                  <li key={cand.id}>
                    <div
                      className={`px-5 py-4 transition-colors ${
                        isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedId(cand.id)}
                          className="text-left flex-1 min-w-0 focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-400 tabular-nums">
                              #{cand.rank}
                            </span>
                            <span className="font-display text-sm font-bold text-slate-900 truncate">
                              {displayName(cand)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            {cand.currentRole}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {cand.overallScore}/100
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            {cand.fairnessStatus === 'flagged_manual_review' ? (
                              <span className="text-amber-700 font-medium">Manual review</span>
                            ) : (
                              <span className="text-emerald-700">Fairness pass</span>
                            )}
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            {cand.decision === 'approved' && (
                              <span className="font-semibold text-emerald-700">Approved</span>
                            )}
                            {cand.decision === 'rejected' && (
                              <span className="font-semibold text-rose-700">Rejected</span>
                            )}
                            {cand.decision === 'pending' && (
                              <span className="text-slate-500">Pending</span>
                            )}
                          </div>
                        </button>

                        {/* Quick Tick (✓) and Cross (✗) Decision Buttons right on row */}
                        <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(cand.id);
                              onStartDecision(cand, 'approved');
                            }}
                            aria-label={`Approve ${cand.fullName}`}
                            title="Approve & Send Interview Invite"
                            className={`h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                              cand.decision === 'approved'
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-white border-slate-200 text-emerald-700 hover:bg-emerald-50 hover:border-emerald-300'
                            }`}
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(cand.id);
                              onStartDecision(cand, 'rejected');
                            }}
                            aria-label={`Reject ${cand.fullName}`}
                            title="Reject & Send Status Email"
                            className={`h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                              cand.decision === 'rejected'
                                ? 'bg-rose-600 border-rose-600 text-white'
                                : 'bg-white border-slate-200 text-rose-700 hover:bg-rose-50 hover:border-rose-300'
                            }`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Right Column: Full Candidate Evaluation Dossier */}
          {selectedCandidate && (
            <section
              aria-label="Candidate evaluation dossier"
              className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              {/* Dossier Top Header + Primary Decision Controls */}
              <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-blue-700 tabular-nums">
                      Rank #{selectedCandidate.rank}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{selectedCandidate.anonymizedToken}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedCandidate.yearsExperience} yrs experience</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedCandidate.location}</span>
                  </div>

                  <h2 className="font-display text-2xl font-bold text-slate-900 mt-1">
                    {displayName(selectedCandidate)}
                  </h2>
                  <p className="text-sm text-slate-600 mt-0.5">
                    {selectedCandidate.currentRole} · {selectedCandidate.education}
                  </p>
                  {!anonymizedPreview && (
                    <p className="text-xs font-mono text-slate-500 mt-1">
                      {selectedCandidate.email} · {selectedCandidate.resumeFileName}
                    </p>
                  )}
                </div>

                {/* Final Decision Buttons: Tick (✓) & Cross (✗) */}
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartDecision(selectedCandidate, 'approved')}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                      selectedCandidate.decision === 'approved'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    <Check className="h-4 w-4 shrink-0" />
                    <span>
                      {selectedCandidate.decision === 'approved'
                        ? 'Approved (Resend)'
                        : 'Accept & Schedule'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onStartDecision(selectedCandidate, 'rejected')}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg border transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 ${
                      selectedCandidate.decision === 'rejected'
                        ? 'bg-rose-700 border-rose-700 text-white'
                        : 'bg-white border-rose-300 text-rose-700 hover:bg-rose-50'
                    }`}
                  >
                    <X className="h-4 w-4 shrink-0" />
                    <span>
                      {selectedCandidate.decision === 'rejected'
                        ? 'Rejected'
                        : 'Reject'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Decision Confirmation Notice if Already Decided */}
              {selectedCandidate.decision !== 'pending' && (
                <div
                  className={`px-6 py-3 border-b text-xs flex flex-wrap items-center justify-between gap-2 ${
                    selectedCandidate.decision === 'approved'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center gap-2 font-medium">
                    {selectedCandidate.decision === 'approved' ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-700 shrink-0" />
                    )}
                    <span>
                      {selectedCandidate.decision === 'approved'
                        ? `Interview invitation dispatched${selectedCandidate.selectedSlot ? ` for ${selectedCandidate.selectedSlot}` : ''}`
                        : 'Rejection status email dispatched by 6. Communication Agent'}
                    </span>
                  </div>
                  {sentEmailForSelected && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-slate-600 tabular-nums">
                      <Mail className="h-3.5 w-3.5" />
                      Sent {sentEmailForSelected.sentAt}
                    </span>
                  )}
                </div>
              )}

              {/* Dossier Body */}
              <div className="p-6 space-y-7">
                {/* Score Overview + Rubric Breakdown */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-6 pb-6 border-b border-slate-100">
                  <div className="md:col-span-4 flex flex-col justify-between bg-slate-50 border border-slate-200 rounded-xl p-5">
                    <div>
                      <div className="text-xs font-semibold text-slate-500">
                        Composite Fit Score
                      </div>
                      <div className="mt-2 font-display text-4xl font-extrabold text-slate-900 tabular-nums">
                        {selectedCandidate.overallScore}
                        <span className="text-base font-medium text-slate-400">/100</span>
                      </div>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-200 text-xs text-slate-600">
                      Ranked #{selectedCandidate.rank} of {sortedCandidates.length} evaluated applicants
                    </div>
                  </div>

                  <div className="md:col-span-8 space-y-3">
                    <div className="text-xs font-semibold text-slate-700">
                      Agent Scoring Breakdown
                    </div>
                    {(
                      [
                        { label: 'Semantic Skills Match', val: selectedCandidate.scores.skillsMatch },
                        { label: 'Experience Alignment', val: selectedCandidate.scores.experienceAlignment },
                        { label: 'Evidence Groundedness', val: selectedCandidate.scores.evidenceStrength },
                        { label: 'Background Verification', val: selectedCandidate.scores.verificationScore },
                        { label: 'Counterfactual Fairness Consistency', val: selectedCandidate.scores.fairnessConsistency },
                      ] as const
                    ).map((row) => (
                      <div key={row.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600">{row.label}</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {row.val}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              row.val >= 90
                                ? 'bg-blue-700'
                                : row.val >= 80
                                  ? 'bg-blue-500'
                                  : 'bg-amber-500'
                            }`}
                            style={{ width: `${row.val}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Why Should We Hire This Candidate */}
                <div className="space-y-4">
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Why Hire {displayName(selectedCandidate)}
                    </h3>
                    <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
                      {selectedCandidate.whyHireSummary}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
                    <div>
                      <div className="text-xs font-semibold text-emerald-800 mb-2">
                        Key Hiring Strengths
                      </div>
                      <ul className="space-y-2 text-sm text-slate-700">
                        {selectedCandidate.strengths.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <Check className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <div className="text-xs font-semibold text-amber-800 mb-2">
                        Interview Focus & Considerations
                      </div>
                      <ul className="space-y-2 text-sm text-slate-700">
                        {selectedCandidate.considerations.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                {/* Semantic Evidence Citations (Agent 2 Output) */}
                <div className="pt-5 border-t border-slate-100 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Extracted Resume Evidence (Agent 2)
                    </h3>
                    <span className="text-xs text-slate-500">
                      Verified skills: {selectedCandidate.skills.join(' · ')}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {selectedCandidate.evidence.map((ev) => (
                      <div key={ev.requirement} className="p-4 bg-white">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">{ev.requirement}</span>
                          <span className="font-mono text-blue-700 font-semibold tabular-nums">
                            {ev.confidence}% match confidence
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
                          “{ev.matchedEvidence}”
                        </p>
                        <div className="mt-1.5 text-xs text-slate-500">
                          Source: {ev.sourceSection}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Background Verification & Fairness Audit Report */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-5 border-t border-slate-100">
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                      <span className="inline-flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0" />
                        <span>Background Verification (Agent 3 · Web Scraper)</span>
                      </span>
                      {selectedCandidate.verificationDetails && (
                        <span className="font-mono text-[11px] text-blue-700 tabular-nums">
                          Score {selectedCandidate.verificationDetails.verificationScore}/10
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {selectedCandidate.verificationSummary}
                    </p>

                    {selectedCandidate.verificationDetails?.githubMetrics && (
                      <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-2">
                        <span>
                          Repos: {selectedCandidate.verificationDetails.githubMetrics.repositories ?? 0}
                        </span>
                        <span>·</span>
                        <span>
                          Followers: {selectedCandidate.verificationDetails.githubMetrics.followers ?? 0}
                        </span>
                        {selectedCandidate.verificationDetails.githubMetrics.languages_used &&
                          selectedCandidate.verificationDetails.githubMetrics.languages_used.length > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                Langs:{' '}
                                {selectedCandidate.verificationDetails.githubMetrics.languages_used
                                  .slice(0, 4)
                                  .join(', ')}
                              </span>
                            </>
                          )}
                      </div>
                    )}

                    {selectedCandidate.verificationDetails &&
                      selectedCandidate.verificationDetails.sourceChecks.length > 0 && (
                        <div className="space-y-1.5">
                          {selectedCandidate.verificationDetails.sourceChecks.map((sc, idx) => (
                            <div
                              key={`${sc.sourceType}-${idx}`}
                              className="p-2.5 bg-white border border-slate-200 rounded-lg text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-800 uppercase text-[11px]">
                                  {sc.sourceType}
                                </span>
                                <span
                                  className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                    sc.status === 'scraped'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : sc.status === 'auth_gated'
                                        ? 'bg-amber-50 text-amber-700'
                                        : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {sc.status.toUpperCase()}
                                  {sc.httpStatus ? ` · ${sc.httpStatus}` : ''}
                                </span>
                              </div>
                              {!anonymizedPreview && sc.url && (
                                <a
                                  href={sc.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block font-mono text-[11px] text-blue-700 hover:underline truncate"
                                >
                                  {sc.url}
                                </a>
                              )}
                              {anonymizedPreview && (
                                <div className="font-mono text-[11px] text-slate-400">
                                  [REDACTED_PROFILE_URL in Blind Review]
                                </div>
                              )}
                              <div className="text-[11px] text-slate-600">{sc.summary}</div>
                              {sc.matchedSkills && sc.matchedSkills.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {sc.matchedSkills.map((sk) => (
                                    <span
                                      key={sk}
                                      className="px-1.5 py-0.5 bg-emerald-50 text-emerald-800 rounded text-[10px] font-medium"
                                    >
                                      Matched: {sk}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                    {selectedCandidate.verificationDetails &&
                      selectedCandidate.verificationDetails.claimMismatches.length > 0 && (
                        <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Notes: {selectedCandidate.verificationDetails.claimMismatches.join(' · ')}
                        </div>
                      )}
                  </div>

                  <div
                    className={`p-4 rounded-xl border ${
                      selectedCandidate.fairnessStatus === 'flagged_manual_review'
                        ? 'border-amber-200 bg-amber-50/60'
                        : 'border-emerald-200 bg-emerald-50/50'
                    }`}
                  >
                    <div
                      className={`flex items-center gap-2 text-xs font-semibold ${
                        selectedCandidate.fairnessStatus === 'flagged_manual_review'
                          ? 'text-amber-900'
                          : 'text-emerald-900'
                      }`}
                    >
                      {selectedCandidate.fairnessStatus === 'flagged_manual_review' ? (
                        <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                      )}
                      <span>
                        Fairness Audit ·{' '}
                        {selectedCandidate.fairnessStatus === 'flagged_manual_review'
                          ? 'Routed via Manual Review Queue'
                          : 'Counterfactual Pass'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-700 leading-relaxed">
                      {selectedCandidate.fairnessNote}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
