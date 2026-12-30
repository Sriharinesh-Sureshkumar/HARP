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
    assert "87.1 t in 4 passes" in out
    assert "Shortest   15.49 km    49.1 min    158 L (140 to 176)" in out
    assert "Fastest    15.73 km    48.5 min    156 L (138 to 174)" in out
    assert "Not for real operating or safety decisions" in out


def test_round_trip_swaps_the_load(capsys):
    _, out, _ = run(capsys, "route", "shovel 1", "crusher", "--round-trip", *SMALL)
    assert "shovel 1 to crusher, loaded" in out
    assert "crusher to shovel 1, empty" in out
    minutes = {line.split()[0]: float(line.split()[3]) for line in out.splitlines() if line.startswith(("  Driving", "  Total"))}
    # Loading 4 x 32 s, dumping 52.5 s, and 29.45 s and 26.6 s to get in place: 3.94 minutes.
    assert minutes["Total"] - minutes["Driving"] == pytest.approx(3.94, abs=0.11)


def test_load(capsys):
    _, out, _ = run(capsys, "load", "--fill", 67.5, "--pass-time", 40)
    assert "89.1 t" in out and "5, of 17.8 t" in out and "200 s" in out
    code, _, err = run(capsys, "load", "--passes", 9)
    assert code == 1 and "9 passes" in err


def test_a_lighter_load_is_faster(capsys):
    trip = ("route", "shovel 1", "crusher", *SMALL)
    _, normal, _ = run(capsys, *trip)
    _, light, _ = run(capsys, *trip, "--passes", 1)
    assert "21.8 t in 1 pass" in light and "Trucks run light" in light and light != normal


def test_fleet(capsys):
    code, out, _ = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--availability", 75, "--dump-spots", "crusher", 2, *SMALL)
    assert code == 0 and "3 of 4 trucks working" in out and "Match factor" in out and "best case" not in out
    code, _, err = run(capsys, "fleet", "--haul", "shovel 1", "crusher", "some", *SMALL)
    assert code == 1 and "whole number, not 'some'" in err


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
