import asyncio
import os
import json
import re
from typing import Dict, List, Any, Optional, Callable
from src.utils.file_parser import ResumeParser
from src.utils.llm_helper import LLMHelper

class ResumeScreeningAgent:
    def __init__(self, use_llm: bool = True):
        self.use_llm = use_llm
        if use_llm:
            self.llm_helper = LLMHelper()
        self.parser = ResumeParser()
        
        if use_llm and self.llm_helper.is_available():
            print("✅ LLM screening enabled and available")
        elif use_llm:
            print("⚠️ LLM screening enabled but not available")

    def screen_resume(self, resume_path: str, job_description: str) -> Dict[str, Any]:
        """Screen a single resume and extract comprehensive information"""
        try:
            # Parse resume
            resume_text = self.parser.parse_resume(resume_path)
            if not resume_text:
                return {
                    "file": resume_path,
                    "filename": os.path.basename(resume_path),
                    "eligible": False,
                    "reason": "Could not parse resume text",
                    "error": True
                }

            # Use LLM for screening if available
            if self.use_llm and self.llm_helper.is_available():
                result = self.llm_helper.screen_eligibility(resume_text, job_description)
                result["file"] = resume_path
                result["filename"] = os.path.basename(resume_path)
                result["resume_text_preview"] = resume_text[:500] + "..." if len(resume_text) > 500 else resume_text
                return result
            else:
                # Fallback if LLM not available
                return {
                    "file": resume_path,
                    "filename": os.path.basename(resume_path),
                    "eligible": False,
                    "reason": "LLM screening not available",
                    "meets_minimum_requirements": False
                }
                
        except Exception as e:
            return {
                "file": resume_path,
                "filename": os.path.basename(resume_path),
                "eligible": False,
                "reason": f"Screening error: {str(e)}",
                "error": True
            }

    def bulk_screen(self, resume_paths: List[str], job_description: str) -> Dict[str, Any]:
        """Bulk screen all resumes - returns ONLY eligible candidates"""
        eligible_resumes = []
        ineligible_resumes = []
        errors = []
        total = len(resume_paths)
        
        print(f"🔍 Screening {total} resumes for eligibility...")
        print("🎯 Output: ONLY eligible resumes will be passed to Background Check Agent")
        
        for i, resume_path in enumerate(resume_paths, 1):
            filename = os.path.basename(resume_path)
            print(f"   {i}/{total}: {filename}")
            
            result = self.screen_resume(resume_path, job_description)
            
            if result.get("error"):
                errors.append(result)
                print(f"      ❌ ERROR - {result.get('reason', 'Unknown error')}")
            elif result.get("eligible"):
                eligible_resumes.append(result)
                # Show profile links if available
                profile_info = ""
                if result.get("profile_links", {}).get("linkedin"):
                    profile_info += " | LinkedIn: ✅"
                if result.get("profile_links", {}).get("github"):
                    profile_info += " | GitHub: ✅"
                
                print(f"      ✅ ELIGIBLE{profile_info}")
            else:
                ineligible_resumes.append(result)
                print(f"      ❌ INELIGIBLE - {result.get('reason', 'Does not meet requirements')}")
        
        return {
            "eligible_candidates": eligible_resumes,  # Only these go to background agent
            "ineligible_candidates": ineligible_resumes,
            "errors": errors,
            "summary": {
                "total_screened": total,
                "eligible_count": len(eligible_resumes),
                "ineligible_count": len(ineligible_resumes),
                "error_count": len(errors)
            }
        }

    def _heuristic_anonymized_screen(
        self,
        candidate: Dict[str, Any],
        jd_analysis: Dict[str, Any],
        job_description: str,
    ) -> Dict[str, Any]:
        """Deterministic semantic/keyword + evidence fallback when LLM is disabled or unavailable."""
        anon_text = candidate.get("anonymized_text", "")
        skills = candidate.get("skills", [])
        requirements = jd_analysis.get("requirements") or []
        if not requirements and job_description:
            requirements = [
                token
                for token in ("python", "sql", "fastapi", "react", "docker", "aws", "git", "machine learning", "langgraph")
                if token in job_description.lower()
            ]

        lower_text = anon_text.lower()
        evidence: List[Dict[str, str]] = []
        missing_evidence: List[str] = []
        lines = [line.strip() for line in anon_text.splitlines() if line.strip()]

        stopwords = {"and", "or", "the", "for", "with", "from", "into", "that", "this", "using", "in", "on", "at", "of", "to", "by"}
        for req in requirements[:8]:
            req_tokens = [
                t for t in re.split(r"[^a-z0-9+#.]+", req.lower())
                if len(t) >= 2 and t not in stopwords
            ]
            matched_line = None
            for line in lines:
                l_low = line.lower()
                if "[cand-" in l_low and l_low.strip().startswith("[cand-"):
                    continue
                if any(re.search(rf"(?<![a-z0-9]){re.escape(tok)}(?![a-z0-9])", l_low) for tok in req_tokens[:5]):
                    matched_line = line[:180]
                    break
            if matched_line:
                evidence.append({
                    "criterion": req,
                    "quote": matched_line,
                    "match_strength": "strong" if len(req_tokens) <= 2 else "moderate",
                })
            else:
                missing_evidence.append(req)

        # Fallback evidence from skills if requirements were empty
        if not requirements and skills:
            for sk in skills[:5]:
                evidence.append({
                    "criterion": sk,
                    "quote": f"Demonstrated skill: {sk}",
                    "match_strength": "moderate",
                })

        match_ratio = (len(evidence) / max(len(requirements), 1)) if requirements else (0.75 if skills else 0.3)
        exp_years = float(candidate.get("experience_years", 0) or 0)
        overall_score = round(min(10.0, max(2.0, 4.0 + match_ratio * 4.5 + min(exp_years, 5) * 0.3)), 2)
        eligible = len(evidence) >= 1 or len(skills) >= 2
        excess_missing = max(0, len(missing_evidence) - len(evidence))
        confidence_score = round(min(0.95, 0.55 + 0.08 * len(evidence) - 0.04 * excess_missing), 2)
        confidence_score = max(0.35, confidence_score)

        return {
            "candidate_uid": candidate["candidate_uid"],
            "file": candidate.get("file", ""),
            "filename": candidate.get("filename", ""),
            "eligible": eligible,
            "reason": (
                f"Matched {len(evidence)} criteria with evidence ({len(skills)} skills extracted)."
                if eligible
                else "Insufficient evidence of required skills in anonymized resume."
            ),
            "meets_minimum_requirements": eligible,
            "critical_missing_requirements": missing_evidence[:3],
            "overall_score": overall_score,
            "confidence_score": confidence_score,
            "evidence": evidence,
            "missing_evidence": missing_evidence,
            "candidate_info": {
                "name": candidate["candidate_uid"],  # Strictly anonymized during screening
                "email": "[REDACTED_EMAIL]",
                "phone": "[REDACTED_PHONE]",
                "total_experience": f"{exp_years} years",
                "current_role": (candidate.get("experience_highlights") or ["Candidate"])[0][:80],
            },
            "skills_summary": {
                "skills": skills,
                "certifications": [],
            },
            "anonymized": True,
        }

    def _screen_single_anonymized_candidate(
        self,
        candidate: Dict[str, Any],
        jd_analysis: Dict[str, Any],
        job_description: str,
    ) -> Dict[str, Any]:
        """Screen one anonymized candidate (sync helper safe for thread offloading)."""
        uid = candidate["candidate_uid"]
        anon_text = candidate.get("anonymized_text", "")
        if not anon_text:
            return {"candidate_uid": uid, "reason": "Empty anonymized resume", "error": True}

        result: Optional[Dict[str, Any]] = None
        if self.use_llm and hasattr(self, "llm_helper") and self.llm_helper.is_available():
            llm_res = self.llm_helper.screen_eligibility(anon_text, job_description)
            if not llm_res.get("error") and "Request failed" not in llm_res.get("reason", ""):
                # Enforce anonymization: scrub PII fields from screening output
                llm_res["candidate_uid"] = uid
                llm_res["file"] = candidate.get("file", "")
                llm_res["filename"] = candidate.get("filename", "")
                llm_res["anonymized"] = True
                c_info = llm_res.setdefault("candidate_info", {})
                c_info["name"] = uid
                c_info["email"] = "[REDACTED_EMAIL]"
                c_info["phone"] = "[REDACTED_PHONE]"
                if not llm_res.get("skills_summary", {}).get("skills"):
                    llm_res.setdefault("skills_summary", {})["skills"] = candidate.get("skills", [])
                # Backfill evidence heuristically if LLM returned empty evidence list
                if not llm_res.get("evidence"):
                    fallback = self._heuristic_anonymized_screen(candidate, jd_analysis, job_description)
                    llm_res["evidence"] = fallback["evidence"]
                    llm_res.setdefault("missing_evidence", fallback["missing_evidence"])
                    llm_res.setdefault("confidence_score", fallback["confidence_score"])
                    llm_res.setdefault("overall_score", fallback["overall_score"])
                result = llm_res

        if result is None:
            result = self._heuristic_anonymized_screen(candidate, jd_analysis, job_description)
        return result

    @staticmethod
    def _assemble_screening_summary(
        results: List[Dict[str, Any]],
        total_count: int,
    ) -> Dict[str, Any]:
        eligible_candidates: List[Dict[str, Any]] = []
        ineligible_candidates: List[Dict[str, Any]] = []
        errors: List[Dict[str, Any]] = []
        for res in results:
            if res.get("error"):
                errors.append(res)
            elif res.get("eligible"):
                eligible_candidates.append(res)
            else:
                ineligible_candidates.append(res)
        return {
            "eligible_candidates": eligible_candidates,
            "ineligible_candidates": ineligible_candidates,
            "errors": errors,
            "summary": {
                "total_screened": total_count,
                "eligible_count": len(eligible_candidates),
                "ineligible_count": len(ineligible_candidates),
                "error_count": len(errors),
            },
        }

    def screen_anonymized_candidates(
        self,
        anonymized_candidates: List[Dict[str, Any]],
        jd_analysis: Dict[str, Any],
        job_description: str,
    ) -> Dict[str, Any]:
        """
        2. Resume Screening Agent (Workflow 1/2)
        Performs semantic matching + evidence extraction exclusively on anonymized resumes.
        """
        results = [
            self._screen_single_anonymized_candidate(candidate, jd_analysis, job_description)
            for candidate in anonymized_candidates
        ]
        return self._assemble_screening_summary(results, len(anonymized_candidates))

    async def screen_anonymized_candidates_async(
        self,
        anonymized_candidates: List[Dict[str, Any]],
        jd_analysis: Dict[str, Any],
        job_description: str,
        max_concurrency: int = 5,
        on_progress: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        """
        2. Resume Screening Agent (Concurrent Async)
        Screens anonymized resumes concurrently with bounded Gemini concurrency.
        """
        semaphore = asyncio.Semaphore(max(1, max_concurrency))
        total = len(anonymized_candidates)
        completed_count = 0
        eligible_so_far = 0

        async def _worker(cand: Dict[str, Any]) -> Dict[str, Any]:
            nonlocal completed_count, eligible_so_far
            async with semaphore:
                res = await asyncio.to_thread(
                    self._screen_single_anonymized_candidate,
                    cand,
                    jd_analysis,
                    job_description,
                )
            completed_count += 1
            if res.get("eligible"):
                eligible_so_far += 1
            if on_progress:
                on_progress({
                    "stage": "screening",
                    "event_type": "candidate_screened",
                    "node_id": "resume_screening",
                    "candidate_uid": cand.get("candidate_uid"),
                    "completed": completed_count,
                    "total": total,
                    "eligible_count": eligible_so_far,
                    "summary": f"Screened {completed_count}/{total} resumes ({eligible_so_far} eligible)",
                })
            return res

        results = await asyncio.gather(*(_worker(c) for c in anonymized_candidates))
        return self._assemble_screening_summary(list(results), total)