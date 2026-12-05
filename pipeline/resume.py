"""Check a résumé PDF before it may ship:  uv run python -m pipeline.resume PATH.pdf [--copy]

Fails on any deny-list term. Warns when the file does not look like a
finished résumé (more than 2 pages, or many repeated lines = a bullet bank with variants).
With --copy and no failures, copies it to site/public/resume.pdf; the next `npm run content`
then points every "Résumé" link at /resume.pdf instead of /plain/.
"""

from __future__ import annotations

import shutil
import sys
from collections import Counter
from pathlib import Path

from . import config
from .privacy import DenylistMissing, load_denylist, scan_text


def assess(pdf: Path) -> tuple[list[str], list[str]]:
    from pypdf import PdfReader

    from .privacy import pdf_text

    terms = load_denylist(config.DENYLIST_FILE)
    text = pdf_text(pdf)
    failures = [str(h) for h in scan_text(text, pdf.name, terms)]
    warnings: list[str] = []
    pages = len(PdfReader(str(pdf)).pages)
    if pages > 2:
        warnings.append(f"{pages} pages — not a one/two-page résumé")
    lines = [" ".join(ln.split()).lower() for ln in text.splitlines() if len(ln.split()) >= 6]
    starts = Counter(" ".join(ln.split()[:5]) for ln in lines)
    repeated = sum(c for c in starts.values() if c > 1)
    if lines and repeated / len(lines) > 0.25:
        warnings.append(f"{repeated}/{len(lines)} lines share an opening with another line — looks like a bullet bank with variants")
    return failures, warnings


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if not argv:
        print(__doc__)
        return 2
    pdf = Path(argv[0]).expanduser()
    try:
        failures, warnings = assess(pdf)
    except DenylistMissing as exc:
        print(f"[resume] {exc}", file=sys.stderr)
        return 2
    for w in warnings:
        print(f"[resume] WARNING: {w}")
    if failures:
        print(f"[resume] FAILED: {len(failures)} privacy problem(s); not copied:")
        for f in failures:
            print("   ", f)
        return 1
    print("[resume] privacy check passed")
    if "--copy" in argv:
        if warnings and "--force" not in argv:
            print("[resume] not copied because of the warnings above (add --force to copy anyway)")
            return 1
        shutil.copyfile(pdf, config.RESUME_PDF)
        print(f"[resume] copied to {config.RESUME_PDF.relative_to(config.ROOT)}; run `npm run content` to relink")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
