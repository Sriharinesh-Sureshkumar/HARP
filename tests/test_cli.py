"""The harp command, run the way a person would."""

import pytest

from harp.cli import main

SMALL = ["--map", "examples/small_mine_roads.csv", "examples/small_mine_places.csv"]


def run(capsys, *arguments):
    code = main([str(a) for a in arguments])
    out, err = capsys.readouterr()
    return code, out, err


def test_places(capsys):
    code, out, _ = run(capsys, "places")
    assert code == 0
    assert "shovel_east" in out and "crusher" in out


def test_route_shows_time_fuel_range_and_the_warning(capsys):
    code, out, _ = run(capsys, "route", "shovel_east", "waste_dump_north_east")
    assert code == 0
    assert "loaded" in out and "safe driving" in out
    assert "Shortest   15.49 km    51.7 min    167 L (148 to 186)" in out
    assert "Fastest    15.73 km    51.0 min    165 L (146 to 184)" in out
    assert "Not for real operating or safety decisions" in out


def test_round_trip_swaps_the_load(capsys):
    _, out, _ = run(capsys, "route", "shovel 1", "crusher", "--round-trip", *SMALL)
    assert "shovel 1 to crusher, loaded" in out
    assert "crusher to shovel 1, empty" in out
    assert "Total" in out


def test_closing_a_road_changes_the_plan(capsys):
    trip = ("route", "shovel_east", "waste_dump_north_east", "--roads")
    _, before, _ = run(capsys, *trip)
    _, after, _ = run(capsys, *trip, "--close", "r147")
    assert " r147 " in before and " r147 " not in after


def test_limits_change_the_plan(capsys):
    _, normal, _ = run(capsys, "route", "shovel_east", "crusher")
    _, slow, _ = run(capsys, "route", "shovel_east", "crusher", "--speed-limit", 10)
    assert normal != slow
    code, _, err = run(capsys, "route", "shovel_east", "crusher", "--max-grade", 3)
    assert code == 1 and "3% limit" in err


def test_saving_gives_the_same_output(capsys, tmp_path):
    trip = ("route", "shovel 1", "crusher", *SMALL)
    _, plain, _ = run(capsys, *trip)
    for _ in range(2):
        assert run(capsys, *trip, "--save", tmp_path)[1] == plain
    assert list(tmp_path.glob("*.json"))


@pytest.mark.parametrize("arguments, message", [
    (("route", "nowhere", "crusher"), "no place called 'nowhere'"),
    (("route", "crusher", "shovel_east", "--close", "r99999"), "no road called 'r99999'"),
    (("places", "--map", "missing.json"), "Could not open 'missing.json'"),
    (("places", "--map", "a", "b", "c"), "one map.json, or"),
])
def test_mistakes_are_explained(capsys, arguments, message):
    code, _, err = run(capsys, *arguments)
    assert code == 1 and message in err


@pytest.mark.parametrize("value", ["0", "-5", "nan", "fast"])
def test_bad_numbers_are_refused(capsys, value):
    with pytest.raises(SystemExit):
        main(["route", "crusher", "shovel_east", f"--speed-limit={value}"])


def test_check(capsys):
    assert run(capsys, "check", *SMALL[1:])[0] == 0
