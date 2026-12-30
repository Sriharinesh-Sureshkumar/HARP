"""How wide a road must be for a truck. Widths are shown and checked, but do not change travel times."""

import json
from importlib.resources import files

DATA = files("harp").joinpath("data")
RULE = json.loads(DATA.joinpath("road_width.json").read_text(encoding="utf-8"))
TRUCK = json.loads(DATA.joinpath("cat_777.json").read_text(encoding="utf-8"))
TRUCK_WIDTH_M = TRUCK["size"]["operating_width_m"]


def least_width(one_way):
    """Metres of driving surface for one lane (one way) or two lanes."""
    lanes = 1 if one_way else 2
    return (RULE["per_lane"] * lanes + RULE["extra"]) * TRUCK_WIDTH_M


def road_width(road):
    """The width on the map, or the least one the rule allows when the map gives none."""
    return road.width if road.width else least_width(road.one_way)
