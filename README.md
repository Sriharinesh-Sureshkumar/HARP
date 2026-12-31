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
Load: 83.5 t in 5 passes

shovel_east to waste_dump_north_east, loaded
  Shortest   15.49 km    48.0 min    142 L (138 to 146)
  Fastest    15.73 km    47.5 min    141 L (136 to 145)
  Fastest compared with shortest: +245 m, -32 s (-1.1%), -1.4 L
```

These are model results for a Cat 777 on Bingham Canyon's mapped roads. The shovel
positions are assumed. Fuel uses Caterpillar's figures for a generator with the same family
of engine, not a test of this truck, and HARP's litres an hour are above Caterpillar's average.

Useful options: `--driving ultra-safe`, `--close ROAD`, `--speed-limit KMH`,
`--max-grade PERCENT` and `--roads`. Run `harp route --help` for the rest.

On the website, a chart under the map shows the road's height and the truck's speed along both routes. Point at it, or
use the arrow keys, to mark that spot on the map and see its slope, speed and time.

### Rock and loading

`harp load` works out how many bucket passes fill the truck, its payload, the solid rock it carries
and the loading time. The payload changes how fast the truck climbs and how much fuel it burns.

```powershell
.venv\Scripts\harp load --fill 81
```

You can set the rock's density and swell, the bucket's size and fill, the passes, and every loading
and dumping time, here, in `harp route` and on the website. The starting values are examples, not
Bingham Canyon's: crushed stone, a Cat 6020 hydraulic shovel, and times measured on a bigger truck,
the Cat 785. Sources are in `harp/data/loading.json`.

### Simulate a shift

`harp fleet` gives each shovel its own trucks and simulates a shift with queues at the shovels and dumps.
A crusher has a limit in tonnes an hour and a hopper. When the hopper is full, trucks wait. Change it with
`--crusher crusher 2354 145` (tonnes an hour, then the tonnes the hopper holds).

```powershell
.venv\Scripts\harp fleet --haul shovel_east crusher 12 --haul shovel_south_low crusher 18 --availability 85
```

It shows tonnes, solid rock, fuel, waiting time and the match factor (above 1, trucks queue for the
shovel; below 1, the shovel waits for trucks). It also tries other numbers of trucks, to show where
adding more stops helping. On the website, choose **A shift**.

The website also plays the shift on the flat map and in 3D, at up to 300 times real speed. Click a truck
to follow it and see its speed and load. Each truck can have its own name and colour, kept in your
browser. The space between queued trucks is only for drawing.

In 3D a shovel fills each truck, one bucket for each pass of the simulation. Drills, dozers, a grader and
a water truck also work around the mine. They are only for show, change no result, and can be switched off.

At the crusher, trucks tip into the hopper and a belt carries crushed rock to a stockpile and a processing
plant: grinding mills, flotation tanks, a thickener and filters. The product leaves through a tunnel, by belt
or, on your own maps, by road trucks. The crusher runs only while the simulated hopper holds rock. The rest is
a drawing: Bingham Canyon's real plant is not beside its crusher. On waste dumps, dozers push the tipped rock
over the edge. A dragline can be shown on your own maps.

A shift can have a planned blast. Its area closes before the blast and opens after it, and trucks wait at the
shovel or dump until they can stay clear:

```powershell
.venv\Scripts\harp fleet --haul shovel_east crusher 10 --blast shovel_east 240
```

The normal clearance is 500 m, from a circular of India's mine safety regulator (DGMS). Closing 30 minutes before
and opening 30 minutes after are assumed. This is not a blast design: never use it to choose a safe distance.

No two trips take the same time, so HARP plays 30 random shifts and shows their average and the range that 8 in 10
fell in. The smallest, average and largest times come from Cat 785 trucks at a coal mine
([Enkhchuluun and others, 2023](https://www.scirp.org/pdf/ijg_2023081610254581.pdf)). Using them for a Cat 777, and how
much each bucket differs, are assumed. A random drive is never faster than the planned safe one. `--seed 2` gives other
shifts and `--shifts 0` gives planned times only.

Trucks do not overtake. Each one keeps the distance it needs to stop, with the driver's reaction time, plus one place
in a queue. At a junction the first truck to arrive goes first. `--no-traffic` lets trucks pass each other freely, to
show what traffic costs.

A shift can also have pretend rockfalls. On the website, press **Drop rock now** and click a road, or switch on
random ones. The rock falls at the time shown, the rest of that shift stays the same, and a note says what each truck
does. In the terminal:

```powershell
.venv\Scripts\harp fleet --haul shovel_south_low crusher 10 --rockfall r64 240 --rockfalls 1
```

Rock closes the whole road until it is cleared. At each junction a truck takes another way or waits, whichever is
quicker. A truck already on the road stops at a safe distance and waits. How often rock falls, and the 60 minutes to
clear it, are assumed. On Bingham Canyon random rock is likelier below steep ground, from USGS heights. This is a "what
if" tool. It does not predict real rockfalls. A shift can have a blast or rockfalls, but not both.

With `--dispatch`, a truck does not keep one shovel. When it has tipped, it is told its next one:

```powershell
.venv\Scripts\harp fleet --haul shovel_east crusher 10 --haul shovel_south_low crusher 10 --haul shovel_south_high waste_dump_north_east 10 --dispatch --compare
```

If ore or waste is behind its target by more than 2 truckloads (assumed), only shovels that dig it count. Then the truck
goes where loading can start soonest. `--dispatch queue` and `--dispatch idle` are two other rules. The dispatcher knows
only average times, not how long the next load will really take.

`--compare` sets dispatch against the best fixed split of the same trucks, on shifts that neither has seen. **Dispatch
did not win in any setup tried on Bingham Canyon's mapped roads.** With 30 trucks it moved 1.3% less than the best split (12, 7 and
11 trucks). It did rescue a badly chosen split. Dispatch cannot be used with a blast yet.

With `--breakdowns`, trucks and shovels also break down during the shift:

```powershell
.venv\Scripts\harp fleet --haul shovel_east crusher 10 --haul shovel_south_low crusher 10 --haul shovel_south_high waste_dump_north_east 10 --breakdowns
```

The usual hours come from one year of records at an open-pit coal mine in India
([Harish Kumar and others, 2018](https://www.iieta.org/journals/mmep/paper/10.18280/mmep.050414)). A truck runs 83 hours on
average and takes 22.5 to repair, a shovel 43.7 and 4.7. Using them for a Cat 777 is assumed. A broken truck pulls aside at the
next junction or stop. After 30 minutes (assumed), a supervisor sends the trucks of a broken shovel to one that works.
Every machine works at the start, so use `--availability` too, for trucks that are already broken. Breakdowns cannot be
used with a blast or rockfalls yet. With breakdowns, dispatch moved 1.9% less than the best fixed split.

On the website, **Control room** shows every truck, the queues, ore against waste, and what just happened.

Each shift also has a **haulage cost** in US dollars for each tonne: fuel, drivers, tyres, repairs, owning the trucks, and
the shovels. It leaves out the crusher, blasting, roads and staff, so it is not the cost of mining. To look for the
cheapest number of trucks, or the cheapest fleet that moves a target:

```powershell
.venv\Scripts\harp fleet --haul shovel_east crusher 10 --haul shovel_south_low crusher 10 --haul shovel_south_high waste_dump_north_east 10 --cheapest --target 20000
```

Most prices are from a [2026 memo of the North Dakota Public Service Commission](https://www.psc.nd.gov/sites/default/files/documents/jurisdiction/coal_mining/policy_memoranda/Pmemo16_var_cost_update_pkg_10-19-26.pdf)
that prices a Cat 777. They are not Bingham Canyon's own. **Repairs and the shovel's cost are assumed**, and the shovel's cost
changes the cheapest number of trucks a lot. **Fuel may be too high**: HARP estimates about 100 L an hour for each truck here, and Caterpillar saw 45 to 73 for a
Cat 777G in use. If you have measured it, use `--fuel LITRES`. Every price can be changed (`--price driver_per_h 60`). All of them, with
their sources, are in `harp/data/cost.json`.

It is simplified: a queue at a shovel or dump does not block the road, trucks going opposite ways never wait for each
other, speeding up again costs no extra fuel, and nothing breaks down in the middle of a shift. Real shifts differ more
than the range shown.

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
