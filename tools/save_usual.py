"""Work out the answers for the website's usual setup, and save them with the website.

python tools/save_usual.py        (about 2 minutes)

Run it again after a change to the simulator, the map or a price. tests/test_usual.py says when.
"""

import json
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import app

FOLDER = Path(__file__).resolve().parents[1] / "web" / "src" / "usual"
QUESTIONS = json.loads((FOLDER / "questions.json").read_text(encoding="utf-8"))


def main():
    client = TestClient(app)
    (FOLDER / "answers").mkdir(exist_ok=True)
    for name, asked in QUESTIONS.items():
        answer = client.post(asked["path"], json=asked["question"])
        answer.raise_for_status()
        file = FOLDER / "answers" / f"{name}.json"
        file.write_text(json.dumps(answer.json(), separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
        print(f"{name}: {file.stat().st_size // 1000} KB", flush=True)


if __name__ == "__main__":
    main()
