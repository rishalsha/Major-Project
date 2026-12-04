# HireIQ - Comprehensive System Architecture & Developer Guide

## 1. Executive Summary & Purpose
**HireIQ** ("Smart Hiring, Zero Effort") is a multi-agent AI recruitment platform powered by **LangGraph**, **FastAPI**, **React + Vite**, **SQLite**, and **Google Gemini**. It executes a two-phase recruitment workflow:
1. **Workflow 1/2 — Parallel Preparation & Evaluation**:
   - Concurrent execution of JD Analysis, Resume Parsing + PII Anonymization, and Input Validation / Deduplication.
   - Barrier synchronization (`sync_join`), conditional parallel fan-out into concurrent per-candidate screening (`screen_anonymized_candidates_async`) ∥ concurrent per-source/per-candidate live web/GitHub background verification, dynamic weighted ranking (`rank_candidates_async`) with explanations, counterfactual fairness auditing, and a Quality/Fairness Gate (`PASS` vs `FLAG / LOW CONFIDENCE`).
2. **Workflow 2/2 — Decisions, Human Review & Completion**:
   - Manual Review Queue & Human-in-the-Loop (`awaiting_review`) pause/resume via FastAPI with auto-popup modal and node-click inspection.
   - Batch & incremental recruiter decisions (`APPROVE INTERVIEW`, `REJECT`, `HOLD`) using Tick (`✓`) / Cross (`✗`) multi-selection + Proceed dispatch, routing into parallel rank-prioritized iCal interview scheduling and concurrent SMTP/test-mode invitation + rejection email dispatch (`CommunicationAgent`), persisted cleanly to SQLite.

---

## 2. Directory & File Sitemap

```text
HireIQ/
├── api/
│   └── server.py                       # FastAPI server (Auth, JD extract/parse-file, Workflows, SSE, Dashboard, Sample Data)
├── config/
│   ├── workflow_config.py              # Dataclasses & enums for workflow pipeline configuration
│   ├── email_templates.json            # Templates for online, in-person, rejected, and hold emails
│   ├── calendar_config.json            # iCal scheduling preferences (timezone, duration, buffer, work hours)
│   └── smtp_config.json                # SMTP configuration (overridden by .env if provided)
├── frontend/                           # React 19 + TypeScript + Vite + Tailwind v4 Studio UI
│   ├── src/api/                        # REST + EventSource SSE client & schema mappers
│   ├── src/components/                 # Dashboard, Jobs, WorkflowGraph, Candidates, AuditLog, BatchDecisionModal, Modals
│   └── src/engine/                     # Unified 22-node SVG layout, live SSE flow reducer & unit tests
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
│       └── llm_helper.py               # Native Gemini REST client with retries & .env resolution
├── tests/
│   └── test_hireiq_backend.py          # Automated pytest suite (13 tests) for agents, concurrency, LangGraph & FastAPI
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
2. **`sync_join` & `_route_after_sync_join`**: Joins all 3 preparation branches, filters parsed anonymized profiles to validated files, and conditionally fans out concurrently to `["screening", "background_verification"]` (or `["screening"]` when background verification is skipped).
3. **`screening`**: Calls `ResumeScreeningAgent.screen_anonymized_candidates_async()` to concurrently evaluate anonymized eligibility, `overall_score`, `confidence_score`, `evidence` quotes, and `missing_evidence`.
4. **`background_verification`**: Runs concurrently with screening (starting from `validated_anonymized_candidates`) via `BackgroundVerifierLocalAgent.verify_anonymized_candidates()`, scraping GitHub, portfolio/developer URLs, and LinkedIn public metadata concurrently per candidate and per source while streaming live SSE progress events via `publish_live_event`.
5. **`ranking`**: Joins screening + verification and calls `CandidateRankingAgent.rank_candidates_async()` concurrently using JD `scoring_weights` and produces structured `explanations`.
6. **`fairness_audit`**: Calls `FairnessAuditAgent.audit()` to run counterfactual stability checks, weighted score consistency verification, rank monotonicity, and PII leak detection.
7. **`_route_quality_fairness_gate`**: Routes flagged/low-confidence/missing-evidence batches through **`manual_review_queue`** before pausing at **`human_review_gate`** (`status = "awaiting_review"`).

### Workflow 2/2 (`phase2_graph` & Batch/Incremental Review)
- **Batch Graph Mode (`incremental=False`)**: `submit_recruiter_decisions` runs `apply_recruiter_decisions` → `scheduling` (concurrently dispatching `REJECT` / `HOLD` notifications while scheduling approved slots) → `slot_confirmation_check` (with availability retry loop via `submit_slot_confirmation`) → `communication` → `persist_dashboard`.
- **UI Batch & Incremental Mode (`incremental=True`)**: Supports staging multiple `APPROVE INTERVIEW` and `REJECT` decisions in a single call from **Ranked Applicants & Decisions**, auto-scheduling conflict-free slots for all shortlisted candidates while concurrently sending personalized interview invitations and rejection status emails (`{candidate_name}`, `{interview_date}`, `{interview_time}`, `{meeting_link}`).

---

## 5. Execution & Verification

```bash
# Single command startup (FastAPI backend + Vite React UI)
./start.sh

# Backend automated tests
.venv/bin/pytest -v tests/test_hireiq_backend.py

# Frontend TypeScript check, build & workflow engine tests
cd frontend && npm run lint && npm run build && npx tsx --test src/engine/workflowEngine.test.ts
```
