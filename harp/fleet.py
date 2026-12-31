"""Simulate a shift: several shovels, each with its own trucks, sharing the dumps.

This is a discrete-event simulation. Time jumps from one arrival to the next, and a heap keeps
the next arrival on top. A truck that arrives waits for a free spot, is served, drives to the
other end of its haul, and arrives there. Trucks are served in the order they arrive.

On the road, trucks do not overtake and keep a safe gap (harp/traffic.py).

Simplified: the next truck moves into a spot only when the last one has left it.

Without luck, every load and drive takes its planned time. With luck (harp/luck.py) they differ, so one
shift says little. run_many() plays several, and summary() gives their average and range.

A crusher has a hopper that empties at a steady rate. A truck starts to back in only when its whole
load will fit by the time it tips. The rock lands in one go as it starts to tip, so the hopper is
never shown emptier than it is.

Rockfalls close roads (harp/rockfall.py). At a junction a truck then waits or takes another way.

With dispatch (harp/dispatch.py), a truck is told its next shovel when it has tipped. Otherwise it keeps its own.

A planned blast closes some ground for a while. Trucks wait at their last stop until their next drive
is safe. If a truck would still be caught at a stop inside the closed ground, or in a queue that
reaches into it, the shift is played again with that truck held back one drive earlier.
"""

import json
import math
from dataclasses import dataclass, field, replace
from heapq import heappop, heappush
from importlib.resources import files

from harp.blast import APART_S, Closure, close_for
from harp.compare import PlanError, find_place, quickest
from harp.dispatch import Board, Dispatch
from harp.fuel import Fuel, fuel_used
from harp.luck import AVERAGE_DRIVE, BUCKET, PLANNED, SLOWEST_DRIVE, Luck
from harp.rockfall import Plan, RockPlan, Rocks, rock_events
from harp.traffic import Drive, Traffic, join, way_for

# Limits, chosen by us to catch typing mistakes and to keep one run short.
MOST_TRUCKS = 100  # for each shovel
MOST_HAULS = 20
MOST_HOURS = 24
MOST_FUEL_L_PER_H = 1000  # chosen by us, to catch typing mistakes
MOST_SPOTS = 20
MOST_LOADS = 10_000
MOST_RATE = 50_000  # tonnes an hour
MOST_HOPPER = 10_000  # tonnes
BUSY = 90  # percent. Chosen by us: above this, say that a dump may be holding the trucks up
MOST_SHIFTS = 100
TABLE_SHIFTS = 5  # random shifts behind each row of try_trucks. Fewer, because there are many rows
ROWS = 8  # about how many truck numbers to compare


@dataclass(frozen=True)
class Haul:
    """The trucks of one shovel and the round trip they drive."""
    shovel: str
    dump: str
    trucks: int  # working, not broken down. With dispatch: those that start the shift here
    loaded_seconds: float
    empty_seconds: float
    loaded_fuel: Fuel = Fuel(0, 0, 0)
    empty_fuel: Fuel = Fuel(0, 0, 0)
    metres: float = 0.0  # there and back
    loaded_way: tuple = field(default=(), repr=False)  # the roads driven. Without them, nobody holds it up
    empty_way: tuple = field(default=(), repr=False)


@dataclass(frozen=True)
class Visit:
    """One truck at a shovel or a dump. Times are seconds from the start of the shift."""
    truck: int
    haul: int  # its place in the list of hauls
    at_shovel: bool
    arrive: float
    start: float  # when the truck in front has left
    leave: float
    go: float  # when its next drive starts. Later than "leave" when it waits for a blast
    ready: float  # when it is in place, and loading or dumping starts
    drive: float  # seconds that its next drive takes
    tonnes: float  # picked up or dumped here
    behind: float = 0.0  # seconds of the drive lost behind other trucks and giving way
    way: Drive | None = field(default=None, compare=False, repr=False)
    plan: Plan | None = field(default=None, compare=False, repr=False)  # the drive it made, when rock closed its usual way
    blocks: tuple = ()  # (from, to) of its waits for rock, at the stop and on the road
    to: int = 0  # the haul whose shovel or dump it drives to next. Only dispatch makes it another one
    steered: bool = False  # dispatch chose it because ore or waste was behind


CRUSHER = json.loads(files("harp").joinpath("data", "crusher.json").read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Crusher:
    """How fast a crusher works and how much its hopper holds."""
    rate_t_per_h: float = CRUSHER["rate"]["t_per_h"]
    hopper_t: float = CRUSHER["hopper"]["tonnes"]

    def __post_init__(self):
        for name, value, most in (("crusher limit (t/h)", self.rate_t_per_h, MOST_RATE),
                                  ("hopper size (t)", self.hopper_t, MOST_HOPPER)):
            if not 1 <= value <= most:
                raise PlanError(f"The {name} must be from 1 to {most:,}.")

    def seconds_for(self, tonnes):
        return tonnes / self.rate_t_per_h * 3600


@dataclass(frozen=True)
class Shift:
    """Everything that is asked for."""
    hours: float = 8.0
    availability_percent: float = 100.0  # share of the trucks that are not broken down
    utilisation_percent: float = 100.0  # share of the shift that is worked
    spots: dict = field(default_factory=dict)  # trucks that can dump at once, where it is not 1
    crushers: dict = field(default_factory=dict)  # place -> Crusher. Other dumps take any amount
    closure: Closure | None = None  # the ground a blast closes, and when
    rocks: RockPlan | None = None
    dispatch: Dispatch | None = None
    fuel_l_per_h: float | None = None  # what a mine has measured, for each hour a truck works. None: HARP estimates it

    def __post_init__(self):
        if self.fuel_l_per_h is not None and not 0 < self.fuel_l_per_h <= MOST_FUEL_L_PER_H:
            raise PlanError(f"The fuel of a truck must be above 0 and at most {MOST_FUEL_L_PER_H} litres an hour.")
        for name, value, most in (("Shift length (hours)", self.hours, MOST_HOURS),
                                  ("Availability (%)", self.availability_percent, 100),
                                  ("Utilisation (%)", self.utilisation_percent, 100)):
            if not 0 < value <= most:
                raise PlanError(f"{name} must be above 0 and at most {most}.")
        for dump, spots in self.spots.items():
            if spots != int(spots) or not 1 <= spots <= MOST_SPOTS:
                raise PlanError(f"The dump spots at '{dump}' must be a whole number from 1 to {MOST_SPOTS}.")

    @property
    def seconds(self):
        return self.hours * 3600 * self.utilisation_percent / 100

    def working(self, trucks):
        """Whole trucks, rounded down. The tiny amount stops 17 from becoming 16.9999."""
        return math.floor(trucks * self.availability_percent / 100 + 1e-9)


@dataclass(frozen=True)
class HaulResult:
    haul: Haul
    trips: int  # dumped before the end
    tonnes: float
    solid_m3: float
    match_factor: float
    balanced_trucks: float  # the number that gives a match factor of 1
    round_trip_seconds: float  # without waiting
    shovel_busy_percent: float
    shovel_wait_seconds: float  # average for each arrival
    dump_wait_seconds: float
    waiting_percent: float  # of the trucks' working time
    fuel: Fuel
    behind_seconds: float  # lost behind other trucks on the road, on average for each round trip
    average_trucks: float  # with dispatch, how many worked here on average


@dataclass(frozen=True)
class CrusherResult:
    limits: Crusher
    crushed_t: float
    left_t: float  # tipped, but still in the hopper at the end
    busy_percent: float


@dataclass(frozen=True)
class RockResult:
    falls: tuple
    rerouted: int  # drives that took another way
    waited_trucks: int
    waited_seconds: float  # added up. Trucks stuck behind a waiting one are not in it
    events: tuple = ()  # what each truck did about each rockfall


@dataclass(frozen=True)
class FleetResult:
    hauls: tuple
    dump_busy_percent: dict
    visits: tuple
    crushers: dict  # place -> CrusherResult
    held_trucks: int = 0  # trucks that waited for a blast
    held_seconds: float = 0.0  # all of their waiting for it, added up
    rocks: RockResult | None = None

    @property
    def tonnes(self):
        return sum(h.tonnes for h in self.hauls)

    @property
    def solid_m3(self):
        return sum(h.solid_m3 for h in self.hauls)

    @property
    def trips(self):
        return sum(h.trips for h in self.hauls)

    @property
    def fuel(self):
        return sum((h.fuel for h in self.hauls), Fuel(0, 0, 0))

    @property
    def notes(self):
        notes = []
        for h in self.hauls:
            if h.match_factor > 1:
                notes.append(f"'{h.haul.shovel}' has more trucks than it can load. "
                             f"About {h.balanced_trucks:.1f} would keep it busy without queues.")
        for dump, busy in self.dump_busy_percent.items():
            if busy > BUSY:
                notes.append(f"'{dump}' is busy {busy:.0f}% of the time, so it may be holding the trucks up.")
        for place, c in self.crushers.items():
            if c.busy_percent > BUSY:
                notes.append(f"'{place}' crushes {c.busy_percent:.0f}% of the time, so its limit of "
                             f"{c.limits.rate_t_per_h:,.0f} t/h may be holding the trucks up.")
        return notes


def plan_hauls(loaded, empty, wanted, shift):
    """Find the fastest round trip for each (shovel, dump, trucks).

    loaded and empty are Trips on the same map.
    """
    if not 1 <= len(wanted) <= MOST_HAULS:
        raise PlanError(f"Give trucks to at least 1 shovel, and to at most {MOST_HAULS}.")
    hauls = []
    for shovel, dump, trucks in wanted:
        if find_place(loaded.network, shovel).kind != "shovel":
            raise PlanError(f"'{shovel}' is not a shovel.")
        if find_place(loaded.network, dump).kind not in ("crusher", "dump"):
            raise PlanError(f"'{dump}' is not a crusher or a dump.")
        if any(h.shovel == shovel for h in hauls):
            raise PlanError(f"'{shovel}' is listed twice. All its trucks go to one place.")
        if not 1 <= trucks <= MOST_TRUCKS:
            raise PlanError(f"The trucks at '{shovel}' must be from 1 to {MOST_TRUCKS}.")
        working = shift.working(trucks)
        if not working:
            raise PlanError(f"With {shift.availability_percent:g}% availability, no whole truck is left working "
                            f"at '{shovel}'. Give it more trucks.")
        (there, there_fuel), (back, back_fuel) = quickest(loaded, shovel, dump), quickest(empty, dump, shovel)
        hauls.append(Haul(shovel, dump, working, there.seconds, back.seconds, there_fuel, back_fuel,
                          there.metres + back.metres, way_for(loaded, there), way_for(empty, back)))
    for dump in shift.spots:
        if dump not in {h.dump for h in hauls}:
            raise PlanError(f"No trucks dump at '{dump}', so its dump spots cannot be set.")
    ways = iter(join([way for h in hauls for way in (h.loaded_way, h.empty_way)]))
    return [replace(h, loaded_way=next(ways), empty_way=next(ways)) for h in hauls]


def without_traffic(hauls):
    """The same hauls, where trucks pass each other freely."""
    return [replace(haul, loaded_way=(), empty_way=()) for haul in hauls]


def with_crushers(shift, network, hauls, asked=None):
    """The same shift, with a limit for every crusher in use.

    asked: {place: (tonnes an hour or None, hopper tonnes or None)}. What is left out comes from
    the map, and then from harp/data/crusher.json.
    """
    asked = asked or {}
    used = {h.dump for h in hauls if find_place(network, h.dump).kind == "crusher"}
    for place in asked:
        if place not in used:
            raise PlanError(f"No trucks dump at a crusher called '{place}', so its limit cannot be set.")
    def limits(place):
        rate, hopper = asked.get(place, (None, None))
        if rate is None:
            rate = network.places[place].crusher_t_per_h
        return Crusher(Crusher.rate_t_per_h if rate is None else rate, Crusher.hopper_t if hopper is None else hopper)
    return replace(shift, crushers={place: limits(place) for place in sorted(used)})


def with_blast(shift, blast, hauls, trips):
    """The same shift, with a blast. trips: the loaded and the empty Trips that planned the hauls."""
    if shift.rocks:
        raise PlanError("Plan a blast or rockfalls, but not both in one shift.")
    if shift.dispatch:
        raise PlanError("Use dispatch or a blast, but not both in one shift.")
    loaded, empty = trips
    routes = [(loaded.profile(quickest(loaded, h.shovel, h.dump)[0]), empty.profile(quickest(empty, h.dump, h.shovel)[0]))
              for h in hauls]
    return replace(shift, closure=close_for(blast, hauls, routes, shift.seconds))


def simulate(hauls, load, seconds, spots=None, crushers=None, closure=None, luck=None, rocks=None, dispatch=None):
    """Every visit, in the order the trucks arrive. All trucks start empty at their shovel."""
    spots, crushers = spots or {}, crushers or {}
    if not closure:
        return play(hauls, load, seconds, spots, crushers, None, {}, luck, rocks, dispatch)
    # {(truck, number of its visit): part}. The drive after that visit may not reach that part of the drive, "end" or
    # "area", before the area opens.
    held = {}
    # With traffic a run takes much longer. So first find who must wait on empty roads: traffic only makes trucks later.
    visits = hold_back(without_traffic(hauls), load, seconds, spots, crushers, closure, held, luck)
    if any(haul.loaded_way for haul in hauls):
        visits = hold_back(hauls, load, seconds, spots, crushers, closure, held, luck)
    return visits


def hold_back(hauls, load, seconds, spots, crushers, closure, held, luck):
    """Plays the shift, adding to "held", until no truck is inside the closed ground."""
    wider = closure.for_slow_drives(SLOWEST_DRIVE) if luck else closure
    while True:
        visits = play(hauls, load, seconds, spots, crushers, wider, held, luck)
        caught = first_caught(visits, hauls, wider) or first_late(visits, closure)
        if not caught:
            return visits
        truck, number, visit = caught
        way = closure.drives[visit.haul][0 if visit.at_shovel else 1]
        if visit.go < closure.opens and not way.from_inside and caught_on_the_way(visit, closure):
            held[truck, number] = "area"
            continue
        if not number:
            raise PlanError(f"A truck that starts the shift at '{hauls[visit.haul].shovel}' would still be inside the blast "
                            "area when it closes. Blast later, or give that shovel fewer trucks.")
        held[truck, number - 1] = "end"


def first_caught(visits, hauls, closure):
    """(truck, number of the visit, visit) for the first truck inside the closed ground, or None."""
    numbers, starts = {}, {}
    for v in visits:
        numbers[v.truck] = number = numbers.get(v.truck, -1) + 1
        place = hauls[v.haul].shovel if v.at_shovel else hauls[v.haul].dump
        ahead = starts.setdefault(place, [])  # when the trucks that came before it are served
        loaded, empty = closure.drives[v.haul]
        out, back = (loaded, empty) if v.at_shovel else (empty, loaded)
        if v.arrive < closure.opens:
            if out.from_inside:
                if v.go > closure.closes or closure.go(out.inside, v.go) > v.go:
                    return v.truck, number, v
            elif v.start > max(v.arrive, closure.closes):  # in a queue while the area is closed
                since = max(v.arrive, closure.closes)
                if (1 + sum(start > since for start in ahead)) * closure.truck_gap_m > back.queue_room_m:
                    return v.truck, number, v
        ahead.append(v.start)
    return None


def caught_on_the_way(visit, closure):
    """True if other trucks made this one so late that it was inside the closed ground."""
    inside = closure.drives[visit.haul][0 if visit.at_shovel else 1].inside
    return visit.behind > 0 and any(visit.way.when(start) < closure.opens and visit.way.when(end, leaves=True) > closure.closes
                                    for start, end in inside)


def first_late(visits, closure):
    """Like first_caught(), for trucks that were held up on the road."""
    numbers = {}
    for v in visits:
        numbers[v.truck] = number = numbers.get(v.truck, -1) + 1
        if caught_on_the_way(v, closure):
            return v.truck, number, v
    return None


def play(hauls, load, seconds, spots, crushers, closure, held, luck=None, rocks=None, dispatch=None):
    """One run of the shift. simulate() says what the arguments are."""
    for place, crusher in crushers.items():
        fullest = load.payload_t * (1 + BUCKET if luck else 1)
        if crusher.hopper_t < fullest:
            raise PlanError(f"The hopper at '{place}' holds {crusher.hopper_t:g} t, less than one truckload of "
                            f"{'up to ' if luck else ''}{fullest:.1f} t. No truck could tip.")
    empty_at = dict.fromkeys(crushers, 0.0)  # when each hopper runs empty, if nothing more is tipped
    at_shovel = load.to_load_seconds + load.load_seconds
    if len(hauls) * seconds / at_shovel > MOST_LOADS:
        raise PlanError("The loading time is too short for a shift this long. Use a shorter shift.")

    home = [i for i, haul in enumerate(hauls) for _ in range(haul.trucks)]  # truck number -> haul at the start
    owner = list(home)  # and now
    board = Board(dispatch, hauls, load) if dispatch else None
    slower = AVERAGE_DRIVE if luck else 1.0
    place_in_haul = [k for haul in hauls for k in range(haul.trucks)]
    carried = [0.0] * len(owner)
    free = {haul.shovel: [0.0] for haul in hauls}  # when each spot is next free
    free.update({haul.dump: [0.0] * int(spots.get(haul.dump, 1)) for haul in hauls})
    events = [(0.0, truck, True) for truck in range(len(owner))]  # (arrival, truck, at its shovel)
    visits, numbers = [], [0] * len(owner)
    traffic, driving = Traffic(not hauls[0].loaded_way, rocks), {}  # truck -> its Drive
    tipped = {}  # truck -> (its visit, its luck), until it is told where to go
    last_go = {}  # (haul, at its shovel, next haul) -> when the last truck that waited to take that road drove off

    def set_off(i, go, chance):
        """Visit i is done, and its truck drives on from "go"."""
        v = visits[i]
        haul, truck, loading = hauls[v.haul], v.truck, v.at_shovel
        back = dispatch.backs[v.haul][v.to] if dispatch and not loading else None
        plan = None
        if rocks:
            usual = rocks.detours.usual(v.haul, loading, v.to)
            plan, until = rocks.choose(usual, 0, go)
            if plan is not usual or until:
                rocks.note(truck, go, usual, 0, plan, until)
            if until:
                road = v.haul, loading, v.to
                go = last_go[road] = max(until, last_go.get(road, 0) + APART_S)
        drive = (back.seconds if back else haul.loaded_seconds if loading else haul.empty_seconds) * chance.drive
        visits[i] = v = replace(v, go=go, drive=drive)
        roads = plan.way if plan else () if traffic.free else back.way if back else haul.loaded_way if loading else haul.empty_way
        if roads:
            driving[truck] = Drive(roads, chance.drive, truck, go, plan=plan)
            visits[i] = replace(v, way=driving[truck])
            heappush(events, (go, truck, ON_ROAD))
        else:
            heappush(events, (go + drive, truck, not loading))

    while events:
        arrive, truck, loading = heappop(events)
        if loading == TIPPED:
            i, chance = tipped.pop(truck)

            def reach(to):
                if not rocks:
                    return arrive + dispatch.backs[visits[i].haul][to].seconds * slower
                plan, until = rocks.choose(rocks.detours.usual(visits[i].haul, False, to), 0, arrive)
                return max(arrive, until or 0) + plan.seconds * slower
            owner[truck], steered = board.choose(truck, arrive, reach)
            visits[i] = replace(visits[i], to=owner[truck], steered=steered)
            set_off(i, arrive, chance)
            continue
        if loading == ON_ROAD:
            one = driving[truck]
            if rocks:
                before = one.plan
                one.plan, until = rocks.choose(before, len(one.passed), arrive)
                if one.plan is not before or until:
                    rocks.note(truck, arrive, before, len(one.passed), one.plan, until)
                one.way = one.plan.way
                if until:
                    one.waits.append((arrive, until))
                    heappush(events, (until, truck, ON_ROAD))
                    continue
            for drive, end in traffic.enter(one, arrive):
                there = len(drive.passed) == len(drive.way)
                heappush(events, (end, drive.truck, numbers[drive.truck] % 2 == 0 if there else ON_ROAD))
            continue
        if arrive >= seconds:  # but trucks that are still driving finish their drive
            continue
        haul = hauls[owner[truck]]
        place, moving, serving, planned = (
            (haul.shovel, load.to_load_seconds, load.load_seconds, haul.loaded_seconds) if loading
            else (haul.dump, load.to_dump_seconds, load.dump_seconds, haul.empty_seconds))
        chance = luck.at(hauls[home[truck]].shovel, place_in_haul[truck], numbers[truck]) if luck else PLANNED
        moving, serving = moving * chance.place, serving * chance.serve
        if loading:
            carried[truck] = load.payload_t * chance.payload
        tonnes = carried[truck]
        start = max(arrive, heappop(free[place]))  # the spot that is free first
        if not loading and place in crushers:
            crusher = crushers[place]
            room_at = empty_at[place] - crusher.seconds_for(crusher.hopper_t - tonnes)
            start = max(start, room_at - moving)
            empty_at[place] = max(empty_at[place], start + moving) + crusher.seconds_for(tonnes)
        ready = start + moving
        leave = ready + serving
        heappush(free[place], leave)
        go = leave
        if closure:
            way = closure.drives[owner[truck]][0 if loading else 1]
            part = held.get((truck, numbers[truck]))
            if part:  # luck and traffic can only make it later
                go = max(go, closure.opens - (planned if part == "end" else way.inside[0][0]))
            if not way.from_inside:  # nobody waits inside. first_caught() sees to those
                go = closure.go(way.inside, go)
            if go > leave:  # any later start is safe too, because the area has opened by the time it gets there
                road = owner[truck], loading, owner[truck]
                go = last_go[road] = max(go, last_go.get(road, 0) + closure.apart_s)
        numbers[truck] += 1
        visits.append(Visit(truck, owner[truck], loading, arrive, start, leave, go, ready, 0.0, tonnes, to=owner[truck]))
        if board and loading:
            board.arrived(owner[truck], truck, start, leave)
        if board and not loading:
            tipped[truck] = len(visits) - 1, chance
            heappush(events, (leave, truck, TIPPED))
        else:
            set_off(len(visits) - 1, go, chance)
    traffic.check()
    return [with_delay(v, rocks and rocks.detours.usual(v.haul, v.at_shovel, v.to)) if v.way else v for v in visits]


ON_ROAD, TIPPED = 2, 3  # events that are not an arrival at a shovel (True) or a dump (False)


def with_delay(visit, usual=None):
    """The visit with the time that its drive really took. usual: the Plan it would follow without rockfalls."""
    way = visit.way
    took = way.end - visit.go
    if not usual:
        behind = took - visit.drive
        return visit if behind < 1e-6 else replace(visit, drive=took, behind=behind)
    on_road = way.waits + [block for passed in way.passed for block in passed.blocks]
    behind = took - way.slow * way.plan.seconds - sum(end - start for start, end in on_road)
    blocks = ([(visit.leave, visit.go)] if visit.go > visit.leave else []) + on_road
    return replace(visit, drive=took, behind=behind if behind > 1e-6 else 0.0, blocks=tuple(blocks),
                   plan=None if way.plan is usual else way.plan)


def crushed(crusher, tipped, end):
    """What a crusher did by the end. tipped: (when it landed in the hopper, tonnes) for each load."""
    empty_at = busy = 0.0
    for landed, tonnes in sorted(tipped):
        begin = max(empty_at, landed)
        empty_at = begin + crusher.seconds_for(tonnes)
        busy += min(empty_at, end) - min(begin, end)
    done = busy * crusher.rate_t_per_h / 3600
    return CrusherResult(crusher, done, max(0.0, sum(tonnes for _, tonnes in tipped) - done), 100 * busy / end)


def run(truck, hauls, load, shift, luck=None):
    """Simulate a shift and add everything up. Nothing after the end is counted."""
    end = shift.seconds
    rocks = Rocks(shift.rocks.falls(luck, end), shift.rocks.detours) if shift.rocks else None
    visits = simulate(hauls, load, end, shift.spots, shift.crushers, shift.closure, luck, rocks, shift.dispatch)
    results = []
    dump_busy = {haul.dump: 0.0 for haul in hauls}
    for i, haul in enumerate(hauls):
        mine = [v for v in visits if v.haul == i]
        wait = {True: 0.0, False: 0.0}
        held = (sum(clipped(v.blocks, end) for v in mine) if rocks
                else sum(min(v.go, end) - min(v.leave, end) for v in mine))
        busy = {True: 0.0, False: 0.0}
        another = 0.0  # seconds of driving on other ways than the usual ones
        fuel = Fuel(0, 0, 0)
        driven = {True: 0.0, False: 0.0}  # seconds of the planned drive. A slow truck does the same work, and idles the rest
        for v in mine:
            wait[v.at_shovel] += min(v.start, end) - v.arrive
            busy[v.at_shovel] += min(v.leave, end) - min(v.start, end)
            if v.drive:
                share = min(max(end - v.go, 0) / v.drive, 1)
                other = v.plan or shift.dispatch and not v.at_shovel and shift.dispatch.backs[v.haul][v.to]
                if other:
                    another += share * other.seconds
                    fuel += other.fuel * share
                else:
                    driven[v.at_shovel] += share * (haul.loaded_seconds if v.at_shovel else haul.empty_seconds)
        # Every moment of a truck belongs to the haul of its last visit.
        worked = math.fsum(min(v.go + v.drive, end) - v.arrive for v in mine) if shift.dispatch else haul.trucks * end
        done = [v.tonnes for v in mine if not v.at_shovel and v.leave <= end + 1e-6]
        trips, tonnes = len(done), math.fsum(done)
        dump_busy[haul.dump] += busy[False]
        round_trip = (haul.loaded_seconds + haul.empty_seconds) * (AVERAGE_DRIVE if luck else 1) + load.fixed_seconds
        balanced = round_trip / (load.to_load_seconds + load.load_seconds)
        fuel += fuel_used(truck, worked - driven[True] - driven[False] - another, 0)  # idling when not driving
        for loaded, seconds, litres in ((True, haul.loaded_seconds, haul.loaded_fuel),
                                        (False, haul.empty_seconds, haul.empty_fuel)):
            if seconds:
                fuel += litres * (driven[loaded] / seconds)
        if shift.fuel_l_per_h is not None:
            fuel = Fuel(1, 1, 1) * (shift.fuel_l_per_h * worked / 3600)
        behind = [v.behind for v in mine if v.go + v.drive <= end]
        arrivals = {side: sum(v.at_shovel == side for v in mine) or 1 for side in (True, False)}
        results.append(HaulResult(
            haul=haul, trips=trips, tonnes=tonnes, solid_m3=tonnes / load.payload_t * load.solid_m3,
            match_factor=worked / end / balanced, average_trucks=worked / end, balanced_trucks=balanced, round_trip_seconds=round_trip,
            shovel_busy_percent=100 * busy[True] / end,
            shovel_wait_seconds=wait[True] / arrivals[True], dump_wait_seconds=wait[False] / arrivals[False],
            waiting_percent=100 * (wait[True] + wait[False] + held) / (worked or 1), fuel=fuel,
            behind_seconds=2 * math.fsum(behind) / (len(behind) or 1)))
    percent = {dump: 100 * busy / end / shift.spots.get(dump, 1) for dump, busy in dump_busy.items()}
    # Only loads that count as moved, so that moved = crushed + left in the hopper.
    crushers = {place: crushed(crusher, [(v.ready, v.tonnes) for v in visits if not v.at_shovel
                                         and hauls[v.haul].dump == place and v.leave <= end + 1e-6], end)
                for place, crusher in shift.crushers.items()}
    waits, stopped = {}, {}
    for v in visits:
        if rocks:
            if waited := clipped(v.blocks, end):
                stopped[v.truck] = stopped.get(v.truck, 0) + waited
        elif v.go > v.leave and v.leave < end:
            waits[v.truck] = waits.get(v.truck, 0) + min(v.go, end) - v.leave
    return FleetResult(tuple(results), percent, tuple(visits), crushers, len(waits), sum(waits.values()),
                       rocks and RockResult(rocks.falls, sum(v.plan is not None and v.go < end for v in visits),
                                            len(stopped), sum(stopped.values()), rock_events(rocks, visits)))


def clipped(blocks, end):
    """Seconds of these waits before the end of the shift."""
    return sum(min(b, end) - min(a, end) for a, b in blocks)


def lucks(load, shifts, seed):
    """The random numbers of each shift. None stands for the planned times."""
    if shifts != int(shifts) or not 0 <= shifts <= MOST_SHIFTS:
        raise PlanError(f"The number of random shifts must be a whole number from 0 to {MOST_SHIFTS}.")
    return [Luck(f"{seed}/{number}", load.passes) for number in range(int(shifts))] or [None]


def run_many(truck, hauls, load, shift, chances):
    return [run(truck, hauls, load, shift, luck) for luck in chances]


@dataclass(frozen=True)
class Summary:
    """Several random shifts. 8 out of 10 moved between low and high."""
    mean: float
    low: float
    high: float
    lowest: int  # which shift moved the least
    typical: int  # which shift is closest to the average
    highest: int


def summary(results):
    tonnes = [result.tonnes for result in results]
    mean, ordered, last = math.fsum(tonnes) / len(tonnes), sorted(tonnes), len(tonnes) - 1
    order = range(len(tonnes))
    return Summary(mean, ordered[round(0.1 * last)], ordered[round(0.9 * last)], min(order, key=tonnes.__getitem__),
                   min(order, key=lambda i: abs(tonnes[i] - mean)), max(order, key=tonnes.__getitem__))


@dataclass(frozen=True)
class Row:
    """What another number of trucks at one shovel would do. An average when there are several shifts."""
    trucks: int
    tonnes: float  # of the whole fleet
    shovel_busy_percent: float
    waiting_percent: float


def try_trucks(truck, hauls, load, shift, index, chances=(None,)):
    """A Row for each of several numbers of trucks at one shovel. The other shovels keep theirs."""
    here = hauls[index]
    balanced = run(truck, [here], load, replace(shift, closure=None, rocks=None, dispatch=None, crushers={}), chances[0]).hauls[0].balanced_trucks
    most = min(MOST_TRUCKS, max(here.trucks, math.ceil(1.25 * balanced)))
    step = math.ceil(most / ROWS)
    rows = []
    for trucks in sorted({*range(step, most + 1, step), here.trucks}):
        changed = [*hauls[:index], replace(here, trucks=trucks), *hauls[index + 1:]]
        try:
            results = run_many(truck, changed, load, shift, chances[:TABLE_SHIFTS])
        except PlanError:  # too many to clear out in time for the blast
            if trucks == here.trucks:
                raise
            continue
        mean = lambda value: math.fsum(map(value, results)) / len(results)
        rows.append(Row(trucks, mean(lambda r: r.tonnes), mean(lambda r: r.hauls[index].shovel_busy_percent),
                        mean(lambda r: r.hauls[index].waiting_percent)))
    return rows
