import asyncio
import json
import os
from typing import Any, Callable, Dict, List, Optional
from dotenv import load_dotenv

from src.utils.llm_helper import get_gemini_client, get_gemini_model, get_gemini_api_key

load_dotenv()

class CandidateRankingAgent:
    def __init__(self):
        self.api_key = get_gemini_api_key()
        self.client = get_gemini_client() if self.api_key else None
        self.model = get_gemini_model("gemini-3.8-flash")
        if self.client:
            print("✅ Candidate Ranking Agent configured with Gemini semantic analysis.")
        else:
            print("⚠️ Candidate Ranking Agent running in deterministic fallback mode (no GEMINI_API_KEY).")
    
    def _prepare_ranking_context(self, ranking_input: Dict):
        """Extract JD text, dynamic weights, and eligible candidates for ranking."""
        jd_analysis = ranking_input.get("jd_analysis", {})
        job_description = ranking_input.get("job_description") or self._load_job_description()
        scoring_weights = jd_analysis.get("scoring_weights") or {
            "resume": 0.30,
            "skills": 0.25,
            "experience": 0.15,
            "verification": 0.30,
        }
        candidates_data = self._extract_candidates_based_on_workflow(ranking_input)
        return job_description, scoring_weights, candidates_data

    def _build_ranked_candidate(
        self,
        candidate: Dict,
        index: int,
        scoring_weights: Dict[str, float],
        semantic_skills_score: float,
        semantic_experience_score: float,
    ) -> Dict:
        """Assemble a ranked candidate payload from evaluated semantic scores."""
        uid = candidate.get("candidate_uid") or candidate.get("name", f"CAND-{index:03d}")
        verification_score = float(candidate.get("verification_score", 0) or 0)
        resume_score = float(candidate.get("score", 5.0) or 5.0)

        comprehensive_score = self._calculate_semantic_score(
            verification_score=verification_score,
            resume_score=resume_score,
            semantic_skills_score=semantic_skills_score,
            semantic_experience_score=semantic_experience_score,
            weights=scoring_weights,
        )

        evidence = candidate.get("evidence", [])
        missing_evidence = candidate.get("missing_evidence", [])
        confidence_score = float(candidate.get("confidence_score", 0.8))
        verified_claims = candidate.get("verified_claims", [])

        explanation_summary = (
            f"Weighted score {comprehensive_score}/10 based on resume fit ({resume_score}/10), "
            f"skills alignment ({semantic_skills_score}/10), and experience fit ({semantic_experience_score}/10)"
            + (f", plus verification ({verification_score}/10)." if verification_score > 0 else ".")
        )

        return {
            "candidate_uid": uid,
            "name": candidate.get("name", uid),
            "candidate_name": candidate.get("name", uid),
            "comprehensive_score": comprehensive_score,
            "semantic_scores": {
                "verification": verification_score,
                "resume": resume_score,
                "skills_semantic": semantic_skills_score,
                "experience_semantic": semantic_experience_score,
            },
            "weights_applied": scoring_weights,
            "skills": candidate.get("skills", []),
            "experience_years": candidate.get("experience_years", 0),
            "email": candidate.get("email", ""),
            "verification_score": verification_score,
            "verified_claims": verified_claims,
            "verification_details": candidate.get("verification_details", {}),
            "evidence": evidence,
            "missing_evidence": missing_evidence,
            "confidence_score": confidence_score,
            "explanations": {
                "summary": explanation_summary,
                "score_breakdown": {
                    "resume": resume_score,
                    "skills_semantic": semantic_skills_score,
                    "experience_semantic": semantic_experience_score,
                    "verification": verification_score,
                },
                "strengths": [e.get("criterion", "") for e in evidence[:5] if isinstance(e, dict)],
                "gaps": missing_evidence[:5],
                "verified_claims": verified_claims,
            },
            "source": candidate.get("source", "unknown"),
            "semantic_analysis": True,
        }

    def _finalize_ranking(self, ranked_candidates: List[Dict]) -> Dict:
        """Sort ranked candidates, assign ranks, summarize, and persist results."""
        ranked_candidates.sort(key=lambda x: x["comprehensive_score"], reverse=True)
        for i, candidate in enumerate(ranked_candidates, 1):
            candidate["rank"] = i
        ranking_result = self._prepare_semantic_ranking_result(ranked_candidates)
        self._save_ranking_results(ranking_result)
        return ranking_result

    def rank_candidates(self, ranking_input: Dict) -> Optional[Dict]:
        """
        Main ranking method that accepts input from orchestration
        DECISION LOGIC:
        1. If background verification was run (has verified_candidates) → Use ONLY verified candidates
        2. If background verification was NOT run → Use ALL screening eligible candidates
        """
        print("\n🎯 Starting SEMANTIC Candidate Ranking...")

        job_description, scoring_weights, candidates_data = self._prepare_ranking_context(ranking_input)
        if not candidates_data:
            print("❌ No candidates found for ranking.")
            return self._create_empty_ranking_result()

        print(f"📊 Semantically analyzing {len(candidates_data)} candidates...")

        ranked_candidates = []
        for i, candidate in enumerate(candidates_data, 1):
            uid = candidate.get("candidate_uid") or candidate.get("name", f"CAND-{i:03d}")
            print(f"   🔍 Analyzing candidate {i}/{len(candidates_data)}: {uid}")

            semantic_skills_score = self._semantic_skills_match(
                candidate.get("skills", []),
                job_description,
            )
            semantic_experience_score = self._semantic_experience_match(
                candidate.get("experience_years", 0),
                job_description,
            )
            ranked_candidates.append(
                self._build_ranked_candidate(
                    candidate=candidate,
                    index=i,
                    scoring_weights=scoring_weights,
                    semantic_skills_score=semantic_skills_score,
                    semantic_experience_score=semantic_experience_score,
                )
            )

        return self._finalize_ranking(ranked_candidates)

    async def rank_candidates_async(
        self,
        ranking_input: Dict,
        max_concurrency: int = 5,
        on_progress: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Optional[Dict]:
        """Rank candidates concurrently by running semantic skill & experience checks in parallel."""
        print("\n🎯 Starting CONCURRENT SEMANTIC Candidate Ranking...")

        job_description, scoring_weights, candidates_data = self._prepare_ranking_context(ranking_input)
        if not candidates_data:
            print("❌ No candidates found for ranking.")
            return self._create_empty_ranking_result()

        total = len(candidates_data)
        print(f"📊 Semantically analyzing {total} candidates concurrently (max_concurrency={max_concurrency})...")
        semaphore = asyncio.Semaphore(max(1, max_concurrency))
        completed_count = 0

        async def _rank_one(index: int, candidate: Dict) -> Dict:
            nonlocal completed_count
            uid = candidate.get("candidate_uid") or candidate.get("name", f"CAND-{index:03d}")
            async with semaphore:
                print(f"   🔍 Analyzing candidate {index}/{total}: {uid}")
                semantic_skills_score, semantic_experience_score = await asyncio.gather(
                    asyncio.to_thread(
                        self._semantic_skills_match,
                        candidate.get("skills", []),
                        job_description,
                    ),
                    asyncio.to_thread(
                        self._semantic_experience_match,
                        candidate.get("experience_years", 0),
                        job_description,
                    ),
                )
            ranked = self._build_ranked_candidate(
                candidate=candidate,
                index=index,
                scoring_weights=scoring_weights,
                semantic_skills_score=semantic_skills_score,
                semantic_experience_score=semantic_experience_score,
            )
            completed_count += 1
            if on_progress:
                on_progress({
                    "stage": "ranking",
                    "event_type": "candidate_ranked",
                    "node_id": "candidate_ranking",
                    "candidate_uid": uid,
                    "completed": completed_count,
                    "total": total,
                    "summary": f"Ranked {completed_count}/{total} candidates",
                })
            return ranked

        ranked_candidates = list(
            await asyncio.gather(*[_rank_one(i, cand) for i, cand in enumerate(candidates_data, 1)])
        )
        return self._finalize_ranking(ranked_candidates)
    
    def _extract_candidates_based_on_workflow(self, ranking_input: Dict) -> List[Dict]:
        """
        CRITICAL DECISION: Choose which candidates to rank
        1. If background verification results exist → Use ONLY verified candidates
        2. If NO background results → Use ALL eligible screening candidates
        """
        candidates = []
        
        # Check what data is available
        has_verified_candidates = "verified_candidates" in ranking_input and ranking_input["verified_candidates"]
        has_screening_results = "screening_results" in ranking_input and ranking_input["screening_results"]
        verification_by_uid = ranking_input.get("verification_details_by_uid", {})

        print(f"   🔍 Input Analysis:")
        print(f"      • Has verified_candidates: {has_verified_candidates}")
        print(f"      • Has screening_results: {has_screening_results}")

        # Preferred path when screening_results exist: preserve ALL eligible candidates and enrich with verification
        if has_screening_results:
            screening_results = ranking_input["screening_results"]
            eligible_candidates = screening_results.get("eligible_candidates", [])
            verified_lookup = {}
            for vc in ranking_input.get("verified_candidates", []) or []:
                key = vc.get("candidate_uid") or vc.get("name", "")
                if key:
                    verified_lookup[key] = vc

            for candidate in eligible_candidates:
                candidate_info = candidate.get("candidate_info", {})
                uid = candidate.get("candidate_uid") or candidate_info.get("name", "Unknown")
                verif = verification_by_uid.get(uid) or verified_lookup.get(uid) or {}
                verif_score = float(verif.get("verification_score", 0) or 0)
                candidates.append({
                    "candidate_uid": uid,
                    "name": candidate_info.get("name", uid),
                    "email": candidate_info.get("email", ""),
                    "score": candidate.get("overall_score", 5.0),
                    "skills": candidate.get("skills_summary", {}).get("skills", []),
                    "experience_years": candidate_info.get("total_experience", "0"),
                    "evidence": candidate.get("evidence", []),
                    "missing_evidence": candidate.get("missing_evidence", []),
                    "confidence_score": candidate.get("confidence_score", 0.8),
                    "verification_score": verif_score,
                    "verified_claims": verif.get("verified_claims", []),
                    "verification_details": verif if verif else {},
                    "source": "background_and_screening" if verif_score > 0 else "screening_only",
                })
            return candidates

        # Legacy path: only verified_candidates provided
        if has_verified_candidates:
            print("   📋 WORKFLOW: Using verified candidates")
            verified_candidates = ranking_input["verified_candidates"]
            
            for candidate in verified_candidates:
                candidate_name = candidate.get("name", "Unknown")
                verification_score = candidate.get("verification_score", 0)
                
                screening_data = self._get_screening_data_for_candidate(candidate_name, ranking_input)
                
                candidate_data = {
                    "candidate_uid": candidate.get("candidate_uid", candidate_name),
                    "name": candidate_name,
                    "verification_score": verification_score,
                    "verified_claims": candidate.get("verified_claims", []),
                    "source": "background_verification"
                }
                
                if screening_data:
                    candidate_data.update(screening_data)
                    candidate_data["source"] = "background_and_screening"
                else:
                    candidate_data["score"] = 5.0
                    candidate_data["skills"] = []
                    candidate_data["experience_years"] = 0
                    candidate_data["email"] = ""
                
                candidates.append(candidate_data)
            
            print(f"      ✅ Using {len(candidates)} verified candidates from background check")
        
        # SCENARIO 3: Fallback - read from files if no input provided
        else:
            print("   ⚠️  No direct input, reading from files...")
            candidates = self._extract_candidates_from_files()
        
        return candidates
    
    def _get_screening_data_for_candidate(self, candidate_name: str, ranking_input: Dict) -> Optional[Dict]:
        """Find screening data for a verified candidate (enrichment)"""
        if "screening_results" not in ranking_input:
            return None
        
        screening_results = ranking_input["screening_results"]
        eligible_candidates = screening_results.get("eligible_candidates", [])
        
        # Try to match by name (case-insensitive)
        candidate_name_upper = candidate_name.upper()
        
        for candidate in eligible_candidates:
            candidate_info = candidate.get("candidate_info", {})
            screening_name = candidate_info.get("name", "")
            
            if screening_name.upper() == candidate_name_upper:
                return {
                    "email": candidate_info.get("email", ""),
                    "score": candidate.get("overall_score", 5.0),
                    "skills": candidate.get("skills_summary", {}).get("skills", []),
                    "experience_years": candidate_info.get("total_experience", "0")
                }
        
        return None
    
    def _extract_candidates_from_files(self) -> List[Dict]:
        """Fallback: extract candidates from saved files"""
        candidates = []
        
        # Priority 1: Check background verification file
        background_file = "output/background_verification_report.json"
        if os.path.exists(background_file):
            try:
                with open(background_file, "r", encoding='utf-8') as f:
                    background_data = json.load(f)
                
                verified_candidates = background_data.get("verified_candidates", [])
                if verified_candidates:
                    print("   📋 Found verified candidates in file")
                    for candidate in verified_candidates:
                        candidates.append({
                            "name": candidate.get("name", "Unknown"),
                            "verification_score": candidate.get("verification_score", 0),
                            "score": 5.0,
                            "skills": [],
                            "experience_years": 0,
                            "source": "background_file"
                        })
                    return candidates
            except Exception as e:
                print(f"⚠️ Could not read background file: {e}")
        
        # Priority 2: Check screening file
        screening_file = "output/screening_results.json"
        if os.path.exists(screening_file):
            try:
                with open(screening_file, "r", encoding='utf-8') as f:
                    screening_data = json.load(f)
                
                eligible_candidates = screening_data.get("eligible_candidates", [])
                print(f"   📋 Found {len(eligible_candidates)} candidates in screening file")
                for candidate in eligible_candidates:
                    candidate_info = candidate.get("candidate_info", {})
                    candidates.append({
                        "name": candidate_info.get("name", "Unknown"),
                        "email": candidate_info.get("email", ""),
                        "score": candidate.get("overall_score", 5.0),
                        "skills": candidate.get("skills_summary", {}).get("skills", []),
                        "experience_years": candidate_info.get("total_experience", "0"),
                        "verification_score": 0,
                        "source": "screening_file"
                    })
            except Exception as e:
                print(f"⚠️ Could not read screening file: {e}")
        
        return candidates
    
    def _semantic_skills_match(self, candidate_skills: List[str], job_description: str) -> float:
        """
        Use LLM for semantic skills matching instead of hardcoded keywords
        Returns score 0-10
        """
        if not candidate_skills or not job_description:
            return 5.0  # Default score
        if not self.client:
            jd_low = job_description.lower()
            matched = sum(1 for s in candidate_skills if str(s).lower() in jd_low)
            return round(min(10.0, 4.5 + matched * 1.1), 2)
        
        try:
            # Prepare skills as text
            skills_text = ", ".join([str(skill) for skill in candidate_skills])
            
            prompt = f"""
            Analyze how well the candidate's skills semantically match the job requirements.
            
            CANDIDATE SKILLS: {skills_text}
            
            JOB DESCRIPTION: {job_description[:1000]}
            
            Semantic Analysis Task:
            1. Understand the meaning and context of each skill
            2. Understand the job requirements semantically
            3. Score semantic match from 0-10 where:
               - 10: Perfect semantic alignment with job requirements
               - 7-9: Strong semantic alignment
               - 4-6: Moderate semantic alignment
               - 0-3: Weak semantic alignment
            
            Return ONLY a JSON object with:
            {{
                "semantic_score": [number between 0-10],
                "reasoning": "[brief semantic analysis in 1-2 sentences]"
            }}
            """
            
            response = self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": "You are a semantic skills analyzer. Understand meaning, not just keywords."},
                    {"role": "user", "content": prompt}
                ],
                temperature=0.1,
                max_tokens=200
            )
            
            result = response.choices[0].message.content.strip()
            
            # Try to parse JSON
            try:
                import re
                json_match = re.search(r'\{.*\}', result, re.DOTALL)
                if json_match:
                    analysis = json.loads(json_match.group())
                    score = analysis.get("semantic_score", 5.0)
                    # Ensure score is within 0-10 range
                    return max(0, min(float(score), 10.0))
            except:
                pass
            
            return 5.0
            
        except Exception as e:
            print(f"⚠️ Semantic skills analysis failed: {e}")
            return 5.0
    
    def _semantic_experience_match(self, experience_years, job_description: str) -> float:
        """
        Use LLM to semantically evaluate experience relevance
        """
        try:
            import re
            numbers = re.findall(r'\d+', str(experience_years))
            exp_num = float(numbers[0]) if numbers else 0.0
        except:
            exp_num = 0.0

        if not job_description or not self.client:
            # Fallback: linear scaling
            return round(min(10.0, max(3.0, 4.0 + exp_num * 0.9)), 2)
        
        try:
            prompt = f"""
            Analyze how semantically relevant the candidate's experience is to the job.
            
            CANDIDATE EXPERIENCE: {experience_years}
            
            JOB DESCRIPTION: {job_description[:800]}
            
            Semantic Evaluation:
            - Consider the type of experience needed for this role
            - Years alone don't matter - relevance matters more
            - Score 0-10 based on semantic relevance
            
            Return ONLY a JSON object:
            {{
                "experience_score": [0-10],
                "reasoning": "[brief semantic reasoning]"
            }}
            """
            
            response = self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": "Semantically evaluate experience relevance."},
                    {"role": "user", "content": prompt}
                ],
                temperature=0.1,
                max_tokens=150
            )
            
            result = response.choices[0].message.content.strip()
            
            try:
                import re
                json_match = re.search(r'\{.*\}', result, re.DOTALL)
                if json_match:
                    analysis = json.loads(json_match.group())
                    score = analysis.get("experience_score", 5.0)
                    return max(0, min(float(score), 10.0))
            except:
                pass
            
            # Fallback: linear scaling
            return min(exp_num * 0.8, 10.0)
                
        except Exception as e:
            print(f"⚠️ Semantic experience analysis failed: {e}")
            return min(exp_num * 0.8, 10.0)
    
    def _calculate_semantic_score(self, **scores) -> float:
        """
        Calculate comprehensive semantic score
        Dynamically weights based on JD scoring_weights and available data.
        """
        verification_score = float(scores.get("verification_score", 0) or 0)
        resume_score = float(scores.get("resume_score", 0) or 0)
        semantic_skills_score = float(scores.get("semantic_skills_score", 5.0) or 5.0)
        semantic_experience_score = float(scores.get("semantic_experience_score", 5.0) or 5.0)
        custom_weights = scores.get("weights") or {}
        
        available_scores = []
        weights = []
        
        if verification_score > 0:
            available_scores.append(verification_score)
            weights.append(float(custom_weights.get("verification", 0.3)))
        
        if resume_score > 0:
            available_scores.append(resume_score)
            weights.append(float(custom_weights.get("resume", 0.3)))
        
        available_scores.append(semantic_skills_score)
        weights.append(float(custom_weights.get("skills", 0.25)))
        
        available_scores.append(semantic_experience_score)
        weights.append(float(custom_weights.get("experience", 0.15)))
        
        total_weight = sum(weights)
        if total_weight > 0:
            weights = [w / total_weight for w in weights]
        
        weighted_sum = sum(score * weight for score, weight in zip(available_scores, weights))
        return round(weighted_sum, 2)
    
    def _load_job_description(self) -> str:
        """Load job description from file"""
        try:
            if os.path.exists("job_description.txt"):
                with open("job_description.txt", "r", encoding='utf-8') as f:
                    return f.read()
            return ""
        except:
            return ""
    
    def _prepare_semantic_ranking_result(self, ranked_candidates: List[Dict]) -> Dict:
        """Prepare semantic ranking result"""
        return {
            "ranking_report": {
                "total_candidates_ranked": len(ranked_candidates),
                "ranking_method": "semantic_analysis",
                "workflow_note": "Ranked verified candidates only when background check performed",
                "semantic_factors": {
                    "verification_score": "Social proof verification",
                    "resume_score": "Resume quality assessment",
                    "skills_semantic_match": "LLM-based semantic skills alignment",
                    "experience_semantic_match": "LLM-based experience relevance"
                },
                "ranked_candidates": ranked_candidates
            },
            "candidates": ranked_candidates
        }
    
    def _create_empty_ranking_result(self) -> Dict:
        return {
            "ranking_report": {
                "total_candidates_ranked": 0,
                "ranked_candidates": [],
                "ranking_method": "semantic_analysis"
            },
            "candidates": []
        }
    
    def _save_ranking_results(self, ranking_result: Dict):
        """Save semantic ranking results"""
        try:
            os.makedirs("output", exist_ok=True)
            
            output_file = "output/candidate_ranking_report.json"
            with open(output_file, "w", encoding='utf-8') as f:
                json.dump(ranking_result, f, indent=2, ensure_ascii=False)
            
            print(f"✅ Semantic ranking saved to: {output_file}")
            
            # Show semantic ranking results
            ranked_candidates = ranking_result.get("ranking_report", {}).get("ranked_candidates", [])
            if ranked_candidates:
                print(f"\n🏆 SEMANTIC RANKING RESULTS:")
                print(f"   (Using LLM-based semantic analysis)")
                
                # Show workflow decision
                source = ranked_candidates[0].get("source", "")
                if "background" in source.lower():
                    print(f"   📋 Background verification performed → Ranked {len(ranked_candidates)} verified candidates")
                else:
                    print(f"   📋 No background verification → Ranked {len(ranked_candidates)} screening candidates")
                
                for candidate in ranked_candidates[:5]:
                    name = candidate.get('name', candidate.get('candidate_name', 'Unknown'))
                    score = candidate['comprehensive_score']
                    verification = candidate.get('verification_score', 0)
                    
                    print(f"   #{candidate['rank']}: {name}")
                    print(f"      Overall: {score}/10")
                    if verification > 0:
                        print(f"      Verification: {verification}/10")
                    print()
            else:
                print("⚠️ No candidates ranked")
                
        except Exception as e:
            print(f"❌ Failed to save ranking results: {e}")