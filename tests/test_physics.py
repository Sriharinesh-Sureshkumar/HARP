"""The physics compared with answers worked out by hand."""

import json
import math
import random
from dataclasses import replace

import pytest

import harp.physics
from harp.driving import CHART_LIMIT, SAFE, ULTRA_SAFE
from harp.loader import load_bingham, load_map, read_harp
from harp.network import MapError
from harp.physics import GRAVITY, Path, Slice, drive, road_slices, why_closed
from harp.truck import load_truck

CAT = load_truck()
DRY = 0.60


def road(length, grade, rolling=2.5, limit=100):
    return Slice(length, grade, rolling, limit, length * math.cos(math.atan(grade / 100)))


# ---------- steady speeds ----------

def test_loaded_truck_settles_at_the_hand_worked_climbing_speed():
    # 10% grade + 2.5% rolling = 12.5%. Force = 164.654 x sin(atan 0.125) = 20.42 t.
    # The chart gives 20.77 t at 10.5 km/h and 20.13 t at 11 km/h.
    # 10.5 + 0.5 x (20.77 - 20.42) / (20.77 - 20.13) = 10.77 km/h.
    result = drive(CAT, "loaded", [road(1000, 10)], DRY, CHART_LIMIT)
    assert result.exit_kmh == pytest.approx(10.77, abs=0.02)


def test_steady_speed_does_not_depend_on_entry_speed():
    slow = drive(CAT, "loaded", [road(1000, 10)], DRY, CHART_LIMIT, entry_kmh=0)
    fast = drive(CAT, "loaded", [road(1000, 10)], DRY, CHART_LIMIT, entry_kmh=50)
    assert slow.exit_kmh == pytest.approx(fast.exit_kmh, abs=0.01)
    assert fast.seconds < slow.seconds


def test_downhill_speed_is_the_highest_gear_that_holds():
    # 10% down with 2.5% rolling leaves 7.5%. Force = 164.654 x sin(atan 0.075) = 12.31 t.
    # Gear 4 holds 14.9 t and gear 5 only 11.0 t, so gear 4: 27.1 km/h.
    assert CAT.downhill_speed("loaded", -7.5) == 27.1
    assert drive(CAT, "loaded", [road(1000, -10)], DRY, CHART_LIMIT).exit_kmh == pytest.approx(27.1)


# ---------- speeding up and braking, with a constant pull so the sums are exact ----------

SIMPLE = replace(CAT, rimpull=((0.0, 20.0), (60.0, 20.0)), mass_t={"empty": 100, "loaded": 100})


def test_speeding_up_matches_the_formula():
    # Flat road, 2% rolling: spare force = 20 - 100 x sin(atan 0.02) = 18.0004 t.
    # a = 9.80665 x 18.0004 / 100 = 1.76524 m/s2. Over 20 m from rest:
    # v = sqrt(2 x 1.76524 x 20) = 8.403 m/s = 30.25 km/h, t = v / a = 4.760 s.
    result = drive(SIMPLE, "loaded", [road(20, 0, 2)], DRY, CHART_LIMIT)
    assert result.exit_kmh == pytest.approx(30.25, abs=0.01)
    assert result.seconds == pytest.approx(4.760, abs=0.002)


def test_stopping_matches_the_formula():
    # From 36 km/h (10 m/s) at 0.5 m/s2: distance = 100 / (2 x 0.5) = 100 m, time = 20 s.
    result = drive(SIMPLE, "loaded", [road(100, 0, 2)], DRY, CHART_LIMIT, entry_kmh=36, exit_kmh=0)
    assert result.exit_kmh == pytest.approx(0, abs=1e-6)
    assert result.seconds == pytest.approx(20, abs=0.3)
    assert drive(SIMPLE, "loaded", [road(99, 0, 2)], DRY, CHART_LIMIT, entry_kmh=36, exit_kmh=0) is None


def test_constant_speed_time_is_distance_over_speed():
    result = drive(SIMPLE, "empty", [road(500, 0, 2, limit=36)], DRY, CHART_LIMIT, entry_kmh=36)
    assert result.seconds == pytest.approx(50)


# ---------- limits ----------

def test_truck_slows_before_a_slower_section():
    slices = [road(500, 0), road(100, 0, limit=20)]
    speeds = drive(CAT, "empty", slices, DRY, CHART_LIMIT).speeds_kmh
    assert max(speeds[1:]) == pytest.approx(20)


@pytest.mark.parametrize("load", ["empty", "loaded"])
def test_random_roads_never_break_a_limit(load):
    rng = random.Random(5)
    for _ in range(200):
        slices = [road(rng.uniform(1, 80), rng.uniform(-12, 12), rng.uniform(1, 5), rng.choice([20, 35, 50]))
                  for _ in range(rng.randint(1, 30))]
        assert why_closed(CAT, load, slices, DRY) is None
        whole = drive(CAT, load, slices, DRY, CHART_LIMIT, exit_kmh=0)
        for i, s in enumerate(slices):
            held = CAT.downhill_speed(load, s.grade + s.rolling)
            assert max(whole.speeds_kmh[i:i + 2]) <= min(s.limit_kmh, held) + 1e-6
        # No trip can beat driving every slice at its limit.
        assert whole.seconds >= sum(s.length / (s.limit_kmh / 3.6) for s in slices)


def test_smaller_steps_give_the_same_answer(monkeypatch):
    slices = [road(300, 0), road(400, 12), road(300, -8), road(200, 5)]
    normal = drive(CAT, "loaded", slices, DRY, CHART_LIMIT, exit_kmh=0).seconds
    monkeypatch.setattr(harp.physics, "MAX_STEP_M", 0.05)
    monkeypatch.setattr(harp.physics, "MIN_STEP_M", 0.05)
    assert drive(CAT, "loaded", slices, DRY, CHART_LIMIT, exit_kmh=0).seconds == pytest.approx(normal, rel=0.002)


@pytest.mark.parametrize("truck, traction, grade, reason", [
    (CAT, DRY, 13, "steeper than this truck's 12% limit"),
    (CAT, DRY, -13, "steeper than this truck's 12% limit"),
    (replace(CAT, max_grade_percent=8), DRY, 10, "steeper than this truck's 8% limit"),
    # Loaded pull 57.24 t / 164.654 t = 0.348, so 40% + 2.5% is beyond the engine.
    (replace(CAT, max_grade_percent=50), 1.0, 40, "too steep for the engine"),
    # Ice: 0.10 x 0.67 of the weight = 6.7%, less than the 10.4% needed.
    (CAT, 0.10, 8, "too slippery"),
    # Down 35% leaves 32.5% = 50.9 t. First gear holds 37.9 t.
    (replace(CAT, max_grade_percent=50), 1.0, -35, "too steep for the retarder"),
])
def test_closed_roads_give_the_right_reason(truck, traction, grade, reason):
    assert why_closed(truck, "loaded", [road(100, grade)], traction) == reason


def test_a_sheer_drop_is_closed():
    assert why_closed(CAT, "empty", [Slice(3, math.inf, 2.5, 50, 0)], DRY)


def test_reusing_a_path_equals_driving_it_fresh():
    slices = [road(60, 4), road(40, -6), road(80, 0, limit=30), road(50, -9), road(70, 2)]
    path = Path(CAT, "loaded", slices, DRY)
    for exit_kmh in (math.inf, 25, 10, 0, 40, 5, math.inf):
        for entry_kmh in (0, 10, 20):
            assert path.drive(entry_kmh, exit_kmh) == drive(
                CAT, "loaded", slices, DRY, entry_kmh=entry_kmh, exit_kmh=exit_kmh)


# ---------- real map ----------

def test_cat_777_can_drive_every_open_bingham_road_both_ways():
    network = load_bingham()
    for r in network.roads.values():
        if r.blocked:
            continue
        for load in ("empty", "loaded"):
            for forward in (True, False):
                slices = road_slices(network, r, forward)
                assert why_closed(CAT, load, slices, network.traction) is None
                assert 0 < drive(CAT, load, slices, network.traction, exit_kmh=0).seconds < 3600


def test_climbing_with_a_load_takes_longer_than_coming_down_empty():
    network = load_bingham()
    longest = max((r for r in network.roads.values() if not r.blocked), key=lambda r: abs(r.points[-1][2] - r.points[0][2]))
    uphill = longest.points[-1][2] > longest.points[0][2]
    up = drive(CAT, "loaded", road_slices(network, longest, uphill), DRY).seconds
    down = drive(CAT, "empty", road_slices(network, longest, not uphill), DRY).seconds
    assert up > 1.5 * down


# ---------- speed limits in maps ----------

def test_speed_limits_from_a_csv_and_the_site(tmp_path):
    file = tmp_path / "roads.csv"
    file.write_text("road,x,y,height,speed_limit\na,0,0,0,30\na,90,0,0,\nb,90,0,0,\nb,180,0,0,\n", encoding="utf-8")
    network = load_map(file)
    assert road_slices(network, network.roads["a"])[0].limit_kmh == 30
    assert road_slices(network, network.roads["b"])[0].limit_kmh == 50
    network.speed_limit_kmh = 40
    assert road_slices(network, network.roads["b"])[0].limit_kmh == 40


@pytest.mark.parametrize("change, message", [
    ({"speed_limit_kmh": 0}, "above 0"), ({"speed_limit_kmh": "fast"}, "above 0"),
    ({"traction": 0}, "traction"), ({"traction": 2}, "traction"),
])
def test_impossible_site_settings_are_refused(change, message):
    data = {"junctions": {"a": {"x": 0, "y": 0, "height": 0}, "b": {"x": 50, "y": 0, "height": 0}},
            "roads": [{"id": "r", "from": "a", "to": "b", "points": [[0, 0, 0], [50, 0, 0]]}], **change}
    with pytest.raises(MapError, match=message):
        read_harp(json.loads(json.dumps(data)))
