"""Checks that the truck and surface data make physical sense."""

import json
from importlib.resources import files

import pytest

GRAVITY = 9.80665  # m/s2


def load(name):
    return json.loads(files("harp").joinpath("data", name).read_text(encoding="utf-8"))


TRUCK = load("cat_777.json")
SURFACES = load("surfaces.json")
RIMPULL = [(p["speed_kmh"], p["rimpull_tf"]) for p in TRUCK["rimpull"]["points"]]


def rimpull_at(speed):
    """Straight-line reading between the two nearest curve points."""
    for (v0, f0), (v1, f1) in zip(RIMPULL, RIMPULL[1:]):
        if v0 <= speed <= v1:
            return f0 + (f1 - f0) * (speed - v0) / (v1 - v0)
    raise ValueError(f"{speed} km/h is outside the curve")


def test_empty_plus_payload_is_loaded_mass():
    mass = TRUCK["mass_kg"]
    assert mass["empty"] + mass["payload"] == mass["loaded"]


def test_rimpull_falls_as_speed_rises():
    for (v0, f0), (v1, f1) in zip(RIMPULL, RIMPULL[1:]):
        assert v0 < v1
        assert f0 >= f1


def test_wheel_power_never_exceeds_engine_power():
    # Power = force x speed. The wheels cannot deliver more than the engine.
    for speed, force in RIMPULL:
        power_kw = force * GRAVITY * speed / 3.6
        assert power_kw < TRUCK["engine_net_power_kw"]["value"]


# Read from the same chart but deliberately left out of cat_777.json, so they
# test whether straight lines between the stored points follow the real curve.
@pytest.mark.parametrize(
    "speed, chart_value",
    [(3.08, 46.88), (6.44, 29.13), (21, 10.60), (27, 8.14), (38, 5.83), (42, 5.27),
     (47, 4.62), (52, 4.35), (56, 3.98), (61, 3.42), (63, 2.87), (65, 2.34)],
)
def test_unused_chart_points_agree_within_3_percent(speed, chart_value):
    assert rimpull_at(speed) == pytest.approx(chart_value, rel=0.03)


def test_retarder_holds_less_in_higher_gears():
    gears = TRUCK["retarder"]["gears"]
    for low, high in zip(gears, gears[1:]):
        assert low["max_speed_kmh"] < high["max_speed_kmh"]
        assert low["force_tf"] > high["force_tf"]


def test_surface_values_are_in_a_sensible_range():
    for surface in SURFACES["rolling_resistance"]["surfaces"]:
        assert 0 < surface["percent"] <= 20
    for surface in SURFACES["traction"]["surfaces"]:
        assert 0 < surface["coefficient"] < 1
