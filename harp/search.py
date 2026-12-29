"""Find the shortest and the fastest route for one truck.

Shortest: Dijkstra's algorithm on junctions, where a road costs its length.

Fastest: the time on a road depends on the speed the truck enters it with, so a
junction alone is not enough. The search runs on (last road, speed) pairs instead.
Speeds are rounded DOWN to a step, so a route never uses speed the truck lacks.
"""

import heapq
import math
from dataclasses import dataclass

from harp.driving import SAFE
from harp.physics import drive, road_slices, why_closed

SPEED_STEP_KMH = 5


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


class Trip:
    """One truck, one load and one way of driving on one map."""

    def __init__(self, network, truck, load, driving=SAFE):
        self.network, self.truck, self.load, self.driving = network, truck, load, driving
        self.exits = {}  # junction -> [(leg, junction at the other end)]
        self.slices = {}  # leg -> its slices
        self.closed = {}  # leg -> why this truck may not use it
        self._drives = {}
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

    def fastest(self, start, end, step_kmh=SPEED_STEP_KMH):
        """The truck starts from rest and stops at the end."""
        if start == end:
            return self.route([])
        # A state is (junction, last leg, speed). It starts with no last leg, standing still.
        first = (start, None, 0.0)
        best, came_from, queue, count = {first: 0.0}, {}, [(0.0, 0, first)], 0
        while queue:
            seconds, _, state = heapq.heappop(queue)
            junction, last, speed = state
            if seconds > best[state]:
                continue
            if junction == end and speed == 0:
                legs = []
                while state != first:
                    legs.append(state[1])
                    state = came_from[state]
                return self.route(legs[::-1])
            for leg, other in self.exits.get(junction, []):
                if last and leg.road == last.road and leg.forward != last.forward:
                    continue  # no U-turns in the road
                for exit_kmh, time in self.ways_to_drive(leg, speed, step_kmh):
                    after = (other, leg, exit_kmh)
                    if seconds + time < best.get(after, math.inf):
                        best[after] = seconds + time
                        came_from[after] = state
                        count += 1  # breaks ties, so states are never compared
                        heapq.heappush(queue, (seconds + time, count, after))
        raise NoRoute(self.why_no_route(start, end))

    def ways_to_drive(self, leg, entry_kmh, step_kmh):
        """[(exit speed, seconds)] for every exit speed the driver could choose."""
        key = leg, entry_kmh, step_kmh
        if key not in self._drives:
            ways, limit = [], math.inf
            while limit >= 0:
                result = drive(self.truck, self.load, self.slices[leg], self.network.traction,
                               self.driving, entry_kmh, limit)
                if result is None:
                    break  # too fast to slow down that much
                # The tiny amount stops 24.9999999 from being rounded down to 20.
                exit_kmh = math.floor(result.exit_kmh / step_kmh + 1e-9) * step_kmh
                ways.append((float(exit_kmh), result.seconds))
                if exit_kmh == 0 and result.exit_kmh > 0:
                    limit = 0  # rounded down to 0, but the truck has not really stopped yet
                else:
                    limit = exit_kmh - step_kmh  # next, choose to leave slower
            self._drives[key] = ways
        return self._drives[key]

    def route(self, legs):
        """Drive the whole route in one go, with nothing rounded."""
        slices = [s for leg in legs for s in self.slices[leg]]
        if not slices:
            return Route((), 0.0, 0.0)
        result = drive(self.truck, self.load, slices, self.network.traction, self.driving, exit_kmh=0)
        return Route(tuple(legs), sum(s.length for s in slices), result.seconds)

    def why_no_route(self, start, end):
        reason = self.network.why_no_route(start, end)
        if reason:
            return reason
        return "every way there has a road closed to this truck: " + ", or ".join(sorted(set(self.closed.values())))
