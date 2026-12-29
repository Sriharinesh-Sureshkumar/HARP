"""How carefully the truck is driven.

SAFE is the normal choice. ULTRA_SAFE is slower. CHART_LIMIT drives right at
Caterpillar's limits and is only for comparing HARP with other software.

The emergency stop follows Kaufman and Ault (1977) as given in Tannant and
Regensburg, "Guidelines for Mine Haul Road Design" (2001), section 2.3: the truck
rolls on, speeding up if it is going downhill, while the driver reacts and the
brakes build up pressure. Only then does it slow down.

Bends use the curve formula in section 2.6 of the same guide. HARP does not know how the
road is tilted in a bend: SAFE takes it as flat, ULTRA_SAFE as tilted 4% the wrong way.
"""

import math
from dataclasses import dataclass

GRAVITY = 9.80665  # m/s2
DRY_TRACTION = 0.60  # dry earth in surfaces.json


@dataclass(frozen=True)
class Driving:
    name: str
    braking_m_s2: float  # planned slowing down, not an emergency
    retarder_spare: float  # extra holding force kept downhill: 0.10 means 10%
    reaction_s: float = 1.5  # driver reaction time, Tannant and Regensburg
    stop_within_m: float = 61.0  # 200 ft, the longest braking distance advised by Kaufman and Ault
    count_reaction: bool = False  # True: the distance covered while reacting must also fit
    emergency_stop: bool = True  # False: ignore stopping distance
    side_grip: float = 0.21  # part of the weight the tyres may hold sideways, Kaufman and Ault
    cross_slope: float = 0.0  # tilt of the road in a bend. Negative: it tilts the wrong way

    def stopping_distance(self, truck, traction, grade_percent, speed_m_s):
        """(rolled while reacting, braking) in metres, or None if the brakes cannot stop it."""
        slope, slowing, delay = self._stop(truck, traction, grade_percent)
        if slowing <= 0:
            return None
        rolled = speed_m_s * delay + GRAVITY * slope * delay ** 2 / 2
        speed = speed_m_s + GRAVITY * slope * delay
        return rolled, speed ** 2 / (2 * slowing)

    def emergency_speed(self, truck, traction, grade_percent):
        """Fastest speed in m/s that still stops in time. 0 or less: never safe."""
        if not self.emergency_stop:
            return math.inf
        slope, slowing, delay = self._stop(truck, traction, grade_percent)
        if slowing <= 0:
            return 0.0
        gained = GRAVITY * slope * delay  # speed picked up before the brakes bite
        if not self.count_reaction:
            return math.sqrt(2 * slowing * self.stop_within_m) - gained
        # rolled + braking = stop_within_m is a quadratic in the speed: v^2 + 2bv + c = 0.
        b = gained + slowing * delay
        c = gained ** 2 + 2 * slowing * (GRAVITY * slope * delay ** 2 / 2 - self.stop_within_m)
        return -b + math.sqrt(max(0.0, b * b - c))

    def turning_speed(self, truck, traction, radius_m):
        """Fastest speed in m/s round a bend: V^2 = 127 R (e + f) in km/h, which is v^2 = g R (e + f)."""
        # On a slippery road, use the same share of the grip as on dry dirt.
        grip = min(self.side_grip, self.side_grip * traction / DRY_TRACTION)
        # The truck cannot turn tighter than its own circle, so a sharper corner on the map
        # is driven as that circle.
        radius = max(radius_m, truck.turning_radius_m)
        return math.sqrt(GRAVITY * radius * max(0.0, grip + self.cross_slope))

    def _stop(self, truck, traction, grade_percent):
        # Going uphill would help, but it is not counted, to stay on the safe side.
        slope = math.sin(math.atan(max(0.0, -grade_percent) / 100))
        slowing = GRAVITY * (min(truck.brake_friction, traction) - slope)
        return slope, slowing, self.reaction_s + truck.brake_lag_s


SAFE = Driving("safe", braking_m_s2=0.5, retarder_spare=0.10)
ULTRA_SAFE = Driving("ultra safe", braking_m_s2=0.3, retarder_spare=0.25, count_reaction=True,
                     cross_slope=-0.04)
CHART_LIMIT = Driving("chart limit", braking_m_s2=0.5, retarder_spare=0.0, emergency_stop=False,
                      side_grip=math.inf)
