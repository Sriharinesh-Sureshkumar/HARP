"""Make the ground around Bingham Canyon for the 3D view: heights and an aerial photo.

Run:  .venv/Scripts/python tools/build_ground.py        (Windows, needs the internet once)

Heights: USGS 3DEP, every 5 m, with lighter files at 10 m and 20 m for weaker devices.
The newest survey (autumn 2023) has a hole over the pit, so the pit and the land west of it come
from the summer of 2018. They are read from the survey files themselves. The USGS map server
fills holes from other years without saying so.
Photo: USDA NAIP, 9 and 18 September 2018, because it must match the shape of the pit.

Each height file is a gzip file. Heights are whole steps of 0.1 m above the lowest one.
A height is stored as its difference from what its three earlier neighbours suggest,
because small numbers compress well. The low bytes come first, then the high bytes.
"""

import array
import gzip
import json
import struct
import subprocess
import time
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

from build_bingham import CACHE, CENTRE_LAT, CENTRE_LON, M_PER_LAT, M_PER_LON, ROOT
from survey_tiff import Survey, utm12

OUTPUT = ROOT / "web" / "src" / "ground"

# The ground is cut into square tiles, so that far ones can be drawn with less detail.
TILE_M, ACROSS, DOWN = 640, 14, 11
WEST, SOUTH = -3750, -3260  # leaves about 500 m around the roads
EAST, NORTH = WEST + TILE_M * ACROSS, SOUTH + TILE_M * DOWN
CELL_M = 5
LEVELS = (5, 10, 20)  # metres between heights
STEP_M = 0.1

# Newest first. Each covers part of the area, in squares of 10 km.
SURVEYS = [
    ("UT_2023SaltLakeCo_C24", "USGS_1M_12", ("x40y449", "x40y450")),
    ("UT_Central_QL2_2018", "USGS_one_meter", ("x40y449", "x39y449", "x40y450", "x39y450")),
    ("UT_Central_Ql2_TL_2018", "USGS_one_meter", ("x40y449", "x39y449", "x40y450", "x39y450")),
]
# Two small gaps at the north edge, away from the roads, come from the seamless 10 m map instead.
SERVER = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
SEAMLESS = 5293  # the server's number for "USGS 1/3 Arc Second n41w113", so that it cannot use anything else
GAPS = (-1000, 3180, 2600, 3780)  # west, south, east and north of the part with gaps
PHOTOS = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox"
PHOTO_NAMES = {  # each photo, with its west, south, east and north edges in degrees. Later ones go on top
    "ut_m_4011232_sw_12_060_20180918_20181209": (-112.1279, 40.498, -112.0597, 40.5645),
    "ut_m_4011240_nw_12_060_20180918_20181209": (-112.1279, 40.4355, -112.0597, 40.502),
    "ut_m_4011239_nw_12_060_20180909_20181209": (-112.253, 40.4354, -112.1846, 40.5021),
    "ut_m_4011239_ne_12_060_20180909_20181210": (-112.1904, 40.4355, -112.1221, 40.502),
    "ut_m_4011231_sw_12_060_20180909_20181209": (-112.253, 40.4979, -112.1846, 40.5646),
    "ut_m_4011231_se_12_060_20180909_20181209": (-112.1905, 40.498, -112.1221, 40.5645),
}
PHOTO_SIZES = (4480, 2240, 1120)  # pixels across: 2, 4 and 8 m for each pixel
PHOTO_PARTS = (4, 2)  # the server gives at most 2048 pixels each way, so the photo is fetched in parts


def download(url, fields):
    request = urllib.request.Request(f"{url}?{urllib.parse.urlencode(fields)}", headers={"User-Agent": "road-data-research/1.0"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=240) as reply:
                return reply.read()
        except OSError:
            if attempt == 5:
                raise
            time.sleep(5 * (attempt + 1))


def box(west, south, east, north):
    """Map metres to 'longitude, latitude' corners."""
    return ",".join(f"{v:.8f}" for v in (CENTRE_LON + west / M_PER_LON, CENTRE_LAT + south / M_PER_LAT,
                                         CENTRE_LON + east / M_PER_LON, CENTRE_LAT + north / M_PER_LAT))


def open_surveys():
    return [(project, Survey(project, start, square, CACHE)) for project, start, squares in SURVEYS for square in squares]


def survey_height(surveys, x, y):
    """The newest height at a spot on the map, and the survey it is from."""
    east, north = utm12(CENTRE_LAT + y / M_PER_LAT, CENTRE_LON + x / M_PER_LON)
    for project, survey in surveys:
        height = survey.height(east, north)
        if height is not None:
            return height, project
    return None, "seamless 10 m map"


def download_gaps():
    """A height every 5 m for the part of the area that has gaps."""
    west, south, east, north = GAPS
    columns, rows = (east - west) // CELL_M + 1, (north - south) // CELL_M + 1
    half = CELL_M / 2  # heights are for pixel centres, so the picture starts half a cell further out
    path = CACHE / "ground_gaps.f32"
    if not path.exists():
        path.write_bytes(download(SERVER, {
            "bbox": box(west - half, south - half, east + half, north + half), "bboxSR": 4326, "imageSR": 4326,
            "size": f"{columns},{rows}", "format": "bsq", "pixelType": "F32", "interpolation": "RSP_BilinearInterpolation",
            "mosaicRule": json.dumps({"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": [SEAMLESS]}),
            "adjustAspectRatio": "false", "f": "image"})[:4 * columns * rows])
    heights = array.array("f", path.read_bytes())
    return lambda x, y: heights[(north - y) // CELL_M * columns + (x - west) // CELL_M]


def download_heights():
    """Rows from north to south, each from west to east."""
    columns, rows = (EAST - WEST) // CELL_M + 1, (NORTH - SOUTH) // CELL_M + 1
    surveys, gap_height, used, grid = open_surveys(), download_gaps(), Counter(), array.array("f")
    for j in range(rows):
        for i in range(columns):
            x, y = WEST + i * CELL_M, NORTH - j * CELL_M
            height, project = survey_height(surveys, x, y)
            if height is None:
                if not (GAPS[0] <= x <= GAPS[2] and GAPS[1] <= y <= GAPS[3]):
                    raise SystemExit(f"No survey has a height at {x}, {y}.")
                height = gap_height(x, y)
            grid.append(height)
            used[project] += 1
    for project, count in used.items():
        print(f"{project}: {100 * count / len(grid):.1f}% of the area")
    if not (1000 < min(grid) and max(grid) < 3500):
        raise SystemExit("Some heights are missing.")
    return columns, rows, grid


def pack(columns, rows, steps):
    """Whole numbers to a small gzip file. web/src/ground.ts does the reverse."""
    changes = array.array("H")
    for j in range(rows):
        for i in range(columns):
            k = j * columns + i
            left = steps[k - 1] if i else None
            above = steps[k - columns] if j else None
            if i and j:
                guess = left + above - steps[k - columns - 1]
            else:
                guess = left if i else above if j else 0
            changes.append((steps[k] - guess) & 0xFFFF)
    data = changes.tobytes()
    return gzip.compress(data[::2] + data[1::2], 9, mtime=0)


def build_heights():
    columns, rows, grid = download_heights()
    lowest = min(grid)
    steps = [round((height - lowest) / STEP_M) for height in grid]
    for level in LEVELS:
        skip = level // CELL_M
        wide, high = (columns - 1) // skip + 1, (rows - 1) // skip + 1
        chosen = [steps[j * skip * columns + i * skip] for j in range(high) for i in range(wide)]
        path = OUTPUT / f"heights_{level}m.bin"
        path.write_bytes(pack(wide, high, chosen))
        print(f"{path.name}: {wide} x {high} heights, {path.stat().st_size / 1000:.0f} kB")
    return round(lowest, 3)


def build_photo():
    pieces = []
    wide, high = PHOTO_SIZES[0], PHOTO_SIZES[0] * DOWN // ACROSS
    w, h = wide // PHOTO_PARTS[0], high // PHOTO_PARTS[1]
    for column in range(PHOTO_PARTS[0]):
        for row in range(PHOTO_PARTS[1]):
            east, south = (EAST - WEST) / PHOTO_PARTS[0], (NORTH - SOUTH) / PHOTO_PARTS[1]
            corners = box(WEST + column * east, NORTH - (row + 1) * south, WEST + (column + 1) * east, NORTH - row * south)
            a = [float(v) for v in corners.split(",")]
            for name, b in PHOTO_NAMES.items():
                if a[0] >= b[2] or a[2] <= b[0] or a[1] >= b[3] or a[3] <= b[1]:
                    continue
                path = CACHE / f"photo_{name}_{column}_{row}_{w}x{h}.png"  # PNG, because it is see-through outside the photo
                if not path.exists():
                    data = download(f"{PHOTOS}/{corners}/{w}x{h}.png", {
                        "collection": "naip", "item": name, "assets": "image", "asset_bidx": "image|1,2,3"})
                    if struct.unpack(">II", data[16:24]) != (w, h):
                        raise SystemExit("The photo server sent a picture of another size.")
                    path.write_bytes(data)
                    print(f"photo {name} {column},{row}", flush=True)
                pieces.append(f"{path}*{column * w}*{row * h}")
    script = ROOT / "tools" / "join_photos.ps1"
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script), "-Pieces", "|".join(pieces), "-Size", f"{wide}|{high}",
                    "-Folder", str(OUTPUT), "-Widths", "|".join(map(str, PHOTO_SIZES))], check=True)


def main():
    CACHE.mkdir(exist_ok=True)
    OUTPUT.mkdir(exist_ok=True)
    lowest = build_heights()
    build_photo()
    facts = {
        "west": WEST, "north": NORTH, "tile_m": TILE_M, "across": ACROSS, "down": DOWN,
        "lowest_m": lowest, "step_m": STEP_M,
        "sources": {
            "heights": [
                {"title": "USGS 3DEP 1 m, project UT_2023SaltLakeCo_C24", "surveyed": "2023-10-07 to 2023-11-05", "covers": "east of the pit"},
                {"title": "USGS 3DEP 1 m, projects UT_Central_QL2_2018 and UT_Central_Ql2_TL_2018", "surveyed": "2018-06-05 to 2018-09-03",
                 "covers": "the pit and the land west of it"},
            ],
            "photo": {"title": "USDA National Agriculture Imagery Program (NAIP)", "taken": "2018-09-09 and 2018-09-18",
                      "url": "https://planetarycomputer.microsoft.com/dataset/naip"},
        },
    }
    (OUTPUT / "ground.json").write_text(json.dumps(facts, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
