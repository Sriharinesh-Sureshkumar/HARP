"""Read a mine map from a HARP file (.json) or from spreadsheet files (.csv).

A file with mistakes is refused with a MapError that lists all of them.
"""

import csv
import io
import json
import math
from importlib.resources import files
from pathlib import Path

from harp.network import JOIN_M, ROLLING_PERCENT, SPEED_LIMIT_KMH, TRACTION, MapError, Network, Place, Road

PLACE_KINDS = ("shovel", "crusher", "dump", "parking", "other")
LEAST_WIDTH_M, MOST_WIDTH_M = 3, 100  # anything else is probably a typing mistake
MAX_HEIGHT_GAP_M = 1.0  # roads that meet may differ in height by this much

BYTE_MARK = "\ufeff"  # an invisible mark Excel puts at the start of a file

DATA = files("harp").joinpath("data")
SURFACES = set(ROLLING_PERCENT)


def load_bingham():
    return read_harp(json.loads(DATA.joinpath("bingham.json").read_text(encoding="utf-8")))


def load_map(path, places=None):
    """Load a .json map, or a .csv file of roads with an optional .csv file of places."""
    path = Path(path)
    kind = path.suffix.lower()
    if kind == ".csv":
        return read_csv(read_text(path), read_text(places) if places else None)
    if kind != ".json":
        raise MapError([f"'{path.name}' is not a .json or .csv file."])
    if places:
        raise MapError(["A .json map already holds its places. A places file only goes with a .csv map."])
    return read_json(*read_text(path))


def read_text(path):
    """The file's name and its text."""
    path = Path(path)
    try:
        return path.name, path.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        raise MapError([f"'{path.name}' is not saved as UTF-8. In Excel, save it as 'CSV UTF-8'."]) from None


def read_files(files):
    """Load a map from (name, text) pairs: one .json, or a roads .csv with or without a places .csv.

    The two .csv files may come in either order. Only the roads file has a 'road' column.
    """
    kinds = [Path(name).suffix.lower() for name, _ in files]
    wrong = [f"'{name}' is not a .json or .csv file." for (name, _), kind in zip(files, kinds) if kind not in (".json", ".csv")]
    if wrong:
        raise MapError(wrong)
    if kinds == [".json"]:
        return read_json(*files[0])
    if kinds not in ([".csv"], [".csv", ".csv"]):
        raise MapError(["Choose one .json map, or a roads .csv file with its places .csv file."])
    roads = [file for file in files if "road" in column_names(file[1])]
    if not roads:
        raise MapError(["No roads file was chosen. It is the .csv file with a 'road' column."])
    if len(roads) == 2:
        raise MapError(["Both files are roads files. Choose one roads file and one places file."])
    places = [file for file in files if file is not roads[0]]
    return read_csv(roads[0], places[0] if places else None)


def read_json(name, text):
    try:
        data = json.loads(text.removeprefix(BYTE_MARK))
    except ValueError as error:
        raise MapError([f"'{name}' is not valid JSON: {error}"]) from None
    except RecursionError:
        raise MapError([f"'{name}' is not a HARP map."]) from None
    return read_harp(data)


def number(value):
    """The value as a normal number, or None. Rejects blanks, text, NaN and infinity."""
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return result if math.isfinite(result) else None


def good_width(value):
    return value is not None and LEAST_WIDTH_M <= value <= MOST_WIDTH_M


def check_units(points, problems):
    """Latitude and longitude typed in place of metres would shrink the mine to nothing."""
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    width = max(max(xs) - min(xs), max(ys) - min(ys)) if points else 0
    if 0 < width < 2:
        problems.append("The whole map is under 2 m wide. x and y must be in metres, not degrees.")


# ---------- HARP file ----------

def read_harp(data):
    problems, junctions, roads, places = [], {}, {}, {}
    if not isinstance(data, dict) or not isinstance(data.get("junctions"), dict) or not isinstance(data.get("roads"), list):
        raise MapError(["A HARP file needs 'junctions' and 'roads'."])

    for id, j in data["junctions"].items():
        values = [number(j.get(k)) for k in ("x", "y", "height")] if isinstance(j, dict) else [None]
        if None in values:
            problems.append(f"Junction '{id}' needs a number for x, y and height.")
        else:
            junctions[id] = tuple(values)

    for position, r in enumerate(data["roads"], 1):
        if not isinstance(r, dict):
            problems.append(f"Road number {position} is not written correctly.")
            continue
        id = str(r.get("id", position))
        rows = r.get("points")
        rows = rows if isinstance(rows, list) else []
        points = [tuple(number(v) for v in p[:3]) if isinstance(p, list) and len(p) >= 3 else (None,) for p in rows]
        road = Road(id, str(r.get("from")), str(r.get("to")), points, r.get("one_way", False),
                    str(r.get("surface", "B")), r.get("blocked") or None, r.get("name"),
                    r.get("speed_limit_kmh"), read_design(r.get("design"), points), r.get("width"))
        found = []
        if id in roads:
            found.append("is listed twice")
        if any(None in p for p in points):
            found.append("has a point without a number for x, y or height")
        elif len(points) < 2 or road.length == 0:
            found.append("needs at least two different points")
        if not isinstance(road.one_way, bool):
            found.append("needs true or false for one_way")
        if road.surface not in SURFACES:
            found.append(f"has unknown surface '{road.surface}' (use {', '.join(sorted(SURFACES))})")
        if road.speed_limit_kmh is not None:
            road.speed_limit_kmh = number(road.speed_limit_kmh)
            if not road.speed_limit_kmh or road.speed_limit_kmh < 0:
                found.append("needs a speed limit above 0")
        if road.width is not None:
            road.width = number(road.width)
            if not good_width(road.width):
                found.append(f"needs a width from {LEAST_WIDTH_M} to {MOST_WIDTH_M} m")
        for junction in (road.start, road.end):
            if junction not in data["junctions"]:
                found.append(f"uses junction '{junction}', which does not exist")
        if not found and road.start in junctions and road.end in junctions:
            for junction, point in ((road.start, points[0]), (road.end, points[-1])):
                x, y, height = junctions[junction]
                if math.dist((x, y), point[:2]) > JOIN_M:
                    found.append(f"does not reach junction '{junction}'")
                # A blocked road is never driven, so its height is allowed to differ.
                elif not road.blocked and abs(height - point[2]) > MAX_HEIGHT_GAP_M:
                    found.append(f"meets junction '{junction}' at a different height")
        problems += [f"Road '{id}' {f}." for f in found]
        roads[id] = road

    listed = data.get("places", [])
    if not isinstance(listed, list) or not all(isinstance(p, dict) for p in listed):
        problems.append("'places' must be a list, with each place in curly brackets.")
        listed = []
    for p in listed:
        limit = p.get("crusher_t_per_h")
        place = Place(str(p.get("id")), p.get("kind"), str(p.get("junction")), p.get("note", ""),
                      str(p.get("certainty") or ""), None if limit is None else number(limit))
        if limit is not None and (place.crusher_t_per_h is None or place.crusher_t_per_h < 1):
            problems.append(f"Place '{place.id}' needs a crusher_t_per_h of 1 or more, or none.")
        if place.id in places:
            problems.append(f"There are two places called '{place.id}'.")
        if place.kind not in PLACE_KINDS:
            problems.append(f"Place '{place.id}' has unknown kind '{place.kind}' (use {', '.join(PLACE_KINDS)}).")
        if place.junction not in data["junctions"]:
            problems.append(f"Place '{place.id}' uses junction '{place.junction}', which does not exist.")
        places[place.id] = place

    assumptions = data.get("assumptions")
    speed_limit = number(data.get("speed_limit_kmh", SPEED_LIMIT_KMH))
    traction = number(data.get("traction", TRACTION))
    if speed_limit is None or speed_limit <= 0:
        problems.append("speed_limit_kmh must be a number above 0.")
    if traction is None or not 0 < traction <= 1:
        problems.append("traction must be a number above 0 and up to 1.")
    if not roads:
        problems.append("The map has no roads.")
    if not problems:
        check_units([p for r in roads.values() for p in r.points], problems)
    if problems:
        raise MapError(problems)
    return Network(str(data.get("name", "Unnamed map")), junctions, roads, places, speed_limit, traction,
                   str(data.get("licence") or ""), str(data.get("ground") or ""),
                   [str(a) for a in assumptions] if isinstance(assumptions, list) else [])


def read_design(corners, points):
    """The corners a road was drawn with, or None when they are missing or do not fit its points."""
    if not isinstance(corners, list) or len(corners) < 2 or not all(isinstance(c, dict) for c in corners):
        return None
    made = [{"x": number(c.get("x")), "y": number(c.get("y")), "radius": number(c.get("radius")),
             "height": number(c.get("height"))} for c in corners]
    if any(c["x"] is None or c["y"] is None or c["radius"] is None or c["radius"] < 0 for c in made):
        return None
    for corner, point in ((made[0], points[:1]), (made[-1], points[-1:])):
        if corner["height"] is None or not point or None in point[0]:
            return None
        if math.dist((corner["x"], corner["y"]), point[0][:2]) > JOIN_M:
            return None
    return made


def to_harp(network):
    """The reverse of read_harp: the network as plain data, ready to save as a HARP file."""
    return {
        "name": network.name,
        "licence": network.licence,
        "ground": network.ground,
        "assumptions": network.assumptions,
        "speed_limit_kmh": network.speed_limit_kmh,
        "traction": network.traction,
        "point_columns": ["x", "y", "height"],
        "junctions": {id: dict(zip(("x", "y", "height"), point)) for id, point in network.junctions.items()},
        "roads": [{"id": r.id, "name": None if r.name is None else str(r.name), "from": r.start, "to": r.end,
                   "one_way": r.one_way, "surface": r.surface, "blocked": str(r.blocked) if r.blocked else None,
                   "speed_limit_kmh": r.speed_limit_kmh, "width": r.width, "design": r.design, "points": [list(p) for p in r.points]}
                  for r in network.roads.values()],
        "places": [{"id": p.id, "kind": p.kind, "junction": p.junction, "note": str(p.note or ""),
                    "certainty": p.certainty, "crusher_t_per_h": p.crusher_t_per_h}
                   for p in network.places.values()],
    }


# ---------- CSV files ----------

def column_names(text):
    """The column names in the first line."""
    try:
        first = next(csv.reader(io.StringIO(text.removeprefix(BYTE_MARK), newline="")), [])
    except csv.Error:
        return []
    return [name.strip().lower() for name in first]


def read_rows(file, needed):
    file_name, text = file
    try:
        names = column_names(text)
        missing = [n for n in needed if n not in names]
        if missing:
            raise MapError([f"'{file_name}' is missing the column: {', '.join(missing)}."])
        reader = csv.DictReader(io.StringIO(text.removeprefix(BYTE_MARK), newline=""))
        reader.fieldnames  # reads the first line, so it is not taken as a row
        reader.fieldnames = names
        rows = []
        for row in reader:
            clean = {k: (v or "").strip() for k, v in row.items() if isinstance(k, str) and not isinstance(v, list)}
            if any(clean.values()):
                rows.append((f"{file_name} line {reader.line_num}", clean))
        return rows
    except csv.Error as error:
        raise MapError([f"'{file_name}' cannot be read as a .csv file: {error}."]) from None


def read_csv(roads_file, places_file=None):
    """One row per road point. Roads join wherever they share a point. Each file is a (name, text) pair."""
    problems, drawn, every_point = [], {}, []
    for where, row in read_rows(roads_file, ("road", "x", "y", "height")):
        point = tuple(number(row[k]) for k in ("x", "y", "height"))
        if not row["road"]:
            problems.append(f"{where}: the road name is empty.")
            continue
        if None in point:
            problems.append(f"{where}: x, y and height must all be numbers.")
            continue
        every_point.append(point)
        road = drawn.setdefault(row["road"], {"points": [], "one_way": "", "surface": "", "blocked": "", "speed_limit": "", "width": ""})
        for key in ("one_way", "surface", "blocked", "speed_limit", "width"):
            value = row.get(key, "")
            if value and road[key] and value != road[key]:
                problems.append(f"{where}: road '{row['road']}' has two different values for {key}.")
            road[key] = road[key] or value
        if not road["points"] or math.dist(road["points"][-1][:2], point[:2]) > JOIN_M:
            road["points"].append(point)

    # Checked first, because degrees would also make every road look too short.
    wrong_units = []
    check_units(every_point, wrong_units)
    if wrong_units:
        raise MapError(problems + wrong_units)
    for id, road in drawn.items():
        if len(road["points"]) < 2:
            problems.append(f"Road '{id}' needs at least two different points.")
        if road["one_way"].lower() not in ("", "yes", "no"):
            problems.append(f"Road '{id}': one_way must be yes or no.")
        road["surface"] = road["surface"].upper() or "B"
        if road["surface"] not in SURFACES:
            problems.append(f"Road '{id}' has unknown surface '{road['surface']}' (use {', '.join(sorted(SURFACES))}).")
        if road["speed_limit"] and (number(road["speed_limit"]) or 0) <= 0:
            problems.append(f"Road '{id}': speed_limit must be a number above 0.")
        if road["width"] and not good_width(number(road["width"])):
            problems.append(f"Road '{id}': width must be a number from {LEAST_WIDTH_M} to {MOST_WIDTH_M} (metres).")
    if not drawn and not problems:
        problems.append("The map has no roads.")
    if problems:
        raise MapError(problems)

    network = join_roads(Path(roads_file[0]).stem, drawn)
    for where, row in read_rows(places_file, ("place", "kind", "x", "y")) if places_file else []:
        x, y, kind = number(row["x"]), number(row["y"]), row["kind"].lower()
        if not row["place"] or x is None or y is None:
            problems.append(f"{where}: a place needs a name and numbers for x and y.")
        elif kind not in PLACE_KINDS:
            problems.append(f"{where}: unknown kind '{row['kind']}' (use {', '.join(PLACE_KINDS)}).")
        else:
            try:
                network.add_place(row["place"], kind, x, y, row.get("note", ""))
            except MapError as error:
                problems += [f"{where}: {p}" for p in error.problems]
    if problems:
        raise MapError(problems)
    return network


def join_roads(name, drawn):
    """Find the shared points, make them junctions, and split the roads there."""
    groups, cells = [], {}  # points at the same spot; which groups are in each small square
    for id, road in drawn.items():
        last = len(road["points"]) - 1
        road["group"] = []
        for i, point in enumerate(road["points"]):
            cx, cy = math.floor(point[0] / JOIN_M), math.floor(point[1] / JOIN_M)
            near = (g for dx in (-1, 0, 1) for dy in (-1, 0, 1) for g in cells.get((cx + dx, cy + dy), ()))
            group = next((g for g in near if math.dist(groups[g]["point"][:2], point[:2]) <= JOIN_M), None)
            if group is None:
                group = len(groups)
                groups.append({"point": point, "uses": 0, "end": False, "low": point[2], "high": point[2], "roads": []})
                cells.setdefault((cx, cy), []).append(group)
            g = groups[group]
            g["uses"] += 1
            g["end"] = g["end"] or i in (0, last)
            g["low"], g["high"] = min(g["low"], point[2]), max(g["high"], point[2])
            if id not in g["roads"]:
                g["roads"].append(id)
            road["group"].append(group)

    problems, junctions = [], {}
    for number_, g in enumerate(groups):
        if not g["end"] and g["uses"] < 2:
            continue
        if g["high"] - g["low"] > MAX_HEIGHT_GAP_M:
            # Two roads passing at different heights is a bridge, so they do not join.
            if g["end"]:
                problems.append(f"Roads {', '.join(g['roads'])} meet at x={g['point'][0]:g}, y={g['point'][1]:g} "
                                f"but their heights differ by {g['high'] - g['low']:.1f} m.")
            continue
        junctions[number_] = f"j{len(junctions) + 1}"
    if problems:
        raise MapError(problems)

    roads = {}
    for id, road in drawn.items():
        cuts = [i for i, g in enumerate(road["group"]) if g in junctions]
        for part, (a, b) in enumerate(zip(cuts, cuts[1:]), 1):
            points = [groups[road["group"][a]]["point"], *road["points"][a + 1:b], groups[road["group"][b]]["point"]]
            new = id if len(cuts) == 2 else f"{id}.{part}"
            while new in roads or (new != id and new in drawn):
                new += "'"
            roads[new] = Road(new, junctions[road["group"][a]], junctions[road["group"][b]], points,
                              road["one_way"].lower() == "yes", road["surface"], road["blocked"] or None, id,
                              number(road["speed_limit"]), width=number(road["width"]))
    return Network(name, {j: groups[g]["point"] for g, j in junctions.items()}, roads, {})
