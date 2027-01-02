# HARP: Haulage Analysis and Route Planner

A prototype route planner and shift simulator for haul trucks in open-pit mines.

**Try it: https://harp-two.vercel.app** (the free server sleeps, so a changed setup can take a minute)

![HARP's 3D view: trucks working a shift on Bingham Canyon's mapped roads](docs/images/harp.jpg)

Roads © OpenStreetMap contributors. Heights: USGS 3DEP. Photo: USDA NAIP, Farm Service Agency.

HARP is a student project. It has not been validated by a mine and must not be used for real operating
or safety decisions.

## What it does

- Finds the shortest and the fastest route for a Cat 777, with safe driving limits as normal.
- Simulates a shift: shovels, trucks, queues, traffic, blasts, rockfalls and breakdowns.
- Compares fixed truck assignments with dispatch, and prices each tonne moved.
- Shows it on a flat map and in 3D, with a control room.
- Works on your own map, loaded from a file or drawn on the website.

## How it is built

| Part | What it uses |
|---|---|
| Simulator and planner (`harp/`) | Python, no packages needed |
| API (`api/`) | FastAPI, on Render |
| Website (`web/`) | React, TypeScript, Leaflet, Three.js, on Vercel |

- **Route search:** Dijkstra and A* over (junction, last road, speed), so speed carries from one road to the next.
- **Truck physics:** published Cat 777 curves, gradient, rolling resistance, bends and braking with reaction time.
- **Shift:** a discrete-event simulation with seeded random differences, so two plans meet the same luck.

## Measured results

| Check | Result |
|---|---|
| A* against Dijkstra | Same best times. One A* guess searched 74% fewer states (5,083 against 19,211) |
| Four published Cat 777 roads, against TALPAC software | 3 within 1%. **1 fails:** 18% faster on a 5% downhill |
| Dispatch against the best fixed split, 30 trucks | Dispatch moved 1.3% less, and 1.9% less with breakdowns. It did help a badly chosen split |
| Fuel | About 100 L an hour a truck. Caterpillar saw 45 to 73, so HARP is probably too high |

The road comparison is against other software, not real trucks ([the thesis](https://vtechworks.lib.vt.edu/items/5853afaf-6718-4d5b-852a-1e8bedca66c2)).

## Known limits

- Shovel positions, road widths, road surface, repair costs and several other values are assumed. The website shows them in red.
- A queue at a shovel or dump does not block the road, and trucks going opposite ways never wait for each other.
- Online, changed setups play 10 random shifts, not 30, and one long search holds up other visitors.
- Online, "Find the cheapest fleet" currently works only for the usual setup. For a changed one the connection is cut before the
  search ends. The `harp` command does it.
- Bingham Canyon's roads are from 2023, but its 3D ground and photo around the pit are from 2018.

## Run it yourself

Python 3.11 or newer, and [Node.js](https://nodejs.org) 24 for the website.

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
.venv\Scripts\python -m pytest
.venv\Scripts\harp route shovel_east waste_dump_north_east --round-trip
```

For the website, run the API, then the website in a second terminal, and open http://localhost:5173:

```powershell
.venv\Scripts\python -m uvicorn api.main:app --port 8000 --reload --reload-dir api --reload-dir harp
```

```powershell
npm --prefix web ci
npm --prefix web run dev
```

## More

- [Guide](docs/GUIDE.md): every command and what the website can do.
- [Putting it online](docs/DEPLOY.md)
- [Credits and licences](docs/CREDITS.md)
- [Project log](PROJECT_LOG.md): every design decision, with the options that were turned down.

## Licence

The code is under the [MIT licence](LICENSE). The map data is not: see [credits](docs/CREDITS.md).
