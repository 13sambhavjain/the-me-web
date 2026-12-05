import re

from pipeline.world_data import build_world_data, core_targets


def test_target_ids_match_the_contract(content):
    ids = [t["id"] for t in build_world_data(content)["targets"]]
    expected = (
        ["about", "resume", "contact", "skills", "education"]
        + [f"exp-{e.id}" for e in content.experience]
        + [f"proj-{p.id}" for p in content.projects]
        + [f"tp-{i}" for i in range(1, 7)]
    )
    assert ids == expected
    assert {"exp-ltts-engineer", "exp-ltts-associate", "exp-walkover"} <= set(ids)
    assert len(ids) == len(set(ids))


def test_target_shape(content):
    kinds = {"about", "experience", "project", "skills", "education", "contact", "resume", "testpoint"}
    for t in build_world_data(content)["targets"]:
        assert set(t) <= {"id", "kind", "label", "title", "part", "featured", "fact"}
        assert t["kind"] in kinds
        assert 0 < len(t["label"]) <= 18, t
        assert re.fullmatch(r"[a-z0-9-]+", t["id"])
        assert ("fact" in t) == (t["kind"] == "testpoint")


def test_featured_projects_flagged(content):
    targets = {t["id"]: t for t in build_world_data(content)["targets"]}
    for p in content.projects:
        assert targets[f"proj-{p.id}"]["featured"] is p.featured


def test_coverage_excludes_testpoints(content):
    core = core_targets(build_world_data(content)["targets"])
    assert len(core) == 5 + len(content.experience) + len(content.projects)  # 19 today
    assert all(t["kind"] != "testpoint" for t in core)


def test_testpoint_facts_are_grounded_in_content(content):
    facts = [t["fact"] for t in build_world_data(content)["targets"] if t["kind"] == "testpoint"]
    assert len(facts) == 6
    joined = " ".join(facts)
    # each fact must come from a verified content.json item
    assert content.achievement("chess-captain").title in joined
    assert "680" in joined and "LeetCode" in joined
    assert "periodic-table" in joined and "100+" in joined
    assert "pip install cubekit" in joined
    assert content.achievement("star-of-month").title in joined
    assert "Quant 170" in joined


def test_owner(content):
    owner = build_world_data(content)["owner"]
    assert owner == {"name": "Sambhav Jain", "headline": content.profile.headline, "initials": "SJ"}
