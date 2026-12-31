"""Find the shortest and the fastest route for one truck.

Shortest: Dijkstra's algorithm on junctions, where a road costs its length.

Fastest: the time on a road depends on the speed the truck enters it with, so a
junction alone is not enough. The search runs on (last road, this road, speed) instead.
Knowing both roads also gives the corner between them, which has its own speed limit.

A* is the same search with a guess of the time still to go, so it tries roads that lead
towards the end first. The guess must never be too high, or the best route could be missed.
Speeds are rounded DOWN to a step, so a route never uses speed the truck lacks.
"""

import heapq
import math
from dataclasses import dataclass, field, replace
from functools import cached_property

from harp.driving import SAFE
from harp.fuel import Fuel, fuel_used, full_power_seconds
from harp.physics import Path, add_bends, drive, road_points, road_slices, why_closed
from harp.saved import SavedAnswers, fingerprint
from harp.turns import LOOK_M, bend_radii

SPEED_STEP_KMH = 5
GUESSES = ("none", "straight", "roads")  # "none" is plain Dijkstra


class NoRoute(Exception):
    """There is no way to make the trip. The message says why."""


@dataclass(frozen=True)
class Leg:
    road: str  # road id
    forward: bool  # False: driven from its end to its start


@dataclass(frozen=True)
class Route:
    legs: tuple
    metres: float
    seconds: float
    tried: int = field(default=0, compare=False)  # how many states the search looked at


class PreparedRoad:
    """One road with its corners, and every answer worked out for it so far."""

    def __init__(self, trip, slices):
        self.trip, self.slices = trip, slices
        saved = trip._saved
        self.answers = saved.roads.setdefault(fingerprint(slices), {}) if saved else {}

    @cached_property
    def path(self):
        # Only built when an answer is missing.
        return Path(self.trip.truck, self.trip.load, self.slices, self.trip.network.traction, self.trip.driving)


def _near(points):
    """The first points, up to just past the distance used to measure a bend."""
    walked = 0.0
    for i in range(1, len(points)):
        walked += math.dist(points[i - 1][:2], points[i][:2])
        if walked >= LOOK_M:
            return points[:i + 1]
    return points


class Trip:
    """One truck, one load and one way of driving on one map.

    With a folder, road answers are read from there, and save() keeps new ones.
    """

    def __init__(self, network, truck, load, driving=SAFE, folder=None):
        self.network, self.truck, self.load, self.driving = network, truck, load, driving
        self.exits = {}  # junction -> [(leg, junction at the other end)]
        self.slices = {}  # leg -> its slices
        self.closed = {}  # leg -> why this truck may not use it
        self.points = {}  # leg -> its points in driving order
        self.starts, self.ends = {}, {}  # leg -> junction at each end
        self.entries = {}  # junction -> legs that arrive there
        self.answers = {}  # (junction, junction) -> (fastest route, its fuel), filled by compare.py
        self.ways_round = {}  # answers for closed roads, filled by rockfall.py
        self._corners, self._roads = {}, {}
        self._saved = SavedAnswers(folder, truck, load, driving, network.traction) if folder else None
        for road in network.roads.values():
            if road.blocked:
                continue
            for forward in (True, False):
                if road.one_way and not forward:
                    continue
                leg = Leg(road.id, forward)
                slices = road_slices(network, road, forward)
                reason = why_closed(truck, load, slices, network.traction, driving)
                if reason:
                    self.closed[leg] = reason
                    continue
                a, b = (road.start, road.end) if forward else (road.end, road.start)
                self.slices[leg] = slices
                self.points[leg] = road_points(road, forward)
                self.starts[leg], self.ends[leg] = a, b
                self.entries.setdefault(b, []).append(leg)
                self.exits.setdefault(a, []).append((leg, b))

    def shortest(self, start, end):
        best, came_from, queue = {start: 0.0}, {}, [(0.0, start)]
        while queue:
            metres, junction = heapq.heappop(queue)
            if junction == end:
                break
            if metres > best[junction]:
                continue  # a shorter way here was already used
            for leg, other in self.exits.get(junction, []):
                total = metres + sum(s.length for s in self.slices[leg])
                if total < best.get(other, math.inf):
                    best[other] = total
                    came_from[other] = junction, leg
                    heapq.heappush(queue, (total, other))
        if end not in best:
            raise NoRoute(self.why_no_route(start, end))
        legs = []
        while end != start:
            end, leg = came_from[end]
            legs.append(leg)
        return self.route(legs[::-1])

    def fastest(self, start, end, step_kmh=SPEED_STEP_KMH, guess="roads", avoid=frozenset(), after=None):
        """The truck starts from rest and stops at the end. 'guess' is one of GUESSES.

        avoid: ids of roads to leave out. after: the leg the truck came by, which it may not turn back into.
        """
        if guess not in GUESSES:
            raise ValueError(f"guess must be one of {GUESSES}")
        if start == end:
            return self.route([])
        # A state is (last leg, leg to drive now, speed at its start). The last leg is
        # needed for the corner between them, and to forbid turning back.
        best, came_from, queue, count, tried = {}, {}, [], 0, 0
        to_go = self.time_to_go(end, guess, avoid)  # junction -> least seconds from there to the end

        def reach(state, seconds, before):
            nonlocal count
            if seconds < best.get(state, math.inf):
                best[state], came_from[state] = seconds, before
                count += 1  # breaks ties, so states are never compared
                leg = state[1]
                if leg is None:
                    left = 0.0
                elif guess == "roads":
                    left = self.least_seconds[leg] + to_go(self.ends[leg])
                else:
                    left = to_go(self.starts[leg])
                if left < math.inf:  # infinite: the end cannot be reached that way
                    heapq.heappush(queue, (seconds + left, count, seconds, state))

        for leg, _ in self.exits.get(start, []):
            if leg.road not in avoid and not (after and leg.road == after.road and leg.forward != after.forward):
                reach((after, leg, 0.0), 0.0, None)
        while queue:
            _, _, seconds, state = heapq.heappop(queue)
            last, leg, speed = state
            if seconds > best[state]:
                continue
            tried += 1
            if leg is None:  # arrived and stopped
                legs = []
                while state := came_from[state]:
                    legs.append(state[1])
                return replace(self.route(legs[::-1]), tried=tried)
            junction = self.ends[leg]
            for following, _ in self.exits.get(junction, []):
                if following.road == leg.road and following.forward != leg.forward:
                    continue  # no U-turns in the road
                if following.road in avoid:
                    continue
                for exit_kmh, time in self.ways_to_drive(last, leg, following, speed, step_kmh):
                    reach((leg, following, exit_kmh), seconds + time, state)
            if junction == end:
                for exit_kmh, time in self.ways_to_drive(last, leg, None, speed, step_kmh):
                    if exit_kmh == 0:
                        reach((leg, None, 0.0), seconds + time, state)
        raise NoRoute(self.why_no_route(start, end))

    def time_to_go(self, end, guess, avoid=frozenset()):
        """A function giving a time from a junction to the end that is never too high."""
        if guess == "none":
            return lambda junction: 0.0
        if guess == "straight":
            place = self.network.junctions
            limit = max((s.limit_kmh for slices in self.slices.values() for s in slices), default=math.inf)
            fastest = min(limit, self.truck.top_speed_kmh) / 3.6
            return lambda junction: math.dist(place[junction], place[end]) / fastest
        # Dijkstra backwards from the end, where each road costs its least possible time.
        best, queue = {end: 0.0}, [(0.0, end)]
        while queue:
            seconds, junction = heapq.heappop(queue)
            if seconds > best[junction]:
                continue
            for leg in self.entries.get(junction, []):
                if leg.road in avoid:
                    continue
                total = seconds + self.least_seconds[leg]
                if total < best.get(self.starts[leg], math.inf):
                    best[self.starts[leg]] = total
                    heapq.heappush(queue, (total, self.starts[leg]))
        return lambda junction: best.get(junction, math.inf)

    @cached_property
    def least_seconds(self):
        """leg -> a time it can never beat: entered as fast as allowed, never slowing at the end."""
        least = {}
        for leg, slices in self.slices.items():
            # Bends near the ends depend on the next road, so they are left out here.
            slices = list(slices)
            for ends in (range(len(slices)), range(len(slices) - 1, -1, -1)):
                walked = 0.0
                for i in ends:
                    if walked > LOOK_M:
                        break
                    walked += slices[i].flat_length
                    slices[i] = replace(slices[i], radius=math.inf)
            answers = self._saved.roads.setdefault(fingerprint(tuple(slices)), {}) if self._saved else {}
            if "least" not in answers:
                path = Path(self.truck, self.load, slices, self.network.traction, self.driving)
                # A hair less, so rounding in the sums can never make the guess too high.
                answers["least"] = path.drive(path.top_entry_kmh).seconds * (1 - 1e-6)
                if self._saved:
                    self._saved.changed = True
            least[leg] = answers["least"]
        return least

    def ways_to_drive(self, last, leg, following, entry_kmh, step_kmh):
        """[(exit speed, seconds)] for every exit speed the driver could choose.

        The corners into and out of the road are included. With nothing following, the
        truck stops at the end.
        """
        road, corner_kmh = self.with_corners(last, leg, following)
        key = f"{entry_kmh!r},{float(step_kmh)!r},{corner_kmh!r}"
        if key not in road.answers:
            ways, limit = [], corner_kmh
            while limit >= 0:
                result = road.path.drive(entry_kmh, limit)
                if result is None:
                    break  # too fast to slow down that much
                # The tiny amount stops 24.9999999 from being rounded down to 20.
                exit_kmh = math.floor(result.exit_kmh / step_kmh + 1e-9) * float(step_kmh)
                # A corner taken at its own limit keeps that speed, without rounding.
                at_corner = result.exit_kmh >= corner_kmh - 1e-6
                ways.append((corner_kmh if at_corner else exit_kmh, result.seconds))
                if exit_kmh == 0 and result.exit_kmh > 0:
                    limit = 0  # rounded down to 0, but the truck has not really stopped yet
                elif at_corner and exit_kmh < corner_kmh:
                    limit = exit_kmh
                else:
                    limit = exit_kmh - step_kmh  # next, choose to leave slower
            road.answers[key] = ways
            if self._saved:
                self._saved.changed = True
        return road.answers[key]

    def with_corners(self, last, leg, following):
        """(the road with the corners at both ends, the speed limit at its far end)"""
        key = last, leg, following
        if key not in self._corners:
            before = _near(self.points[last][-2::-1])[::-1] if last else []
            after = _near(self.points[following][1:]) if following else []
            radii = bend_radii(before + self.points[leg] + after)
            radii = radii[len(before):len(radii) - len(after)]
            # Bends too wide to slow any truck count as straight, so equal cases share one answer.
            radii = [r if self.turning_kmh(r) < self.truck.top_speed_kmh else math.inf for r in radii]
            slices = tuple(replace(s, radius=min(a, b)) for s, a, b in zip(self.slices[leg], radii, radii[1:]))
            if slices not in self._roads:
                self._roads[slices] = PreparedRoad(self, slices)
            self._corners[key] = self._roads[slices], self.turning_kmh(radii[-1]) if following else 0.0
        return self._corners[key]

    def save(self):
        """Keep the road answers in the folder for next time."""
        if self._saved:
            self._saved.save()

    def turning_kmh(self, radius):
        return self.driving.turning_speed(self.truck, self.network.traction, radius) * 3.6

    def route(self, legs):
        """Drive the whole route in one go, with nothing rounded."""
        slices = self.route_slices(legs)
        if not slices:
            return Route((), 0.0, 0.0)
        result = drive(self.truck, self.load, slices, self.network.traction, self.driving, exit_kmh=0)
        return Route(tuple(legs), sum(s.length for s in slices), result.seconds)

    def route_slices(self, legs):
        """Every slice of a route, with the bends measured along the whole route."""
        if not legs:
            return []
        points = self.points[legs[0]][:1] + [p for leg in legs for p in self.points[leg][1:]]
        return add_bends([s for leg in legs for s in self.slices[leg]], points)

    def profile(self, route):
        """Every point of a route: (x, y, height, metres, seconds, km/h). For maps and charts."""
        if not route.legs:
            return []
        slices = self.route_slices(route.legs)
        points = self.points[route.legs[0]][:1] + [p for leg in route.legs for p in self.points[leg][1:]]
        result = drive(self.truck, self.load, slices, self.network.traction, self.driving, exit_kmh=0)
        metres = [0.0]
        for s in slices:
            metres.append(metres[-1] + s.length)
        return [(*p[:3], m, t, v) for p, m, t, v in zip(points, metres, result.times, result.speeds_kmh)]

    def fuel(self, route):
        """Estimated fuel for a route, starting from rest and stopping at the end."""
        if not route.legs:
            return Fuel(0.0, 0.0, 0.0)
        full = full_power_seconds(self.truck, self.load, self.route_slices(route.legs),
                                  self.network.traction, self.driving)
        return fuel_used(self.truck, route.seconds, full)

    def why_no_route(self, start, end):
        reason = self.network.why_no_route(start, end)
        if reason:
            return reason
        return "every way there has a road closed to this truck: " + ", or ".join(sorted(set(self.closed.values())))
