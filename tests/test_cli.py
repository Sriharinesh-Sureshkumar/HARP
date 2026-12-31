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
    assert "83.5 t in 5 passes" in out
    assert "Shortest   15.49 km    48.0 min    142 L (138 to 146)" in out
    assert "Fastest    15.73 km    47.5 min    141 L (136 to 145)" in out
    assert "Not for real operating or safety decisions" in out


def test_round_trip_swaps_the_load(capsys):
    _, out, _ = run(capsys, "route", "shovel 1", "crusher", "--round-trip", *SMALL)
    assert "shovel 1 to crusher, loaded" in out
    assert "crusher to shovel 1, empty" in out
    minutes = {line.split()[0]: float(line.split()[3]) for line in out.splitlines() if line.startswith(("  Driving", "  Total"))}
    # Loading 5 x 32 s, dumping 52.5 s, and 29.45 s and 26.6 s to get in place: 4.48 minutes.
    assert minutes["Total"] - minutes["Driving"] == pytest.approx(4.48, abs=0.11)


def test_load(capsys):
    _, out, _ = run(capsys, "load", "--fill", 67.5, "--pass-time", 40)
    assert "90.7 t" in out and "7, of 13.0 t" in out and "280 s" in out
    code, _, err = run(capsys, "load", "--passes", 9)
    assert code == 1 and "9 passes" in err


def test_a_lighter_load_is_faster(capsys):
    trip = ("route", "shovel 1", "crusher", *SMALL)
    _, normal, _ = run(capsys, *trip)
    _, light, _ = run(capsys, *trip, "--passes", 1)
    assert "16.7 t in 1 pass" in light and "Trucks run light" in light and light != normal


def test_fleet(capsys):
    code, out, _ = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--availability", 75, "--dump-spots", "crusher", 2, *SMALL)
    assert code == 0 and "3 of 4 trucks working" in out and "Match factor" in out and "best case" not in out
    code, out, _ = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--crusher", "crusher", 200, 100, *SMALL)
    assert code == 0 and "Limit 200 t/h, with a hopper of 100 t" in out and "limit of 200 t/h may be holding" in out
    code, _, err = run(capsys, "fleet", "--haul", "shovel 1", "crusher", "some", *SMALL)
    assert code == 1 and "whole number, not 'some'" in err


def test_fleet_plays_random_shifts(capsys):
    ask = ("fleet", "--haul", "shovel 1", "crusher", 4, *SMALL)
    _, out, _ = run(capsys, *ask, "--shifts", 5)
    assert "5 random shifts:" in out and "Averages of 5 random shifts" in out
    assert run(capsys, *ask, "--shifts", 5)[1] == out != run(capsys, *ask, "--shifts", 5, "--seed", 2)[1]
    assert "random" not in run(capsys, *ask, "--shifts", 0)[1]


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


def test_fleet_with_a_blast(capsys):
    _, out, _ = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--blast", "shovel 1", 240, "--blast-clear", 150, *SMALL)
    assert "Blast at shovel 1, 240 min into the shift: closed for 60 min, 150 m around it" in out
    assert "4 trucks waited for it" in out
    # The same place, given as a spot on the map.
    _, spot, _ = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--blast", "0,0", 240, "--blast-clear", 150, *SMALL)
    assert spot.replace("0,0", "shovel 1") == out.replace("0,0", "shovel 1")
    code, _, err = run(capsys, "fleet", "--haul", "shovel 1", "crusher", 4, "--blast", "shovel 1", 240, *SMALL)
    assert code and "nowhere safe to wait" in err


def test_fleet_with_rockfalls(capsys):
    ask = ("fleet", "--haul", "shovel_east", "crusher", 6, "--shifts", 2)
    _, out, _ = run(capsys, *ask, "--rockfall", "r108", 240, "--rockfall-clear", 90)
    assert "Rock on road r108, 240 min into the shift, cleared after 90 min" in out and "trucks waited" in out
    _, out, _ = run(capsys, *ask, "--rockfalls", 2)
    assert out.count("Rock on road") == 2 and "are assumed" in out
    code, _, err = run(capsys, *ask, "--rockfall", "nowhere", 240)
    assert code and "no road called 'nowhere'" in err


def test_fleet_with_dispatch(capsys):
    ask = ("fleet", "--haul", "shovel_east", "crusher", 3, "--haul", "shovel_south_high", "waste_dump_north_east", 3,
           "--shifts", 2, "--hours", 3)
    _, out, _ = run(capsys, *ask, "--dispatch", "--strip-ratio", 0.5, "--compare")
    assert "Dispatch rule: soonest" in out and "Target: 0.50 t of waste" in out and "worked here on average" in out
    assert "Fixed, best split" in out and "Dispatch, idle" in out
    code, _, err = run(capsys, *ask, "--compare")
    assert code and "need --dispatch" in err


def test_fleet_cost(capsys):
    ask = ("fleet", "--haul", "shovel_east", "crusher", 2, "--shifts", 2, "--hours", 2)
    _, out, _ = run(capsys, *ask, "--cheapest", "--price", "shovel_per_h", 300)
    assert "Haulage cost on average: $" in out and "Cheapest tonne:" in out and "   cheapest" in out
    _, out, _ = run(capsys, *ask, "--cheapest", "--target", 999999)
    assert "No fleet moved 999,999 t" in out and "Fuel may be too high" in out
    _, out, _ = run(capsys, *ask, "--fuel", 60)
    assert "240 L (240 to 240)" in out and "Fuel may be too high" not in out
    for wrong, words in ((("--target", 5), "needs --cheapest"), (("--price", "gold", 5), "no price called 'gold'")):
        code, _, err = run(capsys, *ask, *wrong)
        assert code and words in err


def test_fleet_with_breakdowns(capsys):
    ask = ("fleet", "--haul", "shovel_east", "crusher", 4, "--haul", "shovel_south_low", "crusher", 4, "--shifts", 2)
    _, out, _ = run(capsys, *ask, "--breakdowns", "--truck-breakdowns", 6, 1, "--shovel-breakdowns", 4, 2, "--patience", 10)
    assert "truck-hours lost" in out and "broke down, repaired after" in out and "Trucks left a broken shovel" in out
    assert "no breaks are counted" in out
    code, _, err = run(capsys, *ask, "--breakdowns", "--rockfalls", 1)
    assert code and "only one of them" in err
