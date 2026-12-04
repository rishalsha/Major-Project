"""
3. Background Verification Agent (Workflow 1/2)
Verifies candidate claims via GitHub API + HTML scraping of linked GitHub,
LinkedIn, portfolio, and developer profile URLs, emitting live progress events.
"""

import asyncio
import inspect
import json
import os
import re
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional

import lxml.html
import requests
from dotenv import load_dotenv

load_dotenv()

SCRAPE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}


class BackgroundVerifierLocalAgent:
    def __init__(self):
        print("✅ Background verifier configured (GitHub API + Web Scraper).")

    @staticmethod
    async def _emit_progress(
        on_progress: Optional[Callable[[Dict[str, Any]], Any]],
        event: Dict[str, Any],
    ) -> None:
        if not on_progress:
            return
        payload = {
            "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            **event,
        }
        result = on_progress(payload)
        if inspect.isawaitable(result):
            await result

    @staticmethod
    def _clean_text(text: str) -> str:
        return re.sub(r"\s+", " ", text or "").strip()

    @staticmethod
    def _extract_html_metadata(html_text: str) -> Dict[str, Any]:
        """Parse title, meta descriptions, and visible text snippet from HTML via lxml."""
        try:
            doc = lxml.html.fromstring(html_text)
        except Exception:
            return {"title": "", "description": "", "text_snippet": "", "full_text": ""}

        title = ""
        title_nodes = doc.xpath("//title/text()")
        if title_nodes:
            title = BackgroundVerifierLocalAgent._clean_text(title_nodes[0])

        og_title = doc.xpath("//meta[@property='og:title']/@content")
        if og_title and not title:
            title = BackgroundVerifierLocalAgent._clean_text(og_title[0])

        desc_nodes = doc.xpath(
            "//meta[@name='description']/@content | //meta[@property='og:description']/@content"
        )
        description = BackgroundVerifierLocalAgent._clean_text(desc_nodes[0]) if desc_nodes else ""

        for bad in doc.xpath("//script | //style | //noscript | //svg"):
            parent = bad.getparent()
            if parent is not None:
                parent.remove(bad)

        raw_body = " ".join(doc.xpath("//body//text()") or doc.xpath("//text()"))
        full_text = BackgroundVerifierLocalAgent._clean_text(raw_body)
        return {
            "title": title[:160],
            "description": description[:280],
            "text_snippet": full_text[:400],
            "full_text": full_text[:8000],
        }

    def _scrape_github_profile_html(self, github_username: str) -> Optional[Dict[str, Any]]:
        """Scrape public GitHub profile HTML for bio, pinned repos, languages, and counts."""
        url = f"https://github.com/{github_username}"
        try:
            resp = requests.get(url, headers=SCRAPE_HEADERS, timeout=(4, 6))
            if not resp.ok:
                return None

            doc = lxml.html.fromstring(resp.text)
            bio_nodes = doc.xpath("//*[contains(@class, 'p-note') or @data-bio-text]//text()")
            bio = self._clean_text(" ".join(bio_nodes))

            pinned_repos: List[str] = []
            for repo_el in doc.xpath("//*[contains(@class, 'pinned-item-list-item')]//span[contains(@class, 'repo')]//text()"):
                name = self._clean_text(repo_el)
                if name and name not in pinned_repos:
                    pinned_repos.append(name)

            langs: List[str] = []
            for lang_el in doc.xpath("//*[@itemprop='programmingLanguage']//text()"):
                lang = self._clean_text(lang_el)
                if lang and lang not in langs:
                    langs.append(lang)

            # Parse repo & follower counters when present on HTML profile
            repo_count = 0
            repo_counter = doc.xpath("//a[contains(@href, 'tab=repositories')]//span[contains(@class, 'Counter')]//text()")
            if repo_counter:
                digits = re.findall(r"\d+", repo_counter[0].replace(",", ""))
                if digits:
                    repo_count = int(digits[0])

            follower_count = 0
            follower_nodes = doc.xpath("//a[contains(@href, 'tab=followers')]//span[contains(@class, 'text-bold')]//text()")
            if follower_nodes:
                digits = re.findall(r"\d+", follower_nodes[0].replace(",", ""))
                if digits:
                    follower_count = int(digits[0])

            return {
                "url": url,
                "http_status": resp.status_code,
                "repositories": repo_count,
                "followers": follower_count,
                "languages_used": langs[:6],
                "pinned_repos": pinned_repos[:6],
                "bio": bio[:240],
                "scrape_source": "github_html",
            }
        except Exception as e:
            print(f"      ⚠️ GitHub HTML scrape failed for {github_username}: {e}")
            return None

    def _fetch_github_profile_data(self, github_username: str) -> Optional[Dict[str, Any]]:
        """Fetch GitHub profile via REST API and enrich/fallback with HTML scraping."""
        headers = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "HireIQ/2.0",
        }
        github_token = os.getenv("GITHUB_TOKEN")
        if github_token:
            headers["Authorization"] = f"Bearer {github_token.strip()}"

        api_result: Optional[Dict[str, Any]] = None
        try:
            profile_response = requests.get(
                f"https://api.github.com/users/{github_username}",
                headers=headers,
                timeout=(4, 6),
            )
            if profile_response.ok:
                profile_data = profile_response.json()
                repos_response = requests.get(
                    f"https://api.github.com/users/{github_username}/repos?per_page=100&sort=updated",
                    headers=headers,
                    timeout=(4, 6),
                )

                languages: List[str] = []
                repo_names: List[str] = []
                total_stars = 0
                if repos_response.ok:
                    repo_items = repos_response.json()
                    language_counts: Dict[str, int] = {}
                    for repo in repo_items:
                        if repo.get("name"):
                            repo_names.append(repo["name"])
                        total_stars += int(repo.get("stargazers_count", 0) or 0)
                        language = repo.get("language")
                        if language:
                            language_counts[language] = language_counts.get(language, 0) + 1

                    languages = [
                        language
                        for language, _ in sorted(
                            language_counts.items(),
                            key=lambda item: item[1],
                            reverse=True,
                        )[:6]
                    ]

                api_result = {
                    "url": f"https://github.com/{github_username}",
                    "http_status": profile_response.status_code,
                    "repositories": int(profile_data.get("public_repos", 0)),
                    "followers": int(profile_data.get("followers", 0)),
                    "total_stars": total_stars,
                    "languages_used": languages,
                    "pinned_repos": repo_names[:6],
                    "bio": self._clean_text(profile_data.get("bio") or "")[:240],
                    "scrape_source": "github_api",
                }
        except Exception as e:
            print(f"      ❌ GitHub API lookup failed for {github_username}: {e}")

        html_result = self._scrape_github_profile_html(github_username)
        if api_result and html_result:
            # Enrich API result with HTML pinned repos/bio if missing
            if not api_result.get("bio") and html_result.get("bio"):
                api_result["bio"] = html_result["bio"]
            if html_result.get("pinned_repos"):
                api_result["pinned_repos"] = html_result["pinned_repos"]
            api_result["scrape_source"] = "github_api+html"
            return api_result

        return api_result or html_result

    def _scrape_web_profile(
        self,
        url: str,
        claimed_skills: List[str],
        source_type: str = "portfolio",
    ) -> Dict[str, Any]:
        """Scrape a candidate portfolio, blog, or developer profile page and match skills."""
        try:
            resp = requests.get(url, headers=SCRAPE_HEADERS, timeout=(4, 6), allow_redirects=True)
            if not resp.ok:
                return {
                    "source_type": source_type,
                    "url": url,
                    "status": "unreachable",
                    "http_status": resp.status_code,
                    "scraped_title": "",
                    "summary": f"HTTP {resp.status_code} returned while fetching {url}",
                    "matched_skills": [],
                }

            meta = self._extract_html_metadata(resp.text)
            haystack = f"{meta['title']} {meta['description']} {meta['full_text']}".lower()
            matched = [
                sk for sk in claimed_skills
                if sk and re.search(rf"(?<![a-z0-9]){re.escape(sk.lower())}(?![a-z0-9])", haystack)
            ]

            return {
                "source_type": source_type,
                "url": url,
                "status": "scraped",
                "http_status": resp.status_code,
                "scraped_title": meta["title"] or url,
                "description": meta["description"],
                "text_snippet": meta["text_snippet"],
                "matched_skills": matched[:10],
                "summary": (
                    f"Scraped '{meta['title'] or url}' (HTTP {resp.status_code})"
                    + (f" — matched {len(matched)} claimed skills" if matched else "")
                ),
            }
        except Exception as e:
            return {
                "source_type": source_type,
                "url": url,
                "status": "error",
                "http_status": None,
                "scraped_title": "",
                "summary": f"Scrape failed for {url}: {str(e)[:120]}",
                "matched_skills": [],
            }

    def _scrape_linkedin_profile(self, url: str, claimed_skills: List[str]) -> Dict[str, Any]:
        """Fetch LinkedIn URL and extract public OpenGraph metadata if served (respects authwalls)."""
        try:
            resp = requests.get(url, headers=SCRAPE_HEADERS, timeout=(4, 6), allow_redirects=True)
            final_url = str(getattr(resp, "url", url) or url).lower()

            if resp.status_code in (403, 429, 999) or "authwall" in final_url or "/login" in final_url:
                return {
                    "source_type": "linkedin",
                    "url": url,
                    "status": "auth_gated",
                    "http_status": resp.status_code,
                    "scraped_title": "",
                    "matched_skills": [],
                    "summary": f"LinkedIn profile URL valid but auth-gated (HTTP {resp.status_code})",
                }

            if not resp.ok:
                return {
                    "source_type": "linkedin",
                    "url": url,
                    "status": "unreachable",
                    "http_status": resp.status_code,
                    "scraped_title": "",
                    "matched_skills": [],
                    "summary": f"LinkedIn returned HTTP {resp.status_code}",
                }

            meta = self._extract_html_metadata(resp.text)
            haystack = f"{meta['title']} {meta['description']} {meta['full_text']}".lower()
            if "sign in" in meta["title"].lower() or "join linkedin" in meta["title"].lower():
                return {
                    "source_type": "linkedin",
                    "url": url,
                    "status": "auth_gated",
                    "http_status": resp.status_code,
                    "scraped_title": meta["title"],
                    "matched_skills": [],
                    "summary": "LinkedIn profile reached; public details gated behind login wall",
                }

            matched = [
                sk for sk in claimed_skills
                if sk and re.search(rf"(?<![a-z0-9]){re.escape(sk.lower())}(?![a-z0-9])", haystack)
            ]
            return {
                "source_type": "linkedin",
                "url": url,
                "status": "scraped",
                "http_status": resp.status_code,
                "scraped_title": meta["title"] or "LinkedIn Profile",
                "description": meta["description"],
                "matched_skills": matched[:10],
                "summary": f"Scraped public LinkedIn metadata: {meta['title'] or 'Profile verified'}",
            }
        except Exception as e:
            return {
                "source_type": "linkedin",
                "url": url,
                "status": "error",
                "http_status": None,
                "scraped_title": "",
                "matched_skills": [],
                "summary": f"LinkedIn fetch error: {str(e)[:120]}",
            }

    async def verify_candidates(self, screening_output: Dict) -> Dict:
        """Main async method to verify all candidates using public profile data."""
        eligible_candidates = screening_output.get("eligible_candidates", [])
        verified_candidates_output = []

        print(f"\n📋 Processing {len(eligible_candidates)} candidates with GitHub + Web Scraper...")

        for i, candidate in enumerate(eligible_candidates, 1):
            candidate_name = candidate.get("candidate_info", {}).get("name", "Unknown")

            github_username = self.extract_github_username(candidate)
            github_verified = False
            github_score = 0

            if github_username:
                print(f"   🐙 Checking GitHub for {github_username}...")
                api_result = await asyncio.to_thread(self._fetch_github_profile_data, github_username)

                if api_result:
                    repos = int(api_result.get("repositories", 0))
                    followers = int(api_result.get("followers", 0))
                    github_score = self.calculate_github_score(repos, followers)
                    github_verified = True

            linkedin_url = self.extract_linkedin_url(candidate)
            linkedin_verified = bool(linkedin_url)
            linkedin_score = 3 if linkedin_url else 0

            is_verified = github_verified or linkedin_verified
            verification_score = self.calculate_verification_score(
                github_verified,
                github_score,
                linkedin_verified,
                linkedin_score,
            )

            if is_verified:
                verified_candidates_output.append(
                    {
                        "name": candidate_name,
                        "verification_score": verification_score,
                    }
                )

            status = "✅ VERIFIED" if is_verified else "❌ NOT VERIFIED"
            print(f"   [{i}/{len(eligible_candidates)}] {status} - {candidate_name} - Score: {verification_score}/10")

        self._save_verified_candidates(verified_candidates_output)

        return {
            "status": "completed",
            "verified_count": len(verified_candidates_output),
            "verified_candidates": verified_candidates_output,
        }

    async def _verify_single_anonymized_candidate(
        self,
        idx: int,
        total: int,
        candidate: Dict[str, Any],
        pii_vault: Dict[str, Dict],
        permitted_sources_by_file: Dict[str, Dict],
        on_progress: Optional[Callable[[Dict[str, Any]], Any]],
    ) -> Dict[str, Any]:
        uid = candidate.get("candidate_uid") or candidate.get("candidate_info", {}).get("name", "Unknown")
        file_path = candidate.get("file", "")
        vault_entry = pii_vault.get(uid, {})
        sources = (
            permitted_sources_by_file.get(file_path)
            or vault_entry.get("profile_links")
            or candidate.get("profile_links", {})
        )
        claimed_skills = list(
            candidate.get("skills_summary", {}).get("skills")
            or candidate.get("skills")
            or []
        )

        github_url = sources.get("github") if isinstance(sources, dict) else None
        linkedin_url = sources.get("linkedin") if isinstance(sources, dict) else None
        portfolio_url = sources.get("portfolio") if isinstance(sources, dict) else None
        other_links = list(sources.get("other_links") or []) if isinstance(sources, dict) else []

        await self._emit_progress(on_progress, {
            "stage": "background_verification",
            "event_type": "candidate_verification_started",
            "candidate_uid": uid,
            "index": idx,
            "total": total,
            "sources": {
                "github": bool(github_url),
                "linkedin": bool(linkedin_url),
                "portfolio": bool(portfolio_url),
                "other_count": len(other_links),
            },
        })

        github_username = None
        if github_url:
            match = re.search(r"github\.com/([\w-]+)", github_url, re.IGNORECASE)
            if match:
                github_username = match.group(1).strip()

        async def _check_github():
            if not github_username:
                return None
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_started",
                "candidate_uid": uid,
                "source_type": "github",
                "url": github_url,
            })
            api_result = await asyncio.to_thread(self._fetch_github_profile_data, github_username)
            gh_verified = False
            gh_score = 0
            gh_metrics: Dict[str, Any] = {}
            claims: List[str] = []
            mismatches: List[str] = []
            if api_result:
                repos = int(api_result.get("repositories", 0))
                followers = int(api_result.get("followers", 0))
                languages_used = api_result.get("languages_used", [])
                pinned_repos = api_result.get("pinned_repos", [])
                gh_score = self.calculate_github_score(repos, followers)
                gh_verified = True
                gh_metrics = {
                    "url": github_url,
                    "repositories": repos,
                    "followers": followers,
                    "total_stars": api_result.get("total_stars", 0),
                    "languages_used": languages_used,
                    "pinned_repos": pinned_repos,
                    "bio": api_result.get("bio", ""),
                    "scrape_source": api_result.get("scrape_source", "github_api"),
                }
                claims.append(
                    f"GitHub verified ({api_result.get('scrape_source')}): {repos} repos, {followers} followers"
                )
                claimed_lower = {s.lower() for s in claimed_skills}
                lang_lower = {l.lower() for l in languages_used}
                overlap = sorted(claimed_lower & lang_lower)
                if overlap:
                    claims.append(f"GitHub languages match resume skills: {', '.join(overlap)}")
                elif languages_used:
                    mismatches.append(
                        f"GitHub top languages ({', '.join(languages_used[:3])}) differ from primary resume skills"
                    )
                gh_check = {
                    "source_type": "github",
                    "url": github_url,
                    "status": "scraped",
                    "http_status": api_result.get("http_status", 200),
                    "scraped_title": f"@{github_username} ({repos} repos)",
                    "matched_skills": overlap,
                    "summary": f"Scraped {repos} repos, {followers} followers, languages: {', '.join(languages_used[:4]) or 'N/A'}",
                }
            else:
                mismatches.append(f"GitHub profile {github_url} could not be reached or parsed")
                gh_check = {
                    "source_type": "github",
                    "url": github_url,
                    "status": "unreachable",
                    "http_status": None,
                    "scraped_title": f"@{github_username}",
                    "matched_skills": [],
                    "summary": "GitHub profile unreachable or rate-limited",
                }
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_completed",
                "candidate_uid": uid,
                **gh_check,
                "github_metrics": gh_metrics,
            })
            return gh_verified, gh_score, gh_metrics, gh_check, claims, mismatches

        async def _check_web(src_type: str, target_url: str):
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_started",
                "candidate_uid": uid,
                "source_type": src_type,
                "url": target_url,
            })
            web_check = await asyncio.to_thread(
                self._scrape_web_profile, target_url, claimed_skills, src_type
            )
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_completed",
                "candidate_uid": uid,
                **web_check,
            })
            return web_check

        async def _check_linkedin():
            if not linkedin_url:
                return None
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_started",
                "candidate_uid": uid,
                "source_type": "linkedin",
                "url": linkedin_url,
            })
            li_check = await asyncio.to_thread(
                self._scrape_linkedin_profile, linkedin_url, claimed_skills
            )
            await self._emit_progress(on_progress, {
                "stage": "background_verification",
                "event_type": "scraping_source_completed",
                "candidate_uid": uid,
                **li_check,
            })
            return li_check

        web_targets: List[tuple] = []
        if portfolio_url:
            web_targets.append(("portfolio", portfolio_url))
        for extra_url in other_links[:2]:
            web_targets.append(("developer_link", extra_url))

        gh_task = _check_github()
        web_tasks = [_check_web(src_type, target_url) for src_type, target_url in web_targets]
        li_task = _check_linkedin()

        gh_res, li_res, *web_results = await asyncio.gather(gh_task, li_task, *web_tasks)

        source_checks: List[Dict[str, Any]] = []
        verified_claims: List[str] = []
        claim_mismatches: List[str] = []

        github_verified = False
        github_score = 0
        github_metrics: Dict[str, Any] = {}
        if gh_res is not None:
            github_verified, github_score, github_metrics, gh_check, gh_claims, gh_mismatches = gh_res
            source_checks.append(gh_check)
            verified_claims.extend(gh_claims)
            claim_mismatches.extend(gh_mismatches)

        portfolio_verified = False
        portfolio_score = 0
        for web_check in web_results:
            source_checks.append(web_check)
            if web_check["status"] == "scraped":
                portfolio_verified = True
                portfolio_score = max(portfolio_score, 3 if web_check["matched_skills"] else 2)
                verified_claims.append(web_check["summary"])
            else:
                claim_mismatches.append(web_check["summary"])

        linkedin_verified = False
        linkedin_score = 0
        if li_res is not None:
            source_checks.append(li_res)
            if li_res["status"] in ("scraped", "auth_gated"):
                linkedin_verified = True
                linkedin_score = 3 if li_res["status"] == "scraped" else 2
                verified_claims.append(li_res["summary"])
            else:
                claim_mismatches.append(li_res["summary"])

        is_verified = github_verified or portfolio_verified or linkedin_verified
        verification_score = self.calculate_verification_score(
            github_verified=github_verified,
            github_score=max(github_score, portfolio_score),
            linkedin_verified=linkedin_verified,
            linkedin_score=linkedin_score,
        )

        detail = {
            "candidate_uid": uid,
            "verified": is_verified,
            "verification_score": verification_score,
            "github_verified": github_verified,
            "linkedin_verified": linkedin_verified,
            "portfolio_present": bool(portfolio_url or other_links),
            "portfolio_verified": portfolio_verified,
            "github_metrics": github_metrics,
            "source_checks": source_checks,
            "verified_claims": verified_claims,
            "claim_mismatches": claim_mismatches,
        }

        await self._emit_progress(on_progress, {
            "stage": "background_verification",
            "event_type": "candidate_verification_completed",
            "candidate_uid": uid,
            "verified": is_verified,
            "verification_score": verification_score,
            "source_count": len(source_checks),
            "verified_claims": verified_claims,
            "claim_mismatches": claim_mismatches,
        })

        return detail

    async def verify_anonymized_candidates(
        self,
        screening_output: Dict,
        pii_vault: Optional[Dict[str, Dict]] = None,
        permitted_sources_by_file: Optional[Dict[str, Dict]] = None,
        on_progress: Optional[Callable[[Dict[str, Any]], Any]] = None,
        candidates_list: Optional[List[Dict[str, Any]]] = None,
        max_concurrency: int = 5,
    ) -> Dict:
        """
        3. Background Verification Agent (Workflow 1/2 - Concurrent)
        Scrapes linked GitHub, Portfolio/Developer websites, and LinkedIn profiles
        concurrently across sources and candidates while streaming live progress events.
        """
        target_candidates = (
            candidates_list
            if candidates_list is not None
            else screening_output.get("eligible_candidates", [])
        )
        pii_vault = pii_vault or {}
        permitted_sources_by_file = permitted_sources_by_file or {}
        total = len(target_candidates)
        semaphore = asyncio.Semaphore(max(1, max_concurrency))

        async def _worker(idx: int, cand: Dict[str, Any]) -> Dict[str, Any]:
            async with semaphore:
                return await self._verify_single_anonymized_candidate(
                    idx=idx,
                    total=total,
                    candidate=cand,
                    pii_vault=pii_vault,
                    permitted_sources_by_file=permitted_sources_by_file,
                    on_progress=on_progress,
                )

        details_list = await asyncio.gather(
            *(_worker(i, c) for i, c in enumerate(target_candidates, 1))
        )

        verified_candidates_output: List[Dict[str, Any]] = []
        verification_details_by_uid: Dict[str, Dict[str, Any]] = {}

        for detail in details_list:
            uid = detail["candidate_uid"]
            verification_details_by_uid[uid] = detail
            if detail["verified"]:
                verified_candidates_output.append({
                    "candidate_uid": uid,
                    "name": uid,
                    "verification_score": detail["verification_score"],
                    "verified_claims": detail["verified_claims"],
                    "claim_mismatches": detail["claim_mismatches"],
                    "github_metrics": detail["github_metrics"],
                    "source_checks": detail["source_checks"],
                })

        self._save_verified_candidates(verified_candidates_output)

        return {
            "status": "completed",
            "verified_count": len(verified_candidates_output),
            "verified_candidates": verified_candidates_output,
            "verification_details_by_uid": verification_details_by_uid,
        }

    def _save_verified_candidates(self, verified_candidates: List[Dict]):
        """Save only verified candidate names and scores to output file"""
        try:
            os.makedirs("output", exist_ok=True)

            output_data = {
                "export_timestamp": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "total_verified_candidates": len(verified_candidates),
                "verified_candidates": verified_candidates,
            }

            output_file = "output/background_verification_report.json"
            with open(output_file, "w", encoding="utf-8") as f:
                json.dump(output_data, f, indent=2, ensure_ascii=False)

            print(f"✅ Verified candidates saved to: {output_file}")
            print("\n📊 VERIFIED CANDIDATES SUMMARY:")
            print(f"   Total Verified: {len(verified_candidates)}")
            for candidate in verified_candidates:
                print(f"   👤 {candidate['name']} - Score: {candidate['verification_score']}/10")

        except Exception as e:
            print(f"❌ Failed to save verified candidates: {e}")

    def calculate_github_score(self, repos, followers):
        score = 0

        if repos > 0:
            score += 1
        if repos >= 5:
            score += 1
        if repos >= 10:
            score += 1
        if repos >= 20:
            score += 1

        if followers >= 1:
            score += 1
        if followers >= 5:
            score += 1
        if followers >= 10:
            score += 1
        if followers >= 50:
            score += 1

        return min(score, 5)

    def calculate_verification_score(self, github_verified: bool, github_score: int, linkedin_verified: bool, linkedin_score: int) -> int:
        base_score = max(github_score, linkedin_score) * 2
        if github_verified and linkedin_verified:
            base_score = min(base_score + 2, 10)
        return base_score

    def extract_github_username(self, candidate: Dict) -> Optional[str]:
        github_url = candidate.get("profile_links", {}).get("github")
        if github_url:
            match = re.search(r"github\.com/([\w-]+)", github_url, re.IGNORECASE)
            if match:
                return match.group(1).strip()
        return None

    def extract_linkedin_url(self, candidate: Dict) -> Optional[str]:
        return candidate.get("profile_links", {}).get("linkedin")
