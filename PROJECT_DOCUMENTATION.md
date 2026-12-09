# HireIQ - Comprehensive System Architecture & Developer Guide

## 1. Executive Summary & Purpose
**HireIQ** ("Smart Hiring, Zero Effort") is a multi-agent AI recruitment platform powered by **LangGraph**, **FastAPI**, **React + Vite**, **SQLite**, and **Google Gemini / Local Ollama**. It executes a two-phase recruitment workflow:
1. **Workflow 1/2 — Parallel Preparation & Split Evaluation**:
   - Concurrent execution of JD Analysis, Resume Parsing + PII Anonymization, and Input Validation / Deduplication.
   - Barrier synchronization (`sync_join`), per-resume split routing via `_partition_bg_candidates` across concurrent per-candidate screening (`screen_anonymized_candidates_async`, emitting `candidate_screened`) ∥ selective background verification (`YES` only for resumes with permitted external URLs, `NO` direct bypass for resumes without links), dynamic weighted ranking (`rank_candidates_async`, emitting `candidate_ranked`) with explanations, counterfactual fairness auditing (with `passed_count` and `flagged_count`), and dual-branch Quality/Fairness Gate visibility (`PASS` + `FLAG / LOW CONFIDENCE`).
2. **Workflow 2/2 — Decisions, Human Review, Scheduling & Completion**:
   - Manual Review Queue resolution (`POST /api/workflows/{run_id}/manual-review-decision`) and Human-in-the-Loop (`awaiting_review`) pause/resume via FastAPI with auto-popup modal (`BatchDecisionModal`) and interactive node inspection (`NodeDetailsModal`).
   - Batch & incremental recruiter decisions (`APPROVE INTERVIEW`, `REJECT`, `HOLD`) using Tick (`✓`) / Cross (`✗`) multi-selection + Proceed dispatch, routing into parallel rank-prioritized iCal/Google Calendar scheduling, slot confirmation & candidate reply loop (`SlotConfirmationModal`, `/inbound-reply`, `/poll-replies`), and concurrent SMTP/test-mode invitation + rejection email dispatch (`CommunicationAgent`), persisted cleanly to SQLite.

---

## 2. Directory & File Sitemap

```text
HireIQ/
├── api/
│   └── server.py                       # FastAPI server (Auth, JD extract/parse-file, Workflows, SSE, Replies, Settings, Dashboard, Sample Data)
├── config/
│   ├── workflow_config.py              # Dataclasses & enums for workflow pipeline configuration
│   ├── email_templates.json            # Templates for online, in-person, rejected, and hold emails
│   ├── calendar_config.json            # iCal scheduling preferences (timezone, duration, buffer, work hours)
│   └── smtp_config.json                # SMTP configuration (overridden by .env if provided)
├── frontend/                           # React 19 + TypeScript + Vite + Tailwind v4 Studio UI
│   ├── src/api/                        # REST + EventSource SSE client & schema mappers
│   ├── src/components/                 # Dashboard, Jobs, WorkflowGraph, Candidates, AuditLog, BatchDecisionModal, NodeDetailsModal, SlotConfirmationModal
│   └── src/engine/                     # Unified 22-node SVG layout, dual-branch split visibility, edge counts & live SSE reducer
├── src/
│   ├── agents/
│   │   ├── input_validator.py          # File readability, extension, size & SHA-256/text dedup
│   │   ├── resume_parser_anonymizer.py # Structured parsing, CAND-XXX masking & isolated pii_vault
│   │   ├── resume_screener.py          # Concurrent async anonymized semantic matching + evidence extraction
│   │   ├── background_analyzer.py      # Concurrent GitHub API + HTML/portfolio/LinkedIn scraper + live callbacks
│   │   ├── candidate_ranker.py         # Concurrent weighted semantic ranking + structured explanations
│   │   ├── fairness_auditor.py         # Counterfactual perturbation, score consistency & bias flags
│   │   ├── calendar_scheduling_agent.py# iCal calendar slot parsing & rank-based allocation
│   │   └── communication_agent.py      # Concurrent SMTP invitation & rejection/hold notifications
│   └── utils/
│       ├── file_parser.py              # PDF, DOCX, DOC, ZIP & plain text (.txt/.md/.csv/.json/.html/...) utilities
│       ├── jd_analyzer.py              # Semantic LLM JD parser (with title/dept/location heuristic fallback), weights & router
│       ├── link_extractor.py           # Shared GitHub/LinkedIn/portfolio URL extractor
│       └── llm_helper.py               # Dual Gemini REST + local Ollama (`qwen2.5:7b`) client with retries & .env resolution
├── tests/
│   └── test_hireiq_backend.py          # Automated pytest suite (18 tests) for agents, split routing, concurrency, LangGraph & FastAPI
├── database.py                         # SQLite schema, migrations, bcrypt auth, audit logs & queries
├── orchestration.py                    # Two-phase LangGraph StateGraphs + SSE pub/sub
├── clear_db.sh                         # Clean SQLite workflow data reset utility (--all for full reset)
├── start.sh                            # Single-command launcher for FastAPI + Vite
├── app.py                              # Legacy Streamlit UI (retained for compatibility)
├── BACKEND_API_PLAN.md                 # REST + SSE API specification
└── requirements.txt                    # Python dependencies
```

---

## 3. SQLite Database Schema (`database.py`)

SQLite Database File: `recruitment.db` (overrideable via `HIREIQ_DB_PATH`).

1. **`users`**: `id`, `username`, `email`, `company_name`, `password_hash` (`bcrypt`), `role`, `created_at`.
2. **`recruitment_sessions`**: `id`, `user_id`, `session_name`, `job_description`, `job_title`, `resume_count`, `workflow_config` (JSON), `results_json` (JSON), `created_at`.
3. **`candidates`**: `id`, `session_id`, `candidate_name`, `email`, `phone`, `score`, `rank`, `interview_date`, `interview_time`, `status`, `candidate_uid`, `anonymized_profile_json`, `evidence_json`, `explanations_json`, `confidence_score`, `fairness_flags_json`, `review_status`, `recruiter_decision`, `decision_notes`, `slot_confirmed`.
4. **`workflow_runs`**: `run_id`, `session_id`, `user_id`, `status` (`running`, `awaiting_review`, `awaiting_slot_confirmation`, `completed`, `failed`), `current_node`, `state_json`, `created_at`, `updated_at`.
5. **`manual_review_queue`**: `id`, `run_id`, `session_id`, `candidate_uid`, `reason_flags`, `audit_summary`, `confidence_score`, `missing_evidence_json`, `resolved`, `resolved_by`, `resolution_decision`, `resolution_notes`, `created_at`, `resolved_at`.
6. **`audit_logs`**: `id`, `run_id`, `session_id`, `candidate_uid`, `stage`, `event_type`, `actor`, `details_json`, `created_at`.
7. **`interview_slots`**: `id`, `run_id`, `session_id`, `candidate_uid`, `candidate_name`, `interview_date`, `interview_time`, `duration_minutes`, `meeting_link`, `panel_name`, `slot_id`, `confirmation_status`, `created_at`, `updated_at`.

---

## 4. Two-Phase LangGraph Orchestration (`orchestration.py`)

### Workflow 1/2 (`phase1_graph`)
1. **`init_orchestrator`**: Initializes `RecruitmentState` and fans out concurrently to 3 parallel branches:
   - **`jd_analysis`**: Calls `SemanticJDAnalyzer.analyze_jd_for_pipeline()` to extract requirements, criteria, normalized `scoring_weights`, and routing flags.
   - **`parse_and_anonymize`**: Calls `ResumeParserAnonymizerAgent.parse_and_anonymize_batch()`, isolating PII in `pii_vault` keyed by `candidate_uid` (`CAND-001`, ...) and masking identity/URLs/pronouns in `anonymized_text`.
   - **`input_validation`**: Calls `InputValidationAgent.validate_files()` to check supported document/text extensions (`ResumeParser.SUPPORTED_EXTENSIONS`), readability, binary/content duplicates, and permitted external profile links.
2. **`sync_join` & `_route_after_sync_join`**: Joins all 3 preparation branches, filters parsed anonymized profiles to validated files, partitions candidates with `_partition_bg_candidates` into `with_links` (`YES`) vs `without_links` (`NO`), and fans out to `["screening", "background_verification"]` (only invoking background verification when `with_links` is non-empty).
3. **`screening`**: Calls `ResumeScreeningAgent.screen_anonymized_candidates_async()` with `on_progress` emitting real-time `candidate_screened` events, evaluating anonymized eligibility, `overall_score`, `confidence_score`, `evidence` quotes, and `missing_evidence`.
4. **`background_verification`**: Runs concurrently with screening for the `with_links` subset via `BackgroundVerifierLocalAgent.verify_anonymized_candidates()`, scraping GitHub, portfolio/developer URLs, and LinkedIn public metadata while streaming live SSE progress events and recording `verification_routing: {"yes_count", "no_count"}`. Resumes without external URLs bypass scraping directly into ranking.
5. **`ranking`**: Joins screening + verification and calls `CandidateRankingAgent.rank_candidates_async()` with `on_progress` emitting `candidate_ranked`, weighting scores from JD `scoring_weights` and keeping bypassed no-link candidates in full ranking.
6. **`fairness_audit`**: Calls `FairnessAuditAgent.audit()` (supporting LLM + deterministic checks) to run counterfactual stability checks, weighted score consistency verification, rank monotonicity, and PII leak detection, emitting `passed_count` and `flagged_count`.
7. **`_route_quality_fairness_gate`**: Routes flagged/low-confidence/missing-evidence items into **`manual_review_queue`** while clean items proceed to **`human_review_gate`** (`status = "awaiting_review"`). Both branches remain visible on the UI canvas when a batch splits.

### Workflow 2/2 (`phase2_graph`, Manual Review, Slots & Replies)
- **Manual Review Resolution (`/manual-review-decision`)**: Resolves flagged queue entries (`APPROVE FOR REVIEW` vs `REJECT`), promoting approved candidates to Human Recruiter Review before scheduling.
- **Batch Graph Mode (`incremental=False`)**: `submit_recruiter_decisions` runs `apply_recruiter_decisions` → `scheduling` (concurrently dispatching `REJECT` / `HOLD` notifications while scheduling approved slots via iCal/Google Calendar) → `slot_confirmation_check` (with availability retry loop via `submit_slot_confirmation` and `SlotConfirmationModal`) → `communication` → `persist_dashboard`.
- **UI Batch & Incremental Mode (`incremental=True`) & Reply Polling**: Supports staging multiple `APPROVE INTERVIEW` and `REJECT` decisions in a single call from **Ranked Applicants & Decisions**, confirms/reschedules interview slots (with `POST /inbound-reply` and `POST /poll-replies` IMAP parsing), and dispatches personalized emails (`CommunicationAgent`).

---

## 5. Execution & Verification

```bash
# Single command startup (FastAPI backend + Vite React UI)
./start.sh

# Backend automated tests (18 tests)
.venv/bin/pytest -v tests/test_hireiq_backend.py

# Frontend TypeScript check, build & workflow engine tests (7 tests)
cd frontend && npm run lint && npm run build && npx tsx --test src/engine/workflowEngine.test.ts
```
