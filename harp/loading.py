"""How a truck is loaded: rock, bucket passes, payload and the time it takes.

Rock swells when it is blasted, so a loose cubic metre weighs less than a solid one. A bucket is
rarely filled to its rated volume. Together they decide the tonnes in each pass, and so how many
passes a truck needs. Mines count solid rock moved, called bank cubic metres.
"""

import json
import math
from dataclasses import dataclass, fields
from importlib.resources import files

DATA = json.loads(files("harp").joinpath("data", "loading.json").read_text(encoding="utf-8"))
FILL = DATA["fill"]["percent"]  # for "well", "average" and "poor" blasting
OFTEN, NEVER = (DATA["payload_policy"][x] for x in ("often_percent", "never_percent"))
LIGHT = 90  # percent of the rated payload. Chosen by us: below this, say that trucks run light


class LoadingError(Exception):
    """The truck cannot be loaded this way. The message says why, in plain words."""


@dataclass(frozen=True)
class Loading:
    """What a user can change. None means: work it out."""
    solid_density: float = DATA["rock"]["solid_density_t_per_m3"]
    swell_percent: float = DATA["rock"]["swell_percent"]
    fill_percent: float = FILL[DATA["fill"]["normal"]]
    bucket_m3: float = DATA["loader"]["bucket_m3"]
    passes: int | None = None
    pass_seconds: float = DATA["seconds"]["per_pass"]
    load_seconds: float | None = None  # the whole loading time, in place of passes x seconds
    to_load_seconds: float = DATA["seconds"]["to_load_position"]
    to_dump_seconds: float = DATA["seconds"]["to_dump_position"]
    dump_seconds: float = DATA["seconds"]["dumping"]

    def __post_init__(self):
        for field in fields(self):
            value, (name, low, high) = getattr(self, field.name), RANGES[field.name]
            if value is None and field.default is None:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
                raise LoadingError(f"{name} must be from {low:g} to {high:g}.")
        if self.passes is not None and self.passes != int(self.passes):
            raise LoadingError("The number of passes must be a whole number.")


# Name, lowest and highest value. Chosen by us to catch typing mistakes.
RANGES = {
    "solid_density": ("Solid rock density (t/m³)", 0.5, 6),
    "swell_percent": ("Swell (%)", 0, 150),
    "fill_percent": ("Bucket fill (%)", 10, 130),
    "bucket_m3": ("Bucket size (m³)", 1, 100),
    "passes": ("The number of passes", 1, 100),
    "pass_seconds": ("Seconds for each pass", 1, 600),
    "load_seconds": ("Loading time (seconds)", 1, 7200),
    "to_load_seconds": ("Getting in place to load (seconds)", 0, 7200),
    "to_dump_seconds": ("Getting in place to dump (seconds)", 0, 7200),
    "dump_seconds": ("Dumping time (seconds)", 0, 7200),
}


@dataclass(frozen=True)
class Load:
    """One loaded truck."""
    passes: int
    payload_t: float  # to 0.1 t, so that tiny changes do not mean driving every road again
    payload_percent: float  # of the rated payload
    body_percent: float  # how full the body is, by volume
    limited_by: str  # "weight" or "space": what would stop a fuller load
    bucket_t: float
    loose_density: float
    solid_m3: float  # bank cubic metres carried
    to_load_seconds: float
    load_seconds: float
    to_dump_seconds: float
    dump_seconds: float
    warnings: tuple

    @property
    def fixed_seconds(self):
        """The part of a round trip that is not driving or waiting."""
        return self.to_load_seconds + self.load_seconds + self.to_dump_seconds + self.dump_seconds


def load_truck_with(truck, loading=Loading()):
    """Fill a truck with whole passes, as many as fit without going over its rated payload or its body."""
    rated = truck.payload_t
    loose = loading.solid_density / (1 + loading.swell_percent / 100)
    bucket_t = loading.bucket_m3 * loading.fill_percent / 100 * loose
    room_t = truck.body_m3 * loose
    limit_t = min(rated, room_t)

    # The tiny amount stops 3.9999999 passes from being cut to 3.
    passes = int(loading.passes) if loading.passes else math.floor(limit_t / bucket_t + 1e-9)
    if passes == 0:
        raise LoadingError(f"One pass is {bucket_t:.1f} t, and this truck can take {limit_t:.1f} t. Use a smaller bucket.")
    payload = passes * bucket_t
    percent = 100 * payload / rated
    if payload > room_t * (1 + 1e-9):
        raise LoadingError(f"{count(passes)} would be {payload / loose:.1f} m³ of loose rock, "
                           f"and the body holds {truck.body_m3:.1f} m³.")
    if percent > NEVER + 1e-9:
        raise LoadingError(f"{count(passes)} would be {payload:.1f} t, {percent:.0f}% of the rated payload. "
                           f"No load should be above {NEVER}%.")

    warnings = []
    if percent > OFTEN + 1e-9:
        warnings.append(f"Overloaded: {percent:.0f}% of the rated payload. No more than 1 load in 10 should be above {OFTEN}%.")
    elif percent > 100 + 1e-9:
        warnings.append(f"Above the rated payload ({percent:.0f}%). The average load should not be.")
    elif percent < LIGHT:
        more = payload + bucket_t
        reason = "would not fit in the body" if more > room_t else f"would be {100 * more / rated:.0f}% of the rated payload"
        warnings.append(f"Trucks run light, at {percent:.0f}% of the rated payload. One more pass {reason}.")
    lift = DATA["loader"]["rated_payload_t"]
    if bucket_t > lift * 1.005:
        warnings.append(f"One pass is {bucket_t:.1f} t. A {DATA['loader']['name']} is rated for {lift} t, so this needs a bigger loader.")

    return Load(
        passes=passes, payload_t=round(payload, 1), payload_percent=percent, body_percent=100 * payload / room_t,
        limited_by="weight" if rated <= room_t else "space", bucket_t=bucket_t, loose_density=loose,
        solid_m3=payload / loading.solid_density, to_load_seconds=loading.to_load_seconds,
        load_seconds=loading.load_seconds or passes * loading.pass_seconds,
        to_dump_seconds=loading.to_dump_seconds, dump_seconds=loading.dump_seconds, warnings=tuple(warnings))


def count(passes):
    return "1 pass" if passes == 1 else f"{passes} passes"
