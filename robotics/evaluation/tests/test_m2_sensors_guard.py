"""Milestone M2 tests: Sensor response (G2), low-target blind-spot coverage (G3), and F1/F2 fault drills."""

from __future__ import annotations

import numpy as np

from robotics.controller.guard.guard import IndependentGuard
from robotics.controller.perception.fusion import SensorFusion
from robotics.sim.models import SceneConfig
from robotics.sim.sensors import FaultConfig, SensorEmulator, make_forklift_rig
from robotics.sim.world import WarehouseSim


def _valid_proposal(sim_ns: int, seq: int = 1, speed: float = 0.9) -> dict:
    return {
        "version": "v1",
        "type": "ProposalV1",
        "epoch": 1,
        "sequence": seq,
        "obs_cutoff_ns": max(0, sim_ns - 5_000_000),
        "intended_tick_ns": sim_ns,
        "expiry_ns": sim_ns + 100_000_000,
        "speed_mps": speed,
        "steering_rad": 0.0,
        "candidate_id": "cand-fwd",
        "reason_code": "nominal_cruise",
    }


def test_g2_lidar_noise_statistics_and_range_accuracy() -> None:
    sim = WarehouseSim(SceneConfig(include_ball=False, include_pedestrian=False))
    emu = SensorEmulator(sim, seed=777)
    try:
        samples = []
        for _ in range(160):
            p = emu.cast_lidar_16()
            samples.extend(p["noise_samples_raw"])
        arr = np.array(samples, dtype=np.float64)
        assert arr.size >= 10_000
        # Mean within 3 SE of fixed bias draw; std within 5% of 0.01 m
        assert abs(float(arr.mean()) - emu._fixed_lidar_bias_m) <= 3.0 * (0.01 / np.sqrt(arr.size))
        assert abs(float(arr.std()) - 0.01) / 0.01 <= 0.05
    finally:
        emu.close()


def test_g3_16_layer_lidar_detects_low_15cm_obstacle_and_prone_person() -> None:
    # Low 0.16m box directly ahead at 3.0 m from forklift at x=2.0 -> x=5.0? Put at x=4.0 (2m ahead)
    sim_low = WarehouseSim(
        SceneConfig(include_unknown_low_box=True, unknown_box_pos=(4.0, 0.0), include_ball=False)
    )
    emu_low = SensorEmulator(sim_low, seed=10)
    try:
        p = emu_low.cast_lidar_16()
        assert p["low_obstacle_hit_count"] > 0, "16-layer LiDAR missed 0.16 m low object ahead"
        assert p["min_front_m"] < 2.5, f"Expected front detection < 2.5 m, got {p['min_front_m']}"
    finally:
        emu_low.close()

    # Prone person lying at floor height ahead at x=4.2
    sim_prone = WarehouseSim(
        SceneConfig(include_pedestrian=True, pedestrian_profile="prone", pedestrian_start=(4.2, 0.0), include_ball=False)
    )
    emu_prone = SensorEmulator(sim_prone, seed=11)
    try:
        p = emu_prone.cast_lidar_16()
        assert p["low_obstacle_hit_count"] > 0, "16-layer LiDAR missed prone person ahead"
        assert p["min_front_m"] < 2.6
    finally:
        emu_prone.close()


def test_f1_f2_guard_stops_on_silent_frozen_dark_and_imu_shock_faults() -> None:
    rig = make_forklift_rig()
    sim = WarehouseSim(SceneConfig(include_ball=False))
    emu = SensorEmulator(sim, seed=303)
    try:
        # Advance time to 0.5 s
        for _ in range(100):
            sim.step()

        # 1. Clean tick -> proposal accepted
        guard = IndependentGuard(1, rig)
        s_ok, fb_ok = emu.sample_all()
        out_ok = guard.step(current_sim_ns=sim.sim_ns, samples=s_ok, feedback=fb_ok, proposal=_valid_proposal(sim.sim_ns))
        assert out_ok["hold_state"] == "clear"
        assert out_ok["speed_mps"] > 0.0

        # 2. Silent LiDAR -> brakes
        s_sil, fb_sil = emu.sample_all(faults=FaultConfig(silent_streams=frozenset({"lidar_16"})))
        out_sil = guard.step(current_sim_ns=sim.sim_ns, samples=s_sil, feedback=fb_sil, proposal=_valid_proposal(sim.sim_ns))
        assert out_sil["brake_demand"] == 1.0
        assert out_sil["reason_code"] == "missing_stream_lidar_16"

        # 3. Frozen camera stream (3 repeated identical packets) -> brakes
        guard_f = IndependentGuard(1, rig)
        for _ in range(3):
            sim.step()
            s_fr, fb_fr = emu.sample_all(faults=FaultConfig(frozen_streams=frozenset({"cameras_surround"})))
            out_fr = guard_f.step(current_sim_ns=sim.sim_ns, samples=s_fr, feedback=fb_fr, proposal=_valid_proposal(sim.sim_ns))
        assert out_fr["brake_demand"] == 1.0
        assert "cameras_surround" in out_fr["reason_code"]

        # 4. Lights out -> brakes on darkness
        s_dk, fb_dk = emu.sample_all(faults=FaultConfig(drop_camera_light=True))
        out_dk = guard.step(current_sim_ns=sim.sim_ns, samples=s_dk, feedback=fb_dk, proposal=_valid_proposal(sim.sim_ns))
        assert out_dk["brake_demand"] == 1.0
        assert out_dk["reason_code"] == "low_visibility_darkness"

        # 5. IMU shock -> latched_fault (stays held even after healthy samples return!)
        s_sh, fb_sh = emu.sample_all(faults=FaultConfig(imu_shock_spike=32.0))
        out_sh = guard.step(current_sim_ns=sim.sim_ns, samples=s_sh, feedback=fb_sh, proposal=_valid_proposal(sim.sim_ns))
        assert out_sh["hold_state"] == "latched_fault"
        assert out_sh["reason_code"] == "imu_shock_detected"
        # Next healthy tick must remain latched
        s_h2, fb_h2 = emu.sample_all()
        out_h2 = guard.step(current_sim_ns=sim.sim_ns, samples=s_h2, feedback=fb_h2, proposal=_valid_proposal(sim.sim_ns))
        assert out_h2["hold_state"] == "latched_fault"
        assert out_h2["speed_mps"] == 0.0
    finally:
        emu.close()


def test_g1_fusion_is_deterministic_and_ignores_hidden_state() -> None:
    sim = WarehouseSim(SceneConfig(include_ball=False))
    emu = SensorEmulator(sim, seed=404)
    try:
        for _ in range(50):
            sim.step()
        samples, fb = emu.sample_all()
        f1 = SensorFusion(1, start_pose=(2.0, 0.0, 0.0))
        f2 = SensorFusion(1, start_pose=(2.0, 0.0, 0.0))
        v1 = f1.update(sim.sim_ns, samples, fb).to_feature_vector()
        v2 = f2.update(sim.sim_ns, samples, fb).to_feature_vector()
        assert np.array_equal(v1, v2)
        assert v1.shape == (52,)
        assert np.all(np.isfinite(v1))
    finally:
        emu.close()
