import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackendUser,
  checkBackendHealth,
  fetchCurrentUser,
  fetchDashboardBootstrap,
  getStoredToken,
  setStoredToken,
  startBackendWorkflowAsync,
  submitIncrementalDecision,
  subscribeWorkflowEvents,
} from './api/hireiqApi';
import { mapBootstrapToFrontendState } from './api/mappers';
import { AuditLogView } from './components/AuditLogView';
import { AuthModal } from './components/AuthModal';
import { CandidatesView } from './components/CandidatesView';
import { DashboardView } from './components/DashboardView';
import { DecisionEmailModal } from './components/DecisionEmailModal';
import { JobsView } from './components/JobsView';
import { NewRunModal } from './components/NewRunModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { WorkflowGraphView } from './components/WorkflowGraphView';
import {
  advanceWorkflowTick,
  createInitialWorkflowState,
} from './engine/workflowEngine';
import {
  AuditLogEntry,
  Candidate,
  DispatchedEmail,
  JobPosting,
  LiveBackgroundEvent,
  NavSection,
  UploadedResumeFile,
  WorkflowBranchConfig,
  WorkflowRunState,
} from './types/hireiq';

function formatNowStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [emails, setEmails] = useState<DispatchedEmail[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [activeJobId, setActiveJobId] = useState<string>('');
  const [focusedCandidateId, setFocusedCandidateId] = useState<string | null>(null);

  const [newRunOpen, setNewRunOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [backendHealthy, setBackendHealthy] = useState(false);
  const [currentUser, setCurrentUser] = useState<BackendUser | null>(null);
  const [isLaunchingRun, setIsLaunchingRun] = useState(false);
  const [isSubmittingDecision, setIsSubmittingDecision] = useState(false);
  const [liveBgEvents, setLiveBgEvents] = useState<LiveBackgroundEvent[]>([]);
  const [isLiveStreaming, setIsLiveStreaming] = useState(false);
  const sseCleanupRef = useRef<(() => void) | null>(null);
  const [decisionDraft, setDecisionDraft] = useState<{
    candidate: Candidate;
    decision: 'approved' | 'rejected';
  } | null>(null);

  const [workflowsByJob, setWorkflowsByJob] = useState<Record<string, WorkflowRunState>>({});

  const hydrateFromBackend = useCallback(async (preferJobId?: string) => {
    const bootstrap = await fetchDashboardBootstrap();
    const mapped = mapBootstrapToFrontendState(bootstrap);
    setJobs(mapped.jobs);
    setCandidates(mapped.candidates);
    setEmails(mapped.emails);
    setAuditLogs(mapped.auditLogs);
    setWorkflowsByJob(mapped.workflowsByJob);
    if (mapped.jobs.length > 0) {
      setActiveJobId(
        preferJobId && mapped.jobs.some((j) => j.id === preferJobId)
          ? preferJobId
          : mapped.jobs[0].id
      );
    } else {
      setActiveJobId('');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await checkBackendHealth();
        if (cancelled) return;
        setBackendHealthy(true);
        if (getStoredToken()) {
          const me = await fetchCurrentUser();
          if (cancelled) return;
          setCurrentUser(me.user);
          await hydrateFromBackend();
        } else {
          setAuthModalOpen(true);
        }
      } catch {
        if (!cancelled) {
          setBackendHealthy(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (sseCleanupRef.current) {
        sseCleanupRef.current();
      }
    };
  }, [hydrateFromBackend]);

  const handleLogout = () => {
    if (sseCleanupRef.current) {
      sseCleanupRef.current();
      sseCleanupRef.current = null;
    }
    setStoredToken(null);
    setCurrentUser(null);
    setJobs([]);
    setCandidates([]);
    setEmails([]);
    setAuditLogs([]);
    setWorkflowsByJob({});
    setLiveBgEvents([]);
    setActiveJobId('');
    setAuthModalOpen(true);
  };

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === activeJobId) ?? jobs[0] ?? null,
    [jobs, activeJobId]
  );

  const activeJobCandidates = useMemo(
    () => (activeJob ? candidates.filter((c) => c.jobId === activeJob.id) : []),
    [candidates, activeJob]
  );

  const activeWorkflow = useMemo(() => {
    if (!activeJob) return null;
    return workflowsByJob[activeJob.id] ?? createInitialWorkflowState(activeJob.id);
  }, [workflowsByJob, activeJob]);

  // Optional animation playback for inspecting a graph step-by-step
  useEffect(() => {
    if (
      !activeJob ||
      !activeWorkflow ||
      !activeWorkflow.isPlaying ||
      activeWorkflow.awaitingRecruiterDecision ||
      activeWorkflow.completed
    ) {
      return;
    }

    const baseIntervalMs = 260;
    const intervalMs = Math.max(60, Math.round(baseIntervalMs / activeWorkflow.speedMultiplier));

    const timer = window.setInterval(() => {
      setWorkflowsByJob((prev) => {
        const current = prev[activeJob.id];
        if (!current || !current.isPlaying || current.awaitingRecruiterDecision || current.completed) {
          return prev;
        }
        const next = advanceWorkflowTick(current, activeJob, activeJobCandidates);
        return {
          ...prev,
          [activeJob.id]: next,
        };
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [activeJob, activeJobCandidates, activeWorkflow]);

  const pendingDecisionsCount = useMemo(
    () => candidates.filter((c) => c.decision === 'pending').length,
    [candidates]
  );

  const handleTogglePlay = () => {
    if (!activeJob) return;
    setWorkflowsByJob((prev) => {
      const curr = prev[activeJob.id] ?? createInitialWorkflowState(activeJob.id);
      return {
        ...prev,
        [activeJob.id]: { ...curr, isPlaying: !curr.isPlaying },
      };
    });
  };

  const handleStepForward = () => {
    if (!activeJob) return;
    setWorkflowsByJob((prev) => {
      const curr = prev[activeJob.id] ?? createInitialWorkflowState(activeJob.id);
      return {
        ...prev,
        [activeJob.id]: advanceWorkflowTick(
          { ...curr, isPlaying: false },
          activeJob,
          activeJobCandidates
        ),
      };
    });
  };

  const handleResetWorkflow = () => {
    if (!activeJob) return;
    setWorkflowsByJob((prev) => {
      const curr = prev[activeJob.id];
      return {
        ...prev,
        [activeJob.id]: createInitialWorkflowState(
          activeJob.id,
          curr?.branchConfig,
          true
        ),
      };
    });
  };

  const handleSetSpeed = (speed: 1 | 2 | 4) => {
    if (!activeJob) return;
    setWorkflowsByJob((prev) => {
      const curr = prev[activeJob.id] ?? createInitialWorkflowState(activeJob.id);
      return {
        ...prev,
        [activeJob.id]: { ...curr, speedMultiplier: speed },
      };
    });
  };

  const handleUpdateBranchConfig = (patch: Partial<WorkflowBranchConfig>) => {
    if (!activeJob) return;
    setWorkflowsByJob((prev) => {
      const curr = prev[activeJob.id] ?? createInitialWorkflowState(activeJob.id);
      const nextConfig: WorkflowBranchConfig = { ...curr.branchConfig, ...patch };
      return {
        ...prev,
        [activeJob.id]: createInitialWorkflowState(activeJob.id, nextConfig, true),
      };
    });
  };

  const handleOpenNewRun = () => {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    setNewRunOpen(true);
  };

  const handleLaunchNewRun = async (payload: {
    title: string;
    department: string;
    location: string;
    description: string;
    icalUrl?: string;
    interviewMode: 'online' | 'in_person';
    files: UploadedResumeFile[];
    rawFiles: File[];
  }) => {
    if (!backendHealthy) {
      throw new Error('FastAPI backend is offline. Start uvicorn api.server:app on port 8000.');
    }
    if (!currentUser) {
      setAuthModalOpen(true);
      throw new Error('Please sign in first to launch a real hiring workflow.');
    }
    if (payload.rawFiles.length === 0) {
      throw new Error('At least one real resume file is required.');
    }

    setIsLaunchingRun(true);
    setLiveBgEvents([]);
    if (sseCleanupRef.current) {
      sseCleanupRef.current();
      sseCleanupRef.current = null;
    }

    try {
      const started = await startBackendWorkflowAsync({
        sessionName: payload.title,
        jobDescription: payload.description,
        department: payload.department,
        location: payload.location,
        icalUrl: payload.icalUrl,
        interviewMode: payload.interviewMode,
        files: payload.rawFiles,
      });

      const liveJob: JobPosting = {
        id: started.run_id,
        backendSessionId: started.session_id,
        runId: started.run_id,
        title: payload.title,
        department: payload.department,
        location: payload.location,
        employmentType: 'Full-Time',
        createdAt: formatNowStamp().slice(0, 10),
        status: 'screening',
        description: payload.description,
        uploadedResumesCount: payload.files.length,
        validResumesCount: payload.files.filter((f) => f.valid).length,
        duplicatesRemoved: payload.files.filter((f) => !f.valid && f.issue?.toLowerCase().includes('duplicate')).length,
        fairnessPassRate: 100,
        weights: [
          { criterion: 'Required Skills Alignment', weight: 30, mustHave: true },
          { criterion: 'Relevant Experience Fit', weight: 25, mustHave: true },
          { criterion: 'Resume Quality', weight: 25, mustHave: false },
          { criterion: 'Background Verification', weight: 20, mustHave: false },
        ],
      };

      setJobs((prev) => [liveJob, ...prev]);
      setWorkflowsByJob((prev) => ({
        ...prev,
        [started.run_id]: createInitialWorkflowState(
          started.run_id,
          { verificationNeeded: true, qualityGateFlagged: false, slotRequiresReschedule: false },
          false
        ),
      }));
      setActiveJobId(started.run_id);
      setActiveSection('workflow');
      setIsLiveStreaming(true);

      sseCleanupRef.current = subscribeWorkflowEvents(started.run_id, {
        onEvent: (evt) => {
          if (evt.stage === 'background_verification') {
            setLiveBgEvents((prev) => [
              {
                id: `bg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                timestamp: evt.timestamp || formatNowStamp(),
                eventType: evt.event_type || 'progress',
                candidateUid: evt.candidate_uid,
                sourceType: evt.source_type,
                url: evt.url,
                status: evt.status,
                httpStatus: evt.http_status,
                summary:
                  evt.summary ||
                  (evt.event_type === 'scraping_source_started'
                    ? `Fetching ${evt.source_type || 'profile'}...`
                    : evt.event_type === 'candidate_verification_started'
                      ? `Inspecting candidate ${evt.candidate_uid}`
                      : evt.event_type === 'candidate_verification_completed'
                        ? `Verified score: ${evt.verification_score}/10`
                        : undefined),
                matchedSkills: evt.matched_skills,
                verificationScore: evt.verification_score,
              },
              ...prev,
            ]);

            setWorkflowsByJob((prev) => {
              const curr = prev[started.run_id];
              if (!curr) return prev;
              const bgStatus = evt.event_type === 'node_completed' ? 'completed' : 'running';
              return {
                ...prev,
                [started.run_id]: {
                  ...curr,
                  nodes: {
                    ...curr.nodes,
                    background_verification: {
                      ...curr.nodes.background_verification,
                      status: bgStatus,
                      progress: bgStatus === 'completed' ? 100 : 65,
                      outputSummary: evt.summary || curr.nodes.background_verification.outputSummary,
                    },
                  },
                },
              };
            });
          } else if (evt.node_id && evt.event_type === 'node_completed') {
            setWorkflowsByJob((prev) => {
              const curr = prev[started.run_id];
              if (!curr || !curr.nodes[evt.node_id as keyof typeof curr.nodes]) return prev;
              const nodeKey = evt.node_id as keyof typeof curr.nodes;
              return {
                ...prev,
                [started.run_id]: {
                  ...curr,
                  nodes: {
                    ...curr.nodes,
                    [nodeKey]: {
                      ...curr.nodes[nodeKey],
                      status: 'completed',
                      progress: 100,
                    },
                  },
                },
              };
            });
          }
        },
        onStatus: async () => {
          setIsLiveStreaming(false);
          try {
            await hydrateFromBackend(started.run_id);
          } catch {
            // ignore refresh errors
          }
        },
        onError: () => {
          setIsLiveStreaming(false);
        },
      });
    } finally {
      setIsLaunchingRun(false);
    }
  };

  const handleConfirmDecisionEmail = async (payload: {
    candidateId: string;
    decision: 'approved' | 'rejected';
    subject: string;
    body: string;
    scheduledSlot?: string;
    navigateToWorkflow: boolean;
  }) => {
    const target = candidates.find((c) => c.id === payload.candidateId);
    if (!target) return;
    const job = jobs.find((j) => j.id === target.jobId) ?? activeJob;
    if (!job?.runId || !target.candidateUid) {
      throw new Error('Missing backend run ID or candidate UID for this candidate.');
    }

    setIsSubmittingDecision(true);
    try {
      await submitIncrementalDecision({
        runId: job.runId,
        candidateUid: target.candidateUid,
        decision: payload.decision === 'approved' ? 'APPROVE INTERVIEW' : 'REJECT',
        selectedSlot: payload.scheduledSlot,
        subject: payload.subject,
        body: payload.body,
      });
      await hydrateFromBackend(job.id);
      setDecisionDraft(null);
      if (payload.navigateToWorkflow) {
        setActiveJobId(job.id);
        setActiveSection('workflow');
      }
    } finally {
      setIsSubmittingDecision(false);
    }
  };

  const handleQuickDecisionFromGraph = (branch: 'approve' | 'reject') => {
    const candidate =
      activeJobCandidates.find((c) => c.decision === 'pending') ??
      activeJobCandidates[0];
    if (!candidate) return;
    setDecisionDraft({
      candidate,
      decision: branch === 'approve' ? 'approved' : 'rejected',
    });
  };

  const renderEmptyPipelinePrompt = (heading: string, subtitle: string) => (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
        <h2 className="font-display text-xl font-bold text-slate-900">{heading}</h2>
        <p className="text-sm text-slate-600">{subtitle}</p>
        <div className="flex items-center justify-center gap-3 pt-2">
          {!currentUser ? (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Sign In to HireIQ Backend
            </button>
          ) : (
            <button
              type="button"
              onClick={handleOpenNewRun}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              Launch First Real Hiring Run
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        jobs={jobs}
        activeJobId={activeJob?.id ?? ''}
        onSelectJob={(jobId) => {
          setActiveJobId(jobId);
          setFocusedCandidateId(null);
        }}
        pendingDecisionsCount={pendingDecisionsCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar
          activeSection={activeSection}
          activeJob={activeJob}
          backendHealthy={backendHealthy}
          currentUser={currentUser}
          onOpenAuth={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
          onOpenNewRun={handleOpenNewRun}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main className="flex-1 min-w-0">
          {activeSection === 'dashboard' && (
            <DashboardView
              jobs={jobs}
              candidates={candidates}
              emails={emails}
              auditLogs={auditLogs}
              activeJob={activeJob}
              activeWorkflow={activeWorkflow}
              onNavigate={setActiveSection}
              onOpenJobWorkflow={(jobId) => {
                setActiveJobId(jobId);
                setActiveSection('workflow');
              }}
              onInspectCandidate={(jobId, candidateId) => {
                setActiveJobId(jobId);
                setFocusedCandidateId(candidateId);
                setActiveSection('candidates');
              }}
            />
          )}

          {activeSection === 'jobs' && (
            <JobsView
              jobs={jobs}
              candidates={candidates}
              activeJobId={activeJob?.id ?? ''}
              onOpenWorkflow={(jobId) => {
                setActiveJobId(jobId);
                setActiveSection('workflow');
              }}
              onOpenCandidates={(jobId) => {
                setActiveJobId(jobId);
                setFocusedCandidateId(null);
                setActiveSection('candidates');
              }}
              onOpenNewRun={handleOpenNewRun}
            />
          )}

          {activeSection === 'workflow' &&
            (activeJob && activeWorkflow ? (
              <WorkflowGraphView
                job={activeJob}
                candidates={activeJobCandidates}
                workflow={activeWorkflow}
                liveBgEvents={liveBgEvents}
                isLiveStreaming={isLiveStreaming}
                onTogglePlay={handleTogglePlay}
                onStepForward={handleStepForward}
                onResetWorkflow={handleResetWorkflow}
                onSetSpeed={handleSetSpeed}
                onUpdateBranchConfig={handleUpdateBranchConfig}
                onGoToCandidates={() => setActiveSection('candidates')}
                onQuickSimulateDecision={handleQuickDecisionFromGraph}
              />
            ) : (
              renderEmptyPipelinePrompt(
                'No Active Workflow Run',
                'Sign in and upload a job description + resumes to run the live LangGraph pipeline.'
              )
            ))}

          {activeSection === 'candidates' &&
            (activeJob ? (
              <CandidatesView
                job={activeJob}
                candidates={activeJobCandidates}
                emails={emails}
                initialSelectedCandidateId={focusedCandidateId}
                onStartDecision={(candidate, decision) =>
                  setDecisionDraft({ candidate, decision })
                }
                onViewWorkflow={() => setActiveSection('workflow')}
              />
            ) : (
              renderEmptyPipelinePrompt(
                'No Screened Candidates Yet',
                'Launch a real hiring run to parse, anonymize, verify, and rank candidates.'
              )
            ))}

          {activeSection === 'audit' && (
            <AuditLogView auditLogs={auditLogs} emails={emails} />
          )}
        </main>
      </div>

      {/* New Hiring Run Modal */}
      <NewRunModal
        open={newRunOpen}
        isSubmitting={isLaunchingRun}
        onClose={() => setNewRunOpen(false)}
        onLaunchRun={handleLaunchNewRun}
      />

      {/* Accept / Reject Email Dispatch Modal */}
      {activeJob && (
        <DecisionEmailModal
          candidate={decisionDraft?.candidate ?? null}
          job={activeJob}
          decision={decisionDraft?.decision ?? null}
          isSubmitting={isSubmittingDecision}
          onClose={() => setDecisionDraft(null)}
          onConfirmSend={handleConfirmDecisionEmail}
        />
      )}

      {/* Backend Sign In / Register Modal */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={async (user) => {
          setCurrentUser(user);
          setBackendHealthy(true);
          await hydrateFromBackend();
        }}
      />
    </div>
  );
}
