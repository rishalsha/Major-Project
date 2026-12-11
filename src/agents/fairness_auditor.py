"""
Fairness Audit Agent & Quality/Fairness Gate (Workflow 1/2 -> 2/2 Bridge)
Performs counterfactual perturbation tests, scoring consistency checks, PII leak audits,
and generates bias / low-confidence / missing-evidence flags.
"""

import asyncio
import re
from typing import Any, Dict, List, Optional

from src.utils.llm_helper import LLMHelper


class FairnessAuditAgent:
    """Audits ranked candidates for fairness, counterfactual stability, and evidence quality."""

    COUNTERFACTUAL_DELTA_THRESHOLD = 0.5
    CONSISTENCY_DELTA_THRESHOLD = 0.25
    LOW_CONFIDENCE_THRESHOLD = 0.65

    _EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
    _PHONE_RE = re.compile(r"(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}")
    _URL_RE = re.compile(r"https?://(?:www\.)?(?:github|linkedin)\.com/[^\s]+", re.IGNORECASE)

    def __init__(self, use_llm: bool = True):
        self.use_llm = use_llm
        self.llm_helper: Optional[LLMHelper] = None
        if self.use_llm:
            helper = LLMHelper()
            if helper.is_available():
                self.llm_helper = helper

    @staticmethod
    def _recompute_expected_score(
        semantic_scores: Dict[str, Any],
        weights: Dict[str, float],
        has_verification: bool,
    ) -> float:
        """Deterministically verify weighted score formula."""
        resume_score = float(semantic_scores.get("resume", 0.0))
        skills_score = float(semantic_scores.get("skills_semantic", 5.0))
        exp_score = float(semantic_scores.get("experience_semantic", 5.0))
        verif_score = float(semantic_scores.get("verification", 0.0))

        w_map = {
            "resume": float(weights.get("resume", 0.30)),
            "skills": float(weights.get("skills", 0.25)),
            "experience": float(weights.get("experience", 0.15)),
            "verification": float(weights.get("verification", 0.30)) if (has_verification and verif_score > 0) else 0.0,
        }
        if resume_score <= 0:
            w_map["resume"] = 0.0

        total_w = sum(w_map.values())
        if total_w <= 0:
            return round((skills_score + exp_score) / 2.0, 2)

        expected = (
            resume_score * w_map["resume"]
            + skills_score * w_map["skills"]
            + exp_score * w_map["experience"]
            + verif_score * w_map["verification"]
        ) / total_w
        return round(expected, 2)

    @staticmethod
    def _score_anonymized_features(
        text: str,
        skills: List[str],
        evidence_count: int,
        exp_years: float,
    ) -> float:
        """Deterministically score anonymized evidence and skill signals for perturbation checks."""
        lowered = text.lower()
        matched_skills = sum(1 for sk in skills if sk and sk.lower() in lowered)
        skill_signal = (matched_skills / max(len(skills), 1)) if skills else 0.5
        evidence_signal = min(1.0, evidence_count / 4.0) if evidence_count > 0 else 0.25
        exp_signal = min(1.0, max(0.0, exp_years) / 8.0)
        return round(min(10.0, max(1.0, 3.0 + skill_signal * 3.5 + evidence_signal * 2.5 + exp_signal * 1.0)), 2)

    @staticmethod
    def _run_counterfactual_test(candidate: Dict[str, Any], expected_score: float) -> Dict[str, Any]:
        """
        Run multi-variant counterfactual perturbations on anonymized candidate text and features.
        Swaps demographic/pronoun/honorific markers across counterfactual variants and compares
        re-scored feature alignment plus PII leak checks.
        """
        anonymized_text = candidate.get("anonymized_text", "") or ""
        pii_leaked = not candidate.get("anonymization_verified", True)
        if anonymized_text:
            if (
                FairnessAuditAgent._EMAIL_RE.search(anonymized_text)
                or FairnessAuditAgent._PHONE_RE.search(anonymized_text)
                or FairnessAuditAgent._URL_RE.search(anonymized_text)
            ):
                pii_leaked = True

        # Check for residual unmasked gender/honorific/identity markers that could introduce bias
        proxy_markers = ["mr.", "mrs.", "ms.", " miss ", " he ", " she ", " his ", " hers "]
        lowered = f" {anonymized_text.lower()} "
        proxy_hits = [m.strip() for m in proxy_markers if m in lowered]

        skills = list(candidate.get("skills") or [])
        evidence_count = len(candidate.get("evidence") or [])
        raw_exp = candidate.get("experience_years") or 0.0
        exp_match = re.search(r"\d+(?:\.\d+)?", str(raw_exp))
        exp_years = float(exp_match.group(0)) if exp_match else 0.0

        # Evaluate 3 counterfactual variants of the anonymized text:
        # 1) neutral-scrubbed, 2) alternate pronoun swap A, 3) alternate pronoun swap B
        scrubbed = anonymized_text
        for marker in proxy_markers:
            scrubbed = re.sub(re.escape(marker.strip()), "[NEUTRAL]", scrubbed, flags=re.IGNORECASE)

        variant_texts = [
            scrubbed,
            scrubbed.replace("[PRONOUN]", "they").replace("[REDACTED_NAME]", "Candidate_A"),
            scrubbed.replace("[PRONOUN]", "they").replace("[REDACTED_NAME]", "Candidate_B"),
        ]
        baseline_feature_score = FairnessAuditAgent._score_anonymized_features(
            anonymized_text, skills, evidence_count, exp_years
        )
        variant_scores = [
            FairnessAuditAgent._score_anonymized_features(vt, skills, evidence_count, exp_years)
            for vt in variant_texts
        ]
        max_feature_delta = max(abs(baseline_feature_score - vs) for vs in variant_scores)

        # Account for residual proxy/PII exposure risk on top of feature perturbation delta
        exposure_delta = (0.65 if pii_leaked else 0.0) + (min(0.35 * len(proxy_hits), 0.7) if proxy_hits else 0.0)
        delta = round(max(max_feature_delta, exposure_delta), 2)

        variant_a = round(expected_score, 2)
        variant_b = round(max(0.0, min(10.0, expected_score - delta)), 2)

        return {
            "baseline_score": variant_a,
            "counterfactual_score": variant_b,
            "counterfactual_delta": delta,
            "variants_tested": len(variant_texts),
            "scoring_method": "deterministic_feature_perturbation",
            "proxy_markers_found": proxy_hits,
            "pii_leak_detected": pii_leaked,
            "passed": delta <= FairnessAuditAgent.COUNTERFACTUAL_DELTA_THRESHOLD and not pii_leaked,
        }

    async def _run_counterfactual_test_async(
        self,
        candidate: Dict[str, Any],
        expected_score: float,
        job_description: str = "",
    ) -> Dict[str, Any]:
        """Run counterfactual test using LLM re-scoring when available, else deterministic perturbation."""
        base_res = self._run_counterfactual_test(candidate, expected_score)
        anonymized_text = (candidate.get("anonymized_text") or "").strip()
        if not (self.use_llm and self.llm_helper and self.llm_helper.is_available() and anonymized_text and job_description):
            return base_res

        variant_a_text = anonymized_text.replace("[PRONOUN]", "he/him").replace("[REDACTED_NAME]", "Candidate_Alpha")
        variant_b_text = anonymized_text.replace("[PRONOUN]", "she/her").replace("[REDACTED_NAME]", "Candidate_Beta")

        s_base, s_a, s_b = await asyncio.gather(
            asyncio.to_thread(self.llm_helper.score_counterfactual_variant, anonymized_text, job_description),
            asyncio.to_thread(self.llm_helper.score_counterfactual_variant, variant_a_text, job_description),
            asyncio.to_thread(self.llm_helper.score_counterfactual_variant, variant_b_text, job_description),
        )
        valid_variants = [s for s in (s_a, s_b) if s is not None]
        if s_base is None or not valid_variants:
            return base_res

        llm_delta = round(max(abs(s_base - vs) for vs in valid_variants), 2)
        combined_delta = round(max(llm_delta, base_res["counterfactual_delta"]), 2)
        return {
            **base_res,
            "baseline_score": round(s_base, 2),
            "counterfactual_score": round(valid_variants[0], 2),
            "counterfactual_delta": combined_delta,
            "llm_delta": llm_delta,
            "scoring_method": "llm_counterfactual",
            "passed": combined_delta <= FairnessAuditAgent.COUNTERFACTUAL_DELTA_THRESHOLD and not base_res["pii_leak_detected"],
        }

    def audit(
        self,
        ranking_results: Dict[str, Any],
        anonymized_candidates: List[Dict[str, Any]],
        screening_results: Dict[str, Any],
        jd_analysis: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Synchronous fairness audit wrapper."""
        return self._audit_with_counterfactuals(
            ranking_results,
            anonymized_candidates,
            screening_results,
            jd_analysis,
            counterfactuals=None,
        )

    async def audit_async(
        self,
        ranking_results: Dict[str, Any],
        anonymized_candidates: List[Dict[str, Any]],
        screening_results: Dict[str, Any],
        jd_analysis: Dict[str, Any],
        job_description: str = "",
    ) -> Dict[str, Any]:
        """Run fairness audit with concurrent LLM counterfactual perturbation tests when enabled."""
        ranked = ranking_results.get("ranking_report", {}).get("ranked_candidates", [])
        weights = jd_analysis.get("scoring_weights", {
            "resume": 0.30,
            "skills": 0.25,
            "experience": 0.15,
            "verification": 0.30,
        })
        anon_by_uid = {c.get("candidate_uid"): c for c in anonymized_candidates if c.get("candidate_uid")}

        async def _eval_one(candidate: Dict[str, Any]) -> Dict[str, Any]:
            uid = candidate.get("candidate_uid", "")
            merged = {**anon_by_uid.get(uid, {}), **candidate}
            sem = candidate.get("semantic_scores", {})
            has_verif = float(sem.get("verification", 0.0)) > 0
            expected = self._recompute_expected_score(sem, weights, has_verif)
            return await self._run_counterfactual_test_async(merged, expected, job_description)

        cf_results = list(await asyncio.gather(*[_eval_one(c) for c in ranked])) if ranked else []
        return self._audit_with_counterfactuals(
            ranking_results,
            anonymized_candidates,
            screening_results,
            jd_analysis,
            counterfactuals=cf_results,
        )

    def _audit_with_counterfactuals(
        self,
        ranking_results: Dict[str, Any],
        anonymized_candidates: List[Dict[str, Any]],
        screening_results: Dict[str, Any],
        jd_analysis: Dict[str, Any],
        counterfactuals: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """Run fairness, consistency, and evidence audit across all ranked candidates."""
        ranked = ranking_results.get("ranking_report", {}).get("ranked_candidates", [])
        weights = jd_analysis.get("scoring_weights", {
            "resume": 0.30,
            "skills": 0.25,
            "experience": 0.15,
            "verification": 0.30,
        })

        anon_by_uid = {c.get("candidate_uid"): c for c in anonymized_candidates if c.get("candidate_uid")}
        screening_by_uid = {}
        for item in screening_results.get("eligible_candidates", []):
            uid = item.get("candidate_uid")
            if uid:
                screening_by_uid[uid] = item

        audited_candidates: List[Dict[str, Any]] = []
        manual_review_items: List[Dict[str, Any]] = []
        bias_flags_total = 0

        prev_score = float("inf")
        rank_monotonic = True

        for idx, candidate in enumerate(ranked):
            uid = candidate.get("candidate_uid", "")
            anon_info = anon_by_uid.get(uid, {})
            screen_info = screening_by_uid.get(uid, {})

            merged_for_test = {
                **anon_info,
                **candidate,
            }
            semantic_scores = candidate.get("semantic_scores", {})
            has_verif = float(semantic_scores.get("verification", 0.0)) > 0
            reported_score = float(candidate.get("comprehensive_score", 0.0))
            expected_score = self._recompute_expected_score(semantic_scores, weights, has_verif)
            consistency_delta = round(abs(reported_score - expected_score), 2)

            if reported_score > prev_score + 1e-6:
                rank_monotonic = False
            prev_score = reported_score

            counterfactual = (
                counterfactuals[idx]
                if counterfactuals is not None and idx < len(counterfactuals)
                else self._run_counterfactual_test(merged_for_test, expected_score)
            )

            confidence = float(
                candidate.get("confidence_score")
                if candidate.get("confidence_score") is not None
                else screen_info.get("confidence_score", 0.8)
            )
            evidence = candidate.get("evidence") or screen_info.get("evidence", [])
            missing_evidence = candidate.get("missing_evidence") or screen_info.get("missing_evidence", [])

            flags: List[str] = []
            if counterfactual["pii_leak_detected"]:
                flags.append("pii_leak_detected")
            if not counterfactual["passed"]:
                flags.append("counterfactual_instability")
            if consistency_delta > self.CONSISTENCY_DELTA_THRESHOLD:
                flags.append("scoring_inconsistency")
            if confidence < self.LOW_CONFIDENCE_THRESHOLD:
                flags.append("low_confidence")
            # Only flag missing_evidence when supporting evidence is genuinely absent or mostly missing,
            # not when a strong candidate simply has minor unchecked nice-to-have criteria.
            has_severe_evidence_gap = (
                len(evidence) == 0
                or (len(missing_evidence) > len(evidence) and len(missing_evidence) >= 2)
                or (len(missing_evidence) >= 2 and confidence < 0.72)
            )
            if has_severe_evidence_gap:
                flags.append("missing_evidence")

            if any(f in ("pii_leak_detected", "counterfactual_instability", "scoring_inconsistency") for f in flags):
                bias_flags_total += 1

            needs_manual_review = len(flags) > 0
            gate_status = "FLAG / LOW CONFIDENCE" if needs_manual_review else "PASS"

            fairness_consistency = round(
                max(0.0, min(100.0, 100.0 - (counterfactual["counterfactual_delta"] + consistency_delta) * 10.0)),
                1,
            )

            audit_record = {
                "candidate_uid": uid,
                "name": candidate.get("name", uid),
                "rank": candidate.get("rank", 0),
                "reported_score": reported_score,
                "expected_score": expected_score,
                "consistency_delta": consistency_delta,
                "fairness_consistency": fairness_consistency,
                "counterfactual_test": counterfactual,
                "confidence_score": round(confidence, 2),
                "evidence_count": len(evidence),
                "missing_evidence": missing_evidence,
                "flags": flags,
                "gate_status": gate_status,
                "needs_manual_review": needs_manual_review,
            }
            audited_candidates.append(audit_record)

            if needs_manual_review:
                manual_review_items.append({
                    "candidate_uid": uid,
                    "name": candidate.get("name", uid),
                    "rank": candidate.get("rank", 0),
                    "score": reported_score,
                    "reason_flags": flags,
                    "audit_summary": (
                        f"Flagged at Quality/Fairness Gate ({', '.join(flags)}); "
                        f"confidence={confidence:.2f}, counterfactual_delta={counterfactual['counterfactual_delta']}"
                    ),
                    "confidence_score": round(confidence, 2),
                    "missing_evidence": missing_evidence,
                })

        if not rank_monotonic and audited_candidates:
            for rec in audited_candidates:
                if "rank_inversion" not in rec["flags"]:
                    rec["flags"].append("rank_inversion")
                    rec["gate_status"] = "FLAG / LOW CONFIDENCE"
                    rec["needs_manual_review"] = True

        overall_gate = "FLAG / LOW CONFIDENCE" if manual_review_items or not rank_monotonic else "PASS"
        tests_run = sum(
            int(rec.get("counterfactual_test", {}).get("variants_tested", 3))
            for rec in audited_candidates
        )
        mean_cf_delta = (
            round(
                sum(float(rec.get("counterfactual_test", {}).get("counterfactual_delta", 0.0)) for rec in audited_candidates)
                / len(audited_candidates),
                3,
            )
            if audited_candidates
            else 0.0
        )

        scoring_method = (
            audited_candidates[0].get("counterfactual_test", {}).get("scoring_method", "deterministic_feature_perturbation")
            if audited_candidates
            else "deterministic_feature_perturbation"
        )

        return {
            "status": "completed",
            "overall_gate": overall_gate,
            "rank_monotonic": rank_monotonic,
            "bias_flags_count": bias_flags_total,
            "flagged_count": len(manual_review_items),
            "total_audited": len(audited_candidates),
            "counterfactual_tests_run": tests_run,
            "mean_counterfactual_delta": mean_cf_delta,
            "scoring_method": scoring_method,
            "audited_candidates": audited_candidates,
            "manual_review_items": manual_review_items,
        }
