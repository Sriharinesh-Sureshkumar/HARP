"""The 'harp' command.

harp places                          list the places on the map
harp route shovel_east crusher       compare the shortest and fastest routes
harp load --fill 67.5                work out passes, payload and loading time
harp fleet --haul shovel_east crusher 12     simulate a shift with 12 trucks
harp check my_mine.json              look for mistakes in a map
"""

import argparse
import math
import sys
from dataclasses import fields, replace

from harp import checker
from harp.blast import Blast
from harp.breakdown import Rates, with_breakdowns
from harp.cheapest import SAME, cheapest
from harp.compare import DRIVING, PlanError, compare, fill, find_place, prepare, usual_load
from harp.cost import PARTS, RUNNING, Prices, average_fuel, shift_cost
from harp.dispatch import MARGIN_LOADS, RULES, with_dispatch
from harp.fair import compare_dispatch, fixed_ratio
from harp.fleet import (MOST_SHIFTS, TABLE_SHIFTS, Crusher, Shift, lucks, plan_hauls, run_many, summary, try_trucks, with_blast,
                        with_crushers, without_traffic)
from harp.fuel import fuel_used
from harp.loader import load_bingham, load_map
from harp.luck import NORMAL_SHIFTS
from harp.rockfall import NORMAL_CLEAR_MIN, Rockfall, with_rockfalls
from harp.loading import FILL, Loading, LoadingError, count
from harp.network import MapError
from harp.truck import load_truck

WARNING = "Prototype estimate. Not for real operating or safety decisions."


def positive(text):
    value = float(text)
    if not (math.isfinite(value) and value > 0):
        raise argparse.ArgumentTypeError("must be a number above 0")
    return value


# Option, name in Loading, unit and help. Without an option, its value comes from loading.json.
LOADING_OPTIONS = (
    ("--density", "solid_density", "T_PER_M3", "solid rock density"),
    ("--swell", "swell_percent", "PERCENT", "how much bigger blasted rock is than solid rock"),
    ("--fill", "fill_percent", "PERCENT", "how full each bucket is. "
     + ", ".join(f"{name} blasting: {value:g}" for name, value in FILL.items())),
    ("--bucket", "bucket_m3", "M3", "size of the shovel's bucket"),
    ("--passes", "passes", "NUMBER", "buckets for each truck. Without it: as many as fit"),
    ("--pass-time", "pass_seconds", "SECONDS", "time for each pass"),
    ("--loading-time", "load_seconds", "SECONDS", "the whole loading time, in place of passes x time"),
    ("--place-to-load", "to_load_seconds", "SECONDS", "time to get in place to load"),
    ("--place-to-dump", "to_dump_seconds", "SECONDS", "time to get in place to dump"),
    ("--dumping-time", "dump_seconds", "SECONDS", "time to dump"),
)


def build_parser():
    parser = argparse.ArgumentParser(prog="harp", description="Haul truck route planner (prototype).")
    commands = parser.add_subparsers(dest="command", required=True)
    any_map = argparse.ArgumentParser(add_help=False)
    any_map.add_argument("--map", nargs="+", metavar="FILE",
                         help="map.json, or roads.csv places.csv. Without it: Bingham Canyon")

    any_load = argparse.ArgumentParser(add_help=False)
    group = any_load.add_argument_group("rock and loading")
    for option, name, unit, text in LOADING_OPTIONS:
        group.add_argument(option, dest=name, type=int if name == "passes" else float, metavar=unit,
                           help=text.replace("%", "%%"))

    any_drive = argparse.ArgumentParser(add_help=False)
    any_drive.add_argument("--driving", choices=DRIVING, default="safe")
    any_drive.add_argument("--speed-limit", type=positive, metavar="KMH", help="site limit, for roads without their own")
    any_drive.add_argument("--max-grade", type=positive, metavar="PERCENT", help="steepest road the truck may use")
    any_drive.add_argument("--close", nargs="+", default=[], metavar="ROAD", help="plan as if these roads were closed")
    any_drive.add_argument("--save", metavar="FOLDER", help="keep road answers here, so the next run is faster")

    commands.add_parser("load", parents=[any_load], help="work out passes, payload and loading time")

    commands.add_parser("places", parents=[any_map], help="list the places on the map")

    route = commands.add_parser("route", parents=[any_map, any_drive, any_load],
                                help="compare the shortest and fastest routes")
    route.add_argument("start", help="place to start from")
    route.add_argument("end", help="place to go to")
    route.add_argument("--load", choices=("loaded", "empty"), help="normally loaded from a shovel, otherwise empty")
    route.add_argument("--round-trip", action="store_true", help="also plan the way back, with the other load")
    route.add_argument("--roads", action="store_true", help="list the roads used, in order")

    fleet = commands.add_parser("fleet", parents=[any_map, any_drive, any_load],
                                help="simulate a shift with several trucks and queues")
    fleet.add_argument("--haul", nargs=3, action="append", required=True, metavar=("SHOVEL", "DUMP", "TRUCKS"),
                       help="the trucks of one shovel. Repeat it for more shovels")
    fleet.add_argument("--hours", type=positive, default=Shift.hours, help="length of the shift. Normally 8")
    fleet.add_argument("--availability", type=positive, default=100.0, metavar="PERCENT",
                       help="trucks that are not broken down when the shift starts. Normally 100, the best case")
    fleet.add_argument("--utilisation", type=positive, default=100.0, metavar="PERCENT",
                       help="share of the shift that is worked. Normally 100, the best case")
    fleet.add_argument("--fuel", type=positive, metavar="LITRES",
                       help="litres a truck burns in an hour of work, waiting included, if you have measured it. Normally estimated")
    fleet.add_argument("--dump-spots", nargs=2, action="append", default=[], metavar=("DUMP", "NUMBER"),
                       help="trucks that can dump there at once. Normally 1")
    fleet.add_argument("--shifts", type=int, default=NORMAL_SHIFTS, metavar="NUMBER",
                       help=f"random shifts to play, up to {MOST_SHIFTS}. Normally {NORMAL_SHIFTS}. 0: every load and drive takes its planned time")
    fleet.add_argument("--seed", type=int, default=1, metavar="NUMBER", help="another number gives other random shifts. Normally 1")
    fleet.add_argument("--no-traffic", action="store_true", help="let trucks pass each other freely, to see what traffic costs")
    fleet.add_argument("--blast", nargs=2, metavar=("PLACE", "MINUTE"),
                       help="a planned blast at a place, or at a spot such as 250,-40, some minutes into the shift")
    fleet.add_argument("--blast-clear", type=positive, default=Blast.clear_m, metavar="METRES",
                       help=f"no truck is this close to the blast while the area is closed. Normally {Blast.clear_m}")
    fleet.add_argument("--blast-before", type=positive, default=Blast.close_before_min, metavar="MINUTES",
                       help=f"close the area this long before the blast. Normally {Blast.close_before_min} (assumed)")
    fleet.add_argument("--blast-after", type=positive, default=Blast.reopen_after_min, metavar="MINUTES",
                       help=f"open it again this long after the blast. Normally {Blast.reopen_after_min} (assumed)")
    fleet.add_argument("--rockfall", nargs=2, action="append", default=[], metavar=("ROAD", "MINUTE"),
                       help="rock falls on this road, some minutes into the shift. Trucks take another way or wait")
    fleet.add_argument("--rockfalls", type=int, default=0, metavar="NUMBER",
                       help="random rockfalls in each shift, on the roads the trucks use. Normally none. Not a prediction")
    fleet.add_argument("--rockfall-clear", type=positive, default=NORMAL_CLEAR_MIN, metavar="MINUTES",
                       help=f"how long a road stays closed. Normally {NORMAL_CLEAR_MIN} (assumed)")
    fleet.add_argument("--breakdowns", action="store_true",
                       help="trucks and shovels also break down during the shift, as often as one mine recorded in a year")
    fleet.add_argument("--truck-breakdowns", nargs=2, type=positive, default=(Rates.truck_between_h, Rates.truck_repair_h), metavar=("BETWEEN", "REPAIR"),
                       help=f"with --breakdowns: a truck's average hours between them and to repair one. Normally {Rates.truck_between_h:g} {Rates.truck_repair_h:g}")
    fleet.add_argument("--shovel-breakdowns", nargs=2, type=positive, default=(Rates.shovel_between_h, Rates.shovel_repair_h), metavar=("BETWEEN", "REPAIR"),
                       help=f"with --breakdowns: the same for a shovel. Normally {Rates.shovel_between_h:g} {Rates.shovel_repair_h:g}")
    fleet.add_argument("--patience", type=float, default=Rates.patience_min, metavar="MINUTES",
                       help=f"with --breakdowns: trucks leave a shovel that has been broken this long. Normally {Rates.patience_min:g} (assumed)")
    fleet.add_argument("--dispatch", nargs="?", const=RULES[0], choices=RULES, metavar="RULE",
                       help="tell each truck its next shovel when it has tipped: soonest (where loading starts first, the normal rule), "
                            "queue (the shortest wait there) or idle (the shovel that runs out of trucks first)")
    fleet.add_argument("--strip-ratio", type=float, metavar="WASTE_PER_ORE",
                       help="with --dispatch: tonnes of waste for each tonne of ore. Without it: what the fixed trucks move")
    fleet.add_argument("--margin", type=float, default=MARGIN_LOADS, metavar="LOADS",
                       help=f"with --dispatch: truckloads of imbalance that are allowed. Normally {MARGIN_LOADS} (assumed)")
    fleet.add_argument("--compare", action="store_true",
                       help="with --dispatch: also compare with the best fixed split of the trucks. Takes a minute or more")
    names = [f.name for f in fields(Prices)]
    fleet.add_argument("--price", nargs=2, action="append", default=[], metavar=("NAME", "DOLLARS"),
                       help=f"change a price or a life in hours. Names: {', '.join(names)}. The usual ones are in harp/data/cost.json")
    fleet.add_argument("--cheapest", action="store_true", help="look for the number of trucks that makes a tonne cheapest. Takes a minute or more")
    fleet.add_argument("--target", type=positive, metavar="TONNES", help="with --cheapest: the cheapest fleet that moves this much in the shift")
    fleet.add_argument("--crusher", nargs=3, action="append", default=[], metavar=("PLACE", "T_PER_HOUR", "HOPPER_T"),
                       help=f"a crusher's limit and the tonnes its hopper holds. "
                            f"Normally the map's own limit or {Crusher.rate_t_per_h:g}, and {Crusher.hopper_t:g}")

    check = commands.add_parser("check", help="look for mistakes in a map")
    check.add_argument("files", nargs="+", metavar="FILE", help="map.json, or roads.csv places.csv")
    return parser


def open_map(files):
    if not files:
        return load_bingham()
    if len(files) > 2:
        raise PlanError("Give one map.json, or roads.csv and places.csv.")
    return load_map(*files)


def show_places(options):
    network = open_map(options.map)
    print(network.name)
    width = max((len(id) for id in network.places), default=0)
    for place in network.places.values():
        print(f"  {place.id:<{width}}  {place.kind}")


def filled_truck(options):
    given = {name: getattr(options, name) for _, name, _, _ in LOADING_OPTIONS if getattr(options, name) is not None}
    try:
        return fill(load_truck(), Loading(**given))
    except LoadingError as error:
        raise PlanError(str(error)) from None


def show_load(options):
    truck, load = filled_truck(options)
    print(f"{truck.name}\n")
    print(f"  {'Payload':<21}{load.payload_t:.1f} t, {load.payload_percent:.0f}% of the rated payload")
    print(f"  {'Passes':<21}{load.passes}, of {load.bucket_t:.1f} t each")
    print(f"  {'Rock':<21}{load.solid_m3:.1f} m3 solid, {load.payload_t / load.loose_density:.1f} m3 loose")
    print(f"  {'Body':<21}{load.body_percent:.0f}% full. A fuller load is limited by {load.limited_by}")
    print(f"  {'Get in place to load':<21}{load.to_load_seconds:.0f} s")
    print(f"  {'Loading':<21}{load.load_seconds:.0f} s")
    print(f"  {'Get in place to dump':<21}{load.to_dump_seconds:.0f} s")
    print(f"  {'Dumping':<21}{load.dump_seconds:.0f} s")
    show_warnings(load)
    print(f"\nRock, shovel and times are examples unless you set them.\n{WARNING}")


def show_warnings(load):
    for warning in load.warnings:
        print(f"  Note: {warning}")


def show_routes(options):
    network = open_map(options.map)
    truck, filled = filled_truck(options)
    load = options.load or usual_load(find_place(network, options.start))
    jobs = [(load, options.start, options.end)]
    if options.round_trip:
        jobs.append(("empty" if load == "loaded" else "loaded", options.end, options.start))
    results = []
    for load, start, end in jobs:
        trip = prepare(network, truck, load, options.driving, options.speed_limit, options.max_grade,
                       options.close, options.save)
        results.append(compare(trip, start, end))

    print(f"{network.name}\n{truck.name}, {options.driving} driving")
    if any(load == "loaded" for load, _, _ in jobs):
        print(f"Load: {filled.payload_t:.1f} t in {count(filled.passes)}")
        show_warnings(filled)
    for (load, start, end), result in zip(jobs, results):
        print(f"\n{start} to {end}, {load}")
        show_pair(result, options.roads)
    if options.round_trip:
        there, back = results
        metres, seconds = there.fastest.metres + back.fastest.metres, there.fastest.seconds + back.fastest.seconds
        fuel = there.fastest_fuel + back.fastest_fuel
        print("\nRound trip on the fastest routes, without waiting")
        print(line("Driving", metres, seconds, fuel))
        print(line("Total", metres, seconds + filled.fixed_seconds, fuel + fuel_used(truck, filled.fixed_seconds, 0)))
        print("  The total adds loading, dumping and getting in place, with the engine idling.")
    print(f"\nFuel is a middle value, with a low to high range.\n{WARNING}")


def whole(text, what):
    try:
        return int(text)
    except ValueError:
        raise PlanError(f"{what} must be a whole number, not '{text}'.") from None


def number(text, what):
    try:
        return float(text)
    except ValueError:
        raise PlanError(f"{what} must be a number, not '{text}'.") from None


def planned_blast(options, network):
    where, minute = options.blast
    spot = where.split(",")
    if where not in network.places and len(spot) == 2:
        x, y = (number(part, "Each part of the blast's spot") for part in spot)
    else:
        at = network.junctions[find_place(network, where).junction]
        x, y = at[0], at[1]
    return Blast(x, y, number(minute, "The blast time"), options.blast_clear, options.blast_before, options.blast_after)


def show_fleet(options):
    network = open_map(options.map)
    truck, filled = filled_truck(options)
    shift = Shift(options.hours, options.availability, options.utilisation,
                  {dump: whole(spots, "The dump spots") for dump, spots in options.dump_spots}, fuel_l_per_h=options.fuel)
    prices = asked_prices(options)
    if options.target and not options.cheapest:
        raise PlanError("--target needs --cheapest.")
    limits = {place: (number(rate, "The crusher limit"), number(hopper, "The hopper size"))
              for place, rate, hopper in options.crusher}
    loaded, empty = (prepare(network, truck, load, options.driving, options.speed_limit, options.max_grade,
                             options.close, options.save) for load in ("loaded", "empty"))
    wanted = [(shovel, dump, whole(trucks, "The trucks")) for shovel, dump, trucks in options.haul]
    hauls = plan_hauls(loaded, empty, wanted, shift)
    shift = with_crushers(shift, network, hauls, limits)
    if not options.dispatch and (options.compare or options.strip_ratio is not None):
        raise PlanError("--compare and --strip-ratio need --dispatch.")
    fixed = hauls
    if options.dispatch:
        shift, hauls = with_dispatch(shift, hauls, (loaded, empty), options.dispatch, None, options.margin)
    unbroken = shift
    if options.breakdowns:
        rates = Rates(*options.truck_breakdowns, *options.shovel_breakdowns, options.patience)
        fixed = with_breakdowns(replace(shift, dispatch=None), fixed, (loaded, empty), rates, options.seed)[1]
        shift, hauls = with_breakdowns(shift, hauls, (loaded, empty), rates, options.seed)
    if options.no_traffic:
        hauls, fixed = without_traffic(hauls), without_traffic(fixed)
    chances = lucks(filled, options.shifts, options.seed)
    if options.dispatch:
        ratio = options.strip_ratio
        if ratio is None and shift.dispatch.both:
            ratio = fixed_ratio(truck, fixed, filled, shift, chances)
        shift, unbroken = (replace(s, dispatch=replace(s.dispatch, ratio=ratio)) for s in (shift, unbroken))
    without = run_many(truck, hauls, filled, unbroken, chances)
    if options.blast:
        shift = with_blast(shift, planned_blast(options, network), hauls, (loaded, empty))
    if options.rockfall or options.rockfalls:
        shift = with_rockfalls(shift, hauls, (loaded, empty), [Rockfall(road, number(minute, "The rockfall time"), options.rockfall_clear)
                                                               for road, minute in options.rockfall],
                               options.rockfalls, options.rockfall_clear, options.seed)
    results = run_many(truck, hauls, filled, shift, chances) if options.blast or shift.rocks or shift.breaks else without
    seen = summary(results)
    result = results[seen.typical]

    print(f"{network.name}\n{truck.name}, {options.driving} driving")
    print(f"Load: {filled.payload_t:.1f} t in {count(filled.passes)}")
    show_warnings(filled)
    print(f"Shift: {shift.hours:g} h, with {shift.seconds / 3600:g} h worked")
    if options.shifts:
        print(f"\n{options.shifts} random shifts: {seen.mean:,.0f} t on average. 8 in 10 moved {seen.low:,.0f} to {seen.high:,.0f} t")
        print("Everything below is the shift closest to the average")
    for i, ((_, _, trucks), h) in enumerate(zip(wanted, result.hauls)):
        print(f"\n{h.haul.shovel} to {h.haul.dump}, {h.haul.trucks} of {trucks} trucks {'start here' if options.dispatch else 'working'}")
        if options.dispatch or options.breakdowns:
            print(f"  {'Trucks':<21}{h.average_trucks:.1f} worked here on average")
        print(f"  {'Moved':<21}{h.tonnes:,.0f} t in {h.trips} trips, {h.solid_m3:,.0f} m3 solid")
        print(f"  {'Round trip':<21}{h.round_trip_seconds / 60:.1f} min without waiting, {h.haul.metres / 1000:.2f} km")
        print(f"  {'Match factor':<21}{h.match_factor:.2f}. {h.balanced_trucks:.1f} trucks would give 1")
        print(f"  {'Shovel busy':<21}{h.shovel_busy_percent:.0f}%")
        print(f"  {'Average wait':<21}{h.shovel_wait_seconds / 60:.1f} min at the shovel, {h.dump_wait_seconds / 60:.1f} min at the dump")
        if not options.no_traffic:
            print(f"  {'Behind other trucks':<21}{h.behind_seconds / 60:.1f} min for each round trip")
        print(f"  {'Fuel':<21}{h.fuel.middle:,.0f} L ({h.fuel.low:,.0f} to {h.fuel.high:,.0f})")
        if options.dispatch:  # the trucks do not belong to a shovel
            continue
        print("  Trucks   Tonnes, whole fleet   Shovel busy   Time waiting")
        for row in try_trucks(truck, hauls, filled, shift, i, chances):
            print(f"  {row.trucks:>6}   {row.tonnes:>19,.0f}   {row.shovel_busy_percent:>10.0f}%   {row.waiting_percent:>11.0f}%"
                  + ("   now" if row.trucks == h.haul.trucks else ""))
        if options.shifts > 1:
            print(f"  Averages of {min(options.shifts, TABLE_SHIFTS)} random shifts")
    print(f"\nWhole fleet: {result.tonnes:,.0f} t in {result.trips} trips, {result.solid_m3:,.0f} m3 solid, "
          f"{result.fuel.middle:,.0f} L ({result.fuel.low:,.0f} to {result.fuel.high:,.0f})")
    down = math.fsum(r.down_h for r in results) / len(results)
    rate = average_fuel(r.fuel for r in results).middle / (sum(h.trucks for h in hauls) * shift.seconds / 3600 - down)
    if options.fuel is None and rate > truck.fuel_seen_l_per_h[1]:
        print("  Fuel may be too high: {:.0f} L an hour for each truck. Caterpillar saw {} to {} for a Cat 777G in use.\n"
              "    The gap is not fully explained. If you have measured it, use --fuel".format(rate, *truck.fuel_seen_l_per_h))
    show_cost(options, network, truck, filled, shift, prices, sum(trucks for *_, trucks in wanted), fixed, results, chances)
    for dump, busy in result.dump_busy_percent.items():
        print(f"  {dump}: trucks are tipping {busy:.0f}% of the time")
    for place, c in result.crushers.items():
        print(f"  {place}: crushed {c.crushed_t:,.0f} t, working {c.busy_percent:.0f}% of the time, {c.left_t:,.0f} t left in "
              f"the hopper\n    Limit {c.limits.rate_t_per_h:,g} t/h, with a hopper of {c.limits.hopper_t:,g} t")
    if options.dispatch:
        show_dispatch(options, shift, result, truck, fixed, hauls, filled, chances)
    if options.blast:
        print(f"  Blast at {options.blast[0]}, {float(options.blast[1]):g} min into the shift: closed for "
              f"{options.blast_before + options.blast_after:g} min, {options.blast_clear:g} m around it\n"
              f"    {result.held_trucks} trucks waited for it, {result.held_seconds / 3600:.1f} truck-hours in all. "
              f"Without it: {summary(without).mean:,.0f} t{' on average' if options.shifts else ''}")
    if rocks := result.rocks:
        for fall in rocks.falls:
            print(f"  Rock on road {fall.road}, {fall.minute:.0f} min into the shift, cleared after {fall.clear_min:g} min")
        print(f"    {rocks.rerouted} drives took another way. {rocks.waited_trucks} trucks waited, {rocks.waited_seconds / 3600:.1f} truck-hours "
              f"in all.\n    Without rockfalls: {summary(without).mean:,.0f} t{' on average' if options.shifts else ''}. "
              "How often rock falls and the clearing time are assumed")
    if breaks := result.breaks:
        show_breakdowns(breaks, result, results, hauls, without)
    for note in result.notes:
        print(f"  Note: {note}")
    if shift.availability_percent == shift.utilisation_percent == 100:
        print("  Note: no breaks are counted, unless you set --utilisation." if options.breakdowns else
              "  Note: a best case. No breakdowns and no breaks, unless you set --breakdowns, --availability and --utilisation.")
    print(f"\n{'Trucks pass each other freely here.' if options.no_traffic else 'Trucks do not overtake, and keep a gap they can stop in.'}\n{WARNING}")


def show_breakdowns(breaks, result, results, hauls, without):
    names = [h.shovel for h in hauls]
    count = [sum((e.truck is None) == shovel for r in results for e in r.breaks.events) / len(results) for shovel in (False, True)]
    down = math.fsum(r.down_h for r in results) / len(results)
    print(f"  Breakdowns: {count[0]:.1f} trucks and {count[1]:.1f} shovels a shift on average, {down:.1f} truck-hours lost. "
          f"Without them: {summary(without).mean:,.0f} t")
    for e in breaks.events:
        who = names[e.haul] if e.truck is None else f"A truck of {names[e.haul]}"
        print(f"    {e.seconds / 60:.0f} min: {who} broke down, repaired after {(e.until - e.seconds) / 60:,.0f} min")
    if not breaks.events:
        print("    None in this shift")
    print(f"    Trucks left a broken shovel {breaks.moved_trucks} times. The hours come from one mine's 100 t trucks and its shovel.\n"
          "    Using them for a Cat 777 is assumed, and so is how much each repair differs")


def asked_prices(options):
    known, asked = {f.name for f in fields(Prices)}, {}
    for name, value in options.price:
        if name not in known:
            raise PlanError(f"There is no price called '{name}'. Use one of: {', '.join(sorted(known))}.")
        asked[name] = number(value, f"The price of {name}")
    return Prices(**asked)


def dollars(amount):
    return "-" if amount is None else f"${amount.middle:,.2f} ({amount.low:,.2f} to {amount.high:,.2f})"


def show_cost(options, network, truck, filled, shift, prices, trucks, hauls, results, chances):
    """hauls: with fixed trucks."""
    waste = [network.places[h.dump].kind != "crusher" for h in hauls]
    ore, rock = (math.fsum(h.tonnes for r in results for h, w in zip(r.hauls, waste) if w == kind) / len(results) for kind in (False, True))
    cost = shift_cost(prices, shift, trucks, sum(h.trucks for h in hauls), len(hauls), average_fuel(r.fuel for r in results), ore + rock, ore,
                      math.fsum(r.down_h for r in results) / len(results))
    print(f"  Haulage cost{' on average' if options.shifts else ''}: {dollars(cost.per_tonne())} US for each tonne moved, "
          f"{dollars(cost.per_ore_tonne)} for each tonne of ore")
    print(f"    Running the trucks {dollars(cost.per_tonne(RUNNING))}. " + ", ".join(
        f"{name} {cost.per_tonne((name,)).middle:.2f}" for name in PARTS if cost.tonnes))
    print("    Repairs and the shovel's cost are assumed. No crusher, blasting, roads or staff")
    if not options.cheapest:
        return
    found = cheapest(truck, hauls, filled, shift, prices, waste, chances, options.seed, options.target)
    if found.best is None:
        print(f"  No fleet moved {options.target:,.0f} t. The most was {found.most_t:,.0f} t")
    else:
        what = f"Cheapest fleet that moves {options.target:,.0f} t" if options.target else "Cheapest tonne"
        print(f"  {what}: {sum(found.best.trucks)} trucks, {'/'.join(map(str, found.best.trucks))}")
    print("    Trucks   At each shovel    Tonnes   Dollars a tonne   Waste per ore")
    for row in found.rows:
        each = row.cost.per_tonne()
        print(f"    {sum(row.trucks):>6}   {'/'.join(map(str, row.trucks)):>14}   {row.tonnes:>7,.0f}   {f'{each.middle:.2f}' if each else '-':>15}   "
              f"{'-' if row.ratio is None else f'{row.ratio:.2f}':>13}{'   cheapest' if row is found.best else ''}")
    if not options.target:
        print(f"    From {found.close[0]} to {found.close[1]} trucks, a tonne costs about the same (within {SAME:.0%})")
    if found.best and len(hauls) > 1 and 1 in found.best.trucks:
        print("    A shovel gets only 1 truck, so leaving it out may be cheaper. Search again without it to check")
    print("    For fixed trucks, without rockfalls, breakdowns or a blast. The shovel's cost is assumed, and changes this answer a lot")


def show_dispatch(options, shift, result, truck, fixed, hauls, filled, chances):
    target = shift.dispatch.ratio
    changed = sum(v.to != v.haul and v.go < shift.seconds for v in result.visits)
    print(f"  Dispatch rule: {options.dispatch}. {changed} drives went to another shovel than the last one")
    if target is not None:
        ore, waste = (sum(h.tonnes for h, w in zip(result.hauls, shift.dispatch.waste) if w == kind) for kind in (False, True))
        print(f"    Target: {target:.2f} t of waste for each tonne of ore. Moved: {waste / ore if ore else math.inf:.2f}")
    if options.compare:
        fair = compare_dispatch(truck, fixed, hauls, filled, shift, chances, options.seed)
        names = {"now": "Fixed, as asked", "best": "Fixed, best split"}
        print(f"  Compared on {fair.shifts} shifts. The best of {fair.splits:,} splits was chosen on {fair.practice} other shifts")
        print("                        Trucks at the start    Tonnes   Waste per ore")
        for t in (fair.now, fair.best, *fair.rules):
            ratio = "-" if t.ratio is None else f"{t.ratio:.2f}"
            print(f"    {names.get(t.name, f'Dispatch, {t.name}'):<18}  {'/'.join(map(str, t.trucks)):>19}   {t.mean:>7,.0f}   {ratio:>13}")


def line(name, metres, seconds, fuel):
    return (f"  {name:<9} {metres / 1000:6.2f} km  {seconds / 60:6.1f} min  "
            f"{fuel.middle:5.0f} L ({fuel.low:.0f} to {fuel.high:.0f})")


def show_pair(result, roads):
    shortest, fastest = result.shortest, result.fastest
    print(line("Shortest", shortest.metres, shortest.seconds, result.shortest_fuel))
    print(line("Fastest", fastest.metres, fastest.seconds, result.fastest_fuel))
    if result.same:
        print("  Both are the same route.")
    else:
        metres = fastest.metres - shortest.metres
        saved = shortest.seconds - fastest.seconds
        fuel = result.fastest_fuel.middle - result.shortest_fuel.middle
        print(f"  Fastest compared with shortest: {metres:+.0f} m, {-saved:+.0f} s "
              f"({-saved / shortest.seconds:+.1%}), {fuel:+.1f} L")
    if roads:
        for name, route in (("Shortest", shortest), ("Fastest", fastest)):
            print(f"  {name} roads: {' '.join(leg.road for leg in route.legs) or 'none'}")


def main(arguments=None):
    options = build_parser().parse_args(arguments)
    try:
        if options.command == "check":
            if len(options.files) > 2:
                raise PlanError("Give one map.json, or roads.csv and places.csv.")
            return checker.main(options.files)
        {"places": show_places, "load": show_load, "route": show_routes, "fleet": show_fleet}[options.command](options)
        return 0
    except (PlanError, MapError) as error:
        print(error, file=sys.stderr)
    except OSError as error:
        print(f"Could not open '{error.filename}': {error.strerror}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
