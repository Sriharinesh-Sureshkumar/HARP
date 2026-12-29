"""Drive a truck along a road and work out its speed and time.

The road is cut into slices with one gradient each. The driver goes as fast as the
truck, the retarder and the speed limit allow, and brakes in time for what is ahead.
"""

import math
from dataclasses import dataclass, replace

from harp.driving import GRAVITY, SAFE
from harp.turns import bend_radii

MIN_SPEED_M_S = 0.5  # assumed: a road that is only safe below this speed is closed
# The pull changes with speed, so slices are worked out in steps of 0.25 to 5 m.
MIN_STEP_M, MAX_STEP_M = 0.25, 5.0
STEP_CHANGE = 0.1  # a step may change the speed squared by about 10%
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
    times: tuple = ()  # seconds since the start, at the same spots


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
    """Drive the slices once. See Path.drive."""
    return Path(truck, load, slices, traction, driving).drive(entry_kmh, exit_kmh)


class Path:
    """Slices made ready to be driven many times, at different entry and exit speeds.

    Call why_closed first.
    """

    def __init__(self, truck, load, slices, traction, driving=SAFE):
        self.truck, self.braking = truck, driving.braking_m_s2
        self.lengths = [s.length for s in slices]
        self.grip, self.mass = truck.grip(load, traction), truck.mass_t[load]
        self.resistance = [truck.slope_force(load, s.grade + s.rolling) for s in slices]
        # Fastest speed allowed in each slice, in m/s.
        self.allowed = [min(s.limit_kmh / 3.6, truck.top_speed_kmh / 3.6,
                            truck.downhill_speed(load, s.grade + s.rolling, driving.retarder_spare) / 3.6,
                            driving.emergency_speed(truck, traction, s.grade),
                            driving.turning_speed(truck, traction, s.radius))
                        for s in slices]
        self._last = {}  # entry speed -> the last drive from it: (ceiling, speeds, times)

    def drive(self, entry_kmh=0.0, exit_kmh=math.inf):
        """Returns None if the truck enters too fast to brake in time.

        entry_kmh is the speed at the start. exit_kmh is the most allowed at the end:
        0 means stop there.
        """
        ceiling = self._ceiling(exit_kmh / 3.6)
        speed = entry_kmh / 3.6
        if speed > ceiling[0] + 1e-9:
            return None
        # Two drives from the same entry speed are the same until their ceilings differ,
        # so carry on from there instead of from the start.
        i, speeds, times = 0, [speed], [0.0]
        if entry_kmh in self._last:
            old, old_speeds, old_times = self._last[entry_kmh]
            while i < len(self.lengths) and old[i + 1] == ceiling[i + 1]:
                i += 1
            speeds, times = old_speeds[:i + 1], old_times[:i + 1]
        for n in range(i, len(self.lengths)):
            seconds, speed = self._slice(n, speeds[-1], ceiling[n + 1])
            speeds.append(speed)
            times.append(times[-1] + seconds)
        self._last[entry_kmh] = ceiling, speeds, times
        return Drive(times[-1], speeds[-1] * 3.6, tuple(v * 3.6 for v in speeds), tuple(times))

    @property
    def top_entry_kmh(self):
        """The fastest speed the truck may enter with."""
        return self._ceiling(math.inf)[0] * 3.6

    def _ceiling(self, exit_speed):
        """The fastest speed at each point that still lets the truck slow down in time."""
        allowed = self.allowed
        ceiling = [0.0] * len(allowed) + [min(exit_speed, allowed[-1])]
        for i in range(len(allowed) - 1, -1, -1):
            brake_from = math.sqrt(ceiling[i + 1] ** 2 + 2 * self.braking * self.lengths[i])
            ceiling[i] = min(brake_from, allowed[i], allowed[i - 1] if i else math.inf)
        return ceiling

    def _gain(self, i, speed):
        """Acceleration in m/s2 in slice i."""
        return GRAVITY * (min(self.truck.pull(speed * 3.6), self.grip) - self.resistance[i]) / self.mass

    def _slice(self, i, speed, end):
        """Drive slice i, leaving at 'end' or slower. Returns (seconds, speed at its end)."""
        left, allowed, braking, seconds = self.lengths[i], self.allowed[i], self.braking, 0.0
        while left > 1e-9:
            gain = self._gain(i, speed)
            if gain >= 0 and speed >= min(allowed, math.sqrt(end ** 2 + 2 * braking * left)) - 1e-9:
                # At the limit with power to spare: hold the speed, then brake. No steps needed.
                brake_m = max(0.0, (speed ** 2 - end ** 2) / (2 * braking))
                seconds += max(0.0, left - brake_m) / speed + max(0.0, speed - end) / braking
                return seconds, min(speed, end)
            # Small steps while the speed changes quickly, longer ones when it is steady.
            step = STEP_CHANGE * speed ** 2 / (2 * abs(gain)) if gain else MAX_STEP_M
            step = min(max(step, MIN_STEP_M), MAX_STEP_M, left)
            left -= step
            top = min(allowed, math.sqrt(end ** 2 + 2 * braking * left))
            # v^2 = u^2 + 2as, using the acceleration at the speed half way through.
            middle = math.sqrt(max(0.0, speed ** 2 + gain * step))
            new = min(top, math.sqrt(max(0.0, speed ** 2 + 2 * self._gain(i, middle) * step)))
            seconds += 2 * step / (speed + new)
            speed = new
        return seconds, speed
