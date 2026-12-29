"""Saved road answers must never change a result."""

import json
from dataclasses import replace

import pytest

import harp.search
from harp.driving import SAFE, ULTRA_SAFE
from harp.search import Trip
from harp.truck import load_truck
from tests.helpers import HILL

CAT = load_truck()


@pytest.fixture
def paths_built(monkeypatch):
    """Counts how many roads had to be worked out."""
    built = []
    real = harp.search.Path
    monkeypatch.setattr(harp.search, "Path", lambda *a: built.append(1) or real(*a))
    return built


def plan(folder, network=HILL, truck=CAT, driving=SAFE):
    trip = Trip(network, truck, "empty", driving, folder)
    route = trip.fastest("A", "B")
    trip.save()
    return route


def test_second_time_works_nothing_out_and_gives_the_same_route(tmp_path, paths_built):
    first = plan(tmp_path)
    assert paths_built
    paths_built.clear()
    assert plan(tmp_path) == first
    assert not paths_built
    assert plan(None) == first


def test_other_trucks_and_driving_never_share_answers(tmp_path):
    plan(tmp_path)
    heavier = replace(CAT, mass_t={load: mass * 1.5 for load, mass in CAT.mass_t.items()})
    assert plan(tmp_path, truck=heavier) == plan(None, truck=heavier)
    assert plan(tmp_path, driving=ULTRA_SAFE) == plan(None, driving=ULTRA_SAFE)
    assert len(list(tmp_path.glob("*.json"))) == 3


def test_a_changed_road_is_worked_out_again(tmp_path, paths_built):
    plan(tmp_path)
    everything = len(paths_built)
    roads = {**HILL.roads, "up": replace(HILL.roads["up"], speed_limit_kmh=10)}
    changed = replace(HILL, roads=roads)
    paths_built.clear()
    after = plan(tmp_path, network=changed)
    assert 0 < len(paths_built) < everything
    assert after == plan(None, network=changed)


@pytest.mark.parametrize("text", ["", "{broken", "[]"])
def test_a_damaged_file_is_ignored(tmp_path, text):
    good = plan(tmp_path)
    file, = tmp_path.glob("*.json")
    file.write_text(text)
    assert plan(tmp_path) == good
    assert json.loads(file.read_text())
