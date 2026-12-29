# HARP: Haulage Analysis and Route Planner

A prototype route planner for haul trucks in open-pit mines.

**Status: early development. There is no working route planner yet.**

The goal is to pick a load point and a dump point, then compare the best route
with the shortest one, using road gradient, road condition and published truck
performance data.

HARP is a student project. It has not been validated by a mine and must not be
used for real operating or safety decisions.

## Use your own map

HARP reads maps from a spreadsheet (CSV) or its own JSON format, and explains what
is wrong with a map it cannot use. See [examples/README.md](examples/README.md).

## Development

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m pytest
```

Design decisions and progress are recorded in [PROJECT_LOG.md](PROJECT_LOG.md).

## Licence

The code is under the [MIT licence](LICENSE).

The map file `harp/data/bingham.json` is under the
[Open Database Licence](https://opendatacommons.org/licenses/odbl/1-0/) instead.
Its roads are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
and its heights come from the USGS 3D Elevation Program.
