# HARP: Haulage Analysis and Route Planner

A prototype route planner for haul trucks in open-pit mines.

**Status: early development. There is no working route planner yet.**

The goal is to pick a load point and a dump point, then compare the best route
with the shortest one, using road gradient, road condition and published truck
performance data.

HARP is a student project. It has not been validated by a mine and must not be
used for real operating or safety decisions.

## Development

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m pytest
```

Design decisions and progress are recorded in [PROJECT_LOG.md](PROJECT_LOG.md).

## Licence

The code is under the [MIT licence](LICENSE).
