"""Build constants and paths for the content pipeline."""

from __future__ import annotations

from pathlib import Path

# ---------------------------------------------------------------------------
# The live site. Used for canonical URLs, Open Graph, JSON-LD, sitemap.xml and robots.txt.
# No trailing slash.
SITE_URL = "https://sambhavjain.dev"
# ---------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent
CONTENT_JSON = ROOT / "content" / "content.json"
TEMPLATES_DIR = ROOT / "templates"
SITE_DIR = ROOT / "site"
PUBLIC_DIR = SITE_DIR / "public"
GENERATED_DIR = SITE_DIR / "src" / "generated"
DIST_DIR = ROOT / "dist"
DOCS_DIR = ROOT / "docs"
DENYLIST_FILE = ROOT / "pipeline" / "denylist.local.txt"
FONTS_DIR = ROOT / "node_modules" / "@fontsource-variable"

# A résumé PDF is linked only if it exists here (put there by `python -m pipeline.resume`,
# which checks it first). Otherwise every "Résumé" link points to the print-ready /plain/ page.
RESUME_PDF = PUBLIC_DIR / "resume.pdf"
RESUME_PDF_HREF = "/resume.pdf"
RESUME_FALLBACK_HREF = "/plain/"

# Short silkscreen labels for world targets whose title is longer than ~18 chars.
SHORT_LABELS = {
    "ctx-kit": "ctx-kit",
    "codebase-onboarding": "Onboarding AI",
    "job-pipeline": "Job pipeline",
    "trace-route": "TRACE ROUTE",
    "results-scraper": "Results scraper",
    "periodic-table": "Periodic table",
}

# Flavour part numbers (reference designators) for world chips + section silkscreen.
FIXED_PARTS = {
    "about": "SJ-01",
    "resume": "U2",
    "contact": "J1",
    "skills": "RN1",
    "education": "U9",
}

REVISION = "REV 2026.12"
