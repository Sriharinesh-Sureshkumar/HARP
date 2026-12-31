"""What a haul truck can do: its weight, pull, braking and limits."""

import json
import math
from bisect import bisect_right
from dataclasses import dataclass, replace
from importlib.resources import files
from pathlib import Path

LOADS = ("empty", "loaded")


@dataclass(frozen=True)
class Truck:
    name: str
    mass_t: dict  # tonnes, for "empty" and "loaded"
    drive_share: dict  # part of the weight on the driven wheels, for each load
    rimpull: tuple  # (km/h, tonnes-force) points, speed rising
    retarder: tuple  # (km/h, tonnes-force) for each gear, speed rising
    max_grade_percent: float  # safe working limit
    turning_radius_m: float  # the tightest turn it can make
    brake_lag_s: float  # time for the service brakes to build up pressure
    brake_friction: float  # what the service brakes achieve, as a part of the weight
    engine_kw: float
    fuel_kg_per_kwh: tuple  # (low, high) fuel used for each unit of engine work
    fuel_kg_per_l: float
    fuel_seen_l_per_h: tuple  # (low, high) that Caterpillar saw in use
    idle_l_per_h: float
    body_m3: float  # loose rock the body holds when heaped

    @property
    def top_speed_kmh(self):
        return self.retarder[-1][0]

    @property
    def payload_t(self):
        return self.mass_t["loaded"] - self.mass_t["empty"]

    def with_payload(self, tonnes):
        """The same truck carrying another load when it is loaded.

        Assumes that every tonne is shared between the axles as it is at the rated payload.
        """
        empty, loaded = self.mass_t["empty"], self.mass_t["loaded"]
        on_rear = self.drive_share["empty"] * empty
        per_tonne = (self.drive_share["loaded"] * loaded - on_rear) / (loaded - empty)
        mass = empty + tonnes
        return replace(self, mass_t={**self.mass_t, "loaded": mass},
                       drive_share={**self.drive_share, "loaded": (on_rear + per_tonne * tonnes) / mass})

    def pull(self, speed_kmh):
        """Pulling force from the rimpull chart, on straight lines between points."""
        points = self.rimpull
        if speed_kmh <= points[0][0]:
            return points[0][1]
        if speed_kmh >= points[-1][0]:
            return points[-1][1] if speed_kmh <= self.top_speed_kmh else 0.0
        i = bisect_right(points, (speed_kmh, math.inf))
        (v0, f0), (v1, f1) = points[i - 1], points[i]
        return f0 + (f1 - f0) * (speed_kmh - v0) / (v1 - v0)

    def grip(self, load, traction):
        """The most force the driven tyres can pass to the road, in tonnes-force."""
        return traction * self.drive_share[load] * self.mass_t[load]

    def slope_force(self, load, total_percent):
        """Force along the road in tonnes-force. Positive holds the truck back.

        total_percent is grade plus rolling resistance. Caterpillar's charts use the
        sine of the slope angle, so this does too.
        """
        return self.mass_t[load] * math.sin(math.atan(total_percent / 100))

    def downhill_speed(self, load, total_percent, spare=0.0):
        """Fastest speed the retarder can hold with some force to spare, or None if it cannot."""
        needed = -self.slope_force(load, total_percent) * (1 + spare)
        speeds = [speed for speed, force in self.retarder if force >= needed]
        return max(speeds) if speeds else None


def load_truck(path=None):
    """Read a truck file. With no path, the built-in Cat 777."""
    source = Path(path) if path else files("harp").joinpath("data", "cat_777.json")
    data = json.loads(source.read_text(encoding="utf-8"))
    return Truck(
        name=data["name"],
        mass_t={load: data["mass_kg"][load] / 1000 for load in LOADS},
        drive_share={load: data["drive_axle_load_share"][load] for load in LOADS},
        rimpull=tuple((p["speed_kmh"], p["rimpull_tf"]) for p in data["rimpull"]["points"]),
        retarder=tuple((g["max_speed_kmh"], g["force_tf"]) for g in data["retarder"]["gears"]),
        max_grade_percent=data["working_limits"]["max_grade_percent"],
        turning_radius_m=data["turning"]["radius_m"],
        brake_lag_s=data["service_brakes"]["lag_s"],
        brake_friction=data["service_brakes"]["friction"],
        engine_kw=data["engine_net_power_kw"]["value"],
        fuel_kg_per_kwh=tuple(data["fuel"]["specific_consumption_kg_per_kwh"][x] for x in ("low", "high")),
        fuel_kg_per_l=data["fuel"]["density_kg_per_l"],
        fuel_seen_l_per_h=tuple(data["fuel"]["seen_in_use"][x] for x in ("low", "high")),
        idle_l_per_h=data["fuel"]["idle"]["l_per_h"],
        body_m3=data["body_m3"]["heaped"],
    )
