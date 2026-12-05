import json
from pathlib import Path

import pytest

from pipeline import config
from pipeline.models import Content


@pytest.fixture(scope="session")
def raw() -> dict:
    return json.loads(config.CONTENT_JSON.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def content(raw) -> Content:
    return Content.model_validate(raw)


@pytest.fixture
def raw_copy(raw) -> dict:
    return json.loads(json.dumps(raw))


@pytest.fixture
def no_resume_pdf(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "RESUME_PDF", tmp_path / "missing.pdf")


@pytest.fixture
def rendered(content, no_resume_pdf) -> dict[str, str]:
    from pipeline.build import render_all

    return {str(p.relative_to(config.ROOT)): text for p, text in render_all(content).items()}
