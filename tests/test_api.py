"""The API, called the way the website will call it."""

import copy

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
        assert f"{route['metres'] / 1000:6.2f} km  {route['seconds'] / 60:6.1f} min  {route['fuel_litres']['middle']:5.0f} L" in printed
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
    small(speed_limit_kmh="fast", traction=[]),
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
