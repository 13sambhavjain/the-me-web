"""Build the WorldData JSON (site/src/types.ts) from validated content.

Target ids are a contract with the 3D world and with the HTML layer (`<section id="sec-{id}">`):
  about, resume, contact, skills, education,
  exp-<experience.id>, proj-<project.id>, tp-1 … tp-6
"""

from __future__ import annotations

from typing import Callable

from .config import FIXED_PARTS, SHORT_LABELS
from .models import Content

CORE_KINDS = ("about", "resume", "contact", "skills", "education", "experience", "project")

# Experience silkscreen labels (<= 18 chars).
_ROLE_SHORT = {"Engineer": "ENGINEER", "Associate Engineer": "ASSOC. ENG", "Plugin Development Intern": "INTERN",
               "Machine Learning Intern": "ML INTERN"}
_COMPANY_SHORT = {"L&T Technology Services": "L&T", "Fox Trading": "FOX"}


def _exp_label(company: str, role: str) -> str:
    c = _COMPANY_SHORT.get(company, company.upper())
    r = _ROLE_SHORT.get(role, role.upper())
    return f"{c} · {r}"


def _testpoint_facts(c: Content) -> list[str]:
    """One-line fun facts, each derived from a VERIFIED item in content.json (never invented).

    Each builder looks its source item up by id, so a removed/renamed item fails the build loudly
    instead of shipping a stale fact.
    """
    gre = c.score("gre")
    quant = next(part for part in gre.detail.split("·") if "Quant" in part).strip()  # "Quant 170"
    builders: list[Callable[[], str]] = [
        lambda: f"{c.achievement('chess-captain').title}.",
        lambda: f"{c.achievement('leetcode').title} — {c.achievement('leetcode').detail.split('(')[0].strip()}.",
        lambda: f"First project: a periodic-table website — {c.project('periodic-table').oneLiner.split(':', 1)[1].strip()}",
        lambda: "cubekit is on PyPI — pip install cubekit.",
        lambda: f"{c.achievement('star-of-month').title} at {c.experience[0].company}.",
        lambda: f"GRE {quant} — the maximum score.",
    ]
    facts = [b() for b in builders]
    # sanity: the cubekit fact is only true if the PyPI link is in content
    assert c.profile.links.pypi and "cubekit" in c.profile.links.pypi
    return facts


def build_targets(c: Content) -> list[dict]:
    t: list[dict] = []
    p = c.profile
    t.append({"id": "about", "kind": "about", "label": "ABOUT", "title": f"About {p.name}",
              "part": FIXED_PARTS["about"], "featured": True})
    t.append({"id": "resume", "kind": "resume", "label": "RÉSUMÉ ROM", "title": "Résumé",
              "part": FIXED_PARTS["resume"]})
    t.append({"id": "contact", "kind": "contact", "label": "I/O · CONTACT", "title": "Contact",
              "part": FIXED_PARTS["contact"]})
    t.append({"id": "skills", "kind": "skills", "label": "SKILLS", "title": "Skills",
              "part": FIXED_PARTS["skills"]})
    t.append({"id": "education", "kind": "education", "label": "EDUCATION",
              "title": "Education, achievements & test scores", "part": FIXED_PARTS["education"]})
    for i, e in enumerate(c.experience):
        t.append({"id": f"exp-{e.id}", "kind": "experience", "label": _exp_label(e.company, e.role),
                  "title": f"{e.role} · {e.company} ({e.period})", "part": f"U{3 + i}",
                  "featured": e.end is None})
    for i, pr in enumerate(c.projects):
        label = SHORT_LABELS.get(pr.id, pr.title)
        if len(label) > 18:
            raise ValueError(f"project {pr.id!r} needs a SHORT_LABELS entry (label {label!r} > 18 chars)")
        t.append({"id": f"proj-{pr.id}", "kind": "project", "label": label, "title": pr.title,
                  "part": f"U{10 + i}", "featured": pr.featured})
    for i, fact in enumerate(_testpoint_facts(c), start=1):
        t.append({"id": f"tp-{i}", "kind": "testpoint", "label": f"TP{i}", "title": f"Test point {i}",
                  "part": f"TP{i}", "fact": fact})
    ids = [x["id"] for x in t]
    assert len(ids) == len(set(ids)), "duplicate target ids"
    for x in t:
        if len(x["label"]) > 18:
            raise ValueError(f"label too long for silkscreen: {x['label']!r}")
    return t


def build_world_data(c: Content) -> dict:
    return {
        "targets": build_targets(c),
        "owner": {"name": c.profile.name, "headline": c.profile.headline, "initials": c.profile.initials},
    }


def core_targets(targets: list[dict]) -> list[dict]:
    """Targets that count toward BOARD COVERAGE (testpoints are a hidden bonus)."""
    return [x for x in targets if x["kind"] in CORE_KINDS]
