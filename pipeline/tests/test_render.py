import json
import re

from pipeline.world_data import build_world_data

INDEX = "site/index.html"
PLAIN = "site/plain/index.html"


def test_every_target_has_a_section(rendered, content):
    html = rendered[INDEX]
    for t in build_world_data(content)["targets"]:
        tag = "li" if t["kind"] == "testpoint" else "section"
        assert re.search(rf'<{tag} id="sec-{t["id"]}"', html), t["id"]


def test_ids_are_unique(rendered):
    for name in (INDEX, PLAIN):
        ids = re.findall(r'\sid="([^"]+)"', rendered[name])
        dupes = {i for i in ids if ids.count(i) > 1}
        assert not dupes, (name, dupes)


def test_world_data_embedded(rendered, content):
    m = re.search(r'<script type="application/json" id="world-data">(.*?)</script>', rendered[INDEX], re.S)
    assert m
    assert json.loads(m.group(1)) == build_world_data(content)
    generated = json.loads(rendered["site/src/generated/world-data.json"])
    assert generated == build_world_data(content)


def test_unfeatured_scores_are_never_rendered(raw_copy, no_resume_pdf):
    from pipeline.build import render_all
    from pipeline.models import Content

    raw_copy["testScores"].append(
        {"id": "hidden", "test": "ZZTEST", "score": "XQ-777", "detail": "d", "date": "2025-01", "featured": False}
    )
    for path, text in render_all(Content.model_validate(raw_copy)).items():
        assert "XQ-777" not in text and "ZZTEST" not in text, path


def test_scores_on_plain_page(rendered):
    plain = rendered[PLAIN]
    assert "GRE 329" in plain
    assert re.search(r"IELTS 7\.5</strong>.*\(Nov 2024\)", plain)


def test_world_motifs_are_not_rendered(rendered, content):
    for p in content.projects:
        assert p.motif not in rendered[INDEX]
        assert p.motif not in rendered[PLAIN]


def test_resume_links_fall_back_to_plain_without_pdf(rendered):
    html = rendered[INDEX]
    assert "/resume.pdf" not in html
    assert '<a class="ql" href="/plain/">' in html


def test_seo_and_a11y_basics(rendered):
    for name in (INDEX, PLAIN):
        html = rendered[name]
        assert '<html lang="en"' in html
        assert '<meta name="description"' in html
        assert 'rel="canonical"' in html and 'property="og:image"' in html
        assert 'class="skip-link"' in html
        assert html.count("<h1") == 1
        assert '"@type":"Person"' in html
    assert 'id="world" class="world" aria-hidden="true"' in rendered[INDEX]
    assert "<script" not in rendered[PLAIN].replace('<script type="application/ld+json">', "")


def test_sitemap_and_robots(rendered):
    assert "<loc>https://" in rendered["site/public/sitemap.xml"]
    assert "Sitemap: https://" in rendered["site/public/robots.txt"]
