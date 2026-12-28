"""
AI Recruitment System - LangGraph Orchestration (Phase-1 Final Architecture)
Implements:
  - Workflow 1/2: Parallel Preparation (JD Analysis || Parse & Anonymize || Input Validation)
    -> SYNC/JOIN -> Resume Screening -> [Background Verification] -> Candidate Ranking
    -> Fairness Audit -> Quality / Fairness Gate -> [Manual Review Queue] -> Human Recruiter Review
  - Workflow 2/2: Recruiter Decision -> [Interview Scheduling <-> Request New Availability Loop]
    -> Communication Agent -> SQLite Persistence & Dashboard
"""

from typing import Annotated, Any, Dict, List, Optional
from typing_extensions import TypedDict
import asyncio
import json
import operator
import os
import uuid
import zipfile

from langgraph.graph import StateGraph, END

import database as db
from config.workflow_config import WorkflowConfig


# In-memory live event bus keyed by run_id for real-time SSE streaming
LIVE_EVENT_HISTORY: Dict[str, List[Dict[str, Any]]] = {}
LIVE_EVENT_SUBSCRIBERS: Dict[str, List[asyncio.Queue]] = {}


def publish_live_event(run_id: Optional[str], event: Dict[str, Any]) -> None:
    """Publish a live progress event (e.g. Agent 3 scraping) to SSE subscribers."""
    if not run_id:
        return
    history = LIVE_EVENT_HISTORY.setdefault(run_id, [])
    history.append(event)
    if len(history) > 300:
        del history[:-300]
    for queue in list(LIVE_EVENT_SUBSCRIBERS.get(run_id, [])):
        try:
            queue.put_nowait(event)
        except Exception:
            pass


def subscribe_live_events(run_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    LIVE_EVENT_SUBSCRIBERS.setdefault(run_id, []).append(queue)
    return queue


def unsubscribe_live_events(run_id: str, queue: asyncio.Queue) -> None:
    subs = LIVE_EVENT_SUBSCRIBERS.get(run_id)
    if not subs:
        return
    if queue in subs:
        subs.remove(queue)
    if not subs:
        LIVE_EVENT_SUBSCRIBERS.pop(run_id, None)


class RecruitmentState(TypedDict, total=False):
    # Identifiers & input
    run_id: str
    session_id: Optional[int]
    user_id: Optional[int]
    job_description: str
    resume_paths: List[str]
    workflow_config: Dict[str, Any]

    # Parallel preparation outputs (disjoint keys + reducer for audit_events)
    jd_analysis: Dict[str, Any]
    parsed_candidates: List[Dict[str, Any]]
    pii_vault: Dict[str, Dict[str, Any]]
    parse_errors: List[Dict[str, Any]]
    validation_report: Dict[str, Any]
    permitted_sources_by_file: Dict[str, Dict[str, Any]]

    # Joined & evaluation outputs
    validated_anonymized_candidates: List[Dict[str, Any]]
    candidates: List[Dict[str, Any]]
    screening_results: Dict[str, Any]
    background_results: Dict[str, Any]
    ranking_results: Dict[str, Any]
    fairness_audit: Dict[str, Any]
    quality_gate: str
    manual_review_queue: List[Dict[str, Any]]

    # Human-in-the-loop & Workflow 2/2 state
    recruiter_decisions: Dict[str, Dict[str, Any]]
    approved_candidates: List[Dict[str, Any]]
    rejected_or_hold_candidates: List[Dict[str, Any]]
    scheduled_interviews: Dict[str, Any]
    slot_confirmed: bool
    slot_confirmation_action: str
    status_notifications_result: Dict[str, Any]
    communication_results: Dict[str, Any]

    # Control & observability
    status: str
    current_step: str
    error: str
    requires_frontend_action: bool
    frontend_action: Dict[str, Any]
    reasoning: Dict[str, str]
    audit_events: Annotated[List[Dict[str, Any]], operator.add]


class RecruitmentOrchestrator:
    def __init__(self, workflow_config: Optional[WorkflowConfig] = None, use_llm: bool = True):
        from src.agents.background_analyzer import BackgroundVerifierLocalAgent
        from src.agents.calendar_scheduling_agent import CalendarSchedulingAgent
        from src.agents.candidate_ranker import CandidateRankingAgent
        from src.agents.communication_agent import CommunicationAgent
        from src.agents.fairness_auditor import FairnessAuditAgent
        from src.agents.input_validator import InputValidationAgent
        from src.agents.resume_parser_anonymizer import ResumeParserAnonymizerAgent
        from src.agents.resume_screener import ResumeScreeningAgent
        from src.utils.jd_analyzer import SemanticJDAnalyzer

        self.workflow_config = workflow_config or WorkflowConfig()
        self.use_llm = use_llm
        self.jd_analyzer = SemanticJDAnalyzer()
        self.input_validator = InputValidationAgent()
        self.parser_anonymizer = ResumeParserAnonymizerAgent()
        self.screening_agent = ResumeScreeningAgent(use_llm=use_llm)
        self.background_agent = BackgroundVerifierLocalAgent()
        self.ranking_agent = CandidateRankingAgent()
        self.fairness_auditor = FairnessAuditAgent(use_llm=use_llm)
        self.scheduling_agent = CalendarSchedulingAgent()
        self.communication_agent = CommunicationAgent()

        self.phase1_graph = self._build_phase1_graph()
        self.phase2_graph = self._build_phase2_graph()
        # Keep alias for any callers referencing .workflow
        self.workflow = self.phase1_graph

    # ================================================================
    # GRAPH 1: WORKFLOW 1/2 (Parallel Preparation -> Fairness Gate -> HITL Queue)
    # ================================================================

    def _build_phase1_graph(self):
        graph = StateGraph(RecruitmentState)

        graph.add_node("init_orchestrator", self._node_init_orchestrator)
        graph.add_node("jd_analysis", self._node_jd_analysis)
        graph.add_node("parse_and_anonymize", self._node_parse_and_anonymize)
        graph.add_node("input_validation", self._node_input_validation)
        graph.add_node("sync_join", self._node_sync_join)
        graph.add_node("screening", self._node_screening)
        graph.add_node("background_verification", self._node_background_verification)
        graph.add_node("ranking", self._node_ranking)
        graph.add_node("fairness_audit", self._node_fairness_audit)
        graph.add_node("manual_review_queue", self._node_manual_review_queue)
        graph.add_node("human_review_gate", self._node_human_review_gate)

        graph.set_entry_point("init_orchestrator")

        # Parallel fan-out from LangGraph Orchestrator
        graph.add_edge("init_orchestrator", "jd_analysis")
        graph.add_edge("init_orchestrator", "parse_and_anonymize")
        graph.add_edge("init_orchestrator", "input_validation")

        # Parallel fan-in at SYNC / JOIN, then parallel screening + background verification when enabled
        graph.add_edge("jd_analysis", "sync_join")
        graph.add_edge("parse_and_anonymize", "sync_join")
        graph.add_edge("input_validation", "sync_join")

        graph.add_conditional_edges(
            "sync_join",
            self._route_after_sync_join,
            ["screening", "background_verification"],
        )
        graph.add_edge("screening", "ranking")
        graph.add_edge("background_verification", "ranking")
        graph.add_edge("ranking", "fairness_audit")

        graph.add_conditional_edges(
            "fairness_audit",
            self._route_quality_fairness_gate,
            {
                "flag": "manual_review_queue",
                "pass": "human_review_gate",
            },
        )
        graph.add_edge("manual_review_queue", "human_review_gate")
        graph.add_edge("human_review_gate", END)

        return graph.compile()

    # ================================================================
    # GRAPH 2: WORKFLOW 2/2 (Recruiter Decision -> Scheduling Loop -> Comm -> SQLite)
    # ================================================================

    def _build_phase2_graph(self):
        graph = StateGraph(RecruitmentState)

        graph.add_node("apply_recruiter_decisions", self._node_apply_recruiter_decisions)
        graph.add_node("scheduling", self._node_scheduling)
        graph.add_node("slot_confirmation_check", self._node_slot_confirmation_check)
        graph.add_node("request_new_availability", self._node_request_new_availability)
        graph.add_node("communication", self._node_communication)
        graph.add_node("persist_dashboard", self._node_persist_dashboard)

        graph.set_entry_point("apply_recruiter_decisions")

        graph.add_conditional_edges(
            "apply_recruiter_decisions",
            self._route_after_recruiter_decision,
            {
                "schedule": "scheduling",
                "communicate_only": "communication",
                "done": "persist_dashboard",
            },
        )

        graph.add_edge("scheduling", "slot_confirmation_check")

        graph.add_conditional_edges(
            "slot_confirmation_check",
            self._route_slot_confirmed,
            {
                "confirmed": "communication",
                "need_availability": "request_new_availability",
                "await_confirmation": "persist_dashboard",
            },
        )

        graph.add_conditional_edges(
            "request_new_availability",
            self._route_after_availability_request,
            {
                "retry_schedule": "scheduling",
                "pause": "persist_dashboard",
            },
        )

        graph.add_edge("communication", "persist_dashboard")
        graph.add_edge("persist_dashboard", END)

        return graph.compile()

    # ================================================================
    # PHASE 1 NODES
    # ================================================================

    async def _node_init_orchestrator(self, state: RecruitmentState) -> Dict[str, Any]:
        run_id = state.get("run_id") or str(uuid.uuid4())
        resume_paths = state.get("resume_paths") or []
        if not resume_paths:
            try:
                resume_paths = self._extract_resumes_from_zip()
            except FileNotFoundError:
                resume_paths = []

        publish_live_event(run_id, {
            "stage": "orchestrator",
            "event_type": "node_completed",
            "node_id": "orchestrator",
            "details": {"resume_count": len(resume_paths)},
        })

        return {
            "run_id": run_id,
            "resume_paths": resume_paths,
            "current_step": "orchestrator_initialized",
            "status": "running",
            "audit_events": [{
                "stage": "orchestrator",
                "event_type": "pipeline_started",
                "details": {"resume_count": len(resume_paths)},
            }],
        }

    async def _node_jd_analysis(self, state: RecruitmentState) -> Dict[str, Any]:
        publish_live_event(state.get("run_id"), {
            "stage": "jd_analysis",
            "event_type": "node_started",
            "node_id": "jd_analysis",
        })
        jd_text = state.get("job_description") or ""
        if not jd_text and os.path.exists("job_description.txt"):
            with open("job_description.txt", "r", encoding="utf-8") as f:
                jd_text = f.read()
        if not jd_text:
            jd_text = self.workflow_config.jd_text or ""

        config = state.get("workflow_config") or self.workflow_config.config or {}
        user_prefs = {
            "is_just_ranking": config.get("is_just_ranking", False),
            "needs_scheduling": config.get("run_scheduling", True),
            "run_background": config.get("run_background"),
            "scoring_weights": config.get("scoring_weights"),
        }
        jd_analysis = self.jd_analyzer.analyze_jd_for_pipeline(jd_text, user_prefs)
        publish_live_event(state.get("run_id"), {
            "stage": "jd_analysis",
            "event_type": "node_completed",
            "node_id": "jd_analysis",
            "details": {"job_title": jd_analysis.get("job_title")},
        })

        return {
            "job_description": jd_text,
            "jd_analysis": jd_analysis,
            "audit_events": [{
                "stage": "jd_analysis",
                "event_type": "jd_analyzed",
                "details": {
                    "job_title": jd_analysis.get("job_title"),
                    "is_technical": jd_analysis.get("is_technical"),
                    "needs_background_verification": jd_analysis.get("needs_background_verification"),
                    "scoring_weights": jd_analysis.get("scoring_weights"),
                },
            }],
        }

    async def _node_parse_and_anonymize(self, state: RecruitmentState) -> Dict[str, Any]:
        publish_live_event(state.get("run_id"), {
            "stage": "parse_and_anonymize",
            "event_type": "node_started",
            "node_id": "anonymization",
        })
        resume_paths = state.get("resume_paths") or []
        batch = self.parser_anonymizer.parse_and_anonymize_batch(resume_paths)
        publish_live_event(state.get("run_id"), {
            "stage": "parse_and_anonymize",
            "event_type": "node_completed",
            "node_id": "anonymization",
            "details": batch["summary"],
        })
        return {
            "parsed_candidates": batch["parsed_candidates"],
            "pii_vault": batch["pii_vault"],
            "parse_errors": batch["parse_errors"],
            "audit_events": [{
                "stage": "parse_and_anonymize",
                "event_type": "resumes_parsed_and_anonymized",
                "details": batch["summary"],
            }],
        }

    async def _node_input_validation(self, state: RecruitmentState) -> Dict[str, Any]:
        publish_live_event(state.get("run_id"), {
            "stage": "input_validation",
            "event_type": "node_started",
            "node_id": "input_validation",
        })
        resume_paths = state.get("resume_paths") or []
        report = self.input_validator.validate_files(resume_paths)
        publish_live_event(state.get("run_id"), {
            "stage": "input_validation",
            "event_type": "node_completed",
            "node_id": "input_validation",
            "details": report["summary"],
        })
        return {
            "validation_report": report,
            "permitted_sources_by_file": report.get("permitted_sources_by_file", {}),
            "audit_events": [{
                "stage": "input_validation",
                "event_type": "files_validated",
                "details": report["summary"],
            }],
        }

    def _partition_bg_candidates(
        self,
        candidates: List[Dict[str, Any]],
        permitted_sources_by_file: Dict[str, Dict[str, Any]],
        user_wants_bg: Optional[bool],
    ) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Partition resumes into those needing external verification (YES) vs direct bypass (NO)."""
        if user_wants_bg is False or not candidates:
            return [], list(candidates)
        if user_wants_bg is True:
            with_links = [
                c for c in candidates
                if permitted_sources_by_file.get(c.get("file", ""), {}).get("has_permitted_sources")
            ]
            # Even when run_background=True, skip candidates that have zero external links unless none exist
            if with_links:
                without_links = [
                    c for c in candidates
                    if not permitted_sources_by_file.get(c.get("file", ""), {}).get("has_permitted_sources")
                ]
                return with_links, without_links
            return list(candidates), []
        with_links = [
            c for c in candidates
            if permitted_sources_by_file.get(c.get("file", ""), {}).get("has_permitted_sources")
        ]
        without_links = [
            c for c in candidates
            if not permitted_sources_by_file.get(c.get("file", ""), {}).get("has_permitted_sources")
        ]
        return with_links, without_links

    async def _node_sync_join(self, state: RecruitmentState) -> Dict[str, Any]:
        valid_file_set = {
            item["file"] for item in state.get("validation_report", {}).get("valid_files", [])
        }
        parsed = state.get("parsed_candidates") or []
        validated_anonymized = [c for c in parsed if c.get("file") in valid_file_set]
        permitted_sources = state.get("permitted_sources_by_file") or {}
        config = state.get("workflow_config") or {}
        with_links, without_links = self._partition_bg_candidates(
            validated_anonymized,
            permitted_sources,
            config.get("run_background"),
        )

        publish_live_event(state.get("run_id"), {
            "stage": "sync_join",
            "event_type": "node_completed",
            "node_id": "sync_join",
            "details": {
                "validated_count": len(validated_anonymized),
                "total": len(state.get("resume_paths") or []),
                "bg_yes_count": len(with_links),
                "bg_no_count": len(without_links),
            },
        })

        return {
            "validated_anonymized_candidates": validated_anonymized,
            "current_step": "sync_join_completed",
            "audit_events": [{
                "stage": "sync_join",
                "event_type": "parallel_tracks_joined",
                "details": {
                    "validated_anonymized_count": len(validated_anonymized),
                    "bg_yes_count": len(with_links),
                    "bg_no_count": len(without_links),
                    "rejected_count": len(state.get("validation_report", {}).get("rejected_files", [])),
                    "duplicate_count": len(state.get("validation_report", {}).get("duplicate_files", [])),
                },
            }],
        }

    async def _node_screening(self, state: RecruitmentState) -> Dict[str, Any]:
        run_id = state.get("run_id")
        publish_live_event(run_id, {
            "stage": "screening",
            "event_type": "node_started",
            "node_id": "resume_screening",
        })
        candidates = state.get("validated_anonymized_candidates") or []
        jd_analysis = state.get("jd_analysis") or {}
        job_description = state.get("job_description") or ""

        def _on_screen_progress(evt: Dict[str, Any]) -> None:
            publish_live_event(run_id, evt)

        screening_results = await self.screening_agent.screen_anonymized_candidates_async(
            anonymized_candidates=candidates,
            jd_analysis=jd_analysis,
            job_description=job_description,
            on_progress=_on_screen_progress,
        )

        os.makedirs("output", exist_ok=True)
        with open("output/screening_results.json", "w", encoding="utf-8") as f:
            json.dump(screening_results, f, indent=2, ensure_ascii=False)

        publish_live_event(run_id, {
            "stage": "screening",
            "event_type": "node_completed",
            "node_id": "resume_screening",
            "details": screening_results.get("summary", {}),
        })

        # Omit current_step because background_verification may run in the same superstep
        return {
            "screening_results": screening_results,
            "candidates": screening_results.get("eligible_candidates", []),
            "audit_events": [{
                "stage": "screening",
                "event_type": "resumes_screened",
                "details": screening_results.get("summary", {}),
            }],
        }

    def _route_after_sync_join(self, state: RecruitmentState) -> List[str]:
        """Fan out to screening and background verification concurrently for candidates with external profiles."""
        jd_analysis = state.get("jd_analysis") or {}
        config = state.get("workflow_config") or {}
        is_technical = jd_analysis.get("is_technical", False)
        needs_bg = jd_analysis.get("needs_background_verification", False)
        user_wants_bg = config.get("run_background")

        candidates = state.get("validated_anonymized_candidates") or []
        permitted_sources = state.get("permitted_sources_by_file") or {}
        with_links, _ = self._partition_bg_candidates(candidates, permitted_sources, user_wants_bg)

        if user_wants_bg is False or not candidates:
            return ["screening"]
        if with_links or user_wants_bg is True or is_technical or needs_bg:
            return ["screening", "background_verification"] if with_links else ["screening"]
        return ["screening"]

    async def _node_background_verification(self, state: RecruitmentState) -> Dict[str, Any]:
        run_id = state.get("run_id")
        screening_results = state.get("screening_results") or {}
        validated_candidates = state.get("validated_anonymized_candidates") or []
        pii_vault = state.get("pii_vault") or {}
        permitted_sources = state.get("permitted_sources_by_file") or {}
        config = state.get("workflow_config") or {}

        source_pool = validated_candidates if not screening_results else screening_results.get("eligible_candidates", [])
        with_links, without_links = self._partition_bg_candidates(
            source_pool,
            permitted_sources,
            config.get("run_background"),
        )

        publish_live_event(run_id, {
            "stage": "background_verification",
            "event_type": "node_started",
            "node_id": "background_verification",
            "details": {
                "bg_yes_count": len(with_links),
                "bg_no_count": len(without_links),
            },
        })

        def _on_bg_progress(evt: Dict[str, Any]) -> None:
            publish_live_event(run_id, evt)

        bg_results = await self.background_agent.verify_anonymized_candidates(
            screening_output=screening_results,
            pii_vault=pii_vault,
            permitted_sources_by_file=permitted_sources,
            candidates_list=with_links,
            on_progress=_on_bg_progress,
        )
        bg_results["verification_routing"] = {
            "yes_count": len(with_links),
            "no_count": len(without_links),
        }

        publish_live_event(run_id, {
            "stage": "background_verification",
            "event_type": "node_completed",
            "node_id": "background_verification",
            "details": {
                "verified_count": bg_results.get("verified_count", 0),
                "total": len(validated_candidates),
                "bg_yes_count": len(with_links),
                "bg_no_count": len(without_links),
            },
        })

        # Omit current_step because screening may run in the same superstep
        return {
            "background_results": bg_results,
            "audit_events": [{
                "stage": "background_verification",
                "event_type": "claims_verified",
                "details": {
                    "verified_count": bg_results.get("verified_count", 0),
                    "bg_yes_count": len(with_links),
                    "bg_no_count": len(without_links),
                },
            }],
        }

    async def _node_ranking(self, state: RecruitmentState) -> Dict[str, Any]:
        run_id = state.get("run_id")
        publish_live_event(run_id, {
            "stage": "ranking",
            "event_type": "node_started",
            "node_id": "candidate_ranking",
        })
        bg_results = dict(state.get("background_results") or {})
        screening_results = state.get("screening_results") or {}
        eligible_candidates = screening_results.get("eligible_candidates") or []
        verif_by_uid = bg_results.get("verification_details_by_uid") or {}
        eligible_bg_yes = sum(1 for c in eligible_candidates if c.get("candidate_uid") in verif_by_uid)
        eligible_bg_no = max(0, len(eligible_candidates) - eligible_bg_yes)
        if bg_results:
            bg_results["eligible_verification_routing"] = {
                "yes_count": eligible_bg_yes,
                "no_count": eligible_bg_no,
            }

        ranking_input = {
            "screening_results": screening_results,
            "verified_candidates": bg_results.get("verified_candidates", []),
            "verification_details_by_uid": verif_by_uid,
            "jd_analysis": state.get("jd_analysis") or {},
            "job_description": state.get("job_description") or "",
        }

        def _on_rank_progress(evt: Dict[str, Any]) -> None:
            publish_live_event(run_id, evt)

        ranking_results = await self.ranking_agent.rank_candidates_async(
            ranking_input,
            on_progress=_on_rank_progress,
        ) or {
            "ranking_report": {"ranked_candidates": [], "total_candidates_ranked": 0},
            "candidates": [],
        }
        anon_by_uid = {
            c.get("candidate_uid"): c
            for c in (state.get("validated_anonymized_candidates") or [])
            if c.get("candidate_uid")
        }
        for rc in ranking_results.get("ranking_report", {}).get("ranked_candidates", []):
            anon = anon_by_uid.get(rc.get("candidate_uid")) or {}
            if not rc.get("education") and anon.get("education"):
                rc["education"] = anon["education"]
            if not rc.get("location") and anon.get("location"):
                rc["location"] = anon["location"]
        publish_live_event(state.get("run_id"), {
            "stage": "ranking",
            "event_type": "node_completed",
            "node_id": "candidate_ranking",
            "details": {
                "total_ranked": ranking_results.get("ranking_report", {}).get("total_candidates_ranked", 0),
                "bg_yes_count": eligible_bg_yes,
                "bg_no_count": eligible_bg_no,
            },
        })

        ret: Dict[str, Any] = {
            "ranking_results": ranking_results,
            "current_step": "ranking_completed",
            "audit_events": [{
                "stage": "ranking",
                "event_type": "candidates_ranked",
                "details": {
                    "total_ranked": ranking_results.get("ranking_report", {}).get("total_candidates_ranked", 0),
                    "bg_yes_count": eligible_bg_yes,
                    "bg_no_count": eligible_bg_no,
                },
            }],
        }
        if bg_results:
            ret["background_results"] = bg_results
        return ret

    async def _node_fairness_audit(self, state: RecruitmentState) -> Dict[str, Any]:
        publish_live_event(state.get("run_id"), {
            "stage": "fairness_audit",
            "event_type": "node_started",
            "node_id": "fairness_audit",
        })
        audit_report = await self.fairness_auditor.audit_async(
            ranking_results=state.get("ranking_results") or {},
            anonymized_candidates=state.get("validated_anonymized_candidates") or [],
            screening_results=state.get("screening_results") or {},
            jd_analysis=state.get("jd_analysis") or {},
            job_description=state.get("job_description") or "",
        )

        # Attach fairness audit flags directly onto ranked candidates for convenience
        audit_by_uid = {a["candidate_uid"]: a for a in audit_report.get("audited_candidates", [])}
        ranking_results = state.get("ranking_results") or {}
        for rc in ranking_results.get("ranking_report", {}).get("ranked_candidates", []):
            uid = rc.get("candidate_uid")
            if uid in audit_by_uid:
                rc["fairness_flags"] = audit_by_uid[uid]["flags"]
                rc["gate_status"] = audit_by_uid[uid]["gate_status"]

        total_ranked_count = len(ranking_results.get("ranking_report", {}).get("ranked_candidates", []))
        flagged_count = audit_report.get("flagged_count", 0)
        passed_count = max(0, total_ranked_count - flagged_count)

        publish_live_event(state.get("run_id"), {
            "stage": "fairness_audit",
            "event_type": "node_completed",
            "node_id": "fairness_audit",
            "details": {
                "overall_gate": audit_report.get("overall_gate"),
                "flagged_count": flagged_count,
                "passed_count": passed_count,
                "total_ranked": total_ranked_count,
            },
        })

        return {
            "ranking_results": ranking_results,
            "fairness_audit": audit_report,
            "quality_gate": audit_report.get("overall_gate", "PASS"),
            "current_step": "fairness_audit_completed",
            "audit_events": [{
                "stage": "fairness_audit",
                "event_type": "fairness_audit_completed",
                "details": {
                    "overall_gate": audit_report.get("overall_gate"),
                    "bias_flags_count": audit_report.get("bias_flags_count"),
                    "flagged_count": flagged_count,
                    "passed_count": passed_count,
                },
            }],
        }

    def _route_quality_fairness_gate(self, state: RecruitmentState) -> str:
        gate = state.get("quality_gate", "PASS")
        return "flag" if gate != "PASS" else "pass"

    async def _node_manual_review_queue(self, state: RecruitmentState) -> Dict[str, Any]:
        items = state.get("fairness_audit", {}).get("manual_review_items", [])
        run_id = state.get("run_id")
        session_id = state.get("session_id")
        publish_live_event(run_id, {
            "stage": "manual_review_queue",
            "event_type": "node_started",
            "node_id": "manual_review_queue",
        })
        if run_id and items:
            db.enqueue_manual_review_items(run_id, session_id, items)

        publish_live_event(run_id, {
            "stage": "manual_review_queue",
            "event_type": "node_completed",
            "node_id": "manual_review_queue",
            "details": {"queued_count": len(items)},
        })
        return {
            "manual_review_queue": items,
            "current_step": "manual_review_queued",
            "audit_events": [{
                "stage": "manual_review_queue",
                "event_type": "candidates_queued_for_review",
                "details": {"queued_count": len(items)},
            }],
        }

    async def _node_human_review_gate(self, state: RecruitmentState) -> Dict[str, Any]:
        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        if not ranked:
            return {
                "status": "completed",
                "current_step": "no_candidates_to_review",
                "requires_frontend_action": False,
                "frontend_action": {},
            }

        publish_live_event(state.get("run_id"), {
            "stage": "human_review_gate",
            "event_type": "node_completed",
            "node_id": "human_recruiter_review",
            "details": {"total_ranked": len(ranked)},
        })

        return {
            "status": "awaiting_review",
            "current_step": "awaiting_recruiter_review",
            "requires_frontend_action": True,
            "frontend_action": {
                "type": "human_recruiter_review",
                "title": "Human Recruiter Review Required",
                "message": "Review candidate scores, evidence, explanations, and fairness flags, then submit APPROVE INTERVIEW / REJECT / HOLD decisions.",
                "flagged_count": len(state.get("manual_review_queue") or []),
                "total_ranked": len(ranked),
            },
        }

    # ================================================================
    # PHASE 2 NODES (Decisions, Scheduling Loop, Communication, SQLite)
    # ================================================================

    async def _node_apply_recruiter_decisions(self, state: RecruitmentState) -> Dict[str, Any]:
        decisions = state.get("recruiter_decisions") or {}
        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        pii_vault = state.get("pii_vault") or {}

        approved: List[Dict[str, Any]] = []
        rejected_or_hold: List[Dict[str, Any]] = []

        for rc in ranked:
            uid = rc.get("candidate_uid") or rc.get("name", "")
            dec_entry = decisions.get(uid, {})
            decision = (dec_entry.get("decision") or "HOLD").upper()
            notes = dec_entry.get("notes", "")
            vault_info = pii_vault.get(uid, {})

            # Re-attach unmasked contact details ONLY after evaluation/ranking for scheduling & email
            real_name = vault_info.get("name") or rc.get("name") or uid
            real_email = vault_info.get("email") or rc.get("email") or ""
            real_phone = vault_info.get("phone") or ""

            rc["recruiter_decision"] = decision
            rc["decision_notes"] = notes
            rc["real_name"] = real_name
            rc["email"] = real_email
            rc["phone"] = real_phone

            candidate_payload = {
                **rc,
                "candidate_uid": uid,
                "name": real_name,
                "candidate_name": real_name,
                "candidate_email": real_email,
                "decision": decision,
            }

            if decision == "APPROVE INTERVIEW":
                approved.append(candidate_payload)
            else:
                rejected_or_hold.append(candidate_payload)

            run_id = state.get("run_id")
            if run_id:
                db.resolve_manual_review_item(
                    run_id=run_id,
                    candidate_uid=uid,
                    decision=decision,
                    reviewer=dec_entry.get("reviewer", "recruiter"),
                    notes=notes,
                )

        return {
            "approved_candidates": approved,
            "rejected_or_hold_candidates": rejected_or_hold,
            "current_step": "recruiter_decisions_applied",
            "audit_events": [{
                "stage": "recruiter_decision",
                "event_type": "decisions_recorded",
                "details": {
                    "approved_count": len(approved),
                    "rejected_or_hold_count": len(rejected_or_hold),
                },
            }],
        }

    def _route_after_recruiter_decision(self, state: RecruitmentState) -> str:
        config = state.get("workflow_config") or {}
        just_ranking = state.get("jd_analysis", {}).get("just_ranking", False) or config.get("is_just_ranking", False)
        run_scheduling = config.get("run_scheduling", True)
        approved = state.get("approved_candidates") or []
        rejected_or_hold = state.get("rejected_or_hold_candidates") or []

        if approved and run_scheduling and not just_ranking:
            return "schedule"
        if rejected_or_hold and config.get("send_status_emails", True):
            return "communicate_only"
        return "done"

    async def _node_scheduling(self, state: RecruitmentState) -> Dict[str, Any]:
        approved = state.get("approved_candidates") or []
        rejected_or_hold = state.get("rejected_or_hold_candidates") or []
        config = state.get("workflow_config") or {}
        calendar_url = config.get("ical_url") or self.workflow_config.ical_url
        interview_mode = config.get("interview_mode", "online")

        ranking_payload = {
            "ranking_report": {
                "ranked_candidates": approved,
                "total_candidates_ranked": len(approved),
            }
        }
        sched_coro = self.scheduling_agent.schedule_interviews(
            ranking_payload,
            calendar_url=calendar_url,
            interview_mode=interview_mode,
        )

        should_send_status_early = (
            bool(rejected_or_hold)
            and config.get("send_status_emails", True)
            and not state.get("status_notifications_result")
        )
        if should_send_status_early:
            job_title = state.get("jd_analysis", {}).get("job_title") or config.get("job_title", "Position")
            company_name = config.get("company_name", "Our Company")
            status_coro = self.communication_agent.send_status_notifications(
                status_candidates=rejected_or_hold,
                company_name=company_name,
                job_title=job_title,
            )
            scheduling_results, early_status_results = await asyncio.gather(sched_coro, status_coro)
        else:
            scheduling_results = await sched_coro
            early_status_results = None

        # Propagate candidate_uid onto scheduled_interviews
        uid_by_name = {c.get("name"): c.get("candidate_uid") for c in approved}
        for item in scheduling_results.get("scheduled_interviews", []):
            if not item.get("candidate_uid"):
                item["candidate_uid"] = uid_by_name.get(item.get("candidate_name"), "")

        run_id = state.get("run_id")
        session_id = state.get("session_id")
        if run_id and scheduling_results.get("scheduled_interviews"):
            db.save_interview_slots(
                run_id=run_id,
                session_id=session_id,
                slots=scheduling_results["scheduled_interviews"],
                confirmation_status="confirmed" if state.get("slot_confirmed") else "proposed",
            )

        out: Dict[str, Any] = {
            "scheduled_interviews": scheduling_results,
            "current_step": "scheduling_proposed",
            "audit_events": [{
                "stage": "scheduling",
                "event_type": "slots_proposed",
                "details": {
                    "scheduled_count": len(scheduling_results.get("scheduled_interviews", [])),
                    "status": scheduling_results.get("status"),
                },
            }],
        }
        if early_status_results is not None:
            out["status_notifications_result"] = early_status_results
        return out

    async def _node_slot_confirmation_check(self, state: RecruitmentState) -> Dict[str, Any]:
        config = state.get("workflow_config") or {}
        auto_confirm = bool(config.get("auto_confirm_slots", False))
        scheduled = state.get("scheduled_interviews", {}).get("scheduled_interviews", [])
        approved = state.get("approved_candidates") or []

        # If caller already confirmed slots explicitly, honor it
        if state.get("slot_confirmed"):
            return {
                "slot_confirmed": True,
                "current_step": "slots_confirmed",
            }

        # If all approved candidates received valid slots and auto_confirm is enabled
        if auto_confirm and len(scheduled) >= len(approved) and len(scheduled) > 0:
            run_id = state.get("run_id")
            if run_id:
                db.save_interview_slots(
                    run_id=run_id,
                    session_id=state.get("session_id"),
                    slots=scheduled,
                    confirmation_status="confirmed",
                )
            return {
                "slot_confirmed": True,
                "current_step": "slots_confirmed",
            }

        if len(scheduled) == 0:
            return {
                "slot_confirmed": False,
                "slot_confirmation_action": "request_new_availability",
                "current_step": "no_slots_available",
            }

        return {
            "slot_confirmed": False,
            "status": "awaiting_slot_confirmation",
            "current_step": "awaiting_slot_confirmation",
            "requires_frontend_action": True,
            "frontend_action": {
                "type": "slot_confirmation",
                "title": "Confirm Proposed Interview Slots",
                "message": "Review proposed interview slots and confirm or request new availability.",
                "proposed_slots": scheduled,
            },
        }

    def _route_slot_confirmed(self, state: RecruitmentState) -> str:
        if state.get("slot_confirmed"):
            return "confirmed"
        if state.get("slot_confirmation_action") == "request_new_availability":
            return "need_availability"
        return "await_confirmation"

    async def _node_request_new_availability(self, state: RecruitmentState) -> Dict[str, Any]:
        return {
            "status": "awaiting_slot_confirmation",
            "current_step": "request_new_availability",
            "requires_frontend_action": True,
            "frontend_action": {
                "type": "request_new_availability",
                "title": "New Calendar Availability Required",
                "message": "Provide an updated calendar iCal URL, manual interview slots, or return to recruiter review.",
            },
            "audit_events": [{
                "stage": "scheduling",
                "event_type": "new_availability_requested",
                "details": {"reason": "Slot unconfirmed or unavailable"},
            }],
        }

    def _route_after_availability_request(self, state: RecruitmentState) -> str:
        # When called during an active retry submission, retry_schedule loops back to scheduling;
        # otherwise pause and wait for frontend input.
        if state.get("slot_confirmation_action") == "retry_schedule_now":
            return "retry_schedule"
        return "pause"

    async def _node_communication(self, state: RecruitmentState) -> Dict[str, Any]:
        config = state.get("workflow_config") or {}
        job_title = state.get("jd_analysis", {}).get("job_title") or config.get("job_title", "Position")
        interview_mode = config.get("interview_mode", "online")
        location = config.get("location", "")
        company_name = config.get("company_name", "Our Company")
        panel_members = config.get("panel_members", "Interview Panel")

        scheduled = state.get("scheduled_interviews", {}).get("scheduled_interviews", [])
        rejected_or_hold = state.get("rejected_or_hold_candidates") or []
        pre_sent_status = state.get("status_notifications_result")

        async def _send_invites():
            if not scheduled:
                return {"status": "skipped", "emails_sent": 0, "sent_emails": [], "failed_emails": []}
            return await self.communication_agent.send_interview_confirmation(
                scheduled_interviews=scheduled,
                interview_mode=interview_mode,
                location=location,
                company_name=company_name,
                panel_members=panel_members,
                job_title=job_title,
            )

        async def _send_statuses():
            if pre_sent_status is not None:
                return pre_sent_status
            if rejected_or_hold and config.get("send_status_emails", True):
                return await self.communication_agent.send_status_notifications(
                    status_candidates=rejected_or_hold,
                    company_name=company_name,
                    job_title=job_title,
                )
            return {"status": "skipped", "emails_sent": 0, "sent_emails": [], "failed_emails": []}

        invite_results, status_results = await asyncio.gather(_send_invites(), _send_statuses())

        combined = {
            "status": invite_results.get("status", "completed"),
            "emails_sent": invite_results.get("emails_sent", 0) + status_results.get("emails_sent", 0),
            "invitations": invite_results,
            "status_notifications": status_results,
        }

        return {
            "communication_results": combined,
            "status_notifications_result": status_results,
            "status": "completed",
            "current_step": "communication_completed",
            "requires_frontend_action": False,
            "frontend_action": {},
            "audit_events": [{
                "stage": "communication",
                "event_type": "notifications_dispatched",
                "details": {
                    "invitations_sent": invite_results.get("emails_sent", 0),
                    "status_emails_sent": status_results.get("emails_sent", 0),
                },
            }],
        }

    async def _node_persist_dashboard(self, state: RecruitmentState) -> Dict[str, Any]:
        run_id = state.get("run_id")
        session_id = state.get("session_id")
        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        pii_vault = state.get("pii_vault") or {}
        scheduled = state.get("scheduled_interviews", {}).get("scheduled_interviews", [])
        sched_by_uid = {s.get("candidate_uid"): s for s in scheduled if s.get("candidate_uid")}
        sched_by_name = {s.get("candidate_name"): s for s in scheduled if s.get("candidate_name")}

        final_status = state.get("status")
        if final_status not in ("awaiting_review", "awaiting_slot_confirmation"):
            final_status = "completed"

        if session_id is not None:
            candidate_rows = []
            for rc in ranked:
                uid = rc.get("candidate_uid", "")
                vault_info = pii_vault.get(uid, {})
                real_name = vault_info.get("name") or rc.get("real_name") or rc.get("name") or uid
                real_email = vault_info.get("email") or rc.get("email") or ""
                real_phone = vault_info.get("phone") or rc.get("phone") or ""
                slot = sched_by_uid.get(uid) or sched_by_name.get(real_name) or {}

                decision = rc.get("recruiter_decision")
                row_status = rc.get("status")
                if slot:
                    row_status = "scheduled"
                elif decision == "REJECT":
                    row_status = "rejected"
                elif decision == "HOLD":
                    row_status = "hold"
                elif rc.get("fairness_flags"):
                    row_status = "flagged"
                else:
                    row_status = "ranked"

                candidate_rows.append({
                    "candidate_uid": uid,
                    "name": real_name,
                    "email": real_email,
                    "phone": real_phone,
                    "score": rc.get("comprehensive_score", 0.0),
                    "rank": rc.get("rank", 0),
                    "interview_date": slot.get("interview_date", ""),
                    "interview_time": slot.get("interview_time", ""),
                    "status": row_status,
                    "anonymized_profile": {
                        "candidate_uid": uid,
                        "skills": rc.get("skills", []),
                        "education": rc.get("education", []),
                        "location": rc.get("location", "Not specified"),
                        "experience_years": rc.get("experience_years", 0),
                    },
                    "evidence": rc.get("evidence", []),
                    "explanations": rc.get("explanations", {}),
                    "confidence_score": rc.get("confidence_score"),
                    "fairness_flags": rc.get("fairness_flags", []),
                    "review_status": "resolved" if decision else (rc.get("review_status") or ("manual_review" if rc.get("fairness_flags") else "pending")),
                    "recruiter_decision": decision,
                    "decision_notes": rc.get("decision_notes", ""),
                    "slot_confirmed": bool(state.get("slot_confirmed") and slot),
                })

            db.save_candidates_to_db(session_id, candidate_rows)
            db.update_session_results(
                session_id=session_id,
                job_title=state.get("jd_analysis", {}).get("job_title"),
                resume_count=len(state.get("resume_paths") or []),
                results_data={
                    "jd_analysis": state.get("jd_analysis", {}),
                    "validation_report": state.get("validation_report", {}),
                    "screening_results": state.get("screening_results", {}),
                    "background_results": state.get("background_results", {}),
                    "ranking_results": state.get("ranking_results", {}),
                    "fairness_audit": state.get("fairness_audit", {}),
                    "scheduled_interviews": state.get("scheduled_interviews", {}),
                    "communication_results": state.get("communication_results", {}),
                },
                workflow_config=state.get("workflow_config", {}),
            )

        if run_id:
            self._flush_audit_events(run_id, session_id, state.get("audit_events") or [])
            db.upsert_workflow_run(
                run_id=run_id,
                session_id=session_id,
                user_id=state.get("user_id"),
                status=final_status,
                current_node=state.get("current_step", "completed"),
                state_data=dict(state),
            )

        return {
            "status": final_status,
            "current_step": state.get("current_step") or "completed",
        }

    # ================================================================
    # PUBLIC ORCHESTRATION API (Used by FastAPI Server & Tests)
    # ================================================================

    @staticmethod
    def _flush_audit_events(run_id: str, session_id: Optional[int], events: List[Dict[str, Any]]) -> None:
        existing_count = len(db.get_audit_logs(run_id=run_id))
        for event in events[existing_count:]:
            db.add_audit_log(
                stage=event.get("stage", "pipeline"),
                event_type=event.get("event_type", "event"),
                details=event.get("details", {}),
                run_id=run_id,
                session_id=session_id,
                candidate_uid=event.get("candidate_uid"),
                actor=event.get("actor", "system"),
            )

    async def start_workflow_async(
        self,
        user_id: int,
        session_name: str,
        job_description: str,
        resume_paths: List[str],
        workflow_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Initialize DB records immediately and run Workflow 1/2 in a background task so SSE can stream live progress."""
        db.init_database()
        run_id = str(uuid.uuid4())
        cfg = {**(self.workflow_config.config or {}), **(workflow_config or {})}

        session_id = db.save_session_to_db(
            user_id=user_id,
            session_name=session_name,
            job_description=job_description,
            job_title="Pending Analysis",
            resume_count=len(resume_paths),
            workflow_config=cfg,
            results_data={"run_id": run_id, "status": "running"},
        )

        initial_state: RecruitmentState = {
            "run_id": run_id,
            "session_id": session_id,
            "user_id": user_id,
            "job_description": job_description,
            "resume_paths": resume_paths,
            "workflow_config": cfg,
            "audit_events": [],
            "reasoning": {},
            "status": "running",
            "current_step": "starting",
        }
        db.upsert_workflow_run(
            run_id=run_id,
            session_id=session_id,
            user_id=user_id,
            status="running",
            current_node="init_orchestrator",
            state_data=dict(initial_state),
        )

        async def _runner():
            try:
                publish_live_event(run_id, {
                    "stage": "orchestrator",
                    "event_type": "node_started",
                    "node_id": "orchestrator",
                })
                final_state = await self.phase1_graph.ainvoke(initial_state)
                await self._node_persist_dashboard(final_state)
                if cfg.get("auto_approve_all") and final_state.get("status") == "awaiting_review":
                    ranked = final_state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
                    auto_decisions = [
                        {"candidate_uid": rc.get("candidate_uid"), "decision": "APPROVE INTERVIEW", "notes": "Auto-approved"}
                        for rc in ranked
                    ]
                    final_state = await self.submit_recruiter_decisions(run_id, auto_decisions, reviewer="auto_orchestrator")
                publish_live_event(run_id, {
                    "stage": "orchestrator",
                    "event_type": "workflow_status",
                    "status": final_state.get("status", "awaiting_review"),
                    "current_node": final_state.get("current_step", "awaiting_recruiter_review"),
                })
            except Exception as exc:
                err_state = {**initial_state, "status": "failed", "error": str(exc)}
                db.upsert_workflow_run(run_id, session_id, user_id, "failed", "error", err_state)
                publish_live_event(run_id, {
                    "stage": "orchestrator",
                    "event_type": "workflow_status",
                    "status": "failed",
                    "error": str(exc),
                })

        asyncio.create_task(_runner())
        publish_live_event(run_id, {
            "stage": "orchestrator",
            "event_type": "node_completed",
            "node_id": "orchestrator",
            "details": {"resume_count": len(resume_paths)},
        })

        return {
            "run_id": run_id,
            "session_id": session_id,
            "status": "running",
            "current_step": "init_orchestrator",
        }

    async def start_workflow(
        self,
        user_id: int,
        session_name: str,
        job_description: str,
        resume_paths: List[str],
        workflow_config: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Run Workflow 1/2 (Parallel Prep -> Evaluation -> Fairness Gate -> HITL Queue)."""
        db.init_database()
        run_id = str(uuid.uuid4())
        cfg = {**(self.workflow_config.config or {}), **(workflow_config or {})}

        session_id = db.save_session_to_db(
            user_id=user_id,
            session_name=session_name,
            job_description=job_description,
            job_title="Pending Analysis",
            resume_count=len(resume_paths),
            workflow_config=cfg,
            results_data={"run_id": run_id, "status": "running"},
        )

        initial_state: RecruitmentState = {
            "run_id": run_id,
            "session_id": session_id,
            "user_id": user_id,
            "job_description": job_description,
            "resume_paths": resume_paths,
            "workflow_config": cfg,
            "audit_events": [],
            "reasoning": {},
        }

        final_state = await self.phase1_graph.ainvoke(initial_state)
        await self._node_persist_dashboard(final_state)

        # Auto-approve if explicitly requested (e.g., automated batch mode)
        if cfg.get("auto_approve_all") and final_state.get("status") == "awaiting_review":
            ranked = final_state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
            auto_decisions = [
                {"candidate_uid": rc.get("candidate_uid"), "decision": "APPROVE INTERVIEW", "notes": "Auto-approved"}
                for rc in ranked
            ]
            return await self.submit_recruiter_decisions(run_id, auto_decisions, reviewer="auto_orchestrator")

        return dict(final_state)

    async def submit_recruiter_decisions(
        self,
        run_id: str,
        decisions: List[Dict[str, Any]],
        reviewer: str = "recruiter",
        incremental: bool = False,
        auto_confirm_slots: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """
        Resume Workflow 2/2 after Human Recruiter Review.
        Supports both full-batch submission (incremental=False) and per-candidate
        incremental decisions from the Candidates UI (incremental=True).
        """
        record = db.get_workflow_run(run_id)
        if not record:
            raise KeyError(f"Workflow run {run_id} not found")

        state: RecruitmentState = dict(record["state"])
        if auto_confirm_slots is not None:
            state.setdefault("workflow_config", {})["auto_confirm_slots"] = bool(auto_confirm_slots)

        if not incremental:
            decisions_map: Dict[str, Dict[str, Any]] = {}
            for d in decisions:
                uid = d["candidate_uid"]
                decisions_map[uid] = {
                    "decision": d["decision"].upper(),
                    "notes": d.get("notes", ""),
                    "reviewer": reviewer,
                    "selected_slot": d.get("selected_slot"),
                    "subject": d.get("subject"),
                    "body": d.get("body"),
                }
            state["recruiter_decisions"] = decisions_map
            state["slot_confirmed"] = False
            state["slot_confirmation_action"] = ""
            final_state = await self.phase2_graph.ainvoke(state)
            return dict(final_state)

        # Incremental single/partial decision flow (used by CandidatesView + DecisionEmailModal)
        existing_decisions: Dict[str, Dict[str, Any]] = dict(state.get("recruiter_decisions") or {})
        newly_decided_uids: List[str] = []
        for d in decisions:
            uid = d["candidate_uid"]
            newly_decided_uids.append(uid)
            existing_decisions[uid] = {
                "decision": d["decision"].upper(),
                "notes": d.get("notes", ""),
                "reviewer": reviewer,
                "selected_slot": d.get("selected_slot"),
                "subject": d.get("subject"),
                "body": d.get("body"),
            }
        state["recruiter_decisions"] = existing_decisions

        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        pii_vault = state.get("pii_vault") or {}
        config = state.get("workflow_config") or {}
        job_title = state.get("jd_analysis", {}).get("job_title") or config.get("job_title", "Position")
        interview_mode = config.get("interview_mode", "online")
        company_name = config.get("company_name", "Our Company")
        location = config.get("location", "")
        panel_members = config.get("panel_members", "Interview Panel")

        existing_sched = list(state.get("scheduled_interviews", {}).get("scheduled_interviews", []))
        existing_comm = state.get("communication_results") or {}
        existing_invites = list(existing_comm.get("invitations", {}).get("sent_emails", []))
        existing_status_emails = list(existing_comm.get("status_notifications", {}).get("sent_emails", []))

        newly_approved: List[Dict[str, Any]] = []
        newly_rejected_or_hold: List[Dict[str, Any]] = []

        for rc in ranked:
            uid = rc.get("candidate_uid") or rc.get("name", "")
            if uid not in newly_decided_uids:
                continue
            dec_entry = existing_decisions[uid]
            decision = dec_entry["decision"]
            notes = dec_entry.get("notes", "")
            vault_info = pii_vault.get(uid, {})
            real_name = vault_info.get("name") or rc.get("real_name") or rc.get("name") or uid
            real_email = vault_info.get("email") or rc.get("email") or ""
            real_phone = vault_info.get("phone") or ""

            rc["recruiter_decision"] = decision
            rc["decision_notes"] = notes
            rc["real_name"] = real_name
            rc["email"] = real_email
            rc["phone"] = real_phone

            payload = {
                **rc,
                "candidate_uid": uid,
                "name": real_name,
                "candidate_name": real_name,
                "candidate_email": real_email,
                "decision": decision,
                "custom_subject": dec_entry.get("subject"),
                "custom_body": dec_entry.get("body"),
                "selected_slot": dec_entry.get("selected_slot"),
            }
            if decision == "APPROVE INTERVIEW":
                newly_approved.append(payload)
            else:
                newly_rejected_or_hold.append(payload)

            db.resolve_manual_review_item(
                run_id=run_id,
                candidate_uid=uid,
                decision=decision,
                reviewer=reviewer,
                notes=notes,
            )

        # Schedule approved candidates concurrently while sending REJECT/HOLD status notifications in parallel
        newly_scheduled: List[Dict[str, Any]] = []
        auto_schedule_candidates: List[Dict[str, Any]] = []
        if newly_approved and config.get("run_scheduling", True):
            for cand in newly_approved:
                selected_slot = cand.get("selected_slot")
                if selected_slot:
                    slot_parts = [s.strip() for s in str(selected_slot).split("·", 1)]
                    interview_date = slot_parts[0] if slot_parts else str(selected_slot)
                    interview_time = slot_parts[1] if len(slot_parts) > 1 else "10:00 AM"
                    newly_scheduled.append({
                        "candidate_uid": cand["candidate_uid"],
                        "candidate_name": cand["name"],
                        "candidate_email": cand["candidate_email"],
                        "rank": cand.get("rank", 0),
                        "score": cand.get("comprehensive_score", 0),
                        "interview_date": interview_date,
                        "interview_time": interview_time,
                        "duration_minutes": 60,
                        "status": "scheduled",
                        "interview_mode": interview_mode,
                        "meeting_link": f"https://meet.jit.si/HireIQ-{(run_id or 'run')[:8]}-{cand['candidate_uid']}",
                        "panel_name": "Panel A",
                        "slot_id": f"manual_{cand['candidate_uid']}",
                        "custom_subject": cand.get("custom_subject"),
                        "custom_body": cand.get("custom_body"),
                    })
                else:
                    auto_schedule_candidates.append(cand)

        async def _auto_schedule_batch() -> List[Dict[str, Any]]:
            if not auto_schedule_candidates:
                return []
            sched_res = await self.scheduling_agent.schedule_interviews(
                {
                    "ranking_report": {
                        "ranked_candidates": auto_schedule_candidates,
                        "total_candidates_ranked": len(auto_schedule_candidates),
                    }
                },
                calendar_url=config.get("ical_url") or self.workflow_config.ical_url,
                interview_mode=interview_mode,
            )
            by_uid = {c["candidate_uid"]: c for c in auto_schedule_candidates}
            by_name = {c["name"]: c for c in auto_schedule_candidates}
            batch_items: List[Dict[str, Any]] = []
            for item in sched_res.get("scheduled_interviews", []):
                cand = by_uid.get(item.get("candidate_uid")) or by_name.get(item.get("candidate_name")) or {}
                item["candidate_uid"] = cand.get("candidate_uid", item.get("candidate_uid", ""))
                item["custom_subject"] = cand.get("custom_subject")
                item["custom_body"] = cand.get("custom_body")
                batch_items.append(item)
            return batch_items

        async def _send_status_batch() -> Optional[Dict[str, Any]]:
            if newly_rejected_or_hold and config.get("send_status_emails", True):
                return await self.communication_agent.send_status_notifications(
                    status_candidates=newly_rejected_or_hold,
                    company_name=company_name,
                    job_title=job_title,
                )
            return None

        batch_scheduled, status_res = await asyncio.gather(_auto_schedule_batch(), _send_status_batch())
        newly_scheduled.extend(batch_scheduled)
        if status_res:
            existing_status_emails.extend(status_res.get("sent_emails", []))

        # Merge scheduled interviews replacing older entries for same uid
        sched_by_uid = {s.get("candidate_uid"): s for s in existing_sched if s.get("candidate_uid")}
        for s in newly_scheduled:
            sched_by_uid[s["candidate_uid"]] = s
        merged_sched = list(sched_by_uid.values())
        state["scheduled_interviews"] = {"status": "complete", "scheduled_interviews": merged_sched}
        state["approved_candidates"] = newly_approved
        state["rejected_or_hold_candidates"] = newly_rejected_or_hold

        total_approved_so_far = sum(
            1 for d in existing_decisions.values() if d.get("decision") == "APPROVE INTERVIEW"
        )
        total_rejected_so_far = sum(
            1 for d in existing_decisions.values() if d.get("decision") != "APPROVE INTERVIEW"
        )
        publish_live_event(run_id, {
            "stage": "recruiter_decision",
            "event_type": "node_completed",
            "node_id": "recruiter_decision",
            "details": {
                "hasApproved": total_approved_so_far > 0,
                "hasRejected": total_rejected_so_far > 0,
                "approvedCount": total_approved_so_far,
                "rejectedCount": total_rejected_so_far,
            },
        })

        should_auto_confirm = bool(config.get("auto_confirm_slots", True))
        if newly_scheduled and not should_auto_confirm:
            db.save_interview_slots(
                run_id=run_id,
                session_id=state.get("session_id"),
                slots=merged_sched,
                confirmation_status="proposed",
            )
            state["slot_confirmed"] = False
            state["status"] = "awaiting_slot_confirmation"
            state["current_step"] = "awaiting_slot_confirmation"
            state["requires_frontend_action"] = True
            state["frontend_action"] = {
                "type": "slot_confirmation",
                "title": "Confirm Proposed Interview Slots",
                "message": "Review proposed interview slots and confirm or request new availability.",
                "proposed_slots": merged_sched,
            }
            state["communication_results"] = {
                "status": "pending_slot_confirmation",
                "emails_sent": len(existing_invites) + len(existing_status_emails),
                "invitations": {"sent_emails": existing_invites, "emails_sent": len(existing_invites)},
                "status_notifications": {"sent_emails": existing_status_emails, "emails_sent": len(existing_status_emails)},
            }
            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "node_completed",
                "node_id": "interview_scheduling",
                "details": {"scheduled_count": len(merged_sched), "needs_new_slot_count": 0},
            })
            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "workflow_status",
                "status": "awaiting_slot_confirmation",
                "current_node": "awaiting_slot_confirmation",
            })
            await self._node_persist_dashboard(state)
            return dict(state)

        if newly_scheduled:
            newly_scheduled = await self.scheduling_agent.sync_confirmed_slots_to_google_calendar(
                newly_scheduled,
                job_title=job_title,
                interview_mode=interview_mode,
            )
            by_uid_sync = {s.get("candidate_uid"): s for s in newly_scheduled if s.get("candidate_uid")}
            merged_sched = [by_uid_sync.get(s.get("candidate_uid"), s) for s in merged_sched]
            state["scheduled_interviews"] = {"status": "complete", "scheduled_interviews": merged_sched}
            db.save_interview_slots(
                run_id=run_id,
                session_id=state.get("session_id"),
                slots=merged_sched,
                confirmation_status="confirmed",
            )
            state["slot_confirmed"] = True
            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "node_completed",
                "node_id": "interview_scheduling",
                "details": {"scheduled_count": len(merged_sched), "needs_new_slot_count": 0},
            })
            invite_res = await self.communication_agent.send_interview_confirmation(
                scheduled_interviews=newly_scheduled,
                interview_mode=interview_mode,
                location=location,
                company_name=company_name,
                panel_members=panel_members,
                job_title=job_title,
            )
            existing_invites.extend(invite_res.get("sent_emails", []))

        state["communication_results"] = {
            "status": "success",
            "emails_sent": len(existing_invites) + len(existing_status_emails),
            "invitations": {"sent_emails": existing_invites, "emails_sent": len(existing_invites)},
            "status_notifications": {"sent_emails": existing_status_emails, "emails_sent": len(existing_status_emails)},
        }

        all_decided = all(
            (rc.get("candidate_uid") in existing_decisions)
            for rc in ranked
        ) if ranked else True
        state["status"] = "completed" if all_decided else "awaiting_review"
        state["current_step"] = "communication_completed" if all_decided else "awaiting_recruiter_review"
        state["requires_frontend_action"] = not all_decided

        publish_live_event(run_id, {
            "stage": "communication",
            "event_type": "node_completed",
            "node_id": "communication_agent",
            "details": {"emails_sent": state["communication_results"]["emails_sent"]},
        })
        publish_live_event(run_id, {
            "stage": "persist",
            "event_type": "node_completed",
            "node_id": "sqlite_store",
        })
        if all_decided:
            publish_live_event(run_id, {
                "stage": "dashboard",
                "event_type": "node_completed",
                "node_id": "dashboard_output",
            })
        publish_live_event(run_id, {
            "stage": "communication",
            "event_type": "workflow_status",
            "status": state["status"],
            "current_node": state["current_step"],
        })

        state.setdefault("audit_events", []).append({
            "stage": "communication",
            "event_type": "incremental_decision_dispatched",
            "details": {
                "candidate_uids": newly_decided_uids,
                "approved": len(newly_approved),
                "rejected_or_hold": len(newly_rejected_or_hold),
                "all_decided": all_decided,
            },
        })

        await self._node_persist_dashboard(state)
        return dict(state)

    async def resolve_manual_review_decisions(
        self,
        run_id: str,
        items: List[Dict[str, Any]],
        reviewer: str = "recruiter",
    ) -> Dict[str, Any]:
        """
        Resolve flagged items in the Manual Review Queue separately from Human Recruiter Review:
          - action='APPROVE': clears the candidate so they appear in the Human Recruiter Review shortlist.
          - action='REJECT': rejects the candidate in Manual Review Queue (not listed for Human Review).
        """
        record = db.get_workflow_run(run_id)
        if not record:
            raise KeyError(f"Workflow run {run_id} not found")

        state: RecruitmentState = dict(record["state"])
        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        pii_vault = state.get("pii_vault") or {}
        existing_decisions: Dict[str, Dict[str, Any]] = dict(state.get("recruiter_decisions") or {})
        config = state.get("workflow_config") or {}
        job_title = state.get("jd_analysis", {}).get("job_title") or config.get("job_title", "Position")
        company_name = config.get("company_name", "Our Company")

        existing_comm = state.get("communication_results") or {}
        existing_invites = list(existing_comm.get("invitations", {}).get("sent_emails", []))
        existing_status_emails = list(existing_comm.get("status_notifications", {}).get("sent_emails", []))

        action_by_uid: Dict[str, Dict[str, Any]] = {}
        for item in items:
            uid = item["candidate_uid"]
            action_by_uid[uid] = {
                "action": str(item.get("action", "APPROVE")).upper(),
                "notes": item.get("notes", ""),
            }

        approved_uids: List[str] = []
        rejected_uids: List[str] = []
        newly_rejected_payloads: List[Dict[str, Any]] = []

        for rc in ranked:
            uid = rc.get("candidate_uid") or rc.get("name", "")
            if uid not in action_by_uid:
                continue
            entry = action_by_uid[uid]
            action = entry["action"]
            notes = entry["notes"]

            db.resolve_manual_review_item(
                run_id=run_id,
                candidate_uid=uid,
                decision=action,
                reviewer=reviewer,
                notes=notes,
            )

            if action == "APPROVE":
                approved_uids.append(uid)
                rc["manual_review_resolution"] = "APPROVED_FOR_HUMAN_REVIEW"
                rc["review_status"] = "cleared_for_human_review"
                rc["decision_notes"] = notes
            else:
                rejected_uids.append(uid)
                rc["manual_review_resolution"] = "REJECTED_IN_MANUAL_REVIEW"
                rc["review_status"] = "rejected_manual_review"
                rc["recruiter_decision"] = "REJECT"
                rc["decision_notes"] = notes
                existing_decisions[uid] = {
                    "decision": "REJECT",
                    "notes": notes,
                    "reviewer": reviewer,
                }
                vault_info = pii_vault.get(uid, {})
                real_name = vault_info.get("name") or rc.get("real_name") or rc.get("name") or uid
                real_email = vault_info.get("email") or rc.get("email") or ""
                rc["real_name"] = real_name
                rc["email"] = real_email
                newly_rejected_payloads.append({
                    **rc,
                    "candidate_uid": uid,
                    "name": real_name,
                    "candidate_name": real_name,
                    "candidate_email": real_email,
                    "decision": "REJECT",
                })

        state["recruiter_decisions"] = existing_decisions

        if newly_rejected_payloads and config.get("send_status_emails", True):
            status_res = await self.communication_agent.send_status_notifications(
                status_candidates=newly_rejected_payloads,
                company_name=company_name,
                job_title=job_title,
            )
            existing_status_emails.extend(status_res.get("sent_emails", []))
            state["communication_results"] = {
                "status": "success",
                "emails_sent": len(existing_invites) + len(existing_status_emails),
                "invitations": {"sent_emails": existing_invites, "emails_sent": len(existing_invites)},
                "status_notifications": {
                    "sent_emails": existing_status_emails,
                    "emails_sent": len(existing_status_emails),
                },
            }

        all_decided = all(
            (rc.get("candidate_uid") in existing_decisions)
            for rc in ranked
        ) if ranked else True
        state["status"] = "completed" if all_decided else "awaiting_review"
        state["current_step"] = "communication_completed" if all_decided else "awaiting_recruiter_review"
        state["requires_frontend_action"] = not all_decided

        state.setdefault("audit_events", []).append({
            "stage": "manual_review_queue",
            "event_type": "manual_review_resolved",
            "details": {
                "approved_for_human_review": approved_uids,
                "rejected_in_manual_review": rejected_uids,
            },
        })

        await self._node_persist_dashboard(state)
        return dict(state)

    async def submit_slot_confirmation(
        self,
        run_id: str,
        action: str,
        confirmed_candidate_uids: Optional[List[str]] = None,
        new_ical_url: Optional[str] = None,
        manual_slots: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """
        Handle 'Slot confirmed?' gate in Workflow 2/2:
          - action='confirm': Confirm slots and run Communication Agent -> SQLite
          - action='request_new_availability': Update calendar URL/slots and re-run Scheduling
          - action='return_to_recruiter': Return workflow to awaiting_review
        """
        record = db.get_workflow_run(run_id)
        if not record:
            raise KeyError(f"Workflow run {run_id} not found")

        state: RecruitmentState = dict(record["state"])
        action_norm = action.lower().strip()

        if action_norm == "return_to_recruiter":
            state["status"] = "awaiting_review"
            state["current_step"] = "returned_to_recruiter"
            state["requires_frontend_action"] = True
            state["frontend_action"] = {
                "type": "human_recruiter_review",
                "title": "Returned to Recruiter Review",
                "message": "Slot scheduling returned to recruiter for decision adjustment.",
            }
            db.add_audit_log("scheduling", "returned_to_recruiter", {}, run_id=run_id, session_id=state.get("session_id"), actor="recruiter")
            db.upsert_workflow_run(run_id, state.get("session_id"), state.get("user_id"), "awaiting_review", "returned_to_recruiter", state)
            return dict(state)

        if action_norm == "confirm":
            if manual_slots:
                state["scheduled_interviews"] = {
                    "status": "complete",
                    "scheduled_interviews": manual_slots,
                }
            scheduled = list(state.get("scheduled_interviews", {}).get("scheduled_interviews", []))
            if confirmed_candidate_uids is not None:
                confirmed_set = {uid for uid in confirmed_candidate_uids if uid}
                confirmed_slots = [s for s in scheduled if s.get("candidate_uid") in confirmed_set]
                unconfirmed_slots = [s for s in scheduled if s.get("candidate_uid") not in confirmed_set]
            else:
                confirmed_slots = scheduled
                unconfirmed_slots = []

            if scheduled and not confirmed_slots:
                state["slot_confirmed"] = False
                state["status"] = "awaiting_slot_confirmation"
                state["current_step"] = "awaiting_slot_confirmation"
                state["requires_frontend_action"] = True
                state["frontend_action"] = {
                    "type": "slot_confirmation",
                    "title": "Confirm Proposed Interview Slots",
                    "message": "Select at least one candidate slot to confirm, or request new availability.",
                    "proposed_slots": scheduled,
                }
                db.upsert_workflow_run(run_id, state.get("session_id"), state.get("user_id"), "awaiting_slot_confirmation", "awaiting_slot_confirmation", state)
                return dict(state)

            if confirmed_slots:
                cfg = state.get("workflow_config") or {}
                job_t = state.get("jd_analysis", {}).get("job_title") or cfg.get("job_title", "Position")
                confirmed_slots = await self.scheduling_agent.sync_confirmed_slots_to_google_calendar(
                    confirmed_slots,
                    job_title=job_t,
                    interview_mode=cfg.get("interview_mode", "online"),
                )
                for s in confirmed_slots:
                    s["confirmation_status"] = "confirmed"
                for s in unconfirmed_slots:
                    s["confirmation_status"] = "proposed"
                all_slots = confirmed_slots + unconfirmed_slots
                state["scheduled_interviews"] = {
                    "status": "complete" if not unconfirmed_slots else "partial",
                    "scheduled_interviews": all_slots,
                }
                db.save_interview_slots(run_id, state.get("session_id"), all_slots, confirmation_status="confirmed")
            state["slot_confirmed"] = not unconfirmed_slots
            db.add_audit_log(
                "scheduling",
                "slots_confirmed",
                {
                    "count": len(confirmed_slots),
                    "unconfirmed_count": len(unconfirmed_slots),
                    "confirmed_candidate_uids": [s.get("candidate_uid") for s in confirmed_slots if s.get("candidate_uid")],
                },
                run_id=run_id,
                session_id=state.get("session_id"),
                actor="recruiter",
            )
            # Run communication only for confirmed slots; keep unconfirmed slots proposed
            comm_state: RecruitmentState = dict(state)
            comm_state["scheduled_interviews"] = {
                "status": "complete",
                "scheduled_interviews": confirmed_slots,
            }
            comm_updates = await self._node_communication(comm_state)
            state.update(comm_updates)
            existing_decisions = state.get("recruiter_decisions") or {}
            ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
            all_decided = all((rc.get("candidate_uid") in existing_decisions) for rc in ranked) if ranked else True
            if unconfirmed_slots:
                state["status"] = "awaiting_slot_confirmation"
                state["current_step"] = "awaiting_slot_confirmation"
                state["requires_frontend_action"] = True
                state["frontend_action"] = {
                    "type": "slot_confirmation",
                    "title": "Confirm Remaining Proposed Interview Slots",
                    "message": "Some interview slots are still pending confirmation.",
                    "proposed_slots": unconfirmed_slots,
                }
            elif not all_decided:
                state["status"] = "awaiting_review"
                state["current_step"] = "awaiting_recruiter_review"
                state["requires_frontend_action"] = True
            persist_updates = await self._node_persist_dashboard(state)
            state.update(persist_updates)
            publish_live_event(run_id, {
                "stage": "communication",
                "event_type": "node_completed",
                "node_id": "communication_agent",
                "details": {"emails_sent": state.get("communication_results", {}).get("emails_sent", 0)},
            })
            publish_live_event(run_id, {
                "stage": "persist",
                "event_type": "node_completed",
                "node_id": "sqlite_store",
            })
            if all_decided and not unconfirmed_slots:
                publish_live_event(run_id, {
                    "stage": "dashboard",
                    "event_type": "node_completed",
                    "node_id": "dashboard_output",
                })
            publish_live_event(run_id, {
                "stage": "communication",
                "event_type": "workflow_status",
                "status": state.get("status", "completed"),
                "current_node": state.get("current_step", "communication_completed"),
            })
            return dict(state)

        if action_norm == "request_new_availability":
            if new_ical_url:
                state.setdefault("workflow_config", {})["ical_url"] = new_ical_url
                self.workflow_config.ical_url = new_ical_url

            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "node_completed",
                "node_id": "request_new_availability",
                "details": {"new_ical_url": bool(new_ical_url), "manual_slots": len(manual_slots or [])},
            })

            if manual_slots:
                state["scheduled_interviews"] = {"status": "complete", "scheduled_interviews": manual_slots}
                state["slot_confirmed"] = True
                db.save_interview_slots(run_id, state.get("session_id"), manual_slots, confirmation_status="confirmed")
                comm_updates = await self._node_communication(state)
                state.update(comm_updates)
                persist_updates = await self._node_persist_dashboard(state)
                state.update(persist_updates)
                publish_live_event(run_id, {
                    "stage": "communication",
                    "event_type": "node_completed",
                    "node_id": "communication_agent",
                })
                publish_live_event(run_id, {
                    "stage": "persist",
                    "event_type": "node_completed",
                    "node_id": "sqlite_store",
                })
                publish_live_event(run_id, {
                    "stage": "dashboard",
                    "event_type": "node_completed",
                    "node_id": "dashboard_output",
                })
                publish_live_event(run_id, {
                    "stage": "communication",
                    "event_type": "workflow_status",
                    "status": state.get("status", "completed"),
                    "current_node": state.get("current_step", "communication_completed"),
                })
                return dict(state)

            # Re-run scheduling node with updated calendar URL
            if not state.get("approved_candidates"):
                existing_decisions = state.get("recruiter_decisions") or {}
                ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
                pii_vault = state.get("pii_vault") or {}
                rebuilt_approved = []
                for rc in ranked:
                    uid = rc.get("candidate_uid") or rc.get("name", "")
                    dec = (existing_decisions.get(uid) or {}).get("decision") or rc.get("recruiter_decision")
                    if dec == "APPROVE INTERVIEW":
                        v = pii_vault.get(uid, {})
                        rebuilt_approved.append({
                            **rc,
                            "candidate_uid": uid,
                            "name": v.get("name") or rc.get("real_name") or rc.get("name") or uid,
                            "candidate_email": v.get("email") or rc.get("email") or "",
                        })
                state["approved_candidates"] = rebuilt_approved
            sched_updates = await self._node_scheduling(state)
            state.update(sched_updates)
            state["slot_confirmed"] = False
            check_updates = await self._node_slot_confirmation_check(state)
            state.update(check_updates)
            if state.get("slot_confirmed"):
                comm_updates = await self._node_communication(state)
                state.update(comm_updates)
            persist_updates = await self._node_persist_dashboard(state)
            state.update(persist_updates)
            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "node_completed",
                "node_id": "interview_scheduling",
                "details": {"scheduled_count": len(state.get("scheduled_interviews", {}).get("scheduled_interviews", []))},
            })
            publish_live_event(run_id, {
                "stage": "scheduling",
                "event_type": "workflow_status",
                "status": state.get("status", "awaiting_slot_confirmation"),
                "current_node": state.get("current_step", "awaiting_slot_confirmation"),
            })
            return dict(state)

        raise ValueError(f"Unsupported slot confirmation action: {action}")

    async def process_candidate_reply(
        self,
        run_id: str,
        candidate_email: str,
        subject: str,
        body: str,
        candidate_uid: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Process an inbound candidate email reply (via webhook, manual paste, or IMAP poll).
        Classifies intent ('confirm' | 'reschedule' | 'decline') and updates workflow/slot state.
        """
        record = db.get_workflow_run(run_id)
        if not record:
            raise KeyError(f"Workflow run {run_id} not found")

        state: RecruitmentState = dict(record["state"])
        ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        pii_vault = state.get("pii_vault") or {}
        scheduled = list(state.get("scheduled_interviews", {}).get("scheduled_interviews", []))

        target_uid = candidate_uid
        norm_email = candidate_email.strip().lower()
        if not target_uid and norm_email:
            for uid, info in pii_vault.items():
                if str(info.get("email", "")).strip().lower() == norm_email:
                    target_uid = uid
                    break
        if not target_uid and norm_email:
            for s in scheduled:
                if str(s.get("candidate_email", "")).strip().lower() == norm_email:
                    target_uid = s.get("candidate_uid")
                    break

        llm_helper = getattr(self.screening_agent, "llm_helper", None) if self.use_llm else None
        parsed = self.communication_agent.parse_candidate_reply(subject, body, llm_helper=llm_helper)
        intent = parsed["intent"]

        if intent == "confirm":
            for s in scheduled:
                if not target_uid or s.get("candidate_uid") == target_uid:
                    s["status"] = "confirmed"
                    s["candidate_reply_note"] = parsed["summary"]
            if scheduled:
                state["scheduled_interviews"] = {"status": "complete", "scheduled_interviews": scheduled}
                db.save_interview_slots(run_id, state.get("session_id"), scheduled, confirmation_status="confirmed")
            state["slot_confirmed"] = True
            state.setdefault("audit_events", []).append({
                "stage": "communication",
                "event_type": "candidate_reply_confirmed",
                "candidate_uid": target_uid,
                "details": {"email": candidate_email, **parsed},
            })
        elif intent == "reschedule":
            for s in scheduled:
                if not target_uid or s.get("candidate_uid") == target_uid:
                    s["status"] = "reschedule_requested"
                    if parsed.get("proposed_date"):
                        s["interview_date"] = str(parsed["proposed_date"])
                    if parsed.get("proposed_time"):
                        s["interview_time"] = str(parsed["proposed_time"])
                    s["candidate_reply_note"] = parsed["summary"]
            state["scheduled_interviews"] = {"status": "reschedule_requested", "scheduled_interviews": scheduled}
            if scheduled:
                db.save_interview_slots(run_id, state.get("session_id"), scheduled, confirmation_status="proposed")
            state["slot_confirmed"] = False
            state["slot_confirmation_action"] = "request_new_availability"
            state["status"] = "awaiting_slot_confirmation"
            state["current_step"] = "request_new_availability"
            state["requires_frontend_action"] = True
            state["frontend_action"] = {
                "type": "request_new_availability",
                "title": "Candidate Requested New Availability",
                "message": parsed["summary"],
                "proposed_slots": scheduled,
            }
            state.setdefault("audit_events", []).append({
                "stage": "scheduling",
                "event_type": "candidate_reply_reschedule_requested",
                "candidate_uid": target_uid,
                "details": {"email": candidate_email, **parsed},
            })
        else:  # decline
            existing_decisions = dict(state.get("recruiter_decisions") or {})
            if target_uid:
                existing_decisions[target_uid] = {
                    "decision": "REJECT",
                    "notes": f"Candidate declined via email: {parsed['summary']}",
                    "reviewer": "candidate_reply",
                }
                for rc in ranked:
                    if rc.get("candidate_uid") == target_uid:
                        rc["recruiter_decision"] = "REJECT"
                        rc["decision_notes"] = existing_decisions[target_uid]["notes"]
            state["recruiter_decisions"] = existing_decisions
            state["scheduled_interviews"] = {
                "status": "updated",
                "scheduled_interviews": [s for s in scheduled if s.get("candidate_uid") != target_uid],
            }
            state.setdefault("audit_events", []).append({
                "stage": "communication",
                "event_type": "candidate_reply_declined",
                "candidate_uid": target_uid,
                "details": {"email": candidate_email, **parsed},
            })

        await self._node_persist_dashboard(state)
        return {
            "run_id": run_id,
            "candidate_uid": target_uid,
            "parsed_reply": parsed,
            "status": state.get("status"),
            "current_step": state.get("current_step"),
            "scheduled_interviews": state.get("scheduled_interviews", {}),
            "state": state,
        }

    async def poll_and_process_candidate_replies(self, run_id: str) -> Dict[str, Any]:
        """Poll configured IMAP inbox for unseen candidate replies matching this workflow run."""
        record = db.get_workflow_run(run_id)
        if not record:
            raise KeyError(f"Workflow run {run_id} not found")
        state = record["state"]
        pii_vault = state.get("pii_vault") or {}
        scheduled = state.get("scheduled_interviews", {}).get("scheduled_interviews", [])
        expected = [
            *(str(v.get("email", "")) for v in pii_vault.values()),
            *(str(s.get("candidate_email", "")) for s in scheduled),
        ]
        poll_res = await self.communication_agent.poll_imap_replies(expected_emails=expected)
        processed = []
        for msg in poll_res.get("replies", []):
            res = await self.process_candidate_reply(
                run_id=run_id,
                candidate_email=msg["sender_email"],
                subject=msg["subject"],
                body=msg["body"],
            )
            processed.append({
                "candidate_uid": res.get("candidate_uid"),
                "parsed_reply": res.get("parsed_reply"),
                "status": res.get("status"),
            })
        return {
            "configured": poll_res.get("configured", False),
            "error": poll_res.get("error"),
            "reason": poll_res.get("reason"),
            "processed_count": len(processed),
            "processed": processed,
        }

    # ================================================================
    # LEGACY / COMPATIBILITY HELPERS
    # ================================================================

    def _extract_resumes_from_zip(self) -> List[str]:
        """Extract resumes from uploaded zip file."""
        zip_path = "data/resumes.zip"
        extract_path = "data/resumes_extracted"

        if not os.path.exists(zip_path):
            if os.path.exists("resumes.zip"):
                zip_path = "resumes.zip"
            else:
                raise FileNotFoundError("No resume zip file found")

        os.makedirs(extract_path, exist_ok=True)
        resume_files = []
        with zipfile.ZipFile(zip_path, "r") as zip_ref:
            zip_ref.extractall(extract_path)

        for root, _, files in os.walk(extract_path):
            for file in files:
                if file.lower().endswith((".pdf", ".docx", ".txt")):
                    resume_files.append(os.path.join(root, file))

        return resume_files

    async def run_recruitment_pipeline(self) -> Dict[str, Any]:
        """Legacy entry point: runs full pipeline automatically when invoked directly."""
        resume_paths = self._extract_resumes_from_zip()
        jd_text = self.workflow_config.jd_text or ""
        if not jd_text and os.path.exists("job_description.txt"):
            with open("job_description.txt", "r", encoding="utf-8") as f:
                jd_text = f.read()

        cfg = dict(self.workflow_config.config or {})
        cfg.setdefault("auto_approve_all", True)
        cfg.setdefault("auto_confirm_slots", True)

        return await self.start_workflow(
            user_id=1,
            session_name="CLI Pipeline Run",
            job_description=jd_text,
            resume_paths=resume_paths,
            workflow_config=cfg,
        )

    async def continue_scheduling_with_new_calendar(self, new_calendar_url: str) -> Dict[str, Any]:
        """Legacy helper for rescheduling with a new calendar URL."""
        interview_mode = self.workflow_config.config.get("interview_mode", "online")
        result = await self.scheduling_agent.update_calendar_and_continue(
            new_calendar_url=new_calendar_url,
            interview_mode=interview_mode,
        )
        if result.get("status") == "complete" and result.get("scheduled_interviews"):
            comm = await self.communication_agent.send_interview_confirmation(
                scheduled_interviews=result["scheduled_interviews"],
                interview_mode=interview_mode,
                location=self.workflow_config.config.get("location", ""),
                company_name=self.workflow_config.config.get("company_name", "Our Company"),
                panel_members=self.workflow_config.config.get("panel_members", "Interview Panel"),
                job_title=self.workflow_config.config.get("job_title", "Position"),
            )
            result["communication_results"] = comm
        return result
