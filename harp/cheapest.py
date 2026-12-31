"""Which number of trucks makes a tonne cheapest?

With few trucks an expensive shovel stands idle. With many, trucks queue. The cheapest fleet is in between. If only the
trucks cost money the answer would nearly always be "very few trucks", so the shovels are in the cost too.

Cheap tonnes are easy to find by digging only the nearest rock. So every fleet must dig nearly the same mix of ore and
waste as the one asked for. All shovels stay in use, with at least one truck each.

Fleets are weighed on practice shifts, and the ones shown are then scored on others. Trucks keep their shovel here,
and rockfalls, blasts and breakdowns are left out, because a fleet is bought long before anybody knows about them.
"""

import math
from dataclasses import dataclass, replace

from harp.compare import PlanError
from harp.cost import Cost, average_fuel, owned, shift_cost
from harp.fair import NEAR, alone_curve, guess, moved, split_ways, with_trucks
from harp.fleet import MOST_TRUCKS as MOST_HERE
from harp.fleet import lucks, run

MOST_TRUCKS = 100  # in the whole fleet. This and the rest are chosen by us, to keep one answer short
MOST_SPLITS = 50_000
PRACTICE_SHIFTS = 4
SCORED_SHIFTS = 10
FINALISTS = 3  # splits of each number of trucks that are played in full
STEPS = 8  # numbers of trucks to try at first
SAME = 0.01  # fleets this close to the cheapest cost about the same


@dataclass(frozen=True)
class Option:
    working: tuple  # trucks at each shovel
    trucks: tuple  # to own, so that these work
    tonnes: float
    cost: Cost
    ratio: float | None  # tonnes of waste for each tonne of ore

    @property
    def per_tonne(self):
        """The middle one. A fleet that moves nothing is never the cheapest."""
        each = self.cost.per_tonne()
        return each.middle if each else math.inf


@dataclass(frozen=True)
class Cheapest:
    now: Option
    best: Option | None  # None: no fleet moves the target
    rows: tuple  # an Option for each number of trucks that was tried, fewest first
    shifts: int
    practice: int
    most_t: float  # the most that any of them moved

    @property
    def close(self):
        """(fewest, most) trucks among the fleets tried whose tonnes cost about the same as the lowest here. With the one
        chosen on the practice shifts, because luck can make another one a little cheaper here."""
        least = min(row.per_tonne for row in self.rows)
        near = [sum(row.trucks) for row in self.rows if row.per_tonne <= least * (1 + SAME) or row is self.best]
        return min(near), max(near)


def cheapest(truck, hauls, load, shift, prices, waste, chances, seed, target_t=None):
    """hauls: with the trucks that work now. waste: for each haul, does it dig waste? target_t: tonnes for each shift."""
    if target_t is not None and not 0 < target_t <= 1e7:
        raise PlanError("The target must be above 0 and at most 10,000,000 tonnes.")
    base = replace(shift, dispatch=None, rocks=None, closure=None, breaks=None)
    random = chances[0] is not None
    practice = lucks(load, PRACTICE_SHIFTS, f"{seed}/practice") if random else [None]
    chances = chances[:SCORED_SHIFTS]
    asked = tuple(h.trucks for h in hauls)

    def option(split, on):
        results = [run(truck, with_trucks(hauls, split), load, base, luck) for luck in on]
        ore, rock = (math.fsum(side) / len(results) for side in zip(*(moved(r, waste) for r in results)))
        trucks = tuple(owned(n, base.availability_percent) for n in split)
        cost = shift_cost(prices, base, sum(trucks), sum(split), len(hauls), average_fuel(r.fuel for r in results), ore + rock, ore)
        return Option(split, trucks, ore + rock, cost, rock / ore if ore and rock else None)

    now = option(asked, practice)
    # A shovel needs no more than a quarter above its balanced number of trucks. More would only queue.
    balanced = [h.balanced_trucks for h in run(truck, hauls, load, base, practice[0]).hauls]
    limits = [min(MOST_HERE, max(n, math.ceil(1.25 * b))) for n, b in zip(asked, balanced)]
    least, most = len(hauls), min(sum(limits), max(MOST_TRUCKS, sum(asked)))
    while most > least and math.comb(most - 1, len(hauls) - 1) > MOST_SPLITS:
        most -= 1
    if most < sum(asked):
        raise PlanError("There are too many ways to share these trucks between the shovels. Use fewer trucks or shovels.")
    alone = [alone_curve(truck, haul, load, base, practice, limit) for haul, limit in zip(hauls, limits)]
    tried = {}

    def best_of(total):
        """(the best way to share this many trucks, does it keep the mix of ore and waste?)"""
        if total not in tried:
            splits = [split for split in split_ways(total, len(hauls)) if all(n <= limit for n, limit in zip(split, limits))]
            guesses = [guess(alone, split, waste, now.ratio) for split in splits]
            near = [g for g in guesses if g[2] <= NEAR]
            chosen = [g[0] for g in sorted(near or [min(guesses, key=lambda g: g[2])], key=lambda g: -g[1])[:FINALISTS]]
            if total == sum(asked) and asked not in chosen:
                chosen.append(asked)
            tried[total] = max((option(split, practice) for split in chosen), key=lambda o: o.tonnes), bool(near) or total == sum(asked)
        return tried[total]

    step = max(1, math.ceil((most - least) / STEPS))
    for total in {*range(least, most + 1, step), most, sum(asked)}:
        best_of(total)

    def pick():
        fair = [total for total, (_, keeps) in tried.items() if keeps]
        return min(fair, key=lambda total: best_of(total)[0].per_tonne)
    if target_t is None:
        while step > 1:  # look closer around the cheapest so far
            step = math.ceil(step / 2)
            middle = pick()
            for total in (middle - step, middle + step):
                if least <= total <= most:
                    best_of(total)
        for total in (pick() - 1, pick() + 1):
            if least <= total <= most:
                best_of(total)
        choice = pick()
    else:
        # More trucks cost more and move more, so the cheapest shift that moves the target has the fewest trucks that can.
        low, high = least, most
        while low < high:
            middle = (low + high) // 2
            if best_of(middle)[0].tonnes >= target_t:
                high = middle
            else:
                low = middle + 1
        choice = low

    scored = {}

    def score(total):
        if total not in scored:
            scored[total] = option(best_of(total)[0].working, chances)
        return scored[total]
    for total in tried:
        score(total)
    best = score(choice)
    if target_t is not None:
        while choice < most and not (best.tonnes >= target_t and best_of(choice)[1]):
            choice += 1
            best = score(choice)
        if best.tonnes < target_t:
            best = None
    rows = tuple(scored[total] for total in sorted(scored) if best_of(total)[1])
    return Cheapest(option(asked, chances), best, rows, len(chances), len(practice), max(o.tonnes for o in scored.values()))
