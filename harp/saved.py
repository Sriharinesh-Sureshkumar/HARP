"""Keep worked-out road answers in a file, so they are not worked out twice.

Each road is stored under a fingerprint of its own shape and limits. Change a road and
only that road, and the corners into it, are worked out again. The file itself is named
after everything else that matters: the truck, load, driving, grip and the physics code.
So an old answer can never be used by mistake after something changes.
"""

import hashlib
import json
import os
from functools import lru_cache
from importlib.resources import files
from pathlib import Path as FilePath

CODE = ("physics.py", "driving.py", "truck.py")


def fingerprint(*things):
    return hashlib.sha256(repr(things).encode()).hexdigest()[:24]


@lru_cache
def _code():
    # Without line endings, which differ between Windows and Linux.
    return fingerprint(*(files("harp").joinpath(name).read_text(encoding="utf-8").splitlines() for name in CODE))


class SavedAnswers:
    """road fingerprint -> {"entry speed, step, corner speed": [[exit speed, seconds], ...]}

    "least" holds the least time the road can take, used by the A* guess.
    """

    def __init__(self, folder, *settings):
        self.file = FilePath(folder) / f"{fingerprint(_code(), *settings)}.json"
        self.changed = False
        try:
            self.roads = json.loads(self.file.read_text(encoding="utf-8"))
            if not isinstance(self.roads, dict):
                raise ValueError
        except (OSError, ValueError):
            self.roads = {}  # no file yet, or a damaged one: start again

    def save(self):
        if not self.changed:
            return
        self.file.parent.mkdir(parents=True, exist_ok=True)
        # Write beside it and swap, so a crash cannot leave half a file.
        part = self.file.with_suffix(f".{os.getpid()}.part")
        part.write_text(json.dumps(self.roads, separators=(",", ":")), encoding="utf-8")
        os.replace(part, self.file)
        self.changed = False
