"""A mine map in memory: junctions, the roads between them, and named places."""

import json
import math
from dataclasses import dataclass, field
from importlib.resources import files

JOIN_M = 0.5  # points closer than this count as the same point
MAX_PLACE_DISTANCE_M = 50  # a place further than this from any open road is refused
SPEED_LIMIT_KMH = 50  # assumed site limit, used when a map does not give one
TRACTION = 0.60  # dry earth in surfaces.json, assumed when a map does not give one

SURFACES = json.loads(files("harp").joinpath("data", "surfaces.json").read_text(encoding="utf-8"))
ROLLING_PERCENT = {s["id"]: s["percent"] for s in SURFACES["rolling_resistance"]["surfaces"]}


class MapError(ValueError):
    """The map cannot be used. 'problems' lists every reason found."""

    def __init__(self, problems):
        self.problems = list(problems)
        super().__init__("\n".join(self.problems))


@dataclass
class Road:
    id: str
    start: str  # junction id
    end: str  # junction id
    points: list  # (x, y, height) in metres, from start to end
    one_way: bool = False  # True: trucks may only drive from start to end
    surface: str = "B"  # id in surfaces.json
    blocked: str | None = None  # the reason, or None when open
    name: str | None = None
    speed_limit_kmh: float | None = None  # None: use the site limit
    design: list | None = None  # how it was drawn: corners with a radius. Only the website uses it
    width: float | None = None  # metres of driving surface. None: use the rule in width.py

    @property
    def length(self):
        """Distance driven in metres, measured along the slope."""
        return sum(math.dist(a, b) for a, b in zip(self.points, self.points[1:]))


@dataclass
class Place:
    id: str
    kind: str
    junction: str
    note: str = ""
    certainty: str = ""  # such as "assumed", when the map says so
    crusher_t_per_h: float | None = None  # a crusher's own limit, when the map gives one


@dataclass
class Network:
    name: str
    junctions: dict  # id -> (x, y, height)
    roads: dict  # id -> Road
    places: dict  # id -> Place
    speed_limit_kmh: float = SPEED_LIMIT_KMH  # for roads without their own limit
    traction: float = TRACTION  # tyre grip, 0 to 1
    licence: str = ""  # who to credit for the map data
    ground: str = ""  # which ground the website can draw around the roads, such as "bingham"
    assumptions: list = field(default_factory=list)  # sentences to show beside results
    rolling_percent: dict = field(default_factory=lambda: dict(ROLLING_PERCENT))  # for each surface

    def reachable(self, start, ignore_one_way=False, ignore_blocked=False):
        """Every junction a truck can get to from 'start'."""
        exits = {}
        for road in self.roads.values():
            if road.blocked and not ignore_blocked:
                continue
            exits.setdefault(road.start, []).append(road.end)
            if ignore_one_way or not road.one_way:
                exits.setdefault(road.end, []).append(road.start)
        seen, stack = set(), [start]
        while stack:
            junction = stack.pop()
            if junction not in seen:
                seen.add(junction)
                stack.extend(exits.get(junction, []))
        return seen

    def why_no_route(self, start, end):
        """The reason a trip is impossible, or None when it is possible."""
        if end in self.reachable(start):
            return None
        if end in self.reachable(start, ignore_one_way=True):
            return "one-way roads prevent it"
        if end in self.reachable(start, ignore_blocked=True):
            return "a blocked road prevents it"
        if end in self.reachable(start, ignore_one_way=True, ignore_blocked=True):
            return "blocked and one-way roads together prevent it"
        return "no roads connect them"

    def add_place(self, id, kind, x, y, note=""):
        """Put a place at the closest point of an open road, splitting the road there."""
        if id in self.places:
            raise MapError([f"There are two places called '{id}'."])
        best = None
        for road in self.roads.values():
            if road.blocked:
                continue
            for i, (a, b) in enumerate(zip(road.points, road.points[1:])):
                point = closest_point(x, y, a, b)
                distance = math.dist((x, y), point[:2])
                if best is None or distance < best[0]:
                    best = distance, road, i, point
        if best is None or best[0] > MAX_PLACE_DISTANCE_M:
            found = "there is no open road" if best is None else f"the closest open road is {best[0]:.0f} m away"
            raise MapError([f"Place '{id}' is not on a road: {found} (the limit is {MAX_PLACE_DISTANCE_M} m)."])
        _, road, i, point = best
        self.places[id] = Place(id, kind, self._junction_at(road, i, point), note)
        return self.places[id]

    def _junction_at(self, road, i, point):
        """The junction at 'point', which lies between points i and i + 1 of 'road'."""
        for junction in (road.start, road.end):
            if math.dist(self.junctions[junction][:2], point[:2]) <= JOIN_M:
                return junction
        new = unused(f"{road.id}@{point[0]:.0f},{point[1]:.0f}", self.junctions)
        self.junctions[new] = point
        before = [p for p in road.points[: i + 1] if math.dist(p, point) > 1e-6]
        after = [p for p in road.points[i + 1:] if math.dist(p, point) > 1e-6]
        del self.roads[road.id]
        for start, end, points in ((road.start, new, before + [point]), (new, road.end, [point] + after)):
            id = unused(f"{road.id}.1", self.roads)
            self.roads[id] = Road(id, start, end, points, road.one_way, road.surface, road.blocked,
                                  road.name, road.speed_limit_kmh, width=road.width)
        return new


def unused(id, taken):
    """'id', or the next free one: r1.1, r1.2, r1.3 ..."""
    base, number = id, 1
    if id.endswith(".1"):
        base = id[:-2]
    while id in taken:
        number += 1
        id = f"{base}.{number}"
    return id


def closest_point(x, y, a, b):
    """The point on the line from a to b closest to (x, y), with its height."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    size = dx * dx + dy * dy
    t = 0 if size == 0 else max(0, min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / size))
    return (a[0] + dx * t, a[1] + dy * t, a[2] + (b[2] - a[2]) * t)
