# Give HARP your own map

The files here describe a small **made-up** mine. Copy them and change the rows.

On the website, choose "Open your own map" and pick both files together.

Or check a map in the terminal:

```powershell
.venv\Scripts\python -m harp.checker examples\small_mine_roads.csv examples\small_mine_places.csv
```

## Roads file

One row for each point along a road, in driving order.

| Column | Needed? | Meaning |
|---|---|---|
| `road` | yes | Road name. Rows with the same name make one road |
| `x`, `y` | yes | Position in metres (not latitude and longitude) |
| `height` | yes | Height in metres |
| `one_way` | no | `yes` or `no`. `yes` means first row to last row only |
| `surface` | no | `A` to `H` from `harp/data/surfaces.json`. Blank means `B` |
| `speed_limit` | no | km/h. Blank means the site limit, 50 km/h unless changed |
| `width` | no | Width of the driving surface in metres, 3 to 100. Blank means 13.4 m for one way and 23.4 m for two ways, a rule for a Cat 777. It does not change travel times |
| `blocked` | no | Any text blocks the road and is kept as the reason |

The optional columns only need filling in once for each road.

**Joining roads:** two roads join where both have a row at the same x and y. If one
road ends in the middle of another, the other road needs a row there too. Roads that
pass at different heights, like a bridge, do not join.

## Places file

| Column | Needed? | Meaning |
|---|---|---|
| `place` | yes | A different name for each place |
| `kind` | yes | `shovel`, `crusher`, `dump`, `parking` or `other` |
| `x`, `y` | yes | HARP moves it to the closest open road, up to 50 m away |
| `note` | no | Anything useful |

## Not checked yet

HARP does not notice two roads that cross on the drawing without a shared point.
