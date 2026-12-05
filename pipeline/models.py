"""Pydantic models for content/content.json.

Every model forbids unknown keys: the schema is an allow-list. A field that is not modelled here
(for example a stray `notes` key copied from a private source file) makes the build fail
instead of silently flowing into a template.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator, model_validator

Level = Literal["strong", "working", "familiar"]

_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_YM = re.compile(r"^\d{4}(-\d{2}(-\d{2})?)?$")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)


def _https(value: str | None) -> str | None:
    if value is not None and not value.startswith("https://"):
        raise ValueError(f"links must be https:// URLs, got {value!r}")
    return value


def _slug(value: str) -> str:
    if not _SLUG.match(value):
        raise ValueError(f"id must be a lowercase slug, got {value!r}")
    return value


def _ym(value: str | None) -> str | None:
    if value is not None and not _YM.match(value):
        raise ValueError(f"date must be YYYY, YYYY-MM or YYYY-MM-DD, got {value!r}")
    return value


class Meta(Strict):
    version: int
    generated: str
    rules: str
    levelScale: dict[Level, str]


class ProfileLinks(Strict):
    github: str
    linkedin: str
    pypi: str | None = None

    check_v = field_validator("github", "linkedin", "pypi")(_https)


class Profile(Strict):
    name: str
    headline: str
    tagline: str
    shortBio: str
    longBio: list[str]
    location: str
    email: str
    phone: str
    links: ProfileLinks

    @property
    def initials(self) -> str:
        return "".join(part[0] for part in self.name.split()).upper()

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        if not re.match(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", v):
            raise ValueError(f"bad email {v!r}")
        return v


class Building(Strict):
    projectId: str
    note: str


class Currently(Strict):
    role: str
    focus: list[str]
    openTo: list[str]
    building: list[Building]


class Experience(Strict):
    id: str
    company: str
    role: str
    employmentType: str
    start: str
    end: str | None
    period: str
    location: str
    client: str | None
    summary: str
    highlights: list[str]
    tech: list[str]
    motif: str  # world design note: never rendered

    check_id = field_validator("id")(_slug)
    check_dates = field_validator("start", "end")(_ym)


class ProjectLinks(Strict):
    github: str | None
    demo: str | None

    check_v = field_validator("github", "demo")(_https)


class Project(Strict):
    id: str
    title: str
    oneLiner: str
    description: str
    highlights: list[str]
    tech: list[str]
    links: ProjectLinks
    year: int | None
    period: str
    status: str
    category: str
    featured: bool
    motif: str  # world design note: never rendered

    check_id = field_validator("id")(_slug)


class EarlierProject(Strict):
    """A small or college project: listed on the page, not a chip on the board."""
    title: str
    note: str
    tech: list[str] = []


class SkillItem(Strict):
    name: str
    level: Level
    note: str | None = None


class SkillGroup(Strict):
    name: str
    items: list[SkillItem]


class Skills(Strict):
    groups: list[SkillGroup]


class Education(Strict):
    id: str
    school: str
    degree: str
    location: str
    start: str | None = None
    end: str | None = None
    period: str | None = None
    gpa: str | None = None
    coursework: list[str] = []

    check_id = field_validator("id")(_slug)
    check_dates = field_validator("start", "end")(_ym)


class Achievement(Strict):
    id: str
    title: str
    detail: str
    date: str | None
    category: str
    link: str | None = None

    check_id = field_validator("id")(_slug)
    check_date = field_validator("date")(_ym)
    check_link = field_validator("link")(_https)


class TestScore(Strict):
    __test__ = False  # not a pytest test class
    id: str
    test: str
    score: str
    detail: str
    date: str
    featured: bool

    check_id = field_validator("id")(_slug)
    check_date = field_validator("date")(_ym)


class Interest(Strict):
    name: str
    note: str


class ContactLinks(Strict):
    github: str
    linkedin: str

    check_v = field_validator("github", "linkedin")(_https)


class Contact(Strict):
    email: str
    phone: str
    location: str
    preferred: Literal["email", "phone"]
    links: ContactLinks
    cta: str


class Content(Strict):
    meta: Meta
    profile: Profile
    currently: Currently
    experience: list[Experience]
    projects: list[Project]
    earlierProjects: list[EarlierProject] = []
    skills: Skills
    education: list[Education]
    achievements: list[Achievement]
    testScores: list[TestScore]
    interests: list[Interest]
    contact: Contact

    @model_validator(mode="after")
    def _cross_checks(self) -> "Content":
        def unique(kind: str, ids: list[str]) -> None:
            dupes = {i for i in ids if ids.count(i) > 1}
            if dupes:
                raise ValueError(f"duplicate {kind} ids: {sorted(dupes)}")

        unique("experience", [e.id for e in self.experience])
        unique("project", [p.id for p in self.projects])
        unique("achievement", [a.id for a in self.achievements])
        unique("test score", [t.id for t in self.testScores])
        project_ids = {p.id for p in self.projects}
        for b in self.currently.building:
            if b.projectId not in project_ids:
                raise ValueError(f"currently.building references unknown project {b.projectId!r}")
        if self.contact.email != self.profile.email:
            raise ValueError("contact.email and profile.email disagree")
        return self

    # -- convenience views used by templates ---------------------------------
    def project(self, pid: str) -> Project:
        return next(p for p in self.projects if p.id == pid)

    def achievement(self, aid: str) -> Achievement:
        return next(a for a in self.achievements if a.id == aid)

    def score(self, sid: str) -> TestScore:
        return next(t for t in self.testScores if t.id == sid)


def load_content(path) -> Content:
    from pathlib import Path

    return Content.model_validate_json(Path(path).read_text(encoding="utf-8"))
