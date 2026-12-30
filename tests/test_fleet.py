"""The shift simulation, against sums done by hand and a slower simulator that ticks every second."""

import random
from dataclasses import replace

import pytest

from harp.compare import PlanError, prepare
from harp.fleet import Crusher, Haul, Shift, plan_hauls, run, simulate, try_trucks, with_crushers
from harp.fuel import Fuel, fuel_used
from harp.loader import load_map
from harp.loading import Loading, load_truck_with
from harp.truck import load_truck

TRUCK = load_truck()


def timed(load_seconds=100, to_load=0, to_dump=0, dump=50):
    return load_truck_with(TRUCK, Loading(load_seconds=load_seconds, to_load_seconds=to_load, to_dump_seconds=to_dump,
                                          dump_seconds=dump))


LOAD = timed()  # 100 s at the shovel, 50 s at the dump
HAUL = Haul("s", "d", 1, 300, 150, Fuel(1, 2, 3), Fuel(1, 1, 1))  # so a round trip is 600 s


def hour(haul=HAUL, load=LOAD, **shift):
    return run(TRUCK, [haul], load, Shift(hours=1, **shift))


def test_one_truck_by_hand():
    # A round trip is 600 s and dumping ends after 450 s: 450, 1050 ... 3450. That is 6 in an hour.
    h = hour().hauls[0]
    assert h.trips == 6 and h.tonnes == pytest.approx(6 * LOAD.payload_t)
    assert h.solid_m3 == pytest.approx(h.tonnes / 2.67, rel=0.001)
    assert h.match_factor == pytest.approx(1 / 6) and h.balanced_trucks == pytest.approx(6)
    assert h.shovel_busy_percent == pytest.approx(100 / 6)
    assert h.waiting_percent == 0


def test_two_trucks_queue_once():
    visits = simulate([replace(HAUL, trucks=2)], LOAD, 1000)
    assert [(v.truck, v.at_shovel, v.arrive, v.start, v.leave) for v in visits] == [
        (0, True, 0, 0, 100), (1, True, 0, 100, 200),
        (0, False, 400, 400, 450), (1, False, 500, 500, 550),
        (0, True, 600, 600, 700), (1, True, 700, 700, 800)]


def test_match_factor_of_one_keeps_the_shovel_busy_without_new_queues():
    h = hour(replace(HAUL, trucks=6)).hauls[0]
    assert h.match_factor == pytest.approx(1) and h.shovel_busy_percent == pytest.approx(100)
    # Only the queue at the start: 100 + 200 + 300 + 400 + 500 s.
    assert h.waiting_percent == pytest.approx(100 * 1500 / (6 * 3600))


def test_more_trucks_stop_helping():
    # The shovel is never idle, so dumping ends every 100 s from 450 s: 32 by the end of the hour.
    assert [hour(replace(HAUL, trucks=n)).trips for n in (7, 12, 30)] == [32, 32, 32]


def test_a_slow_shared_dump_holds_two_shovels_back_and_a_second_spot_helps():
    hauls = [replace(HAUL, trucks=6), replace(HAUL, shovel="t", trucks=6)]
    load = timed(dump=200)
    one, two = (run(TRUCK, hauls, load, Shift(hours=1, spots={"d": n})) for n in (1, 2))
    # Dumping starts at 400 s, then one truck each 200 s for each spot.
    assert (one.trips, two.trips) == (16, 32)
    assert one.dump_busy_percent["d"] == pytest.approx(100 * 3200 / 3600)


def test_fuel_by_hand():
    # Six trips in the hour. It drives loaded 6 x 300 s and empty 5 x 150 s and then the full sixth.
    h = hour().hauls[0]
    assert h.fuel.middle == pytest.approx(6 * 2 + 6 * 1 + fuel_used(TRUCK, 3600 - 6 * 450, 0).middle)
    # Stopped at 250 s: half way along the loaded road, after 100 s of loading.
    half = run(TRUCK, [HAUL], LOAD, Shift(hours=250 / 3600)).hauls[0]
    assert half.fuel.middle == pytest.approx(2 / 2 + fuel_used(TRUCK, 100, 0).middle)
    assert half.trips == 0


def test_availability_takes_trucks_and_utilisation_takes_time():
    assert [Shift(availability_percent=p).working(20) for p in (100, 85, 84.9)] == [20, 17, 16]
    assert Shift(hours=8, utilisation_percent=75).seconds == 6 * 3600
    assert hour(utilisation_percent=50).trips == run(TRUCK, [HAUL], LOAD, Shift(hours=0.5)).trips == 3


def crusher_for(load_seconds, loads):
    """Crushes one load in some seconds. Its hopper holds this many loads."""
    return Crusher(LOAD.payload_t * 3600 / load_seconds, LOAD.payload_t * loads)


def test_a_full_hopper_makes_trucks_wait_by_hand():
    # Three trucks reach the dump at 400, 500 and 600 s. Crushing a load takes 300 s and the hopper holds one.
    # Loads land at 400, 700 (when the first is gone) and 1000 s.
    shift = Shift(hours=1100 / 3600, crushers={"d": crusher_for(300, 1)})
    result = run(TRUCK, [replace(HAUL, trucks=3)], LOAD, shift)
    dumps = [v for v in result.visits if not v.at_shovel]
    assert [v.start for v in dumps][:3] == pytest.approx([400, 700, 1000])
    # It worked from 400 s to the end: 700 s, which is 2 1/3 loads. Three were tipped.
    crusher = result.crushers["d"]
    assert crusher.crushed_t == pytest.approx(LOAD.payload_t * 7 / 3)
    assert crusher.left_t == pytest.approx(LOAD.payload_t * 2 / 3)
    assert crusher.busy_percent == pytest.approx(100 * 700 / 1100)
    assert crusher.crushed_t + crusher.left_t == pytest.approx(result.tonnes)


def test_backing_in_can_start_before_there_is_room():
    # The same trucks, but 20 s of backing in. They tip at 420, 720 and 1020 s, so they start 20 s earlier.
    visits = simulate([replace(HAUL, trucks=3)], timed(to_dump=20), 1100, crushers={"d": crusher_for(300, 1)})
    assert [v.start for v in visits if not v.at_shovel][:3] == pytest.approx([400, 700, 1000])


def test_a_slow_crusher_limits_the_shift_and_a_fast_one_changes_nothing():
    hauls = [replace(HAUL, trucks=12)]
    free = run(TRUCK, hauls, LOAD, Shift(hours=1))
    slow, fast = (run(TRUCK, hauls, LOAD, Shift(hours=1, crushers={"d": crusher_for(s, 2)})) for s in (200, 10))
    assert fast.trips == free.trips == 32 and fast.visits == free.visits
    # Once the hopper is full, one load lands every 200 s. It works from 400 s to the end.
    landed = [v.start for v in slow.visits if not v.at_shovel]
    assert landed[-1] - landed[-2] == pytest.approx(200)
    assert slow.tonnes < free.tonnes and slow.crushers["d"].busy_percent == pytest.approx(100 * 3200 / 3600)


def every_second(hauls, at_shovel, at_dump, seconds, spots, hopper=None, to_dump=0):
    """Slow and simple: look at every truck, every second. Returns when each truck left each place.

    hopper: seconds to crush a load and the loads it holds, for the crusher "d".
    """
    level, landing = 0, []  # rock in the hopper, in seconds of crushing, and when loads will land

    def fits(now):
        ahead = level
        for t in range(now, now + to_dump):  # play the hopper forward to the moment this truck would tip
            ahead = max(0, ahead + hopper[0] * landing.count(t) - 1)
        return ahead + hopper[0] * (1 + landing.count(now + to_dump)) <= hopper[0] * hopper[1]
    trucks = [{"haul": h, "at": h.shovel, "arrive": 0, "left": None} for h in hauls for _ in range(h.trucks)]
    working, left = {}, []
    for now in range(seconds):
        if now and hopper:
            level = max(0, level + hopper[0] * landing.count(now - 1) - 1)
        for number, t in enumerate(trucks):
            if t["left"] == now:
                loading = t["at"] == t["haul"].shovel
                left.append((number, loading, now))
                working[t["at"]] -= 1
                t["at"], drive = (t["haul"].dump, t["haul"].loaded_seconds) if loading else (t["haul"].shovel, t["haul"].empty_seconds)
                t["arrive"], t["left"] = now + drive, None
        for number, t in sorted(enumerate(trucks), key=lambda x: (x[1]["arrive"], x[0])):
            place = t["at"]
            if t["left"] is None and t["arrive"] <= now and working.get(place, 0) < spots.get(place, 1):
                if hopper and place == "d":
                    if not fits(now):
                        continue
                    landing.append(now + to_dump)
                working[place] = working.get(place, 0) + 1
                t["left"] = now + (at_shovel if place == t["haul"].shovel else at_dump)
    return left


@pytest.mark.parametrize("seed", range(60))
def test_matches_a_simulator_that_ticks_every_second(seed):
    pick = random.Random(seed)
    hauls = [Haul(f"s{i}", pick.choice(["d", "e"]), pick.randint(1, 9), pick.randint(60, 500), pick.randint(60, 400))
             for i in range(pick.randint(1, 3))]
    spots = {"d": pick.randint(1, 3)}
    load = timed(load_seconds=pick.randint(20, 150), to_load=pick.randint(0, 30), dump=pick.randint(20, 120))
    slow = every_second(hauls, load.to_load_seconds + load.load_seconds, load.dump_seconds, 3000, spots)
    fast = [(v.truck, v.at_shovel, v.leave) for v in simulate(hauls, load, 3000, spots) if v.leave < 3000]
    assert sorted(fast) == sorted(slow) and slow


class WholeSeconds(Crusher):
    """Without rounding errors, so that both simulators see the same ties."""
    def seconds_for(self, tonnes):
        return round(super().seconds_for(tonnes))


@pytest.mark.parametrize("seed", range(60))
def test_a_hopper_matches_the_simulator_that_ticks_every_second(seed):
    pick = random.Random(1000 + seed)
    hauls = [Haul(f"s{i}", pick.choice(["d", "d", "e"]), pick.randint(2, 9), pick.randint(60, 300), pick.randint(60, 300))
             for i in range(pick.randint(1, 3))]
    spots, to_dump, crush, loads = {"d": pick.randint(1, 3)}, pick.randint(0, 25), pick.randint(20, 200), pick.randint(1, 4)
    load = timed(load_seconds=pick.randint(20, 100), to_dump=to_dump, dump=pick.randint(20, 80))
    slow = every_second(hauls, load.load_seconds, to_dump + load.dump_seconds, 3000, spots, (crush, loads), to_dump)
    crusher = WholeSeconds(LOAD.payload_t * 3600 / crush, LOAD.payload_t * loads)
    fast = [(v.truck, v.at_shovel, v.leave) for v in simulate(hauls, load, 3000, spots, {"d": crusher}) if v.leave < 3000]
    assert sorted(fast) == sorted(slow) and slow


def test_trying_other_numbers_leaves_the_other_shovels_alone():
    hauls = [replace(HAUL, trucks=3), replace(HAUL, shovel="t", dump="e", trucks=2)]
    rows = try_trucks(TRUCK, hauls, LOAD, Shift(hours=1), 0)
    assert 3 in [row.trucks for row in rows]
    for row in rows:
        alone = run(TRUCK, [replace(hauls[0], trucks=row.trucks), hauls[1]], LOAD, Shift(hours=1))
        assert row.tonnes == pytest.approx(alone.tonnes) and row.shovel_busy_percent == pytest.approx(alone.hauls[0].shovel_busy_percent)
    tonnes = [row.tonnes for row in rows]
    assert tonnes == sorted(tonnes)


@pytest.fixture(scope="module")
def trips():
    network = load_map("examples/small_mine_roads.csv", "examples/small_mine_places.csv")
    return [prepare(network, TRUCK, load) for load in ("loaded", "empty")]


def test_hauls_use_the_fastest_round_trip(trips):
    haul, = plan_hauls(*trips, [("shovel 1", "crusher", 10)], Shift(availability_percent=85))
    places = trips[0].network.places
    a, b = places["shovel 1"].junction, places["crusher"].junction
    assert haul.trucks == 8
    assert haul.loaded_seconds == trips[0].fastest(a, b).seconds and haul.empty_seconds == trips[1].fastest(b, a).seconds


def test_only_crushers_get_a_limit(trips):
    network = trips[0].network
    hauls = plan_hauls(*trips, [("shovel 1", "crusher", 1)], Shift())
    assert with_crushers(Shift(), network, hauls).crushers == {"crusher": Crusher()}
    waste = plan_hauls(*trips, [("shovel 1", "waste dump", 1)], Shift())
    assert with_crushers(Shift(), network, waste).crushers == {}
    with pytest.raises(PlanError, match="No trucks dump at a crusher"):
        with_crushers(Shift(), network, waste, {"waste dump": (None, None)})


def test_a_limit_comes_from_the_user_then_the_map_then_the_normal_value(trips):
    network = trips[0].network
    hauls = plan_hauls(*trips, [("shovel 1", "crusher", 1)], Shift())
    find = lambda asked, own: with_crushers(Shift(), replace(network, places={
        **network.places, "crusher": replace(network.places["crusher"], crusher_t_per_h=own)}), hauls, asked).crushers["crusher"]
    assert find({"crusher": (500, None)}, 900) == Crusher(500, 145)
    assert find({"crusher": (None, 200)}, 900) == Crusher(900, 200)
    assert find(None, None) == Crusher(2354, 145)


@pytest.mark.parametrize("limits", [(0, 100), (100, 0), (float("nan"), 100), (100, 1e9)])
def test_impossible_crushers_are_refused(limits):
    with pytest.raises(PlanError, match="must be from 1"):
        Crusher(*limits)


def test_a_hopper_smaller_than_a_truckload_is_refused():
    with pytest.raises(PlanError, match="less than one truckload"):
        simulate([HAUL], LOAD, 1000, crushers={"d": Crusher(1000, 50)})


@pytest.mark.parametrize("wanted, shift, message", [
    ([], {}, "at least 1 shovel"),
    ([("crusher", "waste dump", 2)], {}, "'crusher' is not a shovel"),
    ([("shovel 1", "shovel 1", 2)], {}, "not a crusher or a dump"),
    ([("shovel 1", "crusher", 2), ("shovel 1", "waste dump", 2)], {}, "listed twice"),
    ([("shovel 1", "crusher", 0)], {}, "from 1 to 100"),
    ([("shovel 1", "crusher", 1)], {"availability_percent": 90}, "no whole truck"),
    ([("shovel 1", "crusher", 1)], {"spots": {"waste dump": 2}}, "No trucks dump at 'waste dump'"),
    ([("shovel 1", "crusher", 1)], {"hours": 25}, "at most 24"),
    ([("shovel 1", "crusher", 1)], {"utilisation_percent": float("nan")}, "Utilisation"),
    ([("shovel 1", "crusher", 1)], {"spots": {"crusher": 0}}, "whole number from 1"),
])
def test_impossible_shifts_are_explained(trips, wanted, shift, message):
    with pytest.raises(PlanError) as error:
        plan_hauls(*trips, wanted, Shift(**shift))
    assert message in str(error.value)


def test_a_run_that_would_take_too_long_is_refused():
    with pytest.raises(PlanError, match="too short"):
        simulate([HAUL], timed(load_seconds=1), 86_400)
