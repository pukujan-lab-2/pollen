"""Isolated mechanical and sensing checks for the live hall configuration."""

from __future__ import annotations

import math
from dataclasses import replace

import mujoco
import numpy as np

from robotics.sim.hall_layout import WALKERS
from robotics.sim.sensors import SensorEmulator
from robotics.sim.world import WarehouseSim
from robotics.viewer.server import TruckDriver
from robotics.viewer.shift import warehouse


def fixture(**config):
    # Clear the immediate test area. Keep the hall's racks, deck and truck geometry.
    cfg = replace(warehouse(), fleet_size=1, forklift_start=(26, 0, 0), **config)
    sim = WarehouseSim(cfg, seed=55)
    for i, (name, _, x, y) in enumerate(WALKERS):
        sim.data.joint(name + "_x").qpos[0] = 1 + 2 * i - x
        sim.data.joint(name + "_y").qpos[0] = -17 - y
    mujoco.mj_forward(sim.model, sim.data)
    return sim


def person(sim, x, y):
    for axis, pos, origin in zip("xy", (x, y), WALKERS[0][2:]):
        sim.data.joint("ped_1_" + axis).qpos[0] = pos - origin
    mujoco.mj_forward(sim.model, sim.data)


def dimensions():
    sim = fixture()
    m, d = sim.model, sim.data

    def bounds(name, axis):
        g = m.geom(name)
        center = d.geom(name).xpos[axis]
        return center - g.size[axis], center + g.size[axis]

    rear = bounds("fork_chassis", 0)[0]
    tip = bounds("fork_tine_l", 0)[1]
    return {
        "body_and_forks_m": round(float(tip - rear), 4),
        "mast_top_m": round(float(bounds("fork_mast_left", 2)[1]), 4),
        "truck_kg": float(m.body_subtreemass[m.body("forklift").id]),
        "pallet_envelope_m": round(float(bounds("pallet_base", 2)[1] - bounds("pallet_runner_0", 2)[0]), 4),
        "wheel_contacts_enabled": bool(m.geom("wheel_fl").contype[0]),
    }


def coverage(loaded, low):
    """Place an inspector or the 28 cm ball 3 m from the scan origin every 10°."""
    sim = fixture()
    if loaded:
        # Snapshot of a clamped pallet at the live planner's travel height.
        sim.data.joint("mast_lift").qpos[0] = 0.28
        sim.data.joint("cargo_free").qpos[:] = (27.53, 0, 0.494, 1, 0, 0, 0)
        sim.trucks[0].carrying = True
        sim.data.eq_active[0] = True
        mujoco.mj_forward(sim.model, sim.data)
    emu = SensorEmulator(sim, seed=56)
    try:
        baseline = emu.cast_lidar_16()["polar_36_m"]
        origin = sim.data.site("lidar_site").xpos.copy()
        missed, blocked = [], []
        for i in range(36):
            angle = math.radians(i * 10 + 5)
            x, y = origin[0] + 3 * math.cos(angle), origin[1] + 3 * math.sin(angle)
            if low:
                sim.data.joint("ball_free").qpos[:3] = (x, y, 0.14)
                mujoco.mj_forward(sim.model, sim.data)
            else:
                person(sim, x, y)
            reading = emu.cast_lidar_16()["polar_36_m"][i]
            if baseline[i] < 3.4:
                blocked.append(i * 10 + 5)
            elif not 2.6 <= reading <= 3.2:
                missed.append(i * 10 + 5)
        return {"checked": 36 - len(blocked), "excluded_deg": blocked, "missed_deg": missed}
    finally:
        emu.close()


def rear_sweep_blocked(lidar, speed, steer):
    """Offline hypothesis for the six turns. Use only sensor ranges, rig and request."""
    # Approximate each potential obstacle by the return at the middle of its 10° sector.
    # Sample the rear half of the truck as it follows the requested arc over the next second.
    curvature = math.tan(steer) / 1.459
    for i, distance in enumerate(lidar["polar_36_m"]):
        if distance > 2.5:
            continue
        bearing = math.radians(10 * i + 5)
        x = 0.20 + distance * math.cos(bearing)
        y = distance * math.sin(bearing)
        for j in range(1, 11):
            heading = speed * curvature * j / 10
            co, si = math.cos(heading), math.sin(heading)
            dx, dy = x - si / curvature, y - (1 - co) / curvature
            if -1.20 <= dx * co + dy * si <= 0 and abs(-dx * si + dy * co) <= 0.60:
                return True
    return False


def turn(y, *, sweep=False, steer=0.94):
    """Fixed left-turn proposals with the actual guard. No planner or crowd avoidance."""
    sim = fixture()
    if y is not None:
        person(sim, 25.45, y)
    driver = TruckDriver(sim, 55, sim.trucks[0])
    first_brake, first_touch, nearest = None, None, 20.0
    m, data = sim.model, sim.data
    roots = m.body_rootid[m.geom_bodyid]
    pair = {m.body("forklift").id, m.body("ped_1").id}
    force = np.zeros(6)
    try:
        for tick in range(300):
            if tick % 4 == 0:
                samples, feedback = driver.emu.sample_all()
                lidar = next(s["payload"] for s in samples if s["stream"] == "lidar_16")
                nearest = min(nearest, min(lidar["polar_36_m"]))
                driver.planner._seq += 1
                speed = 0 if sweep and rear_sweep_blocked(lidar, 0.65, steer) else 0.65
                proposal = driver.planner._build(sim.sim_ns, speed, steer, "test", "turn_probe")
                act = driver.guard.step(
                    current_sim_ns=sim.sim_ns, samples=samples, feedback=feedback, proposal=proposal
                )
                if act["brake_demand"] and first_brake is None:
                    first_brake = tick / 200
                if not sim.submit_actuation("forklift", act):
                    raise ValueError("Guard command rejected")
            sim.step(observe=False)
            for k, c in enumerate(data.contact):
                if c.efc_address < 0 or set(roots[c.geom]) != pair:
                    continue
                mujoco.mj_contactForce(m, data, k, force)
                if force[0] > 0:
                    first_touch = tick / 200
                    break
            if first_touch is not None:
                break
        return {
            "person_y": y,
            "min_sector_m": nearest,
            "first_brake_s": first_brake,
            "first_touch_s": first_touch,
            "yaw_rad": round(sim.forklift_pose()[2], 3),
        }
    finally:
        driver.emu.close()


def braking(grip, step):
    """Coast from identical initial speed under the simulator's lease-expiry brake."""
    sim = fixture(floor_friction=grip, step_s=step)
    sim.data.joint("fork_x").qvel[0] = 1.15
    mujoco.mj_forward(sim.model, sim.data)
    start = sim.forklift_pose()[0]
    for _ in range(round(2 / step)):
        sim.step(observe=False)
        if sim._forklift_speed() < 0.02:
            return {"metres": round(sim.forklift_pose()[0] - start, 5), "seconds": sim.sim_ns / 1e9}
    return None


def probes():
    cases = (None, -1.3, -1.1, -1.0, -0.95, -0.9, 0.9)
    return {
        "geometry": dimensions(),
        "angular_scan": {
            f"{load}-{target}": coverage(load == "loaded", target == "ball")
            for load in ("empty", "loaded")
            for target in ("inspector", "ball")
        },
        "turns": [turn(y) for y in cases],
        "turns_with_experimental_sweep": [turn(y, sweep=True) for y in cases],
        "mirrored_turns": [turn(-y, steer=-0.94) for y in cases if y is not None],
        "mirrored_with_experimental_sweep": [turn(-y, sweep=True, steer=-0.94) for y in cases if y is not None],
        "braking": {
            f"friction_{grip}_step_{step}": braking(grip, step)
            for grip in (0.70, 0.35)
            for step in (0.005, 0.0025)
        },
    }


if __name__ == "__main__":
    import json

    print(json.dumps(probes(), indent=2))
