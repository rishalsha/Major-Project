import asyncio
import json
import os
import sys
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
