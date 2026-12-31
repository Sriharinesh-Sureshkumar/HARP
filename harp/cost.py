"""What a shift costs, and what each tonne costs.

Haulage only: the trucks and the shovels. The crusher, blasting, roads and staff are left out, so this is not the cost of mining.

Running: fuel, drivers, tyres and repairs. Owning: the value a truck loses, with interest and insurance.
The prices and their sources are in harp/data/cost.json. Fuel use, tyre life and repairs are uncertain, so a cost has a
low, a middle and a high.
"""

import json
import math
from dataclasses import dataclass, fields
from importlib.resources import files

from harp.compare import PlanError
from harp.fuel import Fuel

DATA = json.loads(files("harp").joinpath("data", "cost.json").read_text(encoding="utf-8"))
TYRES = DATA["tyres"]["value"]
MOST_PRICE = 1e9  # dollars. Chosen by us, to catch typing mistakes
RUNNING = ("fuel", "drivers", "tyres", "repairs")
PARTS = (*RUNNING, "owning", "shovels")


def usual(name):
    return DATA[name]["value"]


@dataclass(frozen=True)
class Money:
    """US dollars."""
    low: float
    middle: float
    high: float

    def __add__(self, other):
        return Money(self.low + other.low, self.middle + other.middle, self.high + other.high)

    def __mul__(self, times):
        return Money(self.low * times, self.middle * times, self.high * times)


def exactly(value):
    return Money(value, value, value)


@dataclass(frozen=True)
class Prices:
    fuel_per_l: float = usual("fuel_per_l")
    driver_per_h: float = usual("driver_per_h")
    tyre_price: float = usual("tyre_price")
    tyre_life_h: float | None = None  # None: the usual range
    repairs_per_h: float | None = None  # None: the usual range
    truck_price: float = usual("truck_price")
    truck_resale: float = usual("truck_resale")
    truck_life_h: float = usual("truck_life_h")
    hours_a_year: float = usual("hours_a_year")
    interest_percent: float = usual("interest_percent")
    shovel_per_h: float = usual("shovel_per_h")

    def __post_init__(self):
        for f in fields(self):
            value, words = getattr(self, f.name), f.name.replace("_", " ")
            if value is None:
                continue
            least = 1 if f.name in ("tyre_life_h", "truck_life_h", "hours_a_year") else 0
            if not least <= value <= MOST_PRICE:
                raise PlanError(f"The {words} must be from {least} to {MOST_PRICE:,.0f}.")
        if self.hours_a_year > 8784:
            raise PlanError("A year has at most 8,784 hours.")
        if self.truck_resale > self.truck_price:
            raise PlanError("A truck cannot be sold for more than its price.")

    @property
    def tyres_per_h(self):
        """A longer life costs less, so the longest life gives the low cost."""
        life = DATA["tyre_life_h"]
        lives = (life["high"], life["value"], life["low"]) if self.tyre_life_h is None else (self.tyre_life_h,) * 3
        return Money(*(TYRES * self.tyre_price / hours for hours in lives))

    @property
    def repairs(self):
        usual_ones = DATA["repairs_per_h"]
        return Money(usual_ones["low"], usual_ones["value"], usual_ones["high"]) if self.repairs_per_h is None else exactly(self.repairs_per_h)

    @property
    def owning_per_h(self):
        """The memo's method. Tyres are paid for apart, so they are taken off the price. Interest is paid on what the
        truck is worth on average: (years + 1) / (2 x years) of its price."""
        lost = max(0.0, self.truck_price - TYRES * self.tyre_price - self.truck_resale) / self.truck_life_h
        years = max(1, round(self.truck_life_h / self.hours_a_year))
        return lost + (years + 1) / (2 * years) * self.truck_price * self.interest_percent / 100 / self.hours_a_year


@dataclass(frozen=True)
class Cost:
    """Of one shift, or an average of several."""
    parts: dict  # name in PARTS -> Money
    tonnes: float
    ore: float

    @property
    def total(self):
        return self.sum_of(PARTS)

    def sum_of(self, names):
        return sum((self.parts[name] for name in names), exactly(0.0))

    def per_tonne(self, names=PARTS):
        return self.sum_of(names) * (1 / self.tonnes) if self.tonnes else None

    @property
    def per_ore_tonne(self):
        """All of it, waste too, because waste is dug only to reach the ore."""
        return self.total * (1 / self.ore) if self.ore else None


def shift_cost(prices, shift, trucks, working, shovels, fuel, tonnes, ore, down_h=0.0):
    """trucks: owned, also those broken down. working: with a driver. fuel, tonnes, ore: of the whole fleet.

    down_h: hours that the working trucks stood broken, added up.

    Drivers, owning and shovels cost money for the whole shift. Tyres and repairs only while the trucks work.
    """
    worked = working * shift.seconds / 3600 - down_h
    return Cost({
        "fuel": Money(fuel.low, fuel.middle, fuel.high) * prices.fuel_per_l,
        "drivers": exactly(working * shift.hours * prices.driver_per_h),
        "tyres": prices.tyres_per_h * worked,
        "repairs": prices.repairs * worked,
        "owning": exactly(trucks * shift.hours * prices.owning_per_h),
        "shovels": exactly(shovels * shift.hours * prices.shovel_per_h),
    }, tonnes, ore)


def average_fuel(fuels):
    fuels = list(fuels)
    return sum(fuels, Fuel(0, 0, 0)) * (1 / len(fuels))


def owned(working, availability_percent):
    """The fewest trucks to own so that this many work."""
    return math.ceil(working * 100 / availability_percent - 1e-9)
