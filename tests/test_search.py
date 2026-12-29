"""Route search compared with trying every possible route."""

import math
import random

import pytest

from harp.driving import CHART_LIMIT, SAFE, ULTRA_SAFE
from harp.loader import load_bingham
from harp.network import Network, Road
from harp.search import Leg, NoRoute, Trip
from harp.truck import load_truck

CAT = load_truck()


def network(junctions, roads):
    """roads: (id, start, end) or (id, start, end, {options}). Straight, with a point every 50 m or so."""
    made = {}
    for id, a, b, *options in roads:
        p, q = junctions[a], junctions[b]
        n = max(1, round(math.dist(p, q) / 50))
        points = [tuple(p[k] + (q[k] - p[k]) * i / n for k in range(3)) for i in range(n + 1)]
        made[id] = Road(id, a, b, points, **(options[0] if options else {}))
    return Network("test", junctions, made, {})


def every_route(trip, start, end):
    """Every route that visits no junction twice."""
    def walk(junction, legs, seen):
        if junction == end:
            yield trip.route(legs)
            return
        for leg, other in trip.exits.get(junction, []):
            if other not in seen:
                yield from walk(other, legs + [leg], seen | {other})
    return list(walk(start, [], {start}))


def random_network(seed):
    pick = random.Random(seed)
    junctions = {(c, r): (c * 400 + pick.uniform(-120, 120), r * 400 + pick.uniform(-120, 120), pick.uniform(0, 30))
                 for c in range(3) for r in range(3)}
    junctions = {f"{c}{r}": point for (c, r), point in junctions.items()}
    pairs = [(f"{c}{r}", f"{c + 1}{r}") for c in range(2) for r in range(3)]
    pairs += [(f"{c}{r}", f"{c}{r + 1}") for c in range(3) for r in range(2)]
    return network(junctions, [
        (f"r{i}", a, b, {"speed_limit_kmh": pick.choice([None, None, 20, 35]), "one_way": pick.random() < 0.15})
        for i, (a, b) in enumerate(pairs) if pick.random() < 0.95])


# A steep 1000 m road over a hill, or a flat 1200 m way round it.
HILL = network(
    {"A": (0, 0, 0), "top": (500, 0, 50), "B": (1000, 0, 0), "side": (500, 332, 0)},
    [("up", "A", "top"), ("down", "top", "B"), ("round1", "A", "side"), ("round2", "side", "B")])


def test_shortest_goes_over_the_hill_and_fastest_goes_round():
    trip = Trip(HILL, CAT, "loaded")
    short, fast = trip.shortest("A", "B"), trip.fastest("A", "B")
    assert [leg.road for leg in short.legs] == ["up", "down"]
    assert [leg.road for leg in fast.legs] == ["round1", "round2"]
    assert short.metres == pytest.approx(2 * math.hypot(500, 50))
    assert fast.metres == pytest.approx(2 * math.hypot(500, 332))
    assert fast.seconds < short.seconds


@pytest.mark.parametrize("seed", range(10))
def test_matches_trying_every_route(seed):
    mine = random_network(seed)
    for load in ("loaded", "empty"):
        trip = Trip(mine, CAT, load)
        routes = every_route(trip, "00", "22")
        if not routes:
            for search in (trip.shortest, trip.fastest):
                with pytest.raises(NoRoute):
                    search("00", "22")
            continue
        assert trip.shortest("00", "22").metres == pytest.approx(min(r.metres for r in routes))
        # Rounding speeds down can pick a slightly slower route. 100 networks were measured
        # once: 2 of 200 trips were not the best, the worst by 1.01%. See PROJECT_LOG.md, task 8.
        assert trip.fastest("00", "22").seconds <= min(r.seconds for r in routes) * 1.01


def test_one_way_roads_are_obeyed():
    mine = network({"A": (0, 0, 0), "B": (500, 0, 0)}, [("only", "A", "B", {"one_way": True})])
    trip = Trip(mine, CAT, "empty")
    assert trip.fastest("A", "B").legs == (Leg("only", True),)
    with pytest.raises(NoRoute):
        trip.fastest("B", "A")


def test_a_closed_road_is_avoided_and_the_reason_is_given():
    # 20% slope: too steep for this truck. It is the only road.
    mine = network({"A": (0, 0, 0), "B": (500, 0, 100)}, [("steep", "A", "B")])
    trip = Trip(mine, CAT, "empty")
    for search in (trip.shortest, trip.fastest):
        with pytest.raises(NoRoute, match="closed to this truck"):
            search("A", "B")


def test_going_nowhere_takes_no_time():
    trip = Trip(HILL, CAT, "empty")
    assert trip.fastest("A", "A") == trip.shortest("A", "A")
    assert trip.fastest("A", "A").seconds == 0


def test_safe_is_normal_and_never_faster_than_the_chart_limit():
    assert Trip(HILL, CAT, "loaded").driving is SAFE
    times = [Trip(HILL, CAT, "empty", d).fastest("A", "B").seconds for d in (CHART_LIMIT, SAFE, ULTRA_SAFE)]
    assert times == sorted(times)


def test_bingham_fastest_is_never_slower_than_shortest():
    mine = load_bingham()
    crusher = mine.places["crusher"].junction
    for place in mine.places.values():
        if "shovel" in place.kind or "shovel" in place.id:
            trip = Trip(mine, CAT, "loaded")
            short, fast = trip.shortest(place.junction, crusher), trip.fastest(place.junction, crusher)
            assert short.metres <= fast.metres + 1e-6
            assert fast.seconds <= short.seconds + 1e-6
