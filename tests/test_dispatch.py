"""Dispatch: small cases worked out by hand, and checks on Bingham Canyon that must hold for any rule."""

import itertools
import math
from dataclasses import replace

import pytest

import harp.fleet
from harp.blast import Blast
from harp.compare import PlanError, prepare
from harp.dispatch import Back, Board, Dispatch, with_dispatch
from harp.fair import best_split, compare_dispatch, fixed_ratio, split_ways, with_trucks
from harp.fleet import Haul, Shift, lucks, plan_hauls, run, with_blast, with_crushers
from harp.fuel import Fuel
from harp.loader import load_bingham
from harp.loading import Loading, load_truck_with
from harp.rockfall import Rockfall, with_rockfalls
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading())
SERVICE = LOAD.to_load_seconds + LOAD.load_seconds
NETWORK = load_bingham()
WANTED = [("shovel_east", "crusher", 5), ("shovel_south_low", "crusher", 4), ("shovel_south_high", "waste_dump_north_east", 5)]


def made_up(rule="soonest", ratio=None, margin=2, trucks=(1, 1, 1)):
    back = Back(0, Fuel(0, 0, 0), 0)
    dispatch = Dispatch(((back,) * 3,) * 3, (False, False, True), rule, ratio, margin)
    board = Board(dispatch, [Haul(f"s{i}", f"d{i}", n, 0, 0) for i, n in enumerate(trucks)], LOAD)
    return board


def test_a_shovel_is_free_when_the_trucks_before_are_loaded():
    board = made_up()
    assert board.free_at(0, 100) == 0
    board.here[0] = [(0, 90), (90, 90 + 3 * SERVICE), (90 + 3 * SERVICE, 9999)]
    # The one being loaded began at 90. That it will take three times as long is not known yet.
    assert board.free_at(0, 100) == pytest.approx(90 + 2 * SERVICE)
    # Later it is clear that it takes long, so it is expected to be done now.
    late = 90 + 2 * SERVICE
    assert board.free_at(0, late) == pytest.approx(late + SERVICE)
    board.coming[0] = {7: late + 5 * SERVICE, 8: late + 20 * SERVICE}
    assert board.free_at(0, late, before=late + 10 * SERVICE) == pytest.approx(late + 6 * SERVICE)


@pytest.mark.parametrize("rule, best", [("soonest", 0), ("queue", 1), ("idle", 2)])
def test_each_rule_picks_the_shovel_it_should(rule, best):
    board = made_up(rule)
    now = 10_000
    # Shovel 0 is near but has a queue. Shovel 1 is far, with no queue when this truck gets there. Shovel 2 has stood
    # idle the longest, but is the furthest away and other trucks get there first.
    board.here = [[(now - 10, now + 50)], [(9000, 9900)], [(8000, 8100)]]
    board.coming = [{1: now + 20}, {}, {2: now + 1990 - SERVICE}]
    etas = [now + 60, now + 1500, now + 1980]
    if rule == "idle":
        board.coming[2] = {}
    assert board.choose(9, now, etas.__getitem__) == (best, False)
    assert board.coming[best][9] == etas[best]


def test_the_balance_decides_only_past_the_margin():
    board = made_up(ratio=1.0, margin=2, trucks=(3, 3, 2))  # 6 loads of ore and 2 of waste. Half of 8 is 4
    assert board.wanted() is None  # 2 loads behind is allowed
    board.sent[False] += LOAD.payload_t
    assert board.wanted() is True
    assert board.choose(0, 0, [0, 0, 9000].__getitem__) == (2, True)
    board.sent[True] += 9 * LOAD.payload_t
    assert board.wanted() is False
    assert made_up().wanted() is None


@pytest.fixture(scope="module")
def mine():
    trips = [prepare(NETWORK, TRUCK.with_payload(LOAD.payload_t), "loaded"), prepare(NETWORK, TRUCK, "empty")]
    hauls = plan_hauls(*trips, WANTED, Shift(4))
    return trips, hauls, with_crushers(Shift(4), NETWORK, hauls)


def test_going_back_to_the_same_shovel_is_the_same_as_fixed_trucks(mine, monkeypatch):
    trips, hauls, shift = mine

    class Home(Board):
        def choose(self, truck, now, reach, working=None):
            return (0 if truck < 5 else 1 if truck < 9 else 2), False
    monkeypatch.setattr(harp.fleet, "Board", Home)
    dispatched, joined = with_dispatch(shift, hauls, trips)
    fall = [Rockfall("r65", 60, 40)]
    for luck in lucks(LOAD, 2, 5):
        for a, b in ((shift, dispatched),
                     (with_rockfalls(shift, hauls, trips, fall), with_rockfalls(dispatched, joined, trips, fall))):
            one, other = run(TRUCK, hauls, LOAD, a, luck), run(TRUCK, joined, LOAD, b, luck)
            assert other.tonnes == pytest.approx(one.tonnes) and other.trips == one.trips
            assert other.fuel.middle == pytest.approx(one.fuel.middle, rel=1e-6)
            for x, y in zip(one.hauls, other.hauls):
                assert y.average_trucks == pytest.approx(x.haul.trucks)
                assert y.waiting_percent == pytest.approx(x.waiting_percent)


@pytest.mark.parametrize("rule", ["soonest", "queue", "idle"])
@pytest.mark.parametrize("rock", [False, True])
def test_trucks_go_where_they_are_sent_and_nothing_is_lost(mine, rule, rock):
    trips, hauls, shift = mine
    shift, hauls = with_dispatch(shift, hauls, trips, rule, 0.5)
    if rock:
        shift = with_rockfalls(shift, hauls, trips, [Rockfall("r65", 30, 60)], 2, 45, 3)
    for luck in lucks(LOAD, 2, 1):
        result = run(TRUCK, hauls, LOAD, shift, luck)
        waste = shift.dispatch.waste
        for truck in range(14):
            visits = [v for v in result.visits if v.truck == truck]
            assert [v.at_shovel for v in visits] == [i % 2 == 0 for i in range(len(visits))]
            for a, b in zip(visits, visits[1:]):
                assert b.haul == a.to and b.arrive == pytest.approx(a.go + a.drive)
                assert a.to == a.haul or not a.at_shovel
                assert a.at_shovel is False or b.tonnes == a.tonnes
        changed = [v for v in result.visits if v.to != v.haul]
        assert changed
        for haul in {h.shovel for h in hauls}:  # one truck at a time at each shovel
            here = sorted((v.start, v.leave) for v in result.visits if v.at_shovel and hauls[v.haul].shovel == haul)
            assert all(b[0] >= a[1] - 1e-6 for a, b in zip(here, here[1:]))
        assert math.fsum(h.average_trucks for h in result.hauls) == pytest.approx(14)
        moved_waste = sum(h.tonnes for h, w in zip(result.hauls, waste) if w)
        assert moved_waste / (result.tonnes - moved_waste) == pytest.approx(0.5, abs=0.12)
        assert result.crushers["crusher"].crushed_t + result.crushers["crusher"].left_t == pytest.approx(result.tonnes - moved_waste)


def test_every_truck_near_a_rockfall_is_accounted_for(mine):
    trips, hauls, shift = mine
    shift, hauls = with_dispatch(shift, hauls, trips, ratio=0.5)
    fall = Rockfall("r65", 90, 60)
    shift = with_rockfalls(shift, hauls, trips, [fall])
    result = run(TRUCK, hauls, LOAD, shift, lucks(LOAD, 1, 2)[0])
    events = result.rocks.events
    assert events and list(events) == sorted(events, key=lambda e: (e.seconds, e.truck))
    assert all(fall.closes <= e.seconds < fall.opens and e.fall == 0 for e in events)
    assert len({(e.truck, e.seconds) for e in events if e.what == "another way"}) == result.rocks.rerouted
    on_road = {v.truck for v in result.visits for p in v.way.passed
               if p.stretch.road[0][0] == "r65" and p.start < fall.closes < p.end}
    assert on_road == {e.truck for e in events if e.what in ("already past", "stops on road")}
    waited = {v.truck for v in result.visits if v.blocks}
    assert waited <= {e.truck for e in events if e.until}
    assert all(e.until >= e.seconds for e in events if e.until)


def test_what_cannot_be_dispatched_is_explained(mine):
    trips, hauls, shift = mine
    for wrong, words in ((lambda: with_dispatch(shift, hauls[:1], trips), "two shovels"),
                         (lambda: with_dispatch(shift, hauls, trips, "random"), "rule"),
                         (lambda: with_dispatch(shift, hauls, trips, ratio=-1), "from 0 to"),
                         (lambda: with_dispatch(shift, hauls[:2], trips, ratio=1), "feeds a crusher"),
                         (lambda: with_blast(with_dispatch(shift, hauls, trips)[0], Blast(0, 0, 60), hauls, trips), "not both"),
                         (lambda: with_dispatch(replace(shift, closure=object()), hauls, trips), "not both")):
        with pytest.raises(PlanError, match=words):
            wrong()


def test_splits_are_all_there():
    assert len(list(split_ways(30, 3))) == 406
    assert sorted(split_ways(4, 3)) == [(1, 1, 2), (1, 2, 1), (2, 1, 1)]


def test_the_best_split_is_as_good_as_trying_them_all(mine):
    trips, hauls, shift = mine
    shift = replace(shift, hours=2)
    hauls = with_trucks(hauls, (2, 2, 2))
    dispatched, _ = with_dispatch(shift, hauls, trips)
    practice = lucks(LOAD, 6, "4/practice")
    score = lambda split: math.fsum(run(TRUCK, with_trucks(hauls, split), LOAD, shift, luck).tonnes for luck in practice)
    split, weighed = best_split(TRUCK, hauls, LOAD, dispatched, None, 4)
    assert weighed == 10
    assert score(split) == pytest.approx(max(map(score, split_ways(6, 3))))


def test_the_comparison_uses_other_shifts_than_the_practice_and_the_same_mix(mine):
    trips, hauls, shift = mine
    dispatched, joined = with_dispatch(shift, hauls, trips)
    chances = lucks(LOAD, 3, 1)
    ratio = fixed_ratio(TRUCK, hauls, LOAD, dispatched, chances)
    dispatched = replace(dispatched, dispatch=replace(dispatched.dispatch, ratio=ratio))
    fair = compare_dispatch(TRUCK, hauls, joined, LOAD, dispatched, chances, 1)
    assert fair.now.trucks == (5, 4, 5) and fair.now.ratio == pytest.approx(ratio)
    assert fair.now.tonnes == tuple(run(TRUCK, hauls, LOAD, shift, luck).tonnes for luck in chances)
    assert sum(fair.best.trucks) == 14
    assert [r.name for r in fair.rules] == ["soonest", "queue", "idle"]
    assert all(r.trucks == fair.best.trucks and len(r.tonnes) == 3 for r in fair.rules)
