"""Pretend rockfalls: a road closes for a while, and trucks take another way or wait.

A "what if" tool. It does not say where or how often rock really falls.

While a road is closed, no truck drives onto it. At its shovel or dump, and at every junction, a truck
compares two times and takes the smaller one: waiting for the road to open, or the fastest other way. It
knows only about roads that are closed at that moment. It never turns round in the road.

A truck already on the road when the rock falls stops at a safe distance and waits. A truck that is past
the rock, or too close to stop by the safe gap in harp/traffic.py, is counted as past it. Rock never hits a truck.
"""

import json
import math
from contextlib import nullcontext
from dataclasses import dataclass, field, replace
from importlib.resources import files
from random import Random

from harp.compare import PlanError, find_place, quickest
from harp.fuel import Fuel
from harp.search import NoRoute
from harp.traffic import way_for


def _read(name):
    return json.loads(files("harp").joinpath("data", name).read_text(encoding="utf-8"))


DATA = _read("rockfall.json")
NORMAL_NUMBER, NORMAL_CLEAR_MIN = DATA["number"]["value"], DATA["clear_min"]["value"]
STEEP_TIMES = DATA["steep_times"]["value"]
STEEP = _read("rockfall_steep.json")["roads"]  # Bingham Canyon only
MOST_ROCKFALLS = 5  # chosen by us, both for picked and for random ones
MOST_KEPT = 5000  # answers for closed roads, so that a server's memory cannot fill up
FROM_END_M = 50  # our choice: rock lies at least this far from a junction, so that a truck can wait at the junction


@dataclass(frozen=True)
class Rockfall:
    road: str
    minute: float  # from the start of the shift
    clear_min: float = NORMAL_CLEAR_MIN
    at: float = 0.5  # share of the road's length, from its start

    def __post_init__(self):
        if not 0 <= self.minute <= 24 * 60:
            raise PlanError("A rockfall must be from 0 to 1,440 minutes into the shift.")
        if not 1 <= self.clear_min <= 24 * 60:
            raise PlanError("The time to clear a rockfall must be from 1 to 1,440 minutes.")
        if not 0 <= self.at <= 1:
            raise PlanError("The spot of a rockfall must be from 0 to 1, as a share of its road.")

    @property
    def closes(self):
        return self.minute * 60

    @property
    def opens(self):
        return (self.minute + self.clear_min) * 60

    def metres(self, length, forward):
        """How far along the road the rock is, for a truck that drives this way."""
        room = min(FROM_END_M, length / 2)
        along = min(max(self.at * length, room), length - room)
        return along if forward else length - along


@dataclass(frozen=True)
class Plan:
    """A whole drive from a shovel to a dump or back."""
    loaded: bool
    legs: tuple
    way: tuple = field(repr=False)  # one Stretch for each leg
    seconds: float
    fuel: Fuel
    end: str  # junction

    def takes(self, first=0, last=None):
        """Planned seconds for some of its roads."""
        return math.fsum(stretch.seconds[-1] for stretch in self.way[first:last])


class Detours:
    """The usual drives, and other ways round closed roads. Every answer is kept, so later shifts are quick."""

    def __init__(self, trips, hauls, across=False):
        """across: with dispatch, a truck may drive from any dump to any shovel."""
        self.trips = trips  # (loaded, empty)
        self.backs = {(a, b): quickest(trips[1], h.dump, to.shovel)[0].legs
                      for a, h in enumerate(hauls) for b, to in enumerate(hauls) if across and a != b}
        self.ends = [(find_place(trips[0].network, h.shovel).junction, find_place(trips[0].network, h.dump).junction)
                     for h in hauls]
        self.routes = [(quickest(trips[0], h.shovel, h.dump)[0], quickest(trips[1], h.dump, h.shovel)[0]) for h in hauls]
        self.plans = {}
        self.guard = nullcontext  # the API lets only one request at a time search, because Trips remember their work

    def plan(self, loaded, legs, end):
        key = loaded, legs
        if key not in self.plans:
            trip = self.trips[0 if loaded else 1]
            route = trip.route(legs)
            self.plans[key] = Plan(loaded, legs, way_for(trip, route), route.seconds, trip.fuel(route), end)
        return self.plans[key]

    def usual(self, haul, loaded, to=None):
        """The drive when no road is closed. to: the haul whose shovel an empty truck goes to, if not its own."""
        if not loaded and to is not None and to != haul:
            return self.plan(False, self.backs[haul, to], self.ends[to][0])
        return self.plan(loaded, self.routes[haul][0 if loaded else 1].legs, self.ends[haul][1 if loaded else 0])

    def round(self, plan, driven, closed):
        """The same drive, but the fastest way without the closed roads from here on. None: there is no other way.

        First only the closed roads on this drive are left out. If the answer uses no other closed road, it is
        the fastest for all of them too, because leaving out more roads never makes a drive faster. Otherwise
        those roads are left out as well. So most answers serve many different sets of closed roads.
        """
        avoid = frozenset(leg.road for leg in plan.legs[driven:]) & closed
        while True:
            rest = self.search(plan, driven, avoid)
            if rest is None:
                return None
            more = closed.intersection(leg.road for leg in rest)
            if not more:
                return self.plan(plan.loaded, plan.legs[:driven] + rest, plan.end)
            avoid |= more

    def search(self, plan, driven, avoid):
        """The roads of the fastest way from here on, or None."""
        trip = self.trips[0 if plan.loaded else 1]
        after = plan.legs[driven - 1] if driven else None
        here = trip.ends[after] if after else trip.starts[plan.legs[0]]
        key = here, after, plan.end, avoid
        if key in trip.ways_round:
            return trip.ways_round[key]
        with self.guard():
            try:
                legs = trip.fastest(here, plan.end, avoid=avoid, after=after).legs
            except NoRoute:
                legs = None
            if len(trip.ways_round) >= MOST_KEPT:
                trip.ways_round.clear()
            trip.ways_round[key] = legs
        return legs


@dataclass(frozen=True)
class RockPlan:
    """The rockfalls asked for: picked ones, which come in every shift, and random ones."""
    detours: Detours = field(repr=False)
    picked: tuple = ()
    number: int = 0  # random ones in each shift
    clear_min: float = NORMAL_CLEAR_MIN
    seed: int = 1

    def falls(self, luck, seconds):
        """The rockfalls of one shift. The same seed always gives the same ones, whatever the trucks do."""
        falls = list(self.picked)
        if self.number:
            pick = Random(f"{luck.seed if luck else f'{self.seed}/planned'}/rock")
            network = self.detours.trips[0].network
            falls += random_falls(pick, self.number, self.clear_min, self.roads, network, seconds)
        return tuple(sorted(falls, key=lambda fall: fall.minute))

    @property
    def roads(self):
        """The roads that the trucks normally use. With dispatch they are the same, so that both get the same rockfalls."""
        return sorted({leg.road for pair in self.detours.routes for route in pair for leg in route.legs})


def spot(road, fall):
    """(x, y, height) of the rock."""
    left = fall.metres(road.length, True)
    for a, b in zip(road.points, road.points[1:]):
        long = math.dist(a, b)
        if left <= long:
            break
        left -= long
    share = min(1, left / long) if long else 0
    return tuple(p + (q - p) * share for p, q in zip(a, b))


def pieces(network, roads, steep):
    """[(road, from, to, weight)]: every part of the roads, and how likely a pretend rockfall is there."""
    found = []
    for id in roads:
        length, last = network.roads[id].length, 0.0
        for a, b in steep.get(id, []):
            found += [(id, last, a, length * (a - last)), (id, a, b, length * (b - a) * STEEP_TIMES)]
            last = b
        found.append((id, last, 1.0, length * (1 - last)))
    return [piece for piece in found if piece[3] > 0]


def random_falls(pick, number, clear_min, roads, network, seconds):
    """Longer roads are likelier, and so is steep ground on Bingham Canyon. Other maps have no ground."""
    parts = pieces(network, roads, STEEP if network.ground == "bingham" else {})
    chosen = pick.choices(parts, [weight for *_, weight in parts], k=number)
    return [Rockfall(id, pick.uniform(0, seconds / 60), clear_min, pick.uniform(a, b)) for id, a, b, _ in chosen]


@dataclass(frozen=True)
class RockEvent:
    """What one truck did about one rockfall."""
    fall: int  # its place in the list of rockfalls
    seconds: float  # when
    truck: int
    what: str  # "another way", "waits at stop", "waits at junction", "stops on road" or "already past"
    until: float | None = None
    extra_seconds: float = 0.0  # how much longer the other way takes, on an empty road


def rock_events(rocks, visits):
    """Every decision, and the trucks that were on the road when the rock fell, in order of time."""
    if not rocks:
        return ()
    found = list(rocks.events)
    for v in visits:
        for passed in v.way.passed if v.way else ():
            (road, _), = passed.stretch.road
            for fall in rocks.by_road.get(road, ()):
                number = rocks.falls.index(fall)
                stops = [block for block in passed.blocks if fall.closes <= block[0] < fall.opens]
                found += [RockEvent(number, start, v.truck, "stops on road", until) for start, until in stops]
                if not stops and passed.start < fall.closes < passed.end:
                    point = next(i for i, times in rocks.holds(passed.stretch).items() if (fall.closes, fall.opens) in times)
                    if passed.at(point) < fall.closes:
                        found.append(RockEvent(number, fall.closes, v.truck, "already past"))
                    else:  # behind another truck that stopped
                        found.append(RockEvent(number, fall.closes, v.truck, "stops on road", fall.opens))
    return tuple(sorted(found, key=lambda event: (event.seconds, event.truck)))


class Rocks:
    """The rockfalls of one shift, for the trucks that drive in it."""

    def __init__(self, falls, detours):
        self.falls, self.detours, self.by_road = falls, detours, {}
        for fall in falls:
            self.by_road.setdefault(fall.road, []).append(fall)
        self._holds = {}
        self.events = []

    def note(self, truck, now, old, driven, new, until):
        """Remember a decision that choose() made."""
        road = next(leg.road for leg in old.legs[driven:] if leg.road in self.closed(now))
        fall = max((f for f in self.by_road[road] if f.closes <= now < f.opens), key=lambda f: f.opens)
        if until:
            self.events.append(RockEvent(self.falls.index(fall), now, truck, "waits at junction" if driven else "waits at stop", until=until))
        else:
            self.events.append(RockEvent(self.falls.index(fall), now, truck, "another way",
                                         extra_seconds=new.takes(driven) - old.takes(driven)))

    def closed(self, now):
        """{road: when it opens}, for the roads closed at this moment."""
        found = {}
        for fall in self.falls:
            if fall.closes <= now < fall.opens:
                found[fall.road] = max(found.get(fall.road, 0), fall.opens)
        return found

    def choose(self, plan, driven, now):
        """At a junction: (the plan to follow from here, when to drive on, or None for now)."""
        closed = self.closed(now)
        at = next((i for i in range(driven, len(plan.legs)) if plan.legs[i].road in closed), None) if closed else None
        if at is None:
            return plan, None
        opens = closed[plan.legs[at].road]
        waiting = max(now + plan.takes(driven, at), opens) + plan.takes(at)
        other = self.detours.round(plan, driven, frozenset(closed))
        if other and now + other.takes(driven) < waiting:
            return other, None
        if driven == 0:  # beside the shovel or dump is a safer place to wait than the road
            start = opens - plan.takes(0, at)  # the road opens just as the truck gets there
            return plan, start if start > now else None
        return plan, opens if at == driven else None

    def holds(self, stretch):
        """{point: [(from, to)]}: a truck may not leave these points of a stretch in these times."""
        if id(stretch) not in self._holds:
            (road, forward), = stretch.road
            found = {}
            for fall in self.by_road.get(road, ()):
                rock = fall.metres(stretch.length, forward)
                point = next(i for i, clear in enumerate(stretch.clear) if clear > rock)
                found.setdefault(point, []).append((fall.closes, fall.opens))
            self._holds[id(stretch)] = found, stretch  # kept, so that its id stays its own
        return self._holds[id(stretch)][0]


def with_rockfalls(shift, hauls, trips, picked=(), number=0, clear_min=NORMAL_CLEAR_MIN, seed=1):
    """The same shift with rockfalls. trips: the loaded and the empty Trips that planned the hauls."""
    if shift.closure:
        raise PlanError("Plan a blast or rockfalls, but not both in one shift. HARP cannot yet keep a truck on another way "
                        "clear of a blast.")
    if shift.breaks:
        raise PlanError("Plan breakdowns, a blast or rockfalls, but only one of them in one shift.")
    if number != int(number) or not 0 <= number <= MOST_ROCKFALLS or len(picked) > MOST_ROCKFALLS:
        raise PlanError(f"Use at most {MOST_ROCKFALLS} random and {MOST_ROCKFALLS} picked rockfalls. Both must be whole numbers.")
    if not 1 <= clear_min <= 24 * 60:
        raise PlanError("The time to clear a rockfall must be from 1 to 1,440 minutes.")
    network = trips[0].network
    for fall in picked:
        if fall.road not in network.roads:
            raise PlanError(f"There is no road called '{fall.road}'.")
        if fall.closes > shift.seconds:
            raise PlanError(f"The rockfall on road {fall.road} is {fall.minute:g} minutes into the shift, but only "
                            f"{shift.seconds / 60:g} minutes are worked.")
    if not picked and not number:
        return shift
    return replace(shift, rocks=RockPlan(Detours(trips, hauls, bool(shift.dispatch)), tuple(picked), int(number), clear_min, seed))
