"""Checks that the Bingham Canyon map is complete, drivable and honest."""

import json
import math
from importlib.resources import files

import pytest

MAP = json.loads(files("harp").joinpath("data", "bingham.json").read_text(encoding="utf-8"))
ROADS = MAP["roads"]
JUNCTIONS = MAP["junctions"]
PLACES = {p["id"]: p for p in MAP["places"]}
SHOVELS = [i for i, p in PLACES.items() if p["kind"] == "shovel"]
DESTINATIONS = [i for i, p in PLACES.items() if p["kind"] in ("crusher", "dump")]


def reachable(start):
    """Every junction a truck can get to on open roads, obeying one-way signs."""
    exits = {}
    for road in ROADS:
        if road["blocked"]:
            continue
        exits.setdefault(road["from"], []).append(road["to"])
        if not road["one_way"]:
            exits.setdefault(road["to"], []).append(road["from"])
    seen, stack = set(), [start]
    while stack:
        junction = stack.pop()
        if junction not in seen:
            seen.add(junction)
            stack.extend(exits.get(junction, []))
    return seen


def test_open_roads_meet_exactly_at_their_junctions():
    for road in ROADS:
        for end, point in (("from", road["points"][0]), ("to", road["points"][-1])):
            junction = JUNCTIONS[road[end]]
            assert point[:2] == [junction["x"], junction["y"]]
            if not road["blocked"]:
                assert point[2] == junction["height"]


def test_open_roads_stay_within_the_gradient_limit():
    for road in ROADS:
        if road["blocked"]:
            continue
        for a, b in zip(road["points"], road["points"][1:]):
            distance = math.hypot(b[0] - a[0], b[1] - a[1])
            # Values are stored to the nearest centimetre, so allow 3 cm.
            assert abs(b[2] - a[2]) <= 0.12 * distance + 0.03


@pytest.mark.parametrize("shovel", SHOVELS)
@pytest.mark.parametrize("destination", DESTINATIONS)
def test_trucks_can_make_the_round_trip(shovel, destination):
    a, b = PLACES[shovel]["junction"], PLACES[destination]["junction"]
    assert b in reachable(a)
    assert a in reachable(b)


def test_mountain_tracks_are_blocked():
    # These OpenStreetMap ways climb the natural mountainside west of the pit.
    for way in (1110396339, 1110396340, 1110396342):
        assert all(r["blocked"] for r in ROADS if r["osm_way"] == way)


def test_places_admit_they_are_not_exact():
    for place in PLACES.values():
        assert place["certainty"] in ("approximate", "assumed")
        assert place["note"]


def test_openstreetmap_is_credited():
    assert "OpenStreetMap contributors" in MAP["licence"]
