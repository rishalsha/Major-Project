"""
HireIQ FastAPI Backend Server
Exposes the decoupled REST + SSE API for the separate HireIQ frontend.
Run with:
    uvicorn api.server:app --reload --port 8000
"""

import asyncio
import base64
import hashlib
import hmac
import json
import os
import tempfile
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

import database as db
from config.workflow_config import WorkflowConfig
from orchestration import (
    LIVE_EVENT_HISTORY,
    RecruitmentOrchestrator,
    subscribe_live_events,
    unsubscribe_live_events,
)
from src.utils.file_parser import ResumeParser
from src.utils.jd_analyzer import SemanticJDAnalyzer
from src.utils.llm_helper import get_gemini_api_key, get_gemini_model

TOKEN_SECRET = os.getenv("HIREIQ_AUTH_SECRET", "hireiq-dev-secret-change-in-prod").encode("utf-8")
TOKEN_TTL_SECONDS = int(os.getenv("HIREIQ_TOKEN_TTL_SECONDS", "86400"))


# ================================================================
# AUTHENTICATION HELPERS (HMAC-signed stateless bearer tokens)
# ================================================================

def _b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    padding = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def create_access_token(user: Dict[str, Any]) -> str:
    payload = {
        "sub": user["id"],
        "username": user["username"],
        "role": user.get("role", "user"),
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    payload_b64 = _b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(TOKEN_SECRET, payload_b64.encode("ascii"), hashlib.sha256).digest()
    return f"{payload_b64}.{_b64encode(sig)}"


def verify_access_token(token: str) -> Dict[str, Any]:
    try:
        payload_b64, sig_b64 = token.split(".", 1)
    except ValueError:
        raise HTTPException(status_code=401, detail="Invalid token format")

    expected_sig = hmac.new(TOKEN_SECRET, payload_b64.encode("ascii"), hashlib.sha256).digest()
    if not hmac.compare_digest(_b64encode(expected_sig), sig_b64):
        raise HTTPException(status_code=401, detail="Invalid token signature")

    payload = json.loads(_b64decode(payload_b64).decode("utf-8"))
    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(status_code=401, detail="Token expired")
    return payload


def get_current_user(
    authorization: Optional[str] = Header(default=None),
    token: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    bearer = None
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization.split(" ", 1)[1].strip()
    elif token:
        bearer = token.strip()
    if not bearer:
        raise HTTPException(status_code=401, detail="Missing Bearer authorization header")
    claims = verify_access_token(bearer)
    user = db.get_user_by_id(int(claims["sub"]))
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


# ================================================================
# PYDANTIC SCHEMAS
# ================================================================

class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    email: str = Field(..., min_length=3, max_length=120)
    company_name: str = Field(default="HireIQ Company", max_length=120)
    password: str = Field(..., min_length=4, max_length=128)


class LoginRequest(BaseModel):
    username: str
    password: str


class JDExtractRequest(BaseModel):
    job_description: str = Field(..., min_length=10)
    is_just_ranking: bool = False
    needs_scheduling: bool = True
    run_background: Optional[bool] = None
    scoring_weights: Optional[Dict[str, float]] = None


class JDConfirmRequest(BaseModel):
    confirmed_data: Dict[str, Any]
    is_just_ranking: bool = False
    needs_scheduling: bool = True


class CandidateDecisionItem(BaseModel):
    candidate_uid: str
    decision: str = Field(..., pattern="^(APPROVE INTERVIEW|REJECT|HOLD)$")
    notes: str = ""
    selected_slot: Optional[str] = None
    subject: Optional[str] = None
    body: Optional[str] = None


class ReviewDecisionRequest(BaseModel):
    decisions: List[CandidateDecisionItem]
    reviewer: Optional[str] = None
    incremental: bool = False
    auto_confirm_slots: Optional[bool] = None
    background: bool = False


class ManualReviewItemResolution(BaseModel):
    candidate_uid: str
    action: str = Field(..., pattern="^(APPROVE|REJECT)$")
    notes: str = ""


class ManualReviewDecisionRequest(BaseModel):
    items: List[ManualReviewItemResolution]
    reviewer: Optional[str] = None


class SlotConfirmationRequest(BaseModel):
    action: str = Field(..., pattern="^(confirm|request_new_availability|return_to_recruiter)$")
    new_ical_url: Optional[str] = None
    manual_slots: Optional[List[Dict[str, Any]]] = None
    background: bool = False


class InboundReplyRequest(BaseModel):
    candidate_email: str
    subject: str = "Re: Interview Invitation"
    body: str
    candidate_uid: Optional[str] = None


class SmtpSettingsRequest(BaseModel):
    sender_email: str
    sender_name: str = "HireIQ Recruiting Team"
    smtp_server: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_username: Optional[str] = None
    smtp_password: Optional[str] = None
    imap_server: Optional[str] = None
    imap_port: int = 993
    use_tls: bool = True
    test_mode: bool = False


class SmtpTestRequest(BaseModel):
    to_email: str


class CalendarSettingsRequest(BaseModel):
    ical_url: Optional[str] = None
    google_calendar_id: Optional[str] = None
    timezone: str = "Asia/Kolkata"
    interview_duration_minutes: int = 60
    buffer_minutes: int = 15
    work_hours_start: str = "09:00"
    work_hours_end: str = "18:00"
    allow_fallback_slots: bool = True
    google_client_id: Optional[str] = None
    google_client_secret: Optional[str] = None
    google_refresh_token: Optional[str] = None


# ================================================================
# APP INITIALIZATION
# ================================================================

@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_database()
    yield


app = FastAPI(
    title="HireIQ Backend API",
    description="LangGraph multi-agent recruitment backend for decoupled HireIQ frontend.",
    version="2.0.0",
    lifespan=lifespan,
)

cors_origins_env = os.getenv("HIREIQ_CORS_ORIGINS", "*")
allow_origins = [o.strip() for o in cors_origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _sanitize_state_for_api(state: Dict[str, Any]) -> Dict[str, Any]:
    """Return workflow state safely without exposing raw internal PII vault directly,
    while attaching unmasked contact fields ONLY if recruiter review/dashboard needs them."""
    safe = {k: v for k, v in state.items() if k != "pii_vault"}
    vault = state.get("pii_vault") or {}
    if vault and "ranking_results" in safe:
        ranked = safe.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
        for rc in ranked:
            uid = rc.get("candidate_uid")
            if uid and uid in vault:
                rc.setdefault("real_name", vault[uid].get("name"))
                rc.setdefault("email", vault[uid].get("email") or rc.get("email", ""))
                rc.setdefault("filename", vault[uid].get("filename", ""))
    return safe


def _build_orchestrator(workflow_config: Optional[Dict[str, Any]] = None) -> RecruitmentOrchestrator:
    cfg_dict = workflow_config or {}
    use_llm = bool(cfg_dict.get("use_llm", True)) and bool(get_gemini_api_key())
    wf_config = WorkflowConfig(
        ical_url=cfg_dict.get("ical_url"),
        jd_text=cfg_dict.get("jd_text"),
        config=cfg_dict,
    )
    return RecruitmentOrchestrator(workflow_config=wf_config, use_llm=use_llm)


# ================================================================
# HEALTH & AUTH ENDPOINTS
# ================================================================

@app.get("/api/health")
def health_check():
    db.init_database()
    return {
        "status": "ok",
        "service": "hireiq-backend",
        "llm_configured": bool(get_gemini_api_key()),
        "gemini_model": get_gemini_model("gemini-3.8-flash"),
    }


@app.post("/api/auth/register")
def register(payload: RegisterRequest):
    db.init_database()
    ok, msg = db.create_user(payload.username, payload.email, payload.company_name, payload.password)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    auth_ok, user = db.authenticate_user(payload.username, payload.password)
    if not auth_ok or not user:
        raise HTTPException(status_code=500, detail="User created but authentication failed")
    token = create_access_token(user)
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login")
def login(payload: LoginRequest):
    db.init_database()
    ok, user = db.authenticate_user(payload.username, payload.password)
    if not ok or not user:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    token = create_access_token(user)
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.get("/api/auth/me")
def me(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": current_user}


# ================================================================
# JD ANALYSIS ENDPOINTS
# ================================================================

@app.post("/api/jd/extract")
def extract_jd(payload: JDExtractRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    analyzer = SemanticJDAnalyzer()
    analysis = analyzer.analyze_jd_for_pipeline(
        payload.job_description,
        {
            "is_just_ranking": payload.is_just_ranking,
            "needs_scheduling": payload.needs_scheduling,
            "run_background": payload.run_background,
            "scoring_weights": payload.scoring_weights,
        },
    )
    return {"jd_analysis": analysis}


@app.post("/api/jd/confirm")
def confirm_jd(payload: JDConfirmRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    analyzer = SemanticJDAnalyzer()
    workflow_cfg = analyzer.analyze_with_confirmed_data(
        payload.confirmed_data,
        is_just_ranking=payload.is_just_ranking,
        needs_scheduling=payload.needs_scheduling,
    )
    return {"workflow_config": workflow_cfg}


@app.post("/api/jd/parse-file")
async def parse_jd_file(
    file: UploadFile = File(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Upload a JD file (.pdf, .docx, .txt, .md, .csv, etc.), extract raw text, and extract structured fields via AI."""
    filename = os.path.basename(file.filename or "")
    ext = os.path.splitext(filename)[1].lower()
    disallowed_binary_exts = {
        ".exe", ".dll", ".so", ".bin", ".png", ".jpg", ".jpeg", ".gif", ".webp",
        ".ico", ".bmp", ".mp3", ".mp4", ".mov", ".avi", ".zip", ".tar", ".gz",
        ".7z", ".rar", ".woff", ".woff2", ".ttf", ".otf",
    }
    if ext in disallowed_binary_exts:
        raise HTTPException(
            status_code=400,
            detail="Unsupported JD file type. Please upload a PDF, DOCX, or text-based document.",
        )

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded JD file is empty.")

    tmp_path = ""
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
            tmp.write(content)
            tmp_path = tmp.name

        raw_text = ResumeParser.parse_resume(tmp_path) or ""
        if not raw_text and ext not in ResumeParser.SUPPORTED_EXTENSIONS:
            raw_text = ResumeParser.parse_plain_text(tmp_path, ext=ext) or ""
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)

    cleaned_raw = raw_text.strip()
    if len(cleaned_raw) < 10:
        raise HTTPException(status_code=400, detail="Could not extract readable text from the uploaded JD file.")

    analyzer = SemanticJDAnalyzer()
    extracted = analyzer.extract_jd_details(cleaned_raw)
    analysis = analyzer.analyze_jd_for_pipeline(cleaned_raw, extracted=extracted)

    title = (extracted.get("job_title") or analysis.get("job_title") or "").strip()
    if title.lower() in {"", "position"}:
        title = os.path.splitext(filename)[0].replace("_", " ").replace("-", " ").strip()

    work_location = (extracted.get("work_location") or analysis.get("work_location") or "").strip()
    if work_location.lower() == "not specified":
        work_location = ""

    return {
        "filename": filename,
        "job_title": title,
        "department": (extracted.get("department") or "Engineering").strip(),
        "work_location": work_location,
        "description": (extracted.get("clean_description") or cleaned_raw).strip(),
        "raw_text": cleaned_raw,
        "requirements": extracted.get("requirements") or analysis.get("requirements", []),
        "qualifications": extracted.get("qualifications") or analysis.get("qualifications", []),
        "experience": extracted.get("experience") or analysis.get("experience", ""),
        "key_responsibilities": extracted.get("key_responsibilities", []),
        "jd_analysis": analysis,
        "ai_extracted": bool(analyzer.client),
    }


# ================================================================
# WORKFLOW EXECUTION & HUMAN-IN-THE-LOOP ENDPOINTS
# ================================================================

async def _prepare_workflow_run_inputs(
    files: List[UploadFile],
    job_description: str,
    department: str,
    employment_type: str,
    ical_url: Optional[str],
    interview_mode: str,
    company_name: str,
    location: str,
    panel_members: str,
    run_background: Optional[bool],
    run_scheduling: bool,
    is_just_ranking: bool,
    auto_confirm_slots: bool,
    auto_approve_all: bool,
    send_status_emails: bool,
    use_llm: bool,
    scoring_weights_json: Optional[str],
):
    if not files:
        raise HTTPException(status_code=400, detail="At least one resume file or zip archive is required")

    upload_batch_dir = os.path.join("data", "uploads", str(uuid.uuid4()))
    os.makedirs(upload_batch_dir, exist_ok=True)
    resume_paths: List[str] = []

    for upload in files:
        safe_name = os.path.basename(upload.filename or f"upload_{uuid.uuid4().hex}")
        dest_path = os.path.join(upload_batch_dir, safe_name)
        content = await upload.read()
        with open(dest_path, "wb") as out_f:
            out_f.write(content)

        if safe_name.lower().endswith(".zip"):
            extract_dir = os.path.join(upload_batch_dir, f"extracted_{uuid.uuid4().hex[:8]}")
            os.makedirs(extract_dir, exist_ok=True)
            with zipfile.ZipFile(dest_path, "r") as zf:
                zf.extractall(extract_dir)
            for root, _, inner_files in os.walk(extract_dir):
                for inner in inner_files:
                    resume_paths.append(os.path.join(root, inner))
        else:
            resume_paths.append(dest_path)

    scoring_weights = None
    if scoring_weights_json:
        try:
            scoring_weights = json.loads(scoring_weights_json)
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="Invalid scoring_weights_json")

    wf_cfg: Dict[str, Any] = {
        "department": department,
        "employment_type": employment_type,
        "ical_url": ical_url,
        "interview_mode": interview_mode,
        "company_name": company_name,
        "location": location,
        "panel_members": panel_members,
        "run_background": run_background,
        "run_scheduling": run_scheduling,
        "is_just_ranking": is_just_ranking,
        "auto_confirm_slots": auto_confirm_slots,
        "auto_approve_all": auto_approve_all,
        "send_status_emails": send_status_emails,
        "use_llm": use_llm,
        "scoring_weights": scoring_weights,
        "jd_text": job_description,
    }
    return resume_paths, wf_cfg


@app.post("/api/workflows/start")
async def start_workflow_async_endpoint(
    session_name: str = Form("New Recruitment Session"),
    job_description: str = Form(...),
    department: str = Form("Engineering"),
    employment_type: str = Form("Full-Time"),
    ical_url: Optional[str] = Form(None),
    interview_mode: str = Form("online"),
    company_name: str = Form("HireIQ Company"),
    location: str = Form(""),
    panel_members: str = Form("Interview Panel"),
    run_background: Optional[bool] = Form(None),
    run_scheduling: bool = Form(True),
    is_just_ranking: bool = Form(False),
    auto_confirm_slots: bool = Form(False),
    auto_approve_all: bool = Form(False),
    send_status_emails: bool = Form(True),
    use_llm: bool = Form(True),
    scoring_weights_json: Optional[str] = Form(None),
    files: List[UploadFile] = File(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Launch Workflow 1/2 in background and return run_id immediately for live SSE tracking."""
    resume_paths, wf_cfg = await _prepare_workflow_run_inputs(
        files=files,
        job_description=job_description,
        department=department,
        employment_type=employment_type,
        ical_url=ical_url,
        interview_mode=interview_mode,
        company_name=company_name,
        location=location,
        panel_members=panel_members,
        run_background=run_background,
        run_scheduling=run_scheduling,
        is_just_ranking=is_just_ranking,
        auto_confirm_slots=auto_confirm_slots,
        auto_approve_all=auto_approve_all,
        send_status_emails=send_status_emails,
        use_llm=use_llm,
        scoring_weights_json=scoring_weights_json,
    )
    orchestrator = _build_orchestrator(wf_cfg)
    return await orchestrator.start_workflow_async(
        user_id=int(current_user["id"]),
        session_name=session_name,
        job_description=job_description,
        resume_paths=resume_paths,
        workflow_config=wf_cfg,
    )


@app.post("/api/workflows/run")
async def run_workflow(
    session_name: str = Form("New Recruitment Session"),
    job_description: str = Form(...),
    department: str = Form("Engineering"),
    employment_type: str = Form("Full-Time"),
    ical_url: Optional[str] = Form(None),
    interview_mode: str = Form("online"),
    company_name: str = Form("HireIQ Company"),
    location: str = Form(""),
    panel_members: str = Form("Interview Panel"),
    run_background: Optional[bool] = Form(None),
    run_scheduling: bool = Form(True),
    is_just_ranking: bool = Form(False),
    auto_confirm_slots: bool = Form(False),
    auto_approve_all: bool = Form(False),
    send_status_emails: bool = Form(True),
    use_llm: bool = Form(True),
    scoring_weights_json: Optional[str] = Form(None),
    files: List[UploadFile] = File(...),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    resume_paths, wf_cfg = await _prepare_workflow_run_inputs(
        files=files,
        job_description=job_description,
        department=department,
        employment_type=employment_type,
        ical_url=ical_url,
        interview_mode=interview_mode,
        company_name=company_name,
        location=location,
        panel_members=panel_members,
        run_background=run_background,
        run_scheduling=run_scheduling,
        is_just_ranking=is_just_ranking,
        auto_confirm_slots=auto_confirm_slots,
        auto_approve_all=auto_approve_all,
        send_status_emails=send_status_emails,
        use_llm=use_llm,
        scoring_weights_json=scoring_weights_json,
    )

    orchestrator = _build_orchestrator(wf_cfg)
    final_state = await orchestrator.start_workflow(
        user_id=int(current_user["id"]),
        session_name=session_name,
        job_description=job_description,
        resume_paths=resume_paths,
        workflow_config=wf_cfg,
    )

    return {
        "run_id": final_state.get("run_id"),
        "session_id": final_state.get("session_id"),
        "status": final_state.get("status"),
        "current_step": final_state.get("current_step"),
        "quality_gate": final_state.get("quality_gate"),
        "requires_frontend_action": final_state.get("requires_frontend_action", False),
        "frontend_action": final_state.get("frontend_action", {}),
        "state": _sanitize_state_for_api(final_state),
    }


@app.get("/api/workflows/{run_id}")
def get_workflow_status(run_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    return {
        "run_id": record["run_id"],
        "session_id": record["session_id"],
        "status": record["status"],
        "current_node": record["current_node"],
        "updated_at": record["updated_at"],
        "state": _sanitize_state_for_api(record["state"]),
        "manual_review_queue": db.get_manual_review_queue(run_id),
        "interview_slots": db.get_interview_slots(run_id),
        "audit_logs": db.get_audit_logs(run_id=run_id),
    }


@app.get("/api/workflows/{run_id}/events")
async def stream_workflow_events(
    run_id: str,
    skip_history: bool = Query(default=False),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    async def event_generator():
        queue = subscribe_live_events(run_id)
        try:
            if not skip_history:
                # Replay buffered live events so client sees earlier steps
                for past in list(LIVE_EVENT_HISTORY.get(run_id, [])):
                    yield f"data: {json.dumps(past, default=str)}\n\n"

            current = db.get_workflow_run(run_id)
            if current and current["status"] in ("awaiting_review", "awaiting_slot_confirmation", "completed", "failed"):
                yield f"event: status\ndata: {json.dumps({'status': current['status'], 'current_node': current['current_node']})}\n\n"
                return

            while True:
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=1.0)
                    yield f"data: {json.dumps(evt, default=str)}\n\n"
                    if evt.get("event_type") == "workflow_status" and evt.get("status") in (
                        "awaiting_review", "awaiting_slot_confirmation", "completed", "failed"
                    ):
                        yield f"event: status\ndata: {json.dumps({'status': evt['status'], 'current_node': evt.get('current_node', '')})}\n\n"
                        break
                except asyncio.TimeoutError:
                    current = db.get_workflow_run(run_id)
                    if current and current["status"] in ("awaiting_review", "awaiting_slot_confirmation", "completed", "failed"):
                        yield f"event: status\ndata: {json.dumps({'status': current['status'], 'current_node': current['current_node']})}\n\n"
                        break
                    yield ": keepalive\n\n"
        finally:
            unsubscribe_live_events(run_id, queue)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.get("/api/workflows/{run_id}/review-queue")
def get_review_queue(run_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    state = record["state"]
    ranked = state.get("ranking_results", {}).get("ranking_report", {}).get("ranked_candidates", [])
    return {
        "run_id": run_id,
        "status": record["status"],
        "quality_gate": state.get("quality_gate"),
        "fairness_audit": state.get("fairness_audit", {}),
        "manual_review_queue": db.get_manual_review_queue(run_id),
        "ranked_candidates": ranked,
    }


@app.post("/api/workflows/{run_id}/review-decision")
async def submit_review_decision(
    run_id: str,
    payload: ReviewDecisionRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    state = record["state"]
    orchestrator = _build_orchestrator(state.get("workflow_config"))
    decisions_payload = [d.model_dump() for d in payload.decisions]
    reviewer = payload.reviewer or current_user["username"]

    if payload.background:
        db.upsert_workflow_run(
            run_id=run_id,
            session_id=record.get("session_id"),
            user_id=record.get("user_id"),
            status="running_phase2",
            current_node="recruiter_decision",
            state_data=state,
        )

        async def _bg_review():
            try:
                await orchestrator.submit_recruiter_decisions(
                    run_id=run_id,
                    decisions=decisions_payload,
                    reviewer=reviewer,
                    incremental=payload.incremental,
                    auto_confirm_slots=payload.auto_confirm_slots,
                )
            except Exception as exc:
                from orchestration import publish_live_event

                publish_live_event(run_id, {
                    "stage": "communication",
                    "event_type": "workflow_status",
                    "status": "failed",
                    "error": str(exc),
                })

        asyncio.create_task(_bg_review())
        return {
            "run_id": run_id,
            "session_id": record.get("session_id"),
            "status": "running_phase2",
            "streaming": True,
        }

    updated_state = await orchestrator.submit_recruiter_decisions(
        run_id=run_id,
        decisions=decisions_payload,
        reviewer=reviewer,
        incremental=payload.incremental,
        auto_confirm_slots=payload.auto_confirm_slots,
    )
    return {
        "run_id": run_id,
        "session_id": updated_state.get("session_id"),
        "status": updated_state.get("status"),
        "current_step": updated_state.get("current_step"),
        "requires_frontend_action": updated_state.get("requires_frontend_action", False),
        "frontend_action": updated_state.get("frontend_action", {}),
        "scheduled_interviews": updated_state.get("scheduled_interviews", {}),
        "communication_results": updated_state.get("communication_results", {}),
        "state": _sanitize_state_for_api(updated_state),
    }


@app.post("/api/workflows/{run_id}/inbound-reply")
async def process_inbound_candidate_reply(
    run_id: str,
    payload: InboundReplyRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    res = await orchestrator.process_candidate_reply(
        run_id=run_id,
        candidate_email=payload.candidate_email,
        subject=payload.subject,
        body=payload.body,
        candidate_uid=payload.candidate_uid,
    )
    return {
        "run_id": run_id,
        "candidate_uid": res.get("candidate_uid"),
        "parsed_reply": res.get("parsed_reply"),
        "status": res.get("status"),
        "current_step": res.get("current_step"),
        "scheduled_interviews": res.get("scheduled_interviews", {}),
    }


@app.post("/api/workflows/{run_id}/poll-replies")
async def poll_candidate_imap_replies(
    run_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    return await orchestrator.poll_and_process_candidate_replies(run_id)


@app.post("/api/workflows/{run_id}/manual-review-decision")
async def submit_manual_review_decision(
    run_id: str,
    payload: ManualReviewDecisionRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    state = record["state"]
    orchestrator = _build_orchestrator(state.get("workflow_config"))
    items_payload = [item.model_dump() for item in payload.items]
    reviewer = payload.reviewer or current_user["username"]

    updated_state = await orchestrator.resolve_manual_review_decisions(
        run_id=run_id,
        items=items_payload,
        reviewer=reviewer,
    )
    return {
        "run_id": run_id,
        "session_id": updated_state.get("session_id"),
        "status": updated_state.get("status"),
        "current_step": updated_state.get("current_step"),
        "requires_frontend_action": updated_state.get("requires_frontend_action", False),
        "frontend_action": updated_state.get("frontend_action", {}),
        "scheduled_interviews": updated_state.get("scheduled_interviews", {}),
        "communication_results": updated_state.get("communication_results", {}),
        "state": _sanitize_state_for_api(updated_state),
    }


@app.post("/api/workflows/{run_id}/inbound-reply")
async def process_inbound_candidate_reply(
    run_id: str,
    payload: InboundReplyRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    res = await orchestrator.process_candidate_reply(
        run_id=run_id,
        candidate_email=payload.candidate_email,
        subject=payload.subject,
        body=payload.body,
        candidate_uid=payload.candidate_uid,
    )
    return {
        "run_id": run_id,
        "candidate_uid": res.get("candidate_uid"),
        "parsed_reply": res.get("parsed_reply"),
        "status": res.get("status"),
        "current_step": res.get("current_step"),
        "scheduled_interviews": res.get("scheduled_interviews", {}),
    }


@app.post("/api/workflows/{run_id}/poll-replies")
async def poll_candidate_imap_replies(
    run_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    return await orchestrator.poll_and_process_candidate_replies(run_id)


@app.get("/api/workflows/{run_id}/slots")
def get_workflow_slots(run_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    return {
        "run_id": run_id,
        "status": record["status"],
        "slots": db.get_interview_slots(run_id),
        "scheduled_interviews": record["state"].get("scheduled_interviews", {}),
    }


@app.post("/api/workflows/{run_id}/confirm-slots")
async def confirm_slots(
    run_id: str,
    payload: SlotConfirmationRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))

    if payload.background:
        db.upsert_workflow_run(
            run_id=run_id,
            session_id=record.get("session_id"),
            user_id=record.get("user_id"),
            status="running_phase2",
            current_node="slot_confirmed_gate",
            state_data=record["state"],
        )

        async def _bg_slots():
            try:
                await orchestrator.submit_slot_confirmation(
                    run_id=run_id,
                    action=payload.action,
                    new_ical_url=payload.new_ical_url,
                    manual_slots=payload.manual_slots,
                )
            except Exception as exc:
                from orchestration import publish_live_event

                publish_live_event(run_id, {
                    "stage": "scheduling",
                    "event_type": "workflow_status",
                    "status": "failed",
                    "error": str(exc),
                })

        asyncio.create_task(_bg_slots())
        return {
            "run_id": run_id,
            "session_id": record.get("session_id"),
            "status": "running_phase2",
            "streaming": True,
        }

    updated_state = await orchestrator.submit_slot_confirmation(
        run_id=run_id,
        action=payload.action,
        new_ical_url=payload.new_ical_url,
        manual_slots=payload.manual_slots,
    )
    return {
        "run_id": run_id,
        "session_id": updated_state.get("session_id"),
        "status": updated_state.get("status"),
        "current_step": updated_state.get("current_step"),
        "requires_frontend_action": updated_state.get("requires_frontend_action", False),
        "frontend_action": updated_state.get("frontend_action", {}),
        "scheduled_interviews": updated_state.get("scheduled_interviews", {}),
        "communication_results": updated_state.get("communication_results", {}),
        "state": _sanitize_state_for_api(updated_state),
    }


@app.post("/api/workflows/{run_id}/inbound-reply")
async def process_inbound_candidate_reply(
    run_id: str,
    payload: InboundReplyRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    res = await orchestrator.process_candidate_reply(
        run_id=run_id,
        candidate_email=payload.candidate_email,
        subject=payload.subject,
        body=payload.body,
        candidate_uid=payload.candidate_uid,
    )
    return {
        "run_id": run_id,
        "candidate_uid": res.get("candidate_uid"),
        "parsed_reply": res.get("parsed_reply"),
        "status": res.get("status"),
        "current_step": res.get("current_step"),
        "scheduled_interviews": res.get("scheduled_interviews", {}),
    }


@app.post("/api/workflows/{run_id}/poll-replies")
async def poll_candidate_imap_replies(
    run_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    record = db.get_workflow_run(run_id)
    if not record:
        raise HTTPException(status_code=404, detail="Workflow run not found")
    if record.get("user_id") != current_user["id"] and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this workflow run")

    orchestrator = _build_orchestrator(record["state"].get("workflow_config"))
    return await orchestrator.poll_and_process_candidate_replies(run_id)


# ================================================================
# DASHBOARD & AUDIT LOG ENDPOINTS
# ================================================================

@app.get("/api/dashboard/bootstrap")
def dashboard_bootstrap(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Return full hydrated payload for the frontend Dashboard, Jobs, Candidates, Workflow, and Audit views."""
    user_id = int(current_user["id"])
    raw_sessions = db.get_user_sessions(user_id)
    detailed_sessions: List[Dict[str, Any]] = []
    all_audit_logs: List[Dict[str, Any]] = []
    dispatched_emails: List[Dict[str, Any]] = []

    for sess in raw_sessions:
        detail = db.get_session_details(sess["id"])
        if not detail:
            continue
        run_id = detail.get("run_id")
        run_record = db.get_workflow_run(run_id) if run_id else None
        if run_record:
            detail["workflow_state"] = _sanitize_state_for_api(run_record.get("state") or {})
        else:
            detail["workflow_state"] = detail.get("results_json") or {}

        detailed_sessions.append(detail)
        logs = db.get_audit_logs(session_id=sess["id"])
        for log in logs:
            log["job_title"] = detail.get("job_title") or detail.get("session_name")
            all_audit_logs.append(log)

        comm = detail["workflow_state"].get("communication_results") or {}
        for inv in comm.get("invitations", {}).get("sent_emails", []):
            dispatched_emails.append({
                **inv,
                "session_id": sess["id"],
                "decision": "approved",
            })
        for st in comm.get("status_notifications", {}).get("sent_emails", []):
            dispatched_emails.append({
                **st,
                "session_id": sess["id"],
                "decision": "rejected",
            })

    stats = db.get_user_statistics(user_id)
    return {
        "user": current_user,
        "sessions": detailed_sessions,
        "statistics": stats,
        "audit_logs": sorted(all_audit_logs, key=lambda x: x.get("id", 0), reverse=True),
        "dispatched_emails": dispatched_emails,
    }


@app.get("/api/dashboard/sessions")
def list_dashboard_sessions(
    search: Optional[str] = Query(default=None),
    limit: Optional[int] = Query(default=None, ge=1, le=100),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    user_id = int(current_user["id"])
    if search:
        sessions = db.search_sessions(user_id, search)
    elif limit:
        sessions = db.get_recent_sessions(user_id, limit=limit)
    else:
        sessions = db.get_user_sessions(user_id)

    stats = db.get_user_statistics(user_id)
    return {"sessions": sessions, "statistics": stats}


@app.get("/api/dashboard/sessions/{session_id}")
def get_dashboard_session(session_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    details = db.get_session_details(session_id)
    if not details:
        raise HTTPException(status_code=404, detail="Session not found")

    user_sessions = {s["id"] for s in db.get_user_sessions(int(current_user["id"]))}
    if session_id not in user_sessions and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this session")

    audit_logs = db.get_audit_logs(session_id=session_id)
    return {
        "session": details,
        "audit_logs": audit_logs,
    }


@app.get("/api/dashboard/sessions/{session_id}/audit-logs")
def get_session_audit_logs(session_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_sessions = {s["id"] for s in db.get_user_sessions(int(current_user["id"]))}
    if session_id not in user_sessions and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this session")
    return {"session_id": session_id, "audit_logs": db.get_audit_logs(session_id=session_id)}


@app.get("/api/dashboard/sessions/{session_id}/export.csv")
def export_session_csv(session_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_sessions = {s["id"] for s in db.get_user_sessions(int(current_user["id"]))}
    if session_id not in user_sessions and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized for this session")
    filename, csv_content = db.create_candidate_download_data(session_id)
    if not filename:
        raise HTTPException(status_code=404, detail="Session not found")
    return PlainTextResponse(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.delete("/api/dashboard/sessions/{session_id}")
def delete_dashboard_session(session_id: int, current_user: Dict[str, Any] = Depends(get_current_user)):
    deleted = db.delete_session(session_id, int(current_user["id"]))
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found or not authorized")
    return {"deleted": True, "session_id": session_id}


@app.get("/api/sample-data")
def get_sample_data_manifest(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Return real sample job description and resume filenames from sample_data/."""
    base_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "sample_data")
    if not os.path.isdir(base_dir):
        return {"job_description": "", "files": []}

    jd_path = os.path.join(base_dir, "job_description.txt")
    jd_text = ""
    if os.path.exists(jd_path):
        with open(jd_path, "r", encoding="utf-8") as f:
            jd_text = f.read()

    files = []
    for fname in sorted(os.listdir(base_dir)):
        if fname.lower().endswith((".pdf", ".docx", ".txt")) and fname != "job_description.txt":
            fpath = os.path.join(base_dir, fname)
            files.append({
                "name": fname,
                "size_bytes": os.path.getsize(fpath),
                "download_url": f"/api/sample-data/files/{fname}",
            })
    return {"job_description": jd_text, "files": files}


@app.get("/api/sample-data/files/{filename}")
def download_sample_resume(filename: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    safe_name = os.path.basename(filename)
    base_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "sample_data")
    target = os.path.join(base_dir, safe_name)
    if not os.path.isfile(target) or safe_name == "job_description.txt":
        raise HTTPException(status_code=404, detail="Sample file not found")
    return FileResponse(target, filename=safe_name)


@app.get("/api/settings/smtp")
def get_smtp_settings(current_user: Dict[str, Any] = Depends(get_current_user)):
    from src.agents.communication_agent import CommunicationAgent

    agent = CommunicationAgent()
    cfg = agent.smtp_config
    has_creds = bool(cfg.get("smtp_username") and cfg.get("smtp_password"))
    return {
        "sender_email": cfg.get("sender_email", ""),
        "sender_name": cfg.get("sender_name", ""),
        "smtp_server": cfg.get("smtp_server", "smtp.gmail.com"),
        "smtp_port": int(cfg.get("smtp_port", 587)),
        "smtp_username": cfg.get("smtp_username", ""),
        "has_credentials": has_creds,
        "imap_server": cfg.get("imap_server", ""),
        "imap_port": int(cfg.get("imap_port", 993)),
        "use_tls": bool(cfg.get("use_tls", True)),
        "test_mode": bool(cfg.get("test_mode", False)),
    }


@app.post("/api/settings/smtp")
def update_smtp_settings(
    payload: SmtpSettingsRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    cfg_path = os.path.join("config", "smtp_config.json")
    existing: Dict[str, Any] = {}
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                existing = json.load(f)
        except Exception:
            existing = {}

    updated = {
        "sender_email": payload.sender_email.strip(),
        "sender_name": payload.sender_name.strip() or "HireIQ Recruiting Team",
        "smtp_server": payload.smtp_server.strip(),
        "smtp_port": int(payload.smtp_port),
        "use_tls": bool(payload.use_tls),
        "test_mode": bool(payload.test_mode),
        "smtp_username": (
            payload.smtp_username.strip()
            if payload.smtp_username is not None
            else existing.get("smtp_username", "")
        ),
        "smtp_password": (
            payload.smtp_password
            if payload.smtp_password
            else existing.get("smtp_password", "")
        ),
        "imap_server": (
            payload.imap_server.strip()
            if payload.imap_server is not None
            else existing.get("imap_server", "")
        ),
        "imap_port": int(payload.imap_port),
    }
    os.makedirs(os.path.dirname(cfg_path), exist_ok=True)
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(updated, f, indent=2)

    return {
        "saved": True,
        "sender_email": updated["sender_email"],
        "sender_name": updated["sender_name"],
        "smtp_server": updated["smtp_server"],
        "smtp_port": updated["smtp_port"],
        "smtp_username": updated.get("smtp_username", ""),
        "has_credentials": bool(updated.get("smtp_username") and updated.get("smtp_password")),
        "imap_server": updated.get("imap_server", ""),
        "imap_port": updated["imap_port"],
        "use_tls": updated["use_tls"],
        "test_mode": updated["test_mode"],
    }


@app.post("/api/settings/smtp/test")
async def test_smtp_settings(
    payload: SmtpTestRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    from src.agents.communication_agent import CommunicationAgent

    agent = CommunicationAgent()
    res = await agent.send_test_email(to_email=payload.to_email.strip())
    return {
        "test_mode": bool(agent.smtp_config.get("test_mode", False)),
        "emails_sent": res.get("emails_sent", 0),
        "sent_emails": res.get("sent_emails", []),
        "failed_emails": res.get("failed_emails", []),
    }


@app.get("/api/settings/calendar")
def get_calendar_settings(current_user: Dict[str, Any] = Depends(get_current_user)):
    from src.agents.calendar_scheduling_agent import CalendarSchedulingAgent

    agent = CalendarSchedulingAgent()
    cfg = agent.calendar_config
    has_google = bool(
        (cfg.get("google_client_id") and cfg.get("google_client_secret") and cfg.get("google_refresh_token"))
        or os.getenv("GOOGLE_CALENDAR_CREDENTIALS_JSON")
        or os.path.exists(cfg.get("google_credentials_path", "config/google_calendar_credentials.json"))
    )
    return {
        "ical_url": cfg.get("ical_url", ""),
        "google_calendar_id": cfg.get("google_calendar_id", "primary"),
        "timezone": cfg.get("timezone", "Asia/Kolkata"),
        "interview_duration_minutes": int(cfg.get("interview_duration_minutes", 60)),
        "buffer_minutes": int(cfg.get("buffer_minutes", 15)),
        "work_hours_start": cfg.get("work_hours_start", "09:00"),
        "work_hours_end": cfg.get("work_hours_end", "18:00"),
        "allow_fallback_slots": bool(cfg.get("allow_fallback_slots", True)),
        "has_google_credentials": has_google,
    }


@app.post("/api/settings/calendar")
def update_calendar_settings(
    payload: CalendarSettingsRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    cfg_path = os.path.join("config", "calendar_config.json")
    existing: Dict[str, Any] = {}
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                existing = json.load(f)
        except Exception:
            existing = {}

    updated = {
        **existing,
        "timezone": payload.timezone.strip() or "Asia/Kolkata",
        "interview_duration_minutes": int(payload.interview_duration_minutes),
        "buffer_minutes": int(payload.buffer_minutes),
        "work_hours_start": payload.work_hours_start.strip() or "09:00",
        "work_hours_end": payload.work_hours_end.strip() or "18:00",
        "allow_fallback_slots": bool(payload.allow_fallback_slots),
        "ical_url": payload.ical_url.strip() if payload.ical_url is not None else existing.get("ical_url", ""),
        "google_calendar_id": (
            payload.google_calendar_id.strip()
            if payload.google_calendar_id is not None
            else existing.get("google_calendar_id", "primary")
        ),
    }
    if payload.google_client_id:
        updated["google_client_id"] = payload.google_client_id.strip()
    if payload.google_client_secret:
        updated["google_client_secret"] = payload.google_client_secret.strip()
    if payload.google_refresh_token:
        updated["google_refresh_token"] = payload.google_refresh_token.strip()

    os.makedirs(os.path.dirname(cfg_path), exist_ok=True)
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(updated, f, indent=2)

    has_google = bool(
        (updated.get("google_client_id") and updated.get("google_client_secret") and updated.get("google_refresh_token"))
        or os.getenv("GOOGLE_CALENDAR_CREDENTIALS_JSON")
        or os.path.exists(updated.get("google_credentials_path", "config/google_calendar_credentials.json"))
    )
    return {
        "saved": True,
        "ical_url": updated.get("ical_url", ""),
        "google_calendar_id": updated.get("google_calendar_id", "primary"),
        "timezone": updated["timezone"],
        "interview_duration_minutes": updated["interview_duration_minutes"],
        "buffer_minutes": updated["buffer_minutes"],
        "work_hours_start": updated["work_hours_start"],
        "work_hours_end": updated["work_hours_end"],
        "allow_fallback_slots": updated["allow_fallback_slots"],
        "has_google_credentials": has_google,
    }
