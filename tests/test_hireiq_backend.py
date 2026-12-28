import asyncio
import json
import os
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import database as db
from api.server import app
from orchestration import RecruitmentOrchestrator
from src.agents.fairness_auditor import FairnessAuditAgent
from src.agents.input_validator import InputValidationAgent
from src.agents.resume_parser_anonymizer import ResumeParserAnonymizerAgent


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    db_file = tmp_path / "test_recruitment.db"
    monkeypatch.setenv("HIREIQ_DB_PATH", str(db_file))
    monkeypatch.setenv("HIREIQ_DISABLE_LLM", "1")
    monkeypatch.setattr(db, "DB_PATH", str(db_file))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.chdir(tmp_path)
    os.makedirs("config", exist_ok=True)
    with open("config/smtp_config.json", "w", encoding="utf-8") as f:
        json.dump({"test_mode": True, "sender_email": "test@hireiq.ai", "sender_name": "HireIQ"}, f)
    with open("config/calendar_config.json", "w", encoding="utf-8") as f:
        json.dump(
            {
                "timezone": "Asia/Kolkata",
                "interview_duration_minutes": 60,
                "buffer_minutes": 15,
                "work_hours_start": "09:00",
                "work_hours_end": "18:00",
                "work_days": [0, 1, 2, 3, 4],
            },
            f,
        )
    db.init_database()
    return tmp_path


def _write_sample_resumes(base_dir: Path):
    r1 = base_dir / "alice_resume.txt"
    r1.write_text(
        "Alice Johnson\n"
        "alice.johnson@example.com | +1 555-234-5678\n"
        "GitHub: https://github.com/alicej-dev\n"
        "LinkedIn: https://linkedin.com/in/alicej\n"
        "Summary: Senior Python Backend Engineer with 5 years experience building FastAPI, SQL, Docker, and LangGraph systems.\n"
        "Education: B.Tech in Computer Science\n",
        encoding="utf-8",
    )
    r2 = base_dir / "bob_resume.txt"
    r2.write_text(
        "Bob Smith\n"
        "bob.smith@example.com | 555-987-6543\n"
        "Summary: Junior Developer with 2 years experience in Python and SQL.\n"
        "Education: B.Sc in Information Technology\n",
        encoding="utf-8",
    )
    return r1, r2


def test_input_validation_detects_duplicates_and_bad_files(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    dup = isolated_env / "alice_copy.txt"
    dup.write_text(r1.read_text(encoding="utf-8"), encoding="utf-8")
    empty = isolated_env / "empty.txt"
    empty.write_text("", encoding="utf-8")
    bad_ext = isolated_env / "malware.exe"
    bad_ext.write_text("binary", encoding="utf-8")

    validator = InputValidationAgent()
    report = validator.validate_files([str(r1), str(r2), str(dup), str(empty), str(bad_ext)])

    assert report["summary"]["valid_count"] == 2
    assert report["summary"]["duplicate_count"] == 1
    assert report["summary"]["rejected_count"] == 2
    assert report["permitted_sources_by_file"][str(r1)]["github"] == "https://github.com/alicej-dev"


def test_resume_parsing_and_anonymization_masks_pii(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    agent = ResumeParserAnonymizerAgent()
    batch = agent.parse_and_anonymize_batch([str(r1), str(r2)])

    assert batch["summary"]["parsed_count"] == 2
    assert batch["summary"]["all_anonymized"] is True

    first = batch["parsed_candidates"][0]
    uid = first["candidate_uid"]
    assert uid.startswith("CAND-")
    assert "alice.johnson@example.com" not in first["anonymized_text"]
    assert "555-234-5678" not in first["anonymized_text"]
    assert "github.com/alicej-dev" not in first["anonymized_text"].lower()
    assert batch["pii_vault"][uid]["email"] == "alice.johnson@example.com"


def test_fairness_audit_flags_low_confidence_and_pii_leak():
    auditor = FairnessAuditAgent()
    ranking_results = {
        "ranking_report": {
            "ranked_candidates": [
                {
                    "candidate_uid": "CAND-001",
                    "name": "CAND-001",
                    "rank": 1,
                    "comprehensive_score": 7.9,
                    "semantic_scores": {"resume": 8.0, "skills_semantic": 8.0, "experience_semantic": 7.5, "verification": 0.0},
                    "evidence": [{"criterion": "Python", "quote": "5 years Python"}],
                    "missing_evidence": [],
                    "confidence_score": 0.9,
                },
                {
                    "candidate_uid": "CAND-002",
                    "name": "CAND-002",
                    "rank": 2,
                    "comprehensive_score": 5.5,
                    "semantic_scores": {"resume": 5.5, "skills_semantic": 5.5, "experience_semantic": 5.5, "verification": 0.0},
                    "evidence": [],
                    "missing_evidence": ["Docker"],
                    "confidence_score": 0.45,
                },
            ]
        }
    }
    anon = [
        {"candidate_uid": "CAND-001", "anonymized_text": "[CAND-001] Python FastAPI", "anonymization_verified": True},
        {"candidate_uid": "CAND-002", "anonymized_text": "Bob Smith bob@example.com", "anonymization_verified": False},
    ]
    report = auditor.audit(
        ranking_results=ranking_results,
        anonymized_candidates=anon,
        screening_results={"eligible_candidates": []},
        jd_analysis={"scoring_weights": {"resume": 0.3, "skills": 0.25, "experience": 0.15, "verification": 0.3}},
    )

    assert report["overall_gate"] == "FLAG / LOW CONFIDENCE"
    assert report["flagged_count"] == 1
    flagged = report["manual_review_items"][0]
    assert flagged["candidate_uid"] == "CAND-002"
    assert "pii_leak_detected" in flagged["reason_flags"]
    assert "low_confidence" in flagged["reason_flags"]
    assert "missing_evidence" in flagged["reason_flags"]


def test_langgraph_full_two_stage_hitl_and_slot_loop(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    jd = (
        "Job Title: Senior Python Backend Engineer\n"
        "Requirements: Python, FastAPI, SQL, Docker, Git\n"
        "Experience: 3+ years backend engineering\n"
    )

    orchestrator = RecruitmentOrchestrator(use_llm=False)

    # Mock GitHub & LinkedIn HTTP calls to keep tests deterministic and offline
    orchestrator.background_agent._fetch_github_profile_data = lambda username: {
        "repositories": 18,
        "followers": 12,
        "languages_used": ["Python", "SQL"],
    }
    orchestrator.background_agent._scrape_linkedin_profile = lambda url, skills: {
        "source_type": "linkedin",
        "url": url,
        "status": "auth_gated",
        "http_status": 999,
        "scraped_title": "",
        "matched_skills": [],
        "summary": "LinkedIn profile URL valid (mocked offline)",
    }

    async def _run():
        phase1_state = await orchestrator.start_workflow(
            user_id=1,
            session_name="Backend Test Hiring",
            job_description=jd,
            resume_paths=[str(r1), str(r2)],
            workflow_config={"run_background": True, "run_scheduling": True, "auto_confirm_slots": False},
        )
        assert phase1_state["status"] == "awaiting_review"
        ranked = phase1_state["ranking_results"]["ranking_report"]["ranked_candidates"]
        assert len(ranked) == 2

        run_id = phase1_state["run_id"]
        decisions = [
            {"candidate_uid": ranked[0]["candidate_uid"], "decision": "APPROVE INTERVIEW", "notes": "Top fit"},
            {"candidate_uid": ranked[1]["candidate_uid"], "decision": "HOLD", "notes": "Keep on reserve"},
        ]

        phase2_state = await orchestrator.submit_recruiter_decisions(run_id, decisions, reviewer="hr_lead")
        assert phase2_state["status"] == "awaiting_slot_confirmation"
        assert len(phase2_state["scheduled_interviews"]["scheduled_interviews"]) == 1

        # Exercise "Slot confirmed? NO -> Request new availability -> loop back to scheduling"
        retried_state = await orchestrator.submit_slot_confirmation(
            run_id,
            action="request_new_availability",
        )
        assert retried_state["status"] == "awaiting_slot_confirmation"

        # Now confirm slots -> Communication Agent -> SQLite
        final_state = await orchestrator.submit_slot_confirmation(run_id, action="confirm")
        assert final_state["status"] == "completed"
        assert final_state["communication_results"]["emails_sent"] == 2  # 1 interview invite + 1 hold status

        session_id = final_state["session_id"]
        details = db.get_session_details(session_id)
        assert details is not None
        assert len(details["candidates"]) == 2
        logs = db.get_audit_logs(session_id=session_id)
        assert len(logs) >= 5

    asyncio.run(_run())


def test_fastapi_endpoints_end_to_end(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    reg = client.post(
        "/api/auth/register",
        json={
            "username": "recruiter1",
            "email": "recruiter1@hireiq.ai",
            "company_name": "HireIQ Corp",
            "password": "securepassword",
        },
    )
    assert reg.status_code == 200
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    me_res = client.get("/api/auth/me", headers=headers)
    assert me_res.status_code == 200
    assert me_res.json()["user"]["username"] == "recruiter1"

    jd_res = client.post(
        "/api/jd/extract",
        headers=headers,
        json={"job_description": "Senior Python Engineer with FastAPI, SQL, Docker experience"},
    )
    assert jd_res.status_code == 200
    assert "scoring_weights" in jd_res.json()["jd_analysis"]

    with open(r1, "rb") as f1, open(r2, "rb") as f2:
        run_res = client.post(
            "/api/workflows/run",
            headers=headers,
            data={
                "session_name": "API End-to-End Batch",
                "job_description": "Senior Python Engineer with FastAPI, SQL, Docker",
                "run_background": "false",
                "run_scheduling": "true",
                "auto_confirm_slots": "false",
                "use_llm": "false",
            },
            files=[
                ("files", ("alice_resume.txt", f1, "text/plain")),
                ("files", ("bob_resume.txt", f2, "text/plain")),
            ],
        )
    assert run_res.status_code == 200
    run_payload = run_res.json()
    run_id = run_payload["run_id"]
    session_id = run_payload["session_id"]
    assert run_payload["status"] == "awaiting_review"

    queue_res = client.get(f"/api/workflows/{run_id}/review-queue", headers=headers)
    assert queue_res.status_code == 200
    ranked = queue_res.json()["ranked_candidates"]
    assert len(ranked) == 2

    dec_res = client.post(
        f"/api/workflows/{run_id}/review-decision",
        headers=headers,
        json={
            "decisions": [
                {"candidate_uid": ranked[0]["candidate_uid"], "decision": "APPROVE INTERVIEW", "notes": "Strong match"},
                {"candidate_uid": ranked[1]["candidate_uid"], "decision": "REJECT", "notes": "Not senior enough"},
            ]
        },
    )
    assert dec_res.status_code == 200
    assert dec_res.json()["status"] == "awaiting_slot_confirmation"

    slots_res = client.get(f"/api/workflows/{run_id}/slots", headers=headers)
    assert slots_res.status_code == 200
    assert len(slots_res.json()["slots"]) == 1

    confirm_res = client.post(
        f"/api/workflows/{run_id}/confirm-slots",
        headers=headers,
        json={"action": "confirm"},
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()["status"] == "completed"

    dash_list = client.get("/api/dashboard/sessions", headers=headers)
    assert dash_list.status_code == 200
    assert len(dash_list.json()["sessions"]) == 1

    dash_detail = client.get(f"/api/dashboard/sessions/{session_id}", headers=headers)
    assert dash_detail.status_code == 200
    assert len(dash_detail.json()["session"]["candidates"]) == 2
    assert len(dash_detail.json()["audit_logs"]) >= 4

    csv_res = client.get(f"/api/dashboard/sessions/{session_id}/export.csv", headers=headers)
    assert csv_res.status_code == 200
    assert "Alice Johnson" in csv_res.text


def test_incremental_decisions_custom_email_and_bootstrap(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    client = TestClient(app)

    reg = client.post(
        "/api/auth/register",
        json={
            "username": "recruiter_inc",
            "email": "recruiter_inc@hireiq.ai",
            "company_name": "HireIQ Corp",
            "password": "securepassword",
        },
    )
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    with open(r1, "rb") as f1, open(r2, "rb") as f2:
        run_res = client.post(
            "/api/workflows/run",
            headers=headers,
            data={
                "session_name": "Incremental Flow",
                "job_description": "Senior Python Engineer with FastAPI, SQL, Docker",
                "department": "Platform Engineering",
                "run_background": "false",
                "run_scheduling": "true",
                "use_llm": "false",
            },
            files=[
                ("files", ("alice_resume.txt", f1, "text/plain")),
                ("files", ("bob_resume.txt", f2, "text/plain")),
            ],
        )
    assert run_res.status_code == 200
    run_id = run_res.json()["run_id"]
    ranked = run_res.json()["state"]["ranking_results"]["ranking_report"]["ranked_candidates"]
    assert len(ranked) == 2

    # First candidate approved incrementally with custom slot & email subject/body
    inc1 = client.post(
        f"/api/workflows/{run_id}/review-decision",
        headers=headers,
        json={
            "incremental": True,
            "auto_confirm_slots": True,
            "decisions": [
                {
                    "candidate_uid": ranked[0]["candidate_uid"],
                    "decision": "APPROVE INTERVIEW",
                    "selected_slot": "2026-12-10 · 11:00 AM IST",
                    "subject": "Custom Invite Subject",
                    "body": "Custom Invite Body",
                }
            ],
        },
    )
    assert inc1.status_code == 200
    assert inc1.json()["status"] == "awaiting_review"

    # Second candidate rejected incrementally -> completes run
    inc2 = client.post(
        f"/api/workflows/{run_id}/review-decision",
        headers=headers,
        json={
            "incremental": True,
            "decisions": [
                {
                    "candidate_uid": ranked[1]["candidate_uid"],
                    "decision": "REJECT",
                    "subject": "Custom Rejection Subject",
                    "body": "Custom Rejection Body",
                }
            ],
        },
    )
    assert inc2.status_code == 200
    assert inc2.json()["status"] == "completed"

    boot = client.get("/api/dashboard/bootstrap", headers=headers)
    assert boot.status_code == 200
    boot_data = boot.json()
    assert len(boot_data["sessions"]) == 1
    assert boot_data["sessions"][0]["workflow_config"]["department"] == "Platform Engineering"
    subjects = {e["subject"] for e in boot_data["dispatched_emails"]}
    assert "Custom Invite Subject" in subjects
    assert "Custom Rejection Subject" in subjects


def test_background_scraping_github_portfolio_linkedin_and_live_progress(monkeypatch):
    from src.agents.background_analyzer import BackgroundVerifierLocalAgent

    class FakeResponse:
        def __init__(self, status_code=200, text="", json_data=None, url="https://example.com"):
            self.status_code = status_code
            self.ok = 200 <= status_code < 300
            self.text = text
            self._json = json_data
            self.url = url

        def json(self):
            return self._json

    def fake_requests_get(url, headers=None, timeout=10, allow_redirects=True):
        if "api.github.com/users/alicej-dev/repos" in url:
            return FakeResponse(200, json_data=[{"name": "hireiq-engine", "language": "Python", "stargazers_count": 14}])
        if "api.github.com/users/alicej-dev" in url:
            # Simulate API 403 rate limit to verify HTML scraping fallback works
            return FakeResponse(403, text="rate limit")
        if "github.com/alicej-dev" in url:
            html = """
            <html><body>
              <div class="p-note">Senior Backend Engineer building Python and FastAPI tools</div>
              <a href="/alicej-dev?tab=repositories"><span class="Counter">12</span></a>
              <a href="/alicej-dev?tab=followers"><span class="text-bold">24</span></a>
              <div class="pinned-item-list-item"><span class="repo">langgraph-orchestrator</span></div>
              <span itemprop="programmingLanguage">Python</span>
              <span itemprop="programmingLanguage">SQL</span>
            </body></html>
            """
            return FakeResponse(200, text=html, url=url)
        if "alicej.dev" in url:
            html = """
            <html>
              <head><title>Alice Johnson | Distributed Systems & Python</title>
              <meta name="description" content="FastAPI, Docker, and LangGraph portfolio" /></head>
              <body><h1>Projects</h1><p>Built production Python, FastAPI, Docker, and SQL pipelines.</p></body>
            </html>
            """
            return FakeResponse(200, text=html, url=url)
        if "linkedin.com" in url:
            return FakeResponse(999, text="Request denied", url="https://www.linkedin.com/authwall")
        return FakeResponse(404, text="not found", url=url)

    monkeypatch.setattr("src.agents.background_analyzer.requests.get", fake_requests_get)

    verifier = BackgroundVerifierLocalAgent()
    live_events = []
    screening_output = {
        "eligible_candidates": [
            {
                "candidate_uid": "CAND-001",
                "file": "/tmp/alice.txt",
                "skills_summary": {"skills": ["Python", "FastAPI", "Docker", "SQL"]},
            }
        ]
    }
    permitted = {
        "/tmp/alice.txt": {
            "github": "https://github.com/alicej-dev",
            "portfolio": "https://alicej.dev",
            "linkedin": "https://linkedin.com/in/alicej",
            "other_links": [],
            "has_permitted_sources": True,
        }
    }

    result = asyncio.run(
        verifier.verify_anonymized_candidates(
            screening_output=screening_output,
            permitted_sources_by_file=permitted,
            on_progress=lambda evt: live_events.append(evt),
        )
    )

    assert result["verified_count"] == 1
    details = result["verification_details_by_uid"]["CAND-001"]
    assert details["github_verified"] is True
    assert details["portfolio_verified"] is True
    assert details["linkedin_verified"] is True
    assert details["github_metrics"]["repositories"] == 12
    assert details["github_metrics"]["followers"] == 24
    assert "langgraph-orchestrator" in details["github_metrics"]["pinned_repos"]

    checks_by_type = {c["source_type"]: c for c in details["source_checks"]}
    assert checks_by_type["github"]["status"] == "scraped"
    assert checks_by_type["portfolio"]["status"] == "scraped"
    assert "Python" in checks_by_type["portfolio"]["matched_skills"]
    assert checks_by_type["linkedin"]["status"] == "auth_gated"

    event_types = [e["event_type"] for e in live_events]
    assert "candidate_verification_started" in event_types
    assert "scraping_source_started" in event_types
    assert "scraping_source_completed" in event_types
    assert "candidate_verification_completed" in event_types


def test_async_workflow_start_and_sse_live_events(isolated_env, monkeypatch):
    r1, _ = _write_sample_resumes(isolated_env)
    # Add a portfolio URL to r1
    r1.write_text(
        r1.read_text(encoding="utf-8") + "\nPortfolio: https://alicej.dev\n",
        encoding="utf-8",
    )

    class FakeResp:
        def __init__(self, status_code=200, text="", json_data=None, url="https://example.com"):
            self.status_code = status_code
            self.ok = 200 <= status_code < 300
            self.text = text
            self._json = json_data
            self.url = url

        def json(self):
            return self._json

    def fake_get(url, headers=None, timeout=10, allow_redirects=True):
        if "api.github.com/users/alicej-dev/repos" in url:
            return FakeResp(200, json_data=[{"name": "api", "language": "Python", "stargazers_count": 5}])
        if "api.github.com/users/alicej-dev" in url:
            return FakeResp(200, json_data={"public_repos": 9, "followers": 7, "bio": "Python dev"})
        if "github.com/alicej-dev" in url:
            return FakeResp(200, text="<html><title>alicej-dev</title></html>", url=url)
        if "alicej.dev" in url:
            return FakeResp(200, text="<html><title>Alice Portfolio</title><body>Python FastAPI SQL</body></html>", url=url)
        return FakeResp(999, text="authwall", url="https://www.linkedin.com/authwall")

    monkeypatch.setattr("src.agents.background_analyzer.requests.get", fake_get)

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "sse_user",
                "email": "sse@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        with open(r1, "rb") as f1:
            start_res = client.post(
                "/api/workflows/start",
                headers=headers,
                data={
                    "session_name": "Live Scrape SSE Test",
                    "job_description": "Non-technical operations coordinator",
                    "use_llm": "false",
                },
                files=[("files", ("alice_resume.txt", f1, "text/plain"))],
            )
        assert start_res.status_code == 200
        run_id = start_res.json()["run_id"]

        # Read SSE stream using ?token= query parameter (same way browser EventSource connects)
        with client.stream("GET", f"/api/workflows/{run_id}/events?token={token}") as stream:
            assert stream.status_code == 200
            body = "".join(stream.iter_text())

        assert "scraping_source_completed" in body
        assert "alicej.dev" in body
        assert "awaiting_review" in body


def test_sample_data_manifest_and_session_delete(isolated_env):
    r1, _ = _write_sample_resumes(isolated_env)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "sample_user",
                "email": "sample@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        sample_res = client.get("/api/sample-data", headers=headers)
        assert sample_res.status_code == 200
        sample_payload = sample_res.json()
        assert len(sample_payload["files"]) >= 1
        assert "Alex_Rivera_Resume.pdf" in {f["name"] for f in sample_payload["files"]}

        dl_res = client.get("/api/sample-data/files/Alex_Rivera_Resume.pdf", headers=headers)
        assert dl_res.status_code == 200
        assert len(dl_res.content) > 1000

        with open(r1, "rb") as f1:
            run_res = client.post(
                "/api/workflows/run",
                headers=headers,
                data={
                    "session_name": "Delete Test",
                    "job_description": "Python FastAPI engineer",
                    "run_background": "false",
                    "use_llm": "false",
                },
                files=[("files", ("alice_resume.txt", f1, "text/plain"))],
            )
        sid = run_res.json()["session_id"]
        del_res = client.delete(f"/api/dashboard/sessions/{sid}", headers=headers)
        assert del_res.status_code == 200
        assert del_res.json()["deleted"] is True


def test_parallel_agent_execution_and_overlap(isolated_env, monkeypatch):
    from src.agents.candidate_ranker import CandidateRankingAgent
    from src.agents.communication_agent import CommunicationAgent
    from src.agents.resume_screener import ResumeScreeningAgent

    # 1. ResumeScreeningAgent async concurrency overlaps across candidates & matches sync output
    screener = ResumeScreeningAgent(use_llm=False)
    sample_candidates = [
        {
            "candidate_uid": "CAND-P01",
            "file": "p1.txt",
            "skills": ["Python", "FastAPI", "Docker"],
            "experience_years": 5,
            "experience_highlights": ["Backend developer"],
            "anonymized_text": "Built Python FastAPI APIs deployed with Docker and PostgreSQL",
        },
        {
            "candidate_uid": "CAND-P02",
            "file": "p2.txt",
            "skills": ["Python", "SQL", "Docker"],
            "experience_years": 3,
            "experience_highlights": ["Platform developer"],
            "anonymized_text": "Developed Python microservices and SQL pipelines with Docker",
        },
    ]
    jd_analysis = {
        "requirements": ["Python", "FastAPI", "Docker"],
        "required_skills": ["Python", "FastAPI"],
        "preferred_skills": ["Docker"],
        "min_experience_years": 2,
        "scoring_weights": {"resume": 0.3, "skills": 0.25, "experience": 0.15, "verification": 0.3},
    }
    sync_screen = screener.screen_anonymized_candidates(sample_candidates, jd_analysis, "Python FastAPI engineer")

    screen_lock = threading.Lock()
    screen_inflight = 0
    screen_max = 0
    orig_screen_fn = screener._heuristic_anonymized_screen

    def traced_screen(*args, **kwargs):
        nonlocal screen_inflight, screen_max
        with screen_lock:
            screen_inflight += 1
            screen_max = max(screen_max, screen_inflight)
        time.sleep(0.05)
        try:
            return orig_screen_fn(*args, **kwargs)
        finally:
            with screen_lock:
                screen_inflight -= 1

    monkeypatch.setattr(screener, "_heuristic_anonymized_screen", traced_screen)
    async_screen = asyncio.run(
        screener.screen_anonymized_candidates_async(sample_candidates, jd_analysis, "Python FastAPI engineer")
    )
    assert screen_max == 2
    assert async_screen["summary"]["eligible_count"] == sync_screen["summary"]["eligible_count"]
    assert [c["candidate_uid"] for c in async_screen["eligible_candidates"]] == [
        c["candidate_uid"] for c in sync_screen["eligible_candidates"]
    ]

    # 2. CandidateRankingAgent async concurrency overlaps skills & experience across candidates & matches sync output
    ranker = CandidateRankingAgent()
    ranking_input = {"screening_results": async_screen, "jd_analysis": jd_analysis, "job_description": "Python FastAPI engineer"}
    sync_rank = ranker.rank_candidates(ranking_input)

    rank_lock = threading.Lock()
    rank_inflight = 0
    rank_max = 0
    orig_skills = ranker._semantic_skills_match
    orig_exp = ranker._semantic_experience_match

    def traced_skills(*args, **kwargs):
        nonlocal rank_inflight, rank_max
        with rank_lock:
            rank_inflight += 1
            rank_max = max(rank_max, rank_inflight)
        time.sleep(0.05)
        try:
            return orig_skills(*args, **kwargs)
        finally:
            with rank_lock:
                rank_inflight -= 1

    def traced_exp(*args, **kwargs):
        nonlocal rank_inflight, rank_max
        with rank_lock:
            rank_inflight += 1
            rank_max = max(rank_max, rank_inflight)
        time.sleep(0.05)
        try:
            return orig_exp(*args, **kwargs)
        finally:
            with rank_lock:
                rank_inflight -= 1

    monkeypatch.setattr(ranker, "_semantic_skills_match", traced_skills)
    monkeypatch.setattr(ranker, "_semantic_experience_match", traced_exp)
    async_rank = asyncio.run(ranker.rank_candidates_async(ranking_input))
    assert rank_max >= 2
    assert [c["candidate_uid"] for c in async_rank["ranking_report"]["ranked_candidates"]] == [
        c["candidate_uid"] for c in sync_rank["ranking_report"]["ranked_candidates"]
    ]

    # 3. CommunicationAgent dispatches multiple emails concurrently
    comm = CommunicationAgent()
    comm.smtp_config["test_mode"] = False
    email_inflight = 0
    email_max = 0

    async def fake_send_real(to_email: str, subject: str, body: str) -> str:
        nonlocal email_inflight, email_max
        email_inflight += 1
        email_max = max(email_max, email_inflight)
        await asyncio.sleep(0.05)
        email_inflight -= 1
        return "sent"

    monkeypatch.setattr(comm, "_send_real_email", fake_send_real)
    status_res = asyncio.run(
        comm.send_status_notifications(
            [
                {"candidate_uid": "C1", "candidate_name": "One", "candidate_email": "one@example.com", "decision": "REJECT"},
                {"candidate_uid": "C2", "candidate_name": "Two", "candidate_email": "two@example.com", "decision": "HOLD"},
                {"candidate_uid": "C3", "candidate_name": "Three", "candidate_email": "three@example.com", "decision": "REJECT"},
            ],
            company_name="HireIQ",
            job_title="Backend Engineer",
        )
    )
    assert email_max == 3
    assert status_res["emails_sent"] == 3


def test_langgraph_parallel_screening_and_background_and_phase2_comm(isolated_env, monkeypatch):
    r1, r2 = _write_sample_resumes(isolated_env)

    def fake_get(url, headers=None, timeout=None, **kwargs):
        class Resp:
            def __init__(self, status_code=200, text="", json_data=None):
                self.status_code = status_code
                self.text = text
                self._json = json_data

            @property
            def ok(self):
                return 200 <= self.status_code < 400

            def raise_for_status(self):
                pass

            def json(self):
                return self._json

        if "api.github.com/users/" in url and "/repos" in url:
            return Resp(200, "", [{"name": "api", "language": "Python", "stargazers_count": 3}])
        if "api.github.com/users/" in url:
            return Resp(200, "", {"login": "alicej", "public_repos": 2, "followers": 4})
        return Resp(200, "<html><head><title>Alice Portfolio</title></head><body>Python FastAPI Docker</body></html>")

    monkeypatch.setattr("src.agents.background_analyzer.requests.get", fake_get)

    orchestrator = RecruitmentOrchestrator(use_llm=False)

    # Track overlap between Phase 1 screening and background_verification nodes
    phase1_active = set()
    phase1_saw_parallel = False

    orig_screen = orchestrator.screening_agent.screen_anonymized_candidates_async
    orig_bg = orchestrator.background_agent.verify_anonymized_candidates

    async def traced_screen(*args, **kwargs):
        nonlocal phase1_saw_parallel
        phase1_active.add("screening")
        if "background" in phase1_active:
            phase1_saw_parallel = True
        await asyncio.sleep(0.05)
        try:
            return await orig_screen(*args, **kwargs)
        finally:
            phase1_active.discard("screening")

    async def traced_bg(*args, **kwargs):
        nonlocal phase1_saw_parallel
        phase1_active.add("background")
        if "screening" in phase1_active:
            phase1_saw_parallel = True
        await asyncio.sleep(0.05)
        try:
            return await orig_bg(*args, **kwargs)
        finally:
            phase1_active.discard("background")

    monkeypatch.setattr(orchestrator.screening_agent, "screen_anonymized_candidates_async", traced_screen)
    monkeypatch.setattr(orchestrator.background_agent, "verify_anonymized_candidates", traced_bg)

    async def _run():
        nonlocal status_call_count
        phase1_state = await orchestrator.start_workflow(
            user_id=1,
            session_name="Parallel Graph Test",
            job_description="Senior Python FastAPI Engineer",
            resume_paths=[str(r1), str(r2)],
            workflow_config={"run_background": True, "run_scheduling": True, "auto_approve_all": False, "auto_confirm_slots": True},
        )
        assert phase1_saw_parallel is True
        assert phase1_state["status"] == "awaiting_review"
        assert phase1_state["background_results"]["verified_count"] >= 1
        ranked = phase1_state["ranking_results"]["ranking_report"]["ranked_candidates"]
        assert len(ranked) == 2

        decisions = [
            {"candidate_uid": ranked[0]["candidate_uid"], "decision": "APPROVE INTERVIEW"},
            {"candidate_uid": ranked[1]["candidate_uid"], "decision": "REJECT"},
        ]
        phase2_state = await orchestrator.submit_recruiter_decisions(
            run_id=phase1_state["run_id"],
            decisions=decisions,
            auto_confirm_slots=True,
        )
        assert phase2_saw_parallel is True
        assert status_call_count == 1
        assert phase2_state["status"] == "completed"
        assert phase2_state["communication_results"]["invitations"]["emails_sent"] == 1
        assert phase2_state["communication_results"]["status_notifications"]["emails_sent"] == 1

    # Track Phase 2 scheduling running concurrently with REJECT/HOLD status notifications without double-sending
    phase2_active = set()
    phase2_saw_parallel = False
    status_call_count = 0

    orig_sched = orchestrator.scheduling_agent.schedule_interviews
    orig_status = orchestrator.communication_agent.send_status_notifications

    async def traced_sched(*args, **kwargs):
        nonlocal phase2_saw_parallel
        phase2_active.add("scheduling")
        if "status_emails" in phase2_active:
            phase2_saw_parallel = True
        await asyncio.sleep(0.05)
        try:
            return await orig_sched(*args, **kwargs)
        finally:
            phase2_active.discard("scheduling")

    async def traced_status(*args, **kwargs):
        nonlocal phase2_saw_parallel, status_call_count
        status_call_count += 1
        phase2_active.add("status_emails")
        if "scheduling" in phase2_active:
            phase2_saw_parallel = True
        await asyncio.sleep(0.05)
        try:
            return await orig_status(*args, **kwargs)
        finally:
            phase2_active.discard("status_emails")

    monkeypatch.setattr(orchestrator.scheduling_agent, "schedule_interviews", traced_sched)
    monkeypatch.setattr(orchestrator.communication_agent, "send_status_notifications", traced_status)

    asyncio.run(_run())


def test_jd_pdf_upload_extracts_title_department_location_and_description(isolated_env, monkeypatch):
    monkeypatch.setattr(
        "src.utils.file_parser.ResumeParser.parse_pdf",
        lambda path: (
            "Job Title: Staff Platform Engineer\n"
            "Department: Infrastructure Engineering\n"
            "Location: Bengaluru, Hybrid\n"
            "Experience: 5+ years\n\n"
            "Requirements:\n"
            "- Python, FastAPI, Docker, and Kubernetes\n"
            "- Design distributed workflows\n"
        ),
    )

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "jduploader",
                "email": "jduploader@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        bad_res = client.post(
            "/api/jd/parse-file",
            headers=headers,
            files={"file": ("job.png", b"\x89PNG\r\n\x1a\n", "image/png")},
        )
        assert bad_res.status_code == 400

        txt_res = client.post(
            "/api/jd/parse-file",
            headers=headers,
            files={
                "file": (
                    "backend_role.md",
                    b"# Senior Data Platform Engineer\nLocation: Remote\n- Python, SQL, Kafka, Airflow\n",
                    "text/markdown",
                )
            },
        )
        assert txt_res.status_code == 200
        assert "Data Platform Engineer" in txt_res.json()["job_title"]
        assert txt_res.json()["work_location"] == "Remote"

        res = client.post(
            "/api/jd/parse-file",
            headers=headers,
            files={"file": ("staff_platform.pdf", b"%PDF-1.4 fake pdf payload", "application/pdf")},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["job_title"] == "Staff Platform Engineer"
        assert body["department"] == "Infrastructure Engineering"
        assert body["work_location"] == "Bengaluru, Hybrid"
        assert "Python, FastAPI, Docker, and Kubernetes" in body["description"]
        assert body["jd_analysis"]["is_technical"] is True


def test_batch_shortlist_approves_multiple_and_rejects_others_via_api(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    r3 = isolated_env / "carol_resume.txt"
    r3.write_text(
        "Carol White\n"
        "carol.white@example.com | 555-321-7654\n"
        "Summary: Python & Docker Engineer with 4 years backend experience.\n"
        "Education: B.Sc Computer Science\n",
        encoding="utf-8",
    )

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "batchuser",
                "email": "batch@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        with open(r1, "rb") as f1, open(r2, "rb") as f2, open(r3, "rb") as f3:
            run_res = client.post(
                "/api/workflows/run",
                headers=headers,
                data={
                    "session_name": "Batch Shortlist Run",
                    "job_description": "Senior Python Engineer with Docker and APIs",
                    "run_background": "false",
                    "use_llm": "false",
                },
                files=[
                    ("files", ("alice_resume.txt", f1, "text/plain")),
                    ("files", ("bob_resume.txt", f2, "text/plain")),
                    ("files", ("carol_resume.txt", f3, "text/plain")),
                ],
            )
        assert run_res.status_code == 200
        run_id = run_res.json()["run_id"]
        ranked = run_res.json()["state"]["ranking_results"]["ranking_report"]["ranked_candidates"]
        assert len(ranked) == 3

        shortlisted = ranked[:2]
        rejected = ranked[2:]

        dec_res = client.post(
            f"/api/workflows/{run_id}/review-decision",
            headers=headers,
            json={
                "incremental": True,
                "auto_confirm_slots": True,
                "decisions": [
                    {
                        "candidate_uid": c["candidate_uid"],
                        "decision": "APPROVE INTERVIEW",
                        "subject": "Invite for {candidate_name}",
                        "body": "Hi {candidate_name}, slot is {interview_date} at {interview_time}",
                    }
                    for c in shortlisted
                ]
                + [
                    {
                        "candidate_uid": c["candidate_uid"],
                        "decision": "REJECT",
                        "subject": "Update for {candidate_name}",
                        "body": "Thank you {candidate_name} for applying to {job_title}.",
                    }
                    for c in rejected
                ],
            },
        )
        assert dec_res.status_code == 200
        dec_body = dec_res.json()
        assert dec_body["status"] == "completed"
        invitations = dec_body["communication_results"]["invitations"]["sent_emails"]
        status_emails = dec_body["communication_results"]["status_notifications"]["sent_emails"]
        assert len(invitations) == 2
        assert len(status_emails) == 1
        assert all("{candidate_name}" not in e["body"] for e in invitations + status_emails)
        assert all("{interview_date}" not in e["body"] for e in invitations)
        assert len(dec_body["scheduled_interviews"]["scheduled_interviews"]) == 2


def test_ollama_local_provider_routing(monkeypatch):
    from src.utils import llm_helper

    monkeypatch.delenv("HIREIQ_DISABLE_LLM", raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    monkeypatch.setenv("OLLAMA_MODEL", "qwen2.5:7b")

    captured = {}

    def fake_post(url, json=None, timeout=None):
        captured["url"] = url
        captured["payload"] = json

        class Resp:
            ok = True
            status_code = 200
            text = ""

            def json(self):
                return {"message": {"content": '{"eligible": true}'}}

        return Resp()

    monkeypatch.setattr(llm_helper.requests, "post", fake_post)
    assert llm_helper.get_llm_provider() == "ollama"
    assert llm_helper.get_gemini_api_key() == "ollama-local"
    assert llm_helper.get_gemini_model("gemini-3.8-flash") == "qwen2.5:7b"

    client = llm_helper.get_gemini_client()
    resp = client.chat.completions.create(
        model="gemini-3.8-flash",
        messages=[{"role": "user", "content": "Evaluate"}],
        response_format={"type": "json_object"},
    )
    assert resp.choices[0].message.content == '{"eligible": true}'
    assert captured["url"] == "http://127.0.0.1:11434/api/chat"
    assert captured["payload"]["model"] == "qwen2.5:7b"
    assert captured["payload"]["format"] == "json"


def test_per_resume_split_bg_routing_and_progress_events(isolated_env, monkeypatch):
    import orchestration
    from orchestration import RecruitmentOrchestrator

    events = []
    orig_publish = orchestration.publish_live_event

    def _capture_event(run_id, event):
        events.append(event)
        return orig_publish(run_id, event)

    monkeypatch.setattr(orchestration, "publish_live_event", _capture_event)

    orch = RecruitmentOrchestrator(use_llm=False)

    # 1. Direct unit check of per-resume partition helper
    candidates = [
        {"candidate_uid": "u-with-link", "file": "/tmp/with_link.txt"},
        {"candidate_uid": "u-no-link", "file": "/tmp/no_link.txt"},
    ]
    with_links, without_links = orch._partition_bg_candidates(
        candidates,
        permitted_sources_by_file={
            "/tmp/with_link.txt": {"has_permitted_sources": True, "permitted_sources": ["GitHub"]},
            "/tmp/no_link.txt": {"has_permitted_sources": False, "permitted_sources": []},
        },
        user_wants_bg=True,
    )
    assert [c["candidate_uid"] for c in with_links] == ["u-with-link"]
    assert [c["candidate_uid"] for c in without_links] == ["u-no-link"]

    # 2. End-to-end Phase 1 workflow split: 1 resume with GitHub link, 1 without any link
    with_link_path = isolated_env / "with_link_resume.txt"
    with_link_path.write_text(
        "Alice Linked\n"
        "alice.linked@example.com | 555-111-2222\n"
        "GitHub: https://github.com/octocat\n"
        "Summary: Senior Python Engineer with FastAPI and Docker.\n"
        "Education: B.S. Computer Science\n",
        encoding="utf-8",
    )
    no_link_path = isolated_env / "no_link_resume.txt"
    no_link_path.write_text(
        "Bob Offline\n"
        "bob.offline@example.com | 555-333-4444\n"
        "Summary: Python Engineer with API and SQL experience.\n"
        "Education: B.S. Software Engineering\n",
        encoding="utf-8",
    )

    async def _fake_verify(
        screening_output=None,
        pii_vault=None,
        permitted_sources_by_file=None,
        candidates_list=None,
        on_progress=None,
        **kwargs,
    ):
        return {
            "status": "completed",
            "verified_count": len(candidates_list or []),
            "verified_candidates": [
                {
                    "candidate_uid": c["candidate_uid"],
                    "verification_score": 8.0,
                    "verification_status": "verified",
                    "matched_skills": ["Python"],
                    "source_checks": [{"source_type": "GitHub", "status": "verified"}],
                }
                for c in (candidates_list or [])
            ],
            "verification_details_by_uid": {
                c["candidate_uid"]: {
                    "verification_score": 8.0,
                    "verification_status": "verified",
                    "matched_skills": ["Python"],
                    "source_checks": [{"source_type": "GitHub", "status": "verified"}],
                }
                for c in (candidates_list or [])
            },
        }

    monkeypatch.setattr(orch.background_agent, "verify_anonymized_candidates", _fake_verify)

    import asyncio
    state = asyncio.run(
        orch.start_workflow(
            user_id=1,
            session_name="Split BG Route Test",
            job_description="Senior Python Engineer with GitHub portfolio and FastAPI",
            resume_paths=[str(with_link_path), str(no_link_path)],
            workflow_config={"run_background": True},
        )
    )

    routing = state["background_results"]["verification_routing"]
    assert routing["yes_count"] == 1
    assert routing["no_count"] == 1
    assert state["background_results"]["verified_count"] == 1

    # Ranking must still include BOTH candidates (the no-link candidate was bypassed, not dropped)
    ranked = state["ranking_results"]["ranking_report"]["ranked_candidates"]
    assert len(ranked) == 2

    # Check granular SSE progress events fired
    ev_types = [e.get("event_type") for e in events]
    assert "candidate_screened" in ev_types
    assert "candidate_ranked" in ev_types
    fairness_done = [
        e for e in events if e.get("node_id") == "fairness_audit" and e.get("event_type") == "node_completed"
    ]
    assert fairness_done
    assert fairness_done[0]["details"]["passed_count"] + fairness_done[0]["details"]["flagged_count"] == len(ranked)


def test_manual_review_resolution_promotes_only_approved_to_human_review(isolated_env):
    r1, r2 = _write_sample_resumes(isolated_env)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "manual_reviewer",
                "email": "manual_reviewer@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        assert reg.status_code == 200
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        with open(r1, "rb") as f1, open(r2, "rb") as f2:
            run_res = client.post(
                "/api/workflows/run",
                headers=headers,
                data={
                    "session_name": "Manual Queue Promotion Test",
                    "job_description": "Senior Python Engineer with FastAPI, Docker, Kubernetes, and GraphQL experience",
                    "use_llm": "false",
                    "run_background": "false",
                },
                files=[
                    ("files", ("alice_resume.txt", f1, "text/plain")),
                    ("files", ("bob_resume.txt", f2, "text/plain")),
                ],
            )
        assert run_res.status_code == 200
        run_id = run_res.json()["run_id"]
        ranked = run_res.json()["state"]["ranking_results"]["ranking_report"]["ranked_candidates"]
        assert len(ranked) == 2
        uid1 = ranked[0]["candidate_uid"]
        uid2 = ranked[1]["candidate_uid"]

        res = client.post(
            f"/api/workflows/{run_id}/manual-review-decision",
            headers=headers,
            json={
                "items": [
                    {"candidate_uid": uid1, "action": "APPROVE", "notes": "Verified manually"},
                    {"candidate_uid": uid2, "action": "REJECT", "notes": "Missing required evidence"},
                ]
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "awaiting_review"
        assert body["requires_frontend_action"] is True

        boot = client.get("/api/dashboard/bootstrap", headers=headers)
        assert boot.status_code == 200
        sess = boot.json()["sessions"][0]
        db_cands = {c["candidate_uid"]: c for c in sess["candidates"]}
        assert db_cands[uid1]["review_status"] == "cleared_for_human_review"
        assert db_cands[uid1]["recruiter_decision"] is None
        assert db_cands[uid2]["recruiter_decision"] == "REJECT"
        assert db_cands[uid2]["review_status"] == "resolved"


def test_incremental_slot_confirmation_location_education_and_smtp_settings(isolated_env):
    r1 = isolated_env / "alice_loc_resume.txt"
    r1.write_text(
        "Alice Johnson\n"
        "Bengaluru, India | alice.johnson@example.com | +1 555-234-5678\n"
        "Education: B.Tech in Computer Science\n"
        "Summary: Senior Python Backend Engineer with 5 years experience building FastAPI, SQL, Docker.\n",
        encoding="utf-8",
    )

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "slot_smtp_tester",
                "email": "slot_smtp@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        assert reg.status_code == 200
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Test SMTP settings get/save/test without leaking password
        save_res = client.post(
            "/api/settings/smtp",
            headers=headers,
            json={
                "sender_email": "talent@hireiq.ai",
                "sender_name": "HireIQ Talent",
                "smtp_server": "smtp.example.com",
                "smtp_port": 587,
                "smtp_username": "talent@hireiq.ai",
                "smtp_password": "app-secret-password",
                "use_tls": True,
                "test_mode": True,
            },
        )
        assert save_res.status_code == 200
        assert save_res.json()["has_credentials"] is True
        assert "smtp_password" not in save_res.json()

        get_res = client.get("/api/settings/smtp", headers=headers)
        assert get_res.status_code == 200
        assert get_res.json()["sender_email"] == "talent@hireiq.ai"
        assert "smtp_password" not in get_res.json()

        test_email_res = client.post(
            "/api/settings/smtp/test",
            headers=headers,
            json={"to_email": "candidate@example.com"},
        )
        assert test_email_res.status_code == 200
        assert test_email_res.json()["emails_sent"] == 1

        # 2. Test incremental approval with auto_confirm_slots=False pauses at awaiting_slot_confirmation
        with open(r1, "rb") as f1:
            run_res = client.post(
                "/api/workflows/run",
                headers=headers,
                data={
                    "session_name": "Interactive Slot Gate Test",
                    "job_description": "Senior Python Engineer with FastAPI, SQL, Docker",
                    "use_llm": "false",
                    "run_background": "false",
                },
                files=[("files", ("alice_loc_resume.txt", f1, "text/plain"))],
            )
        assert run_res.status_code == 200
        run_id = run_res.json()["run_id"]
        uid = run_res.json()["state"]["ranking_results"]["ranking_report"]["ranked_candidates"][0]["candidate_uid"]

        dec_res = client.post(
            f"/api/workflows/{run_id}/review-decision",
            headers=headers,
            json={
                "incremental": True,
                "auto_confirm_slots": False,
                "decisions": [{"candidate_uid": uid, "decision": "APPROVE INTERVIEW"}],
            },
        )
        assert dec_res.status_code == 200
        assert dec_res.json()["status"] == "awaiting_slot_confirmation"
        slots = dec_res.json()["scheduled_interviews"]["scheduled_interviews"]
        assert len(slots) == 1
        assert slots[0]["meeting_link"].startswith("https://meet.jit.si/")

        confirm_res = client.post(
            f"/api/workflows/{run_id}/confirm-slots",
            headers=headers,
            json={"action": "confirm", "manual_slots": slots},
        )
        assert confirm_res.status_code == 200
        assert confirm_res.json()["status"] == "completed"

        boot = client.get("/api/dashboard/bootstrap", headers=headers)
        assert boot.status_code == 200
        cand = boot.json()["sessions"][0]["candidates"][0]
        assert cand["anonymized_profile"]["location"] == "Bengaluru, India"
        assert any("B.Tech" in e for e in cand["anonymized_profile"]["education"])


def test_inbound_reply_calendar_settings_background_phase2_and_llm_fairness(isolated_env, monkeypatch):
    import asyncio
    import time
    from src.agents.fairness_auditor import FairnessAuditAgent
    from src.agents.calendar_scheduling_agent import CalendarSchedulingAgent

    r1 = isolated_env / "carol_resume.txt"
    r1.write_text(
        "Carol Patel\n"
        "Mumbai, India | carol.patel@example.com | +91 98200 11111\n"
        "Education: M.Tech in Computer Science\n"
        "Summary: Senior Python Backend Engineer with 6 years building FastAPI, SQL, Docker systems.\n",
        encoding="utf-8",
    )

    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "complete_tester",
                "email": "complete@hireiq.ai",
                "company_name": "HireIQ",
                "password": "securepassword",
            },
        )
        assert reg.status_code == 200
        token = reg.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Calendar settings GET/POST & strict allow_fallback_slots=False check
        cal_save = client.post(
            "/api/settings/calendar",
            headers=headers,
            json={
                "ical_url": "",
                "google_calendar_id": "primary",
                "timezone": "Asia/Kolkata",
                "interview_duration_minutes": 45,
                "buffer_minutes": 10,
                "work_hours_start": "09:30",
                "work_hours_end": "17:30",
                "allow_fallback_slots": False,
            },
        )
        assert cal_save.status_code == 200
        assert cal_save.json()["allow_fallback_slots"] is False
        assert cal_save.json()["interview_duration_minutes"] == 45

        cal_get = client.get("/api/settings/calendar", headers=headers)
        assert cal_get.status_code == 200
        assert cal_get.json()["allow_fallback_slots"] is False

        cal_agent = CalendarSchedulingAgent()
        no_fb = asyncio.run(
            cal_agent.schedule_interviews(
                ranking_results={
                    "ranking_report": {
                        "ranked_candidates": [
                            {
                                "candidate_uid": "u1",
                                "name": "Carol",
                                "email": "carol.patel@example.com",
                                "rank": 1,
                            }
                        ]
                    }
                },
                calendar_url=None,
            )
        )
        assert no_fb["scheduled_count"] == 0
        assert no_fb["scheduled_interviews"] == []
        assert "Carol" in no_fb["unscheduled_candidates"]

        # Re-enable fallback slots for end-to-end test workflow
        client.post(
            "/api/settings/calendar",
            headers=headers,
            json={
                "ical_url": "",
                "google_calendar_id": "primary",
                "timezone": "Asia/Kolkata",
                "interview_duration_minutes": 60,
                "buffer_minutes": 15,
                "work_hours_start": "09:00",
                "work_hours_end": "18:00",
                "allow_fallback_slots": True,
            },
        )

        # 2. Run Phase 1 workflow and test Phase 2 background streaming + skip_history SSE
        with open(r1, "rb") as f1:
            run_res = client.post(
                "/api/workflows/run",
                headers=headers,
                data={
                    "session_name": "Complete Feature Verification",
                    "job_description": "Senior Python Engineer with FastAPI, SQL, Docker",
                    "use_llm": "false",
                    "run_background": "false",
                },
                files=[("files", ("carol_resume.txt", f1, "text/plain"))],
            )
        assert run_res.status_code == 200
        run_id = run_res.json()["run_id"]
        uid = run_res.json()["state"]["ranking_results"]["ranking_report"]["ranked_candidates"][0]["candidate_uid"]

        bg_res = client.post(
            f"/api/workflows/{run_id}/review-decision",
            headers=headers,
            json={
                "incremental": True,
                "auto_confirm_slots": False,
                "background": True,
                "decisions": [{"candidate_uid": uid, "decision": "APPROVE INTERVIEW"}],
            },
        )
        assert bg_res.status_code == 200
        assert bg_res.json()["status"] == "running_phase2"
        assert bg_res.json()["streaming"] is True

        # Wait briefly for background Phase 2 task to pause at awaiting_slot_confirmation
        state_json = {}
        for _ in range(30):
            st_res = client.get(f"/api/workflows/{run_id}", headers=headers)
            assert st_res.status_code == 200
            state_json = st_res.json()
            if state_json["status"] == "awaiting_slot_confirmation":
                break
            time.sleep(0.1)
        assert state_json["status"] == "awaiting_slot_confirmation"

        # SSE endpoint should cleanly accept skip_history=1 and terminate immediately at awaiting_slot_confirmation
        with client.stream("GET", f"/api/workflows/{run_id}/events?skip_history=1", headers=headers) as sse_res:
            assert sse_res.status_code == 200
            sse_body = "".join(sse_res.iter_text())
            assert "awaiting_slot_confirmation" in sse_body

        # Confirm slots to send interview invite
        slots = state_json["state"]["scheduled_interviews"]["scheduled_interviews"]
        conf_res = client.post(
            f"/api/workflows/{run_id}/confirm-slots",
            headers=headers,
            json={"action": "confirm", "manual_slots": slots},
        )
        assert conf_res.status_code == 200
        assert conf_res.json()["status"] == "completed"

        # 3. Two-way inbound reply: reschedule -> awaiting_slot_confirmation, then confirm -> confirmed
        poll_res = client.post(f"/api/workflows/{run_id}/poll-replies", headers=headers)
        assert poll_res.status_code == 200
        assert poll_res.json()["configured"] is False

        resched_res = client.post(
            f"/api/workflows/{run_id}/inbound-reply",
            headers=headers,
            json={
                "candidate_email": "carol.patel@example.com",
                "subject": "Re: Interview Invitation",
                "body": "Thanks! Can we please reschedule to 2026-12-22 at 14:30 instead?",
            },
        )
        assert resched_res.status_code == 200
        assert resched_res.json()["parsed_reply"]["intent"] == "reschedule"
        assert resched_res.json()["status"] == "awaiting_slot_confirmation"
        updated_slot = resched_res.json()["scheduled_interviews"]["scheduled_interviews"][0]
        assert updated_slot["interview_date"] == "2026-12-22"
        assert updated_slot["interview_time"] == "14:30"

        confirm_reply_res = client.post(
            f"/api/workflows/{run_id}/inbound-reply",
            headers=headers,
            json={
                "candidate_email": "carol.patel@example.com",
                "subject": "Re: Updated Slot",
                "body": "Yes, that works for me. Confirmed!",
            },
        )
        assert confirm_reply_res.status_code == 200
        assert confirm_reply_res.json()["parsed_reply"]["intent"] == "confirm"
        assert confirm_reply_res.json()["scheduled_interviews"]["scheduled_interviews"][0]["status"] == "confirmed"

    # 4. LLM counterfactual fairness re-scoring verification
    monkeypatch.setattr("src.utils.llm_helper.LLMHelper.is_available", lambda self: True)
    monkeypatch.setattr(
        "src.utils.llm_helper.LLMHelper.score_counterfactual_variant",
        lambda self, resume_text, job_description: 8.2,
    )
    auditor = FairnessAuditAgent(use_llm=True)
    audit_res = asyncio.run(
        auditor.audit_async(
            ranking_results={
                "ranking_report": {
                    "ranked_candidates": [
                        {
                            "candidate_uid": "uid-llm-1",
                            "rank": 1,
                            "comprehensive_score": 8.0,
                            "overall_score": 8.0,
                            "semantic_scores": {
                                "resume": 8.0,
                                "skills_semantic": 8.0,
                                "experience_semantic": 8.0,
                                "verification": 8.0,
                                "overall": 8.0,
                            },
                            "evidence": [{"criterion": "Python", "quote": "Python FastAPI SQL"}],
                            "skills": ["Python", "FastAPI", "SQL"],
                            "experience_years": 6.0,
                        }
                    ]
                }
            },
            anonymized_candidates=[
                {
                    "candidate_uid": "uid-llm-1",
                    "anonymized_text": "[REDACTED_NAME] | [PRONOUN] | M.Tech | Python FastAPI SQL",
                    "anonymization_verified": True,
                }
            ],
            screening_results={
                "eligible_candidates": [
                    {
                        "candidate_uid": "uid-llm-1",
                        "eligible": True,
                        "confidence_score": 0.9,
                        "missing_evidence": [],
                    }
                ]
            },
            jd_analysis={
                "scoring_weights": {"resume": 0.35, "skills": 0.30, "experience": 0.20, "verification": 0.15}
            },
            job_description="Senior Python Engineer with FastAPI and SQL",
        )
    )
    assert audit_res["scoring_method"] == "llm_counterfactual"
    assert audit_res["audited_candidates"][0]["counterfactual_test"]["scoring_method"] == "llm_counterfactual"
    assert audit_res["overall_gate"] == "PASS"


def test_fairness_does_not_overflag_minor_missing_evidence_and_truthful_meeting_mode():
    from src.agents.fairness_auditor import FairnessAuditAgent
    from src.agents.communication_agent import CommunicationAgent

    auditor = FairnessAuditAgent(use_llm=False)
    ranking_results = {
        "ranking_report": {
            "ranked_candidates": [
                {
                    "candidate_uid": "CAND-STRONG",
                    "name": "CAND-STRONG",
                    "rank": 1,
                    "comprehensive_score": 8.2,
                    "semantic_scores": {"resume": 8.4, "skills_semantic": 8.0, "experience_semantic": 8.0, "verification": 0.0},
                    "evidence": [
                        {"criterion": "Python", "quote": "5 years Python"},
                        {"criterion": "FastAPI", "quote": "Built REST microservices"},
                        {"criterion": "SQL", "quote": "PostgreSQL optimization"},
                    ],
                    "missing_evidence": ["GraphQL"],
                    "confidence_score": 0.84,
                },
                {
                    "candidate_uid": "CAND-EMPTY",
                    "name": "CAND-EMPTY",
                    "rank": 2,
                    "comprehensive_score": 4.5,
                    "semantic_scores": {"resume": 4.5, "skills_semantic": 4.5, "experience_semantic": 4.5, "verification": 0.0},
                    "evidence": [],
                    "missing_evidence": ["Python"],
                    "confidence_score": 0.45,
                },
            ]
        }
    }
    report = auditor.audit(
        ranking_results=ranking_results,
        anonymized_candidates=[
            {"candidate_uid": "CAND-STRONG", "anonymized_text": "Python FastAPI SQL experience", "anonymization_verified": True},
            {"candidate_uid": "CAND-EMPTY", "anonymized_text": "General coursework", "anonymization_verified": True},
        ],
        screening_results={"eligible_candidates": []},
        jd_analysis={"scoring_weights": {"resume": 0.35, "skills": 0.25, "experience": 0.20, "verification": 0.20}},
    )

    by_uid = {c["candidate_uid"]: c for c in report["audited_candidates"]}
    assert by_uid["CAND-STRONG"]["gate_status"] == "PASS"
    assert by_uid["CAND-STRONG"]["flags"] == []
    assert by_uid["CAND-EMPTY"]["gate_status"] == "FLAG / LOW CONFIDENCE"
    assert "missing_evidence" in by_uid["CAND-EMPTY"]["flags"]

    comm = CommunicationAgent()
    jitsi_email = comm._prepare_email_content(
        template=comm.templates["online"],
        interview={
            "candidate_name": "Alice",
            "interview_date": "2026-12-15",
            "interview_time": "10:00 AM",
            "duration_minutes": 60,
            "meeting_link": "https://meet.jit.si/HireIQ-PanelA-20261215-1000",
        },
        interview_mode="online",
        job_title="Backend Engineer",
        company_name="HireIQ",
    )
    assert "Mode: Jitsi Meet" in jitsi_email["body"]
    assert "Mode: Google Meet" not in jitsi_email["body"]

    gmeet_email = comm._prepare_email_content(
        template=comm.templates["online"],
        interview={
            "candidate_name": "Bob",
            "interview_date": "2026-12-15",
            "interview_time": "11:00 AM",
            "duration_minutes": 60,
            "meeting_link": "https://meet.google.com/abc-defg-hij",
        },
        interview_mode="online",
        job_title="Backend Engineer",
        company_name="HireIQ",
    )
    assert "Mode: Google Meet" in gmeet_email["body"]


def test_no_duplicate_api_routes_and_partial_slot_confirmation(tmp_path, monkeypatch):
    from collections import Counter
    from fastapi.testclient import TestClient
    import api.server as api_server
    import database as db
    from orchestration import RecruitmentOrchestrator

    # 1. Verify no duplicate (method, path) routes exist on the FastAPI app
    route_pairs = []
    for route in api_server.app.routes:
        methods = getattr(route, "methods", None)
        path = getattr(route, "path", None)
        if methods and path:
            for method in methods:
                if method in ("GET", "POST", "PUT", "PATCH", "DELETE"):
                    route_pairs.append((method, path))
    duplicates = {k: v for k, v in Counter(route_pairs).items() if v > 1}
    assert duplicates == {}, f"Duplicate FastAPI routes found: {duplicates}"

    # 2. Verify partial confirmed_candidate_uids confirms only selected candidate(s)
    db_file = tmp_path / "test_partial_slots.db"
    monkeypatch.setenv("HIREIQ_DB_PATH", str(db_file))
    monkeypatch.setenv("HIREIQ_DISABLE_LLM", "1")
    monkeypatch.setenv("SMTP_TEST_MODE", "true")
    db.init_database()

    with TestClient(api_server.app) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "username": "slot_tester",
                "email": "slot_tester@example.com",
                "company_name": "HireIQ",
                "password": "password123",
            },
        )
        assert reg.status_code == 200
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        user_id = reg.json()["user"]["id"]

        run_id = "run-partial-slots-test"
        session_id = db.save_session_to_db(
            user_id=user_id,
            session_name="Partial Slot Session",
            job_description="Python engineer",
            job_title="Python Engineer",
            resume_count=2,
            workflow_config={"job_title": "Python Engineer", "interview_mode": "online"},
            results_data={"job_title": "Python Engineer"},
        )
        state = {
            "run_id": run_id,
            "session_id": session_id,
            "user_id": user_id,
            "status": "awaiting_slot_confirmation",
            "current_step": "awaiting_slot_confirmation",
            "jd_analysis": {"job_title": "Python Engineer"},
            "workflow_config": {"job_title": "Python Engineer", "interview_mode": "online"},
            "ranking_results": {
                "ranking_report": {
                    "ranked_candidates": [
                        {"candidate_uid": "CAND-001", "rank": 1},
                        {"candidate_uid": "CAND-002", "rank": 2},
                    ]
                }
            },
            "recruiter_decisions": {
                "CAND-001": {"decision": "APPROVE INTERVIEW"},
                "CAND-002": {"decision": "APPROVE INTERVIEW"},
            },
            "scheduled_interviews": {
                "status": "complete",
                "scheduled_interviews": [
                    {
                        "candidate_uid": "CAND-001",
                        "candidate_name": "Alice One",
                        "candidate_email": "alice@example.com",
                        "interview_date": "2026-12-20",
                        "interview_time": "10:00",
                        "duration_minutes": 60,
                    },
                    {
                        "candidate_uid": "CAND-002",
                        "candidate_name": "Bob Two",
                        "candidate_email": "bob@example.com",
                        "interview_date": "2026-12-20",
                        "interview_time": "11:15",
                        "duration_minutes": 60,
                    },
                ],
            },
        }
        db.upsert_workflow_run(run_id, session_id, user_id, "awaiting_slot_confirmation", "awaiting_slot_confirmation", state)
        db.save_interview_slots(run_id, session_id, state["scheduled_interviews"]["scheduled_interviews"], confirmation_status="proposed")

        resp = client.post(
            f"/api/workflows/{run_id}/confirm-slots",
            headers=headers,
            json={"action": "confirm", "confirmed_candidate_uids": ["CAND-001"]},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["status"] == "awaiting_slot_confirmation"
        slots = db.get_interview_slots(run_id)
        by_uid = {s["candidate_uid"]: s["confirmation_status"] for s in slots}
        assert by_uid == {"CAND-001": "confirmed", "CAND-002": "proposed"}
        invites = body["communication_results"]["invitations"]["sent_emails"]
        assert len(invites) == 1
        assert invites[0]["email"] == "alice@example.com"
