import email
from email.header import decode_header
from email.utils import parseaddr
import imaplib
import json
import re
import smtplib
import ssl
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from typing import Dict, List, Optional
from datetime import datetime
import os
import asyncio

class CommunicationAgent:
    """Agent for sending REAL interview confirmation emails"""
    
    def __init__(self, smtp_config: Optional[Dict] = None):
        # Load SMTP configuration
        self.smtp_config = smtp_config or self._load_smtp_config()
        
        # Email configuration
        self.sender_email = self.smtp_config.get("sender_email", "noreply@recruitmentsystem.com")
        self.sender_name = self.smtp_config.get("sender_name", "AI Recruitment System")
        self.smtp_server = self.smtp_config.get("smtp_server", "smtp.gmail.com")
        self.smtp_port = self.smtp_config.get("smtp_port", 587)
        self.use_tls = self.smtp_config.get("use_tls", True)
        
        # Load email templates
        self.templates = self._load_email_templates()
        
        print("✅ Communication Agent - REAL EMAIL SYSTEM")
        print(f"   📧 Sender: {self.sender_name} <{self.sender_email}>")
        print(f"   📮 SMTP: {self.smtp_server}:{self.smtp_port}")
    
    def _load_smtp_config(self) -> Dict:
        """Load SMTP configuration from file and override with environment variables if provided."""
        config_path = "config/smtp_config.json"
        default_config = {
            "sender_email": "noreply@yourcompany.com",
            "sender_name": "Recruitment System",
            "smtp_server": "smtp.gmail.com",
            "smtp_port": 587,
            "use_tls": True,
            "test_mode": False
        }
        
        merged = dict(default_config)
        try:
            if os.path.exists(config_path):
                with open(config_path, "r") as f:
                    config = json.load(f)
                print(f"   📋 Loaded SMTP config from {config_path}")
                merged = {**default_config, **config}
            else:
                print(f"   ⚠️ SMTP config not found, using defaults")
        except Exception as e:
            print(f"   ❌ Error loading SMTP config: {e}")

        if os.getenv("SMTP_SERVER"):
            merged["smtp_server"] = os.getenv("SMTP_SERVER")
        if os.getenv("SMTP_PORT"):
            merged["smtp_port"] = int(os.getenv("SMTP_PORT"))
        if os.getenv("SMTP_USERNAME"):
            merged["smtp_username"] = os.getenv("SMTP_USERNAME")
        if os.getenv("SMTP_PASSWORD"):
            merged["smtp_password"] = os.getenv("SMTP_PASSWORD")
        if os.getenv("SMTP_SENDER_EMAIL"):
            merged["sender_email"] = os.getenv("SMTP_SENDER_EMAIL")
        if os.getenv("SMTP_SENDER_NAME"):
            merged["sender_name"] = os.getenv("SMTP_SENDER_NAME")
        if os.getenv("SMTP_USE_TLS") is not None:
            merged["use_tls"] = os.getenv("SMTP_USE_TLS", "true").lower() in ("1", "true", "yes")
        if os.getenv("SMTP_TEST_MODE") is not None:
            merged["test_mode"] = os.getenv("SMTP_TEST_MODE", "false").lower() in ("1", "true", "yes")
        if os.getenv("IMAP_SERVER"):
            merged["imap_server"] = os.getenv("IMAP_SERVER")
        if os.getenv("IMAP_PORT"):
            merged["imap_port"] = int(os.getenv("IMAP_PORT"))
        if os.getenv("IMAP_USERNAME"):
            merged["imap_username"] = os.getenv("IMAP_USERNAME")
        if os.getenv("IMAP_PASSWORD"):
            merged["imap_password"] = os.getenv("IMAP_PASSWORD")

        if not merged.get("imap_server") and merged.get("smtp_server"):
            smtp_srv = str(merged["smtp_server"])
            merged["imap_server"] = smtp_srv.replace("smtp.", "imap.", 1) if smtp_srv.startswith("smtp.") else smtp_srv
        merged.setdefault("imap_port", 993)
        return merged
    
    def reload_config(self) -> Dict:
        """Reload SMTP configuration from disk/environment."""
        self.smtp_config = self._load_smtp_config()
        self.sender_email = self.smtp_config.get("sender_email", "noreply@recruitmentsystem.com")
        self.sender_name = self.smtp_config.get("sender_name", "AI Recruitment System")
        self.smtp_server = self.smtp_config.get("smtp_server", "smtp.gmail.com")
        self.smtp_port = int(self.smtp_config.get("smtp_port", 587))
        self.use_tls = bool(self.smtp_config.get("use_tls", True))
        return self.smtp_config

    def _write_outbox_eml(self, to_email: str, subject: str, body: str, status_tag: str) -> Optional[str]:
        """Persist a real RFC-2822 .eml message in output/outbox for auditability."""
        try:
            outbox_dir = os.path.join("output", "outbox")
            os.makedirs(outbox_dir, exist_ok=True)
            msg = MIMEMultipart("alternative")
            msg["From"] = f"{self.sender_name} <{self.sender_email}>"
            msg["To"] = to_email
            msg["Subject"] = subject
            msg["X-HireIQ-Delivery-Mode"] = status_tag
            msg.attach(MIMEText(body, "plain"))
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
            safe_to = "".join(ch if ch.isalnum() else "_" for ch in to_email.split("@")[0])[:24] or "candidate"
            eml_path = os.path.join(outbox_dir, f"{stamp}_{safe_to}.eml")
            with open(eml_path, "w", encoding="utf-8") as f:
                f.write(msg.as_string())
            return eml_path
        except Exception:
            return None

    def _load_email_templates(self) -> Dict:
        """Load email templates from CWD or project config directory."""
        candidates = [
            "config/email_templates.json",
            os.path.join(
                os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                "config",
                "email_templates.json",
            ),
        ]
        for path in candidates:
            if os.path.exists(path):
                try:
                    with open(path, "r", encoding="utf-8") as f:
                        return json.load(f)
                except Exception:
                    pass
        print("⚠️ Email templates not found, using defaults")
        return self._get_default_templates()
    
    def _get_default_templates(self) -> Dict:
        """Default email templates"""
        return {
            "in_person": {
                "subject": "Interview Confirmed: {job_title} at {company_name}",
                "body": "Dear {candidate_name},\n\nYour interview has been scheduled.\n\n**Interview Details:**\n- Position: {job_title}\n- Date: {interview_date}\n- Time: {interview_time}\n- Duration: {duration_minutes} minutes\n- Location: {location}\n- Interview Panel: {panel_members}\n\n**Location:**\n{location_details}\n\n**Please Bring:**\n1. Resume copy\n2. ID proof\n3. Relevant documents\n\n**Reschedule:** Contact us 24 hours before.\n\nBest regards,\n{company_name} Hiring Team\n\n---\nAutomated message - Do not reply"
            },
            "online": {
                "subject": "Interview Confirmed: {job_title} at {company_name}",
                "body": "Dear {candidate_name},\n\nYour online interview has been scheduled.\n\n**Interview Details:**\n- Position: {job_title}\n- Date: {interview_date}\n- Time: {interview_time}\n- Duration: {duration_minutes} minutes\n- Mode: {meeting_platform}\n- Join Link: {meeting_link}\n- Interview Panel: {panel_members}\n\n**To Join:**\n1. Click link at scheduled time: {meeting_link}\n2. Test audio/video beforehand\n3. Join 5 minutes early\n\n**Preparation:**\n1. Review job description\n2. Have resume ready\n3. Stable internet connection\n\n**Reschedule:** Contact us 24 hours before.\n\nBest regards,\n{company_name} Hiring Team\n\n---\nAutomated message - Do not reply"
            },
            "rejected": {
                "subject": "Application Update: {job_title} at {company_name}",
                "body": "Dear {candidate_name},\n\nThank you for applying for {job_title} at {company_name}. At this time, we are not moving forward with your application.\n\nBest regards,\n{company_name} Hiring Team"
            },
            "hold": {
                "subject": "Application Status Update: {job_title} at {company_name}",
                "body": "Dear {candidate_name},\n\nYour application for {job_title} at {company_name} is currently on hold pending further review.\n\nBest regards,\n{company_name} Hiring Team"
            }
        }
    
    @staticmethod
    def _render_custom_text(template_text: str, **values: object) -> str:
        """Safely interpolate supported placeholders if present in custom templates."""
        class _SafeDict(dict):
            def __missing__(self, key: str) -> str:
                return "{" + key + "}"

        try:
            return template_text.format_map(_SafeDict({k: "" if v is None else v for k, v in values.items()}))
        except Exception:
            return template_text

    @staticmethod
    def _finalize_email_results(results: Dict, empty_status: str = "failed") -> Dict:
        """Compute aggregate delivery status from sent and failed email lists."""
        if results["total_candidates"] == 0:
            results["status"] = empty_status
        elif results["failed_emails"] and results["emails_sent"]:
            results["status"] = "partial_success"
        elif results["emails_sent"] == results["total_candidates"]:
            results["status"] = "success"
        else:
            results["status"] = "failed"
        return results

    async def send_interview_confirmation(
        self,
        scheduled_interviews: List[Dict],
        interview_mode: str = "online",
        location: str = None,
        company_name: str = "Our Company",
        panel_members: str = "Interview Panel",
        job_title: str = "Position",
        max_concurrency: int = 5,
    ) -> Dict:
        """
        5. Communication Agent - Sends email confirmations concurrently using templates.
        Supports both test mode (logs only) and real email mode.
        """
        print(f"\n📧 SENDING REAL CONFIRMATION EMAILS")
        print(f"   Mode: {interview_mode}")
        print(f"   Company: {company_name}")

        if interview_mode == "in_person" and location:
            print(f"   Location: {location}")

        template_key = "online" if interview_mode == "online" else "in_person"
        template = self.templates.get(template_key)
        if not template:
            return {"error": f"Template {template_key} not found"}

        results = {
            "status": "started",
            "template_used": template_key,
            "total_candidates": len(scheduled_interviews),
            "emails_sent": 0,
            "failed_emails": [],
            "sent_emails": [],
        }

        test_mode = self.smtp_config.get("test_mode", False)
        if test_mode:
            print("   ⚠️ TEST MODE: Emails logged but not sent")
        else:
            print("   🚀 REAL MODE: Sending actual emails")

        semaphore = asyncio.Semaphore(max(1, max_concurrency))

        async def _dispatch_one(interview: Dict) -> tuple[bool, Dict]:
            candidate_email = (interview.get("candidate_email") or "").strip()
            candidate_name = interview.get("candidate_name", "Candidate")

            if not candidate_email:
                print(f"   ❌ No email for {candidate_name}")
                return False, {"candidate": candidate_name, "reason": "No email address"}

            try:
                email_content = self._prepare_email_content(
                    template=template,
                    interview=interview,
                    interview_mode=interview_mode,
                    location=location,
                    company_name=company_name,
                    panel_members=panel_members,
                    job_title=job_title,
                )
                placeholder_vars = {
                    "candidate_name": candidate_name,
                    "job_title": job_title,
                    "company_name": company_name,
                    "interview_date": interview.get("interview_date", "TBD"),
                    "interview_time": interview.get("interview_time", "TBD"),
                    "duration_minutes": interview.get("duration_minutes", 60),
                    "meeting_link": interview.get("meeting_link", ""),
                    "location": location or "Online",
                    "panel_members": panel_members,
                }
                if interview.get("custom_subject"):
                    email_content["subject"] = self._render_custom_text(interview["custom_subject"], **placeholder_vars)
                if interview.get("custom_body"):
                    email_content["body"] = self._render_custom_text(interview["custom_body"], **placeholder_vars)

                if test_mode:
                    print(f"   📨 [TEST] Would send to: {candidate_name} <{candidate_email}>")
                    print(f"   📝 Subject: {email_content['subject']}")
                    email_status = "test_mode"
                else:
                    async with semaphore:
                        email_status = await self._send_real_email(
                            to_email=candidate_email,
                            subject=email_content["subject"],
                            body=email_content["body"],
                        )

                if email_status in ["sent", "test_mode"]:
                    eml_path = self._write_outbox_eml(
                        candidate_email,
                        email_content["subject"],
                        email_content["body"],
                        email_status,
                    )
                    status_icon = "📝" if email_status == "test_mode" else "✅"
                    print(f"   {status_icon} {candidate_name}")
                    return True, {
                        "candidate": candidate_name,
                        "candidate_uid": interview.get("candidate_uid", ""),
                        "email": candidate_email,
                        "decision": "approved",
                        "subject": email_content["subject"],
                        "body": email_content["body"],
                        "scheduled_slot": f"{interview.get('interview_date', '')} {interview.get('interview_time', '')}".strip(),
                        "sent_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                        "status": email_status,
                        "eml_path": eml_path,
                    }

                print(f"   ❌ {candidate_name}: {email_status}")
                return False, {"candidate": candidate_name, "reason": email_status}
            except Exception as e:
                error_msg = str(e)
                print(f"   ❌ Error for {candidate_name}: {error_msg}")
                return False, {"candidate": candidate_name, "reason": f"Exception: {error_msg}"}

        outcomes = await asyncio.gather(*[_dispatch_one(iv) for iv in scheduled_interviews])
        for ok, payload in outcomes:
            if ok:
                results["emails_sent"] += 1
                results["sent_emails"].append(payload)
            else:
                results["failed_emails"].append(payload)

        self._finalize_email_results(results, empty_status="success")
        print(f"   📊 Results: {results['emails_sent']} sent, {len(results['failed_emails'])} failed")
        return results

    async def send_status_notifications(
        self,
        status_candidates: List[Dict],
        company_name: str = "Our Company",
        job_title: str = "Position",
        max_concurrency: int = 5,
    ) -> Dict:
        """
        6. Communication Agent - Concurrent status notifications for REJECT / HOLD decisions.
        """
        defaults = self._get_default_templates()
        test_mode = self.smtp_config.get("test_mode", False)

        results = {
            "status": "started",
            "total_candidates": len(status_candidates),
            "emails_sent": 0,
            "sent_emails": [],
            "failed_emails": [],
        }

        semaphore = asyncio.Semaphore(max(1, max_concurrency))

        async def _dispatch_status(candidate: Dict) -> tuple[bool, Dict]:
            decision = (candidate.get("decision") or "").upper()
            template_key = "rejected" if decision == "REJECT" else "hold"
            template = self.templates.get(template_key) or defaults[template_key]

            name = candidate.get("candidate_name", "Candidate")
            email = (candidate.get("candidate_email") or "").strip()
            if not email:
                return False, {
                    "candidate": name,
                    "candidate_uid": candidate.get("candidate_uid"),
                    "decision": decision,
                    "reason": "No email address",
                }

            raw_custom_subject = candidate.get("custom_subject")
            raw_custom_body = candidate.get("custom_body")
            subject = (
                self._render_custom_text(
                    raw_custom_subject,
                    candidate_name=name,
                    job_title=job_title,
                    company_name=company_name,
                )
                if raw_custom_subject
                else template["subject"].format(job_title=job_title, company_name=company_name)
            )
            body = (
                self._render_custom_text(
                    raw_custom_body,
                    candidate_name=name,
                    job_title=job_title,
                    company_name=company_name,
                )
                if raw_custom_body
                else template["body"].format(candidate_name=name, job_title=job_title, company_name=company_name)
            )

            if test_mode:
                email_status = "test_mode"
            else:
                async with semaphore:
                    email_status = await self._send_real_email(to_email=email, subject=subject, body=body)

            if email_status in ("sent", "test_mode"):
                eml_path = self._write_outbox_eml(email, subject, body, email_status)
                return True, {
                    "candidate": name,
                    "candidate_uid": candidate.get("candidate_uid"),
                    "email": email,
                    "decision": decision,
                    "subject": subject,
                    "body": body,
                    "sent_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                    "status": email_status,
                    "eml_path": eml_path,
                }

            return False, {
                "candidate": name,
                "candidate_uid": candidate.get("candidate_uid"),
                "decision": decision,
                "reason": email_status,
            }

        outcomes = await asyncio.gather(*[_dispatch_status(c) for c in status_candidates])
        for ok, payload in outcomes:
            if ok:
                results["emails_sent"] += 1
                results["sent_emails"].append(payload)
            else:
                results["failed_emails"].append(payload)

        return self._finalize_email_results(results, empty_status="skipped")
    
    def _prepare_email_content(self, 
                              template: Dict, 
                              interview: Dict,
                              interview_mode: str,
                              location: str = None,
                              company_name: str = "Our Company",
                              panel_members: str = "Interview Panel",
                              job_title: str = "Position") -> Dict:
        """Prepare email subject and body"""
        
        # Get video meeting link and derive truthful meeting platform label
        meeting_link = interview.get("meeting_link", "")
        lower_link = meeting_link.lower()
        if "meet.google.com" in lower_link:
            meeting_platform = "Google Meet"
        elif "meet.jit.si" in lower_link:
            meeting_platform = "Jitsi Meet"
        elif interview_mode == "online":
            meeting_platform = "Online Video Interview"
        else:
            meeting_platform = "In-Person Interview"
        
        # Prepare location details
        location_details = location or "Details will be shared separately"
        if interview_mode == "online" and not meeting_link:
            meeting_link = "Link will be provided separately"
        
        # Format subject
        subject = template["subject"].format(
            job_title=job_title,
            company_name=company_name
        )
        
        # Format body
        format_vars = {
            "candidate_name": interview.get("candidate_name", "Candidate"),
            "job_title": job_title,
            "interview_date": interview.get("interview_date", "Date"),
            "interview_time": interview.get("interview_time", "Time"),
            "duration_minutes": interview.get("duration_minutes", 60),
            "location": location or "To be determined",
            "location_details": location_details,
            "meeting_link": meeting_link,
            "meeting_platform": meeting_platform,
            "panel_members": panel_members,
            "company_name": company_name,
        }
        body = template["body"].format(**format_vars)
        
        return {
            "subject": subject,
            "body": body,
            "to_email": interview.get("candidate_email"),
            "candidate_name": interview.get("candidate_name")
        }
    
    async def _send_real_email(self, to_email: str, subject: str, body: str) -> str:
        """Send REAL email using SMTP (STARTTLS or SSL)."""
        try:
            msg = MIMEMultipart('alternative')
            msg['From'] = f"{self.sender_name} <{self.sender_email}>"
            msg['To'] = to_email
            msg['Subject'] = subject
            msg['Reply-To'] = self.sender_email

            text_part = MIMEText(body, 'plain')
            msg.attach(text_part)

            smtp_username = self.smtp_config.get("smtp_username")
            smtp_password = self.smtp_config.get("smtp_password")

            if not smtp_username or not smtp_password:
                return "SMTP credentials not configured"

            # Offload blocking SMTP I/O to worker thread so concurrent dispatches don't stall the event loop
            def _smtp_send() -> None:
                context = ssl.create_default_context()
                port = int(self.smtp_port)
                if port == 465:
                    with smtplib.SMTP_SSL(self.smtp_server, port, context=context, timeout=15) as server:
                        server.login(smtp_username, smtp_password)
                        server.send_message(msg)
                else:
                    with smtplib.SMTP(self.smtp_server, port, timeout=15) as server:
                        server.ehlo()
                        if self.use_tls:
                            server.starttls(context=context)
                            server.ehlo()
                        server.login(smtp_username, smtp_password)
                        server.send_message(msg)

            await asyncio.to_thread(_smtp_send)

            return "sent"

        except smtplib.SMTPAuthenticationError:
            return "SMTP authentication failed - check username/password"
        except smtplib.SMTPException as e:
            return f"SMTP error: {str(e)}"
        except Exception as e:
            return f"Email error: {str(e)}"
    
    async def send_test_email(self, to_email: str = "test@example.com") -> Dict:
        """Send test email to verify SMTP setup"""
        print("\n🧪 SENDING TEST EMAIL")
        
        test_interview = {
            "candidate_name": "Test Candidate",
            "candidate_email": to_email,
            "interview_date": "2024-12-31",
            "interview_time": "02:00 PM",
            "duration_minutes": 60,
            "meeting_link": "https://meet.google.com/test-room"
        }
        
        return await self.send_interview_confirmation(
            scheduled_interviews=[test_interview],
            interview_mode="online",
            company_name="Test Company",
            panel_members="Test Interviewer",
            job_title="Test Position"
        )

    @staticmethod
    def parse_candidate_reply(
        subject: str,
        body: str,
        llm_helper: Optional[object] = None,
    ) -> Dict:
        """
        Parse an inbound candidate email reply to classify intent ('confirm' | 'reschedule' | 'decline')
        and extract any requested alternate date/time.
        """
        if llm_helper is not None and hasattr(llm_helper, "classify_candidate_reply"):
            try:
                llm_res = llm_helper.classify_candidate_reply(subject, body)  # type: ignore[attr-defined]
                if isinstance(llm_res, dict) and llm_res.get("intent") in ("confirm", "reschedule", "decline"):
                    return {
                        "intent": llm_res["intent"],
                        "proposed_date": llm_res.get("proposed_date"),
                        "proposed_time": llm_res.get("proposed_time"),
                        "summary": llm_res.get("summary") or f"Candidate reply classified as {llm_res['intent']}.",
                        "parser": "llm",
                    }
            except Exception:
                pass

        combined = f"{subject}\n{body}".lower()
        reschedule_markers = (
            "reschedule", "another time", "different time", "different slot", "alternate",
            "not available", "unavailable", "conflict", "cannot make", "can't make",
            "move the interview", "later date", "next week", "instead", "prefer",
        )
        decline_markers = (
            "withdraw", "not interested", "accepted another", "decline the interview",
            "no longer looking", "pass on this", "cannot proceed",
        )
        confirm_markers = (
            "confirm", "confirmed", "works for me", "looks good", "see you", "i will attend",
            "count me in", "accept", "available at that time", "that slot works", "sounds good",
        )

        date_match = re.search(
            r"\b(\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,\s*\d{4})?|tomorrow|monday|tuesday|wednesday|thursday|friday)\b",
            combined,
            re.IGNORECASE,
        )
        time_match = re.search(
            r"\b((?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm))?|\d{1,2}\s*(?:am|pm))\b",
            combined,
            re.IGNORECASE,
        )
        proposed_date = date_match.group(1) if date_match else None
        proposed_time = time_match.group(1).upper() if time_match else None

        if any(m in combined for m in decline_markers):
            intent = "decline"
        elif any(m in combined for m in reschedule_markers) or (proposed_date and "confirm" not in combined):
            intent = "reschedule"
        elif any(m in combined for m in confirm_markers):
            intent = "confirm"
        else:
            intent = "reschedule" if (proposed_date or proposed_time) else "confirm"

        return {
            "intent": intent,
            "proposed_date": proposed_date,
            "proposed_time": proposed_time,
            "summary": f"Detected '{intent}' intent from candidate email"
            + (f" (requested {proposed_date or ''} {proposed_time or ''})".rstrip() if (proposed_date or proposed_time) else "."),
            "parser": "deterministic",
        }

    @staticmethod
    def _decode_mime_header(raw_val: Optional[str]) -> str:
        if not raw_val:
            return ""
        parts = decode_header(raw_val)
        out = []
        for chunk, enc in parts:
            if isinstance(chunk, bytes):
                out.append(chunk.decode(enc or "utf-8", errors="replace"))
            else:
                out.append(str(chunk))
        return "".join(out)

    @staticmethod
    def _extract_email_body(msg: email.message.Message) -> str:
        if msg.is_multipart():
            for part in msg.walk():
                ctype = part.get_content_type()
                if ctype == "text/plain" and "attachment" not in str(part.get("Content-Disposition", "")).lower():
                    payload = part.get_payload(decode=True)
                    if payload is not None:
                        return payload.decode(part.get_content_charset() or "utf-8", errors="replace")
        else:
            payload = msg.get_payload(decode=True)
            if payload is not None:
                return payload.decode(msg.get_content_charset() or "utf-8", errors="replace")
        return ""

    async def poll_imap_replies(self, expected_emails: Optional[List[str]] = None, limit: int = 25) -> Dict:
        """Poll configured IMAP inbox for unseen candidate replies."""
        imap_server = self.smtp_config.get("imap_server")
        imap_port = int(self.smtp_config.get("imap_port", 993))
        username = self.smtp_config.get("imap_username") or self.smtp_config.get("smtp_username")
        password = self.smtp_config.get("imap_password") or self.smtp_config.get("smtp_password")

        if not imap_server or not username or not password:
            return {
                "configured": False,
                "replies": [],
                "reason": "IMAP credentials not configured",
            }

        expected_set = {e.strip().lower() for e in (expected_emails or []) if e and e.strip()}

        def _fetch_sync() -> List[Dict]:
            collected: List[Dict] = []
            with imaplib.IMAP4_SSL(imap_server, imap_port) as mail:
                mail.login(username, password)
                mail.select("INBOX")
                status, data = mail.search(None, "UNSEEN")
                if status != "OK" or not data or not data[0]:
                    return collected
                msg_ids = data[0].split()[-limit:]
                for msg_id in msg_ids:
                    res_status, msg_data = mail.fetch(msg_id, "(RFC822)")
                    if res_status != "OK" or not msg_data or not isinstance(msg_data[0], tuple):
                        continue
                    msg = email.message_from_bytes(msg_data[0][1])
                    sender = parseaddr(msg.get("From", ""))[1].strip().lower()
                    if expected_set and sender not in expected_set:
                        continue
                    subject = self._decode_mime_header(msg.get("Subject", ""))
                    body = self._extract_email_body(msg)
                    collected.append({
                        "sender_email": sender,
                        "subject": subject,
                        "body": body,
                    })
            return collected

        try:
            replies = await asyncio.to_thread(_fetch_sync)
            return {"configured": True, "replies": replies}
        except Exception as e:
            return {"configured": True, "replies": [], "error": str(e)}

# Test function
async def main():
    """Test the CommunicationAgent"""
    agent = CommunicationAgent()
    
    # Test with sample data
    test_interviews = [
        {
            "candidate_name": "John Doe",
            "candidate_email": "test@example.com",
            "interview_date": "2024-12-15",
            "interview_time": "10:00 AM",
            "duration_minutes": 60,
            "meeting_link": "https://meet.google.com/abc-defg-hij"
        }
    ]
    
    print("Testing online interview emails...")
    result = await agent.send_interview_confirmation(
        scheduled_interviews=test_interviews,
        interview_mode="online",
        company_name="TechCorp Inc.",
        panel_members="Technical Lead & HR Manager",
        job_title="Senior Developer"
    )
    
    print(f"\nTest result: {result['status']}")
    print(f"Emails sent: {result['emails_sent']}")

if __name__ == "__main__":
    asyncio.run(main())