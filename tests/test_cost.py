"""Cost: sums done by hand, the memo that the prices come from, and small fleets where every answer can be tried."""

from dataclasses import replace

import pytest

from harp.cheapest import cheapest
from harp.compare import PlanError
from harp.cost import DATA, Prices, owned, shift_cost
from harp.fair import NEAR
from harp.fleet import Haul, Shift, lucks, run
from harp.fuel import Fuel
from harp.loading import Loading, load_truck_with
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading())
NEAR_HAUL = Haul("near", "crusher", 4, 400, 300, Fuel(20, 22, 24), Fuel(6, 7, 8))
FAR_HAUL = Haul("far", "dump", 4, 900, 700, Fuel(45, 50, 55), Fuel(14, 16, 18))


def test_owning_a_truck_by_hand():
    # (1,000,000 - 6 x 10,000 - 440,000) / 20,000 h = 25. Interest: 11 / 20 of 1,000,000 x 10% / 2,000 h = 27.5
    prices = Prices(truck_price=1_000_000, tyre_price=10_000, truck_resale=440_000, truck_life_h=20_000, hours_a_year=2000, interest_percent=10)
    assert prices.owning_per_h == pytest.approx(52.5)


def test_a_shift_by_hand():
    prices = Prices(fuel_per_l=2, driver_per_h=50, tyre_price=1000, tyre_life_h=600, repairs_per_h=20, truck_price=0, truck_resale=0, shovel_per_h=300)
    # 5 trucks owned, 4 with a driver, 8 h of which 75% is worked: 24 truck hours. Two shovels.
    cost = shift_cost(prices, Shift(8, utilisation_percent=75), 5, 4, 2, Fuel(90, 100, 110), 1000, 400)
    middle = {name: part.middle for name, part in cost.parts.items()}
    assert middle == pytest.approx({"fuel": 200, "drivers": 1600, "tyres": 240, "repairs": 480, "owning": 0, "shovels": 4800})
    assert cost.total.middle == pytest.approx(7320) and cost.total.high - cost.total.low == pytest.approx(40)
    assert cost.per_tonne().middle == pytest.approx(7.32) and cost.per_ore_tonne.middle == pytest.approx(18.3)
    assert shift_cost(prices, Shift(), 1, 1, 1, Fuel(0, 0, 0), 0, 0).per_tonne() is None


def test_the_repair_range_is_what_is_left_of_the_memos_total():
    prices, memo, repairs = Prices(), DATA["memo"], DATA["repairs_per_h"]
    sales_tax = 0.05 * prices.truck_price / prices.truck_life_h
    left = memo["truck_total_per_h"] / 1.15 - prices.owning_per_h - prices.driver_per_h - sales_tax
    fuel = {name: 2.82 * gallons for name, gallons in repairs["medium_fuel_gal_per_h"].items()}
    assert left - fuel["777G"] - prices.tyres_per_h.high == pytest.approx(repairs["low"], abs=0.5)
    assert left - fuel["777-07"] - prices.tyres_per_h.low == pytest.approx(repairs["high"], abs=0.5)
    assert memo["loader_total_per_h"] / 1.15 == pytest.approx(prices.shovel_per_h, abs=0.5)
    assert 2.82 / 3.785411784 == pytest.approx(prices.fuel_per_l, abs=0.0005)


@pytest.mark.parametrize("wrong", [{"driver_per_h": -1}, {"tyre_life_h": 0}, {"hours_a_year": 9000}, {"truck_resale": 2e9}, {"truck_resale": 1_905_001}])
def test_wrong_prices(wrong):
    with pytest.raises(PlanError):
        Prices(**wrong)


def test_owned_trucks():
    assert [owned(n, 85) for n in (1, 10, 17)] == [2, 12, 20]
    for percent in (50, 85, 99, 100):
        for n in range(1, 40):
            assert Shift(availability_percent=percent).working(owned(n, percent)) == n


def one(trucks, prices, shift=Shift()):
    result = run(TRUCK, [replace(NEAR_HAUL, trucks=trucks)], LOAD, shift)
    return shift_cost(prices, shift, trucks, trucks, 1, result.fuel, result.tonnes, result.tonnes).per_tonne().middle


@pytest.mark.parametrize("shovel", [0, 480, 3000])
def test_one_shovel_matches_trying_every_number(shovel):
    prices = Prices(shovel_per_h=shovel)
    found = cheapest(TRUCK, [NEAR_HAUL], LOAD, Shift(), prices, [False], [None], 1)
    every = {n: one(n, prices) for n in range(1, 13)}
    assert found.best.per_tonne == pytest.approx(min(every.values()), rel=0.002)
    assert found.now.per_tonne == pytest.approx(every[4])


def test_a_dearer_shovel_needs_more_trucks():
    best = [cheapest(TRUCK, [NEAR_HAUL], LOAD, Shift(), Prices(shovel_per_h=s), [False], [None], 1).best.trucks[0] for s in (0, 480, 3000)]
    assert best == sorted(best) and best[0] < best[-1]


def test_the_target_gets_the_fewest_trucks_that_move_it():
    moved = {n: run(TRUCK, [replace(NEAR_HAUL, trucks=n)], LOAD, Shift()).tonnes for n in range(1, 8)}
    ask = lambda target: cheapest(TRUCK, [NEAR_HAUL], LOAD, Shift(), Prices(), [False], [None], 1, target)
    assert ask(moved[3]).best.trucks == (3,)
    assert ask(moved[3] + 1).best.trucks == (4,)
    nothing = ask(1e6)
    assert nothing.best is None and nothing.most_t < 1e6
    with pytest.raises(PlanError):
        ask(-5)


def test_every_fleet_keeps_the_mix_and_every_shovel():
    found = cheapest(TRUCK, [NEAR_HAUL, FAR_HAUL], LOAD, Shift(availability_percent=80), Prices(), [False, True], lucks(LOAD, 6, 1), 1)
    share = lambda o: o.ratio / (1 + o.ratio)
    for row in found.rows:
        assert min(row.working) >= 1
        assert share(row) == pytest.approx(share(found.now), abs=NEAR + 0.03)  # with room for luck
        assert row.trucks == tuple(owned(n, 80) for n in row.working)
    assert found.best.per_tonne <= found.now.per_tonne * 1.005
    assert found.close[0] <= sum(found.best.trucks) <= found.close[1]
