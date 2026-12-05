"""Privacy gate:  uv run python -m pipeline.check_dist [DIST_DIR]
                uv run python -m pipeline.check_dist --rev <commit>   (tracked files of one commit only)

Runs after `vite build` (see package.json "build"). Exits non-zero if dist/ contains:
  * any deny-list term (pipeline/denylist.local.txt, gitignored; missing list = failure),
  * any docs/ file (by name, *.md, or by a distinctive line of its text),
  * the dev-only mock world.
Text inside PDFs (e.g. a future resume.pdf) is extracted and scanned too.
It also scans every git-tracked file for deny-list terms, because those are what GitHub publishes.
`--rev` scans a commit's tree instead (the local pre-push hook uses it on what is being pushed).
"""

from __future__ import annotations

import base64
import hashlib
import re
import subprocess
import sys
from pathlib import Path

from . import config
from .privacy import DenylistMissing, Term, load_denylist, pdf_text, scan_text

TEXT_SUFFIXES = {".html", ".htm", ".js", ".mjs", ".css", ".json", ".txt", ".xml", ".svg", ".map", ".webmanifest", ".md", ""}
EXTRA_FORBIDDEN = ("MOCK WORLD", "dev-mock-world")


def _doc_fingerprints(docs_dir: Path, per_file: int = 6) -> dict[str, list[str]]:
    """A few long, distinctive lines from each docs/ file; finding one in dist means docs leaked."""
    out: dict[str, list[str]] = {}
    if not docs_dir.exists():
        return out
    for md in sorted(docs_dir.rglob("*.md")):
        lines = [ln.strip() for ln in md.read_text(encoding="utf-8").splitlines()]
        lines = [ln for ln in lines if len(ln) > 70 and not ln.startswith(("|", "```", "http"))]
        if lines:
            step = max(1, len(lines) // per_file)
            out[md.name] = lines[::step][:per_file]
    return out


def check(dist: Path, terms: list[Term], docs_dir: Path) -> list[str]:
    problems: list[str] = []
    if not dist.is_dir():
        return [f"{dist} does not exist — run `vite build` first"]
    doc_names = {p.name for p in docs_dir.rglob("*")} if docs_dir.exists() else set()
    fingerprints = _doc_fingerprints(docs_dir)

    for path in sorted(p for p in dist.rglob("*") if p.is_file()):
        rel = str(path.relative_to(dist))
        if "docs" in path.relative_to(dist).parts:
            problems.append(f"{rel}: a docs/ directory was copied into the build")
        if path.suffix == ".md" or path.name in doc_names:
            problems.append(f"{rel}: docs/notes file in the build")
        if path.suffix.lower() == ".pdf":
            try:
                text = pdf_text(path)
            except Exception as exc:  # unreadable PDF: can't prove it's clean
                problems.append(f"{rel}: could not extract PDF text to check it ({exc})")
                continue
        elif path.suffix.lower() in TEXT_SUFFIXES or path.name.startswith("_"):
            text = path.read_text(encoding="utf-8", errors="replace")
        else:
            continue  # images, fonts
        problems += [str(h) for h in scan_text(text, rel, terms)]
        problems += [f"{rel}: dev-only code shipped ({s!r})" for s in EXTRA_FORBIDDEN if s in text]
        for doc, lines in fingerprints.items():
            for line in lines:
                if line in text:
                    problems.append(f"{rel}: contains text from docs/{doc}: {line[:60]!r}…")
                    break
    return problems


_SKIP_TRACKED = {"package-lock.json", "uv.lock"}  # third-party names and hashes only


def _git(*args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(["git", "-C", str(config.ROOT), *args], capture_output=True, check=False)


def check_tracked(terms: list[Term], rev: str | None = None) -> list[str]:
    """Deny-list scan of the git-tracked files: the working tree copies, or a commit's blobs (rev)."""
    listing = _git("ls-tree", "-r", "-z", "--name-only", rev) if rev else _git("ls-files", "-z")
    if listing.returncode != 0:
        return [] if rev is None else [f"git: cannot list files of {rev}"]  # not a repo: nothing published
    problems: list[str] = []
    for name in filter(None, listing.stdout.decode().split("\0")):
        if Path(name).name in _SKIP_TRACKED:
            continue
        if rev:
            blob = _git("show", f"{rev}:{name}")
            data = blob.stdout if blob.returncode == 0 else b""
        else:
            path = config.ROOT / name
            data = path.read_bytes() if path.is_file() else b""
        if b"\0" in data[:4096]:
            continue  # binary (images, fonts)
        problems += [f"tracked {h}" for h in scan_text(data.decode("utf-8", errors="replace"), name, terms)]
    return problems


_INLINE_JS = re.compile(r"<script(?![^>]*\bsrc=)(?![^>]*type=\"application/(?:ld\+)?json\")[^>]*>(.*?)</script>", re.S)


def check_csp(dist: Path) -> list[str]:
    """Every inline JS <script> in the built HTML must be allowed by a sha256 hash in _headers' CSP."""
    headers = dist / "_headers"
    csp = headers.read_text(encoding="utf-8") if headers.exists() else ""
    if "Content-Security-Policy" not in csp:
        return ["_headers: no Content-Security-Policy"]
    problems = []
    for html in sorted(dist.rglob("*.html")):
        for body in _INLINE_JS.findall(html.read_text(encoding="utf-8")):
            h = "sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
            if f"'{h}'" not in csp:
                problems.append(f"{html.relative_to(dist)}: inline script not allowed by CSP — add '{h}' to script-src in site/public/_headers")
    return problems


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    try:
        terms = load_denylist(config.DENYLIST_FILE)
    except DenylistMissing as exc:
        print(f"[check_dist] {exc}", file=sys.stderr)
        return 2
    if argv[:1] == ["--rev"]:
        if len(argv) < 2:
            print("[check_dist] --rev needs a commit", file=sys.stderr)
            return 2
        problems = check_tracked(terms, argv[1])
        for p in problems:
            print("   ", p, file=sys.stderr)
        print(f"[check_dist] {'FAILED' if problems else 'OK'}: tracked files of {argv[1][:12]} · {len(terms)} deny-list terms",
              file=sys.stderr if problems else sys.stdout)
        return 1 if problems else 0
    dist = Path(argv[0]) if argv else config.DIST_DIR
    problems = check(dist, terms, config.DOCS_DIR) + (check_csp(dist) if dist.is_dir() else []) + check_tracked(terms)
    n = sum(1 for p in dist.rglob("*") if p.is_file()) if dist.is_dir() else 0
    if problems:
        print(f"[check_dist] FAILED — {len(problems)} problem(s) in {dist}:", file=sys.stderr)
        for p in problems:
            print("   ", p, file=sys.stderr)
        return 1
    print(f"[check_dist] OK: {n} files in {dist.name}/ + tracked files scanned · {len(terms)} deny-list terms · no docs, no dev code")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
