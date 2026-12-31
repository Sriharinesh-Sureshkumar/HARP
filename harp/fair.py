"""Is dispatch better than fixed trucks? A fair test.

The rival is not any split of the trucks, but the best fixed one HARP can find. It is chosen on practice shifts,
and then everything is scored on other shifts. A split scored on the shifts it was chosen on would look better
than it is, because it was picked partly for its luck there.

Moving more of the nearest rock is easy, so both must dig the same mix: only splits near the target for ore and
waste may win, and dispatch then gets the winner's own mix as its target.
"""

import math
from dataclasses import dataclass, replace
from itertools import combinations

from harp.compare import PlanError
from harp.dispatch import RULES
from harp.fleet import lucks, run, without_traffic

MOST_TRUCKS = 100  # in the whole fleet. Chosen by us, like the next one
MOST_SPLITS = 200_000  # chosen by us, to keep one answer short
QUICK_SHIFTS = 2  # practice shifts for each shovel alone, without traffic
FINALISTS = 8  # splits that are played in full
PRACTICE_SHIFTS = 6
ROCK_SHIFTS = 10  # at most this many are scored when there are rockfalls, because each one takes longer
NEAR = 0.03  # how far the share of waste may be from the target. One truck of 30 is about this much


@dataclass(frozen=True)
class Tried:
    """One way of running the fleet, scored on the same shifts as the others."""
    name: str
    trucks: tuple  # at each shovel, at the start
    tonnes: tuple  # of each shift
    ore: float  # on average
    waste: float

    @property
    def mean(self):
        return math.fsum(self.tonnes) / len(self.tonnes)

    @property
    def ratio(self):
        return self.waste / self.ore if self.ore else None


@dataclass(frozen=True)
class Fair:
    now: Tried  # the split that was asked for
    best: Tried
    rules: tuple  # a Tried for each dispatch rule. The normal one is first
    shifts: int
    practice: int
    splits: int  # how many were weighed


def split_ways(total, shovels):
    """Every way to share the trucks, with at least one at each shovel."""
    for cuts in combinations(range(1, total), shovels - 1):
        yield tuple(b - a for a, b in zip((0, *cuts), (*cuts, total)))


def moved(result, waste):
    """(ore, waste) in tonnes."""
    return tuple(math.fsum(h.tonnes for h, w in zip(result.hauls, waste) if w == kind) for kind in (False, True))


def fixed_ratio(truck, hauls, load, shift, chances):
    """The tonnes of waste for each tonne of ore that fixed trucks move. None: there is no ore or no waste."""
    waste = shift.dispatch.waste
    both = [moved(run(truck, hauls, load, replace(shift, dispatch=None, rocks=None), luck), waste) for luck in chances]
    ore, rock = (math.fsum(side) for side in zip(*both))
    return rock / ore if ore and rock else None


def best_split(truck, hauls, load, shift, ratio, seed):
    """(trucks at each shovel, how many splits were weighed). shift: without dispatch or rockfalls, because nobody knows
    beforehand where rock will fall. waste says which hauls count as waste."""
    base, waste = replace(shift, dispatch=None, rocks=None), shift.dispatch.waste
    total = sum(h.trucks for h in hauls)
    if total > MOST_TRUCKS:
        raise PlanError(f"This comparison works for up to {MOST_TRUCKS} trucks in all. You have {total}.")
    if math.comb(total - 1, len(hauls) - 1) > MOST_SPLITS:
        raise PlanError(f"There are more than {MOST_SPLITS:,} ways to split these trucks. Use fewer trucks or shovels to compare.")
    practice = lucks(load, PRACTICE_SHIFTS, f"{seed}/practice")
    # First each shovel alone: what would it move with 1, 2, 3 ... trucks?
    alone = []
    for haul in without_traffic(hauls):
        crushers = {place: crusher for place, crusher in base.crushers.items() if place == haul.dump}
        own = replace(base, crushers=crushers, spots={place: n for place, n in base.spots.items() if place == haul.dump})
        alone.append([0.0] + [math.fsum(run(truck, [replace(haul, trucks=n)], load, own, luck).tonnes for luck in practice[:QUICK_SHIFTS])
                              / QUICK_SHIFTS for n in range(1, total - len(hauls) + 2)])
    target = None if ratio is None else ratio / (1 + ratio)

    def share(tonnes):
        return math.fsum(t for t, w in zip(tonnes, waste) if w) / (math.fsum(tonnes) or 1)
    guesses = []
    for split in split_ways(total, len(hauls)):
        tonnes = [curve[n] for curve, n in zip(alone, split)]
        guesses.append((split, math.fsum(tonnes), 0.0 if target is None else abs(share(tonnes) - target)))
    near = [g for g in guesses if g[2] <= NEAR] or [min(guesses, key=lambda g: g[2])]
    # Then the most promising ones together, with traffic.
    finals = []
    for split, *_ in sorted(near, key=lambda g: -g[1])[:FINALISTS]:
        results = [run(truck, with_trucks(hauls, split), load, base, luck) for luck in practice]
        finals.append((math.fsum(r.tonnes for r in results), split))
    return max(finals)[1], len(guesses)


def with_trucks(hauls, split):
    return [replace(h, trucks=n) for h, n in zip(hauls, split)]


def compare_dispatch(truck, fixed_hauls, hauls, load, shift, chances, seed):
    """fixed_hauls and hauls: the same ones, without and with the extra junctions of with_dispatch()."""
    waste, rule = shift.dispatch.waste, shift.dispatch.rule
    fixed = replace(shift, dispatch=None)
    if shift.rocks:
        chances = chances[:ROCK_SHIFTS]

    def tried(name, which, where, split):
        results = [run(truck, with_trucks(which, split), load, where, luck) for luck in chances]
        ore, rock = (math.fsum(side) / len(results) for side in zip(*(moved(r, waste) for r in results)))
        return Tried(name, split, tuple(r.tonnes for r in results), ore, rock)
    split, splits = best_split(truck, fixed_hauls, load, shift, shift.dispatch.ratio, seed)
    best = tried("best", fixed_hauls, fixed, split)
    now = tried("now", fixed_hauls, fixed, tuple(h.trucks for h in hauls))
    ratio = best.ratio if shift.dispatch.ratio is not None else None
    # The trucks start where the best split puts them, so that dispatch does not lose time moving them there.
    rules = tuple(tried(name, hauls, replace(shift, dispatch=replace(shift.dispatch, rule=name, ratio=ratio)), split)
                  for name in sorted(RULES, key=lambda name: name != rule))
    return Fair(now, best, rules, len(chances), PRACTICE_SHIFTS, splits)
