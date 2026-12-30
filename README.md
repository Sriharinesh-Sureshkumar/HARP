# HARP: Haulage Analysis and Route Planner

A prototype route planner for haul trucks in open-pit mines.

**Status: early prototype. Route planning works from the terminal and on a
website you run yourself. It is not online yet.**

HARP compares the shortest route with the fastest one for a Cat 777, using road
gradient, bends, road surface and published truck data, with safe driving limits as
normal. It also gives a rough fuel estimate.

HARP is a student project. It has not been validated by a mine and must not be
used for real operating or safety decisions.

## Plan a route

After the setup in [Development](#development):

```powershell
.venv\Scripts\harp places
.venv\Scripts\harp route shovel_east waste_dump_north_east --round-trip
```

```
shovel_east to waste_dump_north_east, loaded
  Shortest   15.49 km    51.7 min    167 L (148 to 186)
  Fastest    15.73 km    51.0 min    165 L (146 to 184)
  Fastest compared with shortest: +245 m, -43 s (-1.4%), -2.0 L
```

These are model results for a Cat 777 on Bingham Canyon's mapped roads. The shovel
positions are assumed. Fuel uses a general diesel range, not a figure for this engine.

Useful options: `--driving ultra-safe`, `--close ROAD`, `--speed-limit KMH`,
`--max-grade PERCENT` and `--roads`. Run `harp route --help` for the rest.

## Use your own map

HARP reads maps from a spreadsheet (CSV) or its own JSON format, and explains what
is wrong with a map it cannot use. On the website, choose "Open your own map" and pick
your roads and places files together, or draw a map there with "Draw a new map". Roads can have
curves of any radius, and exact lengths, directions and slopes. Choose "3D" above the map to see
any map's roads at their real heights, and "Realistic" there to see gravel roads with safety berms at
their true width. A road without a width gets the least a Cat 777 needs from a published rule, so
Bingham Canyon's widths are assumed. Bingham Canyon
also has its real ground, in plain earth colours or with an aerial photo. The pit's heights and photo are
from 2018, but its roads are from 2023, so the ground beside roads is reshaped to meet them. You can
also edit any map, including Bingham Canyon, and save it as a file. In the terminal, add `--map roads.csv places.csv` (or `--map my_mine.json`)
after the start and end of `harp route`. See [examples/README.md](examples/README.md).

## Development

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m pytest
```

To run the API that the website uses, then open http://127.0.0.1:8000. `--reload` restarts
it whenever the code changes:

```powershell
.venv\Scripts\python -m uvicorn api.main:app --port 8000 --reload --reload-dir api --reload-dir harp
```

With the API running, start the website in a second terminal, then open
http://localhost:5173. It needs [Node.js](https://nodejs.org) 24.

```powershell
npm --prefix web ci
npm --prefix web run dev
```

Design decisions and progress are recorded in [PROJECT_LOG.md](PROJECT_LOG.md).

## Licence

The code is under the [MIT licence](LICENSE).

The map file `harp/data/bingham.json` is under the
[Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/) instead.
Its roads are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
and its heights come from the USGS 3D Elevation Program.

The ground files in `web/src/ground` are separate. Heights are from the USGS 3D Elevation Program, and
photos from the USDA National Agriculture Imagery Program.
