"""Privacy / NDA guards shared by the build, the dist scanner and the résumé checker.

The deny-list itself is NOT in the repo (writing the names here would leak them). It lives in the
git-ignored `pipeline/denylist.local.txt` (format: see `pipeline/denylist.example.txt`). It holds the
NDA names and any other private markers (field names or values from private notes) that must never ship.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

@dataclass(frozen=True)
class Term:
    text: str
    case_sensitive: bool
    substring: bool = False  # 'sub:' terms match anywhere, even inside a longer identifier

    @property
    def pattern(self) -> re.Pattern[str]:
        flags = 0 if self.case_sensitive else re.IGNORECASE
        if self.substring:
            return re.compile(re.escape(self.text), flags)
        return re.compile(r"(?<![A-Za-z0-9_])" + re.escape(self.text) + r"(?![A-Za-z0-9_])", flags)


@dataclass(frozen=True)
class Hit:
    where: str
    term: str
    reason: str
    context: str

    def __str__(self) -> str:  # never print the full term list, only what matched and where
        return f"{self.where}: {self.reason} -> {self.term!r} … {self.context!r}"


class DenylistMissing(RuntimeError):
    pass


def parse_denylist(text: str) -> list[Term]:
    terms: list[Term] = []
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        forced = substring = False
        while True:  # prefixes combine in any order: 'cs:sub:Name'
            if line.startswith("cs:"):
                forced, line = True, line[3:].strip()
            elif line.startswith("sub:"):
                substring, line = True, line[4:].strip()
            else:
                break
        if not line:
            continue
        case_sensitive = forced or not any(ch.islower() for ch in line)
        terms.append(Term(line, case_sensitive, substring))
    return terms


def load_denylist(path: Path) -> list[Term]:
    if not path.exists():
        raise DenylistMissing(
            f"Deny-list not found at {path}. Create it (one term per line; see pipeline/denylist.example.txt) "
            "before building: the build fails closed without it."
        )
    terms = parse_denylist(path.read_text(encoding="utf-8"))
    if not terms:
        raise DenylistMissing(f"Deny-list at {path} is empty.")
    return terms


def _context(text: str, start: int, end: int, width: int = 30) -> str:
    return text[max(0, start - width) : min(len(text), end + width)].replace("\n", " ")


def scan_text(text: str, where: str, terms: list[Term]) -> list[Hit]:
    hits: list[Hit] = []
    for term in terms:
        for m in term.pattern.finditer(text):
            hits.append(Hit(where, m.group(0), "deny-list term", _context(text, m.start(), m.end())))
    return hits


def pdf_text(path: Path) -> str:
    """Extract text from a PDF (pypdf; dev dependency)."""
    from pypdf import PdfReader

    reader = PdfReader(str(path))
    parts = [page.extract_text() or "" for page in reader.pages]
    meta = reader.metadata or {}
    parts.extend(str(v) for v in meta.values())
    return "\n".join(parts)
