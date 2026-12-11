import {
  Candidate,
  DispatchedEmail,
  JobPosting,
  UploadedResumeFile,
  WorkflowBranchConfig,
  WorkflowEdgeDefinition,
  WorkflowEdgeRuntime,
  WorkflowNodeDefinition,
  WorkflowNodeId,
  WorkflowNodeRuntime,
  WorkflowResumeCounts,
  WorkflowRunState,
} from '../types/hireiq';

export const PHASE_1_VIEWBOX = { width: 1120, height: 446 };
export const PHASE_2_VIEWBOX = { width: 1120, height: 468 };
export const UNIFIED_VIEWBOX = { width: 1120, height: 896 };

export const WORKFLOW_NODES: WorkflowNodeDefinition[] = [
  // ================= PHASE 1: PARALLEL PREPARATION & EVALUATION =================
  {
    id: 'start_ui',
    phase: 1,
    title: 'START: Recruiter UI',
    subtitle: 'Job description + resumes',
    kind: 'terminal',
    x: 24,
    y: 22,
    width: 168,
    height: 64,
    durationTicks: 4,
    stateKeys: ['job_id', 'jd_raw_text', 'uploaded_files'],
  },
  {
    id: 'orchestrator',
    phase: 1,
    title: 'LangGraph Orchestrator',
    subtitle: 'Initialize shared state',
    kind: 'orchestrator',
    x: 24,
    y: 124,
    width: 168,
    height: 74,
    durationTicks: 5,
    stateKeys: ['graph_thread_id', 'shared_state', 'parallel_branches'],
  },
  {
    id: 'jd_analysis',
    phase: 1,
    title: '1. JD Analysis Agent',
    subtitle: 'Requirements, skills, criteria, weights',
    kind: 'agent',
    agentNumber: 1,
    x: 248,
    y: 18,
    width: 178,
    height: 74,
    durationTicks: 8,
    stateKeys: ['must_have_skills', 'criteria_weights', 'rubric_schema'],
  },
  {
    id: 'resume_parsing',
    phase: 1,
    title: 'Resume Parsing',
    subtitle: 'Extract skills, education, experience',
    kind: 'process',
    x: 248,
    y: 124,
    width: 178,
    height: 74,
    durationTicks: 7,
    stateKeys: ['parsed_resumes', 'skills_matrix', 'career_timeline'],
  },
  {
    id: 'anonymization',
    phase: 1,
    title: 'Anonymization',
    subtitle: 'Mask identity fields after parsing',
    kind: 'process',
    x: 472,
    y: 124,
    width: 168,
    height: 74,
    durationTicks: 6,
    stateKeys: ['anonymized_profiles', 'masked_pii_map', 'token_ids'],
  },
  {
    id: 'input_validation',
    phase: 1,
    title: 'Input Validation',
    subtitle: 'Readable files, types, duplicates',
    kind: 'process',
    x: 248,
    y: 230,
    width: 178,
    height: 74,
    durationTicks: 6,
    stateKeys: ['valid_files', 'rejected_files', 'dedup_report'],
  },
  {
    id: 'sync_join',
    phase: 1,
    title: 'SYNC / JOIN',
    subtitle: 'Wait for JD criteria, anonymized resumes and validation',
    kind: 'sync',
    x: 696,
    y: 124,
    width: 176,
    height: 74,
    durationTicks: 4,
    stateKeys: ['barrier_branches_ready', 'merged_state_hash'],
  },
  {
    id: 'resume_screening',
    phase: 1,
    title: '2. Resume Screening Agent',
    subtitle: 'Semantic matching + evidence extraction',
    kind: 'agent',
    agentNumber: 2,
    x: 920,
    y: 124,
    width: 176,
    height: 74,
    durationTicks: 9,
    stateKeys: ['semantic_scores', 'evidence_citations', 'claim_flags'],
  },
  {
    id: 'verification_gate',
    phase: 1,
    title: 'Verification needed?',
    subtitle: 'Check high-impact claims',
    kind: 'decision',
    x: 920,
    y: 224,
    width: 176,
    height: 86,
    durationTicks: 4,
    stateKeys: ['verification_route', 'flagged_claims_count'],
  },
  {
    id: 'background_verification',
    phase: 1,
    title: '3. Background Verification Agent',
    subtitle: 'Check relevant claims / permitted sources',
    kind: 'agent',
    agentNumber: 3,
    x: 696,
    y: 222,
    width: 176,
    height: 92,
    durationTicks: 8,
    stateKeys: ['verified_claims', 'source_attestations', 'clarifications'],
  },
  {
    id: 'candidate_ranking',
    phase: 1,
    title: '4. Candidate Ranking Agent',
    subtitle: 'Weighted scores + explanations',
    kind: 'agent',
    agentNumber: 4,
    x: 696,
    y: 344,
    width: 176,
    height: 74,
    durationTicks: 8,
    stateKeys: ['ranked_candidates', 'why_hire_explanations', 'rubric_totals'],
  },
  {
    id: 'fairness_audit',
    phase: 1,
    title: 'Fairness Audit',
    subtitle: 'Counterfactual tests, scoring consistency, bias flags',
    kind: 'review',
    x: 472,
    y: 344,
    width: 168,
    height: 74,
    durationTicks: 7,
    stateKeys: ['counterfactual_delta', 'bias_flags', 'audit_pass_rate'],
  },
  {
    id: 'quality_gate',
    phase: 1,
    title: 'Quality / fairness gate',
    subtitle: 'PASS or FLAG routing',
    kind: 'decision',
    x: 248,
    y: 338,
    width: 178,
    height: 86,
    durationTicks: 4,
    stateKeys: ['gate_verdict', 'flagged_candidates'],
  },

  // ================= PHASE 2: DECISIONS, HUMAN REVIEW & ACTION =================
  {
    id: 'manual_review_queue',
    phase: 2,
    title: 'Manual Review Queue',
    subtitle: 'Flagged, low-confidence or missing evidence',
    kind: 'review',
    x: 19,
    y: 574,
    width: 176,
    height: 74,
    durationTicks: 6,
    stateKeys: ['queued_candidate_ids', 'review_reasons'],
  },
  {
    id: 'human_recruiter_review',
    phase: 2,
    title: 'Human Recruiter Review',
    subtitle: 'Review scores, evidence, explanations',
    kind: 'review',
    x: 249,
    y: 574,
    width: 176,
    height: 74,
    durationTicks: 6,
    stateKeys: ['shortlist_ready', 'dossier_views', 'review_notes'],
  },
  {
    id: 'recruiter_decision',
    phase: 2,
    title: 'Recruiter decision',
    subtitle: 'Approve interview or Reject / Hold',
    kind: 'decision',
    x: 465,
    y: 569,
    width: 176,
    height: 84,
    durationTicks: 4,
    stateKeys: ['decision_action', 'selected_candidate_id'],
  },
  {
    id: 'interview_scheduling',
    phase: 2,
    title: '5. Interview Scheduling Agent',
    subtitle: 'Check availability / propose slots',
    kind: 'agent',
    agentNumber: 5,
    x: 465,
    y: 686,
    width: 176,
    height: 74,
    durationTicks: 7,
    stateKeys: ['proposed_slots', 'calendar_check', 'timezone'],
  },
  {
    id: 'slot_confirmed_gate',
    phase: 2,
    title: 'Slot confirmed?',
    subtitle: 'Verify mutual availability',
    kind: 'decision',
    x: 465,
    y: 794,
    width: 176,
    height: 82,
    durationTicks: 4,
    stateKeys: ['slot_status', 'confirmed_slot'],
  },
  {
    id: 'request_new_availability',
    phase: 2,
    title: 'Request new availability',
    subtitle: 'or return to recruiter',
    kind: 'process',
    x: 225,
    y: 800,
    width: 176,
    height: 70,
    durationTicks: 6,
    stateKeys: ['reschedule_request', 'fallback_slots'],
  },
  {
    id: 'communication_agent',
    phase: 2,
    title: '6. Communication Agent',
    subtitle: 'Send approved invitation / status',
    kind: 'agent',
    agentNumber: 6,
    x: 767,
    y: 798,
    width: 184,
    height: 74,
    durationTicks: 7,
    stateKeys: ['email_template', 'recipient', 'dispatch_status'],
  },
  {
    id: 'sqlite_store',
    phase: 2,
    title: 'SQLite',
    subtitle: 'Scores, decisions, audit logs',
    kind: 'database',
    x: 767,
    y: 660,
    width: 184,
    height: 74,
    durationTicks: 5,
    stateKeys: ['sqlite_tx_id', 'rows_written', 'audit_checksum'],
  },
  {
    id: 'dashboard_output',
    phase: 2,
    title: 'Dashboard',
    subtitle: 'Final status, rankings, explanations, audit flags',
    kind: 'dashboard',
    x: 767,
    y: 542,
    width: 184,
    height: 74,
    durationTicks: 4,
    stateKeys: ['dashboard_synced', 'final_rankings_published'],
  },
];

export const WORKFLOW_NODE_MAP: Record<WorkflowNodeId, WorkflowNodeDefinition> =
  WORKFLOW_NODES.reduce((acc, node) => {
    acc[node.id] = node;
    return acc;
  }, {} as Record<WorkflowNodeId, WorkflowNodeDefinition>);

export const WORKFLOW_EDGES: WorkflowEdgeDefinition[] = [
  // ================= PHASE 1 EDGES =================
  {
    id: 'e_start_orch',
    from: 'start_ui',
    to: 'orchestrator',
    phase: 1,
    waypoints: [
      { x: 108, y: 86 },
      { x: 108, y: 124 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_orch_jd',
    from: 'orchestrator',
    to: 'jd_analysis',
    phase: 1,
    waypoints: [
      { x: 192, y: 161 },
      { x: 220, y: 161 },
      { x: 220, y: 55 },
      { x: 248, y: 55 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_orch_parse',
    from: 'orchestrator',
    to: 'resume_parsing',
    phase: 1,
    waypoints: [
      { x: 192, y: 161 },
      { x: 248, y: 161 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_orch_valid',
    from: 'orchestrator',
    to: 'input_validation',
    phase: 1,
    waypoints: [
      { x: 192, y: 161 },
      { x: 220, y: 161 },
      { x: 220, y: 267 },
      { x: 248, y: 267 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_parse_anon',
    from: 'resume_parsing',
    to: 'anonymization',
    phase: 1,
    waypoints: [
      { x: 426, y: 161 },
      { x: 472, y: 161 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_jd_sync',
    from: 'jd_analysis',
    to: 'sync_join',
    phase: 1,
    waypoints: [
      { x: 426, y: 55 },
      { x: 668, y: 55 },
      { x: 668, y: 161 },
      { x: 696, y: 161 },
    ],
    durationTicks: 7,
  },
  {
    id: 'e_anon_sync',
    from: 'anonymization',
    to: 'sync_join',
    phase: 1,
    waypoints: [
      { x: 640, y: 161 },
      { x: 696, y: 161 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_valid_sync',
    from: 'input_validation',
    to: 'sync_join',
    phase: 1,
    waypoints: [
      { x: 426, y: 267 },
      { x: 668, y: 267 },
      { x: 668, y: 161 },
      { x: 696, y: 161 },
    ],
    durationTicks: 7,
  },
  {
    id: 'e_sync_screen',
    from: 'sync_join',
    to: 'resume_screening',
    phase: 1,
    waypoints: [
      { x: 872, y: 161 },
      { x: 920, y: 161 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_screen_vgate',
    from: 'resume_screening',
    to: 'verification_gate',
    phase: 1,
    waypoints: [
      { x: 1008, y: 198 },
      { x: 1008, y: 224 },
    ],
    durationTicks: 4,
  },
  {
    id: 'e_vgate_bg',
    from: 'verification_gate',
    to: 'background_verification',
    phase: 1,
    label: 'YES',
    labelPos: { x: 896, y: 256 },
    branchKey: 'verify_yes',
    waypoints: [
      { x: 920, y: 267 },
      { x: 872, y: 267 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_bg_rank',
    from: 'background_verification',
    to: 'candidate_ranking',
    phase: 1,
    waypoints: [
      { x: 784, y: 314 },
      { x: 784, y: 344 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_vgate_rank',
    from: 'verification_gate',
    to: 'candidate_ranking',
    phase: 1,
    label: 'NO',
    labelPos: { x: 1026, y: 348 },
    branchKey: 'verify_no',
    waypoints: [
      { x: 1008, y: 310 },
      { x: 1008, y: 381 },
      { x: 872, y: 381 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_rank_fair',
    from: 'candidate_ranking',
    to: 'fairness_audit',
    phase: 1,
    waypoints: [
      { x: 696, y: 381 },
      { x: 640, y: 381 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_fair_qgate',
    from: 'fairness_audit',
    to: 'quality_gate',
    phase: 1,
    waypoints: [
      { x: 472, y: 381 },
      { x: 426, y: 381 },
    ],
    durationTicks: 5,
  },

  // ================= PHASE 2 EDGES =================
  {
    id: 'e_qgate_manual',
    from: 'quality_gate',
    to: 'manual_review_queue',
    phase: 2,
    label: 'FLAG / LOW CONFIDENCE',
    labelPos: { x: 107, y: 528 },
    branchKey: 'quality_flag',
    waypoints: [
      { x: 337, y: 424 },
      { x: 337, y: 480 },
      { x: 107, y: 480 },
      { x: 107, y: 574 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_manual_human',
    from: 'manual_review_queue',
    to: 'human_recruiter_review',
    phase: 2,
    waypoints: [
      { x: 195, y: 611 },
      { x: 249, y: 611 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_qgate_human',
    from: 'quality_gate',
    to: 'human_recruiter_review',
    phase: 2,
    label: 'PASS',
    labelPos: { x: 363, y: 506 },
    branchKey: 'quality_pass',
    waypoints: [
      { x: 337, y: 424 },
      { x: 337, y: 574 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_human_rdec',
    from: 'human_recruiter_review',
    to: 'recruiter_decision',
    phase: 2,
    waypoints: [
      { x: 425, y: 611 },
      { x: 465, y: 611 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_rdec_sched',
    from: 'recruiter_decision',
    to: 'interview_scheduling',
    phase: 2,
    label: 'APPROVE INTERVIEW',
    labelPos: { x: 491, y: 672 },
    branchKey: 'approve',
    waypoints: [
      { x: 553, y: 653 },
      { x: 553, y: 686 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_sched_slot',
    from: 'interview_scheduling',
    to: 'slot_confirmed_gate',
    phase: 2,
    waypoints: [
      { x: 553, y: 760 },
      { x: 553, y: 794 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_slot_req',
    from: 'slot_confirmed_gate',
    to: 'request_new_availability',
    phase: 2,
    label: 'NO',
    labelPos: { x: 433, y: 824 },
    branchKey: 'slot_no',
    waypoints: [
      { x: 465, y: 835 },
      { x: 401, y: 835 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_req_sched',
    from: 'request_new_availability',
    to: 'interview_scheduling',
    phase: 2,
    waypoints: [
      { x: 313, y: 800 },
      { x: 313, y: 723 },
      { x: 465, y: 723 },
    ],
    durationTicks: 6,
  },
  {
    id: 'e_slot_comm',
    from: 'slot_confirmed_gate',
    to: 'communication_agent',
    phase: 2,
    label: 'YES',
    labelPos: { x: 703, y: 850 },
    branchKey: 'slot_yes',
    waypoints: [
      { x: 641, y: 835 },
      { x: 767, y: 835 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_rdec_comm',
    from: 'recruiter_decision',
    to: 'communication_agent',
    phase: 2,
    label: 'REJECT / HOLD',
    labelPos: { x: 724, y: 650 },
    branchKey: 'reject',
    waypoints: [
      { x: 641, y: 611 },
      { x: 678, y: 611 },
      { x: 678, y: 816 },
      { x: 767, y: 816 },
    ],
    durationTicks: 7,
  },
  {
    id: 'e_comm_sqlite',
    from: 'communication_agent',
    to: 'sqlite_store',
    phase: 2,
    waypoints: [
      { x: 859, y: 798 },
      { x: 859, y: 734 },
    ],
    durationTicks: 5,
  },
  {
    id: 'e_sqlite_dash',
    from: 'sqlite_store',
    to: 'dashboard_output',
    phase: 2,
    waypoints: [
      { x: 859, y: 660 },
      { x: 859, y: 616 },
    ],
    durationTicks: 5,
  },
];

export const SYNC_REQUIRED_EDGES = ['e_jd_sync', 'e_anon_sync', 'e_valid_sync'] as const;

export function buildNodeOutputPayload(
  nodeId: WorkflowNodeId,
  job: JobPosting,
  candidates: Candidate[],
  branchConfig: WorkflowBranchConfig,
  decisionContext?: { branch: 'approve' | 'reject' | null; candidateName: string | null }
): { summary: string; payload: Record<string, unknown> } {
  const topCandidate = candidates[0];
  const flaggedCount = candidates.filter((c) => c.fairnessStatus === 'flagged_manual_review').length;

  switch (nodeId) {
    case 'start_ui':
      return {
        summary: `Ingested JD for ${job.title} + ${job.uploadedResumesCount} resume files.`,
        payload: {
          job_id: job.id,
          role_title: job.title,
          uploaded_resumes: job.uploadedResumesCount,
          source: 'Recruiter UI Upload',
        },
      };
    case 'orchestrator':
      return {
        summary: 'Initialized LangGraph shared state and dispatched 3 parallel workers.',
        payload: {
          graph_thread_id: `lg_${job.id}`,
          parallel_fan_out: ['1. JD Analysis Agent', 'Resume Parsing', 'Input Validation'],
          checkpoint_store: 'sqlite://hireiq_state.db',
        },
      };
    case 'jd_analysis':
      return {
        summary: `Extracted ${job.weights.length} weighted criteria summing to 100%.`,
        payload: {
          criteria_count: job.weights.length,
          must_have_count: job.weights.filter((w) => w.mustHave).length,
          weights: job.weights.map((w) => `${w.criterion} (${w.weight}%)`),
        },
      };
    case 'resume_parsing':
      return {
        summary: `Parsed structured skills, education, and timelines for ${job.validResumesCount} resumes.`,
        payload: {
          parsed_profiles: job.validResumesCount,
          extracted_entities: ['skills', 'education', 'work_history', 'projects'],
          parser_confidence: '98.4%',
        },
      };
    case 'anonymization':
      return {
        summary: `Masked PII (names, emails, institutions) across ${job.validResumesCount} profiles.`,
        payload: {
          masked_fields: ['full_name', 'email', 'phone', 'gender_proxies', 'university_tier'],
          sample_tokens: candidates.slice(0, 3).map((c) => c.anonymizedToken),
          reversible_vault: 'encrypted_recruiter_session',
        },
      };
    case 'input_validation':
      return {
        summary: `${job.validResumesCount} valid files · ${job.duplicatesRemoved} duplicates filtered.`,
        payload: {
          readable_files: job.validResumesCount,
          duplicates_removed: job.duplicatesRemoved,
          supported_formats: ['PDF', 'DOCX'],
        },
      };
    case 'sync_join':
      return {
        summary: 'All 3 parallel branches synchronized cleanly into shared graph state.',
        payload: {
          barrier_status: '3 / 3 branches merged',
          inputs_joined: ['jd_rubric', 'anonymized_resumes', 'validation_manifest'],
        },
      };
    case 'resume_screening':
      return {
        summary: `Completed semantic matching and extracted evidence spans for ${candidates.length || job.validResumesCount} shortlisted profiles.`,
        payload: {
          shortlisted_profiles: candidates.length,
          top_semantic_score: topCandidate ? `${topCandidate.scores.skillsMatch}%` : '92%',
          evidence_citations_extracted: candidates.reduce((sum, c) => sum + c.evidence.length, 0),
        },
      };
    case 'verification_gate':
      return {
        summary: branchConfig.verificationNeeded
          ? 'Route YES -> Dispatching high-impact technical claims to Verification Agent.'
          : 'Route NO -> All claims within standard verification threshold.',
        payload: {
          route_selected: branchConfig.verificationNeeded ? 'YES' : 'NO',
          claims_to_verify: branchConfig.verificationNeeded ? 4 : 0,
        },
      };
    case 'background_verification':
      return {
        summary: 'Verified public repositories, publications, and employment timelines.',
        payload: {
          permitted_sources_checked: ['Public GitHub', 'Publication Registries', 'Portfolio Attestation'],
          verified_candidates: candidates.filter((c) => c.verificationStatus === 'verified').length,
          clarifications_noted: candidates.filter((c) => c.verificationStatus === 'clarification_needed').length,
        },
      };
    case 'candidate_ranking':
      return {
        summary: topCandidate
          ? `Ranked ${candidates.length} candidates. #1 ${topCandidate.anonymizedToken} (${topCandidate.overallScore}/100).`
          : 'Computed weighted composite scores and hiring rationales.',
        payload: {
          ranked_count: candidates.length,
          top_ranked_tokens: candidates.slice(0, 3).map((c) => `${c.anonymizedToken}: ${c.overallScore}/100`),
          explanations_generated: true,
        },
      };
    case 'fairness_audit':
      return {
        summary: `Counterfactual consistency ${job.fairnessPassRate}% pass rate · ${flaggedCount} manual-review flag(s).`,
        payload: {
          counterfactual_tests_run: candidates.length * 3,
          fairness_pass_rate: `${job.fairnessPassRate}%`,
          flagged_for_manual_review: flaggedCount,
        },
      };
    case 'quality_gate':
      return {
        summary: branchConfig.qualityGateFlagged
          ? 'Route FLAG / LOW CONFIDENCE -> Escalating flagged profiles to Manual Review Queue.'
          : 'Route PASS -> Forwarding clean rankings directly to Human Recruiter Review.',
        payload: {
          verdict: branchConfig.qualityGateFlagged ? 'FLAG / LOW CONFIDENCE' : 'PASS',
          flagged_profiles: flaggedCount,
        },
      };
    case 'manual_review_queue':
      return {
        summary: `Queued ${Math.max(1, flaggedCount)} flagged profile(s) with evidence gaps for recruiter verification.`,
        payload: {
          queued_items: candidates
            .filter((c) => c.fairnessStatus === 'flagged_manual_review')
            .map((c) => c.anonymizedToken),
          resolution: 'Attached counterfactual variance explanation for recruiter',
        },
      };
    case 'human_recruiter_review':
      return {
        summary: 'Unmasked shortlist ready in Candidate Studio with scores, evidence, and explanations.',
        payload: {
          candidates_ready: candidates.length,
          awaiting_human_decision: candidates.filter((c) => c.decision === 'pending').length,
        },
      };
    case 'recruiter_decision':
      return {
        summary:
          decisionContext?.branch === 'approve'
            ? `APPROVE INTERVIEW recorded for ${decisionContext.candidateName ?? 'candidate'}.`
            : decisionContext?.branch === 'reject'
              ? `REJECT / HOLD recorded for ${decisionContext.candidateName ?? 'candidate'}.`
              : 'Paused at Human-in-the-Loop checkpoint awaiting recruiter ✓ / ✗ decision.',
        payload: {
          decision: decisionContext?.branch ? decisionContext.branch.toUpperCase() : 'PENDING_INPUT',
          candidate: decisionContext?.candidateName ?? 'Select in Candidates tab',
        },
      };
    case 'interview_scheduling':
      return {
        summary: 'Checked panel calendars and proposed mutual interview slots.',
        payload: {
          candidate: decisionContext?.candidateName ?? topCandidate?.fullName ?? 'Approved candidate(s)',
          proposed_slots:
            topCandidate?.proposedSlots && topCandidate.proposedSlots.length > 0
              ? topCandidate.proposedSlots
              : ['Awaiting scheduling run'],
        },
      };
    case 'slot_confirmed_gate':
      return {
        summary: 'Evaluated candidate & panel slot confirmation.',
        payload: {
          reschedule_needed: branchConfig.slotRequiresReschedule,
          confirmed_slot: topCandidate?.selectedSlot ?? topCandidate?.proposedSlots[0] ?? 'Pending confirmation',
        },
      };
    case 'request_new_availability':
      return {
        summary: 'Requested alternate availability / calendar feed and re-routed to Scheduling Agent.',
        payload: {
          reschedule_requested: branchConfig.slotRequiresReschedule,
        },
      };
    case 'communication_agent':
      return {
        summary:
          decisionContext?.branch === 'reject'
            ? `Sent respectful status update email to ${decisionContext.candidateName ?? 'candidate'}.`
            : `Sent approved interview invitation email to ${decisionContext?.candidateName ?? 'candidate'}.`,
        payload: {
          channel: 'SMTP / Recruiter Mailer',
          template: decisionContext?.branch === 'reject' ? 'status_rejection_v1' : 'interview_invite_v1',
          delivery_state: 'Dispatched',
        },
      };
    case 'sqlite_store':
      return {
        summary: 'Committed scores, recruiter decision, email record, and fairness audit logs to SQLite.',
        payload: {
          tables_updated: ['candidate_scores', 'recruiter_decisions', 'audit_logs', 'email_outbox'],
          transaction_status: 'COMMITTED',
        },
      };
    case 'dashboard_output':
      return {
        summary: 'Published final candidate statuses, rankings, explanations, and audit flags to Dashboard.',
        payload: {
          dashboard_synced: true,
          pipeline_status: 'Updated',
        },
      };
  }
}

export function createInitialWorkflowState(
  jobId: string,
  branchConfig: WorkflowBranchConfig = {
    verificationNeeded: true,
    qualityGateFlagged: true,
    slotRequiresReschedule: false,
  },
  autoStart = true
): WorkflowRunState {
  const nodes = {} as Record<WorkflowNodeId, WorkflowNodeRuntime>;
  for (const def of WORKFLOW_NODES) {
    nodes[def.id] = {
      id: def.id,
      status: def.id === 'start_ui' && autoStart ? 'running' : 'idle',
      progress: 0,
      startedAtStep: def.id === 'start_ui' && autoStart ? 0 : undefined,
    };
  }

  const edges = {} as Record<string, WorkflowEdgeRuntime>;
  for (const edge of WORKFLOW_EDGES) {
    edges[edge.id] = {
      id: edge.id,
      status: 'idle',
      progress: 0,
    };
  }

  return {
    jobId,
    stepCount: 0,
    isPlaying: autoStart,
    speedMultiplier: 1,
    phase1Complete: false,
    awaitingRecruiterDecision: false,
    lastDecisionBranch: null,
    lastDecidedCandidateName: null,
    rescheduleLoopCompleted: false,
    completed: false,
    branchConfig,
    nodes,
    edges,
    activeLog: autoStart
      ? [
          {
            id: 'log-init-0',
            step: 0,
            nodeId: 'start_ui',
            title: 'START: Recruiter UI',
            detail: 'Workflow session initialized with job description and resume batch.',
          },
        ]
      : [],
  };
}

/**
 * Helper to create a pre-completed Phase 1 workflow paused right at `recruiter_decision`
 * (great for jobs already awaiting human recruiter review).
 */
export function createAwaitingReviewWorkflowState(
  job: JobPosting,
  candidates: Candidate[],
  branchConfig: WorkflowBranchConfig = {
    verificationNeeded: true,
    qualityGateFlagged: candidates.some((c) => c.fairnessStatus === 'flagged_manual_review'),
    slotRequiresReschedule: false,
  }
): WorkflowRunState {
  let state = createInitialWorkflowState(job.id, branchConfig, true);
  let guard = 0;
  while (!state.awaitingRecruiterDecision && guard < 400) {
    state = advanceWorkflowTick(state, job, candidates);
    guard += 1;
  }
  const uploaded = job.uploadedResumesCount || candidates.length;
  const valid = job.validResumesCount || candidates.length;
  const ranked = candidates.length;
  const flagged = candidates.filter((c) => c.fairnessStatus === 'flagged_manual_review').length;
  const fairnessPass = Math.max(0, ranked - flagged);
  const bgYes = candidates.filter((c) => Boolean(c.verificationDetails?.sourceChecks?.length)).length;
  const bgNo = Math.max(0, ranked - bgYes);
  const resumeCounts: WorkflowResumeCounts = {
    uploaded,
    parsed: uploaded,
    valid,
    eligible: ranked,
    bgYes: branchConfig.verificationNeeded ? (bgYes > 0 ? bgYes : ranked) : 0,
    bgNo: branchConfig.verificationNeeded ? bgNo : ranked,
    verified: branchConfig.verificationNeeded ? (bgYes > 0 ? bgYes : ranked) : undefined,
    ranked,
    fairnessPass,
    flagged,
  };
  const finalEdges = applySplitBranchVisibility(
    applyEdgeResumeCounts(state.edges, resumeCounts),
    state.nodes,
    resumeCounts
  );
  return {
    ...state,
    isPlaying: false,
    resumeCounts,
    nodes: finalEdges.nodes,
    edges: finalEdges.edges,
  };
}

function getOutgoingEdgesForNode(
  nodeId: WorkflowNodeId,
  state: WorkflowRunState
): { activate: string[]; skip: string[] } {
  const allOut = WORKFLOW_EDGES.filter((e) => e.from === nodeId);

  if (nodeId === 'verification_gate') {
    const activeKey = state.branchConfig.verificationNeeded ? 'verify_yes' : 'verify_no';
    return {
      activate: allOut.filter((e) => e.branchKey === activeKey).map((e) => e.id),
      skip: allOut.filter((e) => e.branchKey !== activeKey).map((e) => e.id),
    };
  }

  if (nodeId === 'quality_gate') {
    const activeKey = state.branchConfig.qualityGateFlagged ? 'quality_flag' : 'quality_pass';
    return {
      activate: allOut.filter((e) => e.branchKey === activeKey).map((e) => e.id),
      skip: allOut.filter((e) => e.branchKey !== activeKey).map((e) => e.id),
    };
  }

  if (nodeId === 'recruiter_decision') {
    if (!state.lastDecisionBranch) {
      return { activate: [], skip: [] };
    }
    return {
      activate: allOut.filter((e) => e.branchKey === state.lastDecisionBranch).map((e) => e.id),
      skip: allOut.filter((e) => e.branchKey !== state.lastDecisionBranch).map((e) => e.id),
    };
  }

  if (nodeId === 'slot_confirmed_gate') {
    const needsRetry =
      state.branchConfig.slotRequiresReschedule && !state.rescheduleLoopCompleted;
    const activeKey = needsRetry ? 'slot_no' : 'slot_yes';
    return {
      activate: allOut.filter((e) => e.branchKey === activeKey).map((e) => e.id),
      skip: needsRetry
        ? []
        : allOut.filter((e) => e.branchKey !== activeKey && state.edges[e.id].status === 'idle').map((e) => e.id),
    };
  }

  return {
    activate: allOut.map((e) => e.id),
    skip: [],
  };
}

/**
 * Pure deterministic single-tick transition for the HireIQ LangGraph workflow.
 * - Advances running nodes' progress toward 100%.
 * - When a node completes, starts its outgoing edges as flowing progress bars (0 -> 100%).
 * - Advances flowing edges' progress toward 100%.
 * - When an edge reaches 100%, activates its target node (respecting the 3-branch SYNC / JOIN barrier).
 * - Automatically pauses at `recruiter_decision` when no decision has been submitted yet.
 */
export function advanceWorkflowTick(
  prev: WorkflowRunState,
  job: JobPosting,
  candidates: Candidate[]
): WorkflowRunState {
  if (prev.completed || prev.awaitingRecruiterDecision) {
    return prev;
  }

  const nextStep = prev.stepCount + 1;
  const nodes: Record<WorkflowNodeId, WorkflowNodeRuntime> = { ...prev.nodes };
  const edges: Record<string, WorkflowEdgeRuntime> = { ...prev.edges };
  const activeLog = [...prev.activeLog];

  let phase1Complete: boolean = prev.phase1Complete;
  let awaitingRecruiterDecision: boolean = prev.awaitingRecruiterDecision;
  let rescheduleLoopCompleted: boolean = prev.rescheduleLoopCompleted;
  let completed: boolean = prev.completed;
  let isPlaying: boolean = prev.isPlaying;

  // 1. Advance all currently running nodes
  const newlyCompletedNodes: WorkflowNodeId[] = [];
  for (const def of WORKFLOW_NODES) {
    const rt = nodes[def.id];
    if (rt.status !== 'running') continue;

    const delta = 100 / Math.max(1, def.durationTicks);
    const nextProgress = Math.min(100, rt.progress + delta);

    if (nextProgress >= 100) {
      const generated = buildNodeOutputPayload(def.id, job, candidates, prev.branchConfig, {
        branch: prev.lastDecisionBranch,
        candidateName: prev.lastDecidedCandidateName,
      });

      if (def.id === 'recruiter_decision' && !prev.lastDecisionBranch) {
        // Pause at human-in-the-loop decision diamond!
        nodes[def.id] = {
          ...rt,
          status: 'paused_human',
          progress: 100,
          outputSummary: generated.summary,
          payload: generated.payload,
        };
        awaitingRecruiterDecision = true;
        isPlaying = false;
        activeLog.unshift({
          id: `log-${nextStep}-${def.id}`,
          step: nextStep,
          nodeId: def.id,
          title: def.title,
          detail: 'Paused for recruiter decision: review ranked candidates and click Approve (✓) or Reject (✗).',
        });
        continue;
      }

      const finalStatus =
        def.id === 'manual_review_queue' ? 'flagged' : 'completed';

      nodes[def.id] = {
        ...rt,
        status: finalStatus,
        progress: 100,
        completedAtStep: nextStep,
        outputSummary: generated.summary,
        payload: generated.payload,
      };
      newlyCompletedNodes.push(def.id);

      activeLog.unshift({
        id: `log-${nextStep}-${def.id}`,
        step: nextStep,
        nodeId: def.id,
        title: def.title,
        detail: generated.summary,
      });

      if (def.id === 'quality_gate') {
        phase1Complete = true;
      }
      if (def.id === 'request_new_availability') {
        rescheduleLoopCompleted = true;
      }
      if (def.id === 'dashboard_output') {
        completed = true;
        isPlaying = false;
      }
    } else {
      nodes[def.id] = {
        ...rt,
        progress: Math.round(nextProgress),
      };
    }
  }

  // 2. Trigger outgoing edges for newly completed nodes
  for (const nodeId of newlyCompletedNodes) {
    const { activate, skip } = getOutgoingEdgesForNode(nodeId, {
      ...prev,
      nodes,
      edges,
      rescheduleLoopCompleted,
    });

    for (const edgeId of skip) {
      if (edges[edgeId].status === 'idle') {
        edges[edgeId] = { ...edges[edgeId], status: 'skipped', progress: 0 };
        const targetId = WORKFLOW_EDGES.find((e) => e.id === edgeId)?.to;
        if (
          targetId &&
          targetId !== 'candidate_ranking' &&
          targetId !== 'human_recruiter_review' &&
          targetId !== 'communication_agent' &&
          nodes[targetId].status === 'idle'
        ) {
          nodes[targetId] = { ...nodes[targetId], status: 'skipped', progress: 0 };
        }
      }
    }

    for (const edgeId of activate) {
      edges[edgeId] = {
        ...edges[edgeId],
        status: 'flowing',
        progress: 0,
      };
    }
  }

  // 3. Advance all flowing progress-bar edges
  const newlyCompletedEdges: WorkflowEdgeDefinition[] = [];
  for (const edgeDef of WORKFLOW_EDGES) {
    const rt = edges[edgeDef.id];
    if (rt.status !== 'flowing') continue;

    const delta = 100 / Math.max(1, edgeDef.durationTicks);
    const nextProgress = Math.min(100, rt.progress + delta);
    if (nextProgress >= 100) {
      edges[edgeDef.id] = {
        ...rt,
        status: 'completed',
        progress: 100,
      };
      newlyCompletedEdges.push(edgeDef);
    } else {
      edges[edgeDef.id] = {
        ...rt,
        progress: Math.round(nextProgress),
      };
    }
  }

  // 4. Activate downstream nodes when incoming edges finish propagating data
  for (const edgeDef of newlyCompletedEdges) {
    const targetId = edgeDef.to;

    if (targetId === 'sync_join') {
      const allSynced = SYNC_REQUIRED_EDGES.every((reqId) => edges[reqId].status === 'completed');
      if (allSynced) {
        if (nodes.sync_join.status === 'idle' || nodes.sync_join.status === 'waiting_sync') {
          nodes.sync_join = {
            ...nodes.sync_join,
            status: 'running',
            progress: 0,
            startedAtStep: nextStep,
          };
        }
      } else if (nodes.sync_join.status === 'idle') {
        nodes.sync_join = {
          ...nodes.sync_join,
          status: 'waiting_sync',
          progress: 0,
        };
      }
      continue;
    }

    // Special retry loop: request_new_availability -> interview_scheduling re-runs scheduling!
    if (edgeDef.id === 'e_req_sched') {
      nodes.interview_scheduling = {
        ...nodes.interview_scheduling,
        status: 'running',
        progress: 0,
        startedAtStep: nextStep,
      };
      edges.e_sched_slot = { ...edges.e_sched_slot, status: 'idle', progress: 0 };
      nodes.slot_confirmed_gate = { ...nodes.slot_confirmed_gate, status: 'idle', progress: 0 };
      continue;
    }

    if (nodes[targetId].status === 'idle' || nodes[targetId].status === 'skipped') {
      nodes[targetId] = {
        ...nodes[targetId],
        status: 'running',
        progress: 0,
        startedAtStep: nextStep,
      };
    }
  }

  return {
    ...prev,
    stepCount: nextStep,
    isPlaying,
    phase1Complete,
    awaitingRecruiterDecision,
    rescheduleLoopCompleted,
    completed,
    nodes,
    edges,
    activeLog: activeLog.slice(0, 32),
  };
}

/**
 * Resume workflow from `recruiter_decision` when employer clicks Approve (✓) or Reject (✗).
 */
export function applyRecruiterDecisionToWorkflow(
  prev: WorkflowRunState,
  branch: 'approve' | 'reject',
  candidateName: string,
  job: JobPosting,
  candidates: Candidate[]
): WorkflowRunState {
  const base = prev.phase1Complete
    ? prev
    : createAwaitingReviewWorkflowState(job, candidates, prev.branchConfig);

  const nodes: Record<WorkflowNodeId, WorkflowNodeRuntime> = { ...base.nodes };
  const edges: Record<string, WorkflowEdgeRuntime> = { ...base.edges };

  // Reset Phase 2 post-decision nodes so re-triggering for a new candidate replays cleanly!
  const resetNodeIds: WorkflowNodeId[] = [
    'interview_scheduling',
    'slot_confirmed_gate',
    'request_new_availability',
    'communication_agent',
    'sqlite_store',
    'dashboard_output',
  ];
  for (const id of resetNodeIds) {
    nodes[id] = { id, status: 'idle', progress: 0 };
  }

  const resetEdgeIds = [
    'e_rdec_sched',
    'e_sched_slot',
    'e_slot_req',
    'e_req_sched',
    'e_slot_comm',
    'e_rdec_comm',
    'e_comm_sqlite',
    'e_sqlite_dash',
  ];
  for (const id of resetEdgeIds) {
    edges[id] = { id, status: 'idle', progress: 0 };
  }

  const decisionPayload = buildNodeOutputPayload(
    'recruiter_decision',
    job,
    candidates,
    base.branchConfig,
    { branch, candidateName }
  );

  nodes.recruiter_decision = {
    ...nodes.recruiter_decision,
    status: 'completed',
    progress: 100,
    completedAtStep: base.stepCount + 1,
    outputSummary: decisionPayload.summary,
    payload: decisionPayload.payload,
  };

  if (branch === 'approve') {
    edges.e_rdec_sched = { id: 'e_rdec_sched', status: 'flowing', progress: 0 };
    edges.e_rdec_comm = { id: 'e_rdec_comm', status: 'skipped', progress: 0 };
  } else {
    edges.e_rdec_comm = { id: 'e_rdec_comm', status: 'flowing', progress: 0 };
    edges.e_rdec_sched = { id: 'e_rdec_sched', status: 'skipped', progress: 0 };
    nodes.interview_scheduling = { id: 'interview_scheduling', status: 'skipped', progress: 0 };
    nodes.slot_confirmed_gate = { id: 'slot_confirmed_gate', status: 'skipped', progress: 0 };
    nodes.request_new_availability = { id: 'request_new_availability', status: 'skipped', progress: 0 };
  }

  return {
    ...base,
    stepCount: base.stepCount + 1,
    isPlaying: true,
    awaitingRecruiterDecision: false,
    lastDecisionBranch: branch,
    lastDecidedCandidateName: candidateName,
    rescheduleLoopCompleted: false,
    completed: false,
    nodes,
    edges,
    activeLog: [
      {
        id: `log-decision-${Date.now()}`,
        step: base.stepCount + 1,
        nodeId: 'recruiter_decision' as WorkflowNodeId,
        title: 'Recruiter decision',
        detail:
          branch === 'approve'
            ? `Approved ${candidateName} -> propagating to 5. Interview Scheduling Agent.`
            : `Rejected ${candidateName} -> propagating directly to 6. Communication Agent.`,
      },
      ...base.activeLog,
    ].slice(0, 32),
  };
}

export function settlePhase2WorkflowState(
  state: WorkflowRunState,
  opts: { hasApproved: boolean; hasRejected: boolean; approvedCount?: number; rejectedCount?: number }
): WorkflowRunState {
  const { hasApproved, hasRejected, approvedCount = 0, rejectedCount = 0 } = opts;
  const nodes = { ...state.nodes };
  const edges = { ...state.edges };

  if (nodes.manual_review_queue.status === 'flagged') {
    nodes.manual_review_queue = {
      ...nodes.manual_review_queue,
      status: 'completed',
      progress: 100,
    };
  }
  nodes.human_recruiter_review = {
    ...nodes.human_recruiter_review,
    status: 'completed',
    progress: 100,
    outputSummary: `Recruiter finalized batch: ${approvedCount} approved, ${rejectedCount} rejected.`,
  };
  edges.e_human_rdec = { id: 'e_human_rdec', status: 'completed', progress: 100 };

  nodes.recruiter_decision = {
    ...nodes.recruiter_decision,
    status: 'completed',
    progress: 100,
    outputSummary:
      hasApproved && hasRejected
        ? `${approvedCount} approved -> Scheduling | ${rejectedCount} rejected -> Communication.`
        : hasApproved
          ? `${approvedCount} approved -> 5. Interview Scheduling Agent.`
          : `${rejectedCount} rejected -> 6. Communication Agent.`,
  };

  if (hasApproved) {
    edges.e_rdec_sched = { id: 'e_rdec_sched', status: 'completed', progress: 100 };
    nodes.interview_scheduling = {
      ...nodes.interview_scheduling,
      status: 'completed',
      progress: 100,
      outputSummary: `Scheduled ${approvedCount} non-overlapping interview slot(s).`,
    };
    edges.e_sched_slot = { id: 'e_sched_slot', status: 'completed', progress: 100 };
    nodes.slot_confirmed_gate = {
      ...nodes.slot_confirmed_gate,
      status: 'completed',
      progress: 100,
      outputSummary: 'Slots confirmed for communication dispatch.',
    };
    edges.e_slot_req = { id: 'e_slot_req', status: 'skipped', progress: 0 };
    nodes.request_new_availability = {
      ...nodes.request_new_availability,
      status: 'skipped',
      progress: 0,
    };
    edges.e_req_sched = { id: 'e_req_sched', status: 'skipped', progress: 0 };
    edges.e_slot_comm = { id: 'e_slot_comm', status: 'completed', progress: 100 };
  } else {
    edges.e_rdec_sched = { id: 'e_rdec_sched', status: 'skipped', progress: 0 };
    nodes.interview_scheduling = { ...nodes.interview_scheduling, status: 'skipped', progress: 0 };
    edges.e_sched_slot = { id: 'e_sched_slot', status: 'skipped', progress: 0 };
    nodes.slot_confirmed_gate = { ...nodes.slot_confirmed_gate, status: 'skipped', progress: 0 };
    edges.e_slot_req = { id: 'e_slot_req', status: 'skipped', progress: 0 };
    nodes.request_new_availability = {
      ...nodes.request_new_availability,
      status: 'skipped',
      progress: 0,
    };
    edges.e_req_sched = { id: 'e_req_sched', status: 'skipped', progress: 0 };
    edges.e_slot_comm = { id: 'e_slot_comm', status: 'skipped', progress: 0 };
  }

  edges.e_rdec_comm = {
    id: 'e_rdec_comm',
    status: hasRejected ? 'completed' : 'skipped',
    progress: hasRejected ? 100 : 0,
  };

  nodes.communication_agent = {
    ...nodes.communication_agent,
    status: 'completed',
    progress: 100,
    outputSummary: `Dispatched ${approvedCount} interview invite(s) and ${rejectedCount} status notification(s).`,
  };
  edges.e_comm_sqlite = { id: 'e_comm_sqlite', status: 'completed', progress: 100 };
  nodes.sqlite_store = {
    ...nodes.sqlite_store,
    status: 'completed',
    progress: 100,
    outputSummary: 'Saved candidates, slots, emails, and audit logs to SQLite.',
  };
  edges.e_sqlite_dash = { id: 'e_sqlite_dash', status: 'completed', progress: 100 };
  nodes.dashboard_output = {
    ...nodes.dashboard_output,
    status: 'completed',
    progress: 100,
    outputSummary: 'End-to-end hiring workflow completed.',
  };

  const nextCounts: WorkflowResumeCounts = {
    ...(state.resumeCounts || {}),
    approved: approvedCount,
    rejected: rejectedCount,
    slotConfirmed: state.resumeCounts?.slotConfirmed ?? (hasApproved ? approvedCount : 0),
    slotNeedsNew: state.resumeCounts?.slotNeedsNew ?? 0,
  };
  const splitApplied = applySplitBranchVisibility(
    applyEdgeResumeCounts(edges, nextCounts),
    nodes,
    nextCounts
  );

  return {
    ...state,
    isPlaying: false,
    awaitingRecruiterDecision: false,
    completed: true,
    lastDecisionBranch: hasApproved ? 'approve' : 'reject',
    resumeCounts: nextCounts,
    nodes: splitApplied.nodes,
    edges: splitApplied.edges,
  };
}

/**
 * Ensure both branches of any decision diamond remain visibly active/completed whenever
 * resumes split across both conditions (e.g. some have links + some don't; some flagged + some pass).
 */
export function applySplitBranchVisibility(
  edgesInput: Record<string, WorkflowEdgeRuntime>,
  nodesInput: Record<WorkflowNodeId, WorkflowNodeRuntime>,
  counts: WorkflowResumeCounts
): {
  edges: Record<string, WorkflowEdgeRuntime>;
  nodes: Record<WorkflowNodeId, WorkflowNodeRuntime>;
} {
  const edges = { ...edgesInput };
  const nodes = { ...nodesInput };

  // 1. Verification Needed? split (YES if bgYes > 0 AND NO if bgNo > 0)
  if (counts.bgYes !== undefined && counts.bgNo !== undefined) {
    const vGateDone = nodes.verification_gate?.status === 'completed' || nodes.candidate_ranking?.status !== 'idle';
    if (vGateDone) {
      if (counts.bgYes > 0) {
        if (edges.e_vgate_bg.status === 'skipped' || edges.e_vgate_bg.status === 'idle') {
          edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'completed', progress: 100 };
        }
        if (nodes.background_verification.status === 'skipped') {
          nodes.background_verification = { ...nodes.background_verification, status: 'completed', progress: 100 };
        }
        if (edges.e_bg_rank.status === 'skipped') {
          edges.e_bg_rank = { ...edges.e_bg_rank, status: 'completed', progress: 100 };
        }
      }
      if (counts.bgNo > 0) {
        if (edges.e_vgate_rank.status === 'skipped' || edges.e_vgate_rank.status === 'idle') {
          edges.e_vgate_rank = {
            ...edges.e_vgate_rank,
            status: nodes.candidate_ranking?.status === 'completed' || nodes.candidate_ranking?.status === 'running' ? 'completed' : 'flowing',
            progress: nodes.candidate_ranking?.status === 'completed' || nodes.candidate_ranking?.status === 'running' ? 100 : 40,
          };
        }
      }
    }
  }

  // 2. Quality / Fairness Gate split (FLAG if flagged > 0 AND PASS if fairnessPass > 0)
  if (counts.flagged !== undefined && counts.fairnessPass !== undefined) {
    const qGateDone = nodes.quality_gate?.status === 'completed' || nodes.human_recruiter_review?.status !== 'idle';
    if (qGateDone) {
      if (counts.flagged > 0) {
        const reviewResolved =
          nodes.human_recruiter_review?.status === 'completed' ||
          nodes.dashboard_output?.status === 'completed';
        edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'completed', progress: 100 };
        nodes.manual_review_queue = {
          ...nodes.manual_review_queue,
          status: reviewResolved ? 'completed' : 'flagged',
          progress: 100,
        };
        edges.e_manual_human = { ...edges.e_manual_human, status: 'completed', progress: 100 };
      }
      if (counts.fairnessPass > 0) {
        const humanReached = nodes.human_recruiter_review?.status !== 'idle';
        edges.e_qgate_human = {
          ...edges.e_qgate_human,
          status: humanReached ? 'completed' : 'flowing',
          progress: humanReached ? 100 : 40,
        };
      }
    }
  }

  // 3. Slot Confirmed? split (YES if slotConfirmed > 0 AND NO if slotNeedsNew > 0)
  if (counts.slotConfirmed !== undefined && counts.slotNeedsNew !== undefined) {
    const slotDone = nodes.slot_confirmed_gate?.status === 'completed';
    if (slotDone) {
      if (counts.slotConfirmed > 0) {
        edges.e_slot_comm = { ...edges.e_slot_comm, status: 'completed', progress: 100 };
      }
      if (counts.slotNeedsNew > 0) {
        edges.e_slot_req = { ...edges.e_slot_req, status: 'completed', progress: 100 };
        nodes.request_new_availability = {
          ...nodes.request_new_availability,
          status: 'completed',
          progress: 100,
        };
        edges.e_req_sched = { ...edges.e_req_sched, status: 'completed', progress: 100 };
      }
    }
  }

  return { edges, nodes };
}

/**
 * Populate resume/candidate count labels along every edge from real pipeline metrics.
 */
export function applyEdgeResumeCounts(
  edges: Record<string, WorkflowEdgeRuntime>,
  counts: WorkflowResumeCounts
): Record<string, WorkflowEdgeRuntime> {
  const next = { ...edges };
  const uploaded =
    counts.uploaded ?? counts.valid ?? counts.parsed ?? counts.eligible ?? counts.ranked;
  if (!uploaded || uploaded <= 0) return next;

  const setCount = (edgeId: string, passed: number | undefined, total: number | undefined) => {
    const rt = next[edgeId];
    if (!rt || passed === undefined || total === undefined || total <= 0) return;
    next[edgeId] = {
      ...rt,
      passedCount: passed,
      totalCount: total,
      countLabel: `${passed}/${total}`,
    };
  };

  setCount('e_start_orch', uploaded, uploaded);
  setCount('e_orch_parse', uploaded, uploaded);
  setCount('e_orch_valid', uploaded, uploaded);

  const parsed = counts.parsed ?? uploaded;
  setCount('e_parse_anon', parsed, uploaded);
  setCount('e_anon_sync', parsed, uploaded);

  const valid = counts.valid;
  setCount('e_valid_sync', valid, uploaded);
  setCount('e_sync_screen', valid ?? parsed, uploaded);

  const eligible = counts.eligible;
  setCount('e_screen_vgate', eligible, uploaded);

  const vGateDenom = eligible ?? valid ?? uploaded;
  const rawBgYes = counts.bgYes;
  const rawBgNo = counts.bgNo;
  const bgYes =
    rawBgYes !== undefined && eligible !== undefined
      ? Math.min(rawBgYes, eligible)
      : rawBgYes;
  const bgNo =
    rawBgNo !== undefined && eligible !== undefined && bgYes !== undefined && bgYes + rawBgNo > eligible
      ? Math.max(0, eligible - bgYes)
      : rawBgNo;
  if (bgYes !== undefined && bgNo !== undefined) {
    setCount('e_vgate_bg', bgYes, vGateDenom);
    setCount('e_bg_rank', counts.verified !== undefined ? Math.min(counts.verified, bgYes) : bgYes, vGateDenom);
    setCount('e_vgate_rank', bgNo, vGateDenom);
  } else if (counts.verified !== undefined) {
    setCount('e_vgate_bg', counts.verified, vGateDenom);
    setCount('e_bg_rank', counts.verified, vGateDenom);
  } else if (eligible !== undefined) {
    setCount('e_vgate_bg', eligible, uploaded);
    setCount('e_vgate_rank', eligible, uploaded);
  }

  const ranked = counts.ranked;
  setCount('e_rank_fair', ranked, uploaded);
  setCount('e_fair_qgate', ranked, uploaded);
  setCount('e_human_rdec', ranked, uploaded);

  const fairnessTotal =
    ranked ??
    (counts.flagged !== undefined && counts.fairnessPass !== undefined
      ? counts.flagged + counts.fairnessPass
      : uploaded);
  if (counts.flagged !== undefined && fairnessTotal > 0) {
    const fairnessPass = counts.fairnessPass ?? Math.max(0, fairnessTotal - counts.flagged);
    setCount('e_qgate_manual', counts.flagged, fairnessTotal);
    setCount('e_manual_human', counts.flagged, fairnessTotal);
    setCount('e_qgate_human', fairnessPass, fairnessTotal);
  } else if (ranked !== undefined) {
    setCount('e_qgate_human', ranked, ranked);
  }

  const baseDecisionTotal = ranked ?? uploaded;
  if (counts.approved !== undefined) {
    setCount('e_rdec_sched', counts.approved, baseDecisionTotal);
    setCount('e_sched_slot', counts.approved, counts.approved);
    const slotConfirmed = counts.slotConfirmed ?? counts.approved;
    setCount('e_slot_comm', slotConfirmed, counts.approved > 0 ? counts.approved : baseDecisionTotal);
    if (counts.slotNeedsNew !== undefined && counts.slotNeedsNew > 0) {
      setCount('e_slot_req', counts.slotNeedsNew, counts.approved);
      setCount('e_req_sched', counts.slotNeedsNew, counts.approved);
    }
  }
  if (counts.rejected !== undefined) {
    setCount('e_rdec_comm', counts.rejected, baseDecisionTotal);
  }
  if (counts.approved !== undefined || counts.rejected !== undefined) {
    const decided = (counts.approved ?? 0) + (counts.rejected ?? 0);
    setCount('e_comm_sqlite', decided, baseDecisionTotal);
    setCount('e_sqlite_dash', decided, uploaded);
  }

  return next;
}

export function getSyncBranchProgress(state: WorkflowRunState): {
  ready: number;
  total: number;
} {
  const ready = SYNC_REQUIRED_EDGES.filter(
    (edgeId) => state.edges[edgeId]?.status === 'completed'
  ).length;
  return { ready, total: SYNC_REQUIRED_EDGES.length };
}

export interface LiveWorkflowSseEvent {
  stage?: string;
  event_type?: string;
  node_id?: string;
  status?: string;
  summary?: string;
  completed?: number;
  total?: number;
  eligible_count?: number;
  details?: Record<string, any>;
}

/**
 * Apply a single real SSE event from FastAPI / LangGraph to the workflow canvas state,
 * transitioning nodes and setting outgoing edges to 'flowing' so live propagation renders.
 */
export function applyLiveWorkflowEvent(
  state: WorkflowRunState,
  evt: LiveWorkflowSseEvent
): WorkflowRunState {
  const nodes = { ...state.nodes };
  const edges = { ...state.edges };
  const branchConfig = { ...state.branchConfig };
  const counts: WorkflowResumeCounts = { ...(state.resumeCounts || {}) };

  const finalize = (extra: Partial<WorkflowRunState> = {}): WorkflowRunState => {
    const withCounts = applyEdgeResumeCounts(edges, counts);
    const withSplits = applySplitBranchVisibility(withCounts, nodes, counts);
    return {
      ...state,
      branchConfig,
      resumeCounts: counts,
      nodes: withSplits.nodes,
      edges: withSplits.edges,
      ...extra,
    };
  };

  const markNodeCompleted = (id: WorkflowNodeId, summary?: string, status: 'completed' | 'flagged' = 'completed') => {
    nodes[id] = {
      ...nodes[id],
      status,
      progress: 100,
      outputSummary: summary || nodes[id].outputSummary,
    };
    for (const e of WORKFLOW_EDGES) {
      if (e.to === id && edges[e.id].status !== 'skipped') {
        edges[e.id] = { ...edges[e.id], status: 'completed', progress: 100 };
      }
    }
  };

  const markNodeRunning = (id: WorkflowNodeId, summary?: string, progress = 45) => {
    for (const e of WORKFLOW_EDGES) {
      if (e.to === id && edges[e.id].status !== 'skipped') {
        edges[e.id] = { ...edges[e.id], status: 'completed', progress: 100 };
      }
    }
    if (nodes[id].status !== 'completed' && nodes[id].status !== 'flagged') {
      nodes[id] = {
        ...nodes[id],
        status: 'running',
        progress: Math.max(nodes[id].progress, progress),
        outputSummary: summary || nodes[id].outputSummary,
      };
    }
  };

  const flowOutgoingFrom = (id: WorkflowNodeId, excludeEdges: Set<string> = new Set()) => {
    for (const e of WORKFLOW_EDGES) {
      if (e.from !== id || excludeEdges.has(e.id)) continue;
      const targetStatus = nodes[e.to]?.status;
      if (targetStatus === 'completed' || targetStatus === 'flagged' || targetStatus === 'skipped') {
        continue;
      }
      if (edges[e.id].status === 'idle') {
        edges[e.id] = { ...edges[e.id], status: 'flowing', progress: 25 };
      }
    }
  };

  const evtType = evt.event_type || '';
  const nodeId = evt.node_id as WorkflowNodeId | undefined;

  if (evtType === 'candidate_screened') {
    const total = Number(evt.total ?? counts.valid ?? counts.uploaded ?? 0);
    const done = Number(evt.completed ?? 0);
    if (evt.eligible_count !== undefined) counts.eligible = Number(evt.eligible_count);
    const pct = total > 0 ? Math.min(95, Math.round((done / total) * 100)) : 50;
    markNodeRunning('resume_screening', evt.summary, pct);
    return finalize();
  }

  if (evtType === 'candidate_ranked') {
    const total = Number(evt.total ?? counts.eligible ?? 0);
    const done = Number(evt.completed ?? 0);
    counts.ranked = done;
    const pct = total > 0 ? Math.min(95, Math.round((done / total) * 100)) : 50;
    markNodeRunning('candidate_ranking', evt.summary, pct);
    return finalize();
  }

  if (evt.stage === 'background_verification' && evtType !== 'node_completed') {
    branchConfig.verificationNeeded = true;
    markNodeCompleted('verification_gate');
    edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'completed', progress: 100 };
    if (evtType === 'candidate_verification_completed') {
      counts.verified = (counts.verified ?? 0) + 1;
    }
    const denom = counts.eligible ?? counts.valid ?? counts.uploaded ?? 1;
    const pct = evtType === 'node_started' ? 30 : Math.min(95, Math.round(((counts.verified ?? 1) / Math.max(denom, 1)) * 100));
    markNodeRunning('background_verification', evt.summary, pct);
    return finalize();
  }

  if (!nodeId || !(nodeId in nodes)) {
    return state;
  }

  if (evtType === 'node_started') {
    if (nodeId === 'orchestrator') {
      markNodeCompleted('start_ui');
      edges.e_start_orch = { ...edges.e_start_orch, status: 'flowing', progress: 55 };
    }
    if (nodeId === 'anonymization') {
      markNodeCompleted('resume_parsing');
      edges.e_orch_parse = { ...edges.e_orch_parse, status: 'completed', progress: 100 };
      edges.e_parse_anon = { ...edges.e_parse_anon, status: 'completed', progress: 100 };
    }
    if (nodeId === 'background_verification') {
      branchConfig.verificationNeeded = true;
      markNodeCompleted('verification_gate');
      edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'completed', progress: 100 };
    }
    if (nodeId === 'candidate_ranking') {
      markNodeCompleted('verification_gate');
      edges.e_screen_vgate = { ...edges.e_screen_vgate, status: 'completed', progress: 100 };
      if (nodes.background_verification.status === 'idle') {
        branchConfig.verificationNeeded = false;
        nodes.background_verification = { ...nodes.background_verification, status: 'skipped', progress: 0 };
        edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'skipped', progress: 0 };
        edges.e_bg_rank = { ...edges.e_bg_rank, status: 'skipped', progress: 0 };
        edges.e_vgate_rank = { ...edges.e_vgate_rank, status: 'completed', progress: 100 };
      } else {
        edges.e_vgate_rank = { ...edges.e_vgate_rank, status: 'skipped', progress: 0 };
      }
    }
    if (nodeId === 'manual_review_queue') {
      branchConfig.qualityGateFlagged = true;
      markNodeCompleted('quality_gate');
      edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'completed', progress: 100 };
      edges.e_qgate_human = { ...edges.e_qgate_human, status: 'skipped', progress: 0 };
    }
    markNodeRunning(nodeId, evt.summary);
    return finalize();
  }

  if (evtType === 'node_completed') {
    if (nodeId === 'orchestrator') {
      if (evt.details?.resume_count !== undefined) {
        counts.uploaded = Number(evt.details.resume_count);
      }
      markNodeCompleted('start_ui');
      edges.e_start_orch = { ...edges.e_start_orch, status: 'completed', progress: 100 };
      markNodeCompleted('orchestrator');
      flowOutgoingFrom('orchestrator');
      return finalize();
    }
    if (nodeId === 'anonymization') {
      if (evt.details?.parsed_count !== undefined) counts.parsed = Number(evt.details.parsed_count);
      if (evt.details?.total_files !== undefined && !counts.uploaded) counts.uploaded = Number(evt.details.total_files);
      markNodeCompleted('resume_parsing');
      edges.e_orch_parse = { ...edges.e_orch_parse, status: 'completed', progress: 100 };
      edges.e_parse_anon = { ...edges.e_parse_anon, status: 'completed', progress: 100 };
    }
    if (nodeId === 'input_validation' && evt.details?.valid_count !== undefined) {
      counts.valid = Number(evt.details.valid_count);
    }
    if (nodeId === 'sync_join') {
      if (evt.details?.validated_count !== undefined) counts.valid = Number(evt.details.validated_count);
      if (evt.details?.total !== undefined && !counts.uploaded) counts.uploaded = Number(evt.details.total);
      if (evt.details?.bg_yes_count !== undefined) counts.bgYes = Number(evt.details.bg_yes_count);
      if (evt.details?.bg_no_count !== undefined) counts.bgNo = Number(evt.details.bg_no_count);
    }
    if (nodeId === 'resume_screening') {
      if (evt.details?.eligible_count !== undefined) counts.eligible = Number(evt.details.eligible_count);
      if (evt.details?.total_screened !== undefined && !counts.valid) counts.valid = Number(evt.details.total_screened);
      const screenedTotal = Number(evt.details?.total_screened ?? counts.valid ?? counts.uploaded ?? 0);
      const eligTotal = Number(evt.details?.eligible_count ?? counts.eligible ?? screenedTotal);
      const filteredOut = Math.max(0, screenedTotal - eligTotal);
      const summary =
        evt.summary ||
        (filteredOut > 0
          ? `Screened ${screenedTotal} resumes: ${eligTotal} eligible passed forward, ${filteredOut} screened out (ineligible).`
          : `Screened ${screenedTotal} resumes: all ${eligTotal} eligible.`);
      markNodeCompleted('resume_screening', summary);
      edges.e_screen_vgate = { ...edges.e_screen_vgate, status: 'flowing', progress: 45 };
      if ((counts.bgYes ?? 0) > 0 || branchConfig.verificationNeeded) {
        edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'flowing', progress: 30 };
      }
      if ((counts.bgNo ?? 0) > 0) {
        edges.e_vgate_rank = { ...edges.e_vgate_rank, status: 'flowing', progress: 30 };
      }
      return finalize();
    }
    if (nodeId === 'background_verification') {
      if (evt.details?.verified_count !== undefined) counts.verified = Number(evt.details.verified_count);
      if (evt.details?.bg_yes_count !== undefined) counts.bgYes = Number(evt.details.bg_yes_count);
      if (evt.details?.bg_no_count !== undefined) counts.bgNo = Number(evt.details.bg_no_count);
      branchConfig.verificationNeeded = true;
      markNodeCompleted('verification_gate');
      edges.e_vgate_bg = { ...edges.e_vgate_bg, status: 'completed', progress: 100 };
      markNodeCompleted('background_verification', evt.summary);
      edges.e_bg_rank = { ...edges.e_bg_rank, status: 'flowing', progress: 35 };
      return finalize();
    }
    if (nodeId === 'candidate_ranking') {
      if (evt.details?.total_ranked !== undefined) counts.ranked = Number(evt.details.total_ranked);
      if (evt.details?.bg_yes_count !== undefined) counts.bgYes = Number(evt.details.bg_yes_count);
      if (evt.details?.bg_no_count !== undefined) counts.bgNo = Number(evt.details.bg_no_count);
    }
    if (nodeId === 'fairness_audit') {
      const flaggedCount = Number(evt.details?.flagged_count ?? 0);
      const totalRanked = Number(evt.details?.total_ranked ?? counts.ranked ?? 0);
      const passedCount = Number(evt.details?.passed_count ?? Math.max(0, totalRanked - flaggedCount));
      const gateStr = String(evt.details?.overall_gate || (flaggedCount > 0 ? 'FLAG / LOW CONFIDENCE' : 'PASS'));
      const flagged = gateStr !== 'PASS' || flaggedCount > 0;
      counts.flagged = flaggedCount;
      counts.fairnessPass = passedCount;
      counts.ranked = totalRanked;
      branchConfig.qualityGateFlagged = flagged;
      markNodeCompleted('fairness_audit', evt.summary);
      edges.e_fair_qgate = { ...edges.e_fair_qgate, status: 'flowing', progress: 40 };
      if (flaggedCount > 0) {
        edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'flowing', progress: 25 };
      } else {
        edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'skipped', progress: 0 };
        nodes.manual_review_queue = { ...nodes.manual_review_queue, status: 'skipped', progress: 0 };
      }
      if (passedCount > 0 || !flagged) {
        edges.e_qgate_human = { ...edges.e_qgate_human, status: 'flowing', progress: 25 };
      } else {
        edges.e_qgate_human = { ...edges.e_qgate_human, status: 'skipped', progress: 0 };
      }
      return finalize();
    }
    if (nodeId === 'manual_review_queue') {
      if (evt.details?.queued_count !== undefined) counts.flagged = Number(evt.details.queued_count);
      if (counts.fairnessPass === undefined && counts.ranked !== undefined && counts.flagged !== undefined) {
        counts.fairnessPass = Math.max(0, counts.ranked - counts.flagged);
      }
      branchConfig.qualityGateFlagged = true;
      markNodeCompleted('quality_gate');
      markNodeCompleted('manual_review_queue', evt.summary, 'flagged');
      edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'completed', progress: 100 };
      edges.e_manual_human = { ...edges.e_manual_human, status: 'flowing', progress: 35 };
      if ((counts.fairnessPass ?? 0) === 0) {
        edges.e_qgate_human = { ...edges.e_qgate_human, status: 'skipped', progress: 0 };
      }
      return finalize();
    }
    if (nodeId === 'human_recruiter_review') {
      if (evt.details?.total_ranked !== undefined) counts.ranked = Number(evt.details.total_ranked);
      markNodeCompleted('quality_gate');
      edges.e_fair_qgate = { ...edges.e_fair_qgate, status: 'completed', progress: 100 };
      if ((counts.flagged ?? 0) === 0 && nodes.manual_review_queue.status === 'idle') {
        nodes.manual_review_queue = { ...nodes.manual_review_queue, status: 'skipped', progress: 0 };
        edges.e_qgate_manual = { ...edges.e_qgate_manual, status: 'skipped', progress: 0 };
        edges.e_manual_human = { ...edges.e_manual_human, status: 'skipped', progress: 0 };
        edges.e_qgate_human = { ...edges.e_qgate_human, status: 'completed', progress: 100 };
      } else {
        edges.e_manual_human = { ...edges.e_manual_human, status: 'completed', progress: 100 };
        if ((counts.fairnessPass ?? 0) > 0) {
          edges.e_qgate_human = { ...edges.e_qgate_human, status: 'completed', progress: 100 };
        }
      }
      nodes.human_recruiter_review = {
        ...nodes.human_recruiter_review,
        status: 'paused_human',
        progress: 100,
      };
      return finalize({ awaitingRecruiterDecision: true });
    }

    if (nodeId === 'dashboard_output') {
      markNodeCompleted('dashboard_output', evt.summary);
      return finalize({ awaitingRecruiterDecision: false, completed: true });
    }

    if (nodeId === 'recruiter_decision') {
      const hasApproved = Boolean(evt.details?.hasApproved);
      const hasRejected = Boolean(evt.details?.hasRejected);
      if (evt.details?.approvedCount !== undefined) counts.approved = Number(evt.details.approvedCount);
      if (evt.details?.rejectedCount !== undefined) counts.rejected = Number(evt.details.rejectedCount);
      markNodeCompleted('human_recruiter_review');
      edges.e_human_rdec = { ...edges.e_human_rdec, status: 'completed', progress: 100 };
      markNodeCompleted('recruiter_decision', evt.summary);
      edges.e_rdec_sched = hasApproved
        ? { id: 'e_rdec_sched', status: 'flowing', progress: 35 }
        : { id: 'e_rdec_sched', status: 'skipped', progress: 0 };
      edges.e_rdec_comm = hasRejected
        ? { id: 'e_rdec_comm', status: 'flowing', progress: 35 }
        : { id: 'e_rdec_comm', status: 'skipped', progress: 0 };
      if (!hasApproved) {
        nodes.interview_scheduling = { ...nodes.interview_scheduling, status: 'skipped', progress: 0 };
        nodes.slot_confirmed_gate = { ...nodes.slot_confirmed_gate, status: 'skipped', progress: 0 };
        nodes.request_new_availability = { ...nodes.request_new_availability, status: 'skipped', progress: 0 };
        edges.e_sched_slot = { id: 'e_sched_slot', status: 'skipped', progress: 0 };
        edges.e_slot_req = { id: 'e_slot_req', status: 'skipped', progress: 0 };
        edges.e_req_sched = { id: 'e_req_sched', status: 'skipped', progress: 0 };
        edges.e_slot_comm = { id: 'e_slot_comm', status: 'skipped', progress: 0 };
      }
      return finalize({
        awaitingRecruiterDecision: false,
        lastDecisionBranch: hasApproved ? 'approve' : 'reject',
      });
    }

    if (nodeId === 'interview_scheduling') {
      if (evt.details?.scheduled_count !== undefined) counts.slotConfirmed = Number(evt.details.scheduled_count);
      if (evt.details?.needs_new_slot_count !== undefined) counts.slotNeedsNew = Number(evt.details.needs_new_slot_count);
      markNodeCompleted('interview_scheduling', evt.summary);
      edges.e_sched_slot = { id: 'e_sched_slot', status: 'flowing', progress: 45 };
      markNodeCompleted('slot_confirmed_gate');
      edges.e_slot_req = { id: 'e_slot_req', status: 'skipped', progress: 0 };
      edges.e_req_sched = { id: 'e_req_sched', status: 'skipped', progress: 0 };
      nodes.request_new_availability = { ...nodes.request_new_availability, status: 'skipped', progress: 0 };
      edges.e_slot_comm = { id: 'e_slot_comm', status: 'flowing', progress: 35 };
      return finalize({ awaitingRecruiterDecision: false });
    }

    if (nodeId === 'request_new_availability') {
      markNodeCompleted('slot_confirmed_gate');
      edges.e_slot_req = { id: 'e_slot_req', status: 'completed', progress: 100 };
      markNodeCompleted('request_new_availability', evt.summary);
      edges.e_req_sched = { id: 'e_req_sched', status: 'flowing', progress: 45 };
      return finalize({ rescheduleLoopCompleted: true });
    }

    markNodeCompleted(nodeId, evt.summary);
    flowOutgoingFrom(nodeId);
    return finalize();
  }

  if (evtType === 'workflow_status' && evt.status === 'awaiting_slot_confirmation') {
    nodes.slot_confirmed_gate = {
      ...nodes.slot_confirmed_gate,
      status: 'paused_human',
      progress: 100,
    };
    edges.e_sched_slot = { ...edges.e_sched_slot, status: 'completed', progress: 100 };
    return finalize({ awaitingRecruiterDecision: false, awaitingSlotConfirmation: true });
  }

  return state;
}

/**
 * Smoothly advance active 'flowing' edges and 'running' nodes during a live SSE stream
 * without fabricating or completing any backend steps prematurely.
 */
export function advanceLiveFlowTick(state: WorkflowRunState): WorkflowRunState {
  let changed = false;
  const edges = { ...state.edges };
  const nodes = { ...state.nodes };

  for (const edge of Object.values(edges)) {
    if (edge.status === 'flowing' && edge.progress < 96) {
      edges[edge.id] = { ...edge, progress: Math.min(96, edge.progress + 18) };
      changed = true;
    }
  }
  for (const node of Object.values(nodes)) {
    if (node.status === 'running' && node.progress < 90) {
      nodes[node.id] = { ...node, progress: Math.min(90, node.progress + 8) };
      changed = true;
    }
  }

  return changed ? { ...state, edges, nodes } : state;
}

const SUPPORTED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.doc',
  '.zip',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.htm',
  '.rst',
  '.log',
  '.text',
  '.tex',
  '.org',
  '.rtf',
  '.ini',
  '.cfg',
  '.conf',
];

export function validateResumeUploadBatch(
  files: Array<{ name: string; sizeKb: number }>
): {
  items: UploadedResumeFile[];
  validCount: number;
  duplicateCount: number;
  invalidTypeCount: number;
} {
  const seen = new Set<string>();
  let validCount = 0;
  let duplicateCount = 0;
  let invalidTypeCount = 0;

  const items: UploadedResumeFile[] = files.map((file, idx) => {
    const normalized = file.name.trim().toLowerCase();
    const isSupported = SUPPORTED_UPLOAD_EXTENSIONS.some((ext) => normalized.endsWith(ext));

    if (!isSupported) {
      invalidTypeCount += 1;
      return {
        id: `upload-${idx}-${normalized}`,
        name: file.name,
        sizeKb: file.sizeKb,
        valid: false,
        issue: 'Unsupported file type (.pdf, .docx, text files, or .zip supported)',
      };
    }

    if (seen.has(normalized)) {
      duplicateCount += 1;
      return {
        id: `upload-${idx}-${normalized}`,
        name: file.name,
        sizeKb: file.sizeKb,
        valid: false,
        issue: 'Duplicate filename detected',
      };
    }

    seen.add(normalized);
    validCount += 1;
    return {
      id: `upload-${idx}-${normalized}`,
      name: file.name,
      sizeKb: file.sizeKb,
      valid: true,
    };
  });

  return { items, validCount, duplicateCount, invalidTypeCount };
}

export function draftDecisionEmail(
  candidate: Candidate,
  job: JobPosting,
  decision: 'approved' | 'rejected',
  selectedSlot?: string
): Omit<DispatchedEmail, 'id' | 'sentAt'> {
  if (decision === 'approved') {
    const slot = selectedSlot || candidate.proposedSlots[0] || 'Thu, Oct 29 · 10:30 AM IST';
    return {
      jobId: job.id,
      candidateId: candidate.id,
      candidateName: candidate.fullName,
      recipientEmail: candidate.email,
      decision: 'approved',
      scheduledSlot: slot,
      subject: `Interview Invitation: ${job.title} — HireIQ Talent Team`,
      body: `Dear ${candidate.fullName},\n\nThank you for applying for the ${job.title} position (${job.department}). After completing our structured evaluation and hiring team review, we are excited to invite you to the technical interview stage.\n\nProposed Interview Slot: ${slot}\nFormat: 45-minute technical architecture & role discussion\n\nPlease reply to confirm this time or share alternative availability so our scheduling assistant can update your invite immediately.\n\nWarm regards,\nHiring Team via HireIQ`,
    };
  }

  return {
    jobId: job.id,
    candidateId: candidate.id,
    candidateName: candidate.fullName,
    recipientEmail: candidate.email,
    decision: 'rejected',
    subject: `Application Update: ${job.title}`,
    body: `Dear ${candidate.fullName},\n\nThank you for taking the time to apply for the ${job.title} role with our ${job.department} team. We carefully reviewed your experience and project background against our current role requirements.\n\nWhile we will not be moving forward with an interview for this specific opening, we appreciate your interest and will keep your profile in mind for future opportunities that align closely with your strengths.\n\nWishing you the very best,\nHiring Team via HireIQ`,
  };
}

export function buildPathData(waypoints: Array<{ x: number; y: number }>): string {
  if (waypoints.length === 0) return '';
  return waypoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
    .join(' ');
}

export function getPointAlongWaypoints(
  waypoints: Array<{ x: number; y: number }>,
  progressPercent: number
): { x: number; y: number; angleDeg: number } {
  if (waypoints.length === 0) return { x: 0, y: 0, angleDeg: 0 };
  if (waypoints.length === 1) return { x: waypoints[0].x, y: waypoints[0].y, angleDeg: 0 };

  const segments: Array<{ from: { x: number; y: number }; to: { x: number; y: number }; len: number }> = [];
  let totalLen = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segments.push({ from: a, to: b, len });
    totalLen += len;
  }

  if (totalLen === 0) return { x: waypoints[0].x, y: waypoints[0].y, angleDeg: 0 };

  const clamped = Math.max(0, Math.min(100, progressPercent)) / 100;
  let targetDist = clamped * totalLen;

  for (const seg of segments) {
    if (targetDist <= seg.len || seg === segments[segments.length - 1]) {
      const t = seg.len === 0 ? 0 : Math.min(1, targetDist / seg.len);
      const x = seg.from.x + (seg.to.x - seg.from.x) * t;
      const y = seg.from.y + (seg.to.y - seg.from.y) * t;
      const angleDeg = (Math.atan2(seg.to.y - seg.from.y, seg.to.x - seg.from.x) * 180) / Math.PI;
      return { x, y, angleDeg };
    }
    targetDist -= seg.len;
  }

  const last = waypoints[waypoints.length - 1];
  return { x: last.x, y: last.y, angleDeg: 0 };
}
