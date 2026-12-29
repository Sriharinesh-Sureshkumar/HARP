"""HARP compared with published Cat 777 travel times.

Source: J. L. Perdomo, "Detailed Haul Unit Performance Model", Virginia Tech, 2001,
Table 6.4, TALPAC column. The rules and the reasons for them are in PROJECT_LOG.md,
task 6. They were written before the first run.
"""

from dataclasses import replace

import pytest

from harp.driving import CHART_LIMIT
from harp.physics import Slice, drive
from harp.truck import load_truck

NO_LIMIT = 999
TRUCK = load_truck()
# HARP's safety margins are off, because TALPAC does not have them.
DRIVING = replace(CHART_LIMIT, braking_m_s2=0.417)  # TALPAC's braking

ROAD_2 = pytest.mark.xfail(strict=True, reason="Known failure: HARP is 18% faster on the 5% downhill")


@pytest.mark.parametrize("sections, talpac_minutes", [
    # distance in m, effective grade in %, speed limit in km/h
    pytest.param([(200, 10, NO_LIMIT), (500, 0, NO_LIMIT)], 1.65, id="road 1"),
    pytest.param([(300, -5, NO_LIMIT), (400, 0, NO_LIMIT)], 1.04, id="road 2", marks=ROAD_2),
    pytest.param([(400, -3, 62), (200, 2, 60), (300, -2, 65)], 1.00, id="road 3"),
    pytest.param([(200, 3, NO_LIMIT), (300, -3, NO_LIMIT), (200, 4, NO_LIMIT)], 1.02, id="road 4"),
])
def test_within_15_percent_of_talpac(sections, talpac_minutes):
    slices = [Slice(length, grade, 0, limit, length) for length, grade, limit in sections]
    minutes = drive(TRUCK, "loaded", slices, traction=0.60, driving=DRIVING).seconds / 60
    assert minutes == pytest.approx(talpac_minutes, rel=0.15)
