"""Causal action tests and measurements from the integrated warehouse."""

import json

import numpy as np
import pytest

from robotics.controller.perception.fusion import PerceptionState
from robotics.controller.planning.predictive import (
    BASE,
    DOTS,
    POLICIES,
    H,
    PredictivePolicy,
)
from robotics.sim.sensors import FaultConfig
from robotics.viewer.server import TwinRuntime


class Distances:
    def __init__(self, expected):
        self.expected = expected

    def predict_clearance_m(self, history, actions):
        assert actions.shape == (3, 2)
        assert len(set(actions[:, 0])) == 3 and actions[-1, 0] == 0
        return self.expected


class ClearSurround:
    def forecast(self, state, tracked, menu):
        return [dict(gap_m=4.,breach_s=None) for _ in menu]


class Loads:
    def predict(self, history, actions):
        assert np.shape(history) == (5, 7) and np.shape(actions) == (3, 3)
        return np.array(
            [[[0.7, 0.32, 0.2]] * 2, [[0.45, 0.12, 0.1]] * 2, [[0.3, 0.01, 0]] * 2]
        )


def decision(name, predictions, v=1, rate=0, carry=False):
    state = PerceptionState(min_front_m=3, load_clamped=carry, support_kg=310, surround=np.empty((0,3)))
    prop = {
        "speed_mps": v,
        "steering_rad": 0.25,
        "lift_rate_mps": rate,
        "reason_code": "drive",
    }
    policy = PredictivePolicy(name)
    command = policy.choose(
        state,
        np.tile(state.to_feature_vector(), (10, 1)),
        prop,
        Distances(predictions),
        Loads(),
        ClearSurround(),
    )
    return command, policy.last


@pytest.mark.parametrize("name", [H, DOTS])
def test_changing_forecast_alone_changes_action_before_guard(name):
    assert decision(name, [5, 6, 7])[0]["speed_mps"] == 1
    assert decision(name, [1, 3, 4])[0]["speed_mps"] == 0.45
    assert decision(name, [1, 1.5, 4])[0]["speed_mps"] == 0
    assert decision(name, [1, 1, 1])[0]["speed_mps"] == 0.45
    # An ahead-only reading isn't a prediction of what's behind the truck.
    assert decision(name, [1, 1, 4], v=-0.5)[0]["speed_mps"] == -0.5
    assert (
        decision(name, [5, 6, 7], v=0, rate=0.4, carry=True)[0]["lift_rate_mps"] == 0.18
    )
    assert decision(name, [5, 6, 7], carry=True)[1]["reason"] == "forecast_turn"
    assert decision(name, [0.2, 1, 4], v=0)[0]["speed_mps"] == 0
    assert decision(BASE, None, carry=True)[0]["speed_mps"] == 1


def test_guard_has_last_word_and_complete_telemetry():
    class Capture:
        dropped = 0

        def __init__(self):
            self.rows = []

        def put(self, record):
            self.rows.append(record)

        def close(self):
            pass

        def status(self):
            return {}

    sink = Capture()
    runtime = TwinRuntime(auto_start=False, seed=71, recorder=sink)
    try:
        driver = runtime.drivers[0]
        driver.planner.propose = lambda s: driver.planner._build(
            s.sim_ns, 1, 0.1, "drive", "drive"
        )
        original = driver.emu.sample_all

        def packets(**kw):
            samples, fb = original(**kw)
            for p in samples:
                if p["stream"] == "lidar_16":
                    p["payload"]["min_front_m"] = 0.4
            return samples, fb

        driver.emu.sample_all = packets

        class Clear:
            def predict_clearance_m(self, h, a):
                return np.full(len(a), 10)

        runtime._predictors[H] = Clear()
        runtime._surround_models[H] = ClearSurround()
        runtime.step_once()
        tick = next(r for r in sink.rows if r["kind"] == "decision")
        assert tick["requested_mps"] == 1 and tick["command_mps"] == 0
        assert tick["brake"] == 1 and tick["detail"]["selection"]["policy"] == H
        assert tick["detail"]["selection"]["options"][0]["front_m"] == 10
        assert runtime.outcomes.counts[0]["guard_interventions"] == 1
        runtime._predictors.clear()
        runtime.step_once()
        runtime.step_once()
        assert driver.policy.last["choice"] == "unavailable"
        assert driver.proposal["speed_mps"] == 0
    finally:
        runtime.shutdown()


def test_mast_instrument_loss_vetoes_lift():
    runtime = TwinRuntime(auto_start=False, seed=9)
    try:
        driver = runtime.drivers[0]
        samples, feedback = driver.emu.sample_all(
            faults=FaultConfig(silent_streams=frozenset({"mast_load"}))
        )
        proposal = driver.planner.propose(driver.fusion.update(0, samples, feedback))
        cmd = driver.guard.step(
            current_sim_ns=0, samples=samples, feedback=feedback, proposal=proposal
        )
        assert (
            cmd["reason_code"] == "missing_load_reading"
            and cmd.get("lift_rate_mps", 0) == 0
        )
    finally:
        runtime.shutdown()


def test_all_three_refuse_mislabeled_overload_and_recover():
    runtime = TwinRuntime(auto_start=False, seed=55)
    try:
        assert all(t["ready"] for t in runtime.snapshot_payload()["meta"]["trucks"])
        rows = []
        for _ in range(20 * 38):
            frame = runtime.step_once()
            for t in runtime.sim.trucks:
                assert not (t.lot == 1 and t.carrying)
            rows.extend(r for r in runtime.outcomes.new if r["category"] == "pickup")
            if len(rows) == 6:
                break
        assert len(rows) == 6, rows
        for name in POLICIES:
            over, good = [row for row in rows if row["policy"] == name]
            assert over["refused"] and over["verdict"] == "pass"
            assert over["actual_kg"] == 800 and over["label_kg"] == 400
            assert not good["refused"] and good["verdict"] == "pass"
        json.dumps(frame, allow_nan=False)
        assert all(
            "actual_kg" not in json.dumps(d.policy.last) for d in runtime.drivers
        )
        assert runtime.drivers[2].policy.last["options"] == []
    finally:
        runtime.shutdown()


def test_motion_at_contact_separate_from_brake_and_repeat_touch():
    runtime = TwinRuntime(auto_start=False, seed=72)
    try:
        cases = runtime.outcomes
        for i, v in enumerate([0.01, 0.27], 1):
            hit = {
                "truck": i,
                "person": "fixture",
                "sim_ns": 0,
                "point_speed_mps": v,
                "brake_demand": 1,
            }
            cases.contact(hit)
            cases.contact(dict(hit, sim_ns=1))
        runtime.sim.sim_ns = 2_000_000_000
        cases.observe(runtime.sim, runtime.drivers, [0] * 3)
        assert (
            cases.counts[0]["encounter_review"] == 1
            and not cases.counts[0]["encounter_fail"]
        )
        assert (
            cases.counts[1]["encounter_fail"] == 1
            and cases.counts[1]["braked_contacts"] == 2
        )
    finally:
        runtime.shutdown()


def test_restock_does_not_turn_delivery_into_drop():
    runtime = TwinRuntime(auto_start=False, seed=73, first_load=(360, 360))
    try:
        outcomes, sim = runtime.outcomes, runtime.sim
        truck, other = sim.trucks[:2]
        truck.carrying = other.carrying = True
        outcomes.observe(sim, runtime.drivers, [0] * 3)
        truck.carrying = other.carrying = False
        sim.sim_ns = 50_000_000
        outcomes.observe(sim, runtime.drivers, [0] * 3)
        truck.delivered = True
        sim.sim_ns = 100_000_000
        outcomes.observe(sim, runtime.drivers, [1, 0, 0])
        truck.delivered = False
        sim.sim_ns = 2_000_000_000
        outcomes.observe(sim, runtime.drivers, [1, 0, 0])
        assert outcomes.counts[0]["job_pass"] == 1
        assert outcomes.counts[0]["unsupported_fail"] == 0
        assert outcomes.counts[1]["unsupported_fail"] == 1
    finally:
        runtime.shutdown()


def test_score_load_only_for_the_approved_uninterrupted_action():
    runtime = TwinRuntime(auto_start=False, seed=74)
    try:
        driver = runtime.drivers[0]
        state = driver.fusion.state
        state.support_kg = 350
        state.load_clamped = True
        state.pressure_pa = 3e6
        state.speed_mps = 1
        state.yaw_rate = 0.09
        option = {"pressure_mpa": 5, "lateral_mps2": 0.1, "travel_m": 0.4}
        driver.policy.last = {"choice": "planned", "options": [option]}
        cmd = {"lift_rate_mps": 0.4}
        score = runtime.outcomes.score_load
        score(driver, cmd, True, False)
        state.sim_ns = 500_000_000
        state.pressure_pa = 5e6
        score(driver, cmd, True, False)
        state.sim_ns = 1_000_000_000
        state.pressure_pa = 4e6
        state.fork_height_m = 0.35
        match = score(driver, cmd, True, False)
        assert match["origin_ns"] == 0 and match["pressure_mpa"] == 5
        score(driver, {}, False, True)
        state.sim_ns = 1_500_000_000
        assert score(driver, cmd, True, False) is None
        counts = runtime.outcomes.counts[0]
        assert counts["load_scored"] == 1 and counts["load_excluded"] == 2
        assert counts["load_abs_travel_m"] == pytest.approx(0.05)
    finally:
        runtime.shutdown()
