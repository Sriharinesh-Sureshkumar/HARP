"""Random differences between one trip and the next.

Each time is the planned one multiplied by a random number. The numbers come from a triangle: a smallest,
an average and a largest value that were measured, joined by straight lines. The same seed always gives the
same shift.

Every truck has its own row of random numbers. So two plans can be compared with the same luck: a truck's
fifth trip is just as slow in both, whatever the other trucks do.
"""

import json
from dataclasses import dataclass
from importlib.resources import files
from random import Random

DATA = json.loads(files("harp").joinpath("data", "variation.json").read_text(encoding="utf-8"))
NORMAL_SHIFTS = DATA["shifts"]
BUCKET = DATA["bucket"]["percent"] / 100


def triangle(least, average, most, unit):
    """(smallest, largest, most common), as shares of the unit. The three corners average to the average."""
    return least / unit, most / unit, (3 * average - least - most) / unit


def shares(name, of):
    values = DATA["seconds"][name]
    return triangle(values["least"], values["average"], values["most"], values[of])


TO_LOAD, LOAD, TO_DUMP, DUMP = (shares(name, "average") for name in ("to_load", "load", "to_dump", "dump"))
DRIVE = shares("drive", "least")  # the planned drive is the fastest safe one, so it is the smallest
SLOWEST_DRIVE = DRIVE[1]
AVERAGE_DRIVE = sum(DRIVE) / 3


@dataclass(frozen=True)
class Chance:
    """What one visit and the drive after it are multiplied by."""
    place: float = 1.0  # getting in place
    serve: float = 1.0  # loading or dumping
    drive: float = 1.0
    payload: float = 1.0  # of the load picked up here


PLANNED = Chance()


class Luck:
    """The random numbers of one shift."""

    def __init__(self, seed, passes):
        self.seed, self.passes = seed, passes
        self.trucks = {}  # (shovel, number of the truck there) -> (its own random numbers, what it has drawn so far)

    def at(self, shovel, truck, number):
        """For a truck's visit. Visits 0, 2, 4 ... are at its shovel and the others at its dump."""
        key = shovel, truck
        if key not in self.trucks:
            self.trucks[key] = Random(f"{self.seed}/{shovel}/{truck}"), []
        pick, drawn = self.trucks[key]
        while len(drawn) <= number:
            if len(drawn) % 2:
                drawn.append(Chance(pick.triangular(*TO_DUMP), pick.triangular(*DUMP), pick.triangular(*DRIVE)))
            else:
                buckets = sum(pick.triangular(1 - BUCKET, 1 + BUCKET) for _ in range(self.passes)) / self.passes
                drawn.append(Chance(pick.triangular(*TO_LOAD), pick.triangular(*LOAD), pick.triangular(*DRIVE), buckets))
        return drawn[number]
