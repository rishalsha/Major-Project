import { useMemo, useState } from 'react';
import { ArrowRight, Download, Plus, Search, Trash2, Users } from 'lucide-react';
import { Candidate, JobPosting } from '../types/hireiq';

interface JobsViewProps {
  jobs: JobPosting[];
  candidates: Candidate[];
  activeJobId: string;
  onOpenWorkflow: (jobId: string) => void;
  onOpenCandidates: (jobId: string) => void;
  onOpenNewRun: () => void;
  onExportCsv?: (job: JobPosting) => void;
  onDeleteJob?: (job: JobPosting) => void;
}

type StatusFilter = 'all' | 'screening' | 'awaiting_review' | 'completed';

export function JobsView({
  jobs,
  candidates,
  activeJobId,
  onOpenWorkflow,
  onOpenCandidates,
  onOpenNewRun,
  onExportCsv,
  onDeleteJob,
}: JobsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== 'all' && job.status !== statusFilter) return false;
      if (!q) return true;
      return (
        job.title.toLowerCase().includes(q) ||
        job.department.toLowerCase().includes(q) ||
        job.location.toLowerCase().includes(q)
      );
    });
  }, [jobs, searchQuery, statusFilter]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Jobs Directory
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Manage job descriptions, rubric weights extracted by Agent 1, and attached resume screening batches.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenNewRun}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          <span>Upload JD & Resumes</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="jobs-search" className="sr-only">
            Search jobs
          </label>
          <input
            id="jobs-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search role, department, or location..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
        </div>

        <div
          role="group"
          aria-label="Filter jobs by status"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start w-full md:w-auto"
        >
          {(
            [
              { id: 'all', label: 'All Roles' },
              { id: 'awaiting_review', label: 'Awaiting Review' },
              { id: 'screening', label: 'Screening' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Job Cards List */}
      {filteredJobs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <h2 className="font-display text-base font-semibold text-slate-900">
            No matching job postings found
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Adjust your search filter or upload a new job description and resume set.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('all');
            }}
            className="mt-4 px-4 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredJobs.map((job) => {
            const jobCandidates = candidates.filter((c) => c.jobId === job.id);
            const pendingCount = jobCandidates.filter((c) => c.decision === 'pending').length;
            const approvedCount = jobCandidates.filter((c) => c.decision === 'approved').length;
            const isSelected = job.id === activeJobId;

            return (
              <article
                key={job.id}
                className={`bg-white border rounded-xl p-6 transition-colors ${
                  isSelected ? 'border-blue-300' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
                  <div className="space-y-2.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{job.department}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.employmentType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Posted {job.createdAt}</span>
                    </div>

                    <h2 className="font-display text-xl font-bold text-slate-900">
                      {job.title}
                    </h2>

                    <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
                      {job.description}
                    </p>

                    {/* Agent 1 Extracted Rubric Weights */}
                    <div className="pt-2">
                      <div className="text-xs font-semibold text-slate-500 mb-2">
                        JD Analysis Agent Rubric Weights
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-700">
                        {job.weights.map((w) => (
                          <span key={w.criterion} className="inline-flex items-center gap-1.5">
                            <span>{w.criterion}</span>
                            <span className="font-mono font-semibold text-blue-700 tabular-nums">
                              {w.weight}%
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Right Summary & Actions */}
                  <div className="lg:w-72 shrink-0 flex flex-col justify-between gap-5 lg:border-l lg:border-slate-100 lg:pl-6">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <div className="text-xs text-slate-500">Valid Resumes</div>
                        <div className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
                          {job.validResumesCount}
                          <span className="text-xs font-normal text-slate-400">
                            /{job.uploadedResumesCount}
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Fairness Pass</div>
                        <div
                          className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                            job.fairnessPassRate >= 80
                              ? 'text-emerald-700'
                              : job.fairnessPassRate >= 50
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {job.fairnessPassRate}%
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Shortlisted</div>
                        <div className="mt-0.5 font-mono text-sm font-semibold text-slate-800 tabular-nums">
                          {jobCandidates.length} ranked
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Decisions</div>
                        <div className="mt-0.5 font-mono text-sm font-semibold text-slate-800 tabular-nums">
                          {approvedCount} hired · {pendingCount} open
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenWorkflow(job.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <span>Workflow</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenCandidates(job.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>Candidates</span>
                      </button>
                    </div>
                    {job.backendSessionId && (onExportCsv || onDeleteJob) && (
                      <div className="flex items-center gap-2">
                        {onExportCsv && (
                          <button
                            type="button"
                            onClick={() => onExportCsv(job)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 hover:text-slate-900 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Export CSV</span>
                          </button>
                        )}
                        {onDeleteJob && (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete "${job.title}" and all its candidates, slots, and audit logs?`)) {
                                onDeleteJob(job);
                              }
                            }}
                            aria-label={`Delete ${job.title}`}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
