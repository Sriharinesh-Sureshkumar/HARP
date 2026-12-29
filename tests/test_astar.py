"""A* must give the same answers as Dijkstra, with less searching."""

import pytest

from harp.driving import SAFE, ULTRA_SAFE
from harp.loader import load_bingham
from harp.search import NoRoute, Trip
from harp.truck import load_truck
from tests.helpers import HILL
from tests.test_search import random_network

CAT = load_truck()


@pytest.mark.parametrize("seed", range(100, 130))
def test_same_time_as_dijkstra_on_random_networks(seed):
    mine = random_network(seed)
    for load, driving in (("loaded", SAFE), ("empty", ULTRA_SAFE)):
        trip = Trip(mine, CAT, load, driving)
        try:
            best = trip.fastest("00", "22", guess="none")
        except NoRoute:
            for guess in ("straight", "roads"):
                with pytest.raises(NoRoute):
                    trip.fastest("00", "22", guess=guess)
            continue
        for guess in ("straight", "roads"):
            assert trip.fastest("00", "22", guess=guess).seconds == pytest.approx(best.seconds, abs=1e-6)


@pytest.mark.parametrize("guess", ["straight", "roads"])
def test_the_guess_is_never_too_high(guess):
    mine = random_network(3)
    trip = Trip(mine, CAT, "loaded")
    to_go = trip.time_to_go("22", guess)
    for junction in mine.junctions:
        try:
            route = trip.fastest(junction, "22", guess="none")
        except NoRoute:
            continue
        assert to_go(junction) <= route.seconds + 1e-6
        for i, leg in enumerate(route.legs):
            rest = sum(trip.least_seconds[x] for x in route.legs[i:])
            assert to_go(trip.starts[leg]) <= rest + 1e-6


def test_least_time_of_a_road_is_never_beaten():
    trip = Trip(random_network(5), CAT, "empty")
    trip.fastest("00", "22", guess="none")
    checked = 0
    for (last, leg, following), (road, _) in trip._corners.items():
        for key, ways in road.answers.items():
            for _, seconds in ways if key != "least" else []:
                assert trip.least_seconds[leg] <= seconds
                checked += 1
    assert checked > 100


def test_bingham_same_answer_with_far_less_searching():
    mine = load_bingham()
    start, end = (mine.places[p].junction for p in ("shovel_south_low", "crusher"))
    trip = Trip(mine, CAT, "loaded")
    plain, star = (trip.fastest(start, end, guess=guess) for guess in ("none", "roads"))
    assert star == plain
    assert star.tried < plain.tried / 2


def test_unknown_guess_is_refused():
    with pytest.raises(ValueError, match="guess"):
        Trip(HILL, CAT, "empty").fastest("A", "B", guess="magic")
