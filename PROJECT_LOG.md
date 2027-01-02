# HARP project log

Append only. Old entries are never rewritten; mistakes are corrected by a new entry.
Nothing here has been validated by a mine. HARP is a prototype.

## Stage 1 task list

1. Project skeleton, log, CI
2. Truck data: Cat 777 curves, weights, tyre grip, rolling resistance (**owner approves**)
3. Map data: Bingham Canyon roads and heights (**owner approves**)
4. Physics for one road
5. Comparison with published Cat 777 travel times
6. Shortest route and speed-aware Dijkstra
7. A*
8. Fuel, route comparison, `harp` command
9. API
10. 2D map and editor
11. Height chart and 3D view
12. README, credits, deployment guide

Tasks 4 onwards wait for approval of tasks 2 and 3.

Later: Stage 2 (rain, damaged roads, saved scenarios, CSV import), Stage 3 (fleet
simulator: queues, dispatch, tonnes per shift), experiments with ALT and D* Lite.

---

## 2026-12-29: Research and decisions

### What was checked
- **PathFinder**, the earlier project: 23 tests in the repo (counted, not run).
  All three web presets returned errors when sent to the live API with the
  default start and end. Its searches work only on grids.
- **Physics:** total resistance = grade % + rolling resistance %. Pull is limited
  by engine power and by tyre grip.
  Source: [KSU CE419 notes](https://faculty.ksu.edu.sa/sites/default/files/4.CE419-Ch4.2_0.pdf)
- **Travel time with acceleration:** a thesis compares its Cat 777 results with
  TALPAC, a commercial tool. It uses an older 777.
  Source: [Perdomo, Virginia Tech](https://vtechworks.lib.vt.edu/server/api/core/bitstreams/f3d6a038-3fa9-482f-89b6-0671f9081241/content)
- **Truck data:** rimpull and retarder charts are published and readable.
  Source: [Cat 777 specifications AEXQ3420-05](https://s7d2.scene7.com/is/content/Caterpillar/CM20261014-d94f2-4f582)
- **Rolling resistance:** 1.2% to 20% for radial tyres, by road condition.
  Source: [Caterpillar](https://www.cat.com/en_US/articles/ci-articles/rolling-resistance-factors.html)
- **Fuel:** 0.213 to 0.268 kg/kWh, a general diesel range. No figure was found for
  this exact engine.
  Source: [Bor Institute paper](https://scindeks-clanci.ceon.rs/data/pdf/2334-8836/2021/2334-88362103029J.pdf)
- **Algorithms:** [ALT](https://www.cs.princeton.edu/courses/archive/spring06/cos423/Handouts/GH05.pdf)
  and [D* Lite](https://cse-robotics.engr.tamu.edu/dshell/cs625/aaai02b.pdf).
  The planned map has about 119 junctions, so neither is expected to matter yet.
- **Existing tools:** [OpenMines](https://github.com/370025263/openmines) and
  [Mining-Gym](https://github.com/CBCodeHub/Mining-Gym) simulate truck dispatch; no
  road graph or gradient model was found in their docs.
  [Deswik](https://www.deswik.com/products/lhs) and
  [Hexagon](https://blog.hexagon.com/hexagon-mining-introduces-hxgn-dynamic-haulage/)
  advertise commercial haulage planning (read through search results only).
  HARP must not claim to be the first of its kind.
- **Bingham Canyon map:** 105 mapped road pieces within 2.5 km of the pit centre and
  1-metre public elevation data. "Code 26 Haul Road" is about 3.0 km long with a
  median gradient of 9.5%. One unnamed road showed 27% spikes, cause not yet known.

### Not opened
Micromine's cycle-time page (empty reply), one Cat 777G brochure (dead link) and a
University of Wollongong dataset page (access refused).

### Decisions

| Topic | Options offered | Recommended | Chosen | Reason |
|---|---|---|---|---|
| Location | Subpackage, second package, two PyPI projects, new repo | Subpackage | **New repo** | Owner's choice; reason not stated |
| Physics and search | Set junction speeds, speed-aware search, steady search then re-check, steady only, time-fuel trade-offs, ALT and D* Lite | First set junction speeds, later speed-aware search | **Speed-aware Dijkstra and A\*** | Owner wants a realistic model and isn't tied to the original algorithms |
| Truck | Cat 777, 777 and 793, 793, power formula | Cat 777 | **Cat 777** | Owner asked for the easiest truck with complete data |
| Map format | Own JSON, CSV, GeoJSON, DXF | JSON, CSV later | **JSON and CSV, with a visual editor** | Owner wants to see the map |
| First map | Synthetic then traced, traced first, synthetic only, wait for mine data | Synthetic then traced | **Real mine first** | Owner's choice. Public data for Bingham Canyon was then found |
| Display | 2D, 2D and 3D, full 3D, satellite | 2D and height chart | **2D editor and 3D view** | Owner's choice; reason not stated |
| Goal | Routes then fleet, routes only, fleet first, what-if tool | Routes then fleet | **Routes then fleet** | Fleet simulation needs good travel times |
| Stack | Python + React TypeScript, React JavaScript, C++ engine, all TypeScript | Python + React TypeScript | **Python + React TypeScript** | Builds on known tools |
| Name | haulroute, pitroute, haulpath, pithaul | haulroute | **HARP** | Owner's own name. `harp` is taken on PyPI, so the package there is `harp-haul` |
| Hosting | All Vercel, Vercel + Render, saved results, local | All Vercel | **Vercel + Render** | Owner's choice. Render's free plan sleeps, so the site must show a waking message |
| Log | Log only, both files, neither, short public log | Log only | **Commit the log, keep `CLAUDE.md` local** | Shows the reasoning, keeps working rules private |
| Checking | Hand + thesis + random, basic, professor review, wait for data | Hand + thesis + random | **Hand + thesis + random** | Strongest evidence available without mine data |
| PathFinder repo | Fix first, fix later, leave, archive | Fix first | **Archive** | Owner's choice; reason not stated |

### Known weak points
- `import harp` clashes with the unrelated PyPI package `harp` if both are installed.
- Road surfaces, most speed limits, idle fuel, and load and dump points will be
  assumptions, and must be labelled.
- Road drawings and elevation data may come from different dates.

---

## 2026-12-29: Task 1, project skeleton

**Done:** package skeleton, one test, CI, licence, README and this log.

**Decision:** pytest was not installed. Options were a virtual environment
(recommended), a global install, built-in `unittest`, or the owner installing it.
Chosen: **virtual environment** in `.venv`.

**Set by default, open to change:** Python 3.11 or newer, with CI on 3.11 and 3.12.
MIT licence for the code, as in PathFinder.

**Files added:** `pyproject.toml`, `harp/__init__.py`, `tests/test_package.py`,
`.github/workflows/ci.yml`, `.gitignore`, `LICENSE`, `README.md`, `PROJECT_LOG.md`.
`CLAUDE.md` was also created, and is git-ignored.

**Commands and results:**
- `python -m venv .venv`, then `pip install -e ".[dev]"`: worked, pytest 9.2.0
- `python -m pytest -v`: 1 passed (Python 3.12.10, Windows)
- CI has not run yet, because nothing has been pushed.

**Problems:** none.

**Open questions:** none for this task. Next is task 2, the truck data.

---

## 2026-12-29: Task 2, truck and surface data (waiting for owner's approval)

**Done:** Cat 777 weights, engine power, uphill and downhill curves, plus rolling
resistance and tyre grip tables. Every value has a source in the JSON files.

**How the curves were read:** the charts are pictures inside the Cat 777 PDF. They
were decoded at full size, and pixels were converted to units using the printed grid.
- Rimpull: 49 points, the highest curve across all gears. Grid lines were at most
  0.06 km/h and 0.05 t from their printed values.
- Retarder: the chart prints no force scale. It was worked out from the 5% to 25%
  grade lines, which all gave the same scale (18.0 pixels per tonne).

**Checks:**
- 12 chart points left out of the data are matched within 2.1% by straight lines
  between stored points.
- Wheel power peaks at 613 kW, 87% of the 704 kW net engine power.
- Gear-change speeds on the retarder chart match the printed gear speeds within
  0.15 km/h.
- The chart's loaded-weight lines read 164.7 t and 164.6 t; the weight table says
  164.654 t.

**Finding:** Caterpillar's chart lines follow the sine of the slope angle, not simply
grade % x weight. The difference is about 4% at 30% grade and under 1% at 10%.

**Choices proposed for approval:**
- Retarder: continuous downhill, solid line. The legend marks the dash-dot line as
  the engine brake, so the solid line is taken as without it. This gives lower, more
  cautious downhill speeds.
- Lowest retarder reading in each gear, also cautious.
- Truck: Tier 2 Equivalent engine, X Body without liner.
- Rolling resistance: radial tyre column, because the standard tyre is radial.

**Files:** added `harp/data/cat_777.json`, `harp/data/surfaces.json`,
`tests/test_data.py`. Changed `pyproject.toml` so the data files are installed.

**Commands and results:** `python -m pytest -v`: 18 passed.

**Problems and fixes:**
- The first automatic scale search for the retarder chart matched the wrong lines. It
  was recalculated from the raw readings and checked against all five grade lines.
- The task 1 push had not reached GitHub when this task began: no `harp` repository
  was visible and no remote branch was recorded locally.

**Open questions:**
- The charts are for sea level, but the Bingham Canyon roads sampled are about 1,400
  to 2,300 m high. Thinner air may reduce engine power. No correction is applied.
- Rolling resistance and tyre grip come from different sources with different surface
  names. Pairing them for a road will be an assumption, decided with the map.
- The fuel figures are a general diesel range, not for this engine.

**Correction, same day:** drawing the data over the original charts showed that the
retarder forces for some gears were slightly above the lowest point of the line. All
seven were measured again across the whole gear and rounded down to 0.1 t. The values
in `cat_777.json` are the corrected ones.

---

## 2026-12-29: Task 3, Bingham Canyon map (waiting for owner's approval)

**Done:** a map with 209 roads, 163 junctions, one crusher, one waste dump and three
shovels. 77.1 km is open to trucks and 13.3 km is blocked.

**Owner's decisions:**
- Real Bingham Canyon roads plus a mine layer, not an invented mine.
- Keep the connected network, and assume firm, maintained dirt (2.5% rolling
  resistance) everywhere.
- Roads from July 2023 with open gradients limited to 12%. Other options were
  averaging only, a 10% limit, or leaving out the pit.
- Block real mountain tracks instead of correcting them.

**Problem and fix:** the first plan was to average heights over a short distance.
With current roads, 12.9% of the length was still steeper than 15%. The heights were
surveyed in October and November 2023, but main pit roads were redrawn in October
2025, so the likely cause is that the pit had changed. Roads from July 2023 brought it
down to 10.4%. A test of whether roads were simply drawn beside their ramps explained
only 34 of 120 steep points checked, so that idea was dropped.

**Blocking rules:**
- Mapped as a track, or outside the pit outline, at least 400 m long and steeper than
  15% for a fifth of its length: "mountain track", 12.0 km.
- Climbs more than 20% from end to end: 0.2 km.
- Can only be reached by blocked roads: 1.1 km.

**12% limit:** the corrected height is midway between the closest surfaces above and
below the measured heights that obey the limit. Both are found with Dijkstra's
algorithm. 22% of open points moved more than 2 m from the survey, 90% are within 8 m,
and the largest change is 39 m. Survey heights are kept in the file.

**Mine layer:**
- Crusher (approximate): on a truck loop at the pit end of the mapped ore conveyor. The
  Mining History Association's 2024 Bingham Canyon guide says the crusher moved to
  this area in 2021.
- Waste dump (approximate) and shovels (assumed): chosen from a USGS aerial photo.

**Files:** added `tools/build_bingham.py`, `harp/data/bingham.json`,
`tests/test_bingham.py`. Changed `README.md` (map licence) and `.gitignore`
(download cache).

**Commands and results:** `python tools/build_bingham.py` built the map.
`python -m pytest -v`: 29 passed.

**Known limits:**
- The mine uses trucks of about 360 tons (same guide). A Cat 777 is much smaller.
- Because open roads are limited to 12%, two machines whose limits are both above 12%
  can use the same roads on this map.
- Route choice is limited. On each trip, between 5 and 15 of its roads can be closed
  with another way still open, and many of those detours are short. Savings may be
  small and will be reported as measured.

**Open questions:**
- Each machine needs its own gradient limit. Rough hand figures for the Cat 777 on
  firm dry earth are about 35%, both empty and loaded, and 25 to 29% when wet. That is
  what it could physically climb, not a safe working limit. To be decided in task 4.
- Surface, speed limits and exact shovel positions remain assumptions.

---

## 2026-12-29: Task 4, map loader and checker

**Approved by the owner:** the Cat 777 data (task 2), the Bingham Canyon map (task 3)
and a changed order. HARP must work on any map and any positions, so this task was
added before the physics, and every later task moves down by one.

**Ways to give a map, options:** (A) HARP file or CSV, (B) draw on screen, (C) DXF
drawing, (D) pick any place on Earth, (E) photo.
**Choice:** A now and B with the editor, both in stage 1. C waits for a real mine file
to test with. D has weak height data in many places and E has no heights, so both are
skipped for now.

**Done:**
- `harp/network.py`: the map in memory. A place can go anywhere on an open road, which
  is split there. Impossible trips come with a reason.
- `harp/loader.py`: reads HARP and CSV files. Broken files are refused with a list of
  the problems found.
- `harp/checker.py`: warns about steep roads, points far apart, roads that nearly
  meet, and trips that cannot be made. Run with `python -m harp.checker`.
- `examples/`: a made-up mine and a guide to the CSV format.

**Design choices to review:**
- In a CSV file, roads join where both have a row at the same x and y (within 0.5 m).
  If the heights differ by more than 1 m, two roads passing through are treated as a
  bridge, and a road ending there is an error.
- Errors stop a map from loading. Warnings do not.
- Warning limits are assumed: gradient above 15%, points over 100 m apart, and dead
  ends within 10 m of another road.

**Trying many positions on Bingham (distance only):**
- 3,000 random trips over 1 km apart: 20% have no legal route. One-way roads are
  probably the main cause.
- Of the possible trips, 31% have a clearly different second route (at least 20% new
  road) no more than 10% longer, and 58% no more than 25% longer. For the chosen
  shovel, crusher and dump positions it is 33% and 67%, so they are typical.

**Tests:** 20 random maps compared with a separate simple method, 200 random places on
Bingham, and 3,000 randomly damaged files, none of which may crash the loader.

**Commands and results:**
- `python -m pytest -q`: 73 passed.
- One run on a generated map of 16,138 roads: loaded in 0.85 s, checked in 0.97 s.
- GitHub ran the tests for the first time on the task 3 commit, and they passed.

**Problems and fixes, found by testing:**
- A huge whole number crashed the loader. It is now reported as not a number.
- Maps in degrees got a confusing message, and one bad row could wrongly blame
  degrees. Both fixed.

**Known limit:** two roads that cross on the drawing without a shared point are not
noticed.

---

## 2026-12-29: Task 5, truck physics

**Owner's decisions:**
- Safe gradient limit: 12% by default, set for each truck. Other options were 10%
  (Caterpillar's advice, but it closes every Bingham haul trip) or only what the truck
  can physically climb (about 35%, unsafe).
- Speed limit: 50 km/h for the site, changeable for the mine or any road. Other options
  were no limit, or separate limits for loaded, empty and downhill.

**Done:**
- `harp/truck.py`: reads a truck file and gives its pull, tyre grip, slope force and
  safe downhill speed.
- `harp/physics.py`: drives a truck along a road and returns its time and speeds. It
  also says why a road is closed to a truck: over its gradient limit, too steep for
  the engine or retarder, or too slippery.
- Maps can now hold speed limits and tyre grip.

**Method:** acceleration = gravity x (pull - slope force) / mass, in steps of about 1 m.
A backwards pass first finds the fastest speed at each point that still lets the truck
slow down for what is ahead.

**High altitude:** no correction is needed for engine power. Caterpillar's sheet says
the Tier 2 engine needs no derating up to 4,572 m, and open Bingham roads reach about
2,412 m. This answers the open question from task 2.

**Assumed values:** braking 0.5 m/s2, tyre grip 0.60 (dry earth), 50 km/h, 12%.

**First results:** a Cat 777 on Bingham Canyon's mapped roads, on the shortest legal
route, stopping only at each end, with no loading, dumping or queueing.

| Round trip | Distance | Loaded | Empty |
|---|---|---|---|
| East shovel and crusher | 9.8 km | 21.0 min | 6.6 min |
| East shovel and waste dump | 31.0 km | 50.5 min | 19.4 min |
| South low shovel and crusher | 24.6 km | 29.2 min | 17.6 min |
| South low shovel and waste dump | 16.5 km | 31.0 min | 11.5 min |
| South high shovel and crusher | 25.4 km | 27.6 min | 19.0 min |
| South high shovel and waste dump | 17.3 km | 29.4 min | 12.8 min |

**Effect of each assumption on the total time of these trips:**

| Change | Effect |
|---|---|
| Speed limit 40 / 60 km/h | +7.1% / -3.7% |
| Rolling resistance 1.2% / 4% | -6.9% / +8.7% |
| Braking 0.25 / 1.0 m/s2 | +1.3% / -0.7% |
| Rimpull 2% lower (chart reading error) | +1.2% |
| Tyre grip 0.45 (wet) | 0.0% |

**Commands and results:** `python -m pytest -q`: 97 passed. Hand calculations covered
steady climbing speed, downhill gear, speeding up, stopping and constant speed.

**Known limits:**
- Not yet compared with outside travel times. That is the next task.
- Wet roads only reduce tyre grip. Drivers would also slow down, which is not modelled.
- Bends, gear-change pauses and the extra effort to spin up wheels are left out, so
  times are probably a little short.
- The retarder chart is for sea level and 32 C.

---

## 2026-12-29: Task 6, comparison with published travel times

### Rules, written before running the comparison
**Source:** J. L. Perdomo's thesis, Table 6.4: four short roads for a Cat 777, timed by
TALPAC (commercial software), VehSim (Caterpillar's older software) and the thesis's
own model.

**Pass mark, set by the owner:** HARP within 15%, on each road.

**Compared with TALPAC.** The thesis's chart (Figure 6.6) shows its own model reaching
62 km/h in about 45 m. That needs about 4,300 kW for our loaded truck, against 704 kW
from the engine, so it is not physically possible. TALPAC takes about 220 m, which is
possible. Differences from the other two are reported but are not the pass mark.

**Settings:**
- Loaded truck. The thesis does not say. On road 1, 200 m at 10% takes a loaded truck
  about 0.9 min at its steady speed, so 1.65 min in total fits loaded, not empty.
- Starts from rest and does not stop at the end, as the chart shows.
- Effective grade is entered as the gradient, with rolling resistance zero.
- Braking 0.417 m/s2, the value the thesis gives for TALPAC.
- Speed limits on road 3 of 62, 60 and 65 km/h, read from the chart. The thesis does not
  give them for the other roads, so only the truck's own limits apply there.

### Results: 3 of 4 roads pass

| Road | HARP (min) | TALPAC | VehSim | Thesis model | Against TALPAC |
|---|---|---|---|---|---|
| 1: 200 m at 10%, 500 m flat | 1.63 | 1.65 | 0.91 | 1.58 | -1%, pass |
| 2: 300 m at -5%, 400 m flat | 0.85 | 1.04 | 0.99 | 1.00 | **-18%, fail** |
| 3: 400 m at -3%, 200 m at 2%, 300 m at -2% | 1.01 | 1.00 | 1.15 | 0.95 | +1%, pass |
| 4: 200 m at 3%, 300 m at -3%, 200 m at 4% | 1.01 | 1.02 | 1.17 | 0.96 | -1%, pass |

Against VehSim the differences are +79%, -14%, -12% and -14%. Against the thesis's own
model they are +3%, -15%, +7% and +5%. The assumption that the truck was loaded was
also checked: run empty, HARP is 6% to 42% below TALPAC.

**Road 2:** the loaded truck needs 8.22 t of retarder force and gear 6 holds 8.4 t, so
HARP only just allows 49.4 km/h. One gear lower (36.8 km/h) would give 1.01 min, 2%
below TALPAC. The thesis used an older 777, so a slightly weaker retarder or heavier
truck is a likely cause. A lower speed limit on the flat part would also explain it.
The thesis does not give enough detail to tell. The model was **not** changed.

**What this shows:** climbing, flat running and mixed roads agree closely with TALPAC.
Steep downhill speeds are not confirmed, and can jump by a whole gear when the load is
close to a gear's limit.

**What it does not show:** this compares HARP with other software on four short roads,
not with real trucks. HARP stays a prototype.

**Files:** added `tests/test_thesis.py`. Road 2 is marked as a known failure, so the
tests will report it if that ever changes.

**Thesis link:** https://vtechworks.lib.vt.edu/items/5853afaf-6718-4d5b-852a-1e8bedca66c2

**Commands and results:** `python -m pytest -q`: 100 passed, 1 expected failure (road 2).

---

## 2026-12-29: Task 7, safe driving, and a second look at road 2

### Was a 40 km/h limit the reason for the road 2 failure?
Probably not. Roads 1 and 2 both have a flat stretch, so one flat limit was tried on both:

| Explanation tried | Road 1 | Road 2 |
|---|---|---|
| HARP as it was | -1% | -18% |
| 40 km/h limit on the flat | +7% | +2% |
| Loaded truck 3% heavier, so it needs gear 5 | +1% | -2% |

With a 3% heavier truck, all four roads are within about 2%. A 40 km/h limit makes
road 1 worse. A borderline gear is the better explanation. It is still not proven, as
the thesis does not list its limits. Road 2 stays a recorded failure: the comparison
runs without HARP's safety margins, as its rules said.

### Safe driving
**Owner's decision:** safe driving, with driver reaction time, is the normal option, and
there is an ultra-safe option. The threshold values were chosen from published sources
where they exist, and are open to the owner's review.

| Threshold | Safe (normal) | Ultra safe | Source |
|---|---|---|---|
| Driver reaction time | 1.5 s | 1.5 s | Tannant and Regensburg 2001 |
| Brake pressure build-up | 4.5 s | 4.5 s | Same, SAE value for a 180 t truck |
| Service brake friction | 0.30 | 0.30 | Same |
| Must stop within 61 m (200 ft) | After the brakes bite | Including reaction | Kaufman and Ault 1977 advise 200 ft of braking. Counting reaction as well is our stricter version |
| Spare retarder force | 10% | 25% | Assumed |
| Planned braking | 0.5 m/s2 | 0.3 m/s2 | Assumed |

The site limit (50 km/h) and gradient limit (12%) still apply to both. A third setting,
"chart limit", has no margins and is only for comparing with other software.

**Speeds this gives (km/h, loaded / empty, firm dirt):**

| Downhill | Chart limit | Safe | Ultra safe |
|---|---|---|---|
| Flat | 50 / 50 | 50 / 50 | 30 / 30 |
| 5% | 50 / 50 | 50 / 50 | 22 / 22 |
| 8% | 37 / 50 | 37 / 42 | 16 / 16 |
| 10% | 27 / 50 | 27 / 35 | 13 / 13 |
| 12% | 20 / 49 | 20 / 28 | 9 / 9 |

For comparison, the 2001 guide's survey of 13 mines includes site limits of 50 km/h and
one of "30km/hr (8km/hr downhill loaded)".

**Effect on the six Bingham round trips:** safe takes 6% longer than the chart limit.
Ultra safe takes 53% longer than safe. Safe results replace the times in task 5.

| Round trip | Safe (min) | Ultra safe (min) |
|---|---|---|
| East shovel and crusher | 29.8 | 44.2 |
| East shovel and waste dump | 74.0 | 110.2 |
| South low shovel and crusher | 49.1 | 79.1 |
| South low shovel and waste dump | 45.2 | 67.3 |
| South high shovel and crusher | 48.6 | 78.7 |
| South high shovel and waste dump | 44.6 | 66.9 |

**How sensitive safe is:** retarder spare of 0% or 25% changes the total by -0.6% or
+1.0%. A reaction time of 1.0 s or 2.5 s changes it by -0.8% or +2.0%.

**Files:** added `harp/driving.py` and `tests/test_driving.py`. Changed `harp/truck.py`,
`harp/physics.py`, `harp/data/cat_777.json` and the physics and thesis tests.

**Commands and results:** `python -m pytest -q`: 112 passed, 1 expected failure (road 2).

**Known limits:**
- These are planning values. The guide says its formula is not based on field tests and
  is only a rough guide, and that the manufacturer should confirm the brakes.
- HARP does not know how far a driver can see. At 50 km/h on the flat a safe stop takes
  about 116 m in total, so sharp bends and crests need a lower limit.
- An Australian safety alert (NSW, SA06-13) asks for extra brake checks on slopes over
  10%. HARP allows up to 12%.
- Traffic, fog, tiredness and brake fade are not modelled.

**Sources:**
- https://open.library.ubc.ca/media/download/pdf/52383/1.0102562/1
- https://stacks.cdc.gov/view/cdc/8915/cdc_8915_DS1.pdf
- https://www.resources.nsw.gov.au/sites/default/files/documents/sa06-13-braking-standards-for-trucks.pdf

---

## 2026-12-29: Task 8, shortest and fastest routes

**Owner's decisions:** the safe and ultra-safe limits from task 7 are approved. Route
search uses safe driving as normal.

**What was built:** `harp/search.py`.
- **Shortest:** Dijkstra's algorithm, where a road costs its length.
- **Fastest:** Dijkstra's algorithm on (junction, last road, speed) instead of junctions
  alone, because the time on a road depends on the speed the truck enters it with.
  Speeds are rounded down to a step. The final route is then driven again with nothing
  rounded, so the time shown is exact for the model.
- The truck starts from rest, stops at the end, and may not turn round and go straight
  back along the road it just used. When there is no route, HARP says why.

**Check:** on random 9-junction networks, the shortest route always equalled the best of
every possible route. The fastest route was compared the same way, on 100 networks with
the truck loaded and empty (200 trips):

| Speed step | Trips where the best route was missed | Worst miss | Time for all 200 |
|---|---|---|---|
| 20 km/h | 18 | 4.67% | 24 s |
| 10 km/h | 15 | 3.27% | 62 s |
| 5 km/h | 2 | 1.01% | 166 s |
| 2.5 km/h | 1 | 0.02% | 488 s |

On Bingham, 10, 5 and 2.5 km/h gave the same total time for all 12 one-way trips,
taking 8, 25 and 99 s to compute.

**Speed step:** 5 km/h is used for now and recommended. The owner has not decided yet.

**Result on Bingham (safe):** the fastest route is the shortest route on 10 of 12 one-way
trips. Only the east shovel and waste dump trips differ:

| Trip | Shortest | Fastest | Difference |
|---|---|---|---|
| Loaded, shovel to dump | 15.49 km, 50.65 min | 15.73 km, 49.12 min | -3.0% |
| Empty, dump to shovel | 15.48 km, 23.39 min | 15.73 km, 22.77 min | -2.7% |

**Problem found:** this saving is not reliable. The faster route has 9 sharp turns at
junctions (over 60 degrees), the shorter one has 5, and HARP does not slow down for
corners. With a trial speed limit at those turns:

| Limit at sharp turns | Loaded | Empty |
|---|---|---|
| None | -3.0% | -2.7% |
| 25 km/h | -1.8% | -1.1% |
| 15 km/h | -1.1% | +0.4% |
| 10 km/h | -0.5% | +1.7% |

So the saving shrinks, and the empty one can disappear. Bends within a road were not
tested.

**Files:** added `harp/search.py` and `tests/test_search.py`.

**Commands and results:** `python -m pytest -q`: 128 passed, 1 expected failure (road 2),
in 49 s. The tests use 10 random networks to keep them quick.

**Open questions:** the speed step, and whether to add corner speed limits before A*.

---

## 2026-12-29: Task 9, turning speed limits

**Owner's decision:** add turning safety limits now, before A*. The other options were
after A*, or not at all.

**The rule:** V^2 = 127 x R x (e + f), from section 2.6 of Tannant and Regensburg 2001.
V is speed in km/h, R the bend radius in metres, e the tilt of the road and f the side
grip used.

| Value | Safe (normal) | Ultra safe | Source |
|---|---|---|---|
| Side grip used | 0.21 | 0.21 | Kaufman and Ault 1977, for 20 mph and less |
| Road tilt in bends | 0 (flat) | 4% the wrong way | Assumed. 4% is the normal cross slope in an example in Kaufman and Ault |
| Tightest turn | 12.65 m | 12.65 m | Cat 777 sheet, front turning diameter 25.3 m |

On a slippery road the side grip falls in step with the tyre grip (assumed).

| Bend radius | Safe | Ultra safe |
|---|---|---|
| 12.65 m or sharper | 18 km/h | 17 km/h |
| 30 m | 28 km/h | 26 km/h |
| 50 m | 37 km/h | 33 km/h |
| 100 m | no effect below 50 km/h | 47 km/h |

**How bends are measured:** the circle through three spots: 15 m before a point, the point,
and 15 m after it (15 m is assumed). It covers bends inside roads as well as corners at
junctions. About 17% of the measured points on Bingham need less than 50 km/h.

**Problem found and fixed:** the first version only limited speed at the junction itself.
A random network then gave a route 2.7% slower than the best. The search now uses
(last road, this road, speed), so each road is driven with the corners at both ends.

**Check against every possible route, repeated on 200 trips with turning limits:**

| Speed step | Best route missed | Worst miss | Time for all 200 |
|---|---|---|---|
| 10 km/h | 2 | 3.06% | 55 s |
| 5 km/h | 1 | 0.08% | 137 s |

**Results on Bingham (safe):** turning limits add 2.7% to the total time of the 12 one-way
trips on the fastest routes (289.3 to 297.0 min). The same 10 of 12 trips have one route
that is both shortest and fastest. For the other two:

| Trip | Shortest | Fastest | Saving | Saving in task 8 |
|---|---|---|---|---|
| Loaded, east shovel to dump | 51.76 min | 51.04 min | 1.4% | 3.0% |
| Empty, dump to east shovel | 24.43 min | 24.25 min | 0.7% | 2.7% |

These replace the task 8 savings. With ultra-safe driving they are 3.8% and 3.3%.

**How sensitive this is:** side grip of 0.15 or 0.27, a tilt of 4% either way, or a look
distance of 10 to 30 m changes the total by at most 1.4%. The same two routes stay
faster in every case, by 0.2% to 1.7%.

**Files:** added `harp/turns.py` and `tests/test_turns.py`. Changed `harp/driving.py`,
`harp/physics.py`, `harp/search.py`, `harp/truck.py`, `harp/data/cat_777.json` and
`tests/test_search.py`.

**Commands and results:** `python -m pytest -q`: 136 passed, 1 expected failure (road 2).

**Known limits:**
- Bends come from map centre lines, not a survey, so one bend can be wrong by a lot.
- Sight distance round a bend, giving way at junctions and tipping over are not modelled.
- Planning the 12 trips now takes 47 s instead of 24 s on the owner's computer. This needs
  work before the website.

**Open question:** the speed step. 5 km/h is still used and recommended.

---

## 2026-12-29: Task 10, faster route planning

**Owner's decisions:** speed up the physics and save road answers in a file (not A* only,
and not 10 km/h steps). Keep the 5 km/h speed step. Several trucks, with fast forward, come
after the basic website. Suggested measure for comparing truck plans: tonnes moved in the
period. Loading and dumping times will need sources first.

**Why:** 96% of the time went on driving physics, not on searching, so A* alone would not
have fixed it.

**What changed**
1. **No repeated work.** Each road's limits are worked out once, not again for every speed.
   Two drives that start at the same speed share everything up to where they differ.
2. **Smarter steps.** Holding a speed or braking is worked out in one go. Otherwise steps
   are 0.25 m to 5 m: small when the speed changes quickly, longer when it is steady.
   Before, every step was about 1 m.
3. **Saved answers** (`harp/saved.py`). Each road is stored under a fingerprint of its shape
   and limits, so changing a road only redoes that road and the corners into it. The file
   name depends on the truck, load, driving, grip and physics code, so an old answer is not
   used after any of them changes. Saving is off unless a folder is given.

**Time for the 12 one-way Bingham trips (owner's computer, one run each):**

| Version | Time |
|---|---|
| Before | 39.6 s |
| Faster physics, nothing saved | 7.4 s |
| With saved answers, in a new run | 1.6 to 1.9 s, of which 0.5 s is opening the map |

With saved answers a single trip took 0.02 to 0.35 s. The first trip on a new map took
up to 2 s. The two saved files for Bingham are 0.5 and 0.7 MB.

**Are the answers still right?** Old and new were compared with very fine 0.1 m steps on
6,272 drives over Bingham's roads:

| Version | Worst single drive | Total time |
|---|---|---|
| Before | 10.3% out | +0.14% |
| Now | 1.3% out | +0.02% |

The savings from task 9 are unchanged at 1.4% and 0.7%. The check against every possible
route also gives the same result: 1 of 200 trips missed, by 0.08%, now in 10 s instead
of 137 s.

**Problem found and fixed:** the old physics could crash when rounding made the distance
left slightly less than zero. The new version always finishes at exactly zero.

**Files:** added `harp/saved.py`, `tests/test_saved.py` and `tests/helpers.py`. Changed
`harp/physics.py`, `harp/search.py`, `tests/test_physics.py`, `tests/test_search.py` and
`pyproject.toml` (so tests can share helpers).

**Commands and results:** `python -m pytest -q`: 143 passed, 1 expected failure (road 2),
in about 12 s, down from about 50 s.

**Known limit:** these times are from one computer. The website's free server will probably
be slower, and has not been measured.

---

## 2026-12-29: Task 11, A*

**What was built:** `Trip.fastest` can now search three ways, chosen with `guess`:
- `"none"`: plain Dijkstra.
- `"straight"`: A* with the straight-line distance to the end at the top allowed speed.
  This was the original plan.
- `"roads"`: A* with a stronger guess. First, the least time each road could ever take is
  worked out: entered as fast as allowed, never slowing at its end, and ignoring bends
  near its ends because they depend on the next road. Then Dijkstra runs backwards from
  the destination over those times. This gives a least time to go from every junction.

Both guesses are never too high, so A* still finds the same best time as Dijkstra.

**Check:** on 1,200 random trips, and all 12 on Bingham, both versions gave the same route
time as Dijkstra, with no differences.

**Measured on the 12 one-way Bingham trips (owner's computer):**

| Search | States looked at | Nothing saved | Road answers saved |
|---|---|---|---|
| Dijkstra | 19,211 | 5.6 s | 1.5 to 1.6 s |
| A*, straight line | 17,540 (-9%) | 5.6 s | 1.6 s |
| A*, roads | 5,083 (-74%) | 3.7 s | 1.2 s |

The times include about 0.4 s to open the map. With A* on roads and saved answers, single
trips took 0.02 to 0.17 s. The Dijkstra time is lower than the 7.4 s in task 10 because
the computer was quicker in this run. Only times in the same table should be compared.

**Why the straight line hardly helps:** mine roads wind, and a loaded truck climbs far
below 50 km/h, so that guess is much too low to steer the search.

**Choice:** `"roads"` is the default for now, and recommended. The other two are kept so
the answers can be checked. The owner has not confirmed this yet.

**Problem found and fixed:** the least times were worked out again on every start. They are
now saved with the road answers.

**Files:** added `tests/test_astar.py`. Changed `harp/search.py`, `harp/physics.py` and
`harp/saved.py`.

**Commands and results:** `python -m pytest -q`: 178 passed, 1 expected failure (road 2).

---

## 2026-12-29: Task 12, fuel and the `harp` command

**Owner's decisions:** A* with the road guess is the default search. Fuel uses the middle
of the published range and always shows low to high. Idle fuel is 11 L/h. The other
options were the low value only, or scaling the results down to Caterpillar's average.

**Fuel model** (`harp/fuel.py`): at full power the engine burns its most fuel. At part
power it burns proportionally less, down to the idle rate when braking, rolling downhill
or waiting. The part of full power used is the pull needed divided by the pull available
at that speed.

| Value | Number | Source |
|---|---|---|
| Engine power | 704 kW net | Cat 777 sheet |
| Fuel for engine work | 0.213 to 0.268 kg/kWh, middle 0.2405 | General diesel range, already in the truck file |
| Idle | 11 L/h | Worked out from Caterpillar's 2022 table |

**Where 11 L/h comes from:** the table gives the 777G 12, 15.63 and 19.27 US gal/h at 50%,
30% and 10% idling. One straight line fits all three: 2.91 gal/h (11 L/h) idling and
21.09 gal/h (80 L/h) working. The 777G is a close relative of this truck, not the same one.

**Round trips on Bingham's fastest routes, safe driving, without loading or dumping:**

| Round trip | Middle | Low to high |
|---|---|---|
| East shovel and crusher | 75 L | 67 to 83 L |
| East shovel and waste dump | 190 L | 169 to 211 L |
| South low shovel and crusher | 114 L | 101 to 126 L |
| South low shovel and waste dump | 113 L | 100 to 125 L |
| South high shovel and crusher | 110 L | 97 to 122 L |
| South high shovel and waste dump | 108 L | 96 to 121 L |

**Warning:** HARP averages 143 L/h while driving, about 80% above Caterpillar's 80 L/h.
Likely reasons are the long steep climbs (646 m up on one trip) and HARP driving as fast
as its limits allow. Neither is proven, so the litres are rough.

**Fastest against shortest:** only the east shovel and waste dump trips differ. The fastest
route uses 2.0 L less loaded and 0.4 L more empty. This is too small to claim a saving.

**Checks:** hand calculations for idling, full power, steady speed and downhill, and a
separate energy sum for one loaded climb, which agrees within 5%.

**The command:** `harp places`, `harp route START END` and `harp check FILE`. Options: map,
load, round trip, driving, speed limit, steepest gradient, closed roads, list of roads, and
a folder for saved road answers. Nothing is saved unless a folder is given.

**Problem found:** a web search summary gave another truck's numbers for the 777, and the
text copy of the table had its rows mixed up. The values were taken only after reading the
table in its original order.

**Files:** added `harp/fuel.py`, `harp/cli.py`, `harp/__main__.py`, `tests/test_fuel.py`
and `tests/test_cli.py`. Changed `harp/search.py`, `harp/truck.py`,
`harp/data/cat_777.json`, `pyproject.toml` and `README.md`.

**Commands and results:** `python -m pytest -q`: 200 passed, 1 expected failure (road 2).

**Source:** https://wheelercat.com/wp-content/uploads/2023/01/Cat-Performance-Handbook-from-VST-fuel-consumption-2022-12-09T21-20-09.pdf

---

## 2026-12-29: Task 13, the API

**Owner's decision:** install FastAPI (answers requests), Uvicorn (the server) and HTTPX
(tests only). FastAPI and Uvicorn are optional extras, so the `harp` command still needs
no other packages.

**What was built** (`api/main.py`):

| Address | What it does |
|---|---|
| `GET /api/health` | Says the server is awake |
| `GET /api/map` | The Bingham Canyon map, with its sources and licence |
| `POST /api/check` | Problems and warnings for a user's own map |
| `POST /api/plan` | Shortest and fastest route, with time, fuel range, and the position, height, time and speed at every point |

- The planning steps moved to `harp/compare.py`, which the command and the API share, so
  they cannot give different answers.
- Nothing a user sends is stored. A user's own map is sent with every request.
- Every error is a list of plain messages called `problems`.
- Only listed websites may call the API from a browser.

**Limits (our choice, not measured needs):** 5 MB per request, 30,000 points and 500 km of
road per map. One plan runs at a time. A request that waits 20 s is told the server is busy.

**Measured on the owner's computer:**

| Request | Time |
|---|---|
| East shovel to waste dump, first time | 2.5 to 3.0 s |
| Same request again | 0.01 s |
| Same trip with one road closed | 2.8 s, or 1.2 to 1.4 s with road answers saved |
| Made-up map close to the point limit (1,104 roads) | 19 s |

**Checks:** 25 API tests. One reads the same trip from the command and compares them. Also,
640 requests with one value replaced by something broken caused no crash.

**Known limits**
- The largest allowed map holds up everyone else for about 19 s, and longer on a slower
  server. The limits may need to be lower once the real server is measured.
- The test tools now warn that HTTPX support will be replaced by a newer package. The tests
  still work. Changing it needs the owner's approval.

**Files:** added `api/main.py`, `harp/compare.py` and `tests/test_api.py`. Changed
`harp/cli.py`, `harp/physics.py`, `harp/search.py`, `pyproject.toml` and `README.md`.

**Commands and results:** `python -m pytest -q`: 225 passed, 1 expected failure (road 2).

---

## 2026-12-29: Task 14, website map

**Owner's decision:** draw the map with Leaflet, for its ready-made zooming and panning.
The other options were plain SVG (recommended at first) and canvas. Leaflet's downside was
that it is made for world maps, but it has a flat mode (`CRS.Simple`) that works in metres.
It also draws roads as SVG, so they can be clicked. It is used without a React wrapper.

**Packages:** React, Leaflet, TypeScript, Vite and Vitest, all approved. TypeScript also
needs type descriptions for React and Leaflet, and Vite needs its React plugin.

**What was built** (`web/`):
- The Bingham map, with roads shaded by height and the 13 roads trucks cannot use dashed.
- Pick a start and finish from lists or on the map. Choose safe or ultra safe, and change
  the speed and slope limits.
- Click a road to see its length and steepest slope, and to close or open it. Roads can
  also be closed by typing their name, so a mouse is not needed.
- Every change replans by itself. Both routes are drawn, with time, distance and fuel range.
- A waiting message for when the server is asleep.

**Checks:** 15 tests of the website's own logic, a type check and a build. In the browser:
planning, closing a road, places, ultra safe, limits, a trip with no route, the same start
and finish, quick typing, and a phone-sized screen.

**Problems found and fixed in the browser**
- Results overlapped the next section in a short window.
- The same start and finish gave a 0 s route. A wrong limit left the old answer showing.
- Messages showed raw names such as shovel_east. Labels crowded each other on a phone.

**Known limits**
- The site is not online yet, so the waiting message has not been tried on a sleeping server.
- Slopes shown are smoothed to 12% at most. The page says so.
- Drawing or editing roads, and opening your own map, are not on the website yet.

**Files:** added `web/`. Changed `.github/workflows/ci.yml` (now also tests and builds the
website) and `README.md`.

**Commands and results:** `npm test`: 15 passed. `npm run build`: succeeded.
`python -m pytest -q`: 225 passed, 1 expected failure (road 2).

---

## 2026-12-30: Task 15, open your own map on the website

**Owner's decision:** open map files first. Drawing and editing roads comes after.

**What was built**
- An "Open your own map" button. It takes a roads and a places spreadsheet (.csv) together,
  in either order, or one HARP map (.json).
- A file with mistakes is refused with a list of what to fix and the line numbers. The map
  already on screen stays.
- A map that works but looks wrong, such as a very steep road, opens with a list to check.
- Example files to download, and a button to go back to Bingham Canyon.
- The map's own licence text is shown when it has one.

**How it works, and why:** the website sends the file text to a new API call, `/api/open`.
The server reads it with the same code as the `harp` command and sends back a HARP map.
The other option was to read files in the browser. That would open them without the server,
but the map rules would then exist twice, in Python and TypeScript, and could disagree.

**Privacy:** the map is sent with each plan and is never stored. Reloading the page closes it.

**Checks**
- The example mine gives the same times and distances on the API as with the `harp` command.
- A map written out and read back is identical, for Bingham and for the example.
- Opening the Bingham file as a user's map gives the same plan as the built-in map.
- In the browser, using a finished build: both file types, wrong files, missing places, names
  containing HTML, large survey coordinates, closing a road, going back, and a phone screen.

**Problem found and fixed:** a damaged .csv file could crash the map reader. It is now
refused with a message.

**Known limits**
- Excel workbooks (.xlsx) are not read. The page says to save them as CSV UTF-8.
- A HARP file's notes on how certain a place is are dropped when it is opened this way.
- HARP still does not notice roads that cross without a shared point.

**Files:** added `web/src/OpenMap.tsx`, `web/src/readFiles.ts` and its test. Changed
`harp/loader.py`, `harp/network.py`, `api/main.py`, the website, tests and both README files.

**Commands and results:** `python -m pytest -q`: 247 passed, 1 expected failure (road 2).
`npm test`: 23 passed. `npm run build`: succeeded.

**Added the same day:** opening a map with an old copy of the API still running said the
server did not answer. It did answer, but did not know the new call. The page now says to
restart the server. `npm test`: 26 passed.

---

## 2026-12-30: Task 16, draw and edit roads on the website

**Owner's decision:** type a height at each junction, with an even slope between. The other
options were a height at every point (accurate but slow to draw) and looking up real ground
heights (needs an outside service, and the ground may have changed since it was surveyed).

**What was built**
- Draw a road by clicking its bends. Clicking an existing road or junction joins it, and its
  height is then filled in. Other ends need a typed height.
- The slope is shown while typing, with a warning above the truck's limit.
- A warning when a drawn road crosses another without joining it.
- Add and remove places. Change a road's surface or direction, or delete it. Change a
  junction's height. Undo each change.
- Start from Bingham Canyon, an opened map or an empty one. An edited Bingham map is named
  "My copy of" and keeps its licence and notes.
- Save the map as a HARP file, which the website and the `harp` command can both open. The
  page asks before unsaved changes are lost.
- One-way roads now show an arrow.

**How it works**
- Editing happens in the browser (`web/src/edit.ts`). The route is planned, and the map
  checked by the server, once editing is finished.
- Joining the middle of a road cuts it in two at a new junction. If it was closed, both halves
  stay closed.
- A changed junction height is spread evenly along each road there. An even slope stays even,
  and a surveyed road keeps its small hills.
- Each change makes a new map and keeps the old one, so undo is just going back.

**Checks**
- 45 website tests, with slopes and cuts worked out by hand. One makes 300 random changes and
  checks after each that every road still meets its junctions.
- A mine drawn in the browser and saved gives the same route in the terminal: 0.79 km, 3.3 min.
- In the browser: drawing, joining, places, heights, undo, editing Bingham, and phone layout.

**Also changed**
- Maps keep their notes and how certain each place is when opened. Task 15 listed this as lost.
- The README starts the API with `--reload`, so it cannot be left running old code.

**Known limits**
- Points on a finished road cannot be dragged. Delete the road and draw it again.
- Hills between junctions are missed unless a junction is added there.
- Drawing needs a mouse or touch. With only a keyboard, use map files.

**Files:** added `web/src/edit.ts`, `web/src/MapEditor.tsx` and tests. Changed the website,
`harp/loader.py`, `harp/network.py`, `tests/test_api.py` and `README.md`.

**Commands and results:** `npm test`: 45 passed. `npm run build`: succeeded.
`python -m pytest -q`: 247 passed, 1 expected failure (road 2).

---

## 2026-12-30: Task 17, curves and exact drawing

**Why:** the first drawing tool made only straight pieces with sharp corners, and showed the
length only after each click.

**Owner's decision:** set a radius at each corner, with straights joined by circular curves.
Next is a 3D view of the roads. A full 3D model of the mine moves to version 2.

**What was built**
- Live numbers beside the mouse: length and direction of this piece, total length, and the
  height and slope once they are known.
- A typed length, direction or both. Typing one leaves the other to the mouse.
- A curve radius at each corner. The starting value of 50 m is assumed, not a design standard.
- The climb set by height or by slope. The other is worked out and shown.
- A finished road can be reshaped: drag, add or delete corners, change a curve, height or
  slope, and move a junction with all its roads.
- Warnings for a curve tighter than 12.65 m (the Cat 777's turning radius, from its
  specification sheet), a radius that does not fit, and a slope above the limit.

**How it works**
- A drawn road keeps its design (corners, radii, heights) beside its points. The page turns
  the design into points at most 5 m apart on curves. HARP plans on the points, as before.
- A curve too long for its straights is made smaller until it fits.
- A corner that turns back by 150 degrees or more stays sharp and gives a warning, because one
  curve there would cut off most of the road. Two corners make a proper turn.
- Dragging a surveyed road also moves the points between the handles, so it bends.
- A saved design that does not match its road is ignored, and the points are used.

**Problems and fixes**
- One curve on a road that turned straight back removed the whole road. Fixed as above.
- Dragging one of 437 points on a Bingham road made a spike. Nearby points now follow.
- Designed roads were warned about missing hills on long straights. That warning is now only
  for roads without a design.
- Rounding could show a designed 12% slope as 12.1%. The page now reads slope from the design.

**Checks**
- By hand: 100 m, a 90 degree corner of radius 20 m, then 100 m gives 80 + 31.4 + 80 m.
- 1,480 roads designed at exactly 12%, with radii from 5 to 300 m: none was over the limit.
- In the browser: drawing, typed pieces, dragging, undo, planning, and editing Bingham. On a
  phone screen, only the layout was checked.

**Known limits**
- Slope changes at a corner are sudden. Real roads round them with vertical curves.
- Moving a surveyed road keeps its old heights, which may not match the ground there.
- The tight-curve warning always uses the Cat 777, the only truck so far.

**Files:** added `web/src/curve.ts` and its test. Changed the website, `harp/checker.py`,
`harp/loader.py`, `harp/network.py`, `tests/test_maps.py` and `README.md`.

**Commands and results:** `python -m pytest -q`: 249 passed, 1 expected failure (road 2).
`npm test`: 66 passed. `npm run build`: succeeded.

---

## 2026-12-30: Task 18, 3D view of the roads

**Why:** heights and ramps are hard to understand on a flat map.

**Owner's decision:** the roads-only 3D view comes first and must work for every map. Bingham
Canyon then also gets its ground surface. This changes Task 17, which put all ground surfaces in
version 2. For other maps, the ground surface is still for later.

**What was built**
- A "Map" and "3D" switch above the map. It works while planning and while editing.
- Roads are strips at their real heights, on thin posts above a flat grid. A faint copy of each
  road lies on the grid. Colours, routes, closed roads, one-way arrows and names match the map.
- Turn, move and zoom, "Reset view", "From above", and an arrow that shows and restores north.
- A height stretch from none to 5 times. It starts at none, so slopes look as steep as they are.
- Clicking a road or place gives the same choices as on the map.

**How it works**
- Three.js (`three`, MIT licence) draws the picture. `web/src/roads3d.ts` works out the shapes as
  plain numbers, so they are tested without a screen.
- Roads keep about the same width on the screen, or they would vanish on a mine 5 km wide. The
  page says that road width is not to scale.
- The picture is drawn only when something changes.
- The 3D code is 143 kB compressed, and is downloaded only when 3D is first opened.

**Problems and fixes**
- Place names blocked dragging. Drags now pass through them, and clicks still work.
- Tips of posts showed through the road as white specks. Posts now stop just below it.

**Checks**
- 12 new tests with positions worked out by hand: strip edges, square corners, turning back,
  posts, arrows, grid size and camera distance.
- In the browser: Bingham Canyon, a closed road, a drawn mine, an empty map, and switching views
  25 times. On a phone screen, only the layout was checked, not touch.

**Known limits**
- Posts are a drawing aid, not real supports, and the ground is not shown.
- Drawing is done on the map, not in 3D.
- On a phone, the legend and controls cover part of the view.

**Files:** added `web/src/MineView3D.tsx`, `web/src/roads3d.ts` and its test. Changed
`web/src/App.tsx`, `web/src/styles.css`, `web/package.json`, `web/package-lock.json` and
`README.md`.

**Commands and results:** `npm test`: 78 passed. `npm run build`: succeeded, with a note that the
3D file is over 500 kB before compression. `python -m pytest -q`: 249 passed, 1 expected failure
(road 2).

---

## 2026-12-30: Task 19, road widths and realistic 3D roads

**Why:** roads need a real width before trucks can be shown driving on them.

**Options and the owner's choices**
- Where widths come from: a published rule that can be changed for each road. The other choices
  were typing every width, or one width for all roads.
- How realistic roads are made: shapes built by our own code. The other choice was downloaded
  models. No clearly licensed Cat 777 model was found, so the truck will also be built in code.
- What width does: it is shown and checked, but does not change travel times. Passing and
  waiting belong to the truck simulation.
- Order: widths and realistic roads, then Bingham's ground surface, then moving trucks.

**The width rule**
- Width = (1.5 x lanes + 0.5) x truck width, from Tannant and Regensburg, "Guidelines for Mine
  Haul Road Design" (2001), page 17. It covers the driving surface only.
- The Cat 777 is 6.687 m wide (its specification sheet, page 9, Operating Width, X Body). So one
  way needs 13.4 m and two ways need 23.4 m.
- **None of Bingham's road widths are measured.** OpenStreetMap gives none for these roads, so
  they all use the rule. The page says they are assumed. The real roads may be wider.

**What was built**
- An optional `width` for each road in HARP files and spreadsheets, from 3 to 100 m.
- A width box in the editor. Blank means the rule. A road that is too narrow gets a warning.
- A "Schematic" and "Realistic" switch in 3D. Realistic roads have their true width, gravel with
  wheel tracks, a safety berm (earth bank) on each side, and a short earth slope below.
- Berms are 1.8 m high: 2/3 of the tyre diameter (same guide, page 27). They open at junctions.

**Assumed, for drawing only:** tyre diameter 2.7 m (BKT lists 2.65 to 2.72 m for this size), a
0.6 m flat top on berms, a 4 m earth slope, and where the wheel tracks are.

**Problems and fixes**
- In the text copied from the specification sheet, the names and values were one row apart.
  Operating Width first looked like 9.95 m. The first name had only column titles beside it and the
  last value had no name, so every value belongs to the name one row above it.
- Zooming flew past a high road to the ground far below. It now goes to the road near the mouse.
- Roads meeting at a slight angle had thin gaps. Their edges now meet when two roads join.

**Checks**
- The rule gives 32 m for a truck 9.15 m wide, the same as the guide's own example.
- A test gives a map widths of 8 m, 60 m and none. Time and distance stay the same.
- Berm positions, heights and openings are checked against positions worked out by hand.
- In the browser: Bingham, a mine with narrow, wide and closed roads, the editor, and undo. On a
  phone screen, only the layout was checked. Building all of Bingham took about 0.25 s on one
  laptop.

**Known limits**
- Curves need extra width, and roads need a slight side slope for water. Neither is included.
- Small gaps can still show in berms where three or more roads meet.
- Earth slopes stop after 4 m, with thin posts below. Full slopes would bury the lower roads of a
  switchback. Bingham's ground surface is the next task.

**Files:** added `harp/width.py`, `harp/data/road_width.json`, `web/src/width.ts`,
`web/src/realroads.ts` and its test. Changed `harp/checker.py`, `harp/loader.py`,
`harp/network.py`, `harp/data/cat_777.json`, `tests/test_maps.py`, `examples/README.md`,
`README.md`, and in `web/src`: `App.tsx`, `MapEditor.tsx`, `MineView3D.tsx`, `api.ts`, `edit.ts`,
`edit.test.ts`, `roads3d.ts`.

**Commands and results:** `python -m pytest -q`: 253 passed, 1 expected failure (road 2).
`npm test`: 89 passed. `npm run build`: succeeded, with the same size note as Task 18.

## 2026-12-30: Task 20, Bingham's ground in 3D, and a wrong survey date

**Correction to Task 3.** The map said its heights were flown in October and November 2023. That is
true only east of the pit. The 2023 survey has a hole over the pit, and the USGS map server filled it
from a survey flown 5 June to 3 September 2018, without saying so.
- 78% of open road points have 2018 heights, under roads mapped as they were in July 2023.
- In the 2018 part, 28% of open points were moved more than 2 m by the 12% slope limit. In the 2023
  part none were. The two parts are also different kinds of ground, so this is strong evidence that
  the dates are to blame, not proof.
- No road heights changed, so travel times did not change. The stated sources and assumptions did.
- Roads from 2018 are not an option: every open road was added to OpenStreetMap after 2018.

**Options and the owner's choices**
- Detail: heights every 5 m, with lighter versions for weaker devices and a fallback for the website.
  The other choices were 10 m or 20 m for everyone.
- Roads that do not fit the ground: shape the ground to the roads and say so on the page. The other
  choice was to leave roads floating or buried.
- Look: an aerial photo and plain earth colours, with a switch.

**What was built**
- Ground 8,960 m by 7,040 m, shown for Bingham Canyon and edited copies of it. Other maps are for v2.
- A "Ground" switch in 3D: None, Earth or Photo.
- Everyone gets 20 m ground first. Then computers load 5 m and phones 10 m. Slow connections, data
  saving and very weak devices stay at 20 m.
- Total download with the photo: about 5.1 MB, 1.7 MB or 0.4 MB. The files are part of the website, so
  they do not wait for the API to wake up.
- Far ground uses fewer triangles, and fewer still if drawing gets slow. The ground is prepared in a
  background task, so the page does not freeze.
- If the finer ground fails to load, the light one stays. If the photo fails, earth colours are used.
  If everything fails, the roads are shown as before, with "Try again".

**How well roads fit the ground, before shaping:** on open roads the height gap is 0.08 m at the
middle point, 13.2 m or less for 95% of points, and 38.5 m at most. 22% of points are more than 2 m off.

**Sources**
- Heights, USGS 3DEP 1 m: UT_2023SaltLakeCo_C24 (33.9% of the area), UT_Central_QL2_2018 (58.9%) and
  UT_Central_Ql2_TL_2018 (6.5%). Two gaps at the north edge, away from roads (0.7%), use the USGS
  seamless 1/3 arc-second (about 10 m) map. Beside the gaps it is 0.4 m from the 2018 survey at the middle point.
- Photo: USDA NAIP, 9 and 18 September 2018, chosen to match the pit's heights. USGS lists NAIP as public
  domain. The site it was downloaded from (Microsoft Planetary Computer) tags the collection
  "proprietary", so check this again before publishing.

**Assumed, for drawing only:** banks beside roads that reach 12 m plus 1.5 times the height gap, 80 m
at most, and 4 m of level ground for roads that trucks do not use.

**Problems and fixes**
- The first ground files mixed surveys: half of the road points were over 5 m off, some over 130 m. A
  test comparing them with the road heights failed, which led to the wrong date. Heights are now read
  from the survey files themselves, with a small reader in `tools/survey_tiff.py`.
- The photo server gives at most 2,048 dots a side, so the first large photo was a stretched small one.
  It is now fetched in parts.
- Pit steps far away made false criss-cross patterns. Earth colours are now painted into a picture,
  which the graphics chip averages properly.
- With the viewer low down, the nearest ground was cut open. The viewer now stays higher above it.
- On a phone the notes covered the zoom buttons. They now fold away.

**Checks**
- The ground agrees with the road heights (tests: middle gap under 0.3 m, 95% under 2 m).
- At 5, 10 and 20 m, under 1% of open road points are covered by ground after shaping.
- In the browser: all three grounds with both road styles, close up, 3 times height stretch, an edited
  Bingham, an own map, a phone-sized screen, and each kind of failed download.
- On one laptop with built-in graphics and local files: light ground after about 1.0 s, full detail
  after 2.4 s, and 21 to 27 ms for each picture while turning.

**Not checked:** a real phone, a slow connection, and a graphics chip that runs out of memory.

**Open question:** whether to keep 2023 roads on 2018 pit heights. No matching pair was found, so it is kept
and labelled for now.

**Files:** added `tools/build_ground.py`, `tools/survey_tiff.py`, `tools/join_photos.ps1`,
`web/src/ground.ts` and its test, `web/src/groundview.ts`, `web/src/groundworker.ts` and
`web/src/ground/`. Changed `tools/build_bingham.py`, `harp/data/bingham.json`, `harp/loader.py`,
`harp/network.py`, `tests/test_maps.py`, `README.md`, and in `web/src`: `App.tsx`, `MineView3D.tsx`,
`api.ts`, `styles.css`.

**Commands and results:** `python -m pytest -q`: 254 passed, 1 expected failure (road 2).
`npm test`: 110 passed. `npm run build`: succeeded, with the same size note as Task 18.

## 2026-12-30: Task 21, rock, payload and loading

**Decision from Task 20:** keep 2023 roads on 2018 pit heights, with the labels.

**Plan for moving trucks, chosen by the owner**
- First version: several trucks, each fixed to one shovel, with queues. The other choices were one
  truck as an animation, or sending trucks to the best shovel straight away. That comes next, so that
  it can be compared with this one.
- The simulation runs in Python and the browser plays it. The other choice was all in the browser.
- Three steps: this task, then queues, then trucks in 3D.
- Kept for the queue step: match factor, availability and utilisation. For later: random variation,
  cost, tyre heat limits, rain, and ore grade with stripping ratio. Left out: blast design and slope stability.

**Loading time, options:** typed only, always passes x time, or both. Chosen: worked out from passes,
or typed instead.

**The sums**
- Loose density = solid density / (1 + swell).
- Tonnes in a pass = bucket size x fill factor x loose density.
- Passes = as many whole buckets as fit without going over the rated payload (96.7 t) or the body
  (64.1 m3 heaped).
- Solid rock (bank cubic metres) = payload / solid density.
- Loading time = passes x time for each pass.
- A lighter truck also has less weight on its driven wheels. The share is worked out by assuming each
  tonne is split between the axles as at the rated payload.

**Sources and assumptions** (all in `harp/data/loading.json`)
- Rock: Cat's crushed stone row, 2,670 kg/m3 solid and 1,600 kg/m3 loose. Not Bingham Canyon's rock.
- Fill: the middle of Cat's ranges for blasted rock in loader buckets. Well 87.5%, average 82.5%, poor 67.5%.
- Loader: Cat 992, which Cat matches to the 777, rated for 23.1 t. Not Bingham Canyon's real machine.
- **Assumed:** a 16.5 m3 bucket, because well blasted rock then fills it to exactly the rated 23.1 t.
- Times: averages measured on a Cat 785 with an R9250 excavator. 29.45 s to get in place to load, 127.38 s
  loading, 26.6 s to get in place to dump, 52.5 s dumping. No full measured set was found for a Cat 777.
- **Assumed:** 32 s for each pass, which is 127 s shared between 4 passes.
- Loads above 110% of the rated payload give a warning and loads above 120% are refused (Cat's 10/10/20 policy).

**Results with these values**

| Blasting | Each pass | Passes | Payload | Loading |
|---|---|---|---|---|
| Well | 23.1 t | 4 | 92.4 t | 128 s |
| Average | 21.8 t | 4 | 87.1 t | 128 s |
| Poor | 17.8 t | 5 | 89.1 t | 160 s |

**This changes earlier answers.** Trips now use the worked-out load (87.1 t), not the rated 96.7 t. East
shovel to waste dump is now 48.5 min, not 51.0, and 156 L, not 165. The physics did not change. The
comparison with the thesis still uses the rated payload.

**Problems and fixes**
- The first bucket size tried was 17.4 m3. Well blasted rock would have put 24.4 t in a bucket on a
  loader rated for 23.1 t. That is why 16.5 m3 is used, and why HARP now warns about it.
- An unusual payload would have filled the server's disk with saved road answers. Only the usual payload is saved.

**Known limits**
- Only whole buckets are used. A real operator may add a part bucket at the end.
- Cat's fill factors are not valid for hydraulic mining shovels.
- Every bucket is average. Real ones vary, so some real loads would be above the rated payload.

**Checks**
- Loads, volumes and axle weights match sums done by hand, for rock limited by weight and by space.
- A changed loading time leaves the route the same. A lighter truck climbs faster.
- In the browser: the blasting switch, an impossible load, text in a number box, and a typed time. A
  new payload took about 2 s to plan on one laptop.

**Files:** added `harp/loading.py`, `harp/data/loading.json`, `tests/test_loading.py`,
`web/src/loading.ts` and its test, `web/src/LoadingPanel.tsx`. Changed `harp/truck.py`, `harp/compare.py`,
`harp/cli.py`, `harp/data/cat_777.json`, `api/main.py`, `tests/test_cli.py`, `tests/test_api.py`,
`README.md`, and in `web/src`: `App.tsx`, `api.ts`, `styles.css`.

**Commands and results:** `python -m pytest -q`: 279 passed, 1 expected failure (road 2). `npm test`: 113 passed. `npm run build`:
succeeded, with the same size note as Task 18.

## 2026-12-30: Task 22, trucks with queues

**Options and choices** (made by the owner)
- **What runs together:** one shovel and one dump, or several shovels sharing dumps. Chosen: several,
  because a shared dump can become the slowest part.
- **Lost working time:** multiply the final tonnes, take away trucks and time, or random breakdowns.
  Chosen: availability takes trucks (rounded down) and utilisation shortens the shift. Multiplying the
  tonnes would leave broken trucks in the queues. Random breakdowns need repair data we do not have.
- **Start of the shift:** all trucks queue empty at their shovel, or spread along the road. Chosen:
  queued, which does not overstate a real shift.
- **Engine:** our own, or the SimPy library. Chosen: our own, with no new package.

**How it works:** a discrete-event simulation. A heap holds the next arrival of each truck. The truck
waits for a free spot, is served, drives to the other end, and arrives there. Each truck uses the fastest
route each way. Tonnes count only when dumped before the end. Engines idle whenever trucks are not driving.

**Match factor** = trucks x time at the shovel / round trip without waiting. Time at the shovel includes
getting in place, because the next truck moves in only when the last one has left.

**Assumed, and changeable:** an 8 hour shift, 1 truck at a time at each dump, and 100% availability and
utilisation. No typical percentages with a good source were found, so HARP says that 100% is a best case.
The website starts with 10 trucks at each shovel, only as an example.

**Example:** one shovel (east) to the crusher, 8 hours, no breakdowns or breaks, 87.1 t a load.

| Trucks | Moved | Shovel busy | Trucks' time waiting |
|---|---|---|---|
| 8 | 9,755 t | 65% | 2% |
| 12 | 14,459 t | 95% | 3% |
| 14 | 15,155 t | 100% | 13% |
| 16 | 15,155 t | 100% | 24% |

A match factor of 1 needs 12.6 trucks. After 14, more trucks only wait.

**Checks**
- By hand: one truck, two trucks that queue, a match factor of exactly 1, a full shovel, a slow shared
  dump, and fuel. For the table: (28,800 - 1,279) / 157.45 s = 174 loads, x 87.1 t = 15,155 t.
- Against a second, slower simulator that ticks every second: every departure matched on 60 random cases.
- Both simulators share the same simplifications. Nothing here has been compared with a real shift.
- In the browser: changing trucks, dumps, spots and the shift, wrong values, the 3D view and a phone-sized screen.

**Problems and fixes**
- A repeated request with three shovels took 1.9 s. Almost all of it was planning routes again, half of
  it shortest routes that a fleet does not use. Now only fastest routes are planned, and they are
  remembered: 0.06 s on the same laptop. A first request, or a new payload, still takes 2 to 4 s.

**Known limits**
- Trucks do not hold each other up on the road, so shared roads look better than they are.
- Every load takes the same time, so queues are shorter than with real, uneven times.
- Breakdowns happen only between shifts, and never to a shovel.
- Trucks stay with their shovel. Sending each one to the best shovel is planned.
- The map does not show the fleet's routes yet. That comes with the moving trucks.

**Files:** added `harp/fleet.py`, `tests/test_fleet.py`, `web/src/fleet.ts` and its test,
`web/src/FleetPanel.tsx`. Changed `harp/compare.py`, `harp/search.py`, `harp/fuel.py`, `harp/cli.py`,
`api/main.py`, `tests/test_api.py`, `tests/test_cli.py`, `README.md`, and in `web/src`: `App.tsx`,
`api.ts`, `styles.css`.

**Commands and results:** `python -m pytest -q`: 367 passed, 1 expected failure (road 2). `npm test`:
121 passed. `npm run build`: succeeded.

## 2026-12-30: Task 23, moving trucks

**Options and choices** (made by the owner)
- **How trucks look:** true size only, enlarged, or true size close up with a coloured dot far away.
  Chosen: the last. A true-size truck cannot be seen from far away, and an enlarged one looks wrong.
- **Queues:** trucks on top of each other, or lined up along the road with the number waiting. Chosen: lined up.
- **Camera:** free only, or free plus following a truck. Chosen: both.
- **Where:** 3D only, or 3D and the flat map. Chosen: both.
- **Also asked for:** a name and colour for each truck, long texts behind a small "i" (hover, click or
  keyboard), and assumed values in red under each heading, shown only while they are assumed.

**How it works:** the simulation is not changed. The API also sends each truck's visits (arrive, start,
leave) and the routes with a time at each point. The browser works out where each truck is at any
moment, so the time can jump forwards or backwards.

**Truck model:** built in code from boxes. Length, width, wheelbase, tyre, loading and raised-body sizes
are from the Cat 777 specification sheet AEXQ3420-05, page 9. Shapes between those sizes are our own.

**Assumed, for drawing only:** trucks keep right on two-way roads, 3 m between queued trucks, 2 m
between trucks being served side by side, and 8 s to roll forward in a queue. None changes a result.

**Measured on one laptop:** 30 trucks for 8 hours is 308 KB, or 119 KB compressed. Page code took
typically 0.5 ms a picture on the flat map and 0.3 ms in 3D, not counting the graphics chip. Frames per
second are not reported, because the test browser was hidden, which slows pictures down.

**Problems and fixes**
- Queued trucks jumped one place when a truck arrived just as another left. All now roll forward.
- One-way arrows were bigger than a truck close up. They now shrink more.
- Opening the 3D view while following a truck stayed zoomed out, and the rear tyres showed through the
  empty body. Both fixed.
- On a phone the boxes covered the map, so the map is taller while a shift plays.

**Known limits**
- Trucks can pass through each other on the road, because the simulation does not make them wait there.
- Loading machines are not drawn. Truck names stay in one browser and are not saved in map files.
- Not checked on a real phone, or with the "reduce motion" setting switched on.

**Files:** added in `web/src`: `Info.tsx`, `Player.tsx`, `lift.ts`, `looks.ts`, `playback.ts`,
`truckmodel.ts`, `trucks2d.ts`, `trucks3d.ts`, and tests for looks, playback and truckmodel. Changed
`api/main.py`, `harp/data/cat_777.json`, `tests/test_api.py`, `README.md`, and in `web/src`: `App.tsx`,
`FleetPanel.tsx`, `LoadingPanel.tsx`, `MineMapView.tsx`, `MineView3D.tsx`, `OpenMap.tsx`, `api.ts`,
`styles.css`.

**Commands and results:** `python -m pytest -q`: 368 passed, 1 expected failure (road 2). `npm test`:
142 passed. `npm run build`: succeeded.

## 2026-12-30: Task 24, a shovel and working machines

**Options and choices** (made by the owner)
- **Loading machine:** draw the Cat 992 loader the sums used, a hydraulic shovel with new sums, or an
  electric rope shovel. Chosen: a hydraulic shovel. A rope shovel is usually too big for this truck.
- **Other machines:** random spots, sensible spots, or none. Chosen: sensible spots, marked "only for
  show" in red, with a switch.
- **Blasting:** random explosions, one planned blast that affects the shift, or none. Chosen: a planned
  blast, as its own task. Real blasts clear people and roads first, so random ones would look unsafe.
- **Tunnel (next task):** Bingham's crushed ore really leaves on a conveyor about 5 miles long, about 3
  miles of it in a tunnel. Chosen: a conveyor on Bingham, and road trucks as a choice on other maps.
- **Dragline (next task):** made for soft cover over flat coal seams, not for a deep copper pit. Chosen:
  only on the user's own maps.

**New loading numbers:** the example machine is now a Cat 6020 hydraulic shovel.
- From Cat's sheet: 12.0 m3 standard rock bucket, and 4 to 5 passes to fill a 777. The rated bucket load,
  21.6 t, is from Cat's product page, and equals 12.0 m3 x the sheet's limit of 1.8 t/m3.
- Bucket fill: 81 to 93% for mining shovels, from a TU Delft thesis that quotes Beyglou et al. (2017).
  Well, average and poor blasting use its top, middle and bottom. That split is assumed.
- Still assumed: 32 s for each pass. The same thesis used 35 s in its sums and measured 28 s at one mine.

| | Cat 992 (before) | Cat 6020 (now) |
|---|---|---|
| Load | 87.1 t in 4 passes | 83.5 t in 5 passes |
| Loading time | 128 s | 160 s |
| 12 trucks, shovel east to crusher, 8 h | 14,459 t | 12,108 t |

By hand: 12 m3 x 87% x 1.6 t/m3 = 16.7 t, and 96.7 / 16.7 = 5.8, so 5 whole passes. The site now warns
that trucks run light, at 86%. Poor blasting carries more (93.3 t) only because its smaller buckets happen
to divide better into the truck. It also takes one more pass.

**How the machines work**
- The shovel stands behind the truck, off the road and within the sheet's 15.9 m reach. Boom, stick and
  bucket width are from the sheet. Each pass is split into swing back 25%, dig 40%, swing to the truck 25%
  and empty the bucket 10%. That split is assumed.
- A blast-hole drill works near each shovel, a dozer at each waste dump, and a water truck and a grader on
  haul roads. Their positions, speeds and times are made up.
- The ground is levelled under each machine, as it is beside roads.

**Checks**
- Tests: a truck's load grows only while the bucket is over it, the shovel's arm ends where it should,
  machines stay off roads and apart, and nothing jumps.
- In the browser: Bingham Canyon, the small example map, the flat map, the switch and a phone-sized screen.

**Known limits**
- Machines are drawn only for a shift, and only in their true size, so zoom in to see them.
- The rock pile never gets smaller, and the drill's holes are never blasted.
- Smoothness is not measured, because the test browser was hidden.

**Files:** added in `web/src`: `sites.ts` and its test, `machinemodel.ts`, `machines3d.ts`. Changed
`harp/data/loading.json`, `harp/loading.py`, `harp/cli.py`, `tests/test_api.py`, `tests/test_cli.py`,
`tests/test_loading.py`, `README.md`, and in `web/src`: `App.tsx`, `LoadingPanel.tsx`, `MineView3D.tsx`,
`Player.tsx`, `playback.ts` and its test, `styles.css`, `truckmodel.ts`, `trucks2d.ts`.

**Commands and results:** `python -m pytest -q`: 368 passed, 1 expected failure (road 2). `npm test`:
150 passed. `npm run build`: succeeded.

## 2026-12-31: Task 25, the crusher: a limit, a plant and a tunnel

**Options and choices** (made by the owner)
- **Crusher:** only for show, or a limit that can be changed. Chosen: a limit, with trucks waiting when
  the hopper is full.
- **Leaving the mine** (chosen in task 24): a conveyor into a tunnel on Bingham Canyon, road trucks as a
  choice on other maps, and a dragline only on other maps.

**The rule**
- The crusher empties its hopper at a steady rate. A truck starts to back in only when its whole load
  will fit by the time it tips. The load lands in one go, so the hopper is never shown emptier than it is.
- A hopper smaller than one truckload is refused, because no truck could ever tip.
- Tonnes moved = tonnes crushed + tonnes left in the hopper.

**Values**
| | Value | Where it is from |
|---|---|---|
| Limit, Bingham Canyon | 4,536 t/h | 120,000 short tons a day without a stop, from a 1992 description (utahrails.net). The crusher has been moved since |
| Limit, other maps | 2,354 t/h | Low end of Metso's range for its 42-65 crusher at a 152 mm setting, 2,354 to 3,362 t/h. Using the low end is our choice |
| Hopper | 145 t | 1.5 loads of a full 777. One published design uses 1.5 loads. Using it here is our choice |

A map can now carry its own limit, as `crusher_t_per_h` on a crusher.

**Correction:** the owner was first told that Bingham's crusher handles about 150,000 tons a day. That
source could not be opened again, so the lower figure above, which was read directly, is used.

**What the limit does** (Bingham, 10 trucks at each of 3 shovels, 8 h, best case)
| Limit | Moved | Crusher working |
|---|---|---|
| 1,500 t/h | 11,523 t | 95% |
| 2,354 t/h | 17,869 t | 95% |
| 3,362 t/h | 25,134 t | 93% |
| 4,536 t/h (Bingham's) | 25,134 t | 69% |

So Bingham's own limit does not slow these 30 trucks, but the smaller crusher would cost 29% of the tonnes.

**What is drawn**
- Trucks back up to the hopper and tip. The rock goes up a feeder, through a cut-open crusher and onto a
  belt. The hopper level is shown beside the crusher's name. The plant runs only while the hopper has rock.
- On Bingham the belt goes straight into a tunnel. On other maps it makes a stockpile first, then a belt
  or road trucks go through the tunnel.
- Trucks sent to a waste dump tip on its pad, new heaps appear, and the pile grows for the first 60 loads.
- Layout, sizes, belt speed, road trucks and dragline are our own drawing. The tunnel is not in its real place.

**Checks**
- By hand: three trucks and a hopper for one load tip at 400, 700 and 1,000 s, with 2 1/3 loads crushed.
- Against a second, slower simulator that ticks every second: 60 random mines with hoppers, all equal.
- In the browser: Bingham Canyon, the small example map with road trucks and dragline, and a phone-sized screen.

**Problems and fixes**
- The normal limit was first used for Bingham too, and cut its shift by 29%. Its map now has its own limit.
- The dozer drove into trucks that were tipping. It now stays on the far side of the pad.

**Known limits**
- The crusher never breaks down and always runs at the same speed.
- Trucks can tip one at a time unless changed. The 1992 description says that Bingham's crusher takes two.
- With no room beside the crusher, no plant is drawn. The limit still works.
- Smoothness is not measured, because the test browser was hidden.

**Files:** added `harp/data/crusher.json`, and in `web/src`: `plantmodel.ts`, `plants3d.ts`. Changed
`harp/fleet.py`, `harp/network.py`, `harp/loader.py`, `harp/cli.py`, `harp/data/bingham.json`, `api/main.py`,
`tools/build_bingham.py`, `tests/test_fleet.py`, `tests/test_api.py`, `tests/test_cli.py`, `README.md`, and in
`web/src`: `App.tsx`, `FleetPanel.tsx`, `Player.tsx`, `api.ts`, `fleet.ts` and its test, `machines3d.ts`,
`playback.ts`, `sites.ts` and its test, `styles.css`, `trucks2d.ts`.

**Commands and results:** `python -m pytest -q`: 441 passed, 1 expected failure (road 2). `npm test`:
160 passed. `npm run build`: succeeded.

## 2026-12-31: Task 26, a planned blast

**Options**
- When trucks stop for a blast:
  - A: trucks already on the road finish their drive, even through the area. Simple, but unsafe.
  - B: clear the area first. No truck starts a drive that would still be inside when the area closes.
- **Choice:** B, by the owner. Trucks wait at the shovel or dump, never inside.

**The rule**
- The area is a circle round the blast. It closes some time before the blast and opens some time after.
- A drive starts only if no part of it is inside the circle, plus 30 m, while it is closed.
- If a truck would be caught at a stop inside, or a queue would reach into the area, the shift is worked out
  again with that truck kept back one drive earlier.
- Trucks that waited to take the same road drive off 20 s apart.
- A blast is refused, with the reason, when a shovel and its dump are both inside, or when trucks that start
  the shift inside cannot get out in time.

**Values**
| | Value | Where it is from |
|---|---|---|
| Clearance | 500 m | DGMS (Tech) Circular 2 of 2003, India. It was 300 m until rock flew about 412 m and killed a supervisor |
| Closes before | 30 min | Assumed. The US rule 30 CFR 56.6306 asks for enough warning to clear people, but gives no time |
| Opens after | 30 min | Assumed. The same rule asks for a check first, but gives no time |
| Extra margin | 30 m | Assumed |
| Gap between released trucks | 20 s | Assumed |

**What a blast costs** (Bingham, 10 trucks at each of 3 shovels to the crusher, 8 h, blast after 240 min)
| Blast at | Moved | Change | Trucks that waited | Waiting, added up |
|---|---|---|---|---|
| No blast | 25,134 t | | | |
| Shovel east | 23,381 t | -7.0% | 10 | 10.5 h |
| Shovel south low | 23,379 t | -7.0% | 20 | 13.4 h |
| Crusher | 21,376 t | -15.0% | 30 | 22.7 h |
| Waste dump | 25,134 t | 0% | 0 | 0 h |

**Checks**
- 120 random mines: no truck is inside the closed area at any second.
- 40 random mines against a second simulator that ticks every second: all equal. Also sums by hand.
- With the rule for caught trucks switched off, 56 of the tests failed, so they do guard it.
- In the browser: Bingham Canyon and the example map (150 m clearance), flat and 3D, and a phone-sized screen.

**Problems and fixes**
- All waiting trucks first drove off in the same second, on top of each other. They now leave 20 s apart. A first
  try spaced them by place, which held trucks whose own road was clear. It is now by road.
- The red curtain in 3D was hidden inside the pit wall. It now follows the ground.
- Parked trucks were drawn at one spot when the circle began close by. They now use all the room there is.

**Known limits**
- The crusher keeps running while the area is closed. The shovel is not moved back, and that time is not counted.
- One blast in a shift. The 500 m example is too big for the small example map, which refuses it.
- This is not a blast design.

## 2026-12-31: Task 27, a busier waste dump and a full processing plant

**Asked for by the owner:** the waste dump looked empty and the crusher plant too simple.

**Waste dump**
- A bigger pad with an edge, a slope and an older layer. Two dozers push rock over the edge and it rolls down.
- A spotter, lights and a pickup. The crew leaves when the dump is inside a closed blast area.
- Trucks tip far more than one truck length from the edge. MSHA's dumping advice asks for at least that at
  stockpiles, and for lit dump areas.
- Three heaps stand there when no trucks are sent. When trucks are sent, heaps and pile come from real loads.

**Processing plant**
- Crusher, stockpile, a large mill and two ball mills, cyclones, 12 flotation tanks, a thickener and filters.
  Then a belt or road trucks take the dark concentrate into the tunnel.
- The order of grinding, flotation and dewatering follows a published copper flowsheet (911metallurgist.com).
  The stockpile, cyclones and thickener are our own addition to it. Layout, sizes and speeds are our own drawing.
- Bingham's real plant is at Copperton, at the other end of its tunnel. It is drawn beside the crusher only so
  that the steps can be seen, and the website says so.
- Where the plant does not fit between the roads, the older, smaller drawing is used.

**Neither changes any result.**

**Problems and fixes**
- The first page load had the whole 3D library in it, through one truck size. The size now has its own file:
  the first load went from 727 kB to 479 kB.
- A belt could cross a road on tight maps. Plant places where it would are now left out.

**Files (tasks 26 and 27):** added `harp/blast.py`, `harp/data/blast.json`, `tests/test_blast.py`, and in `web/src`:
`blast3d.ts`, `dumpmodel.ts`, `millmodel.ts`, `trucksize.ts`. Changed `harp/fleet.py`, `harp/cli.py`, `api/main.py`,
`tests/test_api.py`, `tests/test_cli.py`, `README.md`, and in `web/src`: `App.tsx`, `FleetPanel.tsx`, `MineMapView.tsx`,
`MineView3D.tsx`, `Player.tsx`, `api.ts`, `fleet.ts`, `machines3d.ts`, `plantmodel.ts`, `plants3d.ts`, `playback.ts`,
`sites.ts`, `styles.css`, `truckmodel.ts`, `trucks2d.ts`, `trucks3d.ts`, and the tests of `fleet`, `playback` and `sites`.

**Commands and results:** `python -m pytest -q`: 620 passed, 1 expected failure (road 2). `npm test`:
166 passed. `npm run build`: succeeded.

**Open question:** should one shovel send its trucks to the waste dump by default?

## 2026-12-31: Task 28, ore and waste by default, and random variation

**Decided by the owner, in this order, each with its own tests and push**
1. Ore and waste by default, and random variation (this task).
2. Traffic: no overtaking and a safe gap.
3. Rockfalls, clicked or random. A road closes and trucks take another way or wait. AI is not used to make or predict them.
4. Dispatch: fixed trucks against "least waiting", compared with the best fixed split on the same random shifts.
   Also a control room panel.
5. Cost per tonne, with prices that can be changed.
6. An AI dispatch experiment, compared with the simple rules.

**Ore and waste**
- With several shovels, a crusher and a waste dump, the last shovel on the map now sends its trucks to the waste dump.
  On Bingham Canyon that is shovel south high. That it digs waste is assumed, and the page says so in red.

**Random variation: options**
- A. One random factor for the whole round trip. Simple, but it cannot say where a delay comes from.
- B. Separate differences for getting in place, loading, driving, dumping and payload. **Chosen.**
- C. Breakdowns as well. Left for later.

**How it works**
- Source: Enkhchuluun, Batgerel and Ping 2023, Tables 8 and 10 (smallest, average and largest seconds), from Cat 785
  trucks at a coal mine: https://www.scirp.org/pdf/ijg_2023081610254581.pdf
- Each time is the planned one multiplied by a random number from a triangle that keeps the measured smallest, average
  and largest value. The triangle shape, and using these shares for a Cat 777, are assumed.
- HARP's planned drive is already the fastest safe one, so it stands for the smallest measured drive. A random drive
  takes 1 to 1.30 times as long, 1.12 on average, and is never faster.
- Each bucket holds up to 7% more or less. Assumed: no measurement between buckets was found.
- Every truck has its own row of random numbers. Two plans can be compared with the same luck.
- 30 shifts are played. The page shows the average, the range that 8 in 10 fell in, and plays the typical, lowest or
  highest one. The same seed gives the same shifts.
- With a blast, a truck must be clear both at its fastest and at its slowest, because nobody knows before a drive.

**Measured (Bingham Canyon, 10 trucks at each shovel, 8 hours)**

| | Tonnes | Change |
|---|---|---|
| Planned times | 26,804 | |
| Every drive at its average time, nothing random | 24,132 | -10.0% |
| Average of 30 random shifts | 23,249 | -13.3% |

- 8 in 10 of the shifts moved 23,119 to 23,405 t. 16,346 t of the average is ore and 6,903 t is waste.
- So most of the loss is slower driving. The rest is mainly longer queues: over 100 shifts, the average wait at shovel
  east went from 59 s with planned times to 128 s.
- With all three shovels at the crusher: 25,134 t planned, 22,247 t on average.
- Ways round a closed road, for the rockfall task: on the loaded routes to the crusher, 7 of 14 roads from shovel east,
  10 of 20 from south low and 11 of 20 from south high have another way.

**Problems and fixes**
- An answer with a blast took 9.3 s. Trial runs now stop when the area opens, because nothing later can catch a truck,
  and the tables of other truck numbers use 5 shifts for each row instead of 10. The same answer took 5.3 s, with the
  same tonnes. Single measurements on one computer.
- Correction to what was said in the discussion: delays do not all lean late. In this data, loading and dumping lean
  early, and driving and getting in place lean late.

**Known limits**
- The range is narrow because hundreds of independent small differences cancel out. Real shifts differ more: breakdowns,
  weather and a slow driver last for hours. The page says so.
- The table rows are averages of 5 shifts, so the row for the present number of trucks differs a little from the total.

**Checks:** sample averages and limits match the paper's figures. One truck, a hopper with uneven loads and the summary
match sums by hand. A hopper is never overfilled. In 30 random mines no truck is inside a closed blast area at its random
speed. With no variation all older tests still give the same answers. In the browser: Bingham Canyon flat and 3D, a
blast, the example map and a phone-sized screen.

**Files:** added `harp/luck.py`, `harp/data/variation.json`, `tests/test_luck.py`. Changed `harp/fleet.py`, `harp/blast.py`,
`harp/cli.py`, `api/main.py`, `README.md`, `tests/test_api.py`, `tests/test_blast.py`, `tests/test_cli.py`,
`tests/test_fleet.py`, and in `web/src`: `FleetPanel.tsx`, `Player.tsx`, `api.ts`, `fleet.ts`, `fleet.test.ts`,
`playback.ts`, `playback.test.ts`, `styles.css`.

**Commands and results:** `python -m pytest -q`: 671 passed, 1 expected failure (road 2). `npm test`: 171 passed.
`npm run build`: succeeded.

**Next:** traffic, with no overtaking and a safe gap.

## 2026-12-31: Task 29, traffic with no overtaking and a safe gap

**The rule:** a truck never overtakes, and keeps a gap to the truck ahead. At a junction the first to arrive goes first.

**How big is the gap: options**
- A fixed distance or a number of truck lengths. Simple, but no regulator's number could be read. The haul road
  handbook of the US mine safety agency (MSHA) has a "Following Distance" section, but the file could not be opened.
  A commercial site says 3 to 4 truck lengths, without a source.
- The distance the truck needs to stop. **Used**, because HARP already has a cited formula for it (reaction time, brake
  delay and braking) and it is the safer one: 116 m at 50 km/h on the flat. One place in a queue is added, so a truck
  can stop even if the one ahead stops dead.

**How it works**
- Each route is cut into pieces of about 20 m (our choice). A truck leaves a point only when the truck ahead is a full
  gap past the end of the next piece. Until then it stands at that point.
- The gap uses the truck's planned speed, so it is never shorter than needed. A late truck never drives faster to catch up.
- With a blast, a truck delayed by traffic must still be clear of the closed area.
- Traffic is on by default. The website and `--no-traffic` can switch it off, to compare.
- The map and 3D view show the delays, and a truck's card says "held up by another truck".

**Measured (Bingham Canyon, 8 hours, average of 30 random shifts)**

| Trucks at each shovel | Passing freely | With traffic | Change |
|---|---|---|---|
| 10 | 23,249 t | 23,081 t | -0.7% |
| 20 | 35,336 t | 35,222 t | -0.3% |
| 30 | 35,497 t | 35,480 t | -0.05% |

- So traffic costs little here. With more trucks it costs less, not more: the shovels are the limit, and a truck held
  up on the road would only have waited at the shovel.
- With 10 trucks, a round trip loses 5 s (shovel east), 26 s (south low) and 16 s (south high) on average.
- A blast at shovel east at 240 minutes: 21,360 t, against 23,081 t without it.

**Problems and fixes**
- The first version was wrong. A truck's times were known only after the truck ahead had finished a whole road, so it
  could join the next road late and lose its place. Times are now worked out point by point.
- Traffic is slower to compute. Playing the 30 shifts takes 2.9 s with 10 trucks at each shovel and 7.5 s with 30. A
  whole answer took 3 to 6 s without a blast and 8 to 15 s with one. Single measurements on one computer.
- To help, the tables of other truck numbers are worked out only when opened (`/api/fleet/numbers`), a changed "shift
  shown" reuses the earlier shifts, and with a blast the check and the final shift are now one run.

**Known limits**
- A queue at a shovel or dump does not block the road for others.
- Trucks going opposite ways never wait for each other, even on a narrow road.
- Extra fuel for speeding up again is not counted. The lost time counts as idling.
- The rule is ours and has not been checked against a real mine's traffic.

**Checks:** gaps and delays match sums by hand. 80 random cases match a separate simulator, written for the test, that
moves time in steps of 0.02 s. On Bingham Canyon nobody overtakes, the gap is never shorter than the stopping distance
plus one queue place, and no truck drives faster than planned. In the browser: Bingham Canyon flat and 3D, traffic on
and off, a blast on a phone-sized screen, and the example map.

**Files:** added `harp/traffic.py`, `tests/test_traffic.py`. Changed `harp/fleet.py`, `harp/cli.py`, `api/main.py`,
`README.md`, `tests/test_api.py`, `tests/test_blast.py`, and in `web/src`: `FleetPanel.tsx`, `api.ts`, `fleet.ts`,
`fleet.test.ts`, `playback.ts`, `playback.test.ts`.

**Commands and results:** `python -m pytest -q`: 777 passed, 1 expected failure (road 2). `npm test`: 173 passed.
`npm run build`: succeeded.

**Next:** rockfalls that close a road, with trucks taking another way or waiting.

## 2026-12-31: Task 30, rockfalls that close a road

**Task:** let rock close a road during a shift, and have trucks go round it or wait. A "what if" tool. It does not
predict real rockfalls. No AI is used: finding the quickest open road has an exact answer.

**Options and choices (owner's picks)**

| Question | Options | Choice and reason |
|---|---|---|
| What does a truck do? | A: always wait. B: compare waiting with the fastest other way, and take the quicker | B. It is what a planner is for |
| A truck already on the closed road? | A: stop at a safe distance and wait. B: turn round | A. Turning a loaded truck round on a haul road is risky |
| When does rock fall? | A: random ones off by default, with a switch, and any road can be clicked. B: always on | A. The normal answer stays free of invented events |
| How often and how long? | One per shift and 60 minutes to clear | Both assumed, changeable and marked in red |

**How it works**
- A truck decides at the shovel, the dump and every junction. It knows only the roads closed at that moment.
- Rock never hits a truck. A truck too close to stop counts as already past.
- Random rock falls only on roads the trucks use. On Bingham Canyon it is 10 times likelier below steep ground: where
  the ground within 50 m of the road climbs at 35 degrees or more over 15 m. Heights are from USGS. The 10 times, the
  50 m, the 15 m and the 35 degrees are assumed. By this rule 28.5 of 90.8 km of road are below steep ground. On other
  maps, longer roads are likelier.
- Rock lies at least 50 m from a junction (our choice).
- The map shows the closed road in red. The 3D view shows a rock pile, a sign and a dozer. These are only drawings.

**Measured (Bingham Canyon, 10 trucks at each shovel, 8 hours, average of 30 random shifts)**

| Rockfalls | Moved | Change |
|---|---|---|
| None | 23,081 t | |
| One random | 22,243 t (8 in 10: 21,695 to 22,974) | -3.6% |
| Two random | 21,624 t | -6.3% |
| Five random | 19,577 t | -15.2% |
| Road r65 at 240 min. It has another way | 22,976 t | -0.5% |
| Road r108 at 240 min. It has no other way | 21,256 t | -7.9% |

- So a road with no other way costs far more than one with a way round. This holds only for these assumed closures.

**Problems and fixes**
- Answers with several rockfalls were slow: 22 to 42 s through the API. Every set of closed roads was searched again.
  Now a search leaves out only the closed roads that are in the way, so one answer serves many cases. The tonnes stayed
  the same. The API now takes 11 to 17 s with rockfalls. Single measurements on one computer, which varied a lot.
- A tall red post in 3D could not be seen from far away. A sign that keeps its size replaced it.

**Known limits**
- A shift can have a blast or rockfalls, not both. A truck going another way cannot yet be kept clear of a blast.
- Rock closes the whole road, in both directions, until it is all cleared.
- A truck waiting at a junction holds up the trucks behind it, even those going elsewhere.
- What traffic costs is not worked out when rockfalls are on, because it is too slow.
- Answers with rockfalls are still slow, and may be slower on a free server.
- None of this has been checked against a real mine.

**Checks:** detours match a fresh search without the closed roads in 25 random cases. No truck passes a closed road's
rock. A late, one-minute rockfall changes nothing. In the browser: Bingham Canyon flat and 3D, a random rockfall, two
chosen roads (with and without another way), and the settings on a phone-sized screen. The example map was tried in the
terminal only.

**Files:** added `harp/rockfall.py`, `harp/data/rockfall.json`, `harp/data/rockfall_steep.json`, `tools/build_steep.py`,
`tests/test_rockfall.py`, `web/src/rocks3d.ts`. Changed `harp/fleet.py`, `harp/search.py`, `harp/traffic.py`,
`harp/cli.py`, `api/main.py`, `README.md`, `tests/test_api.py`, `tests/test_cli.py`, and in `web/src`: `App.tsx`,
`FleetPanel.tsx`, `MineView3D.tsx`, `Player.tsx`, `api.ts`, `fleet.ts`, `fleet.test.ts`, `playback.ts`,
`playback.test.ts`, `styles.css`, `trucks2d.ts`.

**Commands and results:** `python -m pytest -q`: 794 passed, 1 expected failure (road 2). `npm test`: 179 passed.
`npm run build`: succeeded.

**Next:** dispatch, comparing fixed trucks with sending each truck where it waits least.

## 2026-12-31: Task 31, dispatch, a control room and rockfall notes

**Task:** let a dispatcher choose each truck's next shovel, and measure honestly whether that beats fixed trucks. Also
let the user drop rock at the moment shown, and explain in a note what every truck does about a rockfall.

**Options and choices (owner's picks)**

| Question | Options | Choice and reason |
|---|---|---|
| Which shovel next? | A: shortest queue. B: where loading starts soonest, drive and queue together. C: the shovel that runs idle first | B is the normal rule, because the shovels are far apart. A and C are kept to compare |
| Ore and waste? | A: balance first, with a target. B: ignore it | A. Otherwise the near ore shovel would take trucks from waste |
| Compare with what? | A: the split typed in. B: an equal split. C: the best fixed split | C. Beating a poor split proves little |
| Where to show it? | A: a drawer under the map. B: a separate page | A. Trucks and tables are seen together |
| Owner's additions | "Drop rock now", and a note for every rockfall, random ones too | Added |

**How it works**
- A truck is told its next shovel when it has tipped, and keeps that order.
- The target is tonnes of waste for each tonne of ore (the stripping ratio). It starts at what the fixed trucks move.
  Dispatch acts when the balance is off by more than 2 truckloads (assumed, changeable).
- The dispatcher uses average times only. It never sees the random times that the simulator has drawn.
- Fixed and dispatched trucks get the same random numbers and the same random rockfalls.
- The comparison picks the best fixed split on 6 practice shifts, then scores everything on 30 other shifts.
- "Drop rock now" keeps the same random shift, so everything before the rock stays the same.

**Measured (Bingham Canyon, 8 hours, 30 scoring shifts, seed 1). Change is against the best fixed split**

| Trucks asked for | Best fixed split | Moved | Dispatch, loads soonest | Shifts won |
|---|---|---|---|---|
| 10, 10, 10 | 12, 7, 11 | 23,614 t | 23,299 t (-1.3%) | 0 of 30 |
| 5, 5, 5 | 9, 1, 5 | 13,360 t | 12,802 t (-4.2%) | |
| 14, 14, 14 | 12, 15, 15 | 30,703 t | 29,629 t (-3.5%) | |
| 20, 20, 20 | 14, 25, 21 | 35,480 t | 35,461 t (about the same) | 12 of 30 |
| 20, 5, 5 | 12, 11, 7 | 23,255 t | 22,283 t (-4.2%) | |

- **Dispatch did not beat the best fixed split in any of these.** A second seed for 10, 10, 10 gave -1.4%, 1 of 30.
- It does rescue a bad split: 20, 5, 5 as typed moved 18,829 t, and dispatch moved 18% more.
- For 10, 10, 10 the other rules did worse: shortest queue -6.7%, shovel idle first -10.6%.
- Likely reason: the rule serves one truck at a time and crowds the near shovel. In one test the mean wait at shovel
  east rose from 127 s to 343 s while the other shovels stood idle more.
- With rockfalls (20 shifts), dispatch against fixed trucks starting from the same split: -0.9% to +0.6% from 10, 10, 10
  and -3.0% to -1.2% from 12, 7, 11. So no clear gain there either.
- A version with a target share for each shovel was tried. It did not win, so it was not added.

**Problems and fixes**
- While choosing a road for the rock, a click near a truck picked the truck. Trucks now ignore those clicks.
- In 3D close up, only the thin middle line of a road could be clicked. Now its whole width can.
- One API test never saw a truck change shovel, because its small fleet stayed within the 2 truckloads allowed. The
  test now allows none.

**Known limits**
- Dispatch cannot be used with a blast.
- It moves slightly less waste than its target (0.40 for 0.42 with 10, 10, 10). A load counts when the truck is sent,
  and waste trips are longer.
- It does not look at whether the road after the shovel is closed.
- The best split is chosen without knowing about rockfalls. It was the best on practice shifts, not proven the best.
- The comparison took about 25 to 75 s on one computer, and may be much slower on a free server.
- None of this has been checked against a real mine.

**Checks:** in the browser: dispatch, the comparison, the control room, rock dropped by hand on the map and in 3D, a
random rockfall's note, the example map (it has one shovel, so dispatch is refused with a reason), and a phone-sized
screen.

**Files:** added `harp/dispatch.py`, `harp/fair.py`, `harp/data/dispatch.json`, `tests/test_dispatch.py`,
`web/src/ControlRoom.tsx`. Changed `harp/fleet.py`, `harp/rockfall.py`, `harp/cli.py`, `api/main.py`, `README.md`,
`tests/test_api.py`, `tests/test_cli.py`, and in `web/src`: `App.tsx`, `FleetPanel.tsx`, `MineView3D.tsx`, `Player.tsx`,
`api.ts`, `fleet.ts`, `fleet.test.ts`, `playback.ts`, `playback.test.ts`, `styles.css`, `trucks2d.ts`.

**Commands and results:** `python -m pytest -q`: 815 passed, 1 expected failure (road 2). `npm test`: 185 passed.
`npm run build`: succeeded.

**Next:** cost per tonne.

## 2026-12-31: Task 32, cost per tonne and the cheapest number of trucks

**Task:** turn each shift into money, and find the number of trucks that makes a tonne cheapest.

**Options and choices (owner's picks)**

| Question | Options | Choice and reason |
|---|---|---|
| Which costs? | A: running only. B: running and owning | B, shown apart. Deciding how many trucks to have needs both |
| What is "cheapest"? | A: lowest truck cost for each tonne. B: cheapest fleet that moves a target. C: count the shovels too. D: C with an optional target | D. With A the answer is nearly always "very few trucks" |
| Which prices? | A: US prices from one official memo, changeable. B: Indian prices. C: empty boxes | A. One dated source that names the Cat 777 |

**Prices (US dollars, `harp/data/cost.json`)**

| Price | Value | Source |
|---|---|---|
| Diesel | 0.745 a litre ($2.82 a gallon, no tax) | North Dakota PSC, Policy Memorandum 16, 2026 costs |
| Driver with benefits | 74.58 an hour | Same |
| Tyre 27.00 R49, six for each truck | 14,299 | Same |
| New Cat 777, and its worth after 20,000 h | 1,905,000 and 1,100,000 | Same |
| Interest and insurance | 9.5% a year | Same |
| Tyre life | 5,500 to 9,000 h | A supplier's projection for a TR100, and one mine's target for HD785-7 trucks. Neither is a Cat 777 |
| Repairs, oil and wear parts | 21 to 48 an hour | **Assumed.** Worked out by us, see below |
| One shovel | 480 an hour | **Assumed.** The memo's Cat 993 wheel loader as a stand-in. No price was found for the Cat 6020 |

- The repair range is what is left of the memo's $289.35 an hour for a 777 after its 15% profit and overhead, owning,
  driver, 5% sales tax (assumed), fuel and tyres. Fuel is Cat's medium use for the 777-07 and the 777G. A test repeats
  this sum. The memo discounts its repair rates by 45%, so real repairs may cost more.
- Middle values (tyre life 7,250 h, repairs $34) are our own choice.

**How it works**
- Drivers, owning and shovels cost money for the whole shift, waiting too. Tyres and repairs only while trucks work.
  Owning also counts trucks that are broken down.
- The search tries several numbers of trucks. For each, it plays the 3 most promising splits on 4 practice shifts. The
  fleets shown are then scored on 10 other shifts.
- Every fleet must dig nearly the same mix of ore and waste, or the search would only dig the nearest rock.

**Measured (Bingham Canyon, 8 hours, 10 trucks at each of 3 shovels)**
- $3.33 for each tonne moved (3.08 to 3.60), and $4.74 for each tonne of ore.
- Parts: fuel 0.84, drivers 0.78, owning 0.73, shovels 0.50, repairs 0.35, tyres 0.12.
- Cheapest: 20 trucks (12, 1 and 7) at $3.20. But 19 to 27 trucks are within 1%, so there is no sharp best number.
- To move 20,000 t: 25 trucks at $3.21. No fleet tried moved more than about 35,500 t.
- Closing Shovel south low is cheaper: 12 and 7 trucks at the other two cost $2.96. HARP does not close shovels by
  itself, but gives a hint when one gets a single truck.
- Dispatch cost $3.35 against $3.20 for the best fixed split, with 20 trucks.

| Shovel's cost an hour | Cheapest number of trucks |
|---|---|
| 0 | 9 |
| 240 | 20 |
| 480 (normal) | 20 |
| 960 | 43 |

So the answer leans on the one price that is only a stand-in.

**Problem found: HARP's fuel use may be too high**
- In this shift HARP uses 109 L an hour for each truck (97 to 121). Cat's table, from trucks in use in North America,
  gives the 777-07 45 to 73 L an hour, and the 777G 67 to 110.
- These hauls are long loaded climbs, which explains part of it. It is not known how much.
- Nothing was tuned to fit. With fuel at Cat's medium 59 L an hour, the cost would be $2.94 in place of $3.33, and the
  cheapest fleet 23 trucks in place of 20.

**Known limits**
- Haulage only. No crusher, blasting, road care, other machines, staff or profit. Not the cost of mining.
- The prices are for reclamation work in North Dakota, not for Bingham Canyon.
- The search leaves out dispatch, rockfalls and blasts. It took about 30 to 50 s here, and may be slower on a free server.
- None of this has been checked against a real mine.

**Checks:** owning and a whole shift by hand. With one shovel, the search agrees with trying every number of trucks. A
dearer shovel never gives fewer trucks. In the browser: prices, the search with and without a target, "Use these trucks",
the dispatch table, the example map, and a phone-sized screen.

**Files:** added `harp/cost.py`, `harp/cheapest.py`, `harp/data/cost.json`, `tests/test_cost.py`, `web/src/CostPanel.tsx`.
Changed `harp/fair.py`, `harp/cli.py`, `api/main.py`, `README.md`, `tests/test_api.py`, `tests/test_cli.py`, and in
`web/src`: `App.tsx`, `FleetPanel.tsx`, `api.ts`, `fleet.ts`, `fleet.test.ts`, `styles.css`.

**Commands and results:** `python -m pytest -q`: 833 passed, 1 expected failure (road 2). `npm test`: 187 passed.
`npm run build`: succeeded.

**Next:** check the fuel use, then the AI dispatch experiment.

## 2026-12-31: Task 33, checking the fuel, and a correction to Task 32

**Task:** find out why HARP's fuel is above Caterpillar's figures, then act on the owner's choice.

**Correction to Task 32.** The rows of Caterpillar's fuel table were read wrongly, because the text copy mixes them up.
Read in the right order, in US gallons an hour (low, medium, high):

| Truck | Correct | Written in Task 32 |
|---|---|---|
| 777-07 | only a medium: 13.13 | 12 to 19.27 |
| 777G | 12, 15.63, 19.27 (45 to 73 L) | 17.65 to 28.95 (67 to 110 L) |
| 785-08 | 17.65, 23.3, 28.95 | |

- The idle figure from Task 12 used the right row and stays.
- Repairs were worked out from the wrong rows. They are **42 to 55 dollars an hour, middle 49**, not 21 to 48. The test
  repeated the same wrong inputs, so it could not catch this.
- So the costs in Task 32 are out of date. The new ones are below.

**Why is the fuel high?** Each cause was tested by itself on the three hauls, without queues:

| Cause | Result |
|---|---|
| Waiting time | Not the cause. HARP's trucks idle about 26% of the time, Caterpillar's medium is 30% |
| Steep roads | A part. At 30% idling HARP gives about 103 L an hour here, but also 90 on a flat 2 km haul |
| Fuel for each unit of engine work | The general diesel range was about 7% above Caterpillar's figures for this family of engine |
| Driving pace | A 30 km/h limit cuts litres an hour by 12%, but litres a tonne by only 3% |
| Uneven height data | Smoothing the heights over 50 to 100 m either way cuts litres a tonne by 4 to 7%. Real dips cannot be told from noise |

**The steep roads are not the main reason, and much of the gap is not explained.** The table does not give the roads,
loads or speeds behind its averages. Three studies with measured fuel could not be opened.

**Options:** A: leave it. B: Caterpillar's engine data. C: scale to Caterpillar's average. D: slower drivers. E: a box for
a mine's own litres. **Owner's choice: B and E, the repairs fix, and a red note.** C would hide the gap. D has no source.

**What was done**
- Engine: 0.217 to 0.230 kg/kWh (was 0.213 to 0.268), with Caterpillar's fuel density of 0.8389 kg/L (was 0.8318). From a C32 marine
  generator: 199.9 to 211.4 g/kWh at 40 to 100% load, times 765 / 704, because HARP uses net power and the engine burns
  fuel for its gross power. It is not a test of the truck's C32B engine.
- The low to high range is now narrower, but the real doubt is not. The red note says so.
- `--fuel LITRES` in the command, and a box on the website: measured litres for each hour a truck works, waiting included.
  It is used for the whole shift on any road. Routes keep HARP's estimate.
- A red note, when HARP's own estimate is above Caterpillar's high figure for the 777G.

**Measured (Bingham Canyon, 8 hours, 10 trucks at each of 3 shovels)**

| | Before | Now |
|---|---|---|
| Fuel for each truck | 109 L an hour | 101 L an hour |
| For each tonne moved | $3.33 (3.08 to 3.60) | $3.42 (3.30 to 3.54) |
| For each tonne of ore | $4.74 | $4.87 |
| Cheapest fleet | 20 trucks, $3.20 | 20 trucks, $3.28. 19 to 27 are within 1% |
| Cheapest that moves 20,000 t | 25 trucks | 25 trucks |
| Without Shovel south low, 12 and 7 trucks | $2.96 | $3.05 |

With 60 L an hour typed in, the shift costs $3.10 a tonne. The table in Task 32 on the shovel's cost was not run again.

**Known limits:** a typed figure does not change with slope or waiting, so with it, fleets that wait more look dearer
in fuel than they are. The repairs price still depends on Caterpillar's average fuel, not HARP's.

**Files:** changed `harp/data/cat_777.json`, `harp/data/cost.json`, `harp/fuel.py`, `harp/truck.py`, `harp/fleet.py`,
`harp/cli.py`, `api/main.py`, `README.md`, `tests/test_fuel.py`, `tests/test_api.py`, `tests/test_cli.py`, and in `web/src`: `App.tsx`,
`CostPanel.tsx`, `FleetPanel.tsx`, `api.ts`, `fleet.ts`, `fleet.test.ts`.

**Commands and results:** `python -m pytest -q`: 835 passed, 1 expected failure (road 2). `npm test`: 188 passed.
`npm run build`: succeeded.

**Sources:** https://wheelercat.com/wp-content/uploads/2023/01/Cat-Performance-Handbook-from-VST-fuel-consumption-2022-12-09T21-20-09.pdf
and https://s7d2.scene7.com/is/content/Caterpillar/CM20210223-ddcab-de6e4

**Next:** options for the AI dispatch experiment.

## 2026-12-31: Task 34, height and speed chart

**Direction first: is machine learning needed?** No. HARP's answers come from physics, shortest-path search and
simulation. The AI dispatch experiment planned in Task 33 is dropped: fixed trucks already move 92 to 94% of the
tonnes that would be possible with no waiting, so there is little left for it to win.

| Option | For | Against |
|---|---|---|
| Safety assistant over US accident reports and haul road rules | Real public data, a real need for text search | Report counts are not a risk figure. Licences of the rulebooks not checked |
| Rock size from a photo | Real input to HARP | Data not checked. Rock size to bucket fill needs an assumption |
| Assistant that runs HARP from plain questions | Useful for planners | Simple questions do not need it |
| No AI | Honest and quickest | Nothing to show for AI |

**Owner's choice:** no AI now. Finish HARP as a mining and software project, deploy it, and look at AI later if there is time.
Before the launch: this chart, then breakdowns. For a slow free server: measure first, then save the usual answers.

**What was done**
- A chart under the map: road height above, truck speed below, for the fastest and shortest routes.
- Pointing at it, touching it or using the arrow keys marks the spot on the map and in 3D. A table shows height,
  slope, speed and time there, or facts about the whole route.
- The server already sent every number, so the API did not change.

**Choices**
- Two charts over one distance, not one chart with two scales, which would suggest links that are not there.
- Heights are drawn taller than distances. The "i" says by how much, and the table gives the real slope, measured over 20 m.
- The two routes share a distance, not a place: after 5 km they can be on different roads. The "i" says so.

**Checks**
- Start, end and a spot at 5.05 km match the API: 1,921 m and 18 min 31 s on the fastest route, 1,956 m and 19 min 29 s
  on the shortest.
- By hand, on a small test map with a road rising 6 m in every 80 m: 7.5% and 115 m high after 200 m. The chart shows the same.
- In a browser: Bingham Canyon, a map opened from files, one route and two, 3D, hiding the chart, keys, and a phone size.

**Known limit:** in 3D the mark can be hidden behind a place name.

**Files:** new `web/src/HeightChart.tsx`, `web/src/profile.ts`, `web/src/profile.test.ts`. Changed `web/src/App.tsx`,
`web/src/MineMapView.tsx`, `web/src/MineView3D.tsx`, `web/src/styles.css`, `README.md`.

**Commands and results:** `python -m pytest -q`: 835 passed, 1 expected failure (road 2). `npm test`: 194 passed.
`npm run build`: succeeded.

**Next:** breakdowns of trucks and shovels, starting with published figures and options.

## 2026-12-31: Task 35, breakdowns of trucks and shovels

**Terms:** hours between breakdowns (MTBF) is how long a machine runs, on average, from a repair to its next breakdown.
Hours to repair (MTTR) is how long it then stands.

**Options and choices (all by the owner, all as recommended)**

| Question | Options | Choice and why |
|---|---|---|
| What breaks | Trucks, or trucks and shovels | Both. One broken shovel stops ten trucks |
| Whose hours | One Indian mine, or Caterpillar's 2005 benchmarks (repairs of 3 to 6 h) | The Indian mine: records from real use, with the longer repairs. All four numbers can be changed |
| A broken truck | Blocks the road, or pulls aside | Pulls aside. Others pass slowly. Room to pull aside is assumed |
| Trucks of a broken shovel | Wait, leave at once, or leave after a while | A supervisor sends them away after 30 minutes (assumed, can be changed) |

**Figures:** four 100 t trucks and one 12 m3 shovel, one year.
Trucks together: 83 h between breakdowns, 22.5 h to repair. Shovel: 43.7 h and 4.7 h. For each machine, breakdowns times
(running + repair) should give 8,760 h, a year. It does for four of the five. The first truck gives 8,447 h.

**What was done**
- `harp/breakdown.py`. Off by default, so earlier results stay the same.
- Every plan meets the same shovel breakdowns, and each truck has its own random numbers, so plans can be compared.
- A truck finishes the road it is on, pulls aside at the junction or stop, and later drives on with its load.
- A shovel finishes the truck it is loading. Its queue waits, and then leaves for the shovel with the fewest trucks for
  what it can load. Fixed trucks go home after the repair. With dispatch, trucks that tip skip a broken shovel at once.
- A broken truck burns no fuel and costs no tyres or repairs per hour. Its driver and its price are still paid.
- In the command, the API and the website: notes, control room, a red cross on the map, and a label in 3D.

**Availability is not counted twice.** The availability box means trucks that are broken when the shift starts.
Breakdowns come on top, during the shift.

**Measured (Bingham Canyon, 8 hours, 10 trucks at each of 3 shovels, 30 random shifts)**

| | Tonnes | A tonne |
|---|---|---|
| No breakdowns | 23,081 | $3.42 |
| Breakdowns | 21,507 (8 in 10 shifts: 19,292 to 22,806) | $3.60 |
| Breakdowns, and 79% availability at the start (7 of 10 trucks) | 15,459 | $4.07 |

On average 2.7 trucks and 0.6 shovels broke in a shift. 79% is the study's own share: 83 / (83 + 22.5).

**Dispatch against fixed trucks, again (100 other shifts, best split 12/7/11)**

| | Best fixed split | Dispatch, loads soonest | Difference |
|---|---|---|---|
| No breakdowns | 23,635 t | 23,303 t | -1.4% (give or take 0.1) |
| Breakdowns | 22,162 t | 21,745 t | -1.9% (0.5) |
| Breakdowns, supervisor waits 24 h | 21,667 t | 21,652 t | -0.1% (0.6), no real difference |

Dispatch still loses. Its gain in breakdowns is leaving a broken shovel, and a supervisor already does that. The two other rules did
worse. Dispatch was held to the best split's average mix of ore and waste.

**Checks**
- By hand: one shovel broken from 1 h to 2 h, and one truck broken for 30 minutes.
- Over 3,000 made-up days, the share of time a shovel is broken matches the formula within 3%.
- No truck is lost, a shovel loads one truck at a time and none while broken, and truck time adds up.
- Machines that almost never break give the same tonnes as breakdowns switched off.
- In a browser: Bingham Canyon on a wide screen, 3D and a phone. A map from files was tried through the API only.

**Problems and fixes**
- Whole routes were one piece of road, so a truck could only stop at the ends. With breakdowns, each road is its own piece.
- The fuel rate divided by hours that broken trucks did not work. It now leaves them out.

**Assumed:** using a 100 t truck's and a 12 m3 shovel's hours here, how much repair times differ (exponential curve), 30
minutes, 20 seconds to pass a broken truck, room to pull aside, and using the study's clock hours as shift hours.

**Known limits:** no crusher breakdowns, no planned servicing. All shovels work at the start. Not with a blast or
rockfalls yet. The cheapest-fleet search leaves breakdowns out. A shift now takes about 12 s here instead of 7 s, and the comparison about 65 s.
Speed is part of the next task.

**Files:** new `harp/breakdown.py`, `harp/data/breakdown.json`, `tests/test_breakdown.py`. Changed `harp/fleet.py`, `harp/traffic.py`,
`harp/dispatch.py`, `harp/rockfall.py`, `harp/fair.py`, `harp/cheapest.py`, `harp/cost.py`, `harp/cli.py`, `api/main.py`, `README.md`,
`tests/test_dispatch.py`, `tests/test_api.py`, `tests/test_cli.py`, and in `web/src`: `App.tsx`, `ControlRoom.tsx`, `CostPanel.tsx`,
`FleetPanel.tsx`, `Player.tsx`, `api.ts`, `fleet.ts`, `playback.ts`, `trucks2d.ts`, `trucks3d.ts`, `styles.css`, `fleet.test.ts`,
`playback.test.ts`.

**Commands and results:** `python -m pytest -q`: 855 passed, 1 expected failure (road 2). `npm test`: 198 passed.
`npm run build`: succeeded.

**Sources:** https://www.iieta.org/journals/mmep/paper/10.18280/mmep.050414 and, compared but not used, Caterpillar's performance
metrics of 2005, in a copy at https://pdfcoffee.com/cat-performance-metrics-for-mobile-mining-equipment-version-11pdf-pdf-free.html

**Next:** a trial deployment, with speed measured on the real server.

## 2026-12-31: Task 36, part 1: hosting settings

**What was done:** settings for Render (planning server) and Vercel (website), the steps in `docs/DEPLOY.md`, and a speed test
for the real server. Nothing is online yet. The owner creates the accounts and deploys.

**Choices, each changeable before deploying**

| Setting | Choice | Why |
|---|---|---|
| Region of the server | Singapore | Nearest of Render's five to India. It cannot be changed later |
| When the server is replaced | Only after the tests on GitHub pass, and only if its files changed | A broken push does not reach visitors |
| Package versions | Fixed in `api/constraints.txt` | A new release of a package cannot break the server by itself |
| Python and Node | 3.12 and 24, as tested | Render's own default is now 3.14, Vercel's is 26 |

**Problems and fixes**
- An address copied with a "/" at the end would have blocked the website. Both sides now drop it.
- Forgetting the server's address on Vercel would have given a website that fails when opened. Now the build stops and says why.
- The health check waited in the same line as heavy work. It no longer does.
- The README still said nothing breaks down during a shift. Corrected.

**Measured here, not on Render:** the server was built as Render will build it, then held to a tenth of one processor of this laptop, which is
what Render's free plan gives. Render's processor may be slower or faster.

| Question | Seconds |
|---|---|
| Starting | 8 |
| First route | 9 |
| First shift, no random differences | 30 |
| Shift, 30 random | 51 |
| Same shift again | 7 |
| Shift with breakdowns | 157 |
| 4 shifts asked at once | 3 answers after about 206, 1 told the server is busy |

- Memory: 129 MB at most, of the 512 MB allowed.
- With 4 shifts at once, 8 of 25 health checks took over 5 s. Render counts that as a failure and restarts a server that fails for 60 s.
- The two long searches were not timed this way. The comparison takes 65 s here at full speed, so expect 10 minutes or more.

**Conclusion:** the free server will be too slow for changed shifts as it is. The fixes come after measuring the real one.

**Files:** new `render.yaml`, `.python-version`, `api/constraints.txt`, `web/vercel.json`, `docs/DEPLOY.md`, `tools/speed_test.py`. Changed
`api/main.py`, `web/vite.config.ts`, `web/package.json`, `web/package-lock.json`, `web/src/api.ts`, `README.md`.

**Commands and results:** `python -m pytest -q`: 855 passed, 1 expected failure (road 2). `npm test`: 198 passed.
`npm run build`: succeeded.

**Sources:** https://render.com/docs/blueprint-spec, https://render.com/docs/free, https://render.com/docs/health-checks,
https://render.com/docs/outbound-bandwidth, https://vercel.com/docs/git, https://vercel.com/docs/monorepos

**Next:** the owner deploys `build` as a trial, then the real speeds are measured.

## 2027-01-02: Task 36, part 2: the real server, and the speed fixes

**Done before this task:** the owner deployed `build` on Render (Singapore, free) and Vercel.
Website: https://harp-two.vercel.app. Server: https://harp-api.onrender.com.

**Measured on the real server (2026-12-31), before any fix**

| Question | Time |
|---|---|
| Waking up | 35 s |
| First route after waking | 12 s |
| First shift after waking | 41 s |
| Shift, 30 random, awake | 29 to 31 s |
| Shift with breakdowns | 90 s |
| Dispatch comparison | 3 min 42 s |
| Cheapest fleet | 4 min 20 s |
| 4 shifts asked at once | about 2 min 25 s each |
| A shift after 3 abandoned questions | 2 min 24 s |

The website worked (route, shift, 3D with the photo, the small example map), with no script errors seen. For a route, a planned shift,
5 random shifts and 3 breakdown shifts, the server's answers were identical to this computer's. Render's memory use is not yet read.

**Options and choices**

| Question | Options | Chosen |
|---|---|---|
| Where the usual answers are kept | In the website; on the server | Website: they show while the server still sleeps |
| Random shifts for a changed setup online | 10 and say so; keep 30; pay for a bigger server | 10. The average is less certain |
| The two long searches | Keep and save the usual answer; background job with progress; switch off online | Keep and save |

**What was done**
- The website brings the map and the answers for the usual setup: route, shift (typical, lowest, highest, dispatched), comparison, cheapest fleet.
- While the server wakes, the website asks again instead of failing.
- The server plays one shift or search at a time, in order. A question whose asker has gone is dropped, also half way through.
  Waiting is cut off after 200 s (a choice), because a browser gives up after about 5 minutes.
- A test recomputes every saved answer and fails when one is out of date.

**Files:** new `web/src/usual.ts`, `web/src/usual.test.ts`, `web/src/usual/`, `tools/save_usual.py`, `tests/test_usual.py`, `tests/test_line.py`.
Changed `api/main.py`, `harp/fleet.py`, `harp/data/variation.json`, `web/src/api.ts`, `fleet.ts`, `fleet.test.ts`, `FleetPanel.tsx`,
`CostPanel.tsx`, `docs/DEPLOY.md`.

**Commands and results:** `python -m pytest -q`: 867 passed, 1 expected failure (road 2). `npm test`: 201 passed. `npm run build`: succeeded.
On a local server, after 3 abandoned shifts the next took 4 s, and 4 at once were answered one after another. In a browser, with the
server off, the map, route and shift showed; a changed shift waited for the server to start and was then answered.

**Not yet verified:** whether Render passes on that a visitor has gone. Without that, abandoned questions would still be played. The real
times after these fixes are also not measured.

**Limits:** one long search holds up everyone behind it. A search that takes more than about 5 minutes would be given up by the browser.

## 2027-01-02: Task 37, launch tidy-up

**Done:** a short README with the live link, a screenshot, measured results and known limits. The long command guide is now
`docs/GUIDE.md`. Added `docs/CREDITS.md`, the licence texts of the website's libraries, a page icon, a link preview, and a credit
for the aerial photo in the 3D view (also shown now on an edited copy of Bingham Canyon).

**Licence check**
- USGS: its data is public domain, and it asks to be credited: https://www.usgs.gov/faqs/are-usgs-reportspublications-copyrighted
- USDA Farm Service Agency: most of its information is public domain, credit requested, exceptions are labelled:
  https://www.fsa.usda.gov/help/policies-and-links
- OpenStreetMap: credit, and share the data under ODbL: https://www.openstreetmap.org/copyright
- **Open point:** Microsoft's Planetary Computer, where the photo was downloaded, marks its NAIP collection "proprietary":
  https://planetarycomputer.microsoft.com/api/stac/v1/collections/naip. HARP relies on the agency that made the pictures.

**Problem:** the speed-fix commit of task 36 had not reached GitHub (the push did not arrive), so the online sites still ran the
version before it. It goes up with this task's push. The real server's times after the fixes are therefore still not measured.

**Files:** `README.md`, new `docs/GUIDE.md`, `docs/CREDITS.md`, `docs/images/harp.jpg`, `web/public/`. Changed `docs/DEPLOY.md`,
`web/index.html`, `web/src/MineView3D.tsx`.

**Commands and results:** `python -m pytest -q`: 867 passed, 1 expected failure (road 2). `npm test`: 201 passed. `npm run build`: succeeded.

**Next:** push, then merge `build` into `main` and point Render and Vercel at `main`.

## 2027-01-02: Launch, and the real server after the fixes

**Done by the owner:** pushed, merged `build` into `main` (both at `b053c08`) and pointed Render and Vercel at `main`.
GitHub's tests passed. The live website shows the saved shift in under 1 s, with the photo credit, and serves the link preview picture.

**Measured on the real server, changed setups (10 random shifts)**

| Question | Time |
|---|---|
| Route | 7 s |
| Shift | 12 to 25 s |
| Shift with breakdowns | 68 s |
| A shift after 3 abandoned ones | 14 s (was 2 min 24 s) |
| 4 shifts at once | 14, 27, 40 and 53 s, health checks under 1 s |
| Dispatch comparison | 1 min 43 s |
| Cheapest fleet | **failed twice:** connection closed after 270 s with no answer |

So Render does pass on that a visitor has gone.

**Problem: the cheapest fleet fails online for changed setups.** The server stayed healthy during the search, so it was not
restarted. The likely cause is a time limit between the visitor and the server; this is an inference, as no such limit was found
in Render's documents. Fewer random shifts do not help, because most of the search is on its own practice shifts: on this
laptop 34 s with 10 and 32 s with 30. Time spent waiting in line counts against the same limit. The README now says so.

**Next:** the owner chooses how to fix it.
