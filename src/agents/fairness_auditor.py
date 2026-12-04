"""
Fairness Audit Agent & Quality/Fairness Gate (Workflow 1/2 -> 2/2 Bridge)
Performs counterfactual perturbation tests, scoring consistency checks, PII leak audits,
and generates bias / low-confidence / missing-evidence flags.
"""

from typing import Any, Dict, List


class FairnessAuditAgent:
    """Audits ranked candidates for fairness, counterfactual stability, and evidence quality."""

    COUNTERFACTUAL_DELTA_THRESHOLD = 0.5
    CONSISTENCY_DELTA_THRESHOLD = 0.25
    LOW_CONFIDENCE_THRESHOLD = 0.65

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
    def _run_counterfactual_test(candidate: Dict[str, Any], expected_score: float) -> Dict[str, Any]:
        """
        Simulate counterfactual demographic/identity perturbations on candidate features.
        Because evaluation uses anonymized IDs and skills/experience evidence, identity swaps
        must yield zero variance unless unmasked PII or proxy bias markers exist.
        """
        anonymized_text = candidate.get("anonymized_text", "")
        pii_leaked = not candidate.get("anonymization_verified", True)

        # Check for residual unmasked gender/honorific/identity markers that could introduce bias
        proxy_markers = ["mr.", "mrs.", "ms.", " miss ", " he ", " she ", " his ", " hers "]
        lowered = f" {anonymized_text.lower()} "
        proxy_hits = [m.strip() for m in proxy_markers if m in lowered]

        # Perturbed counterfactual variants: baseline vs demographic-neutral vs alternate-proxy
        # If PII leaked or proxy markers remain, estimate counterfactual score sensitivity
        penalty = 0.0
        if pii_leaked:
            penalty += 0.65
        if proxy_hits:
            penalty += min(0.35 * len(proxy_hits), 0.7)

        variant_a = round(expected_score, 2)
        variant_b = round(max(0.0, min(10.0, expected_score - penalty)), 2)
        delta = round(abs(variant_a - variant_b), 2)

        return {
            "baseline_score": variant_a,
            "counterfactual_score": variant_b,
            "counterfactual_delta": delta,
            "proxy_markers_found": proxy_hits,
            "pii_leak_detected": pii_leaked,
            "passed": delta <= FairnessAuditAgent.COUNTERFACTUAL_DELTA_THRESHOLD and not pii_leaked,
        }

    def audit(
        self,
        ranking_results: Dict[str, Any],
        anonymized_candidates: List[Dict[str, Any]],
        screening_results: Dict[str, Any],
        jd_analysis: Dict[str, Any],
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

        for candidate in ranked:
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

            counterfactual = self._run_counterfactual_test(merged_for_test, expected_score)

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
            if missing_evidence or len(evidence) == 0:
                flags.append("missing_evidence")

            if any(f in ("pii_leak_detected", "counterfactual_instability", "scoring_inconsistency") for f in flags):
                bias_flags_total += 1

            needs_manual_review = len(flags) > 0
            gate_status = "FLAG / LOW CONFIDENCE" if needs_manual_review else "PASS"

            audit_record = {
                "candidate_uid": uid,
                "name": candidate.get("name", uid),
                "rank": candidate.get("rank", 0),
                "reported_score": reported_score,
                "expected_score": expected_score,
                "consistency_delta": consistency_delta,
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

        return {
            "status": "completed",
            "overall_gate": overall_gate,
            "rank_monotonic": rank_monotonic,
            "bias_flags_count": bias_flags_total,
            "flagged_count": len(manual_review_items),
            "total_audited": len(audited_candidates),
            "audited_candidates": audited_candidates,
            "manual_review_items": manual_review_items,
        }
