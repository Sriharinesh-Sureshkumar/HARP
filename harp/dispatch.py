"""Dispatch: when a truck has tipped, choose the shovel it goes to next.

Without dispatch, a truck keeps one shovel for the whole shift. A shovel's rock always goes to the same dump,
so the only choice is made at the dump, once for each trip. The truck keeps that shovel until it is loaded.

Two steps:

1. Balance. If ore or waste is behind its target by more than a few truckloads, only shovels that dig it count.
   Loads count from the moment a truck is sent for them, or many trucks would be sent for the same shortage.
2. The rule picks one of the shovels that are left:
   - soonest: where loading can start first, counting the drive and the queue. The normal rule.
   - queue: where the truck waits least in the queue.
   - idle: the shovel that will run out of trucks first.

The dispatcher knows where every truck is and the average times. It does not know how long the next load or drive
will really take, because nobody could.
"""

import json
import math
from dataclasses import dataclass, field, replace
from importlib.resources import files

from harp.compare import PlanError, find_place, quickest
from harp.fuel import Fuel
from harp.traffic import join, way_for

RULES = ("soonest", "queue", "idle")
MARGIN_LOADS = json.loads(files("harp").joinpath("data", "dispatch.json").read_text(encoding="utf-8"))["margin_loads"]["value"]
MOST_RATIO = 100  # tonnes of waste for each tonne of ore. Chosen by us to catch typing mistakes


@dataclass(frozen=True)
class Back:
    """The empty drive from a dump to any shovel."""
    seconds: float
    fuel: Fuel
    metres: float
    way: tuple = field(default=(), repr=False)


@dataclass(frozen=True)
class Dispatch:
    backs: tuple = field(repr=False)  # backs[a][b]: from the dump of haul a to the shovel of haul b
    waste: tuple  # for each haul: True if its shovel digs waste
    rule: str = RULES[0]
    ratio: float | None = None  # stripping ratio: tonnes of waste for each tonne of ore. None: no target
    margin_loads: float = MARGIN_LOADS

    def __post_init__(self):
        if self.rule not in RULES:
            raise PlanError(f"The dispatch rule must be one of: {', '.join(RULES)}.")
        if self.ratio is not None and not 0 <= self.ratio <= MOST_RATIO:
            raise PlanError(f"The waste for each tonne of ore must be from 0 to {MOST_RATIO}.")
        if not 0 <= self.margin_loads <= 100:
            raise PlanError("The allowed imbalance must be from 0 to 100 truckloads.")
        if self.ratio is not None and not self.both:
            raise PlanError("A target for ore and waste needs a shovel that feeds a crusher and one that feeds a waste dump.")

    @property
    def both(self):
        return len(set(self.waste)) == 2


def with_dispatch(shift, hauls, trips, rule=RULES[0], ratio=None, margin_loads=MARGIN_LOADS):
    """(the same shift with dispatch, the same hauls). Every way is cut at the junctions that any truck may use."""
    if shift.closure:
        raise PlanError("Use dispatch or a blast, but not both in one shift. HARP cannot yet keep a truck that changes its "
                        "shovel clear of a blast.")
    if len(hauls) < 2:
        raise PlanError("Dispatch needs trucks at two shovels or more. With one shovel there is nothing to choose.")
    loaded, empty = trips
    ways, backs = {}, {}
    for h in hauls:
        ways[h.shovel, h.dump] = way_for(loaded, quickest(loaded, h.shovel, h.dump)[0])
        for to in hauls:
            key = h.dump, to.shovel
            if key not in backs:
                route, fuel = quickest(empty, *key)
                backs[key] = route, fuel
                ways[key] = way_for(empty, route)
    ways = dict(zip(ways, join(list(ways.values()))))
    rows = tuple(tuple(Back(backs[h.dump, to.shovel][0].seconds, backs[h.dump, to.shovel][1], backs[h.dump, to.shovel][0].metres,
                            ways[h.dump, to.shovel]) for to in hauls) for h in hauls)
    waste = tuple(find_place(loaded.network, h.dump).kind != "crusher" for h in hauls)
    hauls = [replace(h, loaded_way=ways[h.shovel, h.dump], empty_way=ways[h.dump, h.shovel]) for h in hauls]
    return replace(shift, dispatch=Dispatch(rows, waste, rule, ratio, margin_loads)), hauls


class Board:
    """What the dispatcher knows during one shift."""

    def __init__(self, dispatch, hauls, load):
        self.dispatch, self.payload = dispatch, load.payload_t
        self.service = load.to_load_seconds + load.load_seconds
        self.here = [[] for _ in hauls]  # (start, leave) of trucks at each shovel, and the last one that left
        self.coming = [{} for _ in hauls]  # truck -> when it should get there
        self.sent = {True: 0.0, False: 0.0}  # tonnes of waste and of ore that trucks were sent for
        for haul, waste in zip(hauls, dispatch.waste):
            self.sent[waste] += haul.trucks * self.payload

    def left(self, haul, truck):
        """The truck goes to another shovel without a load from this one."""
        self.coming[haul].pop(truck, None)
        self.sent[self.dispatch.waste[haul]] -= self.payload

    def arrived(self, haul, truck, start, leave):
        self.coming[haul].pop(truck, None)
        self.here[haul].append((start, leave))

    def free_at(self, haul, now, before=math.inf):
        """When the shovel should be done with its trucks, counting those on their way that get there before some time.
        In the past, if it already stands idle."""
        here = self.here[haul]
        while len(here) > 1 and here[0][1] <= now:
            here.pop(0)
        free = 0.0
        for start, leave in here:
            # How long a load really takes is known only when it is done.
            free = leave if leave <= now else max(now, start + self.service) if start <= now else free + self.service
        for eta in sorted(self.coming[haul].values()):
            if eta > before:
                break
            free = max(free, eta, now) + self.service
        return free

    def wanted(self):
        """True: only waste. False: only ore. None: either."""
        ratio = self.dispatch.ratio
        if ratio is None:
            return None
        behind = ratio / (1 + ratio) * sum(self.sent.values()) - self.sent[True]
        margin = self.dispatch.margin_loads * self.payload
        return True if behind > margin else False if behind < -margin else None

    def choose(self, truck, now, reach, working=None):
        """(haul to go to, True if the balance ruled some out). reach(haul): when the truck should get to that shovel.
        working: the only hauls to choose from, when shovels are broken."""
        wanted = self.wanted()
        if working is not None and wanted not in {self.dispatch.waste[haul] for haul in working}:
            wanted = None  # every shovel that digs what is missing is broken
        best = None
        for haul, waste in enumerate(self.dispatch.waste):
            if wanted is not None and waste != wanted or working is not None and haul not in working:
                continue
            eta = reach(haul)
            free = self.free_at(haul, now, eta)
            start = max(free, eta)
            score = {"soonest": start, "queue": start - eta, "idle": None}[self.dispatch.rule]
            if score is None:
                score = self.free_at(haul, now)
            if best is None or (score, start) < best[:2]:
                best = score, start, haul, eta
        *_, haul, eta = best
        self.coming[haul][truck] = eta
        self.sent[self.dispatch.waste[haul]] += self.payload
        return haul, wanted is not None
