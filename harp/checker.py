"""Warn about things in a valid map that are probably mistakes.

Run:  python -m harp.checker my_mine.json
      python -m harp.checker roads.csv places.csv
"""

import math
import sys

from harp.loader import load_map
from harp.network import MapError, closest_point
from harp.width import TRUCK_WIDTH_M, least_width

STEEP_PERCENT = 15  # assumed: well above the 12% limit used for the Bingham map
NEARLY_MEET_M = 10  # assumed: about one truck width
LONG_GAP_M = 100  # assumed: hills between two points this far apart would be missed


def check(network):
    """Return a list of warnings in plain words. An empty list means none were found."""
    return steep_roads(network) + narrow_roads(network) + long_gaps(network) + nearly_joined(network) + trips(network)


def steep_roads(network):
    warnings = []
    for road in network.roads.values():
        if road.blocked:
            continue
        steepest = 0
        for a, b in zip(road.points, road.points[1:]):
            flat = math.dist(a[:2], b[:2])
            if flat == 0 and a[2] != b[2]:
                steepest = math.inf
            elif flat:
                steepest = max(steepest, abs(b[2] - a[2]) / flat * 100)
        if steepest > STEEP_PERCENT:
            amount = "a vertical step" if steepest == math.inf else f"a {steepest:.0f}% gradient"
            warnings.append(f"Road '{road.id}' has {amount}. Check its heights.")
    return warnings


def narrow_roads(network):
    """Roads with a width on the map that is too small. Widths from the rule always pass."""
    warnings = []
    for road in network.roads.values():
        least = least_width(road.one_way)
        if not road.blocked and road.width and road.width < least - 0.05:
            way = "one-way" if road.one_way else "two-way"
            warnings.append(f"Road '{road.id}' is {road.width:g} m wide. A {way} road for a truck {TRUCK_WIDTH_M:.1f} m wide "
                            f"should be at least {least:.1f} m.")
    return warnings


def long_gaps(network):
    warnings = []
    for road in network.roads.values():
        gap = max(math.dist(a[:2], b[:2]) for a, b in zip(road.points, road.points[1:]))
        # A designed road has the slopes its designer chose, so a long straight is not missing data.
        if not road.blocked and not road.design and gap > LONG_GAP_M:
            warnings.append(f"Road '{road.id}' has points {gap:.0f} m apart. Any hill between them is missed.")
    return warnings


def nearly_joined(network):
    """Dead ends that stop just short of another road."""
    roads = list(network.roads.values())
    ends = {}
    for road in roads:
        for junction in (road.start, road.end):
            ends.setdefault(junction, []).append(road.id)
    boxes = {r.id: (min(p[0] for p in r.points), max(p[0] for p in r.points),
                    min(p[1] for p in r.points), max(p[1] for p in r.points)) for r in roads}
    warnings = []
    for junction, used_by in ends.items():
        if len(used_by) > 1:
            continue
        x, y, _ = network.junctions[junction]
        for road in roads:
            x1, x2, y1, y2 = boxes[road.id]
            outside = x < x1 - NEARLY_MEET_M or x > x2 + NEARLY_MEET_M or y < y1 - NEARLY_MEET_M or y > y2 + NEARLY_MEET_M
            if road.id == used_by[0] or outside:
                continue
            gap = min(math.dist((x, y), closest_point(x, y, a, b)[:2]) for a, b in zip(road.points, road.points[1:]))
            if gap <= NEARLY_MEET_M:
                warnings.append(f"Road '{used_by[0]}' stops {gap:.1f} m from road '{road.id}' without joining it.")
    return warnings


def trips(network):
    """Every shovel should reach every crusher and dump, and back."""
    shovels = [p for p in network.places.values() if p.kind == "shovel"]
    unloading = [p for p in network.places.values() if p.kind in ("crusher", "dump")]
    if not shovels or not unloading:
        return ["The map needs at least one shovel and one crusher or dump to plan haul trips."]
    warnings = []
    for shovel in shovels:
        for other in unloading:
            for a, b in ((shovel, other), (other, shovel)):
                reason = network.why_no_route(a.junction, b.junction)
                if reason:
                    warnings.append(f"No route from '{a.id}' to '{b.id}': {reason}.")
    return warnings


def main(arguments):
    if len(arguments) not in (1, 2):
        print("Use: python -m harp.checker map.json   or   python -m harp.checker roads.csv places.csv")
        return 2
    try:
        network = load_map(*arguments)
    except MapError as error:
        print(f"This map cannot be used. Problems found: {len(error.problems)}")
        for problem in error.problems:
            print(f"  - {problem}")
        return 1
    except OSError as error:
        print(f"Could not open the file: {error}")
        return 1
    warnings = check(network)
    length = sum(r.length for r in network.roads.values() if not r.blocked) / 1000
    print(f"{network.name}: {len(network.roads)} roads, {len(network.junctions)} junctions, "
          f"{len(network.places)} places, {length:.1f} km open")
    print(f"Warnings: {len(warnings)}")
    for warning in warnings:
        print(f"  - {warning}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
