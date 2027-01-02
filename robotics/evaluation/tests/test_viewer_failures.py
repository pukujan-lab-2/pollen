"""Offline, reproducible contact fixtures. No viewer control for forcing a hit."""

import json
import math

import mujoco
import pytest

from robotics.controller.perception.fusion import PerceptionState
from robotics.viewer.failures import ForecastTrace
from robotics.viewer.server import TwinRuntime


@pytest.fixture
def hall(tmp_path):
    runtime = TwinRuntime(auto_start=False, seed=55, failure_dir=tmp_path)
    try:
        yield runtime
    finally:
        runtime.shutdown()


def coast_towards_inspector(sim, index, *, gap=0.03, speed=0.96):
    """Place the inspector just behind a coasting truck, without any overlap."""
    x, y, heading = sim.forklift_pose(index)
    prefix = sim.trucks[index].prefix
    chassis = sim.model.geom(prefix + "fork_chassis")
    distance = chassis.size[0] - chassis.pos[0] + sim.model.geom("ped_1_geom").size[0] + gap
    pos = sim.body_pos("ped_1")
    for i, (axis, unit) in enumerate(zip("xy", (math.cos(heading), math.sin(heading)))):
        person = sim.data.joint("ped_1_" + axis)
        person.qpos[0] += (x, y)[i] - distance * unit - pos[i]
        person.qvel[0] = 0
        sim.data.joint(prefix + "fork_" + axis).qvel[0] = -speed * unit
    mujoco.mj_forward(sim.model, sim.data)


def test_hit_between_observer_frames_counts_once_and_persists(hall):
    coast_towards_inspector(hall.sim, 0)
    first = hall.step_once()["meta"]["failures"]
    assert first["count"] == 1
    assert first["latest"]["brake_demand"] == 1
    assert 0 < first["latest"]["sim_ns"] < hall.sim.sim_ns
    for _ in range(16):
        hall.step_once()
    assert hall.snapshot_payload()["meta"]["failures"] == first
    (event,) = hall.failure_payload()["events"]
    assert (event["truck"], event["side"], event["person"]) == (1, "rear", "ped_1")
    assert event["initial_force_n"] > 0 and event["closing_speed_mps"] > 0
    assert event["forecast_for_last_scan"] is None
    assert json.loads(hall.failures.path.read_text()) == event
    coast_towards_inspector(hall.sim, 0)
    for _ in range(3):
        hall.step_once()
    assert [e["id"] for e in hall.failure_payload()["events"]] == [2, 1]
    assert len(hall.failures.path.read_text().splitlines()) == 2


@pytest.mark.parametrize("index", [1, 2])
def test_following_another_truck_does_not_hide_its_failure(hall, index):
    for _ in range(30):
        hall.step_once()
    assert hall.failures.count == 0
    prior = hall.drivers[index].trace.samples[5]
    coast_towards_inspector(hall.sim, index)
    for _ in range(3):
        hall.step_once()
    (event,) = hall.failure_payload()["events"]
    assert event["truck"] == index + 1 and event["side"] == "rear"
    assert event["forecast_for_last_scan"] == prior
    assert prior["sim_ns"] == event["samples"][-1]["sim_ns"] - 1_000_000_000
    assert prior["forecast_front_1s_m"].keys() == hall._predictors.keys()
    assert all(e["sim_ns"] <= event["sim_ns"] for e in event["samples"])
    assert all(
        t["forecast_errors"].keys() == hall._predictors.keys()
        for t in hall.snapshot_payload()["meta"]["trucks"]
    )


def test_near_pass_and_braking_do_not_count_even_without_models(hall):
    hall._predictors.clear()
    coast_towards_inspector(hall.sim, 0, gap=0.28)
    for _ in range(6):
        hall.step_once()
    assert hall.failures.count == 0
    assert not hall.failures.path.exists()
    coast_towards_inspector(hall.sim, 0)
    for _ in range(3):
        hall.step_once()
    (event,) = hall.failure_payload()["events"]
    assert not event["samples"][-1]["forecast_front_1s_m"]


def test_side_of_carried_pallet_counts_as_part_of_truck(hall):
    sim = hall.sim
    # Wait for actual withdrawal. Safety holds can keep the load above
    # the shelf past the former 25 s fixture cutoff.
    for _ in range(20 * 60):
        hall.step_once()
        if sim.trucks[0].carrying and sim.forklift_pose()[1] < 3:
            break
    assert sim.trucks[0].carrying and sim.forklift_pose()[1] < 3 and not hall.failures.count
    # Walk up to the exposed right edge only after the load clears the deck.
    center = sim.data.geom("pallet_base").xpos.copy()
    pos = sim.body_pos("ped_1")
    offset = sim.model.geom("pallet_base").size[1] + sim.model.geom("ped_1_geom").size[0] + 0.013
    for i, axis in enumerate("xy"):
        joint = sim.data.joint("ped_1_" + axis)
        joint.qpos[0] += center[i] - pos[i] + (offset if i == 0 else 0)
        joint.qvel[0] = -1.45 if i == 0 else 0
    mujoco.mj_forward(sim.model, sim.data)
    for _ in range(3):
        hall.step_once()
    (event,) = hall.failure_payload()["events"]
    assert event["carried_load"] and event["side"] == "right" and event["truck"] == 1
    assert len(event["samples"]) == 21


def test_disk_error_leaves_contact_available_for_download(hall, tmp_path):
    hall.failures.path = tmp_path  # A directory cannot be opened for append.
    coast_towards_inspector(hall.sim, 0)
    frame = hall.step_once()
    assert frame["meta"]["failures"]["write_failed"]
    assert hall.failure_payload()["events"][0]["person"] == "ped_1"
    assert hall.step_once()["observer"]["sim_ns"] > frame["observer"]["sim_ns"]


def test_score_matches_by_time_ignoring_stale_and_missing_targets():
    trace = ForecastTrace()
    act = {"speed_mps": 0, "steering_rad": 0, "brake_demand": 1, "reason_code": "test"}

    def add(ms, front, forecasts, valid=True):
        state = PerceptionState(sim_ns=ms * 1_000_000, min_front_m=front)
        trace.sample(state, act, forecasts, valid_lidar=valid)

    add(0, 20, {"A": 3, "B": 5})
    add(100, 6, {"A": 11})
    add(200, 2, {"A": 8})
    add(900, 7, {})
    assert not trace.scores()
    add(1000, 2, {"A": 17})
    assert trace.history[-1] == {"ms": 1000, "front": 2, "expected": {"A": 3, "B": 5}}
    add(1100, 20, {}, valid=False)
    assert trace.history[-1]["front"] is None
    add(1200, 11, {})
    add(1400, 1, {})
    assert trace.scores() == {"A": {"n": 2, "mae_m": 2}, "B": {"n": 1, "mae_m": 3}}
    assert trace.history[-1]["expected"] == {}
    for i in range(150):
        add(1500 + i * 100, 5, {})
    assert len(trace.history) == 121
    assert trace.history[-1]["ms"] - trace.history[0]["ms"] == 12_000
