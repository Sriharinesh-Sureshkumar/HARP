"""A planned blast: which trucks must wait so that nobody is near it.

The blast closes a circle of ground for some time before and after it. A truck starts a drive only
if it will not be inside the circle while it is closed. Until then it waits at the shovel or dump,
beside the road, so the next truck can use its place.
"""

import json
from dataclasses import dataclass, replace
from importlib.resources import files

from harp.compare import PlanError

NORMAL = json.loads(files("harp").joinpath("data", "blast.json").read_text(encoding="utf-8"))
TRUCK_GAP_M = json.loads(files("harp").joinpath("data", "cat_777.json").read_text(encoding="utf-8"))["size"]["length_m"] + 3
APART_S = 20  # assumed: trucks that waited to take one road drive off this long after each other
MARGIN_M = 30  # assumed: room for the truck's own size, its lane and turning round at a stop


@dataclass(frozen=True)
class Blast:
    x: float
    y: float
    minute: float  # from the start of the shift
    clear_m: float = NORMAL["clear_m"]["value"]
    close_before_min: float = NORMAL["close_before_min"]["value"]
    reopen_after_min: float = NORMAL["reopen_after_min"]["value"]

    def __post_init__(self):
        for name, value, least, most in (("clearance distance (m)", self.clear_m, 1, 5000),
                                         ("time to clear the area (minutes)", self.close_before_min, 1, 600),
                                         ("time before work restarts (minutes)", self.reopen_after_min, 1, 600)):
            if not least <= value <= most:
                raise PlanError(f"The {name} must be from {least} to {most:,}.")
        if self.minute < self.close_before_min:
            raise PlanError(f"The area closes {self.close_before_min:g} minutes before the blast, so the blast must be "
                            f"at least {self.close_before_min:g} minutes into the shift.")

    @property
    def closes(self):
        return (self.minute - self.close_before_min) * 60

    @property
    def opens(self):
        return (self.minute + self.reopen_after_min) * 60


@dataclass(frozen=True)
class Drive:
    """The part of a route that is inside the circle."""
    inside: tuple = ()  # (first second, last second) of each stretch, counted from the start of the drive
    from_inside: bool = False  # it starts at a place inside the circle
    to_inside: bool = False
    queue_room_m: float = float("inf")  # how far back from the end a queue can stretch and stay outside


@dataclass(frozen=True)
class Closure:
    closes: float
    opens: float
    drives: tuple  # for each haul: (loaded Drive, empty Drive)
    apart_s: float = APART_S
    truck_gap_m: float = TRUCK_GAP_M  # from one queued truck's nose to the next one's. The website draws the same

    def for_slow_drives(self, slowest):
        """The same closure when a drive may take up to this many times longer. Nobody knows before a drive how
        slow it will be, so a truck must be clear both at its fastest and at its slowest."""
        def widen(drive):
            return replace(drive, inside=tuple((start, end * slowest) for start, end in drive.inside))
        return replace(self, drives=tuple((widen(loaded), widen(empty)) for loaded, empty in self.drives))

    def go(self, inside, ready):
        """The first moment from "ready" on when a drive can start and never be inside while closed."""
        while True:
            clash = [start for start, end in inside if ready + start < self.opens and ready + end > self.closes]
            if not clash:
                return ready
            ready = self.opens - min(clash)  # the first closed stretch is reached just as it opens


def drive_through(blast, points):
    """Reads a route's points: (x, y, height, metres, seconds, km/h).

    A whole piece of road counts as inside if any of it is, so the answer errs on the safe side.
    """
    reach = blast.clear_m + MARGIN_M
    stretches, room = [], float("inf")
    for a, b in zip(points, points[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        square = dx * dx + dy * dy
        t = max(0.0, min(1.0, ((blast.x - a[0]) * dx + (blast.y - a[1]) * dy) / square)) if square else 0.0
        if (a[0] + dx * t - blast.x) ** 2 + (a[1] + dy * t - blast.y) ** 2 > reach * reach:
            continue
        room = points[-1][3] - b[3]
        if stretches and stretches[-1][1] == a[4]:
            stretches[-1] = (stretches[-1][0], b[4])
        else:
            stretches.append((a[4], b[4]))

    def near(p):
        return (p[0] - blast.x) ** 2 + (p[1] - blast.y) ** 2 <= reach * reach
    return Drive(tuple(stretches), near(points[0]), near(points[-1]), room)


def close_for(blast, hauls, routes, shift_seconds):
    """routes: for each haul, the points of its loaded and its empty route."""
    if blast.minute * 60 > shift_seconds:
        raise PlanError(f"The blast is {blast.minute:g} minutes into the shift, but only {shift_seconds / 60:g} minutes are worked.")
    drives = tuple(tuple(drive_through(blast, points) for points in pair) for pair in routes)
    for haul, (loaded, _) in zip(hauls, drives):
        if loaded.from_inside and loaded.to_inside:
            raise PlanError(f"Both '{haul.shovel}' and '{haul.dump}' are inside the blast area, so their trucks have nowhere "
                            "safe to wait. Move the blast or use a shorter clearance distance.")
    return Closure(blast.closes, blast.opens, drives)
