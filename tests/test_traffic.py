"""Trucks following each other: sums by hand, a simulator that moves in small steps, and the gap itself."""

import random
from bisect import bisect_right
from heapq import heappop, heappush

import pytest

from harp.blast import Closure, Drive as Inside, TRUCK_GAP_M
from harp.compare import PlanError, prepare
from harp.fleet import Shift, plan_hauls, run, simulate, without_traffic
from harp.loader import load_bingham, load_map
from harp.loading import Loading, load_truck_with
from harp.luck import Luck
from harp.traffic import Drive, Stretch, Traffic, join, simpler
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading())
STEP = 0.02


def road(name, pieces, speed=10, gap=50, metres=10):
    """A straight road at a steady speed."""
    xs = tuple(metres * n for n in range(pieces + 1))
    return Stretch(((name, True),), xs, tuple(x / speed for x in xs), (*(x + gap for x in xs[1:]), xs[-1] + gap))


def drive_all(starts):
    """starts: [(way, how slow, when)]. Plays them, and checks that time never runs backwards."""
    traffic = Traffic()
    drives = [Drive(way, slow, i, go) for i, (way, slow, go) in enumerate(starts)]
    events = [(d.go, d.truck) for d in drives]
    events.sort()
    now = 0
    while events:
        time, truck = heappop(events)
        assert time >= now - 1e-6
        now = time
        if len(drives[truck].passed) < len(drives[truck].way):
            for drive, end in traffic.enter(drives[truck], time):
                heappush(events, (end, drive.truck))
    traffic.check()
    return drives


def test_a_fast_truck_stays_behind_a_slow_one_by_hand():
    # 1,000 m at 10 m/s. The first takes twice as long: 200 s. The second starts 60 s later, when the first is at 300 m.
    way = (road("a", 100),)
    slow, fast = drive_all([(way, 2, 0), (way, 1, 60)])
    assert slow.end == 200
    # Alone it would end at 160 s. It may leave 440 m only when the first is at 500 m (100 s), so it is just held up
    # from there: it leaves x when the first is at x + 60. The first ends before the last 60 m, so it leaves 940 m at 200 s.
    assert fast.passed[0].at(94) == pytest.approx(200)
    assert fast.end == pytest.approx(206)
    assert fast.passed[0].at(44) == pytest.approx(104) and fast.passed[0].at(50) == pytest.approx(112)


def test_trucks_far_apart_do_not_disturb_each_other():
    way = (road("a", 100), road("b", 50))
    assert [d.end for d in drive_all([(way, 1, 0), (way, 1, 7), (way, 1.3, 30)])] == pytest.approx([150, 157, 225])


def test_the_first_at_a_junction_goes_first_by_hand():
    # Both reach road c after 100 m. The second gets there 1 s later and waits until the first is 60 m past it: 6 s.
    a, b, c = road("a", 10), road("b", 10), road("c", 50)
    first, second = drive_all([((a, c), 1, 0), ((b, c), 1, 1)])
    assert first.end == 60
    assert second.passed[1].at(0) == pytest.approx(16) and second.end == pytest.approx(66)
    assert second.passed[0].end == pytest.approx(11)  # it stands at the end of its own road from 11 to 16 s


def test_a_truck_that_turns_off_is_no_longer_in_the_way():
    a, b, c = road("a", 20), road("b", 100), road("c", 100)
    _, second = drive_all([((a, b), 5, 0), ((a, c), 1, 90)])
    assert second.end == pytest.approx(210)  # alone: 90 + 120


@pytest.mark.parametrize("seed", range(80))
def test_matches_a_simulator_that_moves_in_small_steps(seed):
    pick = random.Random(seed)
    r = {name: road(name, pick.randint(4, 40), pick.choice([5, 8, 12]), pick.choice([23.7, 61.3, 108.9])) for name in "abcdef"}
    ways = [tuple(r[name] for name in names) for names in ("abc", "dbc", "dbe", "afc", "bc")]
    starts = [(pick.choice(ways), pick.uniform(1, 1.6), pick.uniform(0, 400)) for _ in range(14)]
    fast = drive_all(starts)

    step, order = STEP, {}
    trucks = [{"way": w, "slow": s, "go": g, "k": -1, "i": 0, "from": g, "left": False, "end": None} for w, s, g in starts]

    def spot(t, now):
        """(stretch of its way, metres on it)."""
        xs, s = t["way"][t["k"]].metres, t["way"][t["k"]].seconds
        if not t["left"]:
            return t["k"], xs[t["i"]]
        share = min(1, (now - t["from"]) / ((s[t["i"] + 1] - s[t["i"]]) * t["slow"]))
        return t["k"], xs[t["i"]] + share * (xs[t["i"] + 1] - xs[t["i"]])

    def clear(t, now, metres):
        ahead, number = t["ahead"]
        if ahead is None or ahead["end"] is not None:
            return True
        mine, (k, x) = t["k"], spot(ahead, now)
        while number < k:
            if metres < ahead["way"][number].length:
                return True
            if number + 1 == k and x == 0 and not ahead["left"]:
                return False  # it still stands at the end of that road, giving way
            if mine + 1 == len(t["way"]) or t["way"][mine + 1].road != ahead["way"][number + 1].road:
                return True
            metres, number, mine = metres - ahead["way"][number].length, number + 1, mine + 1
        return x >= metres
    for tick in range(int(2000 / STEP)):
        now = tick * step
        for t in sorted(trucks, key=lambda t: t["from"]):
            if t["end"] is not None or now < t["go"]:
                continue
            if t["left"]:
                s = t["way"][t["k"]].seconds
                arrives = t["from"] + (s[t["i"] + 1] - s[t["i"]]) * t["slow"]
                if now < arrives:
                    continue
                t["i"], t["left"], t["from"] = t["i"] + 1, False, arrives
            if t["k"] < 0 or t["i"] == len(t["way"][t["k"]].metres) - 1:
                if t["k"] + 1 == len(t["way"]):
                    t["end"] = t["from"]
                    continue
                t["k"], t["i"] = t["k"] + 1, 0
                key = t["way"][t["k"]].road
                t["ahead"] = order.get(key, (None, 0))
                order[key] = t, t["k"]
            if clear(t, now, t["way"][t["k"]].clear[t["i"]]):
                t["left"] = True
                t["from"] = now if now - t["from"] > step else t["from"]
        if all(t["end"] is not None for t in trucks):
            break
    late = [d.end - g - s * sum(x.seconds[-1] for x in w) for d, (w, s, g) in zip(fast, starts)]
    assert max(late) > 0
    for drive, t in zip(fast, trucks):
        assert drive.end == pytest.approx(t["end"], abs=1)


def test_joining_roads_changes_nothing():
    pick = random.Random(3)
    a, b, c, d, e = (road(name, 20, 8, 60) for name in "abcde")
    ways = [(a, b, c, d), (e, c, d)]
    joined = join(ways)
    assert [[len(s.road) for s in way] for way in joined] == [[2, 2], [1, 2]]
    choice = [(pick.randint(0, 1), pick.uniform(1, 1.5), pick.uniform(0, 300)) for _ in range(12)]
    one, other = (drive_all([(w[i], slow, go) for i, slow, go in choice]) for w in (ways, joined))
    assert [d.end for d in one] == pytest.approx([d.end for d in other])


def test_simpler_lines_stay_close():
    pick = random.Random(1)
    points, y = [], 0
    for x in range(200):
        y += pick.uniform(0, 3)
        points.append((x, y))
    kept = simpler(points)
    assert kept[0] == points[0] and kept[-1] == points[-1] and len(kept) < 200
    for x, y in points:
        i = max(1, min(len(kept) - 1, bisect_right([p[0] for p in kept], x)))
        (x0, y0), (x1, y1) = kept[i - 1], kept[i]
        assert abs(y0 + (y1 - y0) * (x - x0) / (x1 - x0) - y) <= 0.5 + 1e-9


@pytest.fixture(scope="module")
def bingham():
    network = load_bingham()
    trips = [prepare(network, TRUCK, load) for load in ("loaded", "empty")]
    wanted = [("shovel_east", "crusher", 14), ("shovel_south_low", "crusher", 14), ("shovel_south_high", "waste_dump_north_east", 14)]
    return trips, plan_hauls(*trips, wanted, Shift())


@pytest.mark.parametrize("seed", range(3))
def test_the_gap_on_bingham_is_always_enough_to_stop(bingham, seed):
    trips, hauls = bingham
    visits = simulate(hauls, LOAD, 3 * 3600, luck=Luck(seed, LOAD.passes))
    # The stopping distance at every point, worked out again from the route itself.
    needs = {}
    for haul in hauls:
        for trip, way, a, b in ((trips[0], haul.loaded_way, haul.shovel, haul.dump), (trips[1], haul.empty_way, haul.dump, haul.shovel)):
            route = trip.fastest(trip.network.places[a].junction, trip.network.places[b].junction)
            points = trip.profile(route)
            slices = trip.route_slices(route.legs)
            needs[id(way)] = [(p[3], sum(trip.driving.stopping_distance(TRUCK, trip.network.traction, s.grade, p[5] / 3.6)))
                              for p, s in zip(points, slices)]
    on_road = {}
    for v in visits:
        base = 0
        for number, one in enumerate(v.way.passed):
            on_road.setdefault(one.stretch.road, []).append((one, base, v))
            base += one.stretch.length
    closest, pairs = 1e9, 0
    for passes in on_road.values():
        passes.sort(key=lambda p: p[0].at(0))
        for (first, _, _), (second, base, v) in zip(passes, passes[1:]):
            assert second.end > first.end  # nobody overtakes
            assert second.at(0) > first.at(0)
            way = hauls[v.haul].loaded_way if v.at_shovel else hauls[v.haul].empty_way
            distances = [m for m, _ in needs[id(way)]]
            xs = first.stretch.metres
            times = [first.at(i) for i in range(len(xs))]
            for i, x in enumerate(second.stretch.metres[:-1]):
                now = second.at(i)
                if now >= first.end:
                    continue
                k = max(1, bisect_right(times, now))
                piece = (first.stretch.seconds[k] - first.stretch.seconds[k - 1]) * first.slow
                ahead = xs[k - 1] + (xs[k] - xs[k - 1]) * min(1, (now - times[k - 1]) / piece)
                need = needs[id(way)][bisect_right(distances, base + x + 1e-6) - 1][1]
                assert ahead - x >= need + TRUCK_GAP_M - 0.1
                closest, pairs = min(closest, ahead - x), pairs + 1
    assert pairs > 1000 and closest < 120


def test_nobody_drives_faster_than_planned_and_the_lost_time_adds_up(bingham):
    _, hauls = bingham
    luck = Luck(4, LOAD.passes)
    for v in simulate(hauls, LOAD, 2 * 3600, luck=luck):
        planned = hauls[v.haul].loaded_seconds if v.at_shovel else hauls[v.haul].empty_seconds
        assert v.behind >= 0 and v.drive == pytest.approx(planned * v.way.slow + v.behind)
        for one in v.way.passed:
            times = [one.at(i) for i in range(len(one.stretch.metres))]
            for i in range(1, len(times)):
                assert times[i] - times[i - 1] >= (one.stretch.seconds[i] - one.stretch.seconds[i - 1]) * v.way.slow - 1e-6


def test_traffic_never_helps_and_can_be_switched_off(bingham):
    _, hauls = bingham
    for seed in range(3):
        luck = Luck(seed, LOAD.passes)
        busy, free = (run(TRUCK, h, LOAD, Shift(), luck) for h in (hauls, without_traffic(hauls)))
        assert busy.tonnes <= free.tonnes * 1.005  # another order at the crusher can win back a load
        assert any(h.behind_seconds > 0 for h in busy.hauls) and all(h.behind_seconds == 0 for h in free.hauls)


@pytest.mark.parametrize("seed", range(12))
def test_nobody_is_held_up_inside_a_blast_area(bingham, seed):
    _, hauls = bingham
    pick = random.Random(seed)

    def stretch(seconds):
        start = pick.uniform(60, seconds * 0.7)
        return Inside(((start, start + pick.uniform(30, 200)),))
    closure = Closure(4000, 7000, tuple((stretch(h.loaded_seconds), stretch(h.empty_seconds)) for h in hauls))
    visits = simulate(hauls, LOAD, 9000, closure=closure, luck=Luck(seed, LOAD.passes))
    for v in visits:
        (start, end), = closure.drives[v.haul][0 if v.at_shovel else 1].inside
        assert v.way.when(start) >= 7000 - 1e-6 or v.way.when(end, leaves=True) <= 4000 + 1e-6
    assert any(v.arrive > 7000 for v in visits)


def test_a_ring_full_of_trucks_is_explained():
    a, b, c = (road(name, 2, 10, 60) for name in "abc")  # a ring of 60 m, and gaps of 60 m
    traffic, drives = Traffic(), [Drive(way, 1, i, 0) for i, way in enumerate([(a, b, c), (b, c, a), (c, a, b)])]
    events = [(0, i) for i in range(3)]
    while events:
        time, truck = heappop(events)
        if len(drives[truck].passed) < 3:
            for drive, end in traffic.enter(drives[truck], time):
                heappush(events, (end, drive.truck))
    with pytest.raises(PlanError, match="ring of short roads"):
        traffic.check()


def test_the_example_map_works_with_many_trucks():
    network = load_map("examples/small_mine_roads.csv", "examples/small_mine_places.csv")
    trips = [prepare(network, TRUCK, load) for load in ("loaded", "empty")]
    hauls = plan_hauls(*trips, [("shovel 1", "crusher", 30)], Shift())
    assert run(TRUCK, hauls, LOAD, Shift(), Luck(1, LOAD.passes)).trips > 50
