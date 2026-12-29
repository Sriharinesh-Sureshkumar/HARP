"""Bends and turning speeds compared with hand calculations."""

import math
from dataclasses import replace

import pytest

from harp.driving import CHART_LIMIT, SAFE, ULTRA_SAFE
from harp.network import Network, Road
from harp.search import Trip
from harp.truck import load_truck
from harp.turns import bend_radii, bend_radius

CAT = load_truck()
DRY = 0.60


@pytest.mark.parametrize("radius", [15, 40, 200])
def test_finds_the_radius_of_a_real_circle(radius):
    # Points 1 m apart round a circle. The ends are left out: the road runs straight on there.
    points = [(radius * math.cos(i / radius), radius * math.sin(i / radius), 0) for i in range(60)]
    assert bend_radii(points)[20:40] == pytest.approx([radius] * 20, rel=0.02)


def test_square_corner():
    # 15 m before and after a 90 degree corner: a circle on a 21.2 m diagonal, so radius 10.6 m.
    radii = bend_radii([(0, 0, 0), (50, 0, 0), (50, 50, 0)])
    assert radii[1] == pytest.approx(15 / math.sqrt(2))
    assert radii[0] == radii[2] == math.inf


def test_straight_on_and_straight_back():
    assert bend_radius((0, 0), (15, 0), (30, 0)) == math.inf
    assert bend_radius((0, 0), (15, 0), (0, 0)) == 0


def test_turning_speed_matches_the_guides_example():
    # Tannant and Regensburg, section 2.6: 60 km/h, friction 20%, tilt 5%, needs about 113 m.
    example = replace(SAFE, side_grip=0.20, cross_slope=0.05)
    assert example.turning_speed(CAT, DRY, 113) * 3.6 == pytest.approx(60, abs=0.2)


def test_turning_speeds_by_hand():
    # Safe, 30 m: sqrt(127 x 30 x 0.21) = 28.3 km/h. Ultra safe: sqrt(127 x 30 x 0.17) = 25.4 km/h.
    assert SAFE.turning_speed(CAT, DRY, 30) * 3.6 == pytest.approx(28.3, abs=0.1)
    assert ULTRA_SAFE.turning_speed(CAT, DRY, 30) * 3.6 == pytest.approx(25.4, abs=0.1)
    # The tightest circle, 12.65 m, is used for anything sharper: sqrt(127 x 12.65 x 0.21) = 18.4.
    assert SAFE.turning_speed(CAT, DRY, 3) * 3.6 == pytest.approx(18.4, abs=0.1)
    # Half the grip gives half the side grip, so the speed falls by sqrt(2).
    assert SAFE.turning_speed(CAT, 0.30, 30) == pytest.approx(SAFE.turning_speed(CAT, DRY, 30) / math.sqrt(2))
    assert CHART_LIMIT.turning_speed(CAT, DRY, 3) == math.inf


def test_the_truck_slows_for_a_corner_between_two_roads():
    def trip(corner, driving=SAFE):
        points = [(0, 0, 0), (400, 0, 0), (400, 400, 0) if corner else (800, 0, 0)]
        roads = {id: Road(id, a, b, [p, tuple((x + y) / 2 for x, y in zip(p, q)), q])
                 for id, a, b, p, q in (("one", "A", "B", *points[:2]), ("two", "B", "C", *points[1:]))}
        mine = Network("test", dict(zip("ABC", points)), roads, {})
        return Trip(mine, CAT, "empty", driving).fastest("A", "C").seconds
    assert trip(corner=True) > trip(corner=False) + 5
    assert trip(True, CHART_LIMIT) == pytest.approx(trip(False, CHART_LIMIT))
