"""Simulate a shift: several shovels, each with its own trucks, sharing the dumps.

This is a discrete-event simulation. Time jumps from one arrival to the next, and a heap keeps
the next arrival on top. A truck that arrives waits for a free spot, is served, drives to the
other end of its haul, and arrives there. Trucks are served in the order they arrive.

Simplified: trucks do not hold each other up on the road, every load takes the same time, and
the next truck moves into a spot only when the last one has left it.
"""

import math
from dataclasses import dataclass, field, replace
from heapq import heappop, heappush

from harp.compare import PlanError, find_place, quickest
from harp.fuel import Fuel, fuel_used

# Limits, chosen by us to catch typing mistakes and to keep one run short.
MOST_TRUCKS = 100  # for each shovel
MOST_HAULS = 20
MOST_HOURS = 24
MOST_SPOTS = 20
MOST_LOADS = 10_000
BUSY = 90  # percent. Chosen by us: above this, say that a dump may be holding the trucks up
ROWS = 8  # about how many truck numbers to compare


@dataclass(frozen=True)
class Haul:
    """The trucks of one shovel and the round trip they drive."""
    shovel: str
    dump: str
    trucks: int  # working, not broken down
    loaded_seconds: float
    empty_seconds: float
    loaded_fuel: Fuel = Fuel(0, 0, 0)
    empty_fuel: Fuel = Fuel(0, 0, 0)
    metres: float = 0.0  # there and back


@dataclass(frozen=True)
class Visit:
    """One truck at a shovel or a dump. Times are seconds from the start of the shift."""
    truck: int
    haul: int  # its place in the list of hauls
    at_shovel: bool
    arrive: float
    start: float  # when the truck in front has left
    leave: float


@dataclass(frozen=True)
class Shift:
    """Everything that is asked for."""
    hours: float = 8.0
    availability_percent: float = 100.0  # share of the trucks that are not broken down
    utilisation_percent: float = 100.0  # share of the shift that is worked
    spots: dict = field(default_factory=dict)  # trucks that can dump at once, where it is not 1

    def __post_init__(self):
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


@dataclass(frozen=True)
class FleetResult:
    hauls: tuple
    dump_busy_percent: dict
    visits: tuple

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
                          there.metres + back.metres))
    for dump in shift.spots:
        if dump not in {h.dump for h in hauls}:
            raise PlanError(f"No trucks dump at '{dump}', so its dump spots cannot be set.")
    return hauls


def simulate(hauls, load, seconds, spots=None):
    """Every visit, in the order the trucks arrive. All trucks start empty at their shovel."""
    spots = spots or {}
    at_shovel = load.to_load_seconds + load.load_seconds
    at_dump = load.to_dump_seconds + load.dump_seconds
    if len(hauls) * seconds / at_shovel > MOST_LOADS:
        raise PlanError("The loading time is too short for a shift this long. Use a shorter shift.")

    owner = [i for i, haul in enumerate(hauls) for _ in range(haul.trucks)]  # truck number -> haul
    free = {haul.shovel: [0.0] for haul in hauls}  # when each spot is next free
    free.update({haul.dump: [0.0] * int(spots.get(haul.dump, 1)) for haul in hauls})
    events = [(0.0, truck, True) for truck in range(len(owner))]  # (arrival, truck, at its shovel)
    visits = []
    while events and events[0][0] < seconds:
        arrive, truck, loading = heappop(events)
        haul = hauls[owner[truck]]
        place, service, drive = ((haul.shovel, at_shovel, haul.loaded_seconds) if loading
                                 else (haul.dump, at_dump, haul.empty_seconds))
        start = max(arrive, heappop(free[place]))  # the spot that is free first
        leave = start + service
        heappush(free[place], leave)
        visits.append(Visit(truck, owner[truck], loading, arrive, start, leave))
        heappush(events, (leave + drive, truck, not loading))
    return visits


def run(truck, hauls, load, shift):
    """Simulate a shift and add everything up. Nothing after the end is counted."""
    end = shift.seconds
    visits = simulate(hauls, load, end, shift.spots)
    results = []
    dump_busy = {haul.dump: 0.0 for haul in hauls}
    for i, haul in enumerate(hauls):
        mine = [v for v in visits if v.haul == i]
        wait = {True: 0.0, False: 0.0}
        busy = {True: 0.0, False: 0.0}
        driven = {True: 0.0, False: 0.0}  # seconds, after leaving the shovel or the dump
        for v in mine:
            wait[v.at_shovel] += min(v.start, end) - v.arrive
            busy[v.at_shovel] += min(v.leave, end) - min(v.start, end)
            driven[v.at_shovel] += min(max(end - v.leave, 0), haul.loaded_seconds if v.at_shovel else haul.empty_seconds)
        trips = sum(not v.at_shovel and v.leave <= end + 1e-6 for v in mine)
        dump_busy[haul.dump] += busy[False]
        round_trip = haul.loaded_seconds + haul.empty_seconds + load.fixed_seconds
        balanced = round_trip / (load.to_load_seconds + load.load_seconds)
        fuel = fuel_used(truck, haul.trucks * end - driven[True] - driven[False], 0)  # idling when not driving
        for loaded, seconds, litres in ((True, haul.loaded_seconds, haul.loaded_fuel),
                                        (False, haul.empty_seconds, haul.empty_fuel)):
            if seconds:
                fuel += litres * (driven[loaded] / seconds)
        arrivals = {side: sum(v.at_shovel == side for v in mine) or 1 for side in (True, False)}
        results.append(HaulResult(
            haul=haul, trips=trips, tonnes=trips * load.payload_t, solid_m3=trips * load.solid_m3,
            match_factor=haul.trucks / balanced, balanced_trucks=balanced, round_trip_seconds=round_trip,
            shovel_busy_percent=100 * busy[True] / end,
            shovel_wait_seconds=wait[True] / arrivals[True], dump_wait_seconds=wait[False] / arrivals[False],
            waiting_percent=100 * (wait[True] + wait[False]) / (haul.trucks * end), fuel=fuel))
    percent = {dump: 100 * busy / end / shift.spots.get(dump, 1) for dump, busy in dump_busy.items()}
    return FleetResult(tuple(results), percent, tuple(visits))


def try_trucks(truck, hauls, load, shift, index):
    """[(trucks, result)] for other numbers of trucks at one shovel. The other shovels keep theirs."""
    here = hauls[index]
    balanced = run(truck, [here], load, shift).hauls[0].balanced_trucks
    most = min(MOST_TRUCKS, max(here.trucks, math.ceil(1.25 * balanced)))
    step = math.ceil(most / ROWS)
    rows = []
    for trucks in sorted({*range(step, most + 1, step), here.trucks}):
        changed = [*hauls[:index], replace(here, trucks=trucks), *hauls[index + 1:]]
        rows.append((trucks, run(truck, changed, load, shift)))
    return rows
