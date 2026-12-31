"""Estimate the fuel for a drive.

Pulling at full power burns the engine's most fuel. Pulling at part power burns
proportionally less, down to the idle rate when braking, rolling downhill or waiting.
The fuel used per unit of engine work comes from a generator with the same family of
engine, not from this truck, so every answer is a middle value with a low and a high.
The real doubt is wider than that range. HARP's litres an hour are above Caterpillar's
average for these trucks, and the gap is not fully explained.
"""

import math
from dataclasses import dataclass, replace

from harp.physics import GRAVITY, Path

PIECE_M = 1.0  # the pull is worked out for each metre driven


@dataclass(frozen=True)
class Fuel:
    """Litres."""
    low: float
    middle: float
    high: float

    def __add__(self, other):
        return Fuel(self.low + other.low, self.middle + other.middle, self.high + other.high)

    def __mul__(self, times):
        return Fuel(self.low * times, self.middle * times, self.high * times)


def fuel_used(truck, seconds, full_power_seconds):
    """full_power_seconds: 60 s at half power counts as 30."""
    def litres(kg_per_kwh):
        full = truck.engine_kw * kg_per_kwh / truck.fuel_kg_per_l  # litres an hour at full power
        idle = truck.idle_l_per_h
        return (idle * seconds + (full - idle) * full_power_seconds) / 3600
    low, high = truck.fuel_kg_per_kwh
    return Fuel(litres(low), litres((low + high) / 2), litres(high))


def full_power_seconds(truck, load, slices, traction, driving, entry_kmh=0.0, exit_kmh=0.0):
    """How long the engine would need at full power to do the same work."""
    pieces = []
    for s in slices:
        count = max(1, math.ceil(s.length / PIECE_M))
        pieces += [replace(s, length=s.length / count, flat_length=s.flat_length / count)] * count
    path = Path(truck, load, pieces, traction, driving)
    speeds = [v / 3.6 for v in path.drive(entry_kmh, exit_kmh).speeds_kmh]
    total = 0.0
    for piece, resistance, u, v in zip(pieces, path.resistance, speeds, speeds[1:]):
        # Pull needed = resistance + mass x acceleration, with a = (v^2 - u^2) / 2s.
        pull = resistance + path.mass * (v ** 2 - u ** 2) / (2 * piece.length) / GRAVITY
        average = (u + v) / 2
        share = min(1.0, max(0.0, pull) / truck.pull(average * 3.6))
        total += share * piece.length / average
    return total
