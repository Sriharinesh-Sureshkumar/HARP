"""The API, called the way the website will call it."""

import copy
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import api.main
from api.main import app
from harp.cli import main as harp_command

client = TestClient(app, raise_server_exceptions=False)
TRIP = {"start": "shovel_east", "end": "waste_dump_north_east"}
SMALL = {
    "name": "Small mine",
    "junctions": {"a": {"x": 0, "y": 0, "height": 0}, "b": {"x": 300, "y": 0, "height": 9}},
    "roads": [{"id": "only", "from": "a", "to": "b", "points": [[0, 0, 0], [150, 20, 4], [300, 0, 9]]}],
    "places": [{"id": "shovel", "kind": "shovel", "junction": "a"}, {"id": "crusher", "kind": "crusher", "junction": "b"}],
}
SMALL_TRIP = {"start": "shovel", "end": "crusher", "map": SMALL}


def small(**changes):
    data = copy.deepcopy(SMALL)
    data.update(changes)
    return data


def problems(response, status=422):
    assert response.status_code == status, response.text
    return " ".join(response.json()["problems"])


def test_health():
    assert client.get("/api/health").json()["ready"] is True


def test_map_includes_its_licence():
    data = client.get("/api/map").json()
    assert len(data["roads"]) == 209
    assert "OpenStreetMap" in str(data["licence"]) + str(data["sources"])


def test_plan_matches_the_harp_command(capsys):
    plan = client.post("/api/plan", json=TRIP).json()
    harp_command(["route", TRIP["start"], TRIP["end"]])
    printed = capsys.readouterr().out
    for name in ("shortest", "fastest"):
        route = plan[name]
        start = f"{route['metres'] / 1000:6.2f} km  {route['seconds'] / 60:6.1f} min  "
        assert start in printed
        # The answer has one decimal and the command none, so they may differ by up to 0.55 L.
        assert float(printed.split(start)[1].split(" L")[0]) == pytest.approx(route["fuel_litres"]["middle"], abs=0.551)
    assert plan["load"] == "loaded" and plan["driving"] == "safe" and plan["same_route"] is False


def test_points_follow_the_route_from_start_to_stop():
    route = client.post("/api/plan", json=TRIP).json()["fastest"]
    points = route["points"]
    assert points[0][3:] == [0, 0, 0]
    assert points[-1][3] == pytest.approx(route["metres"], abs=0.1)
    assert points[-1][4] == pytest.approx(route["seconds"], abs=0.1)
    assert points[-1][5] == 0
    assert all(a[3] < b[3] and a[4] < b[4] for a, b in zip(points, points[1:]))
    assert max(p[5] for p in points) <= 50


def test_closing_a_road_replans_and_does_not_stick():
    before = client.post("/api/plan", json=TRIP).json()
    closed = client.post("/api/plan", json={**TRIP, "closed": ["r147"]}).json()
    assert "r147" in [r["id"] for r in before["shortest"]["roads"]]
    assert "r147" not in [r["id"] for r in closed["shortest"]["roads"]]
    assert client.post("/api/plan", json=TRIP).json() == before


def test_loading_changes_the_trip_and_does_not_stick():
    before = client.post("/api/plan", json=TRIP).json()
    assert (before["loading"]["passes"], before["loading"]["payload_t"]) == (5, 83.5)
    light = client.post("/api/plan", json={**TRIP, "loading": {"passes": 2}}).json()
    assert light["fastest"]["seconds"] < before["fastest"]["seconds"]
    # A time changes the load's facts but not the route.
    slow = client.post("/api/plan", json={**TRIP, "loading": {"load_seconds": 300}}).json()
    assert slow["loading"]["load_seconds"] == 300 and slow["fastest"] == before["fastest"]
    assert client.post("/api/plan", json=TRIP).json() == before


@pytest.mark.parametrize("loading, message", [
    ({"passes": 40}, "40 passes"), ({"swell_percent": 900}, "Swell"), ({"bucket_m3": "big"}, "bucket_m3"), ({"colour": 1}, "colour"),
])
def test_impossible_loading_is_explained(loading, message):
    assert message in problems(client.post("/api/plan", json={**SMALL_TRIP, "loading": loading}))


FLEET = {"hauls": [{"shovel": "shovel_east", "dump": "crusher", "trucks": 12}], "shifts": 0}


def test_fleet_matches_the_harp_command(capsys):
    data = client.post("/api/fleet", json=FLEET).json()
    harp_command(["fleet", "--haul", "shovel_east", "crusher", "12", "--shifts", "0"])
    printed = capsys.readouterr().out
    haul = data["hauls"][0]
    assert f"{data['tonnes']:,.0f} t in {data['trips']} trips" in printed
    assert f"{haul['match_factor']:.2f}. {haul['balanced_trucks']:.1f} trucks would give 1" in printed
    assert f"{data['fuel_litres']['middle']:,.0f} L" in printed
    assert "Trucks do not overtake" in printed
    table = client.post("/api/fleet/numbers", json={**FLEET, "shovel": "shovel_east"}).json()
    assert next(row for row in table["rows"] if row["working"] == 12)["tonnes"] == data["tonnes"]
    assert "No trucks work at 'shovel_south_low'" in problems(
        client.post("/api/fleet/numbers", json={**FLEET, "shovel": "shovel_south_low"}))


def test_traffic_can_be_switched_off_and_late_drives_are_described():
    request = {"hauls": [{"shovel": "shovel_east", "dump": "crusher", "trucks": 14}, {"shovel": "shovel_south_low", "dump": "crusher", "trucks": 14}],
               "shifts": 2, "hours": 4}
    data = client.post("/api/fleet", json=request).json()
    free = client.post("/api/fleet", json={**request, "traffic": False}).json()
    assert data["tonnes_without_traffic"] == free["random"]["mean"] and free["tonnes_without_traffic"] is None
    assert free["late"] == {} and all(h["behind_seconds"] == 0 for h in free["hauls"])
    assert data["late"] and any(h["behind_seconds"] > 0 for h in data["hauls"])
    for number, line in data["late"].items():
        visit = data["visits"][int(number)]
        route = data["routes"][0 if visit[0] < 14 else 1]["loaded" if visit[1] else "empty"]
        assert line[0] == [0, 0] and line[-1] == pytest.approx([route["points"][-1][4], visit[7]], abs=0.2)
        assert all(a[0] <= b[0] and a[1] <= b[1] for a, b in zip(line, line[1:]))


def test_fleet_sends_what_the_moving_trucks_need():
    data = client.post("/api/fleet", json=FLEET).json()
    route, haul = data["routes"][0], data["hauls"][0]
    loading = data["loading"]
    drive = haul["round_trip_seconds"] - loading["fixed_seconds"]
    assert route["loaded"]["points"][-1][4] + route["empty"]["points"][-1][4] == pytest.approx(drive, abs=0.2)
    assert {v[0] for v in data["visits"]} == set(range(12))
    first = [v for v in data["visits"] if v[0] == 0][:3]
    assert [v[1] for v in first] == [1, 0, 1]
    # It reaches the dump after exactly the loaded drive, and the shovel after exactly the empty one.
    assert first[1][2] - first[0][4] == pytest.approx(route["loaded"]["points"][-1][4], abs=0.1)
    assert first[2][2] - first[1][4] == pytest.approx(route["empty"]["points"][-1][4], abs=0.1)


def test_a_blast_closes_the_ground_and_the_answer_says_what_it_cost():
    from harp.loader import load_bingham
    network = load_bingham()
    x, y, _ = network.junctions[network.places["shovel_east"].junction]
    data = client.post("/api/fleet", json={**FLEET, "blast": {"x": x, "y": y, "minute": 240}}).json()
    blast = data["blast"]
    assert (blast["clear_m"], blast["closes_seconds"], blast["opens_seconds"]) == (500, 210 * 60, 270 * 60)
    assert blast["held_trucks"] > 0 and data["tonnes"] < blast["tonnes_without"]
    assert blast["tonnes_without"] == client.post("/api/fleet", json=FLEET).json()["tonnes"]
    assert any(v[5] > v[4] for v in data["visits"])
    refused = client.post("/api/fleet", json={**FLEET, "blast": {"x": x, "y": y, "minute": 10}})
    assert refused.status_code == 422 and "at least 30 minutes" in refused.json()["problems"][0]


def test_random_shifts_give_a_range_and_one_shift_in_full(capsys):
    request = {"hauls": [{"shovel": "shovel", "dump": "crusher", "trucks": 4}], "map": SMALL, "shifts": 12}
    planned = client.post("/api/fleet", json={**request, "shifts": 0}).json()
    data = client.post("/api/fleet", json=request).json()
    assert planned["random"] is None
    seen = data["random"]
    assert len(seen["tonnes"]) == 12 and min(seen["tonnes"]) <= seen["low"] <= seen["mean"] <= seen["high"] <= max(seen["tonnes"])
    assert data["moved_to"]["crusher"] == pytest.approx(seen["mean"], abs=0.2)
    assert data["tonnes"] == min(seen["tonnes"], key=lambda t: abs(t - seen["mean"]))
    for show, most in (("lowest", min), ("highest", max)):
        assert client.post("/api/fleet", json={**request, "show": show}).json()["tonnes"] == most(seen["tonnes"])
    assert client.post("/api/fleet", json=request).json() == data  # the same seed, the same shifts
    assert client.post("/api/fleet", json={**request, "seed": 2}).json()["random"]["tonnes"] != seen["tonnes"]
    assert "whole number from 0 to 100" in problems(client.post("/api/fleet", json={**request, "shifts": 101}))


def test_fleet_on_your_own_map_with_a_shorter_shift():
    request = {"hauls": [{"shovel": "shovel", "dump": "crusher", "trucks": 4}], "map": SMALL, "shifts": 0}
    full = client.post("/api/fleet", json=request).json()
    less = client.post("/api/fleet", json={**request, "availability_percent": 75, "utilisation_percent": 50,
                                           "dump_spots": {"crusher": 2}}).json()
    assert less["worked_hours"] == 4 and less["hauls"][0]["working"] == 3
    assert 0 < less["tonnes"] < full["tonnes"]


def test_a_crusher_limit_holds_the_fleet_back():
    request = {"hauls": [{"shovel": "shovel", "dump": "crusher", "trucks": 4}], "map": SMALL, "shifts": 0}
    normal = client.post("/api/fleet", json=request).json()
    slow = client.post("/api/fleet", json={**request, "crushers": {"crusher": {"rate_t_per_h": 200}}}).json()
    assert normal["crushers"]["crusher"]["rate_t_per_h"] == 2354 and normal["crushers"]["crusher"]["hopper_t"] == 145
    crusher = slow["crushers"]["crusher"]
    assert crusher["hopper_t"] == 145 and crusher["crushed_t"] <= 200 * 8
    assert crusher["crushed_t"] + crusher["left_t"] == pytest.approx(slow["tonnes"], abs=0.2)
    assert slow["tonnes"] < normal["tonnes"] and any("limit of 200 t/h" in note for note in slow["notes"])


@pytest.mark.parametrize("changes, message", [
    ({"hauls": []}, "hauls"), ({"hours": 99}, "at most 24"), ({"dump_spots": {"shovel_east": 2}}, "No trucks dump at"),
    ({"crushers": {"waste_dump_north_east": {}}}, "No trucks dump at a crusher"),
    ({"crushers": {"crusher": {"hopper_t": 20}}}, "less than one truckload"),
    ({"hauls": [{"shovel": "crusher", "dump": "shovel_east", "trucks": 1}]}, "not a shovel"),
    ({"loading": {"load_seconds": 1, "to_load_seconds": 0}, "hours": 24}, "too short"),
])
def test_impossible_fleets_are_explained(changes, message):
    assert message in problems(client.post("/api/fleet", json={**FLEET, **changes}))


def test_plan_and_check_on_your_own_map():
    plan = client.post("/api/plan", json=SMALL_TRIP).json()
    assert plan["map"] == "Small mine" and plan["same_route"] is True
    checked = client.post("/api/check", json={"map": SMALL}).json()
    assert checked["roads"] == 1 and checked["places"] == ["shovel", "crusher"]
    assert any("150 m apart" in w or "151 m apart" in w for w in checked["warnings"])


@pytest.mark.parametrize("change, message", [
    ({"start": "nowhere"}, "no place called 'nowhere'"),
    ({"end": "nowhere"}, "no place called 'nowhere'"),
    ({"closed": ["r99999"]}, "no road called 'r99999'"),
    ({"max_grade_percent": 3}, "3% limit"),
    ({"speed_limit_kmh": 0}, "speed_limit_kmh"),
    ({"speed_limit_kmh": 5000}, "speed_limit_kmh"),
    ({"driving": "reckless"}, "driving"),
    ({"surprise": 1}, "surprise"),
    ({"map": {}}, "needs 'junctions' and 'roads'"),
])
def test_mistakes_are_explained(change, message):
    assert message in problems(client.post("/api/plan", json={**TRIP, **change}))


def test_broken_json_is_refused():
    assert problems(client.post("/api/plan", content="{broken", headers={"Content-Type": "application/json"}))


@pytest.mark.parametrize("bad", [
    small(places=[{"id": ["x"], "kind": ["shovel"], "junction": {}}]),
    small(places="none"),
    small(roads=[1, None, {"points": 7}, {"id": {}, "points": [[None, "x", []]]}]),
    small(junctions={"a": 5, "b": []}),
    small(speed_limit_kmh="fast", traction=[], assumptions={"a": 1}),
])
def test_odd_maps_never_crash(bad):
    for path in ("/api/plan", "/api/check"):
        body = {**SMALL_TRIP, "map": bad} if path == "/api/plan" else {"map": bad}
        assert problems(client.post(path, json=body))


def test_long_problem_lists_are_cut_short():
    roads = [{"id": i, "from": "x", "to": "y", "points": []} for i in range(500)]
    answer = client.post("/api/check", json={"map": small(roads=roads)}).json()["problems"]
    assert len(answer) == api.main.MAX_PROBLEMS + 1 and "more" in answer[-1]


def test_too_big_requests_are_refused():
    huge = client.post("/api/plan", content=b" " * (api.main.MAX_BODY_BYTES + 1))
    assert "too big" in problems(huge, 413)
    points = [[i / 100, 0, 0] for i in range(api.main.MAX_POINTS + 1)]
    many = small(roads=[{"id": "r", "from": "a", "to": "b", "points": points}])
    assert "points" in problems(client.post("/api/check", json={"map": many}), 413)
    far = small(junctions={"a": {"x": 0, "y": 0, "height": 0}, "b": {"x": 1e9, "y": 0, "height": 0}},
                roads=[{"id": "r", "from": "a", "to": "b", "points": [[0, 0, 0], [1e9, 0, 0]]}])
    assert "km of road" in problems(client.post("/api/plan", json={**SMALL_TRIP, "map": far}), 413)


def test_a_busy_server_says_so(monkeypatch):
    monkeypatch.setattr(api.main, "WAIT_SECONDS", 0.05)
    with api.main.planning:
        assert "busy" in problems(client.post("/api/plan", json=TRIP), 503)
    assert client.post("/api/plan", json=TRIP).status_code == 200


def test_only_the_website_may_call_from_a_browser():
    def allowed(site):
        return client.get("/api/health", headers={"Origin": site}).headers.get("access-control-allow-origin")
    assert allowed("http://localhost:5173") == "http://localhost:5173"
    assert allowed("https://example.com") is None


# ---------- opening a user's own map ----------

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"


def map_file(path, name=None):
    return {"name": name or path.name, "text": path.read_text(encoding="utf-8")}


ROADS, PLACES = map_file(EXAMPLES / "small_mine_roads.csv"), map_file(EXAMPLES / "small_mine_places.csv")


def open_files(*files):
    return client.post("/api/open", json={"files": list(files)})


@pytest.mark.parametrize("files", [(ROADS, PLACES), (PLACES, ROADS)])
def test_an_opened_spreadsheet_plans_the_same_as_the_harp_command(files, capsys):
    opened = open_files(*files).json()
    assert opened["warnings"] == [] and opened["map"]["name"] == "small_mine_roads"
    plan = client.post("/api/plan", json={"start": "shovel 1", "end": "crusher", "map": opened["map"]}).json()
    harp_command(["route", "shovel 1", "crusher", "--map", str(EXAMPLES / ROADS["name"]), str(EXAMPLES / PLACES["name"])])
    printed = capsys.readouterr().out
    for name in ("shortest", "fastest"):
        assert f"{plan[name]['metres'] / 1000:6.2f} km  {plan[name]['seconds'] / 60:6.1f} min" in printed


def test_opening_the_bingham_file_changes_nothing():
    bingham = Path(api.main.__file__).resolve().parent.parent / "harp" / "data" / "bingham.json"
    opened = open_files(map_file(bingham)).json()
    assert "OpenStreetMap" in opened["map"]["licence"]
    assert "Shovel positions are assumed" in " ".join(opened["map"]["assumptions"])
    assert next(p for p in opened["map"]["places"] if p["id"] == "shovel_east")["certainty"] == "assumed"
    assert client.post("/api/plan", json={**TRIP, "map": opened["map"]}).json() == client.post("/api/plan", json=TRIP).json()


def test_roads_without_places_open_with_a_warning():
    opened = open_files(ROADS).json()
    assert opened["map"]["places"] == [] and "at least one shovel" in opened["warnings"][0]


def csv_file(text, name="roads.csv"):
    return {"name": name, "text": text}


@pytest.mark.parametrize("files, message", [
    ([PLACES], "No roads file"),
    ([ROADS, ROADS], "Both files are roads files"),
    ([ROADS, PLACES, PLACES], "Choose one .json map"),
    ([ROADS, csv_file("{}", "map.json")], "Choose one .json map"),
    ([csv_file("x", "mine.dxf")], "not a .json or .csv"),
    ([csv_file("")], "No roads file"),
    ([csv_file("road,x,y\nr,0,0")], "missing the column: height"),
    ([csv_file("road,x,y,height\nr,0,zero,0\nr,9,0,0")], "roads.csv line 2"),
    ([csv_file("road,x,y,height\nr,-112.15,40.52,0\nr,-112.16,40.53,0")], "not degrees"),
    ([csv_file("road,x,y,height\n" + "r" * 200_000 + ",0,0,0")], "cannot be read"),
    ([csv_file("r" * 200_000)], "No roads file"),
    ([csv_file("{broken", "map.json")], "not valid JSON"),
    ([csv_file("[" * 100_000, "map.json")], "map.json"),
    ([csv_file("[]", "map.json")], "needs 'junctions' and 'roads'"),
    ([], "files"),
])
def test_files_that_cannot_be_opened_are_explained(files, message):
    assert message in problems(open_files(*files))


def test_an_opened_spreadsheet_has_the_same_size_limit():
    rows = "\n".join(f"r,{i},0,0" for i in range(api.main.MAX_POINTS + 1))
    assert "points" in problems(open_files(csv_file("road,x,y,height\n" + rows)), 413)


def test_rockfalls_close_roads_and_the_answer_says_what_they_cost():
    request = {"hauls": [{"shovel": "shovel_south_low", "dump": "crusher", "trucks": 6}], "shifts": 2}
    plain = client.post("/api/fleet", json=request).json()
    assert plain["rockfalls"] is None and plain["detours"] == [] and plain["blocks"] == {}
    rocks = {"picked": [{"road": "r108", "minute": 60}, {"road": "r64", "minute": 250}], "clear_min": 90}
    data = client.post("/api/fleet", json={**request, "rockfalls": rocks}).json()
    found = data["rockfalls"]
    assert [(f["road"], f["closes_seconds"], f["opens_seconds"]) for f in found["falls"]] == [("r108", 3600, 9000), ("r64", 15000, 20400)]
    assert found["tonnes_without"] == plain["random"]["mean"] > data["random"]["mean"]
    assert found["rerouted"] and found["waited_trucks"] and data["tonnes_without_traffic"] is None
    for number, which in data["by_detour"].items():
        visit, route = data["visits"][int(number)], data["detours"][which]
        usual = data["routes"][0]["loaded" if visit[1] else "empty"]
        assert route["points"][0][:2] == usual["points"][0][:2] and route["points"][-1][:2] == usual["points"][-1][:2]
        assert route["roads"] != usual["roads"]
    assert all(a < b for waits in data["blocks"].values() for a, b in waits)
    both = {**request, "rockfalls": rocks, "blast": {"x": 0, "y": 0, "minute": 240}}
    assert "not both" in problems(client.post("/api/fleet", json=both))
    assert "at most 5" in problems(client.post("/api/fleet", json={**request, "rockfalls": {"number": 9}}))


def test_dispatch_sends_trucks_to_other_shovels():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 3}, {"shovel": "shovel_south_high", "dump": "waste_dump_north_east", "trucks": 3}]
    request = {"hauls": hauls, "shifts": 2, "hours": 4}
    plain = client.post("/api/fleet", json=request).json()
    assert plain["dispatch"] is None and all(row[9] == 0 or row[9] == 1 for row in plain["visits"])
    data = client.post("/api/fleet", json={**request, "dispatch": {"margin_loads": 0}, "show": plain["random"]["number"]}).json()
    found = data["dispatch"]
    waste, ore = plain["moved_to"]["waste_dump_north_east"], plain["moved_to"]["crusher"]
    assert found["rule"] == "soonest" and found["ratio"] == pytest.approx(waste / ore, abs=1e-3)
    assert found["tonnes_fixed"] == plain["random"]["mean"] and data["random"]["number"] == plain["random"]["number"]
    assert sum(h["average_trucks"] for h in data["hauls"]) == pytest.approx(6, abs=0.1)
    # Follow every truck: each visit is where the last one sent it, and the way there starts and ends at the right places.
    now, seen = [0, 0, 0, 1, 1, 1], 0
    for i, row in enumerate(data["visits"]):
        truck, at_shovel, to = row[0], row[1], row[9]
        assert to == now[truck] or not at_shovel
        if to != now[truck]:
            seen += 1
            route = data["detours"][data["by_detour"][str(i)]]
            assert route["points"][0][:2] == data["routes"][now[truck]]["empty"]["points"][0][:2]
            assert route["points"][-1][:2] == data["routes"][to]["loaded"]["points"][0][:2]
        now[truck] = to
    assert seen >= found["changed"] > 0
    assert "not both" in problems(client.post("/api/fleet", json={**request, "dispatch": {}, "blast": {"x": 0, "y": 0, "minute": 99}}))
    assert "two shovels" in problems(client.post("/api/fleet", json={**request, "hauls": hauls[:1], "dispatch": {}}))
    assert "no random shift number 8" in problems(client.post("/api/fleet", json={**request, "show": 7}))


def test_a_rockfall_lists_what_each_truck_did():
    request = {"hauls": [{"shovel": "shovel_south_low", "dump": "crusher", "trucks": 6}], "shifts": 1,
               "rockfalls": {"picked": [{"road": "r108", "minute": 60}, {"road": "r65", "minute": 250}]}}
    data = client.post("/api/fleet", json=request).json()
    for fall in data["rockfalls"]["falls"]:
        assert fall["trucks"]
        for event in fall["trucks"]:
            assert fall["closes_seconds"] <= event["seconds"] < fall["opens_seconds"] and 0 <= event["truck"] < 6
            assert event["what"] in ("another way", "waits at stop", "waits at junction", "stops on road", "already past")
            assert (event["until"] is None) == (event["what"] in ("another way", "already past"))


def test_compare_with_fixed_trucks():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 2}, {"shovel": "shovel_south_high", "dump": "waste_dump_north_east", "trucks": 2}]
    data = client.post("/api/fleet/compare", json={"hauls": hauls, "shifts": 2, "hours": 2}).json()
    assert [row["name"] for row in data["rows"]] == ["now", "best", "soonest", "queue", "idle"]
    assert data["splits"] == 3 and data["shifts"] == 2 and data["rows"][0]["trucks"] == [2, 2]
    assert "Let trips vary" in problems(client.post("/api/fleet/compare", json={"hauls": hauls, "shifts": 0}))
    many = [{**h, "trucks": 60} for h in hauls]
    assert "up to 100 trucks" in problems(client.post("/api/fleet/compare", json={"hauls": many, "shifts": 1, "hours": 1}))


def test_a_shift_has_a_cost():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 3}, {"shovel": "shovel_south_high", "dump": "waste_dump_north_east", "trucks": 3}]
    request = {"hauls": hauls, "shifts": 2, "hours": 3}
    cost = client.post("/api/fleet", json=request).json()["cost"]
    assert sum(part["middle"] for part in cost["parts"].values()) == pytest.approx(cost["total"]["middle"], abs=0.01)
    assert cost["per_tonne"]["low"] < cost["per_tonne"]["middle"] < cost["per_tonne"]["high"] < cost["per_ore_tonne"]["high"]
    assert cost["per_tonne"]["middle"] == pytest.approx(cost["total"]["middle"] / cost["tonnes"], rel=1e-3)
    assert cost["parts"]["shovels"]["middle"] == 2 * 3 * 480
    other = client.post("/api/fleet", json={**request, "prices": {"shovel_per_h": 100, "tyre_life_h": 6000, "repairs_per_h": 30}}).json()["cost"]
    assert other["parts"]["shovels"]["middle"] == 600 and other["parts"]["tyres"]["low"] == other["parts"]["tyres"]["high"]
    assert other["parts"]["fuel"] == cost["parts"]["fuel"]
    assert "driver per h" in problems(client.post("/api/fleet", json={**request, "prices": {"driver_per_h": -1}}))


def test_cheapest_fleet():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 2}]
    data = client.post("/api/fleet/cheapest", json={"hauls": hauls, "shifts": 2, "hours": 2}).json()
    assert data["best"]["cost_per_tonne"]["middle"] <= data["now"]["cost_per_tonne"]["middle"]
    assert data["best"] in data["rows"] and data["close"][0] <= sum(data["best"]["trucks"]) <= data["close"][1]
    data = client.post("/api/fleet/cheapest", json={"hauls": hauls, "shifts": 2, "hours": 2, "target_t": 1e6}).json()
    assert data["best"] is None and data["most_t"] < 1e6


def test_measured_fuel_takes_the_place_of_the_estimate():
    request = {"hauls": [{"shovel": "shovel_east", "dump": "crusher", "trucks": 3}], "shifts": 2, "hours": 3, "utilisation_percent": 50}
    usual, own = (client.post("/api/fleet", json={**request, **more}).json() for more in ({}, {"fuel_l_per_h": 60}))
    # 3 trucks x 1.5 h x 60 L = 270 L, at 0.745 dollars
    assert own["fuel_litres"] == {"low": 270, "middle": 270, "high": 270}
    assert own["cost"]["parts"]["fuel"]["middle"] == pytest.approx(270 * 0.745, abs=0.01)
    assert own["fuel_rate"] == {"l_per_h": 60, "seen_l_per_h": [45, 73], "measured": True}
    assert own["tonnes"] == usual["tonnes"] and not usual["fuel_rate"]["measured"] and usual["fuel_rate"]["l_per_h"] > 60
    for wrong in (0, -5, 1001):
        assert client.post("/api/fleet", json={**request, "fuel_l_per_h": wrong}).status_code == 422
    drives = {"dispatch": {"rule": "soonest"}, "hauls": [*request["hauls"], {"shovel": "shovel_south_low", "dump": "crusher", "trucks": 3}]}
    data = client.post("/api/fleet", json={**request, **drives, "fuel_l_per_h": 60}).json()
    assert data["fuel_litres"]["middle"] == pytest.approx(540, abs=1)


def test_breakdowns_are_listed_and_the_trucks_can_be_followed():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 5}, {"shovel": "shovel_south_low", "dump": "crusher", "trucks": 5}]
    request = {"hauls": hauls, "shifts": 3}
    plain = client.post("/api/fleet", json=request).json()
    assert plain["breakdowns"] is None and plain["repairs"] == {}
    often = {"truck_between_h": 6, "truck_repair_h": 1, "shovel_between_h": 4, "shovel_repair_h": 2}
    data = client.post("/api/fleet", json={**request, "breakdowns": often}).json()
    found = data["breakdowns"]
    assert found["patience_min"] == 30 and found["average_trucks"] > 1 and found["average_shovels"] > 1
    assert found["tonnes_without"] == pytest.approx(plain["random"]["mean"]) and data["random"]["mean"] < plain["random"]["mean"]
    assert {e["shovel"] for e in found["events"] if e["truck"] is None} <= {"shovel_east", "shovel_south_low"}
    assert found["moved_trucks"] == sum(row[11] for row in data["visits"]) > 0
    assert data["repairs"] and all(a < b for waits in data["repairs"].values() for a, b in waits)
    now, orders = [0] * 5 + [1] * 5, {}
    for i, row in enumerate(data["visits"]):
        truck, to = row[0], row[9]
        if row[11]:  # it left a broken shovel, and drives from that shovel to the next one
            route = data["detours"][data["by_detour"][str(i)]]
            assert route["points"][0][:2] == data["routes"][now[truck]]["loaded"]["points"][0][:2]
            assert route["points"][-1][:2] == data["routes"][to]["loaded"]["points"][0][:2]
        if row[1]:
            orders.setdefault(now[truck], []).append((row[2], row[3]))
        now[truck] = to
    for visits in orders.values():  # the website searches these lists, so they must be in order
        assert visits == sorted(visits) and [s for _, s in visits] == sorted(s for _, s in visits)
    assert "only one of them" in problems(client.post("/api/fleet", json={**request, "breakdowns": {}, "blast": {"x": 0, "y": 0, "minute": 99}}))
    assert "hours to repair a shovel" in problems(client.post("/api/fleet", json={**request, "breakdowns": {"shovel_repair_h": 0}}))


def test_breakdowns_with_dispatch_and_without_traffic():
    hauls = [{"shovel": "shovel_east", "dump": "crusher", "trucks": 3}, {"shovel": "shovel_south_high", "dump": "waste_dump_north_east", "trucks": 3}]
    request = {"hauls": hauls, "shifts": 2, "breakdowns": {"truck_between_h": 5, "truck_repair_h": 1, "shovel_between_h": 4}}
    fixed = client.post("/api/fleet", json=request).json()
    data = client.post("/api/fleet", json={**request, "dispatch": {}}).json()
    assert data["dispatch"]["tonnes_fixed"] == fixed["random"]["mean"]
    free = client.post("/api/fleet", json={**request, "traffic": False}).json()
    assert free["repairs"] and free["late"] == {}
    rows = client.post("/api/fleet/compare", json={**request, "dispatch": {}}).json()["rows"]
    assert rows[0]["tonnes"] == pytest.approx(fixed["random"]["mean"], abs=0.1)
