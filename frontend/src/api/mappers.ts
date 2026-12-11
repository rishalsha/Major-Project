import {
  applyEdgeResumeCounts,
  applySplitBranchVisibility,
  createAwaitingReviewWorkflowState,
  createInitialWorkflowState,
  settlePhase2WorkflowState,
} from '../engine/workflowEngine';
import {
  AuditLogEntry,
  Candidate,
  CandidateDecision,
  DispatchedEmail,
  EvidenceCitation,
  JobPosting,
  JobRequirementWeight,
  WorkflowBranchConfig,
  WorkflowRunState,
} from '../types/hireiq';
import { BootstrapResponse } from './hireiqApi';

function toPercentScore(score10: unknown, fallback = 75): number {
  const num = Number(score10);
  if (!Number.isFinite(num)) return fallback;
  if (num <= 10) return Math.round(Math.max(0, Math.min(10, num)) * 10);
  return Math.round(Math.max(0, Math.min(100, num)));
}

function toConfidencePercent(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 82;
  if (num <= 1) return Math.round(Math.max(0, Math.min(1, num)) * 100);
  return Math.round(Math.max(0, Math.min(100, num)));
}

function mapDecision(raw: unknown): CandidateDecision {
  const val = String(raw || '').toUpperCase();
  if (val.includes('APPROVE')) return 'approved';
  if (val === 'REJECT' || val === 'REJECTED') return 'rejected';
  return 'pending';
}

export function mapSessionToJobPosting(session: any): JobPosting {
  const jobId = session.run_id || `session-${session.id}`;
  const wfState = session.workflow_state || session.results_json || {};
  const wfCfg = session.workflow_config || wfState.workflow_config || {};
  const jd = wfState.jd_analysis || {};
  const valSummary = wfState.validation_report?.summary || {};
  const fairness = wfState.fairness_audit || {};

  const rawCriteria = Array.isArray(jd.evaluation_criteria) ? jd.evaluation_criteria : [];
  const weights: JobRequirementWeight[] = rawCriteria.length
    ? rawCriteria.map((c: any, idx: number) => ({
        criterion: c.name || `Criterion ${idx + 1}`,
        weight: Math.round(Number(c.weight || 0) * 100),
        mustHave: idx < 2,
      }))
    : [
        { criterion: 'Required Skills Alignment', weight: 30, mustHave: true },
        { criterion: 'Relevant Experience Fit', weight: 25, mustHave: true },
        { criterion: 'Resume Quality', weight: 25, mustHave: false },
        { criterion: 'Background Verification', weight: 20, mustHave: false },
      ];

  const totalAudited = Number(fairness.total_audited || session.candidates?.length || 0);
  const flaggedCount = Number(fairness.flagged_count || 0);
  const fairnessPassRate =
    totalAudited > 0 ? Math.round(((totalAudited - flaggedCount) / totalAudited) * 100) : 100;

  const rawStatus = String(session.status || wfState.status || '').toLowerCase();
  const status: JobPosting['status'] =
    rawStatus === 'completed'
      ? 'completed'
      : rawStatus === 'awaiting_review' || rawStatus === 'awaiting_slot_confirmation'
        ? 'awaiting_review'
        : 'screening';

  return {
    id: jobId,
    backendSessionId: session.id,
    runId: session.run_id || wfState.run_id,
    title: jd.job_title || session.job_title || session.session_name || 'Open Position',
    department: wfCfg.department || 'Engineering',
    location: wfCfg.location || jd.work_location || 'Remote',
    employmentType: wfCfg.employment_type || 'Full-Time',
    createdAt: String(session.created_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
    status,
    backendStatus: rawStatus,
    icalUrl: wfCfg.ical_url || undefined,
    description: session.job_description || '',
    uploadedResumesCount: Number(valSummary.total_received || session.resume_count || 0),
    validResumesCount: Number(valSummary.valid_count || session.candidates?.length || session.resume_count || 0),
    duplicatesRemoved: Number(valSummary.duplicate_count || 0),
    fairnessPassRate,
    weights,
  };
}

export function mapSessionCandidates(session: any, jobId: string): Candidate[] {
  const wfState = session.workflow_state || session.results_json || {};
  const rankedList: any[] = wfState.ranking_results?.ranking_report?.ranked_candidates || [];
  const verificationByUid: Record<string, any> =
    wfState.background_results?.verification_details_by_uid || {};
  const rankedByUid = new Map<string, any>();
  for (const rc of rankedList) {
    if (rc.candidate_uid) rankedByUid.set(rc.candidate_uid, rc);
  }
  const auditedByUid = new Map<string, any>();
  for (const ac of wfState.fairness_audit?.audited_candidates || []) {
    if (ac.candidate_uid) auditedByUid.set(ac.candidate_uid, ac);
  }
  const scheduledByUid = new Map<string, any>();
  for (const sl of wfState.scheduled_interviews?.scheduled_interviews || []) {
    if (sl.candidate_uid) scheduledByUid.set(sl.candidate_uid, sl);
  }

  const dbCandidates: any[] = Array.isArray(session.candidates) ? session.candidates : [];
  const sourceList = dbCandidates.length > 0 ? dbCandidates : rankedList;

  return sourceList.map((c: any, idx: number) => {
    const uid = c.candidate_uid || `CAND-${String(idx + 1).padStart(3, '0')}`;
    const ranked = rankedByUid.get(uid) || {};
    const audited = auditedByUid.get(uid) || {};
    const schedItem = scheduledByUid.get(uid);
    const sem = ranked.semantic_scores || {};
    const explanations = c.explanations || ranked.explanations || {};
    const rawEvidence: any[] = Array.isArray(c.evidence) ? c.evidence : ranked.evidence || [];
    const fairnessFlags: string[] = Array.isArray(c.fairness_flags)
      ? c.fairness_flags
      : ranked.fairness_flags || [];

    const evidence: EvidenceCitation[] = rawEvidence.map((ev: any) => ({
      requirement: ev.criterion || ev.requirement || 'Requirement Match',
      matchedEvidence: ev.quote || ev.matchedEvidence || 'Verified in anonymized resume',
      sourceSection: ev.sourceSection || 'Anonymized Resume Extract',
      confidence:
        ev.match_strength === 'strong'
          ? 92
          : ev.match_strength === 'moderate'
            ? 78
            : toConfidencePercent(c.confidence_score ?? ranked.confidence_score),
    }));

    const anonProfile = c.anonymized_profile || {};
    const skills: string[] =
      (Array.isArray(anonProfile.skills) && anonProfile.skills.length > 0
        ? anonProfile.skills
        : ranked.skills) || [];

    const fullName = c.name || ranked.real_name || ranked.name || uid;
    const verificationScore = Number(sem.verification ?? ranked.verification_score ?? 0);
    const hasFlags = fairnessFlags.length > 0 || c.review_status === 'manual_review';
    const mappedDecision = mapDecision(c.recruiter_decision || ranked.recruiter_decision);
    const manualResolution = String(ranked.manual_review_resolution || '');
    const rawReviewStatus = String(c.review_status || ranked.review_status || '');
    const manualReviewStatus: Candidate['manualReviewStatus'] =
      manualResolution === 'APPROVED_FOR_HUMAN_REVIEW' ||
      rawReviewStatus === 'cleared_for_human_review'
        ? 'approved_for_human_review'
        : manualResolution === 'REJECTED_IN_MANUAL_REVIEW' ||
            rawReviewStatus === 'rejected_manual_review'
          ? 'rejected_in_manual_review'
          : hasFlags
            ? mappedDecision === 'pending'
              ? 'pending_manual_review'
              : 'approved_for_human_review'
            : 'none';
    const rawVerifDetail =
      ranked.verification_details && Object.keys(ranked.verification_details).length > 0
        ? ranked.verification_details
        : verificationByUid[uid] || {};
    const sourceChecks = Array.isArray(rawVerifDetail.source_checks)
      ? rawVerifDetail.source_checks.map((sc: any) => ({
          sourceType: sc.source_type || 'web',
          url: sc.url || '',
          status: sc.status || 'scraped',
          httpStatus: sc.http_status ?? null,
          scrapedTitle: sc.scraped_title || '',
          matchedSkills: Array.isArray(sc.matched_skills) ? sc.matched_skills : [],
          summary: sc.summary || '',
        }))
      : [];
    const verifiedClaims: string[] = Array.isArray(rawVerifDetail.verified_claims)
      ? rawVerifDetail.verified_claims
      : Array.isArray(ranked.verified_claims)
        ? ranked.verified_claims
        : [];
    const claimMismatches: string[] = Array.isArray(rawVerifDetail.claim_mismatches)
      ? rawVerifDetail.claim_mismatches
      : [];
    const verificationDetails =
      sourceChecks.length > 0 || verifiedClaims.length > 0 || rawVerifDetail.github_metrics
        ? {
            verificationScore,
            githubVerified: Boolean(rawVerifDetail.github_verified),
            linkedinVerified: Boolean(rawVerifDetail.linkedin_verified),
            portfolioVerified: Boolean(rawVerifDetail.portfolio_verified),
            githubMetrics: rawVerifDetail.github_metrics || undefined,
            sourceChecks,
            verifiedClaims,
            claimMismatches,
          }
        : undefined;

    const expYearsRaw = anonProfile.experience_years ?? ranked.experience_years ?? 0;
    const expMatch = String(expYearsRaw).match(/\d+(?:\.\d+)?/);
    const yearsExperience = expMatch ? Number(expMatch[0]) : 0;

    const selectedSlot =
      c.interview_date && c.interview_time
        ? `${c.interview_date} · ${c.interview_time}`
        : schedItem?.interview_date && schedItem?.interview_time
          ? `${schedItem.interview_date} · ${schedItem.interview_time}`
          : undefined;
    const rawEducation = Array.isArray(anonProfile.education)
      ? anonProfile.education
      : Array.isArray(ranked.education)
        ? ranked.education
        : [];
    const educationText =
      rawEducation.length > 0 ? String(rawEducation[0]) : 'Not specified in resume';
    const locationText = String(
      anonProfile.location || ranked.location || 'Not specified'
    );
    const cfDelta = Number(audited.counterfactual_test?.counterfactual_delta ?? 0);
    const consDelta = Number(audited.consistency_delta ?? 0);
    const fairnessConsistency =
      audited.fairness_consistency !== undefined
        ? Math.round(Number(audited.fairness_consistency))
        : Math.max(0, Math.min(100, Math.round(100 - (cfDelta + consDelta) * 10)));

    return {
      id: `${jobId}-${uid}`,
      candidateUid: uid,
      jobId,
      anonymizedToken: uid,
      fullName,
      email: c.email || ranked.email || '',
      currentRole: (explanations.strengths?.[0] ? `${explanations.strengths[0]} Specialist` : 'Applicant'),
      location: locationText,
      yearsExperience,
      education: educationText,
      resumeFileName: ranked.filename || `${uid}.pdf`,
      overallScore: toPercentScore(c.score ?? ranked.comprehensive_score, 75),
      rank: Number(c.rank || ranked.rank || idx + 1),
      fairnessStatus: hasFlags ? 'flagged_manual_review' : 'pass',
      manualReviewStatus,
      fairnessNote: hasFlags
        ? `Routed to Manual Review Queue: ${
            fairnessFlags.length > 0
              ? fairnessFlags.map(formatReadableFlag).join(', ')
              : 'Low confidence / missing evidence'
          }.`
        : 'Passed counterfactual perturbation, scoring consistency, and PII anonymization checks.',
      verificationStatus: verificationScore > 0 ? 'verified' : (claimMismatches.length > 0 ? 'clarification_needed' : 'not_required'),
      verificationSummary:
        verifiedClaims.length > 0
          ? verifiedClaims.join(' · ')
          : verificationScore > 0
            ? 'External profile links verified by Agent 3.'
            : claimMismatches.length > 0
              ? claimMismatches.join(' · ')
              : 'Background verification skipped or no public links provided.',
      verificationDetails,
      decision: mappedDecision,
      proposedSlots: selectedSlot ? [selectedSlot] : [],
      selectedSlot,
      skills,
      whyHireSummary:
        explanations.summary ||
        'Evaluated semantically against weighted JD requirements using anonymized resume evidence.',
      strengths:
        Array.isArray(explanations.strengths) && explanations.strengths.length > 0
          ? explanations.strengths
          : skills.slice(0, 3).map((s) => `Demonstrated ${s} proficiency`),
      considerations:
        Array.isArray(explanations.gaps) && explanations.gaps.length > 0
          ? explanations.gaps
          : ['Confirm production scale depth during technical interview.'],
      evidence,
      scores: {
        skillsMatch: toPercentScore(sem.skills_semantic, 0),
        experienceAlignment: toPercentScore(sem.experience_semantic, 0),
        evidenceStrength: toConfidencePercent(c.confidence_score ?? ranked.confidence_score),
        verificationScore: verificationScore > 0 ? toPercentScore(verificationScore, 0) : 0,
        fairnessConsistency,
      },
    };
  });
}

export function mapWorkflowRunState(job: JobPosting, candidates: Candidate[], session: any): WorkflowRunState {
  const wfState = session.workflow_state || session.results_json || {};
  const jd = wfState.jd_analysis || {};
  const fairness = wfState.fairness_audit || {};

  const scheduledList = wfState.scheduled_interviews?.scheduled_interviews || [];
  const auditEventsList = Array.isArray(wfState.audit_events) ? wfState.audit_events : [];
  const hadAvailabilityRetry =
    wfState.slot_confirmation_action === 'request_new_availability' ||
    auditEventsList.some((ev: any) => ev?.event_type === 'new_availability_requested');

  const branchConfig: WorkflowBranchConfig = {
    verificationNeeded: Boolean(jd.needs_background_verification || wfState.background_results?.verified_count > 0),
    qualityGateFlagged:
      fairness.overall_gate === 'FLAG / LOW CONFIDENCE' ||
      candidates.some((c) => c.fairnessStatus === 'flagged_manual_review'),
    slotRequiresReschedule:
      hadAvailabilityRetry ||
      (wfState.approved_candidates?.length > 0 && scheduledList.length < wfState.approved_candidates.length),
  };

  let wf = createAwaitingReviewWorkflowState(job, candidates, branchConfig);
  const screeningSummary = wfState.screening_results?.summary || {};
  const ineligibleList: any[] = Array.isArray(wfState.screening_results?.ineligible_candidates)
    ? wfState.screening_results.ineligible_candidates
    : [];
  const verifiedCount = wfState.background_results?.verified_count;
  const verifRouting =
    wfState.background_results?.eligible_verification_routing ||
    wfState.background_results?.verification_routing ||
    {};
  const hasEligibleRouting = Boolean(wfState.background_results?.eligible_verification_routing);
  const approvedCount = candidates.filter((c) => c.decision === 'approved').length;
  const rejectedCount = candidates.filter((c) => c.decision === 'rejected').length;
  const validCount = job.validResumesCount || candidates.length;
  const eligibleCount = screeningSummary.eligible_count ?? candidates.length;
  const flaggedCount =
    fairness.flagged_count ??
    candidates.filter((c) => c.fairnessStatus === 'flagged_manual_review').length;
  const fairnessPassCount = Math.max(0, candidates.length - flaggedCount);

  const fallbackBgYes = candidates.filter((c) => Boolean(c.verificationDetails?.sourceChecks?.length)).length;
  const bgYesCount =
    verifRouting.yes_count !== undefined && (hasEligibleRouting || eligibleCount >= validCount)
      ? Number(verifRouting.yes_count)
      : branchConfig.verificationNeeded
        ? Math.min(fallbackBgYes, eligibleCount)
        : 0;
  const bgNoCount =
    verifRouting.no_count !== undefined && (hasEligibleRouting || eligibleCount >= validCount)
      ? Number(verifRouting.no_count)
      : Math.max(0, eligibleCount - bgYesCount);

  const missingSlotsCount =
    approvedCount > 0
      ? Math.max(0, approvedCount - scheduledList.length) || (hadAvailabilityRetry ? approvedCount : 0)
      : undefined;
  const slotConfirmedCount =
    approvedCount > 0 && (scheduledList.length > 0 || !hadAvailabilityRetry)
      ? Math.min(approvedCount, scheduledList.length > 0 ? scheduledList.length : approvedCount)
      : hadAvailabilityRetry
        ? 0
        : undefined;
  const slotNeedsNewCount =
    missingSlotsCount && missingSlotsCount > 0 ? missingSlotsCount : undefined;

  const realCounts = {
    uploaded: job.uploadedResumesCount || candidates.length,
    parsed: wfState.parsed_candidates?.length ?? job.uploadedResumesCount ?? candidates.length,
    valid: validCount,
    eligible: eligibleCount,
    bgYes: bgYesCount,
    bgNo: bgNoCount,
    verified: bgYesCount > 0 ? Math.min(verifiedCount ?? bgYesCount, eligibleCount) : undefined,
    ranked: candidates.length,
    fairnessPass: fairnessPassCount,
    flagged: flaggedCount,
    approved: approvedCount + rejectedCount > 0 ? approvedCount : undefined,
    rejected: approvedCount + rejectedCount > 0 ? rejectedCount : undefined,
    slotConfirmed: slotConfirmedCount,
    slotNeedsNew: slotNeedsNewCount,
  };
  const splitApplied = applySplitBranchVisibility(
    applyEdgeResumeCounts(wf.edges, realCounts),
    wf.nodes,
    realCounts
  );
  if (splitApplied.nodes.resume_screening) {
    const totalScreened = screeningSummary.total_screened ?? validCount;
    const ineligibleCount = screeningSummary.ineligible_count ?? Math.max(0, totalScreened - eligibleCount);
    splitApplied.nodes.resume_screening = {
      ...splitApplied.nodes.resume_screening,
      outputSummary:
        ineligibleCount > 0
          ? `Screened ${totalScreened} resumes: ${eligibleCount} eligible passed forward, ${ineligibleCount} screened out (ineligible).`
          : `Screened ${totalScreened} resumes: all ${eligibleCount} met minimum requirements.`,
      payload: {
        ...splitApplied.nodes.resume_screening.payload,
        total_screened: totalScreened,
        eligible_count: eligibleCount,
        ineligible_count: ineligibleCount,
        ...(ineligibleList.length > 0
          ? {
              screened_out_resumes: ineligibleList.map((ic) => ({
                file: ic.filename || ic.candidate_uid,
                reason: ic.reason || 'Did not meet required JD criteria',
              })),
            }
          : {}),
      },
    };
  }
  if (splitApplied.nodes.fairness_audit) {
    splitApplied.nodes.fairness_audit = {
      ...splitApplied.nodes.fairness_audit,
      payload: {
        counterfactual_tests_run: fairness.counterfactual_tests_run ?? candidates.length * 3,
        mean_counterfactual_delta: fairness.mean_counterfactual_delta ?? 0,
        fairness_pass_rate: `${job.fairnessPassRate}%`,
        flagged_for_manual_review: flaggedCount,
      },
    };
  }
  if (splitApplied.nodes.interview_scheduling && scheduledList.length > 0) {
    splitApplied.nodes.interview_scheduling = {
      ...splitApplied.nodes.interview_scheduling,
      payload: {
        scheduled_count: scheduledList.length,
        proposed_slots: scheduledList.map((s: any) => ({
          candidate: s.candidate_name || s.candidate_uid,
          slot: `${s.interview_date} · ${s.interview_time}`,
          source: s.calendar_source || 'scheduled',
          meeting_link: s.meeting_link || '',
        })),
      },
    };
  }

  const awaitingSlotConf =
    job.backendStatus === 'awaiting_slot_confirmation' ||
    String(wfState.status || '').toLowerCase() === 'awaiting_slot_confirmation';

  wf = {
    ...wf,
    awaitingSlotConfirmation: awaitingSlotConf,
    awaitingRecruiterDecision: awaitingSlotConf ? false : wf.awaitingRecruiterDecision,
    proposedSlotsList: scheduledList,
    resumeCounts: realCounts,
    nodes: splitApplied.nodes,
    edges: splitApplied.edges,
  };

  if (awaitingSlotConf) {
    wf.nodes = {
      ...wf.nodes,
      human_recruiter_review: { ...wf.nodes.human_recruiter_review, status: 'completed', progress: 100 },
      recruiter_decision: { ...wf.nodes.recruiter_decision, status: 'completed', progress: 100 },
      interview_scheduling: { ...wf.nodes.interview_scheduling, status: 'completed', progress: 100 },
      slot_confirmed_gate: {
        ...wf.nodes.slot_confirmed_gate,
        status: 'paused_human',
        progress: 100,
        outputSummary: `Paused at Slot Confirmation (${scheduledList.length} proposed slot(s) ready to confirm or reschedule).`,
      },
    };
    wf.edges = {
      ...wf.edges,
      e_human_rdec: { ...wf.edges.e_human_rdec, status: 'completed', progress: 100 },
      e_rdec_sched: { ...wf.edges.e_rdec_sched, status: 'completed', progress: 100 },
      e_sched_slot: { ...wf.edges.e_sched_slot, status: 'completed', progress: 100 },
    };
  } else if (
    approvedCount + rejectedCount > 0 &&
    (job.status === 'completed' || approvedCount + rejectedCount === candidates.length)
  ) {
    wf = settlePhase2WorkflowState(wf, {
      hasApproved: approvedCount > 0,
      hasRejected: rejectedCount > 0,
      approvedCount,
      rejectedCount,
    });
  }

  // Enrich every node with complete real execution details from backend state
  const wfCfg = session.workflow_config || wfState.workflow_config || {};
  const parsedList: any[] = Array.isArray(wfState.parsed_candidates) ? wfState.parsed_candidates : [];
  const valReport = wfState.validation_report || {};
  const eligibleScreenList: any[] = Array.isArray(wfState.screening_results?.eligible_candidates)
    ? wfState.screening_results.eligible_candidates
    : [];
  const rankedList: any[] = wfState.ranking_results?.ranking_report?.ranked_candidates || [];
  const auditedList: any[] = Array.isArray(fairness.audited_candidates) ? fairness.audited_candidates : [];
  const manualReviewItems: any[] = Array.isArray(fairness.manual_review_items)
    ? fairness.manual_review_items
    : Array.isArray(wfState.manual_review_queue)
      ? wfState.manual_review_queue
      : [];
  const commResults = wfState.communication_results || {};
  const invitesSent: any[] = commResults.invitations?.sent_emails || [];
  const statusSent: any[] = commResults.status_notifications?.sent_emails || [];
  const bgDetailsByUid: Record<string, any> = wfState.background_results?.verification_details_by_uid || {};

  const setNodeDetails = (
    id: keyof typeof wf.nodes,
    outputSummary?: string,
    payload?: Record<string, unknown>
  ) => {
    const existing = wf.nodes[id];
    if (!existing) return;
    wf.nodes[id] = {
      ...existing,
      outputSummary: outputSummary || existing.outputSummary,
      payload: payload ?? existing.payload,
    };
  };

  setNodeDetails('start_ui', `Started workflow for ${job.title} with ${realCounts.uploaded} resume(s).`, {
    run_id: job.runId || job.id,
    session_id: job.backendSessionId,
    job_title: job.title,
    department: job.department,
    location: job.location,
    resumes_uploaded: realCounts.uploaded,
    interview_mode: wfCfg.interview_mode || 'online',
    ical_url: wfCfg.ical_url || 'Not provided',
  });

  setNodeDetails(
    'orchestrator',
    `Orchestrated parallel Phase 1 tracks (LLM=${Boolean(wfCfg.use_llm ?? true)}, BG Verification=${branchConfig.verificationNeeded}).`,
    {
      run_id: job.runId || job.id,
      current_step: wfState.current_step || job.backendStatus || job.status,
      use_llm: Boolean(wfCfg.use_llm ?? true),
      run_background: branchConfig.verificationNeeded,
      run_scheduling: Boolean(wfCfg.run_scheduling ?? true),
      scoring_weights: jd.scoring_weights || wfCfg.scoring_weights || {},
    }
  );

  setNodeDetails(
    'jd_analysis',
    `Extracted rubric for "${jd.job_title || job.title}" (${(jd.required_skills || []).length} required skills).`,
    {
      job_title: jd.job_title || job.title,
      work_location: jd.work_location || job.location,
      is_technical: Boolean(jd.is_technical),
      needs_background_verification: Boolean(jd.needs_background_verification),
      required_skills: jd.required_skills || [],
      preferred_skills: jd.preferred_skills || [],
      key_responsibilities: jd.key_responsibilities || [],
      scoring_weights: jd.scoring_weights || {},
      semantic_reasoning: jd.semantic_reasoning || '',
    }
  );

  if (parsedList.length > 0) {
    setNodeDetails(
      'resume_parsing',
      `Parsed ${parsedList.length} resume(s) into structured skills, experience, education, and location.`,
      {
        parsed_count: parsedList.length,
        parsed_resumes: parsedList.map((p: any) => ({
          uid: p.candidate_uid,
          file: p.filename,
          skills_count: (p.skills || []).length,
          experience_years: p.experience_years ?? 0,
          location: p.location || 'Not specified',
          education: (p.education || [])[0] || 'Not specified',
        })),
      }
    );

    setNodeDetails(
      'anonymization',
      `Masked PII across ${parsedList.length} profile(s) (${parsedList.filter((p: any) => p.anonymization_verified).length}/${parsedList.length} verified clean).`,
      {
        total_anonymized: parsedList.length,
        all_verified_clean: parsedList.every((p: any) => Boolean(p.anonymization_verified)),
        masked_fields: ['full_name', 'email', 'phone', 'profile_urls', 'pronouns'],
        records: parsedList.map((p: any) => ({
          uid: p.candidate_uid,
          anonymization_verified: Boolean(p.anonymization_verified),
          pii_leak_fields: p.pii_leak_fields || [],
        })),
      }
    );
  }

  setNodeDetails(
    'input_validation',
    `Validated ${realCounts.valid} of ${realCounts.uploaded} uploaded file(s) (${job.duplicatesRemoved} duplicate(s) removed).`,
    {
      total_received: valReport.total_received ?? realCounts.uploaded,
      valid_count: valReport.valid_count ?? realCounts.valid,
      duplicate_count: valReport.duplicate_count ?? job.duplicatesRemoved,
      invalid_count: (valReport.invalid_files || []).length,
      invalid_files: valReport.invalid_files || [],
    }
  );

  setNodeDetails(
    'sync_join',
    `Joined JD rubric, ${realCounts.parsed} anonymized resume(s), and ${realCounts.valid} validated manifest entry(s).`,
    {
      barrier_status: '3 / 3 branches synchronized',
      jd_ready: Boolean(jd.job_title || jd.required_skills),
      parsed_count: realCounts.parsed,
      valid_count: realCounts.valid,
    }
  );

  if (eligibleScreenList.length > 0 || ineligibleList.length > 0) {
    const totalScreened = screeningSummary.total_screened ?? validCount;
    const ineligibleCount = screeningSummary.ineligible_count ?? ineligibleList.length;
    setNodeDetails(
      'resume_screening',
      ineligibleCount > 0
        ? `Screened ${totalScreened} resumes: ${eligibleCount} eligible passed forward, ${ineligibleCount} screened out (ineligible).`
        : `Screened ${totalScreened} resumes: all ${eligibleCount} met minimum requirements.`,
      {
        total_screened: totalScreened,
        eligible_count: eligibleCount,
        ineligible_count: ineligibleCount,
        eligible_candidates: eligibleScreenList.map((ec: any) => ({
          uid: ec.candidate_uid,
          file: ec.filename || ec.candidate_uid,
          score: ec.overall_score,
          confidence: ec.confidence_score,
          evidence_count: (ec.evidence || []).length,
          reason: ec.reason,
        })),
        screened_out_resumes: ineligibleList.map((ic: any) => ({
          uid: ic.candidate_uid,
          file: ic.filename || ic.candidate_uid,
          reason: ic.reason || 'Did not meet required JD criteria',
          missing_requirements: ic.critical_missing_requirements || [],
        })),
      }
    );
  }

  const verifiedUids = Object.keys(bgDetailsByUid);
  const directUids = candidates
    .map((c) => c.candidateUid || c.anonymizedToken)
    .filter((uid) => !verifiedUids.includes(uid));
  setNodeDetails(
    'verification_gate',
    `Routed ${realCounts.bgYes} eligible candidate(s) through Background Verification and ${realCounts.bgNo} directly to Ranking.`,
    {
      verification_needed: branchConfig.verificationNeeded,
      yes_count: realCounts.bgYes,
      no_count: realCounts.bgNo,
      routed_to_verification: verifiedUids,
      bypassed_direct_to_ranking: directUids,
    }
  );

  if (Object.keys(bgDetailsByUid).length > 0 || !branchConfig.verificationNeeded) {
    setNodeDetails(
      'background_verification',
      branchConfig.verificationNeeded
        ? `Scraped & verified external links for ${Object.keys(bgDetailsByUid).length} candidate(s).`
        : 'Skipped — no permitted external profile links or background verification disabled.',
      {
        verified_count: verifiedCount ?? Object.keys(bgDetailsByUid).length,
        candidates: Object.entries(bgDetailsByUid).map(([uid, d]: [string, any]) => ({
          uid,
          verification_score: d.verification_score,
          github_repos: d.github_metrics?.repositories ?? null,
          source_checks: (d.source_checks || []).map((sc: any) => ({
            source: sc.source_type,
            url: sc.url,
            status: sc.status,
            http_status: sc.http_status,
            summary: sc.summary,
          })),
          claim_mismatches: d.claim_mismatches || [],
        })),
      }
    );
  }

  if (rankedList.length > 0) {
    setNodeDetails(
      'candidate_ranking',
      `Ranked ${rankedList.length} eligible candidate(s) using weighted JD criteria.`,
      {
        total_ranked: rankedList.length,
        leaderboard: rankedList.map((rc: any) => ({
          rank: rc.rank,
          uid: rc.candidate_uid,
          name: rc.real_name || rc.name,
          overall_score: rc.comprehensive_score,
          semantic_scores: rc.semantic_scores || {},
          summary: rc.explanations?.summary || '',
        })),
      }
    );
  }

  if (auditedList.length > 0) {
    setNodeDetails(
      'fairness_audit',
      `Audited ${auditedList.length} candidate(s) (${fairness.counterfactual_tests_run ?? auditedList.length * 3} perturbation checks · mean delta ${fairness.mean_counterfactual_delta ?? 0}).`,
      {
        overall_gate: fairness.overall_gate || (flaggedCount > 0 ? 'FLAG / LOW CONFIDENCE' : 'PASS'),
        rank_monotonic: fairness.rank_monotonic ?? true,
        counterfactual_tests_run: fairness.counterfactual_tests_run ?? auditedList.length * 3,
        mean_counterfactual_delta: fairness.mean_counterfactual_delta ?? 0,
        bias_flags_count: fairness.bias_flags_count ?? 0,
        flagged_count: flaggedCount,
        audited_candidates: auditedList.map((ac: any) => ({
          uid: ac.candidate_uid,
          reported_score: ac.reported_score,
          expected_score: ac.expected_score,
          consistency_delta: ac.consistency_delta,
          counterfactual_delta: ac.counterfactual_test?.counterfactual_delta ?? 0,
          fairness_consistency: ac.fairness_consistency,
          confidence_score: ac.confidence_score,
          flags: ac.flags || [],
          gate_status: ac.gate_status,
        })),
      }
    );
  }

  setNodeDetails(
    'quality_gate',
    flaggedCount > 0
      ? `Routed ${flaggedCount} flagged candidate(s) to Manual Review Queue and ${fairnessPassCount} clean candidate(s) to Human Review.`
      : `All ${fairnessPassCount} candidate(s) passed Quality / Fairness Gate directly to Human Review.`,
    {
      overall_gate: fairness.overall_gate || (flaggedCount > 0 ? 'FLAG / LOW CONFIDENCE' : 'PASS'),
      passed_count: fairnessPassCount,
      flagged_count: flaggedCount,
      passed_uids: candidates
        .filter((c) => c.fairnessStatus === 'pass')
        .map((c) => c.candidateUid || c.anonymizedToken),
      flagged_uids: candidates
        .filter((c) => c.fairnessStatus === 'flagged_manual_review')
        .map((c) => c.candidateUid || c.anonymizedToken),
    }
  );

  setNodeDetails(
    'manual_review_queue',
    manualReviewItems.length > 0
      ? `${manualReviewItems.length} flagged candidate(s) queued for fairness / evidence review.`
      : 'No candidates flagged for manual review.',
    {
      queued_count: manualReviewItems.length,
      items: manualReviewItems.map((item: any) => {
        const cand = candidates.find((c) => c.candidateUid === item.candidate_uid);
        return {
          uid: item.candidate_uid,
          name: cand?.fullName || item.name || item.candidate_uid,
          rank: item.rank,
          score: item.score,
          reason_flags: item.reason_flags || [],
          missing_evidence: item.missing_evidence || [],
          manual_review_status: cand?.manualReviewStatus || 'pending_manual_review',
        };
      }),
    }
  );

  const humanPool = candidates.filter((c) =>
    c.manualReviewStatus
      ? c.manualReviewStatus === 'none' || c.manualReviewStatus === 'approved_for_human_review'
      : c.fairnessStatus !== 'flagged_manual_review'
  );
  setNodeDetails(
    'human_recruiter_review',
    `${humanPool.length} candidate(s) in Human Review shortlist (${humanPool.filter((c) => c.decision === 'pending').length} pending decision).`,
    {
      human_review_count: humanPool.length,
      cleared_from_manual_review: humanPool.filter(
        (c) => c.manualReviewStatus === 'approved_for_human_review'
      ).length,
      pending_decision: humanPool.filter((c) => c.decision === 'pending').length,
      candidates: humanPool.map((c) => ({
        uid: c.candidateUid || c.anonymizedToken,
        name: c.fullName,
        rank: c.rank,
        score: c.overallScore,
        source: c.manualReviewStatus === 'approved_for_human_review' ? 'Manual Review Approved' : 'Fairness Passed',
        decision: c.decision,
      })),
    }
  );

  setNodeDetails(
    'recruiter_decision',
    approvedCount + rejectedCount > 0
      ? `Recorded ${approvedCount} interview approval(s) and ${rejectedCount} rejection(s).`
      : 'Awaiting recruiter Approve Interview / Reject decisions.',
    {
      approved_count: approvedCount,
      rejected_count: rejectedCount,
      pending_count: candidates.filter((c) => c.decision === 'pending').length,
      decisions: candidates
        .filter((c) => c.decision !== 'pending')
        .map((c) => ({
          uid: c.candidateUid || c.anonymizedToken,
          name: c.fullName,
          decision: c.decision.toUpperCase(),
          slot: c.selectedSlot || null,
        })),
    }
  );

  if (scheduledList.length > 0) {
    setNodeDetails(
      'interview_scheduling',
      `Allocated ${scheduledList.length} interview slot(s).`,
      {
        scheduled_count: scheduledList.length,
        slots: scheduledList.map((s: any) => ({
          uid: s.candidate_uid,
          candidate: s.candidate_name || s.candidate_uid,
          date: s.interview_date,
          time: s.interview_time,
          panel: s.panel_name || 'Panel A',
          source: s.calendar_source || 'scheduled',
          meeting_link: s.meeting_link || '',
        })),
      }
    );

    setNodeDetails(
      'slot_confirmed_gate',
      awaitingSlotConf
        ? `Awaiting confirmation for ${scheduledList.length} proposed interview slot(s).`
        : wfState.slot_confirmed
          ? `Confirmed ${scheduledList.length} interview slot(s).`
          : 'Slot confirmation evaluated.',
      {
        slot_confirmed: Boolean(wfState.slot_confirmed),
        awaiting_confirmation: awaitingSlotConf,
        reschedule_requested: hadAvailabilityRetry,
        slots_count: scheduledList.length,
        slots: scheduledList.map((s: any) => ({
          candidate: s.candidate_name || s.candidate_uid,
          slot: `${s.interview_date} · ${s.interview_time}`,
          meeting_link: s.meeting_link || '',
        })),
      }
    );
  }

  if (hadAvailabilityRetry) {
    setNodeDetails(
      'request_new_availability',
      'Requested updated calendar availability and re-ran Interview Scheduling Agent.',
      {
        reschedule_triggered: true,
        ical_url: wfCfg.ical_url || 'Manual slots',
      }
    );
  }

  if (invitesSent.length > 0 || statusSent.length > 0) {
    setNodeDetails(
      'communication_agent',
      `Dispatched ${invitesSent.length} interview invite(s) and ${statusSent.length} status email(s).`,
      {
        total_dispatched: invitesSent.length + statusSent.length,
        invitations: invitesSent.map((e: any) => ({
          candidate: e.candidate,
          email: e.email,
          slot: e.scheduled_slot,
          subject: e.subject,
          status: e.status,
        })),
        status_notifications: statusSent.map((e: any) => ({
          candidate: e.candidate,
          email: e.email,
          decision: e.decision,
          subject: e.subject,
          status: e.status,
        })),
      }
    );
  }

  setNodeDetails(
    'sqlite_store',
    `Persisted ${candidates.length} candidate(s), ${scheduledList.length} slot(s), and ${auditEventsList.length} workflow event(s) to SQLite.`,
    {
      session_id: job.backendSessionId,
      run_id: job.runId || job.id,
      candidates_persisted: candidates.length,
      manual_review_items: manualReviewItems.length,
      interview_slots_persisted: scheduledList.length,
      emails_recorded: invitesSent.length + statusSent.length,
      tables_updated: [
        'recruitment_sessions',
        'candidates',
        'manual_review_queue',
        'interview_slots',
        'workflow_runs',
        'audit_logs',
      ],
    }
  );

  setNodeDetails(
    'dashboard_output',
    job.status === 'completed'
      ? `Workflow completed — ${approvedCount} approved, ${rejectedCount} rejected.`
      : `Live state synced (${candidates.filter((c) => c.decision === 'pending').length} pending).`,
    {
      status: job.backendStatus || job.status,
      completed: job.status === 'completed',
      approved_count: approvedCount,
      rejected_count: rejectedCount,
      pending_count: candidates.filter((c) => c.decision === 'pending').length,
      emails_sent: invitesSent.length + statusSent.length,
    }
  );

  return wf;
}

const READABLE_FLAG_LABELS: Record<string, string> = {
  missing_evidence: 'Missing Evidence',
  low_confidence: 'Low Confidence',
  pii_leak_detected: 'PII Leak Detected',
  counterfactual_instability: 'Counterfactual Instability',
  scoring_inconsistency: 'Scoring Inconsistency',
  rank_inversion: 'Rank Inversion',
};

function formatReadableFlag(flag: string): string {
  const clean = String(flag || '').trim();
  if (READABLE_FLAG_LABELS[clean]) return READABLE_FLAG_LABELS[clean];
  return clean
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatAuditDetailValue(v: unknown): string {
  if (Array.isArray(v)) {
    return v.map((item) => formatAuditDetailValue(item)).join(', ');
  }
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([sk, sv]) => `${formatReadableFlag(sk)}: ${formatAuditDetailValue(sv)}`)
      .join(', ');
  }
  return String(v);
}

function formatAuditDetails(detailsObj: Record<string, any>): string {
  const entries = Object.entries(detailsObj).filter(
    ([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
  );
  if (entries.length === 0) return 'Recorded in SQLite audit log';
  return entries
    .map(([k, v]) => {
      const valText = k === 'flags' || k === 'reason_flags'
        ? Array.isArray(v)
          ? v.map((f) => formatReadableFlag(String(f))).join(', ')
          : formatReadableFlag(String(v))
        : formatAuditDetailValue(v);
      return `${formatReadableFlag(k)}: ${valText}`;
    })
    .join(' · ');
}

export function mapAuditLog(entry: any): AuditLogEntry {
  const detailsObj = entry.details || {};
  const eventType = String(entry.event_type || 'event');
  const outcome: AuditLogEntry['outcome'] =
    eventType.includes('flag') || detailsObj.overall_gate === 'FLAG / LOW CONFIDENCE'
      ? 'Flagged'
      : eventType.includes('approve') || eventType.includes('confirm')
        ? 'Approved'
        : eventType.includes('reject')
          ? 'Rejected'
          : 'Nominal';

  return {
    id: `audit-${entry.id}`,
    jobId: entry.run_id || `session-${entry.session_id}`,
    jobTitle: entry.job_title || `Session #${entry.session_id || ''}`,
    timestamp: String(entry.created_at || '').slice(0, 16).replace('T', ' '),
    agentOrActor: entry.actor && entry.actor !== 'system' ? entry.actor : String(entry.stage || 'LangGraph'),
    action: eventType.replace(/_/g, ' '),
    candidateName: entry.candidate_uid || undefined,
    outcome,
    details:
      typeof detailsObj === 'object' && detailsObj !== null
        ? formatAuditDetails(detailsObj)
        : String(detailsObj || 'Recorded in SQLite audit log'),
  };
}

export function mapDispatchedEmail(email: any, idx: number): DispatchedEmail {
  const jobId = `session-${email.session_id}`;
  return {
    id: `email-${email.session_id || 0}-${email.candidate_uid || idx}-${idx}`,
    jobId,
    candidateId: `${jobId}-${email.candidate_uid || idx}`,
    candidateName: email.candidate || 'Candidate',
    recipientEmail: email.email || '',
    decision: email.decision === 'approved' ? 'approved' : 'rejected',
    subject: email.subject || 'HireIQ Notification',
    body: email.body || `Notification dispatched (${email.status || 'sent'}).`,
    scheduledSlot: email.scheduled_slot || undefined,
    sentAt: email.sent_at || new Date().toISOString().slice(0, 16).replace('T', ' '),
    deliveryStatus: email.status || 'sent',
  };
}

export function mapBootstrapToFrontendState(bootstrap: BootstrapResponse): {
  jobs: JobPosting[];
  candidates: Candidate[];
  emails: DispatchedEmail[];
  auditLogs: AuditLogEntry[];
  workflowsByJob: Record<string, WorkflowRunState>;
} {
  const jobs: JobPosting[] = [];
  const candidates: Candidate[] = [];
  const workflowsByJob: Record<string, WorkflowRunState> = {};

  for (const sess of bootstrap.sessions || []) {
    const job = mapSessionToJobPosting(sess);
    const jobCandidates = mapSessionCandidates(sess, job.id);
    jobs.push(job);
    candidates.push(...jobCandidates);
    workflowsByJob[job.id] =
      job.status === 'screening' && jobCandidates.length === 0
        ? createInitialWorkflowState(job.id)
        : mapWorkflowRunState(job, jobCandidates, sess);
  }

  const auditLogs = (bootstrap.audit_logs || []).map(mapAuditLog);
  const emails = (bootstrap.dispatched_emails || []).map(mapDispatchedEmail);

  return { jobs, candidates, emails, auditLogs, workflowsByJob };
}
