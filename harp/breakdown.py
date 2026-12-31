"""Trucks and shovels that break down in the middle of a shift.

Every machine works for a random time, breaks down, and is repaired after a random time. Both follow the
exponential curve: many short times, a few very long ones, and the same chance to fail in every hour. The
averages come from one mine's records (harp/data/breakdown.json).

A truck that breaks down rolls on to the next junction, or to the end of its drive, and pulls aside there. It
does not block the road, but trucks that come up the same road slow down to pass it. When it is repaired it drives
on with its load.

A shovel finishes the truck it is loading, and then stands still. Its trucks wait. After "patience" minutes a
supervisor sends them to a shovel that works: those in the queue, and those that tip meanwhile. Fixed trucks go
back to their own shovel when it works again. With dispatch, trucks that tip are sent past a broken shovel at once.

All machines work at the start of the shift. Trucks that are broken before it starts are Shift.availability_percent.
"""

import json
from dataclasses import dataclass, field, replace
from importlib.resources import files
from random import Random

from harp.compare import PlanError, quickest
from harp.dispatch import Back
from harp.traffic import way_for

DATA = json.loads(files("harp").joinpath("data", "breakdown.json").read_text(encoding="utf-8"))
PASS_S = DATA["pass_s"]["value"]
MOST_HOURS = 100_000  # chosen by us, like the next one, to catch typing mistakes
LEAST_HOURS = 0.1


@dataclass(frozen=True)
class Rates:
    """Average hours. between: from the end of one repair to the next breakdown."""
    truck_between_h: float = DATA["truck"]["between_h"]
    truck_repair_h: float = DATA["truck"]["repair_h"]
    shovel_between_h: float = DATA["shovel"]["between_h"]
    shovel_repair_h: float = DATA["shovel"]["repair_h"]
    patience_min: float = DATA["patience_min"]["value"]

    def __post_init__(self):
        for name, value in (("hours between breakdowns of a truck", self.truck_between_h), ("hours to repair a truck", self.truck_repair_h),
                            ("hours between breakdowns of a shovel", self.shovel_between_h), ("hours to repair a shovel", self.shovel_repair_h)):
            if not LEAST_HOURS <= value <= MOST_HOURS:
                raise PlanError(f"The {name} must be from {LEAST_HOURS} to {MOST_HOURS:,}.")
        if not 0 <= self.patience_min <= 24 * 60:
            raise PlanError("The minutes before trucks leave a broken shovel must be from 0 to 1,440.")


@dataclass(frozen=True)
class BreakPlan:
    """The breakdowns asked for, and the empty drives that trucks may need because of them. None: there is no way."""
    rates: Rates
    backs: tuple = field(repr=False)  # backs[a][b]: from the dump of haul a to the shovel of haul b
    sides: tuple = field(repr=False)  # sides[a][b]: from the shovel of haul a to the shovel of haul b
    seed: int = 1

    def of_shift(self, luck, hauls, seconds):
        return Breakdowns(self, luck.seed if luck else f"{self.seed}/planned", hauls, seconds)


@dataclass(frozen=True)
class BreakEvent:
    seconds: float
    until: float  # when it works again
    truck: int | None = None
    haul: int | None = None  # the shovel's, or where the truck belonged
    where: str = "shovel"  # for a truck: "road", "shovel" or "dump"


class Breakdowns:
    """What breaks in one shift. The same seed breaks the same machines, whatever the plan is."""

    def __init__(self, plan, seed, hauls, seconds):
        self.plan, self.rates, self.seed = plan, plan.rates, seed
        self.patience = plan.rates.patience_min * 60
        self.down = [self._shovel(haul.shovel, seconds) for haul in hauls]  # for each haul: [(from, to)]
        self.trucks = {}  # truck -> (its random numbers, when it breaks down next)
        self.events = [BreakEvent(a, b, haul=i) for i, times in enumerate(self.down) for a, b in times]

    def _draw(self, pick, hours):
        return pick.expovariate(1 / (hours * 3600))

    def _shovel(self, shovel, seconds):
        pick, now, found = Random(f"{self.seed}/shovel/{shovel}"), 0.0, []
        while True:
            now += self._draw(pick, self.rates.shovel_between_h)
            if now >= seconds:
                return found
            found.append((now, now + self._draw(pick, self.rates.shovel_repair_h)))
            now = found[-1][1]

    def shovel(self, haul, now):
        """(from, to) if this shovel is broken at this moment, or None."""
        return next((times for times in self.down[haul] if times[0] <= now < times[1]), None)

    def given_up(self, haul, now):
        """True: it has been broken for so long that its trucks are sent away."""
        times = self.shovel(haul, now)
        return bool(times) and now >= times[0] + self.patience

    def truck(self, truck, home, number, now, haul, where):
        """When a truck that is broken by now works again, or None if it is not broken. home, number: whose truck it was
        at the start of the shift, which makes its random numbers its own."""
        if truck not in self.trucks:
            pick = Random(f"{self.seed}/truck/{home}/{number}")
            self.trucks[truck] = pick, self._draw(pick, self.rates.truck_between_h)
        pick, breaks = self.trucks[truck]
        if now < breaks:
            return None
        until = now + self._draw(pick, self.rates.truck_repair_h)
        self.trucks[truck] = pick, until + self._draw(pick, self.rates.truck_between_h)
        self.events.append(BreakEvent(now, until, truck, haul, where))
        return until


def with_breakdowns(shift, hauls, trips, rates=Rates(), seed=1):
    """(the same shift with breakdowns, the same hauls). Call it after with_dispatch().

    Roads are not joined into longer ones here, because a broken truck pulls aside at the end of a road.
    """
    if shift.closure or shift.rocks:
        raise PlanError("Plan breakdowns, a blast or rockfalls, but only one of them in one shift.")
    loaded, empty = trips
    ways = {}

    def drive(start, end):
        if (start, end) not in ways:
            try:
                route, fuel = quickest(empty, start, end)
                ways[start, end] = Back(route.seconds, fuel, route.metres, way_for(empty, route))
            except PlanError:
                ways[start, end] = None
        return ways[start, end]
    backs = tuple(tuple(drive(h.dump, to.shovel) for to in hauls) for h in hauls)
    sides = tuple(tuple(None if h is to else drive(h.shovel, to.shovel) for to in hauls) for h in hauls)
    hauls = [replace(h, loaded_way=way_for(loaded, quickest(loaded, h.shovel, h.dump)[0]), empty_way=backs[i][i].way)
             for i, h in enumerate(hauls)]
    dispatch = shift.dispatch and replace(shift.dispatch, backs=backs)
    return replace(shift, breaks=BreakPlan(rates, backs, sides, seed), dispatch=dispatch), hauls
