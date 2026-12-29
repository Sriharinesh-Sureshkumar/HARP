"""Drive a truck along a road and work out its speed and time.

The road is cut into slices with one gradient each. The driver goes as fast as the
truck, the retarder and the speed limit allow, and brakes in time for what is ahead.
"""

import math
from dataclasses import dataclass, replace

from harp.driving import GRAVITY, SAFE
from harp.turns import bend_radii

MIN_SPEED_M_S = 0.5  # assumed: a road that is only safe below this speed is closed
STEP_M = 1.0  # the pull changes with speed, so slices are worked out 1 m at a time
HEIGHT_ROUNDING_M = 0.03  # map heights are rounded, so allow this much extra rise


@dataclass(frozen=True)
class Slice:
    length: float  # metres driven, along the slope
    grade: float  # percent, positive uphill in the driving direction
    rolling: float  # rolling resistance, percent of weight
    limit_kmh: float
    flat_length: float  # metres on the map, used to forgive height rounding
    radius: float = math.inf  # of the sharpest bend in it


@dataclass(frozen=True)
class Drive:
    seconds: float
    exit_kmh: float
    speeds_kmh: tuple  # at the start of each slice, plus the end of the last


def road_points(road, forward=True):
    """The road's points in driving order, without repeats."""
    points = road.points if forward else road.points[::-1]
    return [p for i, p in enumerate(points) if i == 0 or p != points[i - 1]]


def add_bends(slices, points):
    """The same slices with their bends, measured along the whole path."""
    radii = bend_radii(points)
    return [replace(s, radius=min(radii[i], radii[i + 1])) for i, s in enumerate(slices)]


def road_slices(network, road, forward=True):
    points = road_points(road, forward)
    limit = road.speed_limit_kmh or network.speed_limit_kmh
    result = []
    for a, b in zip(points, points[1:]):
        flat, rise = math.dist(a[:2], b[:2]), b[2] - a[2]
        grade = rise / flat * 100 if flat else math.copysign(math.inf, rise)
        result.append(Slice(math.dist(a, b), grade, network.rolling_percent[road.surface], limit, flat))
    return add_bends(result, points)


def why_closed(truck, load, slices, traction, driving=SAFE):
    """Why this truck may not use these slices, or None when it may."""
    for s in slices:
        allowed = truck.max_grade_percent + HEIGHT_ROUNDING_M / s.flat_length * 100 if s.flat_length else 0
        if abs(s.grade) > allowed:
            return f"steeper than this truck's {truck.max_grade_percent:g}% limit"
        force = truck.slope_force(load, s.grade + s.rolling)
        if force >= truck.pull(0):
            return "too steep for the engine"
        if abs(force) >= truck.grip(load, traction):
            return "too slippery"
        if truck.downhill_speed(load, s.grade + s.rolling, driving.retarder_spare) is None:
            return "too steep for the retarder"
        if driving.emergency_speed(truck, traction, s.grade) <= MIN_SPEED_M_S:
            return "too steep to stop safely in an emergency"
    return None


def drive(truck, load, slices, traction, driving=SAFE, entry_kmh=0.0, exit_kmh=math.inf):
    """Drive the slices. Returns None if the truck enters too fast to brake in time.

    entry_kmh is the speed at the start. exit_kmh is the most allowed at the end:
    0 means stop there. Call why_closed first.
    """
    # Fastest speed allowed in each slice, in m/s.
    allowed = [min(s.limit_kmh / 3.6, truck.top_speed_kmh / 3.6,
                   truck.downhill_speed(load, s.grade + s.rolling, driving.retarder_spare) / 3.6,
                   driving.emergency_speed(truck, traction, s.grade),
                   driving.turning_speed(truck, traction, s.radius))
               for s in slices]

    # Backwards: the fastest speed at each point that still lets the truck slow down.
    ceiling = [0.0] * (len(slices) + 1)
    ceiling[-1] = min(exit_kmh / 3.6, allowed[-1])
    for i in range(len(slices) - 1, -1, -1):
        brake_from = math.sqrt(ceiling[i + 1] ** 2 + 2 * driving.braking_m_s2 * slices[i].length)
        ceiling[i] = min(brake_from, allowed[i], allowed[i - 1] if i else math.inf)
    speed = entry_kmh / 3.6
    if speed > ceiling[0] + 1e-9:
        return None

    # Forwards: speed up as much as the spare force allows, staying under the ceiling.
    grip, mass = truck.grip(load, traction), truck.mass_t[load]
    seconds, speeds = 0.0, [speed]
    for i, s in enumerate(slices):
        resistance = truck.slope_force(load, s.grade + s.rolling)

        def gain(v):
            """Acceleration in m/s2 at speed v."""
            return GRAVITY * (min(truck.pull(v * 3.6), grip) - resistance) / mass

        steps = max(2, math.ceil(s.length / STEP_M))
        step = s.length / steps
        for n in range(1, steps + 1):
            left = s.length - n * step
            top = min(allowed[i], math.sqrt(ceiling[i + 1] ** 2 + 2 * driving.braking_m_s2 * left))
            # v^2 = u^2 + 2as, using the acceleration at the speed half way through.
            middle = math.sqrt(max(0.0, speed ** 2 + gain(speed) * step))
            new = min(top, math.sqrt(max(0.0, speed ** 2 + 2 * gain(middle) * step)))
            seconds += 2 * step / (speed + new)
            speed = new
        speeds.append(speed)
    return Drive(seconds, speed * 3.6, tuple(v * 3.6 for v in speeds))
