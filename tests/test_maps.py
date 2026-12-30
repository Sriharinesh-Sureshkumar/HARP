"""Any valid map must load, and any broken one must be explained, not crash."""

import copy
import json
import math
import random
from pathlib import Path

import pytest

from harp.checker import check, main
from harp.compare import compare, prepare
from harp.loader import load_bingham, load_map, read_files, read_harp, to_harp
from harp.network import MapError
from harp.truck import load_truck
from harp.width import least_width, road_width

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"
ROADS_CSV = EXAMPLES / "small_mine_roads.csv"
PLACES_CSV = EXAMPLES / "small_mine_places.csv"


def csv_map(folder, rows, places=None, header="road,x,y,height,one_way,surface,blocked"):
    roads = folder / "roads.csv"
    roads.write_text("\n".join([header, *rows]), encoding="utf-8")
    if places is None:
        return load_map(roads)
    file = folder / "places.csv"
    file.write_text("\n".join(["place,kind,x,y", *places]), encoding="utf-8")
    return load_map(roads, file)


def square():
    """A small valid HARP file to break in different ways."""
    return {
        "junctions": {"a": {"x": 0, "y": 0, "height": 0}, "b": {"x": 50, "y": 0, "height": 2}},
        "roads": [{"id": "r", "from": "a", "to": "b", "points": [[0, 0, 0], [50, 0, 2]]}],
        "places": [{"id": "s", "kind": "shovel", "junction": "a"}],
    }


# ---------- good maps ----------

def test_bingham_loads_without_warnings():
    network = load_bingham()
    assert len(network.roads) == 209
    assert check(network) == []


def test_example_mine_joins_up_and_places_split_roads():
    network = load_map(ROADS_CSV, PLACES_CSV)
    assert check(network) == []
    crusher = network.junctions[network.places["crusher"].junction]
    assert crusher == (520, 0, 130)  # moved 5 m onto the road
    # Splitting must not change the total length: 5 roads, worked out by hand.
    ramp = 5 * math.hypot(80, 6)
    flat = 160
    long_way = math.hypot(80, 3) + 3 * math.hypot(80, 4) + math.hypot(80, 3)
    loop = 2 * math.hypot(80, 4) + math.dist((480, -80, 138), (400, 0, 130))
    track = 2 * math.hypot(80, 20)
    assert sum(r.length for r in network.roads.values()) == pytest.approx(ramp + flat + long_way + loop + track)


def test_bridge_does_not_join_the_road_below(tmp_path):
    network = csv_map(tmp_path, ["low,0,0,0", "low,50,0,0", "low,100,0,0", "high,50,-50,20", "high,50,0,20", "high,50,50,20"])
    assert len(network.roads) == 2
    assert len(network.junctions) == 4


def test_excel_style_file_loads(tmp_path):
    file = tmp_path / "roads.csv"
    file.write_bytes(b"\xef\xbb\xbfRoad,X,Y,Height\r\nr,0,0,1\r\nr,50,0,2\r\n,,,\r\n")
    assert len(load_map(file).roads) == 1


@pytest.mark.parametrize("seed", range(20))
def test_random_maps_match_a_simple_independent_answer(tmp_path, seed):
    """Random grid towns with random one-way roads, blocks and positions."""
    rng = random.Random(seed)
    size = rng.randint(3, 8)
    height = {(i, j): rng.uniform(0, 5) for i in range(size) for j in range(size)}
    rows, exits, corners = [], {}, set()
    for (i, j) in height:
        for other in ((i + 1, j), (i, j + 1)):
            if other not in height or rng.random() < 0.3:
                continue
            ends = [(i, j), other]
            rng.shuffle(ends)
            one_way, blocked = rng.random() < 0.4, rng.random() < 0.15
            for n, c in enumerate(ends):
                tail = f"{'yes' if one_way else 'no'},B,{'closed' if blocked else ''}" if n == 0 else ",,"
                rows.append(f"r{i}-{j}-{other[0]}-{other[1]},{c[0] * 90},{c[1] * 90},{height[c]},{tail}")
            corners.update(ends)
            if not blocked:
                exits.setdefault(ends[0], set()).add(ends[1])
                if not one_way:
                    exits.setdefault(ends[1], set()).add(ends[0])
    network = csv_map(tmp_path, rows)
    assert len(network.junctions) == len(corners)
    corner = {id: (round(x / 90), round(y / 90)) for id, (x, y, _) in network.junctions.items()}
    for start in network.junctions:
        # Independent answer: keep adding neighbours until nothing changes.
        expected = {corner[start]}
        while True:
            more = expected.union(*(exits.get(c, set()) for c in expected))
            if more == expected:
                break
            expected = more
        assert {corner[j] for j in network.reachable(start)} == expected


def test_places_can_go_anywhere_on_bingham():
    rng = random.Random(1)
    network = load_bingham()
    before = sum(r.length for r in network.roads.values())
    open_roads = [r for r in network.roads.values() if not r.blocked]
    for n in range(200):
        a, b = rng.choice(list(zip(*(lambda p: (p, p[1:]))(rng.choice(open_roads).points))))
        t = rng.random()
        x, y = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
        place = network.add_place(f"place {n}", "other", x, y)
        assert math.dist(network.junctions[place.junction][:2], (x, y)) <= 0.51
    assert sum(r.length for r in network.roads.values()) == pytest.approx(before)
    for road in network.roads.values():
        assert math.dist(road.points[0][:2], network.junctions[road.start][:2]) <= 0.5
        assert math.dist(road.points[-1][:2], network.junctions[road.end][:2]) <= 0.5


# ---------- impossible trips ----------

@pytest.mark.parametrize("road, reason", [
    ({"one_way": True}, "one-way roads prevent it"),
    ({"blocked": "rockfall"}, "a blocked road prevents it"),
    ({"one_way": True, "blocked": "rockfall"}, "blocked and one-way roads together prevent it"),
])
def test_impossible_trips_are_explained(road, reason):
    data = square()
    data["roads"][0].update(road)
    assert read_harp(data).why_no_route("b", "a") == reason


def test_separate_roads_are_explained(tmp_path):
    network = csv_map(tmp_path, ["p,0,0,0", "p,50,0,0", "q,0,90,0", "q,50,90,0"], ["s,shovel,0,0", "c,crusher,0,90"])
    assert "No route from 's' to 'c': no roads connect them." in check(network)


# ---------- warnings ----------

def test_warnings_for_suspicious_maps(tmp_path):
    network = csv_map(tmp_path, ["steep,0,0,0", "steep,50,0,20", "far,0,50,0", "far,300,50,0", "short,50,6,20", "short,90,6,20"])
    text = "\n".join(check(network))
    assert "'steep' has a 40% gradient" in text
    assert "'far' has points 300 m apart" in text
    assert "'short' stops 6.0 m from road 'steep'" in text
    assert "needs at least one shovel" in text


# ---------- broken maps ----------

@pytest.mark.parametrize("rows, message", [
    (["r,0,0,1"], "needs at least two different points"),
    (["r,0,0,1", "r,50,0,"], "line 3: x, y and height must all be numbers"),
    (["r,0,0,1", "r,50,0,nan"], "must all be numbers"),
    (["r,0,0,1,,Z", "r,50,0,1"], "unknown surface 'Z'"),
    (["r,0,0,1,maybe", "r,50,0,1"], "one_way must be yes or no"),
    (["r,0,0,1", "r,50,0,1", "q,50,0,9", "q,90,0,9"], "heights differ by 8.0 m"),
    (["r,-112.15,40.52,1900", "r,-112.14,40.53,1950"], "not degrees"),
    ([], "no roads"),
])
def test_broken_csv_is_explained(tmp_path, rows, message):
    with pytest.raises(MapError, match=message):
        csv_map(tmp_path, rows)


def test_missing_column_is_explained(tmp_path):
    with pytest.raises(MapError, match="missing the column: height"):
        csv_map(tmp_path, ["r,0,0"], header="road,x,y")


def test_all_problems_are_listed_at_once(tmp_path):
    with pytest.raises(MapError) as error:
        csv_map(tmp_path, ["r,0,0,1,,Z", "r,50,0,x", "q,0,0,1"])
    # The bad number, the unknown surface, and two roads left with one point each.
    assert len(error.value.problems) == 4


def test_one_bad_row_does_not_cause_a_misleading_message(tmp_path):
    with pytest.raises(MapError) as error:
        csv_map(tmp_path, ["r,0,0,1", "r,50,0,abc"])
    assert "degrees" not in str(error.value)


def test_place_far_from_any_road_is_refused(tmp_path):
    with pytest.raises(MapError, match="closest open road is 400 m away"):
        csv_map(tmp_path, ["r,0,0,1", "r,50,0,1"], ["s,shovel,0,400"])


def test_random_damage_to_a_harp_file_never_crashes():
    """Replace one random value with rubbish, 3,000 times."""
    rng = random.Random(3)
    rubbish = [None, "", "abc", -1, 1e999, True, [], {}, [None], float("nan"), 10**400]
    refused = 0
    for _ in range(3000):
        data = copy.deepcopy(square())
        spots, stack = [], [data]
        while stack:
            box = stack.pop()
            for key in (box if isinstance(box, dict) else range(len(box))):
                spots.append((box, key))
                if isinstance(box[key], (dict, list)):
                    stack.append(box[key])
        box, key = rng.choice(spots)
        box[key] = rng.choice(rubbish)
        try:
            check(read_harp(data))
        except MapError as error:
            refused += 1
            assert error.problems
    assert refused > 1000


# ---------- the command ----------

def test_checker_command(tmp_path, capsys):
    assert main([str(ROADS_CSV), str(PLACES_CSV)]) == 0
    assert "Warnings: 0" in capsys.readouterr().out
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"roads": []}), encoding="utf-8")
    assert main([str(bad)]) == 1
    assert main([str(tmp_path / "missing.json")]) == 1


# ---------- saving a map as a HARP file ----------

@pytest.mark.parametrize("network", [load_bingham(), load_map(ROADS_CSV, PLACES_CSV)], ids=["bingham", "example"])
def test_a_map_written_out_and_read_back_is_the_same(network):
    assert read_harp(json.loads(json.dumps(to_harp(network)))) == network


def test_a_drawn_design_is_kept_only_when_it_fits():
    corners = [{"x": 0, "y": 0, "radius": 0, "height": 0}, {"x": 25, "y": 9, "radius": 30, "height": None},
               {"x": 50, "y": 0, "radius": 0, "height": 2}]

    def design(change):
        data = square()
        data["roads"][0]["design"] = change(copy.deepcopy(corners))
        network = read_harp(data)
        assert read_harp(json.loads(json.dumps(to_harp(network)))) == network
        return network.roads["r"].design

    assert design(lambda c: c) == corners
    assert design(lambda c: c[:2]) is None  # does not end where the road ends
    assert design(lambda c: [*c[:1], {"x": 1, "y": "?", "radius": 1}, *c[2:]]) is None
    assert design(lambda c: [*c[:1], {**c[1], "radius": -5}, *c[2:]]) is None
    assert design(lambda c: [{**c[0], "height": None}, *c[1:]]) is None
    for odd in ("curvy", 5, [], [1, 2], {"a": 1}):
        assert design(lambda c: odd) is None


def test_a_long_straight_is_not_missing_data_when_it_was_designed():
    data = square()
    data["junctions"] = {"a": {"x": 0, "y": 0, "height": 0}, "b": {"x": 900, "y": 0, "height": 9}}
    data["roads"] = [{**data["roads"][0], "from": "a", "to": "b", "points": [[0, 0, 0], [900, 0, 9]]}]
    data["places"] = []
    assert any("900 m apart" in w for w in check(read_harp(data)))
    data["roads"][0]["design"] = [{"x": 0, "y": 0, "radius": 0, "height": 0}, {"x": 900, "y": 0, "radius": 0, "height": 9}]
    assert not any("apart" in w for w in check(read_harp(data)))


def test_the_width_rule_matches_the_guide():
    # The guide's own example: a 9.15 m wide truck needs a 32 m two-lane road.
    assert least_width(False) / 6.687 * 9.15 == pytest.approx(32, abs=0.1)
    assert least_width(True) == pytest.approx(13.374)
    assert least_width(False) == pytest.approx(23.4045)


def test_widths_are_kept_checked_and_warned_about():
    def load(width, one_way=False):
        data = square()
        data["roads"][0].update(width=width, one_way=one_way)
        return read_harp(data)

    def narrow(network):
        return [w for w in check(network) if "should be at least" in w]

    assert road_width(load(None).roads["r"]) == least_width(False)
    assert road_width(load(30).roads["r"]) == 30
    assert read_harp(json.loads(json.dumps(to_harp(load(18.5))))).roads["r"].width == 18.5
    assert narrow(load(None)) == narrow(load(23.4)) == narrow(load(15, one_way=True)) == []
    assert "at least 23.4 m" in narrow(load(15))[0]
    for wrong in (0, 2, 101, "wide", True):
        with pytest.raises(MapError, match="width from 3 to 100"):
            load(wrong)


def test_a_spreadsheet_can_give_widths():
    def load(width):
        rows = f"road,x,y,height,width\nr,0,0,0,{width}\nr,50,0,2,\nr,100,0,4,\nside,50,0,2,\nside,50,60,2,"
        return read_files([("roads.csv", rows)])

    network = load("28")
    assert {r.id: r.width for r in network.roads.values()} == {"r.1": 28, "r.2": 28, "side": None}
    network.add_place("shovel", "shovel", 25, 0)  # cuts the road in two
    assert [r.width for r in network.roads.values()].count(28) == 3
    with pytest.raises(MapError, match="width must be a number from 3 to 100"):
        load("1")


def test_width_does_not_change_travel_times():
    def plan(width):
        network = load_map(EXAMPLES / "small_mine_roads.csv", EXAMPLES / "small_mine_places.csv")
        for road in network.roads.values():
            road.width = width
        fastest = compare(prepare(network, load_truck(), "loaded"), "shovel 1", "crusher").fastest
        return fastest.seconds, fastest.metres

    assert plan(None) == plan(8) == plan(60)


def test_a_copy_of_bingham_still_says_which_ground_it_has():
    copy = read_harp(json.loads(json.dumps(to_harp(load_bingham()))))
    assert copy.ground == "bingham"
    assert read_harp(square()).ground == ""
