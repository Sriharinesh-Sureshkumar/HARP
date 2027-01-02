"""The answers saved with the website must be what the server would say today."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.main import app

FOLDER = Path(__file__).resolve().parents[1] / "web" / "src" / "usual"
QUESTIONS = json.loads((FOLDER / "questions.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", QUESTIONS)
def test_saved_answer_is_still_right(name):
    asked = QUESTIONS[name]
    now = TestClient(app).post(asked["path"], json=asked["question"]).json()
    saved = json.loads((FOLDER / "answers" / f"{name}.json").read_text(encoding="utf-8"))
    # approx, because the last digit can differ between Windows and Linux
    assert same(saved, now), f"The saved '{name}' answer is out of date. Run: python tools/save_usual.py"


def same(saved, now):
    if isinstance(saved, dict):
        return isinstance(now, dict) and saved.keys() == now.keys() and all(same(saved[k], now[k]) for k in saved)
    if isinstance(saved, list):
        return isinstance(now, list) and len(saved) == len(now) and all(map(same, saved, now))
    if isinstance(saved, float):
        return now == pytest.approx(saved, abs=0.011, rel=1e-6)
    return saved == now
