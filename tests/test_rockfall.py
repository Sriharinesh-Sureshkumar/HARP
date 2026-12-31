"""Rockfalls: compared with a map where the road is closed, and with the rules checked at every point."""

import math
import random
from bisect import bisect_right

import pytest

from harp.blast import Blast, TRUCK_GAP_M
from harp.compare import PlanError, prepare, quickest
from harp.fleet import Shift, plan_hauls, run, simulate, with_blast, with_crushers, without_traffic
from harp.loader import load_bingham
from harp.loading import Loading, load_truck_with
from harp.luck import Luck
from harp.rockfall import STEEP, STEEP_TIMES, Detours, Rockfall, Rocks, pieces, random_falls, with_rockfalls
from harp.search import NoRoute
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading())
NETWORK = load_bingham()
WANTED = [("shovel_east", "crusher", 8), ("shovel_south_low", "crusher", 8), ("shovel_south_high", "waste_dump_north_east", 8)]
OPEN_LATE = 24 * 60


@pytest.fixture(scope="module")
def mine():
    trips = [prepare(NETWORK, TRUCK, load) for load in ("loaded", "empty")]
    hauls = plan_hauls(*trips, WANTED, Shift())
    return trips, hauls, Detours(trips, hauls)


def ways_round(mine, haul, loaded):
    """[(road, plan)] for the roads of a usual drive that have another way."""
    _, _, detours = mine
    usual = detours.usual(haul, loaded)
    found = [(leg.road, detours.round(usual, 0, frozenset([leg.road]))) for leg in usual.legs]
    return [(road, plan) for road, plan in found if plan]


def test_the_way_round_is_the_one_found_on_a_map_with_the_road_closed(mine):
    for haul, (shovel, dump, _) in enumerate(WANTED):
        for loaded in (True, False):
            for road, plan in ways_round(mine, haul, loaded)[:4]:
                trip = prepare(NETWORK, TRUCK, "loaded" if loaded else "empty", closed=(road,))
                route, fuel = quickest(trip, *((shovel, dump) if loaded else (dump, shovel)))
                assert plan.seconds == pytest.approx(route.seconds) and plan.fuel.middle == pytest.approx(fuel.middle)
                assert road not in {leg.road for leg in plan.legs}


def test_several_closed_roads_give_the_fastest_way_without_all_of_them(mine):
    _, _, detours = mine
    pick, found, none = random.Random(4), 0, 0
    roads = sorted(NETWORK.roads)
    for _ in range(25):
        haul, loaded = pick.randrange(3), pick.random() < 0.5
        usual = detours.usual(haul, loaded)
        driven = pick.randrange(len(usual.legs) // 2)
        first = detours.round(usual, driven, frozenset([pick.choice(usual.legs[driven:]).road]))
        on_way = [leg.road for plan in (usual, first) if plan for leg in plan.legs[driven:]]
        closed = frozenset(pick.sample(on_way, 2) + pick.sample(roads, 3))
        trip, after = detours.trips[0 if loaded else 1], usual.legs[driven - 1] if driven else None
        plan = detours.round(usual, driven, closed)
        try:
            best = trip.fastest(trip.starts[usual.legs[driven]], usual.end, avoid=closed, after=after)
        except NoRoute:
            none += 1
            assert plan is None
            continue
        found += 1
        assert trip.route(plan.legs[driven:]).seconds == pytest.approx(best.seconds)
        assert not closed & {leg.road for leg in plan.legs[driven:]}
    assert found > 3 and none > 3


@pytest.mark.parametrize("traffic", [True, False])
def test_rock_that_stays_all_shift_equals_a_closed_road(mine, traffic):
    trips, _, _ = mine
    wanted = [WANTED[1]]
    hauls = plan_hauls(*trips, wanted, Shift())
    both = {road for road, _ in ways_round(mine, 1, True)}
    road = next(iter(sorted(both)))
    closed = [prepare(NETWORK, TRUCK, load, closed=(road,)) for load in ("loaded", "empty")]
    around = plan_hauls(*closed, wanted, Shift())
    shift = with_rockfalls(Shift(), hauls, trips, [Rockfall(road, 0, OPEN_LATE)])
    if not traffic:
        hauls, around = without_traffic(hauls), without_traffic(around)
    a, b = run(TRUCK, hauls, LOAD, shift, Luck(5, LOAD.passes)), run(TRUCK, around, LOAD, Shift(), Luck(5, LOAD.passes))
    assert a.tonnes == b.tonnes and a.fuel.middle == pytest.approx(b.fuel.middle, rel=1e-6)
    assert [v.arrive for v in a.visits] == pytest.approx([v.arrive for v in b.visits], abs=0.01)
    assert a.rocks.rerouted and not a.rocks.waited_trucks


def test_a_rockfall_after_everything_changes_nothing(mine):
    trips, hauls, _ = mine
    shift = with_crushers(Shift(3), NETWORK, hauls)
    luck = Luck(2, LOAD.passes)
    plain = run(TRUCK, hauls, LOAD, shift, luck)
    late = run(TRUCK, hauls, LOAD, with_rockfalls(shift, hauls, trips, [Rockfall(hauls[0].loaded_way[0].road[0][0], 180, 1)]), luck)
    # Not one arrival moves, so cutting the ways into single roads changes nothing either.
    early = [(v.truck, v.arrive) for v in plain.visits if v.arrive < 9000]
    assert [(v.truck, pytest.approx(v.arrive, abs=0.01)) for v in late.visits if v.arrive < 9000] == early


def test_it_waits_only_when_that_is_quicker(mine):
    _, _, detours = mine
    road, other = max(ways_round(mine, 0, True), key=lambda found: found[1].seconds)
    usual = detours.usual(0, True)
    at = [leg.road for leg in usual.legs].index(road)
    extra = other.seconds - usual.seconds
    assert extra > 300  # this way round costs more than 5 minutes
    get_there = usual.takes(0, at)
    for spare, waits in ((-30, True), (30, False)):  # the road opens this much before or after the two choices are equal
        opens = get_there + extra + spare
        rocks = Rocks([Rockfall(road, 0, opens / 60)], detours)
        plan, until = rocks.choose(usual, 0, 1.0 - 1.0)
        assert (plan is usual) == waits
        assert until == (pytest.approx(opens - get_there) if waits else None)


def test_a_truck_without_another_way_waits_at_its_shovel(mine):
    _, _, detours = mine
    usual = detours.usual(0, True)
    stuck = next(leg.road for leg in usual.legs if not detours.round(usual, 0, frozenset([leg.road])))
    at = [leg.road for leg in usual.legs].index(stuck)
    rocks = Rocks([Rockfall(stuck, 100, 60)], detours)
    assert rocks.choose(usual, 0, 99 * 60) == (usual, None)  # nobody knows yet
    assert rocks.choose(usual, 0, 100 * 60) == (usual, pytest.approx(160 * 60 - usual.takes(0, at)))
    assert rocks.choose(usual, 0, 160 * 60) == (usual, None)
    if at:
        assert rocks.choose(usual, at, 130 * 60) == (usual, 160 * 60)  # at the junction: until it opens


@pytest.mark.parametrize("seed", range(5))
def test_the_rules_hold_for_every_truck(mine, seed):
    trips, hauls, detours = mine
    pick, luck = random.Random(seed), Luck(seed, LOAD.passes)
    roads = sorted({leg.road for pair in detours.routes for route in pair for leg in route.legs})
    falls = [Rockfall(pick.choice(roads), pick.uniform(20, 200), pick.uniform(10, 80), pick.random()) for _ in range(4)]
    visits = simulate(hauls, LOAD, 4 * 3600, luck=luck, rocks=Rocks(falls, detours))
    on_road, stopped = {}, 0
    for v in visits:
        legs = [one.stretch.road[0] for one in v.way.passed]
        assert all(a[0] != b[0] or a[1] == b[1] for a, b in zip(legs, legs[1:]))  # no U-turns
        assert tuple((leg.road, leg.forward) for leg in v.way.plan.legs) == tuple(legs)  # it drove what the page shows
        assert v.behind >= 0
        knots = v.way.progress()
        assert all(a[0] <= b[0] and a[1] <= b[1] + 1e-6 for a, b in zip(knots, knots[1:]))
        assert knots[-1] == (pytest.approx(v.way.plan.seconds), pytest.approx(v.drive))
        for one in v.way.passed:
            times, xs = [one.at(i) for i in range(len(one.stretch.metres))], one.stretch.metres
            assert all(a <= b + 1e-6 for a, b in zip(times, times[1:]))
            on_road.setdefault(one.stretch.road, []).append(one)
            stopped += len(one.blocks)
            for fall in falls:
                if fall.road != one.stretch.road[0][0]:
                    continue
                assert not fall.closes <= one.start < fall.opens  # nobody drives onto a closed road
                rock = fall.metres(xs[-1], one.stretch.road[0][1])
                passes = one.reaches(rock, max(1, min(len(xs) - 1, bisect_right(xs, rock))))
                if fall.closes < passes < fall.opens:  # only a truck that was too close to stop when it fell
                    k = max(1, bisect_right(times, fall.closes))
                    here = xs[k - 1] + (xs[k] - xs[k - 1]) * (fall.closes - times[k - 1]) / (times[k] - times[k - 1])
                    gap = next(c - x for c, x in zip(one.stretch.clear, xs[1:]) if c > rock)
                    assert rock - here <= gap + (xs[k] - xs[k - 1]) + 25
                for start, end in one.blocks:
                    if end == fall.opens:
                        stands = xs[max(i for i, t in enumerate(times) if t <= end + 1e-6)]
                        assert rock - stands > TRUCK_GAP_M or stands == 0
    for passes in on_road.values():
        passes.sort(key=lambda one: one.at(0))
        for first, second in zip(passes, passes[1:]):
            assert second.end > first.end  # nobody overtakes, not even at the rock


def test_a_truck_on_the_road_stops_before_the_rock_by_hand(mine):
    trips, _, detours = mine
    hauls = plan_hauls(*trips, [("shovel_east", "crusher", 1)], Shift())
    alone = Detours(trips, hauls)
    usual = alone.usual(0, True)
    at = max(range(len(usual.legs)), key=lambda i: usual.way[i].length)
    stretch, leg = usual.way[at], usual.legs[at]
    first = simulate(hauls, LOAD, 3600)[0]
    enters = first.go + usual.takes(0, at)
    # Rock falls 10 s after the only truck drives onto its longest road, in the middle, and is cleared after 30 minutes.
    fall = Rockfall(leg.road, (enters + 10) / 60, 30)
    visit = simulate(hauls, LOAD, 3600, rocks=Rocks([fall], alone))[0]
    (start, end), = visit.blocks
    point = next(i for i, clear in enumerate(stretch.clear) if clear > stretch.length / 2)
    assert start == pytest.approx(enters + stretch.seconds[point]) and end == fall.opens
    assert visit.go + visit.drive == pytest.approx(end + usual.seconds - usual.takes(0, at) - stretch.seconds[point])
    assert visit.behind == 0


def test_random_rockfalls_repeat_and_prefer_steep_ground(mine):
    trips, hauls, _ = mine
    plan = with_rockfalls(Shift(), hauls, trips, number=2, clear_min=45, seed=3).rocks
    assert plan.falls(Luck("3/0", 5), 28800) == plan.falls(Luck("3/0", 5), 28800) != plan.falls(Luck("3/1", 5), 28800)
    parts = pieces(NETWORK, plan.roads, STEEP)
    assert math.fsum(b - a for _, a, b, _ in parts) == pytest.approx(len(plan.roads))  # every spot once
    falls = random_falls(random.Random(1), 20_000, 60, plan.roads, NETWORK, 28800)
    steep = lambda id, at: any(a <= at < b for a, b in STEEP.get(id, []))
    metres = lambda is_steep: sum(NETWORK.roads[id].length * (b - a) for id, a, b, _ in parts if steep(id, (a + b) / 2) == is_steep)
    rate = {side: sum(steep(f.road, f.at) == side for f in falls) / metres(side) for side in (True, False)}
    assert rate[True] / rate[False] == pytest.approx(STEEP_TIMES, rel=0.1)
    assert all(f.clear_min == 60 and 0 <= f.minute <= 480 for f in falls)


def test_wrong_requests_are_explained(mine):
    trips, hauls, _ = mine
    ask = lambda *a, **k: with_rockfalls(Shift(), hauls, trips, *a, **k)
    for asked, words in (([Rockfall("nowhere", 10)], "no road called 'nowhere'"), ([Rockfall("r1", 500)], "only 480 minutes"),
                         ([Rockfall("r1", 1)] * 6, "at most 5")):
        with pytest.raises(PlanError, match=words):
            ask(asked)
    with pytest.raises(PlanError, match="at most 5"):
        ask(number=6)
    for bad in ({"minute": -1}, {"minute": 1, "clear_min": 0}, {"minute": 1, "at": 2}, {"minute": math.nan}):
        with pytest.raises(PlanError):
            Rockfall("r1", **bad)
    assert ask() == Shift()
    x, y, _ = NETWORK.junctions[NETWORK.places["shovel_east"].junction]
    with pytest.raises(PlanError, match="not both"):
        with_rockfalls(with_blast(Shift(), Blast(x, y, 240), hauls, trips), hauls, trips, number=1)
    with pytest.raises(PlanError, match="not both"):
        with_blast(ask(number=1), Blast(x, y, 240), hauls, trips)
