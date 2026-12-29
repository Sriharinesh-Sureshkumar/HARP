"""Small maps shared by the tests."""

import math

from harp.network import Network, Road


def network(junctions, roads):
    """roads: (id, start, end) or (id, start, end, {options}). Straight, with a point every 50 m or so."""
    made = {}
    for id, a, b, *options in roads:
        p, q = junctions[a], junctions[b]
        n = max(1, round(math.dist(p, q) / 50))
        points = [tuple(p[k] + (q[k] - p[k]) * i / n for k in range(3)) for i in range(n + 1)]
        made[id] = Road(id, a, b, points, **(options[0] if options else {}))
    return Network("test", junctions, made, {})


# A steep 1000 m road over a hill, or a flat 1200 m way round it.
HILL = network(
    {"A": (0, 0, 0), "top": (500, 0, 50), "B": (1000, 0, 0), "side": (500, 332, 0)},
    [("up", "A", "top"), ("down", "top", "B"), ("round1", "A", "side"), ("round2", "side", "B")])
