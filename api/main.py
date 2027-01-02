"""The HARP API: plans routes for the website.

Run:  .venv\\Scripts\\python -m uvicorn api.main:app --port 8000
Then open http://127.0.0.1:8000/docs to try it.

Nothing a user sends is stored. A user's own map is sent with every request.
"""

import hashlib
import json
import math
import os
import threading
import time
from collections import OrderedDict, deque
from contextlib import contextmanager
from dataclasses import dataclass, replace
from functools import lru_cache
from importlib.resources import files
from typing import Annotated, Literal

from anyio import from_thread
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field

import harp
from harp.blast import Blast
from harp.breakdown import Rates, with_breakdowns
from harp.cheapest import SAME, cheapest
from harp.checker import check
from harp.compare import PlanError, compare, fill, find_place, prepare, quickest, usual_load
from harp.cost import PARTS, RUNNING, Prices, average_fuel, owned, shift_cost
from harp.dispatch import MARGIN_LOADS, RULES, with_dispatch
from harp.fair import compare_dispatch
from harp.fleet import (MOST_HAULS, MOST_SHIFTS, TABLE_SHIFTS, Shift, lucks, plan_hauls, run, summary, try_trucks, with_blast, with_crushers,
                        still_wanted, without_traffic)
from harp.fuel import Fuel
from harp.loader import load_bingham, read_files, read_harp, to_harp
from harp.loading import Loading, LoadingError
from harp.luck import NORMAL_SHIFTS
from harp.rockfall import MOST_ROCKFALLS, NORMAL_CLEAR_MIN, Rockfall, spot, with_rockfalls
from harp.network import MapError
from harp.truck import load_truck

# Limits, so one request cannot tie up a small server. All chosen by us, not measured needs.
MAX_BODY_BYTES = 5_000_000  # the Bingham map is under 1 MB
MAX_POINTS = 30_000  # Bingham has about 10,000
MAX_KM = 500  # Bingham has under 100
MAX_PROBLEMS = 50  # listed in one answer
WAIT_SECONDS = 20  # how long a request may wait to plan a route before being told the server is busy
# Shifts and searches take all of a small server, so they are played one at a time. A browser gives up on an answer after about
# 5 minutes, so waiting for a turn is cut off well before that.
TURN_SECONDS = 200
MOST_WAITING = 8  # for a turn

BINGHAM_TEXT = files("harp").joinpath("data", "bingham.json").read_bytes()
BINGHAM = load_bingham()
TRUCK = load_truck()
USUAL_PAYLOAD = fill(TRUCK, Loading())[1].payload_t
FOLDER = os.environ.get("HARP_SAVED") or None  # where Bingham's road answers are kept
# A browser never sends the "/" at the end of an address, so one that was copied with it must still match.
WEBSITES = [site.strip().rstrip("/") for site in os.environ.get("HARP_WEBSITES", "http://localhost:5173").split(",") if site.strip()]

planning = threading.Lock()  # planning is heavy and remembers its work, so one at a time
line = deque()  # who plays shifts now (the first) and who waits, in order
moved = threading.Condition()  # tells them that the line has moved


class Failure(Exception):
    def __init__(self, status, *problems):
        self.status, self.problems = status, list(problems)


class Abandoned(Exception):
    """Whoever asked has gone: they closed the page, or changed the question."""


class Limits(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoadingRequest(Limits):
    """Rock and loading. Anything left out keeps its usual value. The limits are in harp/loading.py."""
    solid_density: float | None = Field(None, allow_inf_nan=False, description="Tonnes for each solid cubic metre.")
    swell_percent: float | None = Field(None, allow_inf_nan=False)
    fill_percent: float | None = Field(None, allow_inf_nan=False)
    bucket_m3: float | None = Field(None, allow_inf_nan=False)
    passes: int | None = Field(None, description="Leave out to use as many as fit.")
    pass_seconds: float | None = Field(None, allow_inf_nan=False)
    load_seconds: float | None = Field(None, allow_inf_nan=False, description="The whole loading time, in place of passes x seconds.")
    to_load_seconds: float | None = Field(None, allow_inf_nan=False)
    to_dump_seconds: float | None = Field(None, allow_inf_nan=False)
    dump_seconds: float | None = Field(None, allow_inf_nan=False)


class DriveRequest(Limits):
    """What every kind of plan needs."""
    map: dict | None = Field(None, description="A HARP map. Leave out for Bingham Canyon.")
    driving: Literal["safe", "ultra-safe"] = "safe"
    speed_limit_kmh: float | None = Field(None, gt=0, le=100, allow_inf_nan=False)
    max_grade_percent: float | None = Field(None, gt=0, le=30, allow_inf_nan=False)
    closed: list[str] = Field(default_factory=list, max_length=1000, description="Road ids to close for this plan.")
    loading: LoadingRequest = Field(default_factory=LoadingRequest)


class PlanRequest(DriveRequest):
    start: str = Field(max_length=200)
    end: str = Field(max_length=200)
    load: Literal["loaded", "empty"] | None = Field(None, description="Normally loaded from a shovel, otherwise empty.")


class HaulRequest(Limits):
    shovel: str = Field(max_length=200)
    dump: str = Field(max_length=200)
    trucks: int


class CrusherRequest(Limits):
    """Anything left out keeps its usual value: the map's own limit, or harp/data/crusher.json."""
    rate_t_per_h: float | None = Field(None, allow_inf_nan=False)
    hopper_t: float | None = Field(None, allow_inf_nan=False)


class BlastRequest(Limits):
    """A planned blast. The normal values and their sources are in harp/data/blast.json."""
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)
    minute: float = Field(allow_inf_nan=False, description="Minutes from the start of the shift.")
    clear_m: float = Field(Blast.clear_m, allow_inf_nan=False)
    close_before_min: float = Field(Blast.close_before_min, allow_inf_nan=False)
    reopen_after_min: float = Field(Blast.reopen_after_min, allow_inf_nan=False)


class PickedRockfall(Limits):
    """Rock on a road, in every random shift."""
    road: str
    minute: float = Field(allow_inf_nan=False, description="Minutes from the start of the shift.")
    at: float = Field(0.5, allow_inf_nan=False, description="Share of the road's length, from its start.")


class RockfallsRequest(Limits):
    """Pretend rockfalls. The normal values are assumed: harp/data/rockfall.json."""
    picked: list[PickedRockfall] = Field(default_factory=list, max_length=MOST_ROCKFALLS)
    number: int = Field(0, description="Random rockfalls in each shift, on the roads the trucks use.")
    clear_min: float = Field(NORMAL_CLEAR_MIN, allow_inf_nan=False, description="Minutes until a road is cleared.")


class DispatchRequest(Limits):
    """Trucks are told their next shovel each time they have tipped. See harp/dispatch.py."""
    rule: Literal[RULES] = Field(RULES[0], description="soonest: where loading starts first. queue: the shortest wait there. idle: the shovel that runs out of trucks first.")
    ratio: float | None = Field(None, allow_inf_nan=False, description="Tonnes of waste for each tonne of ore. None: what the fixed trucks move.")
    margin_loads: float = Field(MARGIN_LOADS, allow_inf_nan=False, description="Truckloads of imbalance that are allowed. Assumed.")


class BreakdownsRequest(Limits):
    """Trucks and shovels break down during the shift. Average hours. The normal values and their source are in harp/data/breakdown.json."""
    truck_between_h: float = Field(Rates.truck_between_h, allow_inf_nan=False, description="A truck's hours from a repair to its next breakdown.")
    truck_repair_h: float = Field(Rates.truck_repair_h, allow_inf_nan=False)
    shovel_between_h: float = Field(Rates.shovel_between_h, allow_inf_nan=False)
    shovel_repair_h: float = Field(Rates.shovel_repair_h, allow_inf_nan=False)
    patience_min: float = Field(Rates.patience_min, allow_inf_nan=False, description="Minutes until a supervisor sends trucks away from a broken shovel. Assumed.")


class PricesRequest(Limits):
    """US dollars. Anything left out keeps its usual price. The prices and their sources are in harp/data/cost.json."""
    fuel_per_l: float | None = Field(None, allow_inf_nan=False)
    driver_per_h: float | None = Field(None, allow_inf_nan=False)
    tyre_price: float | None = Field(None, allow_inf_nan=False, description="One tyre. A truck has 6.")
    tyre_life_h: float | None = Field(None, allow_inf_nan=False, description="Leave out for a range.")
    repairs_per_h: float | None = Field(None, allow_inf_nan=False, description="Leave out for a range. Assumed.")
    truck_price: float | None = Field(None, allow_inf_nan=False)
    truck_resale: float | None = Field(None, allow_inf_nan=False)
    truck_life_h: float | None = Field(None, allow_inf_nan=False)
    hours_a_year: float | None = Field(None, allow_inf_nan=False)
    interest_percent: float | None = Field(None, allow_inf_nan=False, description="With insurance.")
    shovel_per_h: float | None = Field(None, allow_inf_nan=False, description="One shovel with its operator. Assumed.")


class FleetRequest(DriveRequest):
    """A shift. The limits are in harp/fleet.py."""
    hauls: list[HaulRequest] = Field(min_length=1, max_length=MOST_HAULS)
    hours: float = Field(Shift.hours, allow_inf_nan=False)
    availability_percent: float = Field(100, allow_inf_nan=False, description="Share of the trucks not broken down when the shift starts.")
    utilisation_percent: float = Field(100, allow_inf_nan=False, description="Share of the shift that is worked.")
    dump_spots: dict[str, int] = Field(default_factory=dict, max_length=MOST_HAULS, description="Trucks that can dump at once. Normally 1.")
    crushers: dict[str, CrusherRequest] = Field(default_factory=dict, max_length=MOST_HAULS, description="Limits of the crushers in use.")
    blast: BlastRequest | None = None
    rockfalls: RockfallsRequest | None = None
    dispatch: DispatchRequest | None = None
    breakdowns: BreakdownsRequest | None = None
    prices: PricesRequest = Field(default_factory=PricesRequest)
    fuel_l_per_h: float | None = Field(None, allow_inf_nan=False, description="Measured litres for each hour a truck works. Left out: estimated.")
    shifts: int = Field(NORMAL_SHIFTS, description="Random shifts to play. 0: every load and drive takes its planned time.")
    seed: int = Field(1, ge=0, le=1_000_000_000, description="Another number gives other random shifts.")
    show: Literal["typical", "lowest", "highest"] | Annotated[int, Field(ge=0, lt=MOST_SHIFTS)] = Field(
        "typical", description="Which of the random shifts to describe in full. A number, from 0, keeps the same one after a change.")
    traffic: bool = Field(True, description="Trucks do not overtake, and keep a safe gap. False: they pass each other freely.")


class NumbersRequest(FleetRequest):
    shovel: str = Field(description="Try other numbers of trucks here.")


class CheapestRequest(FleetRequest):
    target_t: float | None = Field(None, allow_inf_nan=False, description="Tonnes to move in the shift. Left out: the cheapest tonne counts.")


class CheckRequest(Limits):
    map: dict


class MapFile(Limits):
    name: str = Field(max_length=300)
    text: str


class OpenRequest(Limits):
    files: list[MapFile] = Field(min_length=1, max_length=10)


class BodyLimit:
    """Refuses a body that is too big, without reading all of it."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        chunks, size = [], 0
        while True:
            message = await receive()
            if message["type"] != "http.request":
                return  # the user left
            size += len(message.get("body", b""))
            if size > MAX_BODY_BYTES:
                answer = problems_answer(413, [f"That is too big. The limit is {MAX_BODY_BYTES // 1_000_000} MB."])
                return await answer(scope, receive, send)
            chunks.append(message.get("body", b""))
            if not message.get("more_body"):
                break
        whole = {"type": "http.request", "body": b"".join(chunks), "more_body": False}

        async def replay():
            nonlocal whole
            if whole:
                message, whole = whole, None
                return message
            return await receive()
        await self.app(scope, replay, send)


def problems_answer(status, problems):
    extra = len(problems) - MAX_PROBLEMS
    shown = problems[:MAX_PROBLEMS] + ([f"And {extra} more."] if extra > 0 else [])
    return JSONResponse({"problems": shown}, status)


app = FastAPI(title="HARP", version=harp.__version__,
              description="Haul truck route planner. A prototype: not for real operating or safety decisions.")
app.add_middleware(BodyLimit)
app.add_middleware(GZipMiddleware, minimum_size=2000, compresslevel=5)  # routes shrink to about a third
app.add_middleware(CORSMiddleware, allow_origins=WEBSITES, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.exception_handler(Failure)
def failure(request: Request, error: Failure):
    return problems_answer(error.status, error.problems)


@app.exception_handler(Abandoned)
def abandoned(request: Request, error: Abandoned):
    return Response(status_code=499)  # nobody is left to read it


@app.exception_handler(MapError)
def map_error(request: Request, error: MapError):
    return problems_answer(422, error.problems)


@app.exception_handler(PlanError)
def plan_error(request: Request, error: PlanError):
    return problems_answer(422, [str(error)])


@app.exception_handler(RequestValidationError)
def bad_request(request: Request, error: RequestValidationError):
    return problems_answer(422, [f"{'.'.join(str(x) for x in e['loc'][1:]) or 'request'}: {e['msg']}"
                                 for e in error.errors()])


@app.get("/", include_in_schema=False)
def home():
    return RedirectResponse("/docs")


@app.get("/api/health")
async def health():
    """Also used to wake the server up. async, so it answers even when every worker thread waits for its turn to plan."""
    return {"ready": True, "version": harp.__version__}


@app.get("/api/map")
def bingham():
    """The Bingham Canyon map, with its sources and licence."""
    return Response(BINGHAM_TEXT, media_type="application/json", headers={"Cache-Control": "public, max-age=3600"})


@app.post("/api/check")
def check_map(request: CheckRequest):
    """Warnings about a map that can be used. Problems (422) if it cannot."""
    network = read_map(request.map)
    warnings = check(network)
    return {"name": network.name, "roads": len(network.roads), "places": list(network.places),
            "warnings": warnings[:MAX_PROBLEMS], "more_warnings": max(0, len(warnings) - MAX_PROBLEMS)}


@app.post("/api/open")
def open_map(request: OpenRequest):
    """Turn map files (.json or .csv) into a HARP map, with warnings. Nothing is stored."""
    network = small_enough(read_files([(file.name, file.text) for file in request.files]))
    warnings = check(network)
    return {"map": to_harp(network), "warnings": warnings[:MAX_PROBLEMS],
            "more_warnings": max(0, len(warnings) - MAX_PROBLEMS)}


@app.post("/api/plan")
def plan(request: PlanRequest):
    """The shortest and the fastest route between two places."""
    network = BINGHAM if request.map is None else read_map(request.map)
    load = request.load or usual_load(find_place(network, request.start))
    find_place(network, request.end)
    truck, filled = filled_truck(request)
    settings = drive_settings(request, load)
    with one_at_a_time():
        if request.map is None:
            text = bingham_answer(request.start, request.end, payload_for(load, filled), settings)
        else:
            text = answer(prepare(network, truck, *settings), request.start, request.end, request.driving)
    # Loading times do not change the route, so they are put in front of an answer that may be remembered.
    return Response(f'{{"loading": {json.dumps(describe_load(filled), allow_nan=False)}, {text[1:]}', media_type="application/json")


def fleet_plan(request):
    """What a FleetRequest asks for: (truck, load, its Trips, its hauls, its shift, the same shift without a blast, rockfalls or breakdowns,
    the hauls for fixed trucks)."""
    network = BINGHAM if request.map is None else read_map(request.map)
    truck, filled = filled_truck(request)
    shift = Shift(request.hours, request.availability_percent, request.utilisation_percent, request.dump_spots,
                  fuel_l_per_h=request.fuel_l_per_h)
    wanted = [(h.shovel, h.dump, h.trucks) for h in request.hauls]
    with one_at_a_time():
        trips = [bingham_trip(payload_for(load, filled), *drive_settings(request, load)) if request.map is None
                 else prepare(network, truck, *drive_settings(request, load)) for load in ("loaded", "empty")]
        hauls = plan_hauls(*trips, wanted, shift)
        without = shift = with_crushers(shift, network, hauls,
                                        {place: (c.rate_t_per_h, c.hopper_t) for place, c in request.crushers.items()})
        fixed = hauls
        if request.dispatch:
            if request.blast:
                raise PlanError("Use dispatch or a blast, but not both in one shift. HARP cannot yet keep a truck that changes its "
                                "shovel clear of a blast.")
            shift, hauls = with_dispatch(shift, hauls, trips, request.dispatch.rule, None, request.dispatch.margin_loads)
            without = shift
        if request.breakdowns:
            rates = Rates(**request.breakdowns.model_dump())
            fixed = with_breakdowns(replace(shift, dispatch=None), fixed, trips, rates, request.seed)[1]
            shift, hauls = with_breakdowns(shift, hauls, trips, rates, request.seed)
        if request.blast:
            shift = with_blast(shift, Blast(**request.blast.model_dump()), hauls, trips)
        if rocks := request.rockfalls:
            shift = with_rockfalls(shift, hauls, trips, [Rockfall(r.road, r.minute, rocks.clear_min, r.at) for r in rocks.picked],
                                   rocks.number, rocks.clear_min, request.seed)
            if shift.rocks:
                shift.rocks.detours.guard = one_at_a_time
    if not request.traffic:
        hauls, fixed = without_traffic(hauls), without_traffic(fixed)
    if request.dispatch:
        ratio = request.dispatch.ratio
        if ratio is None and shift.dispatch.both:
            results = play_all(request, truck, fixed, filled, replace(without, dispatch=None),
                               lucks(filled, request.shifts, request.seed), dispatch=None, rockfalls=None, breakdowns=None)
            ratio = waste_for_ore(results, network)
        shift, without = (replace(s, dispatch=replace(s.dispatch, ratio=ratio)) for s in (shift, without))
    return truck, filled, trips, hauls, shift, without, fixed


def waste_for_ore(results, network):
    """Tonnes of waste for each tonne of ore, over all these shifts. None: no ore, or no waste."""
    ore = waste = 0.0
    for r in results:
        for place, tonnes in r.moved_to.items():
            if network.places[place].kind == "crusher":
                ore += tonnes
            else:
                waste += tonnes
    return waste / ore if ore and waste else None


@dataclass(frozen=True)
class Played:
    """What is kept of one random shift."""
    tonnes: float
    moved_to: dict
    fuel: Fuel
    down_h: float
    broken: tuple  # (trucks, shovels) that broke down


played = OrderedDict()  # what was asked -> [Played]. So showing another shift, or adding a blast, need not play them all again
MOST_PLAYED = 8
remembering = threading.Lock()


def play_all(request, truck, hauls, filled, shift, chances, **changes):
    key = hashlib.sha256(request.model_copy(update={"show": "typical", "prices": None, **changes}).model_dump_json().encode()).digest()
    results = played.get(key)
    if results is None:
        results = []
        for luck in chances:
            result = run(truck, hauls, filled, shift, luck)
            moved_to = dict.fromkeys(result.dump_busy_percent, 0.0)
            for h in result.hauls:
                moved_to[h.haul.dump] += h.tonnes
            events = result.breaks.events if result.breaks else ()
            trucks = sum(e.truck is not None for e in events)
            results.append(Played(result.tonnes, moved_to, result.fuel, result.down_h, (trucks, len(events) - trucks)))
        with remembering:
            played[key] = results
            while len(played) > MOST_PLAYED:
                played.popitem(last=False)
    return results


@contextmanager
def my_turn(http):
    """Wait in line, then have the server's processor to yourself. A question whose asker has gone is dropped, in line or half done."""
    def still():
        if from_thread.run(http.is_disconnected):
            raise Abandoned

    busy = Failure(503, "The server is busy with other questions. Please try again in a few minutes.")
    mine, give_up = object(), time.monotonic() + TURN_SECONDS
    with moved:
        if len(line) > MOST_WAITING:
            raise busy
        line.append(mine)
    try:
        while line[0] is not mine:
            with moved:
                moved.wait(1)
            still()
            if time.monotonic() > give_up:
                raise busy
        still_wanted.set(still)  # only for this request
        yield
    finally:
        with moved:
            line.remove(mine)
            moved.notify_all()


@app.post("/api/fleet")
def fleet(request: FleetRequest, http: Request):
    """Simulate a shift, with queues at shovels and dumps and traffic on the roads. Trucks keep their shovel, unless there is dispatch."""
    prices = asked_prices(request)
    with my_turn(http):
        return shift_answer(request, prices)


def shift_answer(request, prices):
    truck, filled, trips, hauls, shift, without, fixed = fleet_plan(request)
    routes = [{"loaded": drive_points(trips[0], h.shovel, h.dump), "empty": drive_points(trips[1], h.dump, h.shovel)}
              for h in hauls]
    chances = lucks(filled, request.shifts, request.seed)
    results = play_all(request, truck, hauls, filled, shift, chances)
    seen = summary(results)
    number = request.show if isinstance(request.show, int) else getattr(seen, request.show)
    if number >= len(chances):
        raise PlanError(f"There is no random shift number {number + 1}. Only {len(chances)} are played.")
    result = run(truck, hauls, filled, shift, chances[number])
    rocks, dispatch, breaks = result.rocks, shift.dispatch, result.breaks
    average = lambda values: math.fsum(values) / len(results)
    detours, by_detour, found = [], {}, {}
    for i, v in enumerate(result.visits):
        if not v.plan and v.to == v.haul:
            continue
        key = v.plan or (v.haul, v.to, v.moved)
        if key not in found:
            found[key] = len(detours)
            start = hauls[v.haul].shovel if v.moved else hauls[v.haul].dump
            detours.append(route_points(trips[0 if v.at_shovel else 1], v.plan) if v.plan
                           else drive_points(trips[1], start, hauls[v.to].shovel))
        by_detour[i] = found[key]
    moved_to = {place: sum(r.moved_to[place] for r in results) / len(results) for place in result.dump_busy_percent}
    return {
        "loading": describe_load(filled), "worked_hours": round(shift.seconds / 3600, 3),
        "tonnes": round(result.tonnes, 1), "solid_m3": round(result.solid_m3, 1), "trips": result.trips,
        # Every random shift. The rest of this answer describes only one of them.
        "random": {"shifts": request.shifts, "seed": request.seed, "show": request.show, "number": number, "tonnes": [round(r.tonnes, 1) for r in results],
                   "mean": round(seen.mean, 1), "low": round(seen.low, 1), "high": round(seen.high, 1)} if request.shifts else None,
        "moved_to": {place: round(tonnes, 1) for place, tonnes in moved_to.items()},  # an average over the random shifts
        "fuel_litres": describe_fuel(result.fuel),
        # On average over the random shifts, for each hour a truck works, beside what Caterpillar saw in use.
        "fuel_rate": {"l_per_h": round(average_fuel(r.fuel for r in results).middle
                                         / (sum(h.trucks for h in hauls) * shift.seconds / 3600 - average(r.down_h for r in results)), 1),
                      "seen_l_per_h": truck.fuel_seen_l_per_h, "measured": request.fuel_l_per_h is not None},
        # Haulage only, on average over the random shifts.
        "cost": describe_cost(shift_cost(
            prices, shift, sum(h.trucks for h in request.hauls), sum(h.trucks for h in hauls), len(hauls), average_fuel(r.fuel for r in results),
            sum(moved_to.values()), sum(tonnes for place, tonnes in moved_to.items() if trips[0].network.places[place].kind == "crusher"),
            average(r.down_h for r in results))),
        "dump_busy_percent": {dump: round(busy, 1) for dump, busy in result.dump_busy_percent.items()},
        "crushers": {place: {"rate_t_per_h": c.limits.rate_t_per_h, "hopper_t": c.limits.hopper_t, "crushed_t": round(c.crushed_t, 1),
                             "left_t": round(c.left_t, 1), "busy_percent": round(c.busy_percent, 1)}
                     for place, c in result.crushers.items()},
        "blast": request.blast and {
            **request.blast.model_dump(), "closes_seconds": shift.closure.closes, "opens_seconds": shift.closure.opens,
            "held_trucks": result.held_trucks, "held_seconds": round(result.held_seconds, 1),
            "tonnes_without": round(summary(play_all(request, truck, hauls, filled, without, chances, blast=None)).mean, 1)},  # on average
        # The rockfalls of the shift described, and what they cost on average.
        "rockfalls": rocks and {
            "falls": [{"road": f.road, "minute": round(f.minute, 1), "closes_seconds": round(f.closes, 1), "opens_seconds": round(f.opens, 1),
                       **dict(zip(("x", "y", "height"), (round(v, 1) for v in spot(trips[0].network.roads[f.road], f)))),
                       # What each truck did about it, in order of time.
                       "trucks": [{"truck": e.truck, "seconds": round(e.seconds, 1), "what": e.what, "extra_seconds": round(e.extra_seconds, 1),
                                   "until": e.until and round(e.until, 1)} for e in rocks.events if e.fall == n]}
                      for n, f in enumerate(rocks.falls)],
            "clear_min": request.rockfalls.clear_min, "rerouted": rocks.rerouted, "waited_trucks": rocks.waited_trucks,
            "waited_seconds": round(rocks.waited_seconds, 1),
            "tonnes_without": round(summary(play_all(request, truck, hauls, filled, without, chances, blast=None, rockfalls=None)).mean, 1)},
        # The breakdowns of the shift described, and what they cost on average.
        "breakdowns": breaks and {
            **request.breakdowns.model_dump(),
            "events": [{"truck": e.truck, "shovel": hauls[e.haul].shovel if e.truck is None else None, "seconds": round(e.seconds, 1),
                        "until": round(e.until, 1), "where": e.where} for e in breaks.events],
            "down_h": round(result.down_h, 2), "moved_trucks": breaks.moved_trucks,
            "average_trucks": round(average(r.broken[0] for r in results), 2), "average_shovels": round(average(r.broken[1] for r in results), 2),
            "tonnes_without": round(summary(play_all(request, truck, hauls, filled, without, chances, breakdowns=None)).mean, 1)},
        "dispatch": dispatch and {
            "rule": dispatch.rule, "margin_loads": dispatch.margin_loads, "ratio": dispatch.ratio and round(dispatch.ratio, 4),
            "moved_ratio": (moved := waste_for_ore(results, trips[0].network)) and round(moved, 4),
            "changed": sum(v.to != v.haul and v.go < shift.seconds for v in result.visits),  # drives to another shovel than the last one
            # The same trucks, each fixed to its shovel. None: there are rockfalls, and it would take too long.
            "tonnes_fixed": None if rocks else round(summary(play_all(request, truck, fixed, filled, replace(shift, dispatch=None), chances,
                                                                      dispatch=None)).mean, 1)},
        # On average, if trucks could pass each other. None: they can, or there are rockfalls, where it would take too long.
        "tonnes_without_traffic": round(summary(play_all(request, truck, without_traffic(hauls), filled, shift, chances,
                                                         traffic=False)).mean, 1) if request.traffic and not rocks else None,
        "notes": result.notes,
        "hauls": [{
            "shovel": h.haul.shovel, "dump": h.haul.dump, "trucks": trucks, "working": h.haul.trucks,
            "metres": round(h.haul.metres, 1), "trips": h.trips, "tonnes": round(h.tonnes, 1),
            "match_factor": round(h.match_factor, 3), "balanced_trucks": round(h.balanced_trucks, 2),
            "round_trip_seconds": round(h.round_trip_seconds, 1), "shovel_busy_percent": round(h.shovel_busy_percent, 1),
            "shovel_wait_seconds": round(h.shovel_wait_seconds, 1), "dump_wait_seconds": round(h.dump_wait_seconds, 1),
            "waiting_percent": round(h.waiting_percent, 1),
            "behind_seconds": round(h.behind_seconds, 1), "average_trucks": round(h.average_trucks, 1),
        } for trucks, h in zip((h.trucks for h in request.hauls), result.hauls)],
        "note": "Prototype estimate. Not for real operating or safety decisions.",
        # Enough for the website to show where every truck is at any moment.
        "routes": routes,
        "visit_columns": ["truck", "at_shovel", "arrive", "start", "leave", "go", "ready", "drive", "tonnes", "to", "steered", "moved"],
        "visits": [[v.truck, int(v.at_shovel), round(v.arrive, 2), round(v.start, 2), round(v.leave, 2), round(v.go, 2),
                    round(v.ready, 2), round(v.drive, 2), round(v.tonnes, 1), v.to, int(v.steered), int(v.moved)] for v in result.visits],
        # For drives held up by other trucks: visit number -> [planned seconds, real seconds since it set off], ...
        "late": {i: [[round(a, 1), round(b, 1)] for a, b in v.way.progress()] for i, v in enumerate(result.visits)
                 if v.way and (v.behind > 0.5 or v.repairs or any(start > v.go for start, _ in v.blocks))},
        # Drives by another way than the usual one, or to another shovel than the last one: visit number -> its place in "detours".
        "detours": detours, "by_detour": by_detour,
        # Waits for rock: visit number -> [from, to], ... in seconds from the start of the shift.
        "blocks": {i: [[round(a, 1), round(b, 1)] for a, b in v.blocks] for i, v in enumerate(result.visits) if v.blocks},
        # Times a truck stood broken on its next drive: visit number -> [from, to], ... in seconds from the start of the shift.
        "repairs": {i: [[round(a, 1), round(b, 1)] for a, b in v.repairs] for i, v in enumerate(result.visits) if v.repairs},
    }


@app.post("/api/fleet/numbers")
def other_numbers(request: NumbersRequest, http: Request):
    """The same shift with other numbers of trucks at one shovel. Apart from /api/fleet, because it takes as long again."""
    with my_turn(http):
        truck, filled, _, hauls, shift, *_ = fleet_plan(request)
        index = next((i for i, h in enumerate(hauls) if h.shovel == request.shovel), None)
        if index is None:
            raise PlanError(f"No trucks work at '{request.shovel}'.")
        rows = try_trucks(truck, hauls, filled, shift, index, lucks(filled, request.shifts, request.seed))
    return {"shovel": request.shovel, "shifts": min(request.shifts, TABLE_SHIFTS),
            "rows": [{"working": row.trucks, "tonnes": round(row.tonnes, 1), "shovel_busy_percent": round(row.shovel_busy_percent, 1),
                      "waiting_percent": round(row.waiting_percent, 1)} for row in rows]}


@app.post("/api/fleet/compare")
def compare_with_fixed(request: FleetRequest, http: Request):
    """Dispatch against the best fixed split of the same trucks, on shifts that the split was not chosen on. Slow."""
    request = request.model_copy(update={"dispatch": request.dispatch or DispatchRequest(), "blast": None})
    if not request.shifts:
        raise PlanError("Let trips vary to compare fixed trucks with dispatch. When every trip takes the same time, there is little to dispatch for.")
    prices = asked_prices(request)
    with my_turn(http):
        truck, filled, _, hauls, shift, _, fixed = fleet_plan(request)
        fair = compare_dispatch(truck, fixed, hauls, filled, shift, lucks(filled, request.shifts, request.seed), request.seed)
    return {"shifts": fair.shifts, "practice": fair.practice, "splits": fair.splits, "shovels": [h.shovel for h in hauls],
            "rows": [{"name": t.name, "trucks": t.trucks, "tonnes": round(t.mean, 1), "ratio": t.ratio and round(t.ratio, 3),
                      "cost_per_tonne": money(shift_cost(prices, shift, sum(owned(n, shift.availability_percent) for n in t.trucks), sum(t.trucks),
                                                         len(hauls), t.fuel, t.mean, t.ore, t.down_h).per_tonne()),
                      "better": sum(a > b for a, b in zip(t.tonnes, fair.best.tonnes))} for t in (fair.now, fair.best, *fair.rules)]}


@app.post("/api/fleet/cheapest")
def cheapest_fleet(request: CheapestRequest, http: Request):
    """The number of fixed trucks that makes a tonne cheapest, or that moves a target for the least money. Slow."""
    prices = asked_prices(request)
    # Rockfalls, blasts, breakdowns and dispatch are left out: a fleet is bought long before.
    request = request.model_copy(update={"dispatch": None, "blast": None, "rockfalls": None, "breakdowns": None})
    with my_turn(http):
        truck, filled, trips, hauls, shift, *_ = fleet_plan(request)
        waste = [trips[0].network.places[h.dump].kind != "crusher" for h in hauls]
        found = cheapest(truck, hauls, filled, shift, prices, waste, lucks(filled, request.shifts, request.seed), request.seed,
                         request.target_t)

    def show(option):
        return {"trucks": option.trucks, "tonnes": round(option.tonnes, 1), "ratio": option.ratio and round(option.ratio, 3),
                "cost_per_tonne": money(option.cost.per_tonne()), "total": money(option.cost.total)}
    return {"shovels": [h.shovel for h in hauls], "target_t": request.target_t, "shifts": found.shifts, "practice": found.practice,
            "most_t": round(found.most_t, 1), "close": found.close, "close_percent": 100 * SAME,
            "now": show(found.now), "best": found.best and show(found.best), "rows": [show(row) for row in found.rows]}


def asked_prices(request):
    return Prices(**request.prices.model_dump(exclude_none=True))


def money(amount):
    return amount and {"low": round(amount.low, 4), "middle": round(amount.middle, 4), "high": round(amount.high, 4)}


def describe_cost(cost):
    return {"currency": "USD", "total": money(cost.total), "parts": {name: money(cost.parts[name]) for name in PARTS},
            "per_tonne": money(cost.per_tonne()), "running_per_tonne": money(cost.per_tonne(RUNNING)), "per_ore_tonne": money(cost.per_ore_tonne),
            "tonnes": round(cost.tonnes, 1)}


def drive_points(trip, start, end):
    return route_points(trip, quickest(trip, start, end)[0])


def route_points(trip, route):
    return {"roads": [{"id": leg.road, "forward": leg.forward} for leg in route.legs],
            "points": [[round(v, 2) for v in point] for point in trip.profile(route)]}


@contextmanager
def one_at_a_time():
    if not planning.acquire(timeout=WAIT_SECONDS):
        raise Failure(503, "The server is busy. Please try again in a moment.")
    try:
        yield
    finally:
        planning.release()


def filled_truck(request):
    try:
        loading = Loading(**request.loading.model_dump(exclude_none=True))
    except LoadingError as error:
        raise PlanError(str(error)) from None
    return fill(TRUCK, loading)


def payload_for(load, filled):
    # An empty truck drives the same whatever it carries on the way back.
    return filled.payload_t if load == "loaded" else USUAL_PAYLOAD


def drive_settings(request, load):
    return (load, request.driving, request.speed_limit_kmh, request.max_grade_percent, tuple(sorted(set(request.closed))))


def describe_load(filled):
    return {**{name: round(value, 3) if isinstance(value, float) else value for name, value in vars(filled).items()},
            "fixed_seconds": round(filled.fixed_seconds, 1)}


def answer(trip, start, end, driving):
    result = compare(trip, start, end)
    return json.dumps({
        "map": trip.network.name, "truck": trip.truck.name, "load": trip.load, "driving": driving,
        "same_route": result.same,
        "shortest": describe(trip, result.shortest, result.shortest_fuel),
        "fastest": describe(trip, result.fastest, result.fastest_fuel),
        "note": "Prototype estimate. Not for real operating or safety decisions.",
    }, allow_nan=False)


@lru_cache(maxsize=64)  # about 150 KB each
def bingham_answer(start, end, payload, settings):
    return answer(bingham_trip(payload, *settings), start, end, settings[1])


@lru_cache(maxsize=8)
def bingham_trip(payload, load, driving, speed_limit_kmh, max_grade_percent, closed):
    # Only the normal limits and load are saved to disk, so odd values cannot fill it up.
    normal = speed_limit_kmh is None and max_grade_percent is None and payload == USUAL_PAYLOAD
    folder = FOLDER if normal else None
    return prepare(BINGHAM, TRUCK.with_payload(payload), load, driving, speed_limit_kmh, max_grade_percent, closed, folder)


def read_map(data):
    roads = data.get("roads")
    if isinstance(roads, list):
        limit_points(sum(len(r["points"]) for r in roads if isinstance(r, dict) and isinstance(r.get("points"), list)))
    return small_enough(read_harp(data))


def limit_points(points):
    if points > MAX_POINTS:
        raise Failure(413, f"The map has {points:,} points. The limit is {MAX_POINTS:,}.")


def small_enough(network):
    limit_points(sum(len(road.points) for road in network.roads.values()))
    km = sum(road.length for road in network.roads.values()) / 1000
    if not km <= MAX_KM:
        raise Failure(413, f"The map has more than {MAX_KM} km of road. Check that x and y are in metres.")
    return network


def describe_fuel(fuel):
    return {"low": round(fuel.low, 1), "middle": round(fuel.middle, 1), "high": round(fuel.high, 1)}


def describe(trip, route, fuel):
    return {
        "metres": round(route.metres, 1),
        "seconds": round(route.seconds, 1),
        "fuel_litres": describe_fuel(fuel),
        "roads": [{"id": leg.road, "forward": leg.forward} for leg in route.legs],
        "point_columns": ["x", "y", "height", "metres", "seconds", "kmh"],
        "points": [[round(v, 2) for v in point] for point in trip.profile(route)],
    }
