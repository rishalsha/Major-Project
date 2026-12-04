import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackendUser,
  checkBackendHealth,
  fetchCurrentUser,
  fetchDashboardBootstrap,
  getStoredToken,
  setStoredToken,
  startBackendWorkflowAsync,
  submitBatchDecisions,
  subscribeWorkflowEvents,
} from './api/hireiqApi';
import { mapBootstrapToFrontendState } from './api/mappers';
import { AuditLogView } from './components/AuditLogView';
import { AuthModal } from './components/AuthModal';
import { BatchDecisionConfirmPayload, BatchDecisionModal } from './components/BatchDecisionModal';
import { CandidatesView } from './components/CandidatesView';
import { DashboardView } from './components/DashboardView';
import { JobsView } from './components/JobsView';
import { NewRunModal } from './components/NewRunModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { WorkflowGraphView } from './components/WorkflowGraphView';
import {
  advanceLiveFlowTick,
  applyLiveWorkflowEvent,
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
  const [authReady, setAuthReady] = useState(false);
  const [backendHealthy, setBackendHealthy] = useState(false);
  const [currentUser, setCurrentUser] = useState<BackendUser | null>(null);
  const [isLaunchingRun, setIsLaunchingRun] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [pendingRunDrafts, setPendingRunDrafts] = useState<
    Record<
      string,
      {
        title: string;
        department: string;
        location: string;
        description: string;
        icalUrl?: string;
        interviewMode: 'online' | 'in_person';
        files: UploadedResumeFile[];
        rawFiles: File[];
      }
    >
  >({});
  const [isSubmittingDecision, setIsSubmittingDecision] = useState(false);
  const [liveBgEvents, setLiveBgEvents] = useState<LiveBackgroundEvent[]>([]);
  const [isLiveStreaming, setIsLiveStreaming] = useState(false);
  const sseCleanupRef = useRef<(() => void) | null>(null);
  const [batchDraft, setBatchDraft] = useState<{
    approvedIds: string[];
    rejectedIds: string[];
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
          try {
            const me = await fetchCurrentUser();
            if (cancelled) return;
            setCurrentUser(me.user);
            await hydrateFromBackend();
          } catch {
            if (!cancelled) {
              setStoredToken(null);
              setCurrentUser(null);
              setAuthModalOpen(true);
            }
          }
        } else {
          setAuthModalOpen(true);
        }
      } catch {
        if (!cancelled) {
          setBackendHealthy(false);
          setAuthModalOpen(true);
        }
      } finally {
        if (!cancelled) {
          setAuthReady(true);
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

  const pendingDecisionsCount = useMemo(
    () => candidates.filter((c) => c.decision === 'pending').length,
    [candidates]
  );

  const handleOpenNewRun = () => {
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }
    setNewRunOpen(true);
  };

  const handleLaunchNewRun = (payload: {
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

    const draftId = `draft-${Date.now()}`;
    const draftJob: JobPosting = {
      id: draftId,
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

    const initialIdleState = createInitialWorkflowState(
      draftId,
      { verificationNeeded: true, qualityGateFlagged: false, slotRequiresReschedule: false },
      false
    );
    initialIdleState.nodes.start_ui = {
      ...initialIdleState.nodes.start_ui,
      status: 'idle',
      progress: 0,
      outputSummary: 'Staged and ready. Click START: Recruiter UI to launch pipeline.',
    };

    setPendingRunDrafts((prev) => ({ ...prev, [draftId]: payload }));
    setJobs((prev) => [draftJob, ...prev]);
    setWorkflowsByJob((prev) => ({ ...prev, [draftId]: initialIdleState }));
    setLaunchError(null);
    setLiveBgEvents([]);
    setActiveJobId(draftId);
    setActiveSection('workflow');
  };

  const handleStartStagedRun = async (draftId: string) => {
    const payload = pendingRunDrafts[draftId];
    if (!payload || isLaunchingRun) return;
    if (!backendHealthy) {
      setLaunchError('FastAPI backend is offline. Start uvicorn api.server:app on port 8000.');
      return;
    }
    if (!currentUser) {
      setAuthModalOpen(true);
      return;
    }

    setLaunchError(null);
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

      const initialLiveState = applyLiveWorkflowEvent(
        createInitialWorkflowState(
          started.run_id,
          { verificationNeeded: true, qualityGateFlagged: false, slotRequiresReschedule: false },
          false
        ),
        { node_id: 'orchestrator', event_type: 'node_started' }
      );

      setPendingRunDrafts((prev) => {
        const next = { ...prev };
        delete next[draftId];
        return next;
      });
      setJobs((prev) => [liveJob, ...prev.filter((j) => j.id !== draftId)]);
      setWorkflowsByJob((prev) => {
        const next = { ...prev };
        delete next[draftId];
        next[started.run_id] = initialLiveState;
        return next;
      });
      setActiveJobId(started.run_id);
      setActiveSection('workflow');
      setIsLiveStreaming(true);

      const eventQueue: any[] = [];
      let statusReceived = false;
      let disposed = false;
      let tickStep = 0;

      const drainTimer = window.setInterval(async () => {
        if (disposed) return;
        tickStep += 1;

        // Apply one queued real backend SSE event every 2 ticks (~160ms) so fast steps propagate visibly
        const nextEvt = eventQueue.length > 0 && tickStep % 2 === 0 ? eventQueue.shift() : null;
        if (nextEvt) {
          setWorkflowsByJob((prev) => {
            const curr = prev[started.run_id];
            if (!curr) return prev;
            return {
              ...prev,
              [started.run_id]: applyLiveWorkflowEvent(advanceLiveFlowTick(curr), nextEvt),
            };
          });
        } else {
          setWorkflowsByJob((prev) => {
            const curr = prev[started.run_id];
            if (!curr) return prev;
            const next = advanceLiveFlowTick(curr);
            return next === curr ? prev : { ...prev, [started.run_id]: next };
          });
        }

        if (statusReceived && eventQueue.length === 0) {
          window.clearInterval(drainTimer);
          window.setTimeout(async () => {
            if (disposed) return;
            setIsLiveStreaming(false);
            try {
              await hydrateFromBackend(started.run_id);
            } catch {
              // ignore refresh errors
            }
          }, 180);
        }
      }, 80);

      const unsub = subscribeWorkflowEvents(started.run_id, {
        onEvent: (evt) => {
          eventQueue.push(evt);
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
          }
        },
        onStatus: () => {
          statusReceived = true;
        },
        onError: () => {
          statusReceived = true;
        },
      });

      sseCleanupRef.current = () => {
        disposed = true;
        window.clearInterval(drainTimer);
        unsub();
      };
    } catch (err: any) {
      setLaunchError(err?.message || 'Failed to launch hiring workflow.');
    } finally {
      setIsLaunchingRun(false);
    }
  };

  const handleConfirmBatchDecision = async (payload: BatchDecisionConfirmPayload) => {
    const job = activeJob;
    if (!job?.runId) {
      throw new Error('Missing backend run ID for this job.');
    }

    const candidateById = new Map(activeJobCandidates.map((c) => [c.id, c]));
    const decisions = [
      ...payload.approvedIds
        .map((id) => candidateById.get(id))
        .filter((c): c is Candidate => Boolean(c?.candidateUid))
        .map((c) => ({
          candidate_uid: c.candidateUid as string,
          decision: 'APPROVE INTERVIEW' as const,
          subject: payload.inviteSubject,
          body: payload.inviteBody,
        })),
      ...payload.rejectedIds
        .map((id) => candidateById.get(id))
        .filter((c): c is Candidate => Boolean(c?.candidateUid))
        .map((c) => ({
          candidate_uid: c.candidateUid as string,
          decision: 'REJECT' as const,
          subject: payload.rejectSubject,
          body: payload.rejectBody,
        })),
    ];

    if (decisions.length === 0) return;

    setIsSubmittingDecision(true);
    try {
      await submitBatchDecisions({
        runId: job.runId,
        decisions,
        autoConfirmSlots: true,
      });
      await hydrateFromBackend(job.id);
      setBatchDraft(null);
      if (payload.navigateToWorkflow) {
        setActiveJobId(job.id);
        setActiveSection('workflow');
      }
    } finally {
      setIsSubmittingDecision(false);
    }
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

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-100 text-slate-700 flex items-center justify-center p-4">
        <p className="text-sm font-medium">Checking HireIQ session...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-100">
        <AuthModal
          open
          required
          backendOffline={!backendHealthy}
          onAuthenticated={async (user) => {
            setCurrentUser(user);
            setBackendHealthy(true);
            setAuthModalOpen(false);
            await hydrateFromBackend();
          }}
        />
      </div>
    );
  }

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
                canStartRun={Boolean(pendingRunDrafts[activeJob.id])}
                isStartingRun={isLaunchingRun}
                startError={launchError}
                onStartRun={() => handleStartStagedRun(activeJob.id)}
                onGoToCandidates={() => setActiveSection('candidates')}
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
                onProceedBatchDecisions={(approvedIds, rejectedIds) =>
                  setBatchDraft({ approvedIds, rejectedIds })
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

      {/* Batch Accept / Reject Email Dispatch Modal */}
      {activeJob && (
        <BatchDecisionModal
          open={Boolean(batchDraft)}
          job={activeJob}
          approvedCandidates={activeJobCandidates.filter((c) =>
            batchDraft?.approvedIds.includes(c.id)
          )}
          rejectedCandidates={activeJobCandidates.filter((c) =>
            batchDraft?.rejectedIds.includes(c.id)
          )}
          isSubmitting={isSubmittingDecision}
          onClose={() => setBatchDraft(null)}
          onConfirmSend={handleConfirmBatchDecision}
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
