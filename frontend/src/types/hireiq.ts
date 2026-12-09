export type NavSection = 'dashboard' | 'jobs' | 'workflow' | 'candidates' | 'audit';

export type NodeKind =
  | 'terminal'
  | 'orchestrator'
  | 'agent'
  | 'process'
  | 'sync'
  | 'decision'
  | 'review'
  | 'database'
  | 'dashboard';

export type NodeStatus =
  | 'idle'
  | 'waiting_sync'
  | 'running'
  | 'completed'
  | 'paused_human'
  | 'skipped'
  | 'flagged';

export type EdgeStatus = 'idle' | 'flowing' | 'completed' | 'skipped';

export type WorkflowNodeId =
  | 'start_ui'
  | 'orchestrator'
  | 'jd_analysis'
  | 'resume_parsing'
  | 'anonymization'
  | 'input_validation'
  | 'sync_join'
  | 'resume_screening'
  | 'verification_gate'
  | 'background_verification'
  | 'candidate_ranking'
  | 'fairness_audit'
  | 'quality_gate'
  | 'manual_review_queue'
  | 'human_recruiter_review'
  | 'recruiter_decision'
  | 'interview_scheduling'
  | 'slot_confirmed_gate'
  | 'request_new_availability'
  | 'communication_agent'
  | 'sqlite_store'
  | 'dashboard_output';

export interface WorkflowNodeDefinition {
  id: WorkflowNodeId;
  phase: 1 | 2;
  title: string;
  subtitle: string;
  kind: NodeKind;
  agentNumber?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  durationTicks: number;
  stateKeys: string[];
}

export interface WorkflowEdgeDefinition {
  id: string;
  from: WorkflowNodeId;
  to: WorkflowNodeId;
  phase: 1 | 2;
  label?: string;
  labelPos?: { x: number; y: number };
  branchKey?:
    | 'verify_yes'
    | 'verify_no'
    | 'quality_pass'
    | 'quality_flag'
    | 'approve'
    | 'reject'
    | 'slot_yes'
    | 'slot_no';
  waypoints: Array<{ x: number; y: number }>;
  durationTicks: number;
}

export interface WorkflowNodeRuntime {
  id: WorkflowNodeId;
  status: NodeStatus;
  progress: number; // 0 to 100
  startedAtStep?: number;
  completedAtStep?: number;
  outputSummary?: string;
  payload?: Record<string, unknown>;
}

export interface WorkflowEdgeRuntime {
  id: string;
  status: EdgeStatus;
  progress: number; // 0 to 100
  passedCount?: number;
  totalCount?: number;
  countLabel?: string;
}

export interface WorkflowResumeCounts {
  uploaded?: number;
  parsed?: number;
  valid?: number;
  eligible?: number;
  bgYes?: number;
  bgNo?: number;
  verified?: number;
  ranked?: number;
  fairnessPass?: number;
  flagged?: number;
  approved?: number;
  rejected?: number;
  slotConfirmed?: number;
  slotNeedsNew?: number;
}

export interface WorkflowBranchConfig {
  verificationNeeded: boolean;
  qualityGateFlagged: boolean;
  slotRequiresReschedule: boolean;
}

export interface WorkflowLogItem {
  id: string;
  step: number;
  nodeId: WorkflowNodeId;
  title: string;
  detail: string;
}

export interface ScheduledSlotItem {
  candidate_uid: string;
  candidate_name: string;
  candidate_email?: string;
  interview_date: string;
  interview_time: string;
  duration_minutes?: number;
  panel_name?: string;
  meeting_link?: string;
  calendar_source?: string;
  slot_id?: string;
  status?: string;
}

export interface WorkflowRunState {
  jobId: string;
  stepCount: number;
  isPlaying: boolean;
  speedMultiplier: 1 | 2 | 4;
  phase1Complete: boolean;
  awaitingRecruiterDecision: boolean;
  awaitingSlotConfirmation?: boolean;
  proposedSlotsList?: ScheduledSlotItem[];
  lastDecisionBranch: 'approve' | 'reject' | null;
  lastDecidedCandidateName: string | null;
  rescheduleLoopCompleted: boolean;
  completed: boolean;
  resumeCounts?: WorkflowResumeCounts;
  branchConfig: WorkflowBranchConfig;
  nodes: Record<WorkflowNodeId, WorkflowNodeRuntime>;
  edges: Record<string, WorkflowEdgeRuntime>;
  activeLog: WorkflowLogItem[];
}

export type CandidateDecision = 'pending' | 'approved' | 'rejected';

export interface EvidenceCitation {
  requirement: string;
  matchedEvidence: string;
  sourceSection: string;
  confidence: number; // 0-100
}

export interface ScoreBreakdown {
  skillsMatch: number;
  experienceAlignment: number;
  evidenceStrength: number;
  verificationScore: number;
  fairnessConsistency: number;
}

export interface ScrapedSourceCheck {
  sourceType: string;
  url: string;
  status: 'scraped' | 'auth_gated' | 'unreachable' | 'error' | string;
  httpStatus?: number | null;
  scrapedTitle?: string;
  matchedSkills?: string[];
  summary: string;
}

export interface CandidateVerificationDetails {
  verificationScore: number;
  githubVerified: boolean;
  linkedinVerified: boolean;
  portfolioVerified: boolean;
  githubMetrics?: {
    url?: string;
    repositories?: number;
    followers?: number;
    total_stars?: number;
    languages_used?: string[];
    pinned_repos?: string[];
    bio?: string;
    scrape_source?: string;
  };
  sourceChecks: ScrapedSourceCheck[];
  verifiedClaims: string[];
  claimMismatches: string[];
}

export interface LiveBackgroundEvent {
  id: string;
  timestamp: string;
  eventType: string;
  candidateUid?: string;
  sourceType?: string;
  url?: string;
  status?: string;
  httpStatus?: number | null;
  summary?: string;
  matchedSkills?: string[];
  verificationScore?: number;
}

export interface Candidate {
  id: string;
  candidateUid?: string;
  jobId: string;
  anonymizedToken: string;
  fullName: string;
  email: string;
  currentRole: string;
  location: string;
  yearsExperience: number;
  education: string;
  resumeFileName: string;
  overallScore: number; // 0-100
  rank: number;
  fairnessStatus: 'pass' | 'flagged_manual_review';
  manualReviewStatus?:
    | 'none'
    | 'pending_manual_review'
    | 'approved_for_human_review'
    | 'rejected_in_manual_review';
  fairnessNote: string;
  verificationStatus: 'verified' | 'not_required' | 'clarification_needed';
  verificationSummary: string;
  verificationDetails?: CandidateVerificationDetails;
  decision: CandidateDecision;
  decisionAt?: string;
  proposedSlots: string[];
  selectedSlot?: string;
  skills: string[];
  whyHireSummary: string;
  strengths: string[];
  considerations: string[];
  evidence: EvidenceCitation[];
  scores: ScoreBreakdown;
}

export interface JobRequirementWeight {
  criterion: string;
  weight: number;
  mustHave: boolean;
}

export interface JobPosting {
  id: string;
  backendSessionId?: number;
  runId?: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  createdAt: string;
  status: 'screening' | 'awaiting_review' | 'completed';
  backendStatus?: string;
  icalUrl?: string;
  description: string;
  uploadedResumesCount: number;
  validResumesCount: number;
  duplicatesRemoved: number;
  fairnessPassRate: number;
  weights: JobRequirementWeight[];
}

export interface DispatchedEmail {
  id: string;
  jobId: string;
  candidateId: string;
  candidateName: string;
  recipientEmail: string;
  decision: 'approved' | 'rejected';
  subject: string;
  body: string;
  scheduledSlot?: string;
  sentAt: string;
  deliveryStatus?: string;
}

export interface AuditLogEntry {
  id: string;
  jobId: string;
  jobTitle: string;
  timestamp: string;
  agentOrActor: string;
  action: string;
  candidateName?: string;
  outcome: 'Nominal' | 'Flagged' | 'Approved' | 'Rejected';
  details: string;
}

export interface UploadedResumeFile {
  id: string;
  name: string;
  sizeKb: number;
  valid: boolean;
  issue?: string;
}
