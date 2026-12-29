"""How sharp the bends are.

The bend at a point is the circle through three spots on the road: 15 m before it, the
point itself, and 15 m after it. A small circle means a sharp bend.
"""

import math

LOOK_M = 15.0  # assumed: about the size of the tightest turn a Cat 777 can make


def bend_radius(before, here, after):
    """Radius in metres of the circle through three (x, y) spots. Infinite when straight."""
    a, b, c = math.dist(before, here), math.dist(here, after), math.dist(before, after)
    double_area = abs((here[0] - before[0]) * (after[1] - before[1])
                      - (here[1] - before[1]) * (after[0] - before[0]))
    if double_area < 1e-6 * a * b:
        # Dead straight, or turning straight back on itself.
        return math.inf if c >= max(a, b) else 0.0
    return a * b * c / (2 * double_area)


def bend_radii(points):
    """The bend radius at every point. The road is taken to run straight on past its ends."""
    flat = [p[:2] for p in points]
    back = flat[::-1]
    last = len(flat) - 1
    return [bend_radius(_walk(back, last - i), flat[i], _walk(flat, i)) for i in range(len(flat))]


def _walk(points, i):
    """The spot LOOK_M further along from point i."""
    left = LOOK_M
    if i == len(points) - 1:
        a, b = points[-2], points[-1]
        start = b
    else:
        for a, b in zip(points[i:], points[i + 1:]):
            step = math.dist(a, b)
            if step >= left:
                start = a
                break
            left -= step
            start = b
    size = math.dist(a, b)
    if size == 0:
        return start
    return tuple(start[k] + (b[k] - a[k]) / size * left for k in (0, 1))
