import pdfplumber
import docx
import os
import re
import zipfile
from typing import Optional, List

class ResumeParser:
    PLAIN_TEXT_EXTENSIONS = {
        ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".yaml", ".yml",
        ".xml", ".html", ".htm", ".rst", ".log", ".text", ".tex", ".org",
        ".rtf", ".ini", ".cfg", ".conf",
    }
    DOCUMENT_EXTENSIONS = {".pdf", ".docx", ".doc"}
    SUPPORTED_EXTENSIONS = DOCUMENT_EXTENSIONS | PLAIN_TEXT_EXTENSIONS

    @staticmethod
    def extract_zip(zip_path: str, extract_to: str) -> List[str]:
        """Extract resumes from zip file (handles nested folders)"""
        all_files = []
        try:
            with zipfile.ZipFile(zip_path, 'r') as zip_ref:
                zip_ref.extractall(extract_to)
                # Get all extracted files
                for root, dirs, files in os.walk(extract_to):
                    for file in files:
                        ext = os.path.splitext(file)[1].lower()
                        if ext in ResumeParser.SUPPORTED_EXTENSIONS:
                            full_path = os.path.join(root, file)
                            all_files.append(full_path)
            print(f"✅ Extracted {len(all_files)} resume files from zip")
            return all_files
        except Exception as e:
            print(f"❌ Error extracting zip: {e}")
            return []

    @staticmethod
    def parse_pdf(file_path: str) -> Optional[str]:
        """Extract text from PDF resume"""
        try:
            text = ""
            with pdfplumber.open(file_path) as pdf:
                for page in pdf.pages:
                    page_text = page.extract_text()
                    if page_text:
                        text += page_text + "\n"
            return text.strip() if text else None
        except Exception as e:
            print(f"Error parsing PDF {file_path}: {e}")
            return None

    @staticmethod
    def parse_docx(file_path: str) -> Optional[str]:
        """Extract text from DOCX resume"""
        try:
            doc = docx.Document(file_path)
            full_text = []
            for paragraph in doc.paragraphs:
                if paragraph.text.strip():
                    full_text.append(paragraph.text)
            return "\n".join(full_text).strip() if full_text else None
        except Exception as e:
            print(f"Error parsing DOCX {file_path}: {e}")
            return None

    @staticmethod
    def parse_plain_text(file_path: str, ext: str = "") -> Optional[str]:
        """Read UTF-8/text files cleanly, stripping markup from HTML or RTF when present."""
        try:
            with open(file_path, "rb") as raw_f:
                sample = raw_f.read(4096)
            if b"\x00" in sample:
                return None

            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                text = f.read()

            if ext in {".html", ".htm"}:
                text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text, flags=re.IGNORECASE | re.DOTALL)
                text = re.sub(r"<[^>]+>", " ", text)
                text = re.sub(r"[ \t]+", " ", text)
            elif ext == ".rtf":
                text = re.sub(r"\\[a-zA-Z]+-?\d*\s?", " ", text)
                text = re.sub(r"[{}]", "", text)

            cleaned = text.strip()
            return cleaned if cleaned else None
        except Exception as e:
            print(f"Error reading text file {file_path}: {e}")
            return None

    @staticmethod
    def parse_resume(file_path: str) -> Optional[str]:
        """Main method to parse any supported document or text file."""
        if not os.path.exists(file_path):
            return None

        ext = os.path.splitext(file_path)[1].lower()
        if ext == ".pdf":
            return ResumeParser.parse_pdf(file_path)
        if ext == ".docx":
            return ResumeParser.parse_docx(file_path)
        if ext == ".doc":
            # Best-effort fallback for plain/UTF-8 .doc files saved cleanly
            return ResumeParser.parse_plain_text(file_path, ext=ext)
        if ext in ResumeParser.PLAIN_TEXT_EXTENSIONS or ext == "":
            return ResumeParser.parse_plain_text(file_path, ext=ext)

        return None

    @staticmethod
    def get_all_resumes(folder_path: str) -> List[str]:
        """Get all supported resume files from folder (including subfolders)"""
        resume_files = []
        for root, dirs, files in os.walk(folder_path):
            for filename in files:
                ext = os.path.splitext(filename)[1].lower()
                if ext in ResumeParser.SUPPORTED_EXTENSIONS:
                    full_path = os.path.join(root, filename)
                    resume_files.append(full_path)
        return resume_files