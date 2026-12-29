"""Safe driving limits compared with hand calculations."""

from dataclasses import replace

import pytest

from harp.driving import CHART_LIMIT, SAFE, ULTRA_SAFE
from harp.loader import load_bingham
from harp.physics import Slice, drive, road_slices, why_closed
from harp.truck import load_truck

CAT = load_truck()
DRY = 0.60


def test_stopping_distance_on_the_flat():
    # 36 km/h = 10 m/s. Delay = 1.5 + 4.5 = 6 s, so the truck rolls 60 m.
    # Brakes slow it at 0.3 x 9.80665 = 2.942 m/s2: 10^2 / (2 x 2.942) = 17.0 m.
    rolled, braking = SAFE.stopping_distance(CAT, DRY, 0, 10)
    assert rolled == pytest.approx(60)
    assert braking == pytest.approx(17.0, abs=0.01)


def test_stopping_distance_on_a_10_percent_downhill():
    # sin(atan 0.10) = 0.0995. In 6 s the truck gains 9.80665 x 0.0995 x 6 = 5.855 m/s.
    # It rolls 10 x 6 + 9.80665 x 0.0995 x 36 / 2 = 77.56 m, reaching 15.855 m/s.
    # Brakes slow it at 9.80665 x (0.3 - 0.0995) = 1.966 m/s2: 15.855^2 / 3.932 = 63.93 m.
    rolled, braking = SAFE.stopping_distance(CAT, DRY, -10, 10)
    assert rolled == pytest.approx(77.56, abs=0.01)
    assert braking == pytest.approx(63.93, abs=0.05)


@pytest.mark.parametrize("grade", [5, 0, -3, -8, -12])
def test_emergency_speed_stops_in_exactly_61_metres(grade):
    rolled, braking = SAFE.stopping_distance(CAT, DRY, grade, SAFE.emergency_speed(CAT, DRY, grade))
    assert braking == pytest.approx(61)
    rolled, braking = ULTRA_SAFE.stopping_distance(CAT, DRY, grade, ULTRA_SAFE.emergency_speed(CAT, DRY, grade))
    assert rolled + braking == pytest.approx(61)


def test_ice_and_very_steep_slopes_are_closed():
    # On ice (0.10) the brakes cannot beat a 12% slope.
    assert SAFE.stopping_distance(CAT, 0.10, -12, 5) is None
    steep = replace(CAT, max_grade_percent=30)
    slope = [Slice(100, -20, 2.5, 50, 98)]
    assert why_closed(steep, "empty", slope, DRY, SAFE) == "too steep to stop safely in an emergency"
    assert why_closed(steep, "empty", slope, DRY, CHART_LIMIT) is None


def test_spare_retarder_force_changes_a_borderline_gear():
    # Loaded on 5%: needs 8.22 t and gear 6 holds 8.4 t. With 10% spare it needs 9.05 t: gear 5.
    assert CAT.downhill_speed("loaded", -5) == 49.4
    assert CAT.downhill_speed("loaded", -5, spare=0.10) == 36.8


def test_a_slower_reaction_means_a_slower_truck():
    slow = replace(SAFE, reaction_s=3)
    assert slow.emergency_speed(CAT, DRY, -10) < SAFE.emergency_speed(CAT, DRY, -10)


def test_safer_driving_is_never_faster_and_closes_no_bingham_road():
    network = load_bingham()
    for road in network.roads.values():
        if road.blocked:
            continue
        for load in ("empty", "loaded"):
            for forward in (True, False):
                slices = road_slices(network, road, forward)
                times = []
                for driving in (CHART_LIMIT, SAFE, ULTRA_SAFE):
                    assert why_closed(CAT, load, slices, network.traction, driving) is None
                    times.append(drive(CAT, load, slices, network.traction, driving, exit_kmh=0).seconds)
                assert times[0] <= times[1] + 1e-9 and times[1] <= times[2] + 1e-9


def test_safe_is_the_normal_choice():
    slices = [Slice(500, -12, 2.5, 50, 496)]
    assert drive(CAT, "empty", slices, DRY) == drive(CAT, "empty", slices, DRY, SAFE)
