"""A planned blast: nobody inside the closed ground, checked by hand and by looking at every second."""

import random

import pytest

from harp.blast import Blast, Closure, Drive, close_for, drive_through
from harp.compare import PlanError
from harp.fleet import Haul, Shift, play, run, simulate, try_trucks
from harp.loading import Loading, load_truck_with
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading(load_seconds=100, to_load_seconds=0, to_dump_seconds=0, dump_seconds=50))
OPEN = Drive()


def straight(metres, seconds, pieces=100, start=0):
    """A road along x at a steady speed. A minus sign for metres drives back."""
    return [(start + metres * n / pieces, 0, 0, abs(metres) * n / pieces, seconds * n / pieces, 0) for n in range(pieces + 1)]


def test_the_part_of_a_drive_inside_the_circle_by_hand():
    # 1,000 m in 100 s. The circle covers 470 to 530 m, and 30 m more each side: 440 to 560 m.
    way = drive_through(Blast(500, 0, 60, clear_m=30), straight(1000, 100))
    (start, end), = way.inside
    assert 43 <= start <= 44 and 56 <= end <= 57
    assert not way.from_inside and not way.to_inside
    assert way.queue_room_m == pytest.approx(430)


def test_a_circle_beside_the_road_that_does_not_reach_it_closes_nothing():
    assert drive_through(Blast(500, 100, 60, clear_m=60), straight(1000, 100)).inside == ()
    assert drive_through(Blast(500, 100, 60, clear_m=80), straight(1000, 100)).inside != ()


def test_a_circle_between_two_far_apart_points_is_found():
    assert drive_through(Blast(500, 0, 60, clear_m=1), straight(1000, 100, pieces=1)).inside == ((0, 100),)


def test_a_truck_waits_at_its_stop_by_hand():
    # Loading ends at 100 s. The drive is inside from 40 to 60 s after it starts. Closed from 150 to 1,000 s.
    # Leaving at 100 s would be inside from 140 to 160 s, so it leaves at 960 s and gets there as the area opens.
    haul = Haul("s", "d", 1, 300, 150)
    closure = Closure(150, 1000, ((Drive(((40, 60),)), OPEN),))
    first, second = simulate([haul], LOAD, 1300, closure=closure)
    assert (first.leave, first.go, second.arrive) == (100, 960, 1260)
    # A blast that closes the road at 160 s lets it through.
    assert simulate([haul], LOAD, 1300, closure=Closure(160, 1000, closure.drives))[0].go == 100


def test_a_waiting_truck_gives_its_place_to_the_next_one():
    closure = Closure(150, 1000, ((Drive(((0, 200),)), OPEN),))
    visits = simulate([Haul("s", "d", 3, 300, 150)], LOAD, 900, closure=closure)
    assert [(v.start, v.leave, v.go) for v in visits] == [(0, 100, 1000), (100, 200, 1020), (200, 300, 1040)]  # 20 s apart


def test_a_truck_is_not_sent_into_an_area_it_cannot_leave_in_time_by_hand():
    # The shovel is inside: the last 50 s of the empty drive and the first 50 s of the loaded one.
    # One truck: loaded at 100, at the dump at 400, leaves it at 450, back at 600, loaded at 700, out by 750.
    haul = Haul("s", "d", 1, 300, 150)
    drives = ((Drive(((0, 50),), from_inside=True), Drive(((100, 150),), to_inside=True)),)
    assert simulate([haul], LOAD, 2000, closure=Closure(750, 1500, drives))[1].go == 450
    # Closing one second earlier would catch it, so it stays at the dump and arrives as the area opens.
    late = simulate([haul], LOAD, 2000, closure=Closure(749, 1500, drives))
    assert late[1].go == 1400 and late[2].arrive == 1550  # it drives in from 1,500 s


def test_a_truck_that_starts_inside_and_cannot_leave_is_refused():
    drives = ((Drive(((0, 50),), from_inside=True), Drive(((100, 150),), to_inside=True)),)
    with pytest.raises(PlanError, match="starts the shift at 's'"):
        simulate([Haul("s", "d", 5, 300, 150)], LOAD, 3000, closure=Closure(500, 1500, drives))


def test_a_queue_never_reaches_into_the_area():
    # 6 trucks queue at a slow dump, and the road is closed from 20 m behind it: room for one waiting truck.
    haul = Haul("s", "d", 6, 300, 150)
    slow = load_truck_with(TRUCK, Loading(load_seconds=20, to_load_seconds=0, to_dump_seconds=0, dump_seconds=200))
    drives = ((Drive(((100, 280),), queue_room_m=20), Drive(((20, 100),))),)
    closure = Closure(1500, 3000, drives)
    seen = [v for v in simulate([haul], slow, 4000, closure=closure) if not v.at_shovel]
    waiting = [sum(v.arrive <= t < v.start for v in seen) for t in range(1500, 3000)]
    assert max(waiting) <= 1
    free = [v for v in simulate([haul], slow, 4000) if not v.at_shovel]
    assert max(sum(v.arrive <= t < v.start for v in free) for t in range(1500, 3000)) > 1


def random_case(pick, inside):
    """Hauls on straight roads that meet at one dump. The circle is somewhere on the first road."""
    hauls, routes = [], []
    for i in range(pick.randint(1, 3)):
        there, back, long = pick.randint(100, 500), pick.randint(80, 400), pick.randint(600, 2500)
        hauls.append(Haul(f"s{i}", "d", pick.randint(1, 7), there, back))
        turn = (1, 0) if i == 0 else (0, 1) if i == 1 else (0, -1)
        routes.append(tuple([(p[0] * turn[0], p[0] * turn[1], *p[2:]) for p in line]
                            for line in (straight(-long, there, start=long), straight(long, back))))
    length = routes[0][0][0][0]
    at = {"shovel": length, "dump": 0, "road": length * pick.uniform(0.3, 0.7)}[inside]
    blast = Blast(at, 0, pick.randint(60, 110), clear_m=pick.randint(20, 150), close_before_min=pick.randint(5, 25),
                  reopen_after_min=pick.randint(5, 25))
    return hauls, routes, blast


@pytest.mark.parametrize("inside", ["shovel", "dump", "road"])
@pytest.mark.parametrize("seed", range(40))
def test_nobody_is_ever_inside_while_it_is_closed(seed, inside):
    pick = random.Random(seed)
    hauls, routes, blast = random_case(pick, inside)
    closure = close_for(blast, hauls, routes, 3 * 3600)
    visits = simulate(hauls, LOAD, 3 * 3600, {"d": pick.randint(1, 2)}, closure=closure)
    by_truck = {}
    for v in visits:
        by_truck.setdefault(v.truck, []).append(v)

    def where(points, since):
        """Straight from the route's own points, not from the code being tested."""
        for a, b in zip(points, points[1:]):
            if a[4] <= since <= b[4]:
                t = (since - a[4]) / (b[4] - a[4])
                return a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
        return points[-1][:2]
    for now in range(int(closure.closes) + 1, int(closure.opens)):
        for mine in by_truck.values():
            v = [v for v in mine if v.arrive <= now][-1]
            points = routes[v.haul][0 if v.at_shovel else 1]
            x, y = where(points, now - v.go) if now > v.go else points[0][:2]
            assert (x - blast.x) ** 2 + (y - blast.y) ** 2 > blast.clear_m ** 2, f"truck {v.truck} at {now} s"
    assert any(v.arrive > closure.opens for v in visits)  # work starts again


@pytest.mark.parametrize("seed", range(40))
def test_a_blast_on_the_road_matches_a_simulator_that_ticks_every_second(seed):
    pick = random.Random(500 + seed)
    hauls = [Haul(f"s{i}", pick.choice("de"), pick.randint(1, 6), pick.randint(100, 400), pick.randint(100, 400)) for i in range(3)]

    def stretch(whole):
        start = pick.randint(1, whole - 50)
        return Drive(((start, start + pick.randint(5, 40)),))
    drives = tuple((stretch(h.loaded_seconds), stretch(h.empty_seconds)) for h in hauls)
    closes = pick.randint(300, 1500)
    closure = Closure(closes, closes + pick.randint(100, 1200), drives)
    fast = sorted((v.truck, v.at_shovel, v.go) for v in simulate(hauls, LOAD, 3500, closure=closure) if v.go < 3500)

    trucks = [{"haul": i, "loading": True, "arrive": 0, "ready": None} for i, h in enumerate(hauls) for _ in range(h.trucks)]
    busy, slow, last = {}, [], {}
    for now in range(3500):
        for number, t in sorted(enumerate(trucks), key=lambda x: x[1]["ready"] or 0):
            haul = hauls[t["haul"]]
            place = haul.shovel if t["loading"] else haul.dump
            if t["ready"] == now:
                busy[place] = False
            if t["ready"] is not None and t["ready"] <= now:
                (start, end), = drives[t["haul"]][0 if t["loading"] else 1].inside
                in_line = t["ready"] == now or now >= last.get((t["haul"], t["loading"]), 0) + closure.apart_s
                if in_line and all(not closure.closes < now + s < closure.opens for s in range(start, end + 1)):
                    if t["ready"] < now:
                        last[t["haul"], t["loading"]] = now
                    slow.append((number, t["loading"], now))
                    t["arrive"] = now + (haul.loaded_seconds if t["loading"] else haul.empty_seconds)
                    t["loading"], t["ready"] = not t["loading"], None
        for number, t in sorted(enumerate(trucks), key=lambda x: (x[1]["arrive"], x[0])):
            haul = hauls[t["haul"]]
            place = haul.shovel if t["loading"] else haul.dump
            if t["ready"] is None and t["arrive"] <= now and not busy.get(place):
                busy[place], t["ready"] = True, now + (100 if t["loading"] else 50)
    assert fast == sorted(slow)


def test_results_count_the_waiting_and_lose_tonnes():
    haul = Haul("s", "d", 2, 300, 150)
    shift = Shift(hours=2)
    closure = Closure(1800, 5400, ((Drive(((100, 200),)), Drive(((50, 100),))),))
    before = run(TRUCK, [haul], LOAD, shift)
    after = run(TRUCK, [haul], LOAD, Shift(hours=2, closure=closure))
    assert (before.held_trucks, before.held_seconds) == (0, 0)
    assert after.held_trucks == 2 and after.held_seconds > 0
    assert after.trips < before.trips
    assert after.hauls[0].waiting_percent > before.hauls[0].waiting_percent


def test_other_truck_numbers_that_cannot_leave_in_time_are_left_out():
    drives = ((Drive(((0, 50),), from_inside=True), Drive(((100, 150),), to_inside=True)),)
    haul = Haul("s", "d", 2, 300, 150)
    rows = try_trucks(TRUCK, [haul], LOAD, Shift(hours=2, closure=Closure(400, 1500, drives)), 0)
    assert [row.trucks for row in rows][-1] < 6 and 2 in [row.trucks for row in rows]


def test_a_shift_without_a_blast_is_unchanged():
    haul = Haul("s", "d", 4, 300, 150)
    assert simulate([haul], LOAD, 5000) == play([haul], LOAD, 5000, {}, {}, None, set())
    assert all(v.go == v.leave for v in simulate([haul], LOAD, 5000))


@pytest.mark.parametrize("values, message", [
    ({"clear_m": 0}, "clearance distance"), ({"clear_m": 9000}, "clearance distance"), ({"close_before_min": 0}, "clear the area"),
    ({"reopen_after_min": 700}, "work restarts"), ({"minute": 10}, "at least 30 minutes"),
])
def test_impossible_blasts_are_refused(values, message):
    with pytest.raises(PlanError, match=message):
        Blast(**{"x": 0, "y": 0, "minute": 100, **values})


def test_a_blast_after_the_shift_or_over_both_ends_is_refused():
    haul, routes = Haul("s", "d", 1, 100, 100), [(straight(400, 100), straight(-400, 100, start=400))]
    with pytest.raises(PlanError, match="only 60 minutes are worked"):
        close_for(Blast(0, 0, 90), [haul], routes, 3600)
    with pytest.raises(PlanError, match="nowhere safe to wait"):
        close_for(Blast(200, 0, 60), [haul], routes, 3 * 3600)
