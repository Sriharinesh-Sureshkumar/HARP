"""Find where Bingham Canyon's roads run below steep ground, for the random rockfalls.

Run:  .venv/Scripts/python tools/build_steep.py        (no internet needed: it reads the heights that build_ground.py made)

A spot on a road counts when the ground within REACH_M of it, on either side, climbs away from the road at
STEEP_DEG or more over ACROSS_M. It only makes a pretend rockfall likelier there. It is not a rockfall
risk: that depends on the rock, its cracks, water and blasting, which this map does not have.
"""

import array
import gzip
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GROUND = ROOT / "web" / "src" / "ground"
OUTPUT = ROOT / "harp" / "data" / "rockfall_steep.json"

CELL_M = 5
STEP_M = 10  # one check every so many metres of road
REACH_M = 50
ACROSS_M = 15
STEEP_DEG = 35  # assumed: a little less than the angle at which loose rock comes to rest


def unpack():
    """The reverse of pack() in build_ground.py. Returns a function: height at (x, y)."""
    facts = json.loads((GROUND / "ground.json").read_text(encoding="utf-8"))
    cells = facts["tile_m"] // CELL_M
    columns, rows = facts["across"] * cells + 1, facts["down"] * cells + 1
    data = gzip.decompress((GROUND / "heights_5m.bin").read_bytes())
    half, steps = len(data) // 2, array.array("H", bytes(2 * columns * rows))
    for j in range(rows):
        for i in range(columns):
            k = j * columns + i
            left, above = steps[k - 1] if i else 0, steps[k - columns] if j else 0
            guess = left + above - steps[k - columns - 1] if i and j else left if i else above
            steps[k] = (data[k] + 256 * data[half + k] + guess) & 0xFFFF

    def height(x, y):
        a, b = (x - facts["west"]) / CELL_M, (facts["north"] - y) / CELL_M
        i, j = min(max(int(a), 0), columns - 2), min(max(int(b), 0), rows - 2)
        u, v, k = a - i, b - j, j * columns + i
        top = steps[k] * (1 - u) + steps[k + 1] * u
        low = steps[k + columns] * (1 - u) + steps[k + columns + 1] * u
        return facts["lowest_m"] + facts["step_m"] * (top * (1 - v) + low * v)
    return height


def is_steep(height, x, y, dx, dy):
    """(dx, dy): the direction of the road, one metre long."""
    road, rise = height(x, y), ACROSS_M * math.tan(math.radians(STEEP_DEG))
    for side in (1, -1):
        climb = [height(x - dy * side * d, y + dx * side * d) for d in range(0, REACH_M + 1, CELL_M)]
        for near, far in zip(climb, climb[ACROSS_M // CELL_M:]):
            if far - near >= rise and far > road + rise / 2:
                return True
    return False


def steep_parts(height, points):
    """[[from, to]] as shares of the road's length."""
    flat = [math.dist(a[:2], b[:2]) for a, b in zip(points, points[1:])]
    total, parts = sum(flat), []
    count = max(1, round(total / STEP_M))
    for n in range(count):
        left = (n + 0.5) / count * total
        for i, long in enumerate(flat):
            if left <= long or i == len(flat) - 1:
                break
            left -= long
        a, b = points[i], points[i + 1]
        t = left / long if long else 0
        dx, dy = ((b[0] - a[0]) / long, (b[1] - a[1]) / long) if long else (1, 0)
        if is_steep(height, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, dx, dy):
            if parts and abs(parts[-1][1] - n / count) < 1e-9:
                parts[-1][1] = (n + 1) / count
            else:
                parts.append([n / count, (n + 1) / count])
    return [[round(a, 4), round(b, 4)] for a, b in parts]


def main():
    import sys
    sys.path.insert(0, str(ROOT))
    from harp.loader import load_bingham
    height = unpack()
    network = load_bingham()
    steep = {id: parts for id, road in network.roads.items() if (parts := steep_parts(height, road.points))}
    metres = sum(network.roads[id].length * sum(b - a for a, b in parts) for id, parts in steep.items())
    print(f"{len(steep)} of {len(network.roads)} roads, {metres / 1000:.1f} of "
          f"{sum(r.length for r in network.roads.values()) / 1000:.1f} km")
    lines = ",\n".join(f"    {json.dumps(id)}: {json.dumps(parts)}" for id, parts in steep.items())
    OUTPUT.write_text(f'''{{
  "note": "Parts of Bingham Canyon's roads below steep ground, as shares of each road's length. Made by tools/build_steep.py. Not a rockfall risk.",
  "rule": "Ground within {REACH_M} m climbs at {STEEP_DEG} degrees or more over {ACROSS_M} m (assumed)",
  "source": "USGS 3DEP heights, every {CELL_M} m, surveyed in 2018 and 2023",
  "roads": {{
{lines}
  }}
}}
''', encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
