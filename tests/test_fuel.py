"""Fuel estimates compared with hand calculations."""

import json
import math
from dataclasses import replace
from importlib.resources import files

import pytest

from harp.driving import CHART_LIMIT, SAFE
from harp.fuel import full_power_seconds, fuel_used
from harp.loader import load_bingham
from harp.physics import Slice, drive
from harp.search import Trip
from harp.truck import load_truck

CAT = load_truck()
DRY = 0.60


def road(length, grade, rolling=2.5, limit=50):
    return Slice(length, grade, rolling, limit, length * math.cos(math.atan(grade / 100)))


def test_idle_and_full_power_for_an_hour():
    assert fuel_used(CAT, 3600, 0).middle == pytest.approx(11)
    # 704 kW x 0.217, 0.2235 and 0.230 kg/kWh / 0.8389 kg/L = 182.1, 187.6 and 193.0 L.
    fuel = fuel_used(CAT, 3600, 3600)
    assert (fuel.low, fuel.middle, fuel.high) == pytest.approx((182.1, 187.6, 193.0), abs=0.1)


def test_the_engine_figures_come_from_caterpillars_sheet():
    data = json.loads(files("harp").joinpath("data", "cat_777.json").read_text(encoding="utf-8"))["fuel"]
    for end, share in data["engine_g_per_kwh"].items():
        assert share / 1000 * data["gross_power_kw"] / CAT.engine_kw == pytest.approx(data["specific_consumption_kg_per_kwh"][end], abs=0.0005)
    assert CAT.fuel_seen_l_per_h == pytest.approx((12 * 3.785411784, 19.27 * 3.785411784), abs=0.5)


def test_idle_rate_fits_caterpillars_three_figures():
    # 777G in US gal/h: 12 at 50% idling, 15.63 at 30%, 19.27 at 10%.
    working_less_idle = (19.27 - 12) / 0.4
    idle = 12 - 0.5 * working_less_idle
    assert idle + 0.7 * working_less_idle == pytest.approx(15.63, abs=0.01)
    assert idle * 3.785411784 == pytest.approx(CAT.idle_l_per_h, abs=0.05)


def test_steady_speed_on_the_flat():
    # Loaded, 2% rolling: pull needed = 164.654 x sin(atan 0.02) = 3.2924 t.
    # Held at 36 km/h (10 m/s) for 1000 m, so 100 s at that share of full power.
    slices = [road(1000, 0, 2, limit=36)]
    seconds = full_power_seconds(CAT, "loaded", slices, DRY, CHART_LIMIT, entry_kmh=36, exit_kmh=36)
    assert seconds == pytest.approx(100 * 3.2924 / CAT.pull(36), rel=0.001)


def test_rolling_downhill_burns_only_idle_fuel():
    slices = [road(500, -8, limit=20)]
    assert full_power_seconds(CAT, "loaded", slices, DRY, SAFE, entry_kmh=20, exit_kmh=20) == 0


def test_climbing_at_full_power():
    # On a long steep climb the truck settles at the speed where it needs all its pull.
    slices = [road(2000, 10)]
    whole = drive(CAT, "loaded", slices, DRY, SAFE, exit_kmh=50).seconds
    assert full_power_seconds(CAT, "loaded", slices, DRY, SAFE, exit_kmh=50) == pytest.approx(whole, rel=0.02)


def test_loaded_climb_agrees_with_a_separate_energy_sum():
    mine = load_bingham()
    trip = Trip(mine, CAT, "loaded")
    route = trip.fastest(mine.places["shovel_east"].junction, mine.places["waste_dump_north_east"].junction)
    # Work against slope and rolling, at the 600 of 704 kW the chart gives at the wheels.
    joules = sum(max(0, CAT.slope_force("loaded", s.grade + s.rolling)) * 9806.65 * s.length
                 for leg in route.legs for s in trip.slices[leg])
    litres = joules / 3.6e6 * 704 / 600 * 0.2235 / 0.8389
    assert trip.fuel(route).middle == pytest.approx(litres, rel=0.05)


def test_range_is_in_order_and_a_better_engine_burns_less():
    fuel = fuel_used(CAT, 600, 300)
    assert fuel.low < fuel.middle < fuel.high
    better = replace(CAT, fuel_kg_per_kwh=(0.19, 0.20))
    assert fuel_used(better, 600, 300).high < fuel.low
