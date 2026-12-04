# HireIQ — Autonomous Multi-Agent Recruitment Platform

**HireIQ** is an end-to-end, fairness-audited AI recruitment platform built with **LangGraph**, **FastAPI**, **Google Gemini**, **SQLite**, and a **React + TypeScript + Vite** studio UI.

It implements a two-phase stateful orchestration pipeline with parallel preparation, identity anonymization, live web scraping verification, counterfactual fairness auditing, and Human-in-the-Loop (HITL) recruiter review.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["START: Recruiter UI"] --> Orch["LangGraph Orchestrator"]
    Orch --> JD["1. JD Analysis Agent"]
    Orch --> Parse["Resume Parsing"] --> Anon["Anonymization"]
    Orch --> Val["Input Validation"]
    JD --> Sync["SYNC / JOIN"]
    Anon --> Sync
    Val --> Sync
    Sync --> Screen["2. Resume Screening Agent (Concurrent)"]
    Sync -. "Permitted links / Technical role" .-> BG["3. Background Verification Agent (GitHub + Web Scraping)"]
    Screen --> Rank["4. Candidate Ranking Agent (Concurrent)"]
    BG --> Rank
    Rank --> Fair["Fairness Audit"]
    Fair --> QGate{"Quality / Fairness Gate"}
    QGate -- "FLAG / LOW CONFIDENCE" --> Queue["Manual Review Queue"] --> Human["Human Recruiter Review"]
    QGate -- PASS --> Human
    Human --> RDec{"Recruiter Decision"}
    RDec -- "APPROVE INTERVIEW" --> Sched["5. Interview Scheduling Agent"]
    Sched --> SConf{"Slot Confirmed?"}
    SConf -- NO --> ReqAvail["Request New Availability"] --> Sched
    SConf -- YES --> Comm["6. Communication Agent"]
    RDec -- "REJECT / HOLD" --> Comm
    Comm --> DB[("SQLite: Scores, Decisions, Audit Logs")]
    DB --> Dash["Dashboard & Audit UI"]
```

### Key Capabilities
- **Parallel Preparation & Evaluation**: Runs JD analysis, resume parsing + PII anonymization (`CAND-XXX` masking with isolated `pii_vault`), and file validation/deduplication concurrently into `SYNC / JOIN`, then fans out concurrently into per-candidate **Resume Screening** (`screen_anonymized_candidates_async`) ∥ per-source/per-candidate **Background Verification** before joining at concurrent **Candidate Ranking** (`rank_candidates_async`).
- **AI Job Description File Extraction & Universal Text Support**: Upload `.pdf`, `.docx`, `.txt`, `.md`, `.csv`, `.json`, `.yaml`, `.html`, `.rtf`, or `.zip` files for resumes or upload JDs via `POST /api/jd/parse-file` to auto-fill Title, Department, Location, and Description.
- **Evidence-Backed Semantic Screening**: Evaluates anonymized resumes against JD criteria with supporting resume quotes, confidence scores, and missing-evidence detection.
- **Live Background Verification & Scraping**: Concurrently scrapes linked **GitHub** profiles (REST API + HTML fallback), **Portfolio/Developer websites** (`lxml.html`), and **LinkedIn** URLs, streaming real-time SSE node and edge propagation events (`applyLiveWorkflowEvent`).
- **Fairness Audit, Auto-Popup Review & Quality Gate**: Checks counterfactual perturbation stability, weighted scoring consistency, rank monotonicity, and PII leak prevention, opening a Manual / Human Recruiter Review popup automatically (and on node click) when review is required.
- **Batch Multi-Candidate Shortlisting & Concurrent Communication**: Select multiple candidates with `✓` / `✗` (unticked pending candidates default to rejected), click **Proceed** to trigger parallel iCal interview scheduling and concurrent invite + rejection email dispatch (`CommunicationAgent`), and inspect results in SQLite & Dashboard.
- **Mandatory Authentication Gate**: Blocks workspace access until signed in (`AuthModal required`), backed by `bcrypt` passwords and HMAC-signed Bearer tokens.
- **Full Auditability in SQLite**: Persists workflow runs, candidates, evidence, explanations, fairness flags, manual review queue resolutions, interview slots, and immutable `audit_logs`.

---

## Tech Stack

- **Backend & Orchestration**: Python 3.14, FastAPI, Uvicorn, LangGraph, Pydantic
- **LLM & Scraping**: Google Gemini (`gemini-2.5-flash` via native REST helper), `requests`, `lxml`
- **Database & Auth**: SQLite3 (`recruitment.db`), `bcrypt`, HMAC-signed Bearer tokens
- **Document & Calendar Parsing**: `pdfplumber`, `PyPDF2`, `python-docx`, `icalendar`, `pytz`
- **Frontend Studio**: React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`

---

## Project Structure

```text
HireIQ/
├── api/
│   └── server.py                    # FastAPI REST + SSE API for the frontend
├── config/
│   ├── calendar_config.json         # Working hours, timezone, slot duration, buffers
│   ├── email_templates.json         # Invitation, rejection, and hold email templates
│   ├── smtp_config.json             # SMTP settings (overrideable via .env)
│   └── workflow_config.py           # WorkflowConfig dataclass & enums
├── frontend/
│   ├── src/
│   │   ├── api/                     # Typed REST/SSE client & backend-to-UI mappers
│   │   ├── components/              # Dashboard, Jobs, WorkflowGraph, Candidates, Audit, Modals, BatchDecisionModal
│   │   ├── engine/                  # SVG workflow graph layout, live SSE propagation & unit tests
│   │   └── types/                   # TypeScript domain contracts
│   ├── package.json
│   └── vite.config.ts               # Dev server + /api proxy to FastAPI
├── src/
│   ├── agents/
│   │   ├── input_validator.py       # File readability, type checks, SHA-256 deduplication
│   │   ├── resume_parser_anonymizer.py # Structured extraction + PII masking + vault
│   │   ├── resume_screener.py       # Anonymized semantic matching + evidence extraction
│   │   ├── background_analyzer.py   # GitHub API + HTML/portfolio/LinkedIn scraper + live events
│   │   ├── candidate_ranker.py      # Weighted scoring + structured explanations
│   │   ├── fairness_auditor.py      # Counterfactual, consistency & PII leak audit
│   │   ├── calendar_scheduling_agent.py # iCal availability & rank-prioritized slots
│   │   └── communication_agent.py   # SMTP / test-mode invitation & status notifications
│   └── utils/
│       ├── file_parser.py           # PDF, DOCX, DOC, ZIP & plain text (.txt/.md/.csv/.json/.html/...) extraction
│       ├── jd_analyzer.py           # Semantic JD parser, weights & routing signals
│       ├── link_extractor.py        # Shared GitHub/LinkedIn/portfolio URL extractor
│       └── llm_helper.py            # Gemini REST wrapper with retries & .env resolution
├── tests/
│   └── test_hireiq_backend.py       # Pytest suite covering agents, LangGraph, SSE & API
├── database.py                      # SQLite schema, migrations, audit logs & CRUD
├── orchestration.py                 # Two-phase LangGraph orchestrator + SSE pub/sub
├── clear_db.sh                      # Clear SQLite workflow data (--all to also reset users)
├── start.sh                         # Single-command launcher for backend + frontend
├── BACKEND_API_PLAN.md              # Detailed REST/SSE API contract
└── PROJECT_DOCUMENTATION.md         # Deep-dive system architecture reference
```

---

## Quick Start

### 1. Prerequisites
- Python 3.10+ (`.venv` in `HireIQ/.venv`)
- Node.js 18+ & npm

### 2. Environment Configuration
Create `HireIQ/.env`:
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash

# Optional GitHub token for higher GitHub API rate limits during scraping
# GITHUB_TOKEN=ghp_...

# Optional SMTP overrides for sending real emails (defaults to config/smtp_config.json)
# SMTP_SERVER=smtp.gmail.com
# SMTP_PORT=587
# SMTP_USERNAME=your_email@gmail.com
# SMTP_PASSWORD=your_app_password
# SMTP_SENDER_EMAIL=your_email@gmail.com
# SMTP_TEST_MODE=false
```

### 3. Install Dependencies
```bash
# Python backend
python -m venv .venv
.venv/bin/pip install -r requirements.txt

# React frontend
cd frontend && npm install
```

### 4. Launch Backend & Frontend Together
```bash
./start.sh
```
- **Frontend UI:** `http://localhost:3000` (sign-in required; default seeded login `admin` / `admin123` or register an account)
- **FastAPI Docs:** `http://127.0.0.1:8000/docs` (automatically selects `8001` if `8000` is occupied and updates the Vite proxy)
- **Launch Flow:** In **New Hiring Workflow**, fill or upload a JD file, click **Proceed to Workflow**, then click the **START: Recruiter UI** node on the graph canvas (a hint appears after 3 seconds if unclicked) to watch live SSE propagation.
- **Clear DB Utility:** `./clear_db.sh` resets workflow runs, sessions, candidates, review items, slots, and audit logs (`./clear_db.sh --all` also resets `users`).

---

## Sample Test Batches

Two ready-to-run batches (each containing a JD, 10 resumes spanning Strong → Good → Moderate → Low → Disqualified match levels, and a `.zip` archive) can be generated or tested from `sample_data/`:
- `sample_data/batch_1_ai_backend/` — *Senior Python & AI Backend Engineer*
- `sample_data/batch_2_product_manager/` — *Product Manager - B2B SaaS Growth & Analytics*

---

## Running Tests & Checks

```bash
# Backend pytest suite (13 tests covering agents, concurrency, JD parsing & batch review)
.venv/bin/pytest -v tests/test_hireiq_backend.py

# Frontend TypeScript check, production build & workflow engine tests (6 tests)
cd frontend
npm run lint
npm run build
npx tsx --test src/engine/workflowEngine.test.ts
```

For full endpoint specifications, see [BACKEND_API_PLAN.md](BACKEND_API_PLAN.md) and [PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md).
