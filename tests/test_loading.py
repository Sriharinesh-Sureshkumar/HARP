"""Rock, passes and payload, against sums done by hand."""

import pytest

from harp.driving import SAFE
from harp.loading import FILL, Loading, LoadingError, load_truck_with
from harp.physics import Slice, drive
from harp.truck import load_truck

TRUCK = load_truck()  # carries 96.707 t or 64.1 m3


def test_a_load_worked_out_by_hand():
    # 3 t/m3 solid with 50% swell is 2 t/m3 loose. A 10 m3 bucket 80% full holds 16 t.
    # 96.707 / 16 = 6.04, so 6 passes: 96 t, 48 m3 loose, 32 m3 solid.
    load = load_truck_with(TRUCK, Loading(solid_density=3, swell_percent=50, bucket_m3=10, fill_percent=80, pass_seconds=30))
    assert (load.passes, load.payload_t, load.limited_by) == (6, 96.0, "weight")
    assert load.solid_m3 == pytest.approx(32)
    assert load.body_percent == pytest.approx(100 * 48 / 64.1)
    assert load.load_seconds == 180
    assert load.warnings == ()


def test_light_rock_fills_the_body_before_the_weight_limit():
    # 1 t/m3 loose: the body holds 64.1 t, so 6 passes of 10 t and not 9.
    load = load_truck_with(TRUCK, Loading(solid_density=1.5, swell_percent=50, bucket_m3=10, fill_percent=100))
    assert (load.passes, load.payload_t, load.limited_by) == (6, 60.0, "space")
    assert "would not fit" in load.warnings[0]


def test_cats_crushed_stone_row():
    assert load_truck_with(TRUCK).loose_density == pytest.approx(1.6, abs=0.001)


def test_poor_blasting_needs_another_pass():
    passes = {name: load_truck_with(TRUCK, Loading(fill_percent=fill)).passes for name, fill in FILL.items()}
    # 12 m3 x 1.6 t/m3 is 19.2 t: 17.9, 16.7 or 15.5 t a pass, and 96.707 t is 5.4, 5.8 or 6.2 of them.
    assert passes == {"well": 5, "average": 5, "poor": 6}
    assert load_truck_with(TRUCK, Loading(fill_percent=FILL["well"])).warnings == ()  # the bucket suits the shovel


def test_a_whole_number_of_passes_is_not_lost_to_rounding():
    bucket = TRUCK.payload_t / 3 / 2
    load = load_truck_with(TRUCK, Loading(solid_density=2, swell_percent=0, bucket_m3=bucket, fill_percent=100))
    assert load.passes == 3 and load.payload_percent == pytest.approx(100)


def test_a_typed_loading_time_replaces_passes_times_seconds():
    load = load_truck_with(TRUCK, Loading(load_seconds=200, to_load_seconds=20, to_dump_seconds=30, dump_seconds=50))
    assert load.load_seconds == 200 and load.fixed_seconds == 300


HEAVY = {"solid_density": 4, "swell_percent": 0, "fill_percent": 100}  # so that weight matters, not space


@pytest.mark.parametrize("percent, word", [(100, None), (105, "Above the rated"), (115, "Overloaded")])
def test_overloads_are_pointed_out(percent, word):
    bucket = TRUCK.payload_t * percent / 100 / 5 / 4
    load = load_truck_with(TRUCK, Loading(**HEAVY, bucket_m3=bucket, passes=5))
    assert load.payload_percent == pytest.approx(percent)
    assert (word in load.warnings[0]) if word else not load.warnings


@pytest.mark.parametrize("changes, message", [
    ({**HEAVY, "bucket_m3": TRUCK.payload_t * 1.21 / 20, "passes": 5}, "No load should be above 120%"),
    ({"passes": 7}, "the body holds 64.1 m³"),
    ({"bucket_m3": 90}, "smaller bucket"),
    ({"swell_percent": -5}, "Swell (%) must be from 0 to 150"),
    ({"passes": 2.5}, "whole number"),
    ({"dump_seconds": float("nan")}, "Dumping time"),
    ({"bucket_m3": None}, "Bucket size"),
])
def test_impossible_loads_are_refused(changes, message):
    with pytest.raises(LoadingError) as error:
        load_truck_with(TRUCK, Loading(**changes))
    assert message in str(error.value)


def test_axle_shares_follow_the_payload():
    # Empty: 0.58 x 67.947 = 39.409 t on the rear. Loaded: 0.67 x 164.654 = 110.318 t.
    # Half the payload puts the rear half way between: 74.864 t of 116.3005 t.
    half = TRUCK.with_payload(TRUCK.payload_t / 2)
    assert half.mass_t["loaded"] == pytest.approx(116.3005)
    assert half.drive_share["loaded"] == pytest.approx(74.864 / 116.3005, abs=1e-5)
    assert half.mass_t["empty"] == TRUCK.mass_t["empty"]
    assert TRUCK.with_payload(TRUCK.payload_t).drive_share["loaded"] == pytest.approx(0.67)
    assert TRUCK.with_payload(0).drive_share["loaded"] == pytest.approx(0.58)


def test_a_lighter_truck_climbs_faster():
    hill = [Slice(length=1000, grade=10, rolling=2.5, limit_kmh=50, flat_length=995)]
    times = [drive(TRUCK.with_payload(t), "loaded", hill, 0.6, SAFE).seconds for t in (60, 80, 96.7)]
    assert times == sorted(times) and times[0] < times[-1]
