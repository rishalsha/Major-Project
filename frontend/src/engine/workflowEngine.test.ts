import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_CANDIDATES, SEED_JOBS } from '../data/seedData';
import { mapAuditLog } from '../api/mappers';
import {
  WORKFLOW_EDGES,
  WORKFLOW_NODE_MAP,
  advanceLiveFlowTick,
  advanceWorkflowTick,
  applyLiveWorkflowEvent,
  applyRecruiterDecisionToWorkflow,
  createInitialWorkflowState,
  draftDecisionEmail,
  getPointAlongWaypoints,
  getSyncBranchProgress,
  settlePhase2WorkflowState,
  validateResumeUploadBatch,
} from './workflowEngine';

const sampleJob = SEED_JOBS[0];
const sampleCandidates = SEED_CANDIDATES.filter((c) => c.jobId === sampleJob.id);

test('parallel fan-out activates all 3 branches and SYNC / JOIN waits for all 3 edges to reach 100%', () => {
  let state = createInitialWorkflowState(sampleJob.id, {
    verificationNeeded: true,
    qualityGateFlagged: true,
    slotRequiresReschedule: false,
  });

  // Advance until orchestrator finishes and its 3 outgoing edges start flowing
  let sawThreeParallelEdges = false;
  let sawSyncWaiting = false;

  for (let i = 0; i < 60; i++) {
    state = advanceWorkflowTick(state, sampleJob, sampleCandidates);
    if (
      state.edges.e_orch_jd.status === 'flowing' &&
      state.edges.e_orch_parse.status === 'flowing' &&
      state.edges.e_orch_valid.status === 'flowing'
    ) {
      sawThreeParallelEdges = true;
    }

    const syncProgress = getSyncBranchProgress(state);
    if (syncProgress.ready > 0 && syncProgress.ready < 3) {
      // SYNC / JOIN must NOT start running until all 3 incoming edges complete
      assert.notEqual(state.nodes.sync_join.status, 'running');
      assert.notEqual(state.nodes.sync_join.status, 'completed');
      sawSyncWaiting = true;
    }

    if (state.nodes.sync_join.status === 'running') {
      assert.equal(getSyncBranchProgress(state).ready, 3);
      break;
    }
  }

  assert.equal(sawThreeParallelEdges, true, 'All 3 orchestrator fan-out edges should flow concurrently');
  assert.equal(sawSyncWaiting, true, 'SYNC / JOIN should wait while fewer than 3 branches have arrived');
  assert.equal(state.nodes.sync_join.status, 'running', 'SYNC / JOIN should activate once 3/3 edges complete');
});

test('Phase 1 respects conditional routing and pauses at Recruiter decision gate', () => {
  // Case A: verificationNeeded = false, qualityGateFlagged = false
  let stateBypass = createInitialWorkflowState(sampleJob.id, {
    verificationNeeded: false,
    qualityGateFlagged: false,
    slotRequiresReschedule: false,
  });

  for (let i = 0; i < 220 && !stateBypass.awaitingRecruiterDecision; i++) {
    stateBypass = advanceWorkflowTick(stateBypass, sampleJob, sampleCandidates);
  }

  assert.equal(stateBypass.awaitingRecruiterDecision, true);
  assert.equal(stateBypass.nodes.recruiter_decision.status, 'paused_human');
  assert.equal(stateBypass.nodes.background_verification.status, 'skipped');
  assert.equal(stateBypass.nodes.manual_review_queue.status, 'skipped');
  assert.equal(stateBypass.edges.e_vgate_rank.status, 'completed');
  assert.equal(stateBypass.edges.e_qgate_human.status, 'completed');

  // Case B: verificationNeeded = true, qualityGateFlagged = true
  let stateFull = createInitialWorkflowState(sampleJob.id, {
    verificationNeeded: true,
    qualityGateFlagged: true,
    slotRequiresReschedule: false,
  });

  for (let i = 0; i < 260 && !stateFull.awaitingRecruiterDecision; i++) {
    stateFull = advanceWorkflowTick(stateFull, sampleJob, sampleCandidates);
  }

  assert.equal(stateFull.awaitingRecruiterDecision, true);
  assert.equal(stateFull.nodes.background_verification.status, 'completed');
  assert.equal(stateFull.nodes.manual_review_queue.status, 'flagged');
  assert.equal(stateFull.edges.e_vgate_bg.status, 'completed');
  assert.equal(stateFull.edges.e_qgate_manual.status, 'completed');
});

test('Phase 2 handles Approve (with reschedule retry loop) and Reject paths through Communication, SQLite, and Dashboard', () => {
  let baseState = createInitialWorkflowState(sampleJob.id, {
    verificationNeeded: true,
    qualityGateFlagged: false,
    slotRequiresReschedule: true,
  });

  for (let i = 0; i < 250 && !baseState.awaitingRecruiterDecision; i++) {
    baseState = advanceWorkflowTick(baseState, sampleJob, sampleCandidates);
  }
  assert.equal(baseState.awaitingRecruiterDecision, true);

  // Trigger APPROVE with reschedule loop enabled
  let approveState = applyRecruiterDecisionToWorkflow(
    baseState,
    'approve',
    'Arjun Menon',
    sampleJob,
    sampleCandidates
  );

  for (let i = 0; i < 200 && !approveState.completed; i++) {
    approveState = advanceWorkflowTick(approveState, sampleJob, sampleCandidates);
  }

  assert.equal(approveState.completed, true);
  assert.equal(approveState.rescheduleLoopCompleted, true);
  assert.equal(approveState.nodes.request_new_availability.status, 'completed');
  assert.equal(approveState.nodes.interview_scheduling.status, 'completed');
  assert.equal(approveState.nodes.communication_agent.status, 'completed');
  assert.equal(approveState.nodes.sqlite_store.status, 'completed');
  assert.equal(approveState.nodes.dashboard_output.status, 'completed');

  // Trigger REJECT directly from baseState
  let rejectState = applyRecruiterDecisionToWorkflow(
    baseState,
    'reject',
    'Sana Farooq',
    sampleJob,
    sampleCandidates
  );

  for (let i = 0; i < 150 && !rejectState.completed; i++) {
    rejectState = advanceWorkflowTick(rejectState, sampleJob, sampleCandidates);
  }

  assert.equal(rejectState.completed, true);
  assert.equal(rejectState.nodes.interview_scheduling.status, 'skipped');
  assert.equal(rejectState.edges.e_rdec_comm.status, 'completed');
  assert.equal(rejectState.nodes.communication_agent.status, 'completed');
  assert.equal(rejectState.nodes.sqlite_store.status, 'completed');
  assert.equal(rejectState.nodes.dashboard_output.status, 'completed');
});

test('validateResumeUploadBatch flags duplicates and unsupported extensions', () => {
  const result = validateResumeUploadBatch([
    { name: 'alice.pdf', sizeKb: 120 },
    { name: 'bob.docx', sizeKb: 95 },
    { name: 'ALICE.pdf', sizeKb: 120 },
    { name: 'photo.png', sizeKb: 400 },
  ]);

  assert.equal(result.validCount, 2);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.invalidTypeCount, 1);
  assert.equal(result.items[2].valid, false);
  assert.equal(result.items[3].valid, false);
});

test('draftDecisionEmail creates tailored invite and rejection drafts and geometry interpolator works', () => {
  const candidate = sampleCandidates[0];
  const invite = draftDecisionEmail(candidate, sampleJob, 'approved', candidate.proposedSlots[1]);
  assert.match(invite.subject, /Interview Invitation/);
  assert.match(invite.body, new RegExp(candidate.proposedSlots[1]));

  const reject = draftDecisionEmail(candidate, sampleJob, 'rejected');
  assert.match(reject.subject, /Application Update/);
  assert.equal(reject.scheduledSlot, undefined);

  const mid = getPointAlongWaypoints(
    [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ],
    50
  );
  assert.equal(Math.round(mid.x), 100);
  assert.equal(Math.round(mid.y), 0);
});

test('applyLiveWorkflowEvent transitions SSE nodes and flowing edges cleanly', () => {
  let state = createInitialWorkflowState('run-sse-1', undefined, false);
  state = applyLiveWorkflowEvent(state, {
    node_id: 'orchestrator',
    event_type: 'node_completed',
    details: { resume_count: 10 },
  });
  assert.equal(state.nodes.orchestrator.status, 'completed');
  assert.equal(state.edges.e_orch_jd.status, 'flowing');
  assert.equal(state.edges.e_orch_parse.status, 'flowing');
  assert.equal(state.edges.e_orch_parse.countLabel, '10/10');
  assert.equal(state.edges.e_orch_valid.status, 'flowing');

  state = advanceLiveFlowTick(state);
  assert.ok(state.edges.e_orch_jd.progress > 25);

  state = applyLiveWorkflowEvent(state, { node_id: 'jd_analysis', event_type: 'node_completed' });
  assert.equal(state.edges.e_orch_jd.status, 'completed');
  assert.equal(state.edges.e_jd_sync.status, 'flowing');

  state = applyLiveWorkflowEvent(state, {
    event_type: 'candidate_screened',
    node_id: 'resume_screening',
    completed: 5,
    total: 10,
    eligible_count: 4,
    summary: 'Screened 5/10 resumes (4 eligible)',
  });
  assert.equal(state.nodes.resume_screening.progress, 50);
  assert.equal(state.edges.e_screen_vgate.countLabel, '4/10');

  state = applyLiveWorkflowEvent(state, {
    node_id: 'resume_screening',
    event_type: 'node_completed',
    details: { total_screened: 10, eligible_count: 7 },
  });
  assert.equal(state.edges.e_screen_vgate.countLabel, '7/10');

  state = applyLiveWorkflowEvent(state, {
    node_id: 'human_recruiter_review',
    event_type: 'node_completed',
    details: { total_ranked: 7 },
  });
  assert.equal(state.nodes.human_recruiter_review.status, 'paused_human');
  assert.equal(state.awaitingRecruiterDecision, true);

  const settled = settlePhase2WorkflowState(state, {
    hasApproved: true,
    hasRejected: true,
    approvedCount: 2,
    rejectedCount: 5,
  });
  assert.equal(settled.completed, true);
  assert.equal(settled.awaitingRecruiterDecision, false);
  assert.equal(settled.nodes.interview_scheduling.status, 'completed');
  assert.equal(settled.nodes.communication_agent.status, 'completed');
  assert.equal(settled.nodes.sqlite_store.status, 'completed');
  assert.equal(settled.nodes.dashboard_output.status, 'completed');
  assert.equal(settled.edges.e_rdec_sched.status, 'completed');
  assert.equal(settled.edges.e_rdec_sched.countLabel, '2/7');
  assert.equal(settled.edges.e_rdec_comm.status, 'completed');
  assert.equal(settled.edges.e_rdec_comm.countLabel, '5/7');
});

test('simultaneous dual-branch split highlights both active paths and exact per-resume edge counts', () => {
  let state = createInitialWorkflowState('run-split-1', {
    verificationNeeded: true,
    qualityGateFlagged: true,
    slotRequiresReschedule: false,
  });

  state = applyLiveWorkflowEvent(state, {
    node_id: 'sync_join',
    event_type: 'node_completed',
    details: {
      total: 7,
      validated_count: 7,
      verification_needed: true,
      bg_yes_count: 5,
      bg_no_count: 2,
    },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'resume_screening',
    event_type: 'node_completed',
    details: { total_screened: 7, eligible_count: 7 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'background_verification',
    event_type: 'node_completed',
    details: {
      verified_count: 5,
      total_checked: 5,
      bg_yes_count: 5,
      bg_no_count: 2,
    },
  });

  assert.notEqual(state.edges.e_vgate_bg.status, 'skipped');
  assert.notEqual(state.edges.e_vgate_bg.status, 'idle');
  assert.equal(state.edges.e_vgate_bg.countLabel, '5/7');
  assert.notEqual(state.edges.e_vgate_rank.status, 'skipped');
  assert.notEqual(state.edges.e_vgate_rank.status, 'idle');
  assert.equal(state.edges.e_vgate_rank.countLabel, '2/7');
  assert.equal(state.edges.e_bg_rank.countLabel, '5/7');

  state = applyLiveWorkflowEvent(state, {
    node_id: 'candidate_ranking',
    event_type: 'node_completed',
    details: { total_ranked: 7 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'fairness_audit',
    event_type: 'node_completed',
    details: { flagged_count: 2, passed_count: 5 },
  });

  assert.notEqual(state.nodes.manual_review_queue.status, 'skipped');
  assert.notEqual(state.edges.e_qgate_manual.status, 'skipped');
  assert.notEqual(state.edges.e_qgate_manual.status, 'idle');
  assert.equal(state.edges.e_qgate_manual.countLabel, '2/7');
  assert.notEqual(state.edges.e_qgate_human.status, 'skipped');
  assert.notEqual(state.edges.e_qgate_human.status, 'idle');
  assert.equal(state.edges.e_qgate_human.countLabel, '5/7');
  assert.equal(state.edges.e_manual_human.countLabel, '2/7');

  state = applyLiveWorkflowEvent(state, {
    node_id: 'recruiter_decision',
    event_type: 'node_completed',
    details: { hasApproved: true, hasRejected: true, approvedCount: 4, rejectedCount: 3 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'interview_scheduling',
    event_type: 'node_completed',
    details: { scheduled_count: 3, needs_new_slot_count: 1 },
  });

  assert.notEqual(state.edges.e_rdec_sched.status, 'skipped');
  assert.equal(state.edges.e_rdec_sched.countLabel, '4/7');
  assert.notEqual(state.edges.e_rdec_comm.status, 'skipped');
  assert.equal(state.edges.e_rdec_comm.countLabel, '3/7');
  assert.notEqual(state.edges.e_slot_comm.status, 'skipped');
  assert.equal(state.edges.e_slot_comm.countLabel, '3/4');
  assert.notEqual(state.edges.e_slot_req.status, 'skipped');
  assert.equal(state.edges.e_slot_req.countLabel, '1/4');
  assert.notEqual(state.edges.e_req_sched.status, 'skipped');
  assert.equal(state.edges.e_req_sched.countLabel, '1/4');
});

test('completed Phase 2 resolves manual_review_queue badge, fixes SVG layout clearance, and formats audit logs without raw JSON', () => {
  assert.ok(WORKFLOW_NODE_MAP.background_verification.height >= 90);
  const rejectEdge = WORKFLOW_EDGES.find((e) => e.id === 'e_rdec_comm');
  assert.ok(rejectEdge && rejectEdge.labelPos);
  // Ensure REJECT / HOLD label sits clear of the vertical waypoint stroke x
  const verticalStrokeX = rejectEdge.waypoints[1].x;
  assert.ok(Math.abs(rejectEdge.labelPos.x - verticalStrokeX) >= 35);

  let state = createInitialWorkflowState('run-settle-manual', {
    verificationNeeded: false,
    qualityGateFlagged: true,
    slotRequiresReschedule: false,
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'sync_join',
    event_type: 'node_completed',
    details: { total: 4, validated_count: 4, bg_yes_count: 0, bg_no_count: 4 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'candidate_ranking',
    event_type: 'node_completed',
    details: { total_ranked: 4 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'fairness_audit',
    event_type: 'node_completed',
    details: { flagged_count: 1, passed_count: 3 },
  });
  state = applyLiveWorkflowEvent(state, {
    node_id: 'human_recruiter_review',
    event_type: 'node_completed',
    details: { total_ranked: 4 },
  });
  assert.equal(state.nodes.manual_review_queue.status, 'flagged');

  const settled = settlePhase2WorkflowState(state, {
    hasApproved: true,
    hasRejected: true,
    approvedCount: 2,
    rejectedCount: 2,
  });
  assert.equal(settled.completed, true);
  assert.equal(settled.nodes.manual_review_queue.status, 'completed');

  const mappedAudit = mapAuditLog({
    id: 42,
    session_id: 1,
    stage: 'fairness_audit',
    event_type: 'fairness_audit_completed',
    actor: 'fairness_auditor',
    details: { overall_gate: 'PASS', flags: ['missing_evidence'], flagged_count: 1 },
  });
  assert.equal(mappedAudit.details.includes('{'), false);
  assert.match(mappedAudit.details, /Missing Evidence/);
});
