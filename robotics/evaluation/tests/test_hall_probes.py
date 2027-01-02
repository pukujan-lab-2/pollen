"""Exercise the actual guard inputs and the offline comparison without changing the live policy."""

import pytest

from robotics.evaluation.hall_probes import coverage, fixture, turn
from robotics.evaluation.red_team import scores
from robotics.sim.sensors import FaultConfig, SensorEmulator


@pytest.mark.parametrize("loaded", [False, True])
def test_full_circle_returns_at_three_metres(loaded):
    for low in (False, True):
        result = coverage(loaded, low)
        assert result["checked"] == 36
        assert not result["missed_deg"]


def test_pathfinding_work_does_not_change_guard_readings_or_sampling():
    sim = fixture()
    old = SensorEmulator(sim, seed=7)
    new = SensorEmulator(sim, seed=7)
    try:
        for i in range(12):
            planning = i % 5 == 0
            fault = FaultConfig(frozen_streams=frozenset({"lidar_16"}) if i in (3, 4) else frozenset())
            a, af = old.sample_all(faults=fault)
            b, bf = new.sample_all(faults=fault, planner_scan=planning)
            assert af == bf
            for original, compact in zip(a, b, strict=True):
                if original["stream"] == "lidar_16":
                    if planning:
                        assert compact["payload"]["scan_xy"] == original["payload"]["scan_xy"]
                    else:
                        assert "scan_xy" not in compact["payload"]
                        original = {
                            **original,
                            "payload": {k: v for k, v in original["payload"].items() if k != "scan_xy"},
                        }
                assert original == compact
            for _ in range(4):
                sim.step(observe=False)
    finally:
        old.close()
        new.close()


@pytest.mark.parametrize("side",[-1,1])
def test_guard_stops_for_either_side_and_allows_clear_turn(side):
    for y in (-1.0,0.9):
        blocked = turn(y*side, steer=.94*side)
        assert blocked["first_touch_s"] is None and blocked["first_brake_s"] == 0
    # Tail swings into the margin even though the current gap exceeds .50 m.
    swing = turn(-1.7*side, steer=.94*side)
    assert swing["first_touch_s"] is None and swing["first_brake_s"] is not None
    safe = turn(1.45*side, steer=.94*side)
    assert safe["first_touch_s"] is None and safe["first_brake_s"] is None
    assert safe["yaw_rad"] * side > 0.8


def test_range_scoring_does_not_count_close_readings_as_person_contacts():
    rows = [
        {"actual": 1.0, "last": 3.0, "H-JEPA": 1.0, "JEPA Dots 2": 1.0},
        {"actual": 4.0, "last": 3.0, "H-JEPA": 2.0, "JEPA Dots 2": 4.0},
    ]
    result = scores(rows)
    assert result["near"] == 1 and result["n"] == 2
    assert result["last"]["missed_near"] == 1
    assert result["H-JEPA"]["false_near"] == 1
    assert result["JEPA Dots 2"]["mae_m"] == 0
