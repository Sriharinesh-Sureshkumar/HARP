"""The 'harp' command.

harp places                          list the places on the map
harp route shovel_east crusher       compare the shortest and fastest routes
harp check my_mine.json              look for mistakes in a map
"""

import argparse
import math
import sys
from dataclasses import replace

from harp import checker
from harp.driving import SAFE, ULTRA_SAFE
from harp.loader import load_bingham, load_map
from harp.network import MapError
from harp.search import NoRoute, Trip
from harp.truck import load_truck

DRIVING = {"safe": SAFE, "ultra-safe": ULTRA_SAFE}
WARNING = "Prototype estimate. Not for real operating or safety decisions."


class Mistake(Exception):
    """Something the user typed cannot be used. The message says what."""


def positive(text):
    value = float(text)
    if not (math.isfinite(value) and value > 0):
        raise argparse.ArgumentTypeError("must be a number above 0")
    return value


def build_parser():
    parser = argparse.ArgumentParser(prog="harp", description="Haul truck route planner (prototype).")
    commands = parser.add_subparsers(dest="command", required=True)
    any_map = argparse.ArgumentParser(add_help=False)
    any_map.add_argument("--map", nargs="+", metavar="FILE",
                         help="map.json, or roads.csv places.csv. Without it: Bingham Canyon")

    commands.add_parser("places", parents=[any_map], help="list the places on the map")

    route = commands.add_parser("route", parents=[any_map], help="compare the shortest and fastest routes")
    route.add_argument("start", help="place to start from")
    route.add_argument("end", help="place to go to")
    route.add_argument("--load", choices=("loaded", "empty"), help="normally loaded from a shovel, otherwise empty")
    route.add_argument("--round-trip", action="store_true", help="also plan the way back, with the other load")
    route.add_argument("--driving", choices=DRIVING, default="safe")
    route.add_argument("--speed-limit", type=positive, metavar="KMH", help="site limit, for roads without their own")
    route.add_argument("--max-grade", type=positive, metavar="PERCENT", help="steepest road the truck may use")
    route.add_argument("--close", nargs="+", default=[], metavar="ROAD", help="plan as if these roads were closed")
    route.add_argument("--roads", action="store_true", help="list the roads used, in order")
    route.add_argument("--save", metavar="FOLDER", help="keep road answers here, so the next run is faster")

    check = commands.add_parser("check", help="look for mistakes in a map")
    check.add_argument("files", nargs="+", metavar="FILE", help="map.json, or roads.csv places.csv")
    return parser


def open_map(files):
    if not files:
        return load_bingham()
    if len(files) > 2:
        raise Mistake("Give one map.json, or roads.csv and places.csv.")
    return load_map(*files)


def find_place(network, id):
    if id not in network.places:
        raise Mistake(f"There is no place called '{id}'. Places: {', '.join(network.places)}")
    return network.places[id]


def show_places(options):
    network = open_map(options.map)
    print(network.name)
    width = max((len(id) for id in network.places), default=0)
    for place in network.places.values():
        print(f"  {place.id:<{width}}  {place.kind}")


def show_routes(options):
    network, truck = open_map(options.map), load_truck()
    start, end = find_place(network, options.start), find_place(network, options.end)
    unknown = [id for id in options.close if id not in network.roads]
    if unknown:
        raise Mistake(f"There is no road called '{unknown[0]}'.")
    network = replace(network, speed_limit_kmh=options.speed_limit or network.speed_limit_kmh, roads={
        id: replace(road, blocked="closed for this plan") if id in options.close else road
        for id, road in network.roads.items()})
    truck = replace(truck, max_grade_percent=options.max_grade or truck.max_grade_percent)
    load = options.load or ("loaded" if start.kind == "shovel" else "empty")

    print(f"{network.name}\n{truck.name}, {options.driving} driving")
    trips = [(load, start, end)]
    if options.round_trip:
        trips.append(("empty" if load == "loaded" else "loaded", end, start))
    totals = []
    for load, a, b in trips:
        trip = Trip(network, truck, load, DRIVING[options.driving], options.save)
        try:
            shortest, fastest = trip.shortest(a.junction, b.junction), trip.fastest(a.junction, b.junction)
        except NoRoute as error:
            raise Mistake(f"No route from '{a.id}' to '{b.id}' ({load}): {error}.") from None
        trip.save()
        fuels = trip.fuel(shortest), trip.fuel(fastest)
        totals.append((fastest, fuels[1]))
        print(f"\n{a.id} to {b.id}, {load}")
        show_pair(shortest, fastest, fuels, options.roads)
    if options.round_trip:
        metres, seconds = (sum(getattr(route, x) for route, _ in totals) for x in ("metres", "seconds"))
        print("\nRound trip on the fastest routes, without loading, dumping or waiting")
        print(line("Total", metres, seconds, totals[0][1] + totals[1][1]))
    print(f"\nFuel is a middle value, with a low to high range.\n{WARNING}")


def line(name, metres, seconds, fuel):
    return (f"  {name:<9} {metres / 1000:6.2f} km  {seconds / 60:6.1f} min  "
            f"{fuel.middle:5.0f} L ({fuel.low:.0f} to {fuel.high:.0f})")


def show_pair(shortest, fastest, fuels, roads):
    print(line("Shortest", shortest.metres, shortest.seconds, fuels[0]))
    print(line("Fastest", fastest.metres, fastest.seconds, fuels[1]))
    if fastest.legs == shortest.legs:
        print("  Both are the same route.")
    else:
        metres = fastest.metres - shortest.metres
        saved = shortest.seconds - fastest.seconds
        fuel = fuels[1].middle - fuels[0].middle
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
                raise Mistake("Give one map.json, or roads.csv and places.csv.")
            return checker.main(options.files)
        (show_places if options.command == "places" else show_routes)(options)
        return 0
    except (Mistake, MapError) as error:
        print(error, file=sys.stderr)
    except OSError as error:
        print(f"Could not open '{error.filename}': {error.strerror}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
