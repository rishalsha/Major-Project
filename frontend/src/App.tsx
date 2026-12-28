import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackendUser,
  checkBackendHealth,
  confirmWorkflowSlots,
  deleteBackendSession,
  exportSessionCsv,
  fetchCurrentUser,
  fetchDashboardBootstrap,
  getStoredToken,
  pollCandidateImapReplies,
  setStoredToken,
  startBackendWorkflowAsync,
  submitBatchDecisions,
  submitInboundCandidateReply,
  submitManualReviewDecisions,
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
  ScheduledSlotItem,
  UploadedResumeFile,
  WorkflowNodeId,
  WorkflowRunState,
} from './types/hireiq';

const STORAGE_SECTION_KEY = 'hireiq_active_section';
const STORAGE_JOB_KEY = 'hireiq_active_job_id';

function readStoredSection(): NavSection {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_SECTION_KEY);
    if (
      raw === 'dashboard' ||
      raw === 'jobs' ||
      raw === 'workflow' ||
      raw === 'candidates' ||
      raw === 'audit'
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'dashboard';
}

function readStoredJobId(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_JOB_KEY) || '';
  } catch {
    return '';
  }
}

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
  const [activeSection, setActiveSection] = useState<NavSection>(() => readStoredSection());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [emails, setEmails] = useState<DispatchedEmail[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [activeJobId, setActiveJobId] = useState<string>(() => readStoredJobId());
  const [focusedCandidateId, setFocusedCandidateId] = useState<string | null>(null);
  const [candidateQueueFilter, setCandidateQueueFilter] = useState<
    'human_review' | 'manual_queue' | 'all' | null
  >(null);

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
  const [isResolvingManualReview, setIsResolvingManualReview] = useState(false);
  const [isSubmittingSlots, setIsSubmittingSlots] = useState(false);
  const [liveBgEventsByJob, setLiveBgEventsByJob] = useState<
    Record<string, LiveBackgroundEvent[]>
  >({});
  const [streamingJobIds, setStreamingJobIds] = useState<Record<string, boolean>>({});
  const [pinnedNodeByJob, setPinnedNodeByJob] = useState<
    Record<string, WorkflowNodeId | null>
  >({});
  const [autoPoppedReviewByJob, setAutoPoppedReviewByJob] = useState<Record<string, boolean>>({});

  const sseCleanupsRef = useRef<Record<string, () => void>>({});
  const streamingJobIdsRef = useRef<Record<string, boolean>>({});
  const activeJobIdRef = useRef<string>(activeJobId);
  const jobsRef = useRef<JobPosting[]>(jobs);
  const workflowsRef = useRef<Record<string, WorkflowRunState>>({});
  const pendingDraftIdsRef = useRef<Set<string>>(new Set());

  const [batchDraft, setBatchDraft] = useState<{
    approvedIds: string[];
    rejectedIds: string[];
  } | null>(null);

  const [workflowsByJob, setWorkflowsByJob] = useState<Record<string, WorkflowRunState>>({});

  useEffect(() => {
    activeJobIdRef.current = activeJobId;
    try {
      if (activeJobId) {
        window.sessionStorage.setItem(STORAGE_JOB_KEY, activeJobId);
      } else {
        window.sessionStorage.removeItem(STORAGE_JOB_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, [activeJobId]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_SECTION_KEY, activeSection);
    } catch {
      // ignore storage errors
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeSection]);

  useEffect(() => {
    streamingJobIdsRef.current = streamingJobIds;
  }, [streamingJobIds]);

  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);

  useEffect(() => {
    workflowsRef.current = workflowsByJob;
  }, [workflowsByJob]);

  useEffect(() => {
    pendingDraftIdsRef.current = new Set(Object.keys(pendingRunDrafts));
  }, [pendingRunDrafts]);

  const hydrateFromBackendRef = useRef<(preferJobId?: string) => Promise<void>>(async () => {});

  const attachWorkflowStream = useCallback(
    (runId: string, options?: { skipHistory?: boolean }) => {
      if (!runId || sseCleanupsRef.current[runId]) return;

    setStreamingJobIds((prev) => ({ ...prev, [runId]: true }));
    streamingJobIdsRef.current = { ...streamingJobIdsRef.current, [runId]: true };

    const eventQueue: any[] = [];
    let statusReceived = false;
    let disposed = false;
    let tickStep = 0;

    const drainTimer = window.setInterval(() => {
      if (disposed) return;
      tickStep += 1;

      const nextEvt = eventQueue.length > 0 && tickStep % 2 === 0 ? eventQueue.shift() : null;
      if (nextEvt) {
        setWorkflowsByJob((prev) => {
          const curr = prev[runId];
          if (!curr) return prev;
          return {
            ...prev,
            [runId]: applyLiveWorkflowEvent(advanceLiveFlowTick(curr), nextEvt),
          };
        });
      } else {
        setWorkflowsByJob((prev) => {
          const curr = prev[runId];
          if (!curr) return prev;
          const next = advanceLiveFlowTick(curr);
          return next === curr ? prev : { ...prev, [runId]: next };
        });
      }

      if (statusReceived && eventQueue.length === 0) {
        window.clearInterval(drainTimer);
        window.setTimeout(async () => {
          if (disposed) return;
          delete sseCleanupsRef.current[runId];
          setStreamingJobIds((prev) => {
            const next = { ...prev };
            delete next[runId];
            return next;
          });
          streamingJobIdsRef.current = { ...streamingJobIdsRef.current, [runId]: false };
          try {
            await hydrateFromBackendRef.current();
          } catch {
            // ignore refresh errors
          }
        }, 180);
      }
    }, 80);

    const LIVE_PROGRESS_EVENTS = new Set([
      'candidate_screened',
      'candidate_ranked',
      'candidate_verification_started',
      'candidate_verification_completed',
      'scraping_source_started',
      'scraping_source_completed',
      'scraping_source_failed',
    ]);

    const unsub = subscribeWorkflowEvents(
      runId,
      {
        onEvent: (evt) => {
        if (LIVE_PROGRESS_EVENTS.has(String(evt.event_type || ''))) {
          setWorkflowsByJob((prev) => {
            const curr = prev[runId];
            if (!curr) return prev;
            return {
              ...prev,
              [runId]: applyLiveWorkflowEvent(curr, evt),
            };
          });
        } else {
          eventQueue.push(evt);
        }
        if (evt.stage === 'background_verification') {
          setLiveBgEventsByJob((prev) => ({
            ...prev,
            [runId]: [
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
              ...(prev[runId] ?? []),
            ],
          }));
        }
      },
      onStatus: () => {
        statusReceived = true;
      },
      onError: () => {
        statusReceived = true;
      },
    },
    options
    );

    sseCleanupsRef.current[runId] = () => {
      disposed = true;
      window.clearInterval(drainTimer);
      unsub();
    };
  }, []);

  const hydrateFromBackend = useCallback(async (preferJobId?: string) => {
    const bootstrap = await fetchDashboardBootstrap();
    const mapped = mapBootstrapToFrontendState(bootstrap);

    const stagedDraftIds = pendingDraftIdsRef.current;
    const preservedDraftJobs = jobsRef.current.filter((j) => stagedDraftIds.has(j.id));
    const mergedJobs = [
      ...preservedDraftJobs,
      ...mapped.jobs.filter((j) => !stagedDraftIds.has(j.id)),
    ];

    setJobs(mergedJobs);
    setCandidates(mapped.candidates);
    setEmails(mapped.emails);
    setAuditLogs(mapped.auditLogs);
    setWorkflowsByJob((prev) => {
      const next: Record<string, WorkflowRunState> = { ...mapped.workflowsByJob };
      for (const draftId of stagedDraftIds) {
        if (prev[draftId]) {
          next[draftId] = prev[draftId];
        }
      }
      for (const [id, isStreaming] of Object.entries(streamingJobIdsRef.current)) {
        if (isStreaming && prev[id]) {
          next[id] = prev[id];
        }
      }
      return next;
    });

    if (mergedJobs.length > 0) {
      const currentSelected = activeJobIdRef.current;
      const nextJobId =
        preferJobId && mergedJobs.some((j) => j.id === preferJobId)
          ? preferJobId
          : currentSelected && mergedJobs.some((j) => j.id === currentSelected)
            ? currentSelected
            : mergedJobs[0].id;
      setActiveJobId(nextJobId);
    } else {
      setActiveJobId('');
    }

    for (const j of mapped.jobs) {
      if (j.status === 'screening' && j.runId && !sseCleanupsRef.current[j.runId]) {
        attachWorkflowStream(j.runId);
      }
    }
  }, [attachWorkflowStream]);

  useEffect(() => {
    hydrateFromBackendRef.current = hydrateFromBackend;
  }, [hydrateFromBackend]);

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
      for (const cleanup of Object.values(sseCleanupsRef.current)) {
        cleanup();
      }
      sseCleanupsRef.current = {};
    };
  }, [hydrateFromBackend]);

  const handleLogout = () => {
    for (const cleanup of Object.values(sseCleanupsRef.current)) {
      cleanup();
    }
    sseCleanupsRef.current = {};
    setStreamingJobIds({});
    setStoredToken(null);
    setCurrentUser(null);
    setJobs([]);
    setCandidates([]);
    setEmails([]);
    setAuditLogs([]);
    setWorkflowsByJob({});
    setLiveBgEventsByJob({});
    setPendingRunDrafts({});
    setPinnedNodeByJob({});
    setAutoPoppedReviewByJob({});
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
        {
          ...createInitialWorkflowState(
            started.run_id,
            { verificationNeeded: true, qualityGateFlagged: false, slotRequiresReschedule: false },
            false
          ),
          resumeCounts: { uploaded: payload.files.filter((f) => f.valid).length || payload.rawFiles.length },
        },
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
      setLiveBgEventsByJob((prev) => ({ ...prev, [started.run_id]: [] }));
      setActiveJobId(started.run_id);
      setActiveSection('workflow');
      attachWorkflowStream(started.run_id);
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
    attachWorkflowStream(job.runId, { skipHistory: true });
    try {
      await submitBatchDecisions({
        runId: job.runId,
        decisions,
        autoConfirmSlots: payload.autoConfirmSlots,
        background: true,
      });
      setBatchDraft(null);

      if (payload.navigateToWorkflow) {
        setActiveJobId(job.id);
        setActiveSection('workflow');
      }
    } catch (err) {
      sseCleanupsRef.current[job.runId]?.();
      delete sseCleanupsRef.current[job.runId];
      setStreamingJobIds((prev) => {
        const next = { ...prev };
        delete next[job.runId as string];
        return next;
      });
      streamingJobIdsRef.current = { ...streamingJobIdsRef.current, [job.runId]: false };
      throw err;
    } finally {
      setIsSubmittingDecision(false);
    }
  };

  const handleConfirmSlots = async (slots: ScheduledSlotItem[]) => {
    const job = activeJob;
    if (!job?.runId) return;
    setIsSubmittingSlots(true);
    attachWorkflowStream(job.runId, { skipHistory: true });
    try {
      await confirmWorkflowSlots({
        runId: job.runId,
        action: 'confirm',
        manualSlots: slots,
        background: true,
      });
    } catch (err) {
      sseCleanupsRef.current[job.runId]?.();
      delete sseCleanupsRef.current[job.runId];
      setStreamingJobIds((prev) => {
        const next = { ...prev };
        delete next[job.runId as string];
        return next;
      });
      streamingJobIdsRef.current = { ...streamingJobIdsRef.current, [job.runId]: false };
      throw err;
    } finally {
      setIsSubmittingSlots(false);
    }
  };

  const handleRequestNewAvailability = async (payload: {
    newIcalUrl?: string;
    manualSlots?: ScheduledSlotItem[];
  }) => {
    const job = activeJob;
    if (!job?.runId) return;
    setIsSubmittingSlots(true);
    attachWorkflowStream(job.runId, { skipHistory: true });
    try {
      await confirmWorkflowSlots({
        runId: job.runId,
        action: 'request_new_availability',
        newIcalUrl: payload.newIcalUrl,
        manualSlots: payload.manualSlots,
        background: true,
      });
    } catch (err) {
      sseCleanupsRef.current[job.runId]?.();
      delete sseCleanupsRef.current[job.runId];
      setStreamingJobIds((prev) => {
        const next = { ...prev };
        delete next[job.runId as string];
        return next;
      });
      streamingJobIdsRef.current = { ...streamingJobIdsRef.current, [job.runId]: false };
      throw err;
    } finally {
      setIsSubmittingSlots(false);
    }
  };

  const handleInboundReply = async (payload: {
    candidateEmail: string;
    subject: string;
    body: string;
  }) => {
    const job = activeJob;
    if (!job?.runId) return;
    const res = await submitInboundCandidateReply({
      runId: job.runId,
      candidateEmail: payload.candidateEmail,
      subject: payload.subject,
      body: payload.body,
    });
    await hydrateFromBackend(job.id);
    return res;
  };

  const handlePollImapReplies = async () => {
    const job = activeJob;
    if (!job?.runId) return;
    const res = await pollCandidateImapReplies(job.runId);
    await hydrateFromBackend(job.id);
    return res;
  };

  const handleExportJobCsv = async (job: JobPosting) => {
    if (!job.backendSessionId) return;
    try {
      await exportSessionCsv(job.backendSessionId);
    } catch (err: any) {
      setLaunchError(err?.message || 'Failed to export session CSV.');
    }
  };

  const handleDeleteJob = async (job: JobPosting) => {
    if (!job.backendSessionId) return;
    try {
      await deleteBackendSession(job.backendSessionId);
      const nextPreferred = job.id === activeJobId ? undefined : activeJobId;
      if (job.id === activeJobId) {
        setActiveJobId('');
      }
      await hydrateFromBackend(nextPreferred);
    } catch (err: any) {
      setLaunchError(err?.message || 'Failed to delete session.');
    }
  };

  const handleReturnToRecruiter = async () => {
    const job = activeJob;
    if (!job?.runId) return;
    setIsSubmittingSlots(true);
    try {
      await confirmWorkflowSlots({
        runId: job.runId,
        action: 'return_to_recruiter',
      });
      await hydrateFromBackend(job.id);
    } finally {
      setIsSubmittingSlots(false);
    }
  };

  const handleProceedManualReview = async (approvedIds: string[], rejectedIds: string[]) => {
    const job = activeJob;
    if (!job?.runId) {
      throw new Error('Missing backend run ID for this job.');
    }

    const candidateById = new Map(activeJobCandidates.map((c) => [c.id, c]));
    const items = [
      ...approvedIds
        .map((id) => candidateById.get(id))
        .filter((c): c is Candidate => Boolean(c?.candidateUid))
        .map((c) => ({
          candidate_uid: c.candidateUid as string,
          action: 'APPROVE' as const,
        })),
      ...rejectedIds
        .map((id) => candidateById.get(id))
        .filter((c): c is Candidate => Boolean(c?.candidateUid))
        .map((c) => ({
          candidate_uid: c.candidateUid as string,
          action: 'REJECT' as const,
        })),
    ];

    if (items.length === 0) return;

    setIsResolvingManualReview(true);
    try {
      await submitManualReviewDecisions({
        runId: job.runId,
        items,
      });
      await hydrateFromBackend(job.id);
      if (approvedIds.length > 0) {
        setCandidateQueueFilter('human_review');
      }
    } finally {
      setIsResolvingManualReview(false);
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

  const handleSelectSection = (section: NavSection) => {
    if (section === 'candidates') {
      setCandidateQueueFilter(null);
    }
    setActiveSection(section);
  };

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
        onSelectSection={handleSelectSection}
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
          liveStreamingJobTitle={
            (() => {
              const runningJob = jobs.find((j) => streamingJobIds[j.id]);
              return runningJob ? runningJob.title : null;
            })()
          }
          onOpenLiveWorkflow={() => {
            const runningJob = jobs.find((j) => streamingJobIds[j.id]);
            if (runningJob) {
              setActiveJobId(runningJob.id);
              setActiveSection('workflow');
            }
          }}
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
              onNavigate={handleSelectSection}
              onOpenJobWorkflow={(jobId) => {
                setActiveJobId(jobId);
                setActiveSection('workflow');
              }}
              onInspectCandidate={(jobId, candidateId) => {
                const target = candidates.find((c) => c.id === candidateId);
                setActiveJobId(jobId);
                setFocusedCandidateId(candidateId);
                setCandidateQueueFilter(
                  target?.manualReviewStatus === 'pending_manual_review'
                    ? 'manual_queue'
                    : 'human_review'
                );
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
                setCandidateQueueFilter(null);
                setActiveSection('candidates');
              }}
              onOpenNewRun={handleOpenNewRun}
              onExportCsv={handleExportJobCsv}
              onDeleteJob={handleDeleteJob}
            />
          )}

          {activeSection === 'workflow' &&
            (activeJob && activeWorkflow ? (
              <WorkflowGraphView
                job={activeJob}
                candidates={activeJobCandidates}
                workflow={activeWorkflow}
                auditLogs={auditLogs.filter(
                  (l) =>
                    l.jobId === activeJob.id ||
                    (activeJob.runId && l.jobId === activeJob.runId) ||
                    (activeJob.backendSessionId &&
                      l.jobId === `session-${activeJob.backendSessionId}`)
                )}
                liveBgEvents={liveBgEventsByJob[activeJob.id] ?? []}
                isLiveStreaming={Boolean(streamingJobIds[activeJob.id])}
                canStartRun={Boolean(pendingRunDrafts[activeJob.id])}
                isStartingRun={isLaunchingRun}
                isSubmittingSlots={isSubmittingSlots}
                startError={launchError}
                pinnedNodeId={pinnedNodeByJob[activeJob.id] ?? null}
                onPinNode={(nodeId) =>
                  setPinnedNodeByJob((prev) => ({ ...prev, [activeJob.id]: nodeId }))
                }
                hasAutoPoppedReview={Boolean(autoPoppedReviewByJob[activeJob.id])}
                onMarkAutoPoppedReview={(jobId, popped) =>
                  setAutoPoppedReviewByJob((prev) => ({ ...prev, [jobId]: popped }))
                }
                onStartRun={() => handleStartStagedRun(activeJob.id)}
                onConfirmSlots={handleConfirmSlots}
                onRequestNewAvailability={handleRequestNewAvailability}
                onReturnToRecruiter={handleReturnToRecruiter}
                onPollImapReplies={handlePollImapReplies}
                onSubmitInboundReply={handleInboundReply}
                onGoToCandidates={(queue) => {
                  setFocusedCandidateId(null);
                  setCandidateQueueFilter(queue ?? null);
                  setActiveSection('candidates');
                }}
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
                initialQueue={candidateQueueFilter}
                isResolvingManualReview={isResolvingManualReview}
                onProceedBatchDecisions={(approvedIds, rejectedIds) =>
                  setBatchDraft({ approvedIds, rejectedIds })
                }
                onProceedManualReview={handleProceedManualReview}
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
