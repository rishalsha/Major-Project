"""
Resume Parsing & Anonymization Agent (Workflow 1/2 - Parallel Preparation Track)
Extracts structured fields (skills, education, experience) and masks identity/PII fields
while isolating unmasked contact/verification links in a keyed PII vault.
"""

import os
import re
from typing import Any, Dict, List, Optional, Tuple

from src.utils.file_parser import ResumeParser
from src.utils.link_extractor import extract_permitted_profile_links


class ResumeParserAnonymizerAgent:
    """Parses resumes into structured profiles and masks PII fields for bias-free evaluation."""

    KNOWN_SKILLS = [
        "python", "java", "javascript", "typescript", "react", "angular", "vue",
        "node.js", "nodejs", "fastapi", "django", "flask", "sql", "postgresql",
        "mysql", "mongodb", "redis", "docker", "kubernetes", "aws", "azure", "gcp",
        "git", "ci/cd", "linux", "langchain", "langgraph", "pytorch", "tensorflow",
        "scikit-learn", "pandas", "numpy", "machine learning", "deep learning",
        "nlp", "rest api", "graphql", "html", "css", "tailwind", "c++", "go", "rust",
    ]

    EDUCATION_PATTERNS = [
        r"\b(b\.?tech|b\.?e\.?|b\.?s\.?|bachelor(?:'s)?(?:\s+of\s+[a-z\s]+)?)\b",
        r"\b(m\.?tech|m\.?s\.?|m\.?sc\.?|master(?:'s)?(?:\s+of\s+[a-z\s]+)?)\b",
        r"\b(ph\.?d\.?|doctorate)\b",
        r"\b(mba|bca|mca)\b",
    ]

    def __init__(self):
        self.parser = ResumeParser()

    @staticmethod
    def _extract_email(text: str) -> str:
        match = re.search(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", text)
        return match.group(0) if match else ""

    @staticmethod
    def _extract_phone(text: str) -> str:
        match = re.search(r"(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}", text)
        return match.group(0).strip() if match else ""

    @staticmethod
    def _extract_candidate_name(text: str, filename: str) -> str:
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        for line in lines[:5]:
            # Skip lines that look like headers, emails, urls, or phone numbers
            if "@" in line or "http" in line.lower() or re.search(r"\d{4,}", line):
                continue
            if re.match(r"^(resume|curriculum vitae|cv|profile|summary)$", line, re.IGNORECASE):
                continue
            cleaned = re.sub(r"[^A-Za-z\s.'-]", "", line).strip()
            words = cleaned.split()
            if 1 <= len(words) <= 4 and all(len(w) >= 2 for w in words):
                return cleaned
        stem = os.path.splitext(os.path.basename(filename))[0]
        stem = re.sub(r"(?i)[_-]?(resume|cv)$", "", stem).replace("_", " ").replace("-", " ").strip()
        return stem or "Candidate"

    @staticmethod
    def _extract_profile_links(text: str) -> Dict[str, Any]:
        return extract_permitted_profile_links(text)

    def _extract_skills(self, text: str) -> List[str]:
        lowered = text.lower()
        found: List[str] = []
        for skill in self.KNOWN_SKILLS:
            if re.search(rf"(?<![a-z0-9]){re.escape(skill)}(?![a-z0-9])", lowered):
                found.append(skill.title() if len(skill) > 3 else skill.upper())
        return found

    @staticmethod
    def _extract_location(text: str) -> str:
        """Extract candidate city/region or remote preference from resume header lines."""
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        for line in lines[:12]:
            explicit = re.search(
                r"(?:location|address|city|based\s+in)\s*[:\-]\s*([A-Za-z0-9\s,.-]{2,50})",
                line,
                re.IGNORECASE,
            )
            if explicit:
                val = explicit.group(1).split("|")[0].strip(" ,.-")
                if val:
                    return val[:60]

            for part in re.split(r"\s*[|•·]\s*", line):
                p = part.strip()
                if not p or "@" in p or "http" in p.lower() or re.search(r"\d{5,}", p):
                    continue
                if re.match(r"^(?:remote|hybrid)$", p, re.IGNORECASE):
                    return p.title()
                city_match = re.match(
                    r"^([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?,\s*(?:[A-Z]{2}|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?))$",
                    p,
                )
                if city_match:
                    return city_match.group(1)[:60]
        return "Not specified"

    def _extract_education(self, text: str) -> List[str]:
        matches: List[str] = []
        for line in text.splitlines():
            for pattern in self.EDUCATION_PATTERNS:
                if re.search(pattern, line, re.IGNORECASE):
                    cleaned = line.strip()
                    if cleaned and cleaned not in matches:
                        matches.append(cleaned[:140])
                    break
        return matches[:5]

    @staticmethod
    def _extract_experience_years(text: str) -> float:
        matches = re.findall(r"(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience", text, re.IGNORECASE)
        if not matches:
            matches = re.findall(r"experience\s*[:\-]?\s*(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)", text, re.IGNORECASE)
        if matches:
            return max(float(m) for m in matches)
        return 0.0

    @staticmethod
    def _extract_experience_highlights(text: str) -> List[str]:
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        highlights: List[str] = []
        for line in lines:
            if any(token in line.lower() for token in ("engineer", "developer", "intern", "manager", "analyst", "lead", "architect", "built", "designed", "implemented")):
                highlights.append(line[:180])
            if len(highlights) >= 8:
                break
        return highlights

    def anonymize_text(self, text: str, pii: Dict[str, Any], candidate_uid: str) -> str:
        """Mask identity fields in resume text."""
        masked = text

        # Mask exact extracted PII first
        name = (pii.get("name") or "").strip()
        if name and len(name) >= 3:
            masked = re.sub(re.escape(name), f"[{candidate_uid}]", masked, flags=re.IGNORECASE)
            for part in name.split():
                if len(part) >= 3:
                    masked = re.sub(rf"\b{re.escape(part)}\b", "[REDACTED_NAME]", masked, flags=re.IGNORECASE)

        if pii.get("email"):
            masked = masked.replace(pii["email"], "[REDACTED_EMAIL]")
        if pii.get("phone"):
            masked = masked.replace(pii["phone"], "[REDACTED_PHONE]")

        # Regex safety net for any remaining PII
        masked = re.sub(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b", "[REDACTED_EMAIL]", masked)
        masked = re.sub(r"(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}", "[REDACTED_PHONE]", masked)
        masked = re.sub(r"https?://(?:www\.)?(?:github|linkedin)\.com/[^\s]+", "[REDACTED_PROFILE_URL]", masked, flags=re.IGNORECASE)
        masked = re.sub(r"(?:github|linkedin)\.com/[^\s]+", "[REDACTED_PROFILE_URL]", masked, flags=re.IGNORECASE)
        links = pii.get("profile_links") or {}
        for url in [links.get("portfolio"), *(links.get("other_links") or [])]:
            if url:
                masked = masked.replace(url, "[REDACTED_PROFILE_URL]")
        masked = re.sub(r"\b(?:Mr|Mrs|Ms|Miss|Dr)\.\s*", "", masked, flags=re.IGNORECASE)
        masked = re.sub(r"\b(?:he|she|him|her|his|hers)\b", "[PRONOUN]", masked, flags=re.IGNORECASE)
        return masked

    @staticmethod
    def verify_no_pii_leak(anonymized_text: str, pii: Dict[str, Any]) -> Tuple[bool, List[str]]:
        """Check that sensitive PII values do not appear in anonymized text."""
        leaks: List[str] = []
        if pii.get("email") and pii["email"].lower() in anonymized_text.lower():
            leaks.append("email")
        if pii.get("phone") and pii["phone"] in anonymized_text:
            leaks.append("phone")
        name = (pii.get("name") or "").strip()
        if name and len(name) >= 3 and name.lower() in anonymized_text.lower():
            leaks.append("full_name")
        for key in ("github", "linkedin"):
            url = pii.get("profile_links", {}).get(key)
            if url and url.lower() in anonymized_text.lower():
                leaks.append(f"{key}_url")
        return len(leaks) == 0, leaks

    def parse_and_anonymize_batch(self, file_paths: List[str]) -> Dict[str, Any]:
        """Parse resumes and return anonymized candidate payloads + isolated PII vault."""
        parsed_candidates: List[Dict[str, Any]] = []
        pii_vault: Dict[str, Dict[str, Any]] = {}
        parse_errors: List[Dict[str, Any]] = []

        for idx, file_path in enumerate(sorted(file_paths), start=1):
            filename = os.path.basename(file_path)
            raw_text = self.parser.parse_resume(file_path)
            if not raw_text:
                parse_errors.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "Failed to extract text during parsing",
                })
                continue

            candidate_uid = f"CAND-{idx:03d}"
            name = self._extract_candidate_name(raw_text, filename)
            email = self._extract_email(raw_text)
            phone = self._extract_phone(raw_text)
            profile_links = self._extract_profile_links(raw_text)

            pii_record = {
                "candidate_uid": candidate_uid,
                "name": name,
                "email": email,
                "phone": phone,
                "profile_links": profile_links,
                "file": file_path,
                "filename": filename,
            }
            pii_vault[candidate_uid] = pii_record

            skills = self._extract_skills(raw_text)
            education = self._extract_education(raw_text)
            location = self._extract_location(raw_text)
            experience_years = self._extract_experience_years(raw_text)
            experience_highlights = self._extract_experience_highlights(raw_text)
            anonymized_text = self.anonymize_text(raw_text, pii_record, candidate_uid)
            pii_clean, leaks = self.verify_no_pii_leak(anonymized_text, pii_record)

            parsed_candidates.append({
                "candidate_uid": candidate_uid,
                "file": file_path,
                "filename": filename,
                "skills": skills,
                "education": education,
                "location": location,
                "experience_years": experience_years,
                "experience_highlights": experience_highlights,
                "anonymized_text": anonymized_text,
                "anonymized_profile": {
                    "candidate_uid": candidate_uid,
                    "skills": skills,
                    "education": education,
                    "location": location,
                    "experience_years": experience_years,
                    "experience_highlights": experience_highlights,
                },
                "anonymization_verified": pii_clean,
                "pii_leak_fields": leaks,
            })

        return {
            "status": "completed",
            "parsed_candidates": parsed_candidates,
            "pii_vault": pii_vault,
            "parse_errors": parse_errors,
            "summary": {
                "parsed_count": len(parsed_candidates),
                "error_count": len(parse_errors),
                "all_anonymized": all(c["anonymization_verified"] for c in parsed_candidates),
            },
        }
