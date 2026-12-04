"""Shared utility for extracting and normalizing permitted external profile links from resume text."""

import re
from typing import Any, Dict, List, Optional


_URL_TOKEN_RE = re.compile(
    r"(https?://[^\s<>()\[\]\"']+|(?:www\.)?(?:github\.com|linkedin\.com|leetcode\.com|kaggle\.com|huggingface\.co|medium\.com|gitlab\.com)/[^\s<>()\[\]\"']+)",
    re.IGNORECASE,
)


def _normalize_url(raw: str) -> str:
    cleaned = raw.strip().rstrip(".,;:)]}>\"'")
    if not cleaned:
        return ""
    if not cleaned.lower().startswith(("http://", "https://")):
        return f"https://{cleaned}"
    return cleaned


def extract_permitted_profile_links(text: str) -> Dict[str, Any]:
    """Extract GitHub, LinkedIn, portfolio, and additional developer profile links."""
    github: Optional[str] = None
    linkedin: Optional[str] = None
    portfolio: Optional[str] = None
    other_links: List[str] = []
    seen = set()

    for match in _URL_TOKEN_RE.finditer(text or ""):
        url = _normalize_url(match.group(0))
        if not url or url.lower() in seen:
            continue
        seen.add(url.lower())
        low = url.lower()

        if "github.com/" in low:
            # Keep user root profile URL if repo path is given, plus store repo URL in other_links
            gh_user = re.search(r"https?://(?:www\.)?github\.com/([A-Za-z0-9_-]+)", url, re.IGNORECASE)
            if gh_user and not github:
                github = f"https://github.com/{gh_user.group(1)}"
                if url.rstrip("/").lower() != github.lower():
                    other_links.append(url)
            elif url != github:
                other_links.append(url)
        elif "linkedin.com/" in low:
            if not linkedin:
                linkedin = url
            elif url != linkedin:
                other_links.append(url)
        else:
            if not portfolio:
                portfolio = url
            else:
                other_links.append(url)

    return {
        "github": github,
        "linkedin": linkedin,
        "portfolio": portfolio,
        "other_links": other_links[:4],
        "has_permitted_sources": bool(github or linkedin or portfolio or other_links),
    }
