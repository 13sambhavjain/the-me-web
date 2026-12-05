"""Deny-list mechanics, tested with FAKE terms (the real list is local-only and never committed)."""
from pathlib import Path

import pytest

import subprocess

from pipeline import config
from pipeline.check_dist import check, check_tracked
from pipeline.privacy import DenylistMissing, load_denylist, parse_denylist, scan_text

FAKE = """
# comment
Acme Widget
ZQX
cs:.Thing
quux   # inline comment
secret_field:
12.34
"""


def test_parse_denylist():
    terms = {t.text: t.case_sensitive for t in parse_denylist(FAKE)}
    assert terms == {"Acme Widget": False, "ZQX": True, ".Thing": True, "quux": False, "secret_field:": False, "12.34": True}


def test_scan_is_whole_word_and_case_rules():
    terms = parse_denylist(FAKE)
    assert scan_text("built at acme widget co", "x", terms)  # case-insensitive
    assert not scan_text("acmewidgets", "x", terms)  # whole word only
    assert scan_text("the ZQX layer", "x", terms)
    assert not scan_text("zqx in lowercase", "x", terms)  # acronyms are case-sensitive
    assert scan_text("legacy .Thing code", "x", terms)
    assert not scan_text("something", "x", terms)


def test_sub_prefix_matches_inside_identifiers():
    terms = parse_denylist("sub:widgetco\ncs:sub:NDX\nsub:cs:Qq")
    assert {(t.text, t.case_sensitive, t.substring) for t in terms} == {
        ("widgetco", False, True), ("NDX", True, True), ("Qq", True, True)}
    assert scan_text("import widgetco_utils", "x", terms)
    assert scan_text("class PyWidgetCoClient:", "x", terms)
    assert scan_text("fooNDXbar", "x", terms)
    assert not scan_text("fondx", "x", terms)  # cs: still applies


def test_check_tracked_scans_worktree_and_commits(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "ROOT", tmp_path)
    git = lambda *a: subprocess.run(["git", "-C", str(tmp_path), *a], check=True, capture_output=True)
    git("init", "-q")
    git("config", "user.email", "t@example.invalid")
    git("config", "user.name", "t")
    (tmp_path / "ok.txt").write_text("nothing here")
    (tmp_path / "img.bin").write_bytes(b"\0\0acme widget\0")  # binary: skipped
    (tmp_path / "uv.lock").write_text("acme widget")  # lockfile: skipped
    git("add", ".")
    git("commit", "-qm", "clean")
    terms = parse_denylist(FAKE)
    assert check_tracked(terms) == []
    assert check_tracked(terms, "HEAD") == []
    (tmp_path / "ok.txt").write_text("made for Acme Widget")
    assert len(check_tracked(terms)) == 1  # working tree copy
    assert check_tracked(terms, "HEAD") == []  # the commit is still clean
    git("commit", "-qam", "leak")
    assert len(check_tracked(terms, "HEAD")) == 1
    assert check_tracked(terms, "HEAD~1") == []


@pytest.mark.parametrize("text", ["Secret_Field: value", "a score of 12.34 here"])
def test_marker_style_terms(text):
    """Field-name and number markers from private notes are plain deny-list terms."""
    assert scan_text(text, "x", parse_denylist(FAKE))


def test_missing_denylist_fails_closed(tmp_path):
    with pytest.raises(DenylistMissing):
        load_denylist(tmp_path / "nope.txt")


@pytest.fixture
def docs(tmp_path) -> Path:
    d = tmp_path / "docs"
    d.mkdir()
    (d / "NOTES.md").write_text("# Notes\n\n" + "This is a very distinctive internal sentence that must never ship to the public site.\n")
    return d


def make_dist(tmp_path: Path, files: dict[str, str]) -> Path:
    dist = tmp_path / "dist"
    for name, text in files.items():
        p = dist / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
    (dist / "og.png").write_bytes(b"\x89PNG binary ZQX")  # binaries are skipped
    return dist


def test_check_dist_clean(tmp_path, docs):
    dist = make_dist(tmp_path, {"index.html": "<h1>Hello</h1>", "assets/app.js": "console.log(1)"})
    assert check(dist, parse_denylist(FAKE), docs) == []


@pytest.mark.parametrize(
    "files",
    [
        {"index.html": "<p>Worked on Acme Widget</p>"},
        {"assets/app.js": "const x='ZQX'"},
        {"index.html": "<p>secret_field: private</p>"},
        {"index.html": "<p>scored 12.34</p>"},
        {"NOTES.md": "anything"},
        {"docs/x.txt": "anything"},
        {"index.html": "This is a very distinctive internal sentence that must never ship to the public site."},
        {"assets/x.js": "MOCK WORLD"},
    ],
)
def test_check_dist_catches_violations(tmp_path, docs, files):
    dist = make_dist(tmp_path, files)
    assert check(dist, parse_denylist(FAKE), docs)


def test_check_dist_missing_dir(tmp_path, docs):
    assert check(tmp_path / "nope", parse_denylist(FAKE), docs)
