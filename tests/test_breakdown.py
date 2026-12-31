"""Breakdowns: small cases worked out by hand, and checks on Bingham Canyon that must hold in every shift."""

import math
from dataclasses import replace

import pytest

from harp.blast import Blast
from harp.breakdown import DATA, PASS_S, Breakdowns, BreakPlan, Rates, with_breakdowns
from harp.compare import PlanError, prepare
from harp.cost import Prices, shift_cost
from harp.dispatch import Back, with_dispatch
from harp.fair import compare_dispatch
from harp.fleet import Haul, Shift, lucks, plan_hauls, run, with_blast, with_crushers, without_traffic
from harp.fuel import Fuel
from harp.loader import load_bingham
from harp.loading import Loading, load_truck_with
from harp.rockfall import Rockfall, with_rockfalls
from harp.traffic import Drive, Stretch, Traffic
from harp.truck import load_truck

TRUCK = load_truck()
LOAD = load_truck_with(TRUCK, Loading())
SERVICE = LOAD.to_load_seconds + LOAD.load_seconds
NETWORK = load_bingham()
WANTED = [("shovel_east", "crusher", 5), ("shovel_south_low", "crusher", 4), ("shovel_south_high", "waste_dump_north_east", 5)]
NEVER = 1e5
OFTEN = Rates(4, 1, 3, 1)


@pytest.fixture
def on_average(monkeypatch):
    """Every machine works and is repaired for exactly the average time."""
    monkeypatch.setattr(Breakdowns, "_draw", lambda self, pick, hours: hours * 3600)


@pytest.fixture(scope="module")
def mine():
    trips = [prepare(NETWORK, TRUCK.with_payload(LOAD.payload_t), "loaded"), prepare(NETWORK, TRUCK, "empty")]
    hauls = plan_hauls(*trips, WANTED, Shift(6))
    return trips, hauls, with_crushers(Shift(6), NETWORK, hauls)


def made_up(rates, trucks=(1,), hours=8, apart=300):
    """Shovels with a drive of 600 s loaded and 400 s empty, and "apart" seconds between them. No traffic."""
    nothing = Fuel(0, 0, 0)
    n = range(len(trucks))
    backs = tuple(tuple(Back(400, nothing, 0) for _ in n) for _ in n)
    sides = tuple(tuple(None if a == b else Back(apart, nothing, 0) for b in n) for a in n)
    return Shift(hours, breaks=BreakPlan(rates, backs, sides)), [Haul(f"s{i}", f"d{i}", k, 600, 400) for i, k in enumerate(trucks)]


def test_the_averages_come_from_the_study():
    """Hours for each machine add up to about a year, and the four trucks together give the numbers used."""
    study = DATA["study"]
    for failures, between, repair in [*study["trucks"].values(), *study["shovels"].values()]:
        assert failures * (between + repair) == pytest.approx(8760, rel=0.04)
    trucks = study["trucks"].values()
    failures = sum(n for n, *_ in trucks)
    assert Rates().truck_between_h == pytest.approx(sum(n * b for n, b, _ in trucks) / failures, abs=0.5)
    assert Rates().truck_repair_h == pytest.approx(sum(n * r for n, _, r in trucks) / failures, abs=0.05)
    [(_, between, repair)] = study["shovels"].values()
    assert (Rates().shovel_between_h, Rates().shovel_repair_h) == pytest.approx((between, repair), abs=0.05)


def test_a_broken_shovel_by_hand(on_average):
    shift, hauls = made_up(Rates(NEVER, 1, 1, 1), hours=2.9)  # broken from 1 h to 2 h
    result = run(TRUCK, hauls, LOAD, shift)
    trip = SERVICE + 600 + LOAD.to_dump_seconds + LOAD.dump_seconds + 400
    before = math.ceil(3600 / trip)  # loads that start in the first hour
    assert [v.start for v in result.visits if v.at_shovel][:before + 2] == pytest.approx(
        [k * trip for k in range(before)] + [7200, 7200 + trip])
    waited = next(v for v in result.visits if v.at_shovel and v.start == 7200)
    assert waited.arrive == pytest.approx(before * trip)
    [shovel] = result.hauls
    assert shovel.shovel_down_percent == pytest.approx(100 / 2.9)
    assert shovel.down_seconds == 0 and result.breaks.moved_trucks == 0  # one shovel: nowhere to go


def test_a_broken_truck_by_hand(on_average):
    shift, hauls = made_up(Rates(1, 0.5, NEVER, 1), hours=2.4)
    result, usual = run(TRUCK, hauls, LOAD, shift), run(TRUCK, hauls, LOAD, replace(shift, breaks=None))
    assert len(result.breaks.events) == 1
    event = result.breaks.events[0]
    for v, u in zip(result.visits, usual.visits):  # everything from the first stop after 1 h is half an hour later
        assert v.arrive == pytest.approx(u.arrive + (1800 if u.arrive >= 3600 else 0))
    assert event.seconds == pytest.approx(next(u.arrive for u in usual.visits if u.arrive >= 3600))
    assert result.down_h == pytest.approx(0.5)
    assert result.hauls[0].average_trucks == pytest.approx(1 - 0.5 / 2.4)


def test_fuel_and_costs_leave_out_a_broken_truck(on_average):
    shift, hauls = made_up(Rates(1, 0.5, NEVER, 1), hours=2.4)
    shift = replace(shift, fuel_l_per_h=60)
    result = run(TRUCK, hauls, LOAD, shift)
    assert result.fuel.middle == pytest.approx(60 * 1.9)
    cost = lambda down: shift_cost(Prices(), shift, 1, 1, 1, result.fuel, 100, 100, down).parts
    assert cost(0.5)["repairs"].middle == pytest.approx(cost(0)["repairs"].middle * 1.9 / 2.4)
    assert cost(0.5)["drivers"] == cost(0)["drivers"]


def test_the_supervisor_moves_the_queue_and_fixed_trucks_come_home(monkeypatch):
    times = {"s0": [(3600, 9000)], "s1": []}
    monkeypatch.setattr(Breakdowns, "_shovel", lambda self, shovel, seconds: times[shovel])
    shift, hauls = made_up(Rates(truck_between_h=NEVER), trucks=(2, 1), hours=6)
    result = run(TRUCK, hauls, LOAD, shift)
    moved = [v for v in result.visits if v.moved]
    assert moved and all((v.haul, v.to, v.drive, v.tonnes) == (0, 1, 300, 0) for v in moved)
    assert min(v.leave for v in moved) == 3600 + 30 * 60  # the normal patience
    assert all(v.truck == 2 for v in result.visits if v.haul == 1 and v.arrive < 5400)
    home = [v.haul for v in result.visits if v.truck == 0 and v.at_shovel and v.arrive > 9000 + SERVICE + 1500]
    assert home and set(home) == {0}
    patient = run(TRUCK, hauls, LOAD, replace(shift, breaks=replace(shift.breaks, rates=Rates(truck_between_h=NEVER, patience_min=1440))))
    assert patient.breaks.moved_trucks == 0
    assert patient.tonnes < result.tonnes


def test_a_queue_waits_when_every_shovel_is_broken(monkeypatch):
    times = {"s0": [(1000, 9000)], "s1": [(1000, 5000)]}
    monkeypatch.setattr(Breakdowns, "_shovel", lambda self, shovel, seconds: times[shovel])
    shift, hauls = made_up(Rates(truck_between_h=NEVER), trucks=(2, 1), hours=6)
    result = run(TRUCK, hauls, LOAD, shift)
    assert {v.leave for v in result.visits if v.moved} == {5000}


def test_a_truck_can_pass_one_that_pulled_aside():
    seconds, metres = (0, 100, 200), (0, 1000, 2000)
    road = lambda name: Stretch(((name, True),), metres, seconds, (1100, 2000, 2000))
    traffic = Traffic()
    a, b = Drive((road("r1"), road("r2")), 1.0, 0, 0), Drive((road("r1"), road("r2")), 1.0, 1, 150)
    assert traffic.enter(a, 0) == [(a, 200)]
    assert traffic.enter(b, 150) == []  # it must know when the first one is out of the way
    assert traffic.pull_aside(a) == [(b, 350)]
    assert traffic.enter(b, 350) == [(b, 550)]


@pytest.mark.parametrize("dispatched", [False, True])
@pytest.mark.parametrize("traffic", [False, True])
def test_nothing_is_lost(mine, dispatched, traffic):
    trips, hauls, shift = mine
    if dispatched:
        shift, hauls = with_dispatch(shift, hauls, trips, "soonest", 0.5)
    shift, hauls = with_breakdowns(shift, hauls, trips, OFTEN)
    if not traffic:
        hauls = without_traffic(hauls)
    home = [i for i, h in enumerate(hauls) for _ in range(h.trucks)]
    seen_moves = 0
    for luck in [*lucks(LOAD, 4, 1), None]:
        result = run(TRUCK, hauls, LOAD, shift, luck)
        breaks = shift.breaks.of_shift(luck, hauls, shift.seconds)
        seen_moves += result.breaks.moved_trucks
        broken = {e.truck for e in result.breaks.events if e.truck is not None}
        assert broken
        for truck in range(14):
            visits = [v for v in result.visits if v.truck == truck]
            side = True
            for a, b in zip(visits, visits[1:]):
                assert a.at_shovel is side
                side = side if a.moved else not side
                assert b.haul == a.to and b.arrive == pytest.approx(a.go + a.drive)
                assert a.behind >= 0
                if a.at_shovel and not a.moved:
                    assert a.to == a.haul and b.tonnes == a.tonnes
                if not a.at_shovel and not dispatched and not breaks.shovel(home[truck], a.leave):
                    assert a.to == home[truck]
            assert any(v.repairs for v in visits) or truck not in broken or visits[-1].arrive >= shift.seconds
        for i, h in enumerate(hauls):
            here = sorted((v.start, v.leave) for v in result.visits if v.at_shovel and v.haul == i and not v.moved)
            assert all(b[0] >= a[1] - 1e-6 for a, b in zip(here, here[1:]))  # one truck at a time
            assert not any(breaks.shovel(i, start) for start, _ in here)  # and none while it is broken
        for v in result.visits:
            if v.moved:
                assert v.leave >= breaks.shovel(v.haul, v.leave)[0] + 1800
                assert breaks.shovel(v.to, v.leave) is None
        whole = math.fsum(h.average_trucks for h in result.hauls) + result.down_h * 3600 / shift.seconds
        assert whole == pytest.approx(14)
        ore = sum(h.tonnes for h in result.hauls if h.haul.dump == "crusher")
        crusher = result.crushers["crusher"]
        assert crusher.crushed_t + crusher.left_t == pytest.approx(ore)
    assert seen_moves


def test_machines_that_never_break_change_nothing(mine):
    trips, hauls, shift = mine
    with_plan, same = with_breakdowns(shift, hauls, trips, Rates(NEVER, 1, NEVER, 1))
    luck = lucks(LOAD, 1, 1)[0]
    one, other = run(TRUCK, hauls, LOAD, shift, luck), run(TRUCK, same, LOAD, with_plan, luck)
    assert other.tonnes == pytest.approx(one.tonnes) and other.trips == one.trips
    assert other.fuel.middle == pytest.approx(one.fuel.middle, rel=1e-3)


def test_the_long_run_matches_the_averages():
    """The share of time that a shovel is broken, over 3,000 days of 24 hours that start with it working."""
    rates = Rates(shovel_between_h=6, shovel_repair_h=2)
    shift, hauls = made_up(rates)
    down = [Breakdowns(shift.breaks, seed, hauls, 86400).down[0] for seed in range(3000)]
    share = math.fsum(min(b, 86400) - a for times in down for a, b in times) / 3000 / 86400
    # For a machine that starts working: r / (b + r) x (1 - (1 - e^-kT) / kT), with k = 1/b + 1/r
    k = 1 / 6 + 1 / 2
    assert share == pytest.approx(0.25 * (1 - (1 - math.exp(-24 * k)) / (24 * k)), rel=0.03)


def test_the_same_seed_breaks_the_same_machines_in_every_plan(mine):
    trips, hauls, shift = mine
    a, same = with_breakdowns(shift, hauls, trips, OFTEN)
    d, dispatched = with_dispatch(shift, hauls, trips)
    d, dispatched = with_breakdowns(d, dispatched, trips, OFTEN)
    luck = lucks(LOAD, 1, 3)[0]
    shovels = [[e for e in run(TRUCK, h, LOAD, s, luck).breaks.events if e.truck is None] for h, s in ((same, a), (dispatched, d))]
    assert shovels[0] and shovels[0] == shovels[1]


def test_the_fair_comparison_works_with_breakdowns(mine):
    trips, hauls, shift = mine
    d, dispatched = with_dispatch(shift, hauls, trips)
    d, dispatched = with_breakdowns(d, dispatched, trips, OFTEN)
    fixed, same = with_breakdowns(shift, hauls, trips, OFTEN)
    fair = compare_dispatch(TRUCK, same, dispatched, LOAD, d, lucks(LOAD, 2, 1), 1)
    assert fair.now.tonnes == pytest.approx([run(TRUCK, same, LOAD, fixed, luck).tonnes for luck in lucks(LOAD, 2, 1)])


def test_passing_a_broken_truck_costs_a_little_time():
    assert 0 < PASS_S < 60


def test_wrong_settings_are_explained(mine):
    trips, hauls, shift = mine
    with pytest.raises(PlanError, match="hours to repair a truck"):
        Rates(truck_repair_h=0)
    with pytest.raises(PlanError, match="0 to 1,440"):
        Rates(patience_min=-1)
    broken, same = with_breakdowns(shift, hauls, trips)
    with pytest.raises(PlanError, match="only one of them"):
        with_rockfalls(broken, same, trips, [Rockfall("r65", 30)])
    with pytest.raises(PlanError, match="only one of them"):
        with_blast(broken, Blast(0, 0, 60), same, trips)
    with pytest.raises(PlanError, match="only one of them"):
        with_breakdowns(with_rockfalls(shift, hauls, trips, [Rockfall("r65", 30)]), hauls, trips)
