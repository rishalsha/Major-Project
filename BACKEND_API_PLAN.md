# HireIQ Backend Architecture & Frontend Integration Contract

This document defines the upgraded HireIQ backend implementing the Phase-1 Final two-stage LangGraph workflow (Workflow 1/2: Parallel Preparation & Evaluation; Workflow 2/2: Decisions, Human Review, Scheduling Loop, Communication & SQLite Dashboard Persistence) exposed via FastAPI for a decoupled frontend.

---

## 1. Workflow Architecture Mapping

### Workflow 1/2: Parallel Preparation and Evaluation
1. **START (`POST /api/workflows/run`)** -> receives Job Description + Resume files (`.zip` or multiple `.pdf`/`.docx`/`.txt`) + workflow preferences.
2. **LangGraph Orchestrator (`init_state`)** -> initializes `RecruitmentState`, creates a `session_id` and `run_id`, and fans out to 3 parallel branches:
   - **Branch 1 (`jd_analysis`) — `1. JD Analysis Agent`**: extracts requirements, must-have/nice-to-have skills, evaluation criteria, explicit scoring weights (`skills`, `experience`, `education`, `verification`), and workflow routing flags (`is_technical`, `needs_background_verification`, `has_interview`, `just_ranking`).
   - **Branch 2 (`resume_parsing` -> `anonymization`)**:
     - Parses resumes into structured sections (`skills`, `education`, `experience`, `projects`, `certifications`).
     - Assigns deterministic anonymized IDs (`CAND-001`, `CAND-002`, ...) and isolates PII (`name`, `email`, `phone`, `location`, `urls`) into `pii_vault` keyed by `candidate_uid`.
     - Produces scrubbed, PII-masked resume text and structured profiles for unbiased evaluation.
   - **Branch 3 (`input_validation`)**:
     - Checks file existence, readability, allowed types (`.pdf`, `.docx`, `.txt`), non-empty extracted text, and detects duplicates (SHA-256 hash + normalized text fingerprint).
     - Separates valid files from rejected/duplicate entries and extracts permitted verification source URLs (GitHub, LinkedIn, portfolio).
3. **`sync_join`** -> LangGraph fan-in node synchronizing JD criteria/weights, anonymized resumes, and validation results (plus permitted sources).
4. **`screening` — `2. Resume Screening Agent`**:
   - Evaluates **anonymized** resumes against JD criteria.
   - Extracts explicit **evidence snippets**, `confidence_score` (`0.0–1.0`), and `missing_evidence` flags.
5. **Decision (`verification_needed?`)**:
   - Evaluates **per candidate** via `_partition_bg_candidates`: candidates with permitted external profile links route via `YES` to `background_verification`, while candidates without external links route simultaneously via `NO` directly to `ranking` (`background_results.verification_routing` records exact `yes_count` and `no_count`).
6. **`background_verification` — `3. Background Verification Agent`**:
   - Verifies relevant claims for the `with_links` subset against permitted sources (GitHub API repositories/languages/activity vs resume claims, LinkedIn/portfolio presence) using `candidate_uid` lookup, emitting granular SSE events without dropping bypassed candidates from ranking.
7. **`ranking` — `4. Candidate Ranking Agent`**:
   - Computes weighted scores using dynamic weights from `1. JD Analysis Agent`.
   - Produces structured per-criterion **explanations**, evidence citations, and confidence scores.
8. **`fairness_audit` — Fairness Audit Node**:
   - Runs **counterfactual perturbation tests** (measures score delta when proxy/demographic cues are altered or absent), **scoring consistency checks** (weighted formula verification, rank monotonicity, PII leak check), and computes `bias_flags`, `low_confidence`, and `missing_evidence` flags.
9. **Decision (`quality_fairness_gate`)**:
   - `PASS`: Clean audit, sufficient confidence & evidence -> routes directly to `human_review`.
   - `FLAG / LOW CONFIDENCE`: Bias flag, counterfactual variance > threshold, low confidence, or missing evidence -> routes through `manual_review_queue` first, then `human_review`.

### Workflow 2/2: Decisions, Human Review, and Completion
10. **`manual_review_queue`** -> Persists flagged/low-confidence/missing-evidence candidates to SQLite `manual_review_queue` for prioritized inspection.
11. **`human_review` — Human Recruiter Review (HITL Pause)**:
    - Workflow pauses cleanly in state `awaiting_review` (persisted in SQLite `workflow_runs`).
    - Frontend fetches scores, evidence, explanations, and audit flags, and submits per-candidate decisions (`APPROVE INTERVIEW`, `REJECT`, `HOLD`).
12. **Decision (`recruiter_decision`)**:
    - `APPROVE INTERVIEW` candidates proceed to `scheduling`.
    - `REJECT / HOLD` candidates skip scheduling and route to `communication` (to send status emails if enabled, or record hold/reject status).
13. **`scheduling` — `5. Interview Scheduling Agent`**:
    - Checks iCal / availability slots and proposes interview slots ranked by candidate priority.
14. **Decision (`slot_confirmed?`)**:
    - Proposed slots enter confirmation check (`awaiting_slot_confirmation` unless `auto_confirm_slots=true` and all approved candidates received valid slots).
    - `NO` -> `request_new_availability` (pauses for recruiter/candidate to supply a new calendar URL, custom slots, or return to recruiter, looping back to `scheduling`).
    - `YES` -> proceeds to `communication`.
15. **`communication` — `6. Communication Agent`**:
    - Dispatches approved interview invitations and optional rejection/hold status notifications (supports `test_mode` dry-run and real SMTP).
16. **`persist_results` -> SQLite + Dashboard**:
    - Saves final scores, rankings, explanations, decisions, interview slots, communication statuses, and immutable `audit_logs` to `recruitment.db`.

---

## 2. REST API Endpoints (FastAPI)

Base URL: `http://localhost:8000/api` (CORS enabled for local frontend origins).

### Health & Auth
- `GET /api/health` — Service & LLM configuration check.
- `POST /api/auth/register` — `{ username, email, company_name, password }`
- `POST /api/auth/login` — `{ username, password }` -> `{ access_token, token_type, user }`
- `GET /api/auth/me` — Returns authenticated user profile (`Authorization: Bearer <token>`).

### JD Analysis & Configuration
- `POST /api/jd/extract` — `{ job_description }` -> structured JD details, criteria, weights, and workflow flags.
- `POST /api/jd/confirm` — `{ confirmed_data, is_just_ranking, needs_scheduling }` -> normalized workflow configuration.
- `POST /api/jd/parse-file` — Multipart JD upload (`.pdf`, `.docx`, `.txt`, `.md`, etc.) -> extracted `job_title`, `department`, `work_location`, `description`, and `jd_analysis`.

### Workflow Execution, Human-in-the-Loop & Replies
- `POST /api/workflows/start` — Multipart form that initializes `run_id`, starts `phase1_graph` asynchronously in the background, and returns immediately for live SSE tracking.
- `POST /api/workflows/run` — Multipart form (`session_name`, `job_description`, `ical_url`, `interview_mode`, `company_name`, `location`, `panel_members`, `run_background`, `run_scheduling`, `auto_confirm_slots`, `files` or `resumes_zip`). Starts Workflow 1/2 and pauses at Human Review (or completes if no candidates). Returns `{ run_id, session_id, status, current_node, summary }`.
- `GET /api/workflows/{run_id}` — Full current workflow state (JD analysis, validation report, anonymized candidates, screening evidence, background checks, rankings + explanations, fairness audit, review queue, scheduled slots, communication results).
- `GET /api/workflows/{run_id}/events` — Server-Sent Events (SSE) stream of node transitions, intra-node per-candidate progress (`candidate_screened`, `candidate_ranked`, `candidate_verification_completed`), and scraping telemetry.
- `GET /api/workflows/{run_id}/review-queue` — Flagged/low-confidence candidates + all ranked candidates ready for recruiter review.
- `POST /api/workflows/{run_id}/manual-review-decision` — Resolve fairness-flagged `manual_review_queue` entries (promoting approved candidates to human review or rejecting them).
- `POST /api/workflows/{run_id}/review-decision` — `{ decisions: [{ candidate_uid, decision: "APPROVE INTERVIEW" | "REJECT" | "HOLD", notes?, subject?, body? }], reviewer?, incremental?, auto_confirm_slots? }`. Resumes Workflow 2/2 into Scheduling / Communication.
- `GET /api/workflows/{run_id}/slots` — Proposed interview slots and unscheduled/conflict details.
- `POST /api/workflows/{run_id}/confirm-slots` — `{ action: "confirm" | "request_new_availability" | "return_to_recruiter", confirmed_candidate_uids?, new_ical_url?, manual_slots? }`. Confirms slots to proceed to Communication, or loops back to Scheduling / Review.
- `POST /api/workflows/{run_id}/inbound-reply` — Process a candidate email reply (`{ candidate_email, subject, body, candidate_uid? }`) for slot confirmation/rescheduling.
- `POST /api/workflows/{run_id}/poll-replies` — Poll configured IMAP inbox for candidate interview replies.

### Dashboard, Audit Logs, Sample Data & Runtime Settings
- `GET /api/dashboard/bootstrap` — Initial workspace bootstrap payload (sessions, active candidates, runs, audit logs).
- `GET /api/dashboard/sessions` — List user's recruitment sessions (supports `?search=` and `?limit=`).
- `GET /api/dashboard/sessions/{session_id}` — Full session dashboard payload (candidates, scores, explanations, audit flags, decisions, schedule).
- `GET /api/dashboard/sessions/{session_id}/audit-logs` — Chronological audit log entries for compliance & explainability.
- `GET /api/dashboard/sessions/{session_id}/export.csv` — Downloadable CSV report.
- `DELETE /api/dashboard/sessions/{session_id}` — Delete a recruitment session and its cascading records.
- `GET /api/sample-data` & `GET /api/sample-data/files/{filename}` — Built-in sample JD/resume manifest & file download.
- `GET /api/settings/smtp`, `POST /api/settings/smtp`, `POST /api/settings/smtp/test` — Inspect, update, and send test emails via `config/smtp_config.json`.
- `GET /api/settings/calendar`, `POST /api/settings/calendar` — Inspect and update `config/calendar_config.json` (iCal URL, Google Calendar ID/credentials, timezone, slot duration, buffers, work hours).
