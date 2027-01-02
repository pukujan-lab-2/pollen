"""Regression tests for full vehicle clearance using onboard data and a separate scorer."""

import json
import math
from pathlib import Path

import mujoco
import numpy as np
import pytest

from robotics.controller.clearance import polar_points
from robotics.controller.guard.sweep import SweepGuard
from robotics.controller.perception.fusion import PerceptionState
from robotics.controller.planning.predictive import BASE, DOTS, H, PredictivePolicy
from robotics.controller.prediction.surround import SurroundPredictor
from robotics.evaluation.hall_probes import fixture, person
from robotics.sim.sensors import make_forklift_rig
from robotics.viewer.failures import ContactLog
from robotics.viewer.outcomes import Outcomes
from robotics.viewer.server import CKPT_DIR, TruckDriver

LIMITS = make_forklift_rig(mast=True)["nominal_limits"]
FB = {
    "wheel_speed_mps": 0.0,
    "imu_gyro_rps": [0.0, 0.0, 0.0],
    "fork_height_m": 0.28,
    "clamp_closed_frac": 0.0,
}
FORWARD = {"speed_mps": 1.0, "steering_rad": 0.0, "lift_rate_mps": 0.0}
SCAN = {"polar_36_m": [20.0] * 36, "surround_mm": []}


@pytest.mark.parametrize("loaded", [False, True])
def test_physical_inspector_at_35_cm_in_every_direction(loaded):
    """Place the person by solver geometry, then give the guard only real rig packets."""
    sim = fixture()
    driver = TruckDriver(sim, 55, sim.trucks[0])
    try:
        sim.data.joint("mast_lift").qpos[0] = 0.28
        if loaded:
            sim.data.joint("cargo_free").qpos[:] = (27.53, 0, 0.494, 1, 0, 0, 0)
            sim.trucks[0].carrying = True
            sim.data.eq_active[0] = True
        contacts = ContactLog(sim, 55, None)
        pairs = [
            (int(a), int(b))
            for a, (_, cargo) in contacts.rigs.items()
            for b, (name, _) in contacts.people.items()
            if (loaded or not cargo) and name == "ped_1"
        ]
        for degrees in range(0, 360, 10):
            angle = math.radians(degrees)
            lo, hi = 0.6, 3.25
            for _ in range(12):
                radius = (lo + hi) / 2
                person(sim, 26 + radius * math.cos(angle), radius * math.sin(angle))
                gap = min(
                    mujoco.mj_geomDistance(sim.model, sim.data, a, b, 1.0, None)
                    for a, b in pairs
                )
                if gap < 0.35:
                    lo = radius
                else:
                    hi = radius
            assert gap == pytest.approx(0.35, abs=0.001)
            samples, fb = driver.emu.sample_all()
            scan = next(s["payload"] for s in samples if s["stream"] == "lidar_16")
            guard = SweepGuard()
            reason = guard.check(0, scan, fb, dict(FORWARD, speed_mps=-0.4), LIMITS)
            assert reason == "surround_stop" and guard.last["gap_m"] < 0.5, degrees
    finally:
        driver.emu.close()


@pytest.mark.parametrize("v", [-1.0, 0.0, 1.0])
@pytest.mark.parametrize(
    "point", [(-1550, 0, 800), (0, 900, 500), (0, -900, 500), (2270, 220, 400)]
)
def test_all_sides_protected_in_either_gear_and_at_rest(point, v):
    s = SweepGuard()
    assert (
        s.check(
            0,
            dict(SCAN, surround_mm=list(point)),
            FB,
            dict(FORWARD, speed_mps=v),
            LIMITS,
        )
        == "surround_stop"
    )
    assert s.last["gap_m"] < 0.5


def test_overhead_load_and_vertical_motion():
    scan = dict(SCAN, surround_mm=[1500, 950, 2300])
    assert SweepGuard().check(0, scan, FB, FORWARD, LIMITS) is None
    loaded = dict(FB, clamp_closed_frac=0.9)
    assert SweepGuard().check(0, scan, loaded, FORWARD, LIMITS) is None
    assert (
        SweepGuard().check(0, scan, dict(loaded, fork_height_m=1.0), FORWARD, LIMITS)
        == "surround_stop"
    )
    # A lift can lose clearance without horizontal travel.
    above = dict(SCAN, surround_mm=[1550, 0, 2380])
    cmd = dict(FORWARD, speed_mps=0.0, lift_rate_mps=0.48)
    guard = SweepGuard()
    assert guard.check(0, above, loaded, cmd, LIMITS) == "surround_stop"
    assert guard.last["gap_m"] > 0.5 and guard.last["sweep_m"] < 0.5


def test_previous_gear_momentum_when_requesting_forward():
    scan = dict(SCAN, surround_mm=[-2100, 0, 850])
    guard = SweepGuard()
    assert (
        guard.check(0, scan, dict(FB, wheel_speed_mps=-1.0), FORWARD, LIMITS)
        == "surround_stop"
    )
    assert guard.last["bearing"] == "rear" and guard.last["gap_m"] > 0.5


def test_closing_on_other_side_of_nearer_static_obstacle():
    g = SweepGuard()
    for i in range(7):
        scan = dict(SCAN, surround_mm=[0, 1180, 800, 0, -1820 + i * 70, 800])
        reason = g.check(i * 20_000_000, scan, FB, FORWARD, LIMITS)
    assert reason == "surround_intrusion" and g.last["bearing"] == "right"


def test_missing_invalid_scan_and_interrupted_hold():
    for broken in [
        {"polar_36_m": [20] * 36},
        dict(SCAN, surround_mm=[2, 3]),
        dict(SCAN, surround_mm=[0, float("nan"), 900]),
        dict(SCAN, polar_36_m=[1.0] * 36),
        dict(SCAN, polar_36_m=[20] * 35),
    ]:
        s = SweepGuard()
        assert s.check(0, broken, FB, FORWARD, LIMITS) == "missing_surround"
        assert s.check(20_000_000, SCAN, FB, FORWARD, LIMITS) == "surround_wait"
        assert s.check(2_000_000_000, SCAN, FB, FORWARD, LIMITS) == "surround_wait"
        for i in range(1, 50):
            assert (
                s.check(2_000_000_000 + i * 20_000_000, SCAN, FB, FORWARD, LIMITS)
                == "surround_wait"
            )
        assert s.check(3_000_000_000, SCAN, FB, FORWARD, LIMITS) is None


def test_replay_legacy_close_pass_decisions():
    # Two separate 10 Hz clips recorded before 3D returns were available.
    # Project sector endpoints and midpoints. This cannot replay the physics.
    clips = json.loads(
        (Path(__file__).parent / "fixtures" / "truck1-close-passes.json").read_text()
    )
    checks = {}
    for i, row in enumerate(clips):
        if i in (0, 10):
            s = SweepGuard()
        fb = {
            "wheel_speed_mps": row["speed_mps"],
            "imu_gyro_rps": [0, 0, row["yaw"]],
            "fork_height_m": row["height"],
            "clamp_closed_frac": row["clamp"],
        }
        lidar = {
            "polar_36_m": row["polar"],
            "surround_mm": np.rint(polar_points(row["polar"]) * 1000)
            .astype(int)
            .ravel()
            .tolist(),
        }
        cmd = {"speed_mps": row["command_mps"], "steering_rad": row["steering_rad"]}
        ns = int(row["sim_ns"])
        s.check(ns, lidar, fb, cmd, LIMITS)
        checks[ns // 1_000_000] = s.last
    assert (
        clips[6]["front_m"] > 14 and clips[6]["speed_mps"] > 1 and not clips[6]["brake"]
    )
    assert checks[736600]["reason"] == "surround_intrusion"
    assert (
        checks[737100]["bearing"] == "rear left"
        and checks[737100]["reason"] == "surround_stop"
    )
    assert checks[744400]["reason"] == "surround_stop"
    assert all(checks[ms]["reason"] for ms in range(744400, 745401, 100))


@pytest.mark.parametrize("name,stem", [(H, "h_jepa"), (DOTS, "jepa_dots2")])
def test_actual_onnx_revises_reverse_command_for_rear_gap(name, stem):
    state = PerceptionState(surround=np.array([[-2.75, 0.0, 0.75]]))
    original = dict(FORWARD, speed_mps=-0.85, reason_code="test")
    policy = PredictivePolicy(name)
    model = SurroundPredictor(CKPT_DIR / (stem + "_surround.onnx"))
    command = policy.choose(state, None, original, None, None, model)
    plan, slow, hold = policy.last["options"]
    assert plan["bearing"] == "rear" and plan["gap_m"] < 0.5 and hold["gap_m"] > 1.0
    assert plan["gap_m"] < slow["gap_m"] < hold["gap_m"]
    assert command["speed_mps"] > -0.85 and command["reason_code"].startswith(
        "forecast_surround"
    )
    assert (
        PredictivePolicy(BASE).choose(state, None, original, None, None, model)
        == original
    )
    assert (
        policy.choose(state, None, original, None, None, None)["reason_code"]
        == "predictor_unavailable"
    )


@pytest.mark.parametrize("moving,verdict", [(True, "fail"), (False, "review")])
def test_closing_without_contact_cannot_pass(moving, verdict):
    sim = fixture()
    driver = TruckDriver(sim, 55, sim.trucks[0])
    try:
        people = ContactLog(sim, 55, None)
        outcomes = Outcomes(sim, [driver], people)
        # Inspector approaching the back corner, truck either moving or held.
        person(sim, 24.63, 0.90)
        sim.data.joint("fork_x").qvel[0] = 1.15 if moving else 0.0
        sim.data.joint("ped_1_y").qvel[0] = -2.2
        sim.data.joint("ped_1_x").qvel[0] = 1.2
        mujoco.mj_forward(sim.model, sim.data)
        sim.sim_ns = sim.step_ns
        outcomes.observe(sim, [driver], [0])
        outcomes.check_proximity(sim)
        person(sim, 20.0, 0.0)
        sim.sim_ns = 1_100_000_000
        outcomes.observe(sim, [driver], [0])
        event = outcomes.last_near[0]
        assert (
            event["verdict"] == verdict and event["near_miss"] and not event["contact"]
        )
        assert (
            0 < event["closest"]["gap_m"] < 0.5 and event["exposure_ns"] == sim.step_ns
        )
        assert people.count == 0 and outcomes.invalid_job[0] is moving
        assert not outcomes.counts[0]["encounter_pass"]
        if moving:
            assert event["moving_approach"]["point_speed_mps"] >= 0.05
            assert event["moving_approach"]["closing_mps"] > 0
    finally:
        driver.emu.close()


def test_matching_guard_stop_is_not_credited_to_predictor():
    sim = fixture()
    driver = TruckDriver(sim, 55, sim.trucks[0], H)
    try:
        outcomes = Outcomes(sim, [driver], ContactLog(sim, 55, None))
        driver.policy.last = {
            "options": [],
            "choice": "hold",
            "reason": "forecast_surround_hold",
        }
        driver.proposal = {"speed_mps": 0.0}
        driver.trace.samples.append({"front_m": None})
        outcomes.command(
            driver, {"speed_mps": 0.0, "hold_state": "routine_yield"}, True
        )
        assert outcomes.counts[0]["matching_guard_holds"] == 1
        assert not outcomes.counts[0]["executed_revisions"]
        outcomes.command(driver, {"speed_mps": 0.0, "hold_state": "clear"}, True)
        assert outcomes.counts[0]["executed_revisions"] == 1
    finally:
        driver.emu.close()


def test_silent_scan_brakes_and_fresh_scan_must_wait():
    sim = fixture()
    driver = TruckDriver(sim, 55, sim.trucks[0])
    try:
        for i, expected in enumerate(("missing_stream_lidar_16", "surround_wait")):
            samples, feedback = driver.emu.sample_all()
            if i == 0:
                samples = [s for s in samples if s["stream"] != "lidar_16"]
            proposal = driver.planner._build(sim.sim_ns, 0.2, 0.0, "test", "turn_probe")
            act = driver.guard.step(
                current_sim_ns=sim.sim_ns,
                samples=samples,
                feedback=feedback,
                proposal=proposal,
            )
            assert act["reason_code"] == expected and act["brake_demand"] == 1.0
            for _ in range(4):
                sim.step(observe=False)
    finally:
        driver.emu.close()
