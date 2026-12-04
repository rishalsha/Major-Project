"""
Input Validation Agent (Workflow 1/2 - Parallel Preparation Track)
Validates readable files, allowed types, duplicates, and permitted verification sources.
"""

import hashlib
import os
import re
from typing import Any, Dict, List, Set

from src.utils.file_parser import ResumeParser
from src.utils.link_extractor import extract_permitted_profile_links


class InputValidationAgent:
    """Validates uploaded resume files and extracts permitted verification sources."""

    ALLOWED_EXTENSIONS = ResumeParser.SUPPORTED_EXTENSIONS | {""}
    MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024  # 15 MB per resume
    MIN_TEXT_LENGTH = 30

    def __init__(self):
        self.parser = ResumeParser()

    @staticmethod
    def _file_sha256(file_path: str) -> str:
        hasher = hashlib.sha256()
        with open(file_path, "rb") as f:
            for chunk in iter(lambda: f.read(8192), b""):
                hasher.update(chunk)
        return hasher.hexdigest()

    @staticmethod
    def _normalize_text_fingerprint(text: str) -> str:
        normalized = re.sub(r"\s+", " ", text.lower()).strip()
        return hashlib.sha256(normalized.encode("utf-8")).hexdigest()

    @staticmethod
    def extract_permitted_sources(text: str) -> Dict[str, Any]:
        """Extract permitted external profile links for downstream background verification."""
        return extract_permitted_profile_links(text)

    def validate_files(self, file_paths: List[str]) -> Dict[str, Any]:
        """Validate all resume files for readability, supported extension, and duplicates."""
        valid_files: List[Dict[str, Any]] = []
        rejected_files: List[Dict[str, Any]] = []
        duplicate_files: List[Dict[str, Any]] = []
        permitted_sources_by_file: Dict[str, Dict[str, Any]] = {}

        seen_file_hashes: Set[str] = set()
        seen_text_hashes: Set[str] = set()

        for file_path in file_paths:
            filename = os.path.basename(file_path)
            if not os.path.exists(file_path) or not os.path.isfile(file_path):
                rejected_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "File does not exist or is not a regular file",
                })
                continue

            ext = os.path.splitext(filename)[1].lower()
            if ext not in self.ALLOWED_EXTENSIONS:
                rejected_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": f"Unsupported file type: {ext or 'none'}",
                })
                continue

            size_bytes = os.path.getsize(file_path)
            if size_bytes == 0:
                rejected_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "File is empty (0 bytes)",
                })
                continue

            if size_bytes > self.MAX_FILE_SIZE_BYTES:
                rejected_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": f"File exceeds max allowed size ({size_bytes} bytes)",
                })
                continue

            file_hash = self._file_sha256(file_path)
            if file_hash in seen_file_hashes:
                duplicate_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "Exact binary duplicate of an earlier resume",
                    "file_hash": file_hash,
                })
                continue

            extracted_text = self.parser.parse_resume(file_path)
            if not extracted_text or len(extracted_text.strip()) < self.MIN_TEXT_LENGTH:
                rejected_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "Unreadable or insufficient text content",
                })
                continue

            text_hash = self._normalize_text_fingerprint(extracted_text)
            if text_hash in seen_text_hashes:
                duplicate_files.append({
                    "file": file_path,
                    "filename": filename,
                    "reason": "Duplicate text content across different files",
                    "file_hash": file_hash,
                    "text_hash": text_hash,
                })
                continue

            seen_file_hashes.add(file_hash)
            seen_text_hashes.add(text_hash)

            sources = self.extract_permitted_sources(extracted_text)
            permitted_sources_by_file[file_path] = sources

            valid_files.append({
                "file": file_path,
                "filename": filename,
                "extension": ext,
                "size_bytes": size_bytes,
                "file_hash": file_hash,
                "text_hash": text_hash,
                "char_count": len(extracted_text),
                "permitted_sources": sources,
            })

        return {
            "status": "completed",
            "valid_files": valid_files,
            "rejected_files": rejected_files,
            "duplicate_files": duplicate_files,
            "permitted_sources_by_file": permitted_sources_by_file,
            "summary": {
                "total_received": len(file_paths),
                "valid_count": len(valid_files),
                "rejected_count": len(rejected_files),
                "duplicate_count": len(duplicate_files),
            },
        }


OptionalMatchStr = str
