import pytest
from pydantic import ValidationError

from pipeline.models import Content


def test_content_json_validates(content):
    assert content.profile.name == "Sambhav Jain"
    assert content.profile.initials == "SJ"
    assert len(content.projects) >= 1 and len(content.experience) >= 1


@pytest.mark.parametrize("where", ["experience", "projects"])
def test_unknown_keys_are_rejected(raw_copy, where):
    """Allow-list schema: a stray field copied from private notes must fail the build."""
    raw_copy[where][0]["notes"] = "something private"
    with pytest.raises(ValidationError):
        Content.model_validate(raw_copy)


def test_non_https_links_rejected(raw_copy):
    raw_copy["projects"][0]["links"]["github"] = "http://example.com/x"
    with pytest.raises(ValidationError):
        Content.model_validate(raw_copy)


def test_duplicate_project_ids_rejected(raw_copy):
    raw_copy["projects"][1]["id"] = raw_copy["projects"][0]["id"]
    with pytest.raises(ValidationError, match="duplicate project ids"):
        Content.model_validate(raw_copy)


def test_unknown_building_reference_rejected(raw_copy):
    raw_copy["currently"]["building"][0]["projectId"] = "nope"
    with pytest.raises(ValidationError, match="unknown project"):
        Content.model_validate(raw_copy)


def test_bad_skill_level_rejected(raw_copy):
    raw_copy["skills"]["groups"][0]["items"][0]["level"] = "expert"
    with pytest.raises(ValidationError):
        Content.model_validate(raw_copy)
