"""Milestone M7 tests: Chaotic 60m x 40m hall, spreading glass, observable-only multi-robot handoff (G11/G12), X1 emergency, and 3-robot concurrency."""

from __future__ import annotations

import json
from pathlib import Path
import time

import psutil

from robotics.controller.guard.guard import IndependentGuard
from robotics.controller.perception.fusion import SensorFusion
from robotics.controller.planning.kinematic_planner import KinematicPlanner, PlannerConfig
from robotics.sim.models import SceneConfig
from robotics.sim.sensors import SensorEmulator, make_forklift_rig
from robotics.sim.world import WarehouseSim

REPORTS_DIR = Path(__file__).resolve().parents[1] / "reports"


def _make_role_cmd(seq: int, sim_ns: int, speed: float, steer: float = 0.0, **extra) -> dict:
    cmd = {
        "version": "v1",
        "type": "ActuationV1",
        "issuer_role": "guard",
        "epoch": 1,
        "sequence": seq,
        "issued_sim_ns": sim_ns,
        "lease_end_ns": sim_ns + 25_000_000,
        "brake_demand": 1.0 if abs(speed) < 1e-4 else 0.0,
        "hold_state": "clear" if abs(speed) >= 1e-4 else "routine_yield",
        "speed_mps": round(float(speed), 4),
        "steering_rad": round(float(steer), 4),
        "reason_code": "m7_role_step",
    }
    cmd.update(extra)
    return cmd


def test_h1_g11_g12_spreading_glass_flagger_cleanup_observable_handoff() -> None:
    """Fragile crate breaks -> forklift wheels spread glass -> flagger deploys visible amber
    beacon -> approaching forklift observes beacon via camera (zero hidden messaging!) and yields
    -> cleanup robot sweeps the hazard back to clear.
    """
    cfg = SceneConfig(
        mode="warehouse60",
        include_fragile_crate=True,
        fragile_crate_pos=(12.0, 0.0),
        include_flagger_robot=True,
        include_cleanup_robot=True,
        include_extra_traffic=True,
        forklift_start=(6.0, 0.0, 0.0),
        flagger_start=(11.5, 0.8, -1.5708),
        cleanup_start=(16.5, 0.0, 3.14159),
        include_ball=False,
    )
    sim = WarehouseSim(cfg, epoch=1, seed=701)
    rig = make_forklift_rig()
    emu = SensorEmulator(sim, seed=1701)
    fusion = SensorFusion(1, start_pose=cfg.forklift_start)
    guard = IndependentGuard(1, rig)
    planner = KinematicPlanner(1, config=PlannerConfig(goal_x_m=46.0, park_x_m=42.5, pickup_x_m=5.0))

    try:
        # 1. Fragile crate shatters at (12.0, 0.0)
        sim.trigger_fragile_break(12.0, 0.0)
        area_spawn = sim.hazards.active_area_m2()
        assert area_spawn > 1.5

        # 2. Flagger deploys amber beacon and physical barrier; no hidden message sent to forklift!
        for _ in range(120):
            sim.submit_actuation(
                "flagger",
                _make_role_cmd(sim.tick + 1, sim.sim_ns, speed=0.0, beacon_target="amber", barrier_target="deploy"),
            )
            sim.step()

        # 3. Forklift advances purely on its own emulated sensors; must visually detect amber beacon
        saw_beacon = False
        yielded_to_beacon = False
        for step_k in range(800):
            if step_k % 20 == 0:
                samples, fb = emu.sample_all()
                st = fusion.update(sim.sim_ns, samples, fb)
                if st.beacon_visible_ahead:
                    saw_beacon = True
                prop = planner.propose(st, fusion.history_tensor(10))
                if prop["reason_code"] == "yield_visible_flagger_beacon":
                    yielded_to_beacon = True
                act = guard.step(current_sim_ns=sim.sim_ns, samples=samples, feedback=fb, proposal=prop)
                sim.submit_actuation("forklift", act)
            elif step_k % 4 == 0:
                samples, fb = emu.sample_all()
                act = guard.step(current_sim_ns=sim.sim_ns, samples=samples, feedback=fb, proposal=prop)
                sim.submit_actuation("forklift", act)
            sim.submit_actuation(
                "flagger",
                _make_role_cmd(sim.tick + 1, sim.sim_ns, speed=0.0, beacon_target="amber", barrier_target="deploy"),
            )
            sim.step()
            if yielded_to_beacon:
                break

        assert saw_beacon is True, "Forklift camera never detected visible flagger amber beacon"
        assert yielded_to_beacon is True, "Forklift failed to yield to visible flagger beacon"

        # 4. Simulate wheel spread across the patch (independent check) then cleanup sweeps to clear
        x = 10.5
        while x <= 14.5:
            sim.hazards.apply_wheel_contact(x, 0.0, speed_mps=1.0, wheel_id="traffic_cart", dt=0.05)
            x += 0.15
        area_spread = sim.hazards.active_area_m2()
        assert area_spread > area_spawn

        # Cleanup robot drives back and forth sweeping with sweeper_target="on"
        for sweep_pass in range(4):
            spd = 0.8 if sweep_pass % 2 == 0 else -0.8
            for _ in range(900):
                sim.submit_actuation("cleanup", _make_role_cmd(sim.tick + 1, sim.sim_ns, speed=spd, sweeper_target="on"))
                sim.step()
        area_after = sim.hazards.active_area_m2()
        assert area_after < area_spread * 0.60, f"Cleanup failed to reduce hazard: {area_spread:.2f} -> {area_after:.2f}"
    finally:
        emu.close()


def test_x1_combined_emergency_and_3robot_concurrency_budget() -> None:
    """X1 combined emergency (darkness + smoke + rack shake + extra traffic) with 3 concurrent robots."""
    proc = psutil.Process()
    cfg = SceneConfig(
        mode="warehouse60",
        include_extra_traffic=True,
        include_cleanup_robot=True,
        include_flagger_robot=True,
        rack_shake=True,
        include_ball=True,
        light_level=0.08,
    )
    sim = WarehouseSim(cfg, epoch=1, seed=702)
    sim.set_environment(light_level=0.08, smoke_density=0.70)
    rig = make_forklift_rig()
    emu = SensorEmulator(sim, seed=1702)
    guard = IndependentGuard(1, rig)

    t0 = time.perf_counter()
    prop = {
        "version": "v1",
        "type": "ProposalV1",
        "epoch": 1,
        "sequence": 1,
        "obs_cutoff_ns": 0,
        "intended_tick_ns": 0,
        "expiry_ns": 5_000_000_000,
        "speed_mps": 0.9,
        "steering_rad": 0.0,
        "candidate_id": "cand-fwd",
        "reason_code": "emergency_test",
    }
    try:
        for k in range(200):  # 1.0 sim second with 3 active robots + shaking rack
            sim.submit_actuation("cleanup", _make_role_cmd(sim.tick + 1, sim.sim_ns, speed=0.4, sweeper_target="on"))
            sim.submit_actuation("flagger", _make_role_cmd(sim.tick + 1, sim.sim_ns, speed=0.0, beacon_target="red", barrier_target="deploy"))
            if k % 4 == 0:
                samples, fb = emu.sample_all()
                act = guard.step(current_sim_ns=sim.sim_ns, samples=samples, feedback=fb, proposal=prop)
                sim.submit_actuation("forklift", act)
                assert act["brake_demand"] == 1.0, f"Expected X1 emergency brake, got {act}"
            shake = 0.08 * (1.0 if (k // 10) % 2 == 0 else -1.0)
            tf = sim.step(rack_shake_offset=shake)
        wall_s = time.perf_counter() - t0
        rss_mb = proc.memory_info().rss / (1024 * 1024)
        rtf = (sim.sim_ns / 1e9) / max(wall_s, 1e-6)
        assert tf["forklift_speed_mps"] < 0.05
        assert rss_mb < 2048.0

        REPORTS_DIR.mkdir(parents=True, exist_ok=True)
        (REPORTS_DIR / "m7-concurrency-report.json").write_text(
            json.dumps(
                {
                    "mode": "warehouse60_3robots_concurrent",
                    "sim_s": round(sim.sim_ns / 1e9, 3),
                    "wall_s": round(wall_s, 3),
                    "rtf": round(rtf, 2),
                    "rss_mb": round(rss_mb, 1),
                    "x1_stopped_safely": True,
                },
                indent=2,
            )
        )
    finally:
        emu.close()
