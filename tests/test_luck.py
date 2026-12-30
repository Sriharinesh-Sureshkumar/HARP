"""Random differences between trips, checked against the measured figures, sums by hand and safety rules."""

import random
from dataclasses import replace

import pytest

from harp import luck as lucky
from harp.blast import Closure, Drive
from harp.compare import PlanError
from harp.fleet import Crusher, Haul, Shift, lucks, run, run_many, simulate, summary, try_trucks
from harp.fuel import Fuel, fuel_used
from harp.loading import Loading, load_truck_with
from harp.luck import DATA, Chance, Luck
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading(load_seconds=100, to_load_seconds=20, to_dump_seconds=10, dump_seconds=50))
HAUL = Haul("s", "d", 4, 300, 150, Fuel(1, 2, 3), Fuel(1, 1, 1))
END = 8 * 3600


class Fixed:
    """Luck that is written by hand: {visit number: Chance}, the same for every truck."""
    def __init__(self, chances):
        self.chances = chances

    def at(self, shovel, truck, number):
        return self.chances.get(number, Chance())


@pytest.mark.parametrize("name, shape, unit", [
    ("to_load", lucky.TO_LOAD, "average"), ("load", lucky.LOAD, "average"), ("to_dump", lucky.TO_DUMP, "average"),
    ("dump", lucky.DUMP, "average"), ("drive", lucky.DRIVE, "least")])
def test_random_times_keep_the_measured_smallest_average_and_largest(name, shape, unit):
    measured = DATA["seconds"][name]
    least, most, common = shape
    assert least < common < most  # so it is a real triangle
    pick = random.Random(1)
    drawn = [pick.triangular(*shape) * measured[unit] for _ in range(100_000)]
    assert min(drawn) >= measured["least"] - 1e-9 and max(drawn) <= measured["most"] + 1e-9
    assert sum(drawn) / len(drawn) == pytest.approx(measured["average"], rel=0.005)


def test_one_truck_by_hand():
    # In place twice as slow (40 s), loading 1.2 times (120 s), driving 1.1 times (330 s), 5% more rock.
    # Then in place in 5 s, dumping in 40 s and back in 300 s.
    haul = replace(HAUL, trucks=1)
    chances = Fixed({0: Chance(2, 1.2, 1.1, 1.05), 1: Chance(0.5, 0.8, 2)})
    first, second, third = simulate([haul], LOAD, 840, luck=chances)
    assert (first.ready, first.leave, first.drive) == pytest.approx((40, 160, 330))
    assert (second.arrive, second.ready, second.leave) == pytest.approx((490, 495, 535))
    assert third.arrive == pytest.approx(835)
    assert first.tonnes == second.tonnes == pytest.approx(1.05 * LOAD.payload_t)
    result = run(TRUCK, [haul], LOAD, Shift(hours=835 / 3600), chances).hauls[0]
    assert result.tonnes == pytest.approx(1.05 * LOAD.payload_t)
    # A slow truck does the same work, and idles for the extra time.
    assert result.fuel.middle == pytest.approx(2 + 1 + fuel_used(TRUCK, 835 - 300 - 150, 0).middle)


def test_uneven_loads_in_a_hopper_by_hand():
    # Loads of 1.05 and then 1 truckload land at 430 and 1,060 s. Crushing one full load takes 300 s.
    crusher = Crusher(LOAD.payload_t * 12, LOAD.payload_t * 2)
    result = run(TRUCK, [replace(HAUL, trucks=1)], LOAD, Shift(hours=1100 / 3600, crushers={"d": crusher}), Fixed({0: Chance(payload=1.05)}))
    assert [v.ready for v in result.visits if not v.at_shovel] == pytest.approx([430, 1060])
    # 1.05 loads take 315 s, and 40 s are left for the second one, which has not finished dumping by the end.
    assert result.crushers["d"].crushed_t == pytest.approx(1.05 * LOAD.payload_t)


def test_a_hopper_is_never_overfilled():
    crusher = Crusher(900, 160)
    hauls = [Haul("s", "d", 9, 200, 100), Haul("t", "d", 9, 250, 100)]
    for luck in lucks(LOAD, 10, 1):
        landed = sorted((v.ready, v.tonnes) for v in simulate(hauls, LOAD, END, {"d": 2}, {"d": crusher}, luck=luck) if not v.at_shovel)
        level = last = 0
        for time, tonnes in landed:
            level = max(0, level - (time - last) * 900 / 3600) + tonnes
            last = time
            assert level <= 160 + 1e-6


def test_the_same_seed_gives_the_same_shift_and_another_does_not():
    one, same, other = (simulate([HAUL], LOAD, END, luck=Luck(seed, LOAD.passes)) for seed in (1, 1, 2))
    assert one == same != other


def test_a_trucks_luck_does_not_depend_on_the_other_trucks():
    few, many = (simulate([replace(HAUL, trucks=n)], LOAD, END, luck=Luck(5, LOAD.passes)) for n in (2, 9))
    drives = lambda visits: [(v.drive, v.tonnes) for v in visits if v.truck == 1]
    assert drives(many) == drives(few)[:len(drives(many))]


def test_no_drive_is_faster_than_the_safe_plan():
    for luck in lucks(LOAD, 5, 3):
        for v in simulate([HAUL], LOAD, END, luck=luck):
            assert v.drive >= (300 if v.at_shovel else 150)
            assert v.arrive <= v.start <= v.ready <= v.leave == v.go


@pytest.mark.parametrize("seed", range(30))
def test_nobody_is_inside_a_blast_area_however_slow_they_are(seed):
    pick = random.Random(seed)
    hauls = [Haul(f"s{i}", "d", pick.randint(1, 6), pick.randint(150, 500), pick.randint(100, 400)) for i in range(3)]
    stretch = lambda whole: (lambda start: Drive(((start, start + pick.randint(10, 60)),)))(pick.randint(1, whole - 70))
    closure = Closure(2000, 4000, tuple((stretch(h.loaded_seconds), stretch(h.empty_seconds)) for h in hauls))
    visits = simulate(hauls, LOAD, 9000, closure=closure, luck=Luck(seed, LOAD.passes))
    for v in visits:
        haul, way = hauls[v.haul], closure.drives[v.haul][0 if v.at_shovel else 1]
        slow = v.drive / (haul.loaded_seconds if v.at_shovel else haul.empty_seconds)
        (start, end), = way.inside
        assert v.go + start * slow >= 4000 - 1e-6 or v.go + end * slow <= 2000 + 1e-6
    assert any(v.arrive > 4000 for v in visits)


def test_a_summary_by_hand():
    class Result:
        def __init__(self, tonnes):
            self.tonnes = tonnes
    seen = summary([Result(t) for t in (50, 10, 20, 30, 40, 60, 70, 80, 90, 100, 110)])
    assert (seen.mean, seen.low, seen.high) == (60, 20, 100)
    assert (seen.lowest, seen.typical, seen.highest) == (1, 5, 10)


def test_random_shifts_move_less_than_the_plan_and_differ():
    planned = run(TRUCK, [HAUL], LOAD, Shift()).tonnes
    tonnes = [r.tonnes for r in run_many(TRUCK, [HAUL], LOAD, Shift(), lucks(LOAD, 10, 1))]
    assert max(tonnes) < planned and len(set(tonnes)) > 1


def test_zero_random_shifts_is_the_plan():
    result, = run_many(TRUCK, [HAUL], LOAD, Shift(), lucks(LOAD, 0, 1))
    assert result == run(TRUCK, [HAUL], LOAD, Shift())


def test_other_truck_numbers_are_averages_over_the_same_shifts():
    chances = lucks(LOAD, 4, 1)
    row = next(row for row in try_trucks(TRUCK, [HAUL], LOAD, Shift(hours=2), 0, chances) if row.trucks == 4)
    assert row.tonnes == pytest.approx(summary(run_many(TRUCK, [HAUL], LOAD, Shift(hours=2), chances)).mean)


@pytest.mark.parametrize("shifts", [-1, 101, 1.5])
def test_impossible_numbers_of_shifts_are_refused(shifts):
    with pytest.raises(PlanError, match="whole number from 0 to 100"):
        lucks(LOAD, shifts, 1)


def test_a_hopper_must_hold_the_fullest_load():
    with pytest.raises(PlanError, match="less than one truckload of up to"):
        simulate([HAUL], LOAD, 1000, crushers={"d": Crusher(1000, LOAD.payload_t * 1.01)}, luck=Luck(1, 4))
