"""Content pipeline entry point:  uv run python -m pipeline.build

content/content.json -> pydantic validation -> Jinja2 ->
  site/index.html, site/plain/index.html            (GENERATED, gitignored)
  site/src/generated/world-data.json                 (same JSON as embedded in index.html; for the world sandbox)
  site/public/{og.png, favicon-32.png, apple-touch-icon.png, sitemap.xml, robots.txt, 404.html}

Everything rendered is scanned against the local deny-list before it is written.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape
from markupsafe import Markup, escape

from . import config
from .backdrop import render_backdrop
from .models import Content, Project, load_content
from .og import render_icon, render_og
from .privacy import DenylistMissing, load_denylist, scan_text
from .world_data import build_world_data, core_targets

_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


# ---------------------------------------------------------------- filters
def month_year(value: str | None) -> str:
    if not value:
        return ""
    parts = value.split("-")
    return f"{_MONTHS[int(parts[1]) - 1]} {parts[0]}" if len(parts) >= 2 else parts[0]


def inline_md(value: str) -> Markup:
    """Escape, then render `code` spans. Nothing else is interpreted."""
    out = str(escape(value))
    out = re.sub(r"`([^`]+)`", r"<code>\1</code>", out)
    return Markup(out)


def pretty_url(url: str) -> str:
    return re.sub(r"^https?://(www\.)?", "", url).rstrip("/")


def status_tone(status: str) -> str:
    s = status.lower()
    if any(k in s for k in ("ongoing", "in progress", "designing", "prototype")) and "hackathon" not in s:
        return "amber"
    return "cyan"


def json_script(data: object) -> Markup:
    """JSON safe to embed inside <script type="application/json">."""
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return Markup(text.replace("</", "<\\/").replace("<!--", "<\\!--"))


# ---------------------------------------------------------------- context
def status_text(c: Content, sentence: bool = False) -> str:
    """The hero / OG 'currently:' line, e.g. "building OPDly & DroidMacro" (sentence=True: "Building …")."""
    titles = [c.project(b.projectId).title for b in c.currently.building]
    text = "building " + " & ".join(titles) if titles else c.currently.role
    return text[:1].upper() + text[1:] if sentence else text


def build_context(c: Content) -> dict:
    world = build_world_data(c)
    targets = world["targets"]
    by_id = {t["id"]: t for t in targets}
    resume_pdf = config.RESUME_PDF.exists()
    scores = [s for s in c.testScores if s.featured]
    featured: list[Project] = [p for p in c.projects if p.featured]
    others: list[Project] = [p for p in c.projects if not p.featured]
    p = c.profile
    description = f"{p.name} — {p.headline}. {p.tagline}"
    status_line = status_text(c)
    knows_about = [i.name for g in c.skills.groups for i in g.items if i.level in ("strong", "working")]
    json_ld = {
        "@context": "https://schema.org",
        "@type": "Person",
        "name": p.name,
        "jobTitle": "Software Engineer",
        "description": p.shortBio,
        "url": config.SITE_URL + "/",
        "image": config.SITE_URL + "/og.png",
        "email": f"mailto:{p.email}",
        "address": {"@type": "PostalAddress", "addressCountry": "IN"},
        "worksFor": {"@type": "Organization", "name": c.experience[0].company},
        "alumniOf": [{"@type": "EducationalOrganization", "name": e.school} for e in c.education],
        "knowsAbout": knows_about,
        "sameAs": [v for v in (p.links.github, p.links.linkedin, p.links.pypi) if v],
    }
    sections = [
        ("sec-about", "About", "SJ-01"),
        ("experience", "Experience", f"{len(c.experience)} roles"),
        ("projects", "Projects", f"{len(c.projects)} builds"),
        ("sec-skills", "Skills", config.FIXED_PARTS["skills"]),
        ("sec-education", "Education", "& scores"),
        ("testpoints", "Test points", "TP1–6"),
        ("sec-resume", "Résumé", config.FIXED_PARTS["resume"]),
        ("sec-contact", "Contact", config.FIXED_PARTS["contact"]),
    ]
    return {
        "c": c,
        "p": p,
        "site_url": config.SITE_URL,
        "revision": config.REVISION,
        "description": description,
        "status_line": status_line,
        "resume_pdf": resume_pdf,
        "resume_href": config.RESUME_PDF_HREF if resume_pdf else config.RESUME_FALLBACK_HREF,
        "scores": scores,
        "featured": featured,
        "others": others,
        "targets": targets,
        "t": by_id,
        "core_targets": core_targets(targets),
        "testpoints": [x for x in targets if x["kind"] == "testpoint"],
        "world": world,
        "json_ld": json_ld,
        "sections": sections,
        "backdrop": Markup(render_backdrop()),
        "year": dt.date.today().year,
    }


def make_env() -> Environment:
    env = Environment(
        loader=FileSystemLoader(config.TEMPLATES_DIR),
        autoescape=select_autoescape(["html", "j2", "xml"]),
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
        keep_trailing_newline=True,
    )
    env.filters.update(
        month_year=month_year, inline_md=inline_md, pretty_url=pretty_url,
        status_tone=status_tone, json_script=json_script,
    )
    return env


def render_all(c: Content) -> dict[Path, str]:
    env = make_env()
    ctx = build_context(c)
    out: dict[Path, str] = {
        config.SITE_DIR / "index.html": env.get_template("index.html.j2").render(ctx),
        config.SITE_DIR / "plain" / "index.html": env.get_template("plain.html.j2").render(ctx),
        config.PUBLIC_DIR / "404.html": env.get_template("404.html.j2").render(ctx),
        config.PUBLIC_DIR / "sitemap.xml": env.get_template("sitemap.xml.j2").render(ctx),
        config.PUBLIC_DIR / "robots.txt": env.get_template("robots.txt.j2").render(ctx),
        config.GENERATED_DIR / "world-data.json": json.dumps(ctx["world"], ensure_ascii=False, indent=2) + "\n",
    }
    return out


def main(argv: list[str] | None = None) -> int:
    try:
        content = load_content(config.CONTENT_JSON)
    except Exception as exc:  # pydantic ValidationError or JSON error
        print(f"[content] content.json failed validation:\n{exc}", file=sys.stderr)
        return 1
    try:
        terms = load_denylist(config.DENYLIST_FILE)
    except DenylistMissing as exc:
        print(f"[content] {exc}", file=sys.stderr)
        return 2

    outputs = render_all(content)
    hits = [h for path, text in outputs.items() for h in scan_text(text, str(path.relative_to(config.ROOT)), terms)]
    if hits:
        print("[content] PRIVACY CHECK FAILED — nothing was written:", file=sys.stderr)
        for h in hits:
            print("  ", h, file=sys.stderr)
        return 3

    for path, text in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    p = content.profile
    render_og(
        config.PUBLIC_DIR / "og.png",
        name=p.name,
        headline=p.headline,
        tagline=p.tagline,
        footer=f"{pretty_url(config.SITE_URL)} · {pretty_url(p.links.github)}",
        status=status_text(content, sentence=True),
    )
    render_icon(config.PUBLIC_DIR / "apple-touch-icon.png", 180)
    render_icon(config.PUBLIC_DIR / "favicon-32.png", 32)

    n = len(build_world_data(content)["targets"])
    resume = "resume.pdf" if config.RESUME_PDF.exists() else "no PDF -> résumé links point to /plain/"
    print(f"[content] OK: {len(outputs)} files + og.png/icons · {n} world targets · {resume}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
