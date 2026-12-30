"""Build harp/data/bingham.json from public data.

Roads:   OpenStreetMap as it was on 1 July 2023.
Heights: USGS 3DEP 1 m surveys. The newest one (autumn 2023) has a hole over the pit, which the
server fills from the summer of 2018. 78% of the open road points have 2018 heights.

The roads are therefore about five years newer than the heights in the pit. Pits change shape
as they are dug, which is one likely reason for the steep places corrected in step 4.

Steps:
1. Keep the largest connected road network and split it at junctions.
2. Read the survey height every 10 m, then average it over 60 m.
3. Block roads a haul truck should not use (see block_roads).
4. Limit the gradient of the open roads to 12% (see limit_gradient).

Run:  python tools/build_bingham.py
Downloads are kept in .cache/ so a second run does not need the internet.
"""

import heapq
import json
import math
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
OUTPUT = ROOT / "harp" / "data" / "bingham.json"

CENTRE_LAT, CENTRE_LON, RADIUS_M = 40.523, -112.151, 2500
ROAD_DATE = "2023-07-01T00:00:00Z"
PIT_OUTLINE = 1121082384  # OpenStreetMap id of the pit outline
CONVEYOR_PIT_END = (40.5411379, -112.1506712)  # OpenStreetMap way 1451905153

SAMPLE_M = 10
AVERAGE_M = 60
MAX_GRADIENT = 0.12

# Metres per degree near the mine.
M_PER_LAT = 111050
M_PER_LON = 111320 * math.cos(math.radians(CENTRE_LAT))

OVERPASS = "https://overpass-api.de/api/interpreter"
USGS = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples"

# OpenStreetMap junction ids, chosen by looking at a USGS aerial photo.
PLACES = [
    ("shovel_east", "shovel", 9960680400, "assumed", "Road ends on a wide bench in the aerial photo."),
    ("shovel_south_low", "shovel", 9960656708, "assumed", "Road ends on a wide bench in the aerial photo."),
    ("shovel_south_high", "shovel", 9955494324, "assumed", "Road ends on a wide bench in the aerial photo."),
    ("waste_dump_north_east", "dump", 9958383584, "approximate", "Road ends on what looks like a waste dump in the aerial photo."),
]


def post(url, fields):
    data = urllib.parse.urlencode(fields).encode()
    request = urllib.request.Request(url, data, {"User-Agent": "road-data-research/1.0"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=180) as reply:
                return json.load(reply)
        except (OSError, ValueError):
            if attempt == 4:
                raise
            time.sleep(5 * (attempt + 1))


def download_roads():
    path = CACHE / "bingham_roads.json"
    if not path.exists():
        query = (
            f'[out:json][timeout:120][date:"{ROAD_DATE}"];'
            f'(way["highway"](around:{RADIUS_M},{CENTRE_LAT},{CENTRE_LON});way({PIT_OUTLINE}););'
            "out body geom;"
        )
        path.write_text(json.dumps(post(OVERPASS, {"data": query})), encoding="utf-8")
    elements = json.loads(path.read_text(encoding="utf-8"))["elements"]
    roads = [e for e in elements if "highway" in e.get("tags", {})]
    outline = next(e for e in elements if e["id"] == PIT_OUTLINE)["geometry"]
    return roads, [(p["lon"], p["lat"]) for p in outline]


def download_heights(points):
    """Return the survey height at each (lon, lat), using saved values if present."""
    path = CACHE / "bingham_heights.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    names = [f"{lon:.7f},{lat:.7f}" for lon, lat in points]
    missing = [(n, p) for n, p in dict(zip(names, points)).items() if n not in saved]
    for start in range(0, len(missing), 400):
        batch = missing[start:start + 400]
        shape = {"points": [list(p) for _, p in batch], "spatialReference": {"wkid": 4326}}
        reply = post(USGS, {
            "geometry": json.dumps(shape), "geometryType": "esriGeometryMultipoint",
            "returnFirstValueOnly": "true", "interpolation": "RSP_BilinearInterpolation", "f": "json",
        })
        for sample in reply["samples"]:
            saved[batch[sample["locationId"]][0]] = float(sample["value"])
        path.write_text(json.dumps(saved), encoding="utf-8")
    return [saved[n] for n in names]


def groups(links):
    """Group things that are joined: links is a list of (a, b) pairs."""
    neighbours = defaultdict(set)
    for a, b in links:
        neighbours[a].add(b)
        neighbours[b].add(a)
    seen, result = set(), []
    for first in neighbours:
        if first in seen:
            continue
        group, stack = set(), [first]
        while stack:
            node = stack.pop()
            if node not in group:
                group.add(node)
                stack.extend(neighbours[node] - group)
        seen |= group
        result.append(group)
    return result


def largest_network(ways):
    links = [(w["nodes"][0], n) for w in ways for n in w["nodes"]]
    biggest = max(groups(links), key=lambda g: sum(w["nodes"][0] in g for w in ways))
    return [w for w in ways if w["nodes"][0] in biggest]


def sample_way(way):
    """Points about every 10 m: distance, lon, lat, and node id for mapped points."""
    points, distance = [], 0.0
    shape = way["geometry"]
    for i, a in enumerate(shape):
        points.append({"d": distance, "lon": a["lon"], "lat": a["lat"], "node": way["nodes"][i]})
        if i + 1 == len(shape):
            break
        b = shape[i + 1]
        length = math.hypot((b["lon"] - a["lon"]) * M_PER_LON, (b["lat"] - a["lat"]) * M_PER_LAT)
        steps = max(1, round(length / SAMPLE_M))
        for step in range(1, steps):
            t = step / steps
            points.append({
                "d": distance + length * t, "node": None,
                "lon": a["lon"] + (b["lon"] - a["lon"]) * t,
                "lat": a["lat"] + (b["lat"] - a["lat"]) * t,
            })
        distance += length
    return points


def split_at_junctions(ways, crusher):
    uses = Counter()
    for way in ways:
        uses.update(way["nodes"])
        uses.update([way["nodes"][0], way["nodes"][-1]])
    roads = []
    for way in ways:
        piece = []
        for point in way["points"]:
            piece.append(point)
            is_junction = point is crusher or (point["node"] and uses[point["node"]] > 1)
            if is_junction and len(piece) > 1:
                start = piece[0]["d"]
                roads.append({
                    "way": way["id"], "tags": way["tags"],
                    "points": [{**p, "d": p["d"] - start} for p in piece],
                })
                piece = [point]
    return roads


def average_heights(road):
    """Average height over 60 m. The window shrinks near the ends, so roads that
    meet at a junction keep the same height there."""
    points = road["points"]
    d = [p["d"] for p in points]
    z = [p["survey"] for p in points]
    area = [0.0]  # area under the height profile, from the start to each point
    for i in range(1, len(d)):
        area.append(area[-1] + (z[i] + z[i - 1]) / 2 * (d[i] - d[i - 1]))

    def area_to(x):
        for i in range(1, len(d)):
            if x <= d[i] + 1e-9:
                here = z[i - 1] + (z[i] - z[i - 1]) * (x - d[i - 1]) / (d[i] - d[i - 1])
                return area[i - 1] + (z[i - 1] + here) / 2 * (x - d[i - 1])
        return area[-1]

    for i, p in enumerate(points):
        half = min(AVERAGE_M / 2, d[i], d[-1] - d[i])
        p["height"] = z[i] if half < 1 else (area_to(d[i] + half) - area_to(d[i] - half)) / (2 * half)


def is_inside(lon, lat, outline):
    """Count how many outline edges lie to the right: odd means inside."""
    inside = False
    for (x1, y1), (x2, y2) in zip(outline, outline[1:] + outline[:1]):
        if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def block_roads(roads, outline, crusher_id):
    """Mark roads that trucks may not use, with the reason."""
    for road in roads:
        p = road["points"]
        length = p[-1]["d"]
        steep = sum(b["d"] - a["d"] for a, b in zip(p, p[1:])
                    if abs(b["height"] - a["height"]) > 0.15 * (b["d"] - a["d"]))
        in_pit = sum(is_inside(q["lon"], q["lat"], outline) for q in p) > len(p) / 2
        overall = abs(p[-1]["height"] - p[0]["height"]) / length
        road["blocked"] = None
        # Outside the pit, digging does not explain steepness, so believe the survey.
        if road["tags"]["highway"] == "track" or (not in_pit and length >= 400 and steep >= 0.2 * length):
            road["blocked"] = "mountain track"
        elif overall > 0.20:
            road["blocked"] = "too steep from end to end"
    open_links = [(r["from"], r["to"]) for r in roads if not r["blocked"]]
    main = next(g for g in groups(open_links) if crusher_id in g)
    for road in roads:
        if not road["blocked"] and road["from"] not in main:
            road["blocked"] = "only reached by blocked roads"


def limit_gradient(roads):
    """Change open-road heights so that no gradient is above MAX_GRADIENT.

    'low' is the highest surface that stays under the measured heights without
    breaking the limit. 'high' is the lowest one that stays above them. Their
    midpoint also obeys the limit. Each is found with Dijkstra's algorithm.
    """
    heights, links = {}, defaultdict(list)
    for r, road in enumerate(roads):
        if road["blocked"]:
            continue
        last = len(road["points"]) - 1
        road["keys"] = [road["from"] if i == 0 else road["to"] if i == last else (r, i) for i in range(last + 1)]
        for key, p in zip(road["keys"], road["points"]):
            heights[key] = p["height"]
        for i in range(last):
            a, b = road["keys"][i], road["keys"][i + 1]
            rise = MAX_GRADIENT * (road["points"][i + 1]["d"] - road["points"][i]["d"])
            links[a].append((b, rise))
            links[b].append((a, rise))

    def surface(sign):
        best = {k: sign * h for k, h in heights.items()}
        queue = [(h, n, k) for n, (k, h) in enumerate(best.items())]
        heapq.heapify(queue)
        count = len(queue)
        while queue:
            value, _, key = heapq.heappop(queue)
            if value > best[key]:
                continue
            for other, rise in links[key]:
                if value + rise < best[other] - 1e-9:
                    best[other] = value + rise
                    count += 1
                    heapq.heappush(queue, (best[other], count, other))
        return {k: sign * h for k, h in best.items()}

    low, high = surface(1), surface(-1)
    for road in roads:
        if not road["blocked"]:
            for key, p in zip(road["keys"], road["points"]):
                p["height"] = (low[key] + high[key]) / 2


def main():
    CACHE.mkdir(exist_ok=True)
    ways, outline = download_roads()
    ways = largest_network(ways)
    for way in ways:
        way["points"] = sample_way(way)
    points = [p for way in ways for p in way["points"]]
    for p, height in zip(points, download_heights([(p["lon"], p["lat"]) for p in points])):
        p["survey"] = height

    # The crusher goes on the road point closest to the pit end of the conveyor.
    crusher = min(points, key=lambda p: math.hypot(
        (p["lon"] - CONVEYOR_PIT_END[1]) * M_PER_LON, (p["lat"] - CONVEYOR_PIT_END[0]) * M_PER_LAT))
    crusher["node"] = crusher["node"] or "crusher"

    roads = split_at_junctions(ways, crusher)
    for road in roads:
        road["from"], road["to"] = (str(road["points"][i]["node"]) for i in (0, -1))
        average_heights(road)
    block_roads(roads, outline, str(crusher["node"]))
    limit_gradient(roads)

    junctions, result = {}, []
    for number, road in enumerate(roads, 1):
        shape = [[round((p["lon"] - CENTRE_LON) * M_PER_LON, 2), round((p["lat"] - CENTRE_LAT) * M_PER_LAT, 2),
                  round(p["height"], 2), round(p["survey"], 2)] for p in road["points"]]
        for end, i in (("from", 0), ("to", -1)):
            x, y, z, _ = shape[i]
            # An open road's height wins, because a blocked road is not corrected.
            if road[end] not in junctions or not road["blocked"]:
                junctions[road[end]] = {"x": x, "y": y, "height": z}
        result.append({
            "id": f"r{number}", "osm_way": road["way"], "name": road["tags"].get("name"),
            "from": road["from"], "to": road["to"], "one_way": road["tags"].get("oneway") == "yes",
            "surface": "B", "blocked": road["blocked"], "points": shape,
        })
    places = [{"id": "crusher", "kind": "crusher", "junction": str(crusher["node"]), "certainty": "approximate",
               "crusher_t_per_h": 4536,  # 120,000 x 0.9072 / 24
               "note": "Closest road point to the pit end of the ore conveyor mapped in OpenStreetMap. "
                       "Its limit is 120,000 short tons a day, worked without a stop, from a 1992 description at "
                       "https://utahrails.net/bingham/bingham-1992.php. The crusher has been moved since."}]
    places += [{"id": i, "kind": k, "junction": str(j), "certainty": c, "note": n} for i, k, j, c, n in PLACES]

    data = {
        "name": "Bingham Canyon, Utah (prototype map)",
        "licence": "Open Database Licence (ODbL) 1.0. Contains road data (c) OpenStreetMap contributors.",
        "ground": "bingham",
        "sources": {
            "roads": {"title": "OpenStreetMap", "as_of": ROAD_DATE[:10], "url": "https://www.openstreetmap.org/copyright"},
            "heights": {"title": "USGS 3DEP 1 m, projects UT_Central_QL2_2018, UT_Central_Ql2_TL_2018 and UT_2023SaltLakeCo_C24",
                        "surveyed": "2018-06-05 to 2018-09-03 in and west of the pit (78% of open road points), "
                                    "2023-10-07 to 2023-11-05 east of it",
                        "url": "https://www.sciencebase.gov/catalog/item/69670aadd4be02602c25697f"},
        },
        "assumptions": [
            f"Open-road gradients are limited to {MAX_GRADIENT:.0%}. The survey height is kept beside each height used.",
            "Heights in the pit are from 2018, but the roads are from 2023, so some roads may not match the ground.",
            "Every road has surface B from surfaces.json: firm, maintained dirt.",
            "Shovel positions are assumed. Crusher and dump positions are approximate.",
        ],
        "origin": {"lat": CENTRE_LAT, "lon": CENTRE_LON, "note": "x is metres east and y is metres north of here."},
        "point_columns": ["x", "y", "height", "survey_height"],
        "places": places, "junctions": junctions, "roads": result,
    }
    # One junction or road per line keeps the file small and still easy to compare.
    head = json.dumps({k: v for k, v in data.items() if k not in ("junctions", "roads")}, indent=2)[:-2]
    small = lambda v: json.dumps(v, separators=(",", ":"))
    text = head + ',\n  "junctions": {\n' + ",\n".join(f"    {small(k)}: {small(v)}" for k, v in junctions.items())
    text += '\n  },\n  "roads": [\n' + ",\n".join(f"    {small(r)}" for r in result) + "\n  ]\n}\n"
    OUTPUT.write_text(text, encoding="utf-8", newline="\n")

    total = Counter()
    for road in roads:
        total[road["blocked"] or "open"] += road["points"][-1]["d"] / 1000
    print(f"{len(result)} roads, {len(junctions)} junctions")
    print("km:", {k: round(v, 1) for k, v in total.items()})
    moved = sorted(abs(p["height"] - p["survey"]) for r in roads if not r["blocked"] for p in r["points"])
    print(f"open points moved more than 2 m from survey: {sum(m > 2 for m in moved) / len(moved):.0%}, "
          f"90% within {moved[int(0.9 * len(moved))]:.0f} m, largest {moved[-1]:.0f} m")


if __name__ == "__main__":
    main()
