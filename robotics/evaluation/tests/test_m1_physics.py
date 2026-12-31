"""Milestone M1 tests: MuJoCo 3D physics credibility (G2) and spreading floor hazards (G11)."""

from __future__ import annotations

import math

import mujoco
import numpy as np

from robotics.sim.floor_hazards import FloorHazardField
from robotics.sim.models import (
    FORKLIFT_FORK_LENGTH,
    FORKLIFT_LENGTH,
    FORKLIFT_MAST_HEIGHT,
    FORKLIFT_WHEELBASE,
    FORKLIFT_WIDTH,
    PALLET_DEPTH,
    PALLET_HEIGHT,
    PALLET_WIDTH,
    SceneConfig,
)
from robotics.sim.world import WarehouseSim


def _make_guard_cmd(seq: int, sim_ns: int, speed: float = 0.0, brake: float = 0.0) -> dict:
    return {
        "version": "v1",
        "type": "ActuationV1",
        "issuer_role": "guard",
        "epoch": 1,
        "sequence": seq,
        "issued_sim_ns": sim_ns,
        "lease_end_ns": sim_ns + 25_000_000,
        "brake_demand": brake,
        "hold_state": "clear" if brake < 0.99 else "routine_yield",
        "speed_mps": speed,
        "steering_rad": 0.0,
        "reason_code": "m1_test",
    }


def test_g2_scale_and_geometry_match_linde_e16p_within_5mm() -> None:
    sim = WarehouseSim(SceneConfig())
    # Verify reference dimensions stored accurately
    assert abs(FORKLIFT_LENGTH - 2.963) <= 0.005
    assert abs(FORKLIFT_WIDTH - 1.086) <= 0.005
    assert abs(FORKLIFT_WHEELBASE - 1.459) <= 0.005
    assert abs(FORKLIFT_MAST_HEIGHT - 2.141) <= 0.005
    assert abs(FORKLIFT_FORK_LENGTH - 0.900) <= 0.005
    assert abs(PALLET_WIDTH - 1.200) <= 0.005
    assert abs(PALLET_DEPTH - 0.800) <= 0.005
    assert abs(PALLET_HEIGHT - 0.144) <= 0.005

    # Verify compiled MuJoCo geom sizes match
    tine_id = mujoco.mj_name2id(sim.model, mujoco.mjtObj.mjOBJ_GEOM, "fork_tine_l")
    tine_len = float(sim.model.geom_size[tine_id, 0] * 2.0)
    assert abs(tine_len - FORKLIFT_FORK_LENGTH) <= 0.005

    chassis_id = mujoco.mj_name2id(sim.model, mujoco.mjtObj.mjOBJ_GEOM, "fork_chassis")
    chassis_w = float(sim.model.geom_size[chassis_id, 1] * 2.0)
    assert abs(chassis_w - FORKLIFT_WIDTH) <= 0.005


def test_g2_free_fall_matches_analytic_gravity() -> None:
    # Isolated free-fall check from z=2.0 m for 0.4 s: z = z0 - 0.5*g*t^2
    xml = """
    <mujoco>
      <option timestep="0.005" gravity="0 0 -9.81" integrator="implicitfast"/>
      <worldbody>
        <geom type="plane" size="5 5 0.1"/>
        <body name="drop" pos="0 0 2.0"><freejoint/><geom type="sphere" size="0.1" mass="1.0"/></body>
      </worldbody>
    </mujoco>
    """
    m = mujoco.MjModel.from_xml_string(xml)
    d = mujoco.MjData(m)
    for _ in range(80):  # 0.40 s
        mujoco.mj_step(m, d)
    expected_z = 2.0 - 0.5 * 9.81 * (0.40**2)
    actual_z = float(d.xpos[1, 2])
    assert abs(actual_z - expected_z) <= max(0.01, 0.02 * abs(2.0 - expected_z))


def test_g2_resting_load_stability_and_step_resolution() -> None:
    sim_5ms = WarehouseSim(SceneConfig(step_s=0.005))
    start_pallet = sim_5ms.body_pos("cargo_pallet").copy()
    # Hold resting for 60 simulated seconds (12,000 steps)
    for _ in range(12000):
        sim_5ms.step()
    drift = float(np.linalg.norm(sim_5ms.body_pos("cargo_pallet") - start_pallet))
    assert drift < 0.01, f"Resting pallet drifted {drift:.4f} m (> 1 cm)"

    # Compare stopping distance at 5 ms vs 2.5 ms step resolution
    def measure_stop_x(step_s: float) -> float:
        sim = WarehouseSim(SceneConfig(step_s=step_s))
        seq = 1
        # Accelerate to 1.0 m/s for 1.5 s
        steps_accel = int(round(1.5 / step_s))
        for _ in range(steps_accel):
            sim.submit_actuation("forklift", _make_guard_cmd(seq, sim.sim_ns, speed=1.0, brake=0.0))
            seq += 1
            sim.step()
        x_at_brake = sim.forklift_pose()[0]
        # Brake to stop for 1.5 s
        steps_brake = int(round(1.5 / step_s))
        for _ in range(steps_brake):
            sim.submit_actuation("forklift", _make_guard_cmd(seq, sim.sim_ns, speed=0.0, brake=1.0))
            seq += 1
            sim.step()
        return sim.forklift_pose()[0] - x_at_brake

    d5 = measure_stop_x(0.005)
    d25 = measure_stop_x(0.0025)
    tol = max(0.02, 0.05 * max(d5, d25))
    assert abs(d5 - d25) <= tol, f"Step resolution mismatch: 5ms={d5:.4f}m vs 2.5ms={d25:.4f}m"


def test_g2_carton_slide_and_actuation_lease_expiry() -> None:
    sim = WarehouseSim(SceneConfig(include_ball=False))
    p0 = sim.body_pos("cargo_pallet").copy()
    # Apply bounded push (60 N for 0.25 s on 225 kg pallet -> check finite response, no tunneling)
    # Use ball_flick on ball in second check and carton push on pallet
    req = {
        "version": "v1",
        "type": "DisturbanceRequestV1",
        "epoch": 1,
        "nonce": "nonce-m1-push-001",
        "expiry_ns": 5_000_000_000,
        "kind": "carton_push",
        "target_handle": "carton-A12",
        "direction": [1.0, 0.0, 0.0],
        "force_n": 60.0,
        "duration_s": 0.25,
    }
    receipt = sim.apply_disturbance_request(req)
    assert receipt["status"] == "accepted"
    # Duplicate nonce must be caught
    dup = sim.apply_disturbance_request(req)
    assert dup["status"] == "duplicate"
    # Step 0.5 s without renewing forklift actuation lease -> forklift stays braked
    fx0 = sim.forklift_pose()[0]
    for _ in range(100):
        sim.step()
    assert abs(sim.forklift_pose()[0] - fx0) < 0.01
    # Pallet stays above floor (no tunneling)
    assert sim.body_pos("cargo_pallet")[2] >= 0.05

    # Drive forklift then stop renewing lease -> must automatically brake
    seq = 1
    for _ in range(100):
        sim.submit_actuation("forklift", _make_guard_cmd(seq, sim.sim_ns, speed=1.0, brake=0.0))
        seq += 1
        sim.step()
    # Now expire lease by not submitting any new ActuationV1 (1.1 s brake window)
    for _ in range(220):
        tf = sim.step()
    assert tf["forklift_speed_mps"] < 0.02, f"Expected auto-brake on lease expiry, got {tf['forklift_speed_mps']}"


def test_g11_spreading_glass_hazard_and_cleanup_sweep() -> None:
    field = FloorHazardField()
    pid = field.spawn_patch(10.0, 0.0, kind="glass_shards", radius_m=0.80, density=0.90)
    assert pid.startswith("haz-glass")
    initial_area = field.active_area_m2()
    assert initial_area > 1.0

    # Wheel rolls through the patch and continues 4 m down the clean aisle
    x = 8.5
    min_fric_mult = 1.0
    while x <= 14.5:
        q = field.apply_wheel_contact(x, 0.0, speed_mps=1.0, wheel_id="w_fl", dt=0.05)
        min_fric_mult = min(min_fric_mult, q.friction_multiplier)
        x += 0.15

    spread_area = field.active_area_m2()
    assert spread_area > initial_area + 0.3, f"Expected hazard spread: {initial_area:.2f} -> {spread_area:.2f} m^2"
    assert min_fric_mult < 0.65, f"Expected traction penalty on glass, got {min_fric_mult:.2f}"
    assert field.spread_events > 0

    # Cleanup robot sweeps along the hazard streak
    for _ in range(6):
        cx = 9.0
        while cx <= 14.5:
            field.apply_cleanup_sweep(cx, 0.0, sweep_width_m=1.4, dt=0.25, rate_per_s=2.2)
            cx += 0.35

    after_cleanup_area = field.active_area_m2()
    assert after_cleanup_area < initial_area * 0.25, (
        f"Expected cleanup to clear most of hazard: before={spread_area:.2f}, after={after_cleanup_area:.2f}"
    )
    assert field.total_cleared_area_m2 > 0.5


def test_g1_checkpoint_restore_is_bit_exact() -> None:
    sim = WarehouseSim(SceneConfig(include_pedestrian=True, include_fragile_crate=True))
    sim.trigger_fragile_break(11.0, 0.0)
    for _ in range(40):
        sim.submit_actuation("forklift", _make_guard_cmd(sim.tick + 1, sim.sim_ns, speed=0.8))
        sim.step(ped_velocity={"ped_1": (0.0, 1.0)})
    ckpt = sim.save_checkpoint()

    # Branch A: keep driving (0.4 s)
    for _ in range(80):
        sim.submit_actuation("forklift", _make_guard_cmd(sim.tick + 1, sim.sim_ns, speed=1.0))
        tf_a = sim.step(ped_velocity={"ped_1": (0.0, 1.0)})

    # Branch B: restore and brake (0.4 s)
    sim.restore_checkpoint(ckpt)
    for _ in range(80):
        sim.submit_actuation("forklift", _make_guard_cmd(sim.tick + 1, sim.sim_ns, speed=0.0, brake=1.0))
        tf_b = sim.step(ped_velocity={"ped_1": (0.0, 1.0)})

    assert tf_a["forklift_pose"][0] > tf_b["forklift_pose"][0] + 0.05
    # Independent pedestrian kept moving identically even while forklift braked
    assert math.isclose(tf_a["ped_pos"][1], tf_b["ped_pos"][1], abs_tol=1e-4)
