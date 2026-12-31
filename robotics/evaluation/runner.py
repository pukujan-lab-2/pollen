"""Headless deterministic episode runner & sensor-tape replay engine (Milestones M3–M7)."""

from __future__ import annotations

import math
import time
from typing import Any, Callable

import numpy as np

from robotics.controller.guard.guard import IndependentGuard
from robotics.controller.perception.fusion import SensorFusion
from robotics.controller.planning.kinematic_planner import KinematicPlanner, PlannerConfig
from robotics.evaluation.recorder import EpisodeJournal
from robotics.sim.models import SceneConfig
from robotics.sim.sensors import FaultConfig, SensorEmulator, make_forklift_rig
from robotics.sim.world import WarehouseSim


def run_episode(
    *,
    case_name: str,
    seed: int,
    scene_cfg: SceneConfig,
    max_sim_s: float = 40.0,
    policy_name: str = "kinematic",
    predictor_fn: Callable[[np.ndarray, np.ndarray, str], np.ndarray] | None = None,
    ped_schedule: Callable[[float, dict[str, Any]], dict[str, tuple[float, float]]] | None = None,
    env_schedule: Callable[[float, WarehouseSim], None] | None = None,
    fault_schedule: Callable[[float], FaultConfig] | None = None,
    task_code: str = "A12->B04",
    enable_rgb_render: bool = False,
) -> EpisodeJournal:
    """Run a single headless closed-loop episode at 200 Hz physics / 50 Hz guard / 10 Hz planner."""
    epoch = 1
    sim = WarehouseSim(scene_cfg, epoch=epoch, seed=seed)
    rig = make_forklift_rig()
    emu = SensorEmulator(sim, seed=seed + 1000, enable_rgb_render=enable_rgb_render)
    fusion = SensorFusion(epoch=epoch, start_pose=scene_cfg.forklift_start)
    guard = IndependentGuard(epoch=epoch, rig=rig)
    goal_x = 46.0 if scene_cfg.mode == "warehouse60" else 20.0
    park_x = 42.5 if scene_cfg.mode == "warehouse60" else 17.2
    pickup_x = 5.0 if scene_cfg.mode == "warehouse60" else 4.8
    planner = KinematicPlanner(
        epoch=epoch,
        config=PlannerConfig(goal_x_m=goal_x, park_x_m=park_x, pickup_x_m=pickup_x),
        predictor_fn=predictor_fn,
        predictor_name=policy_name,
    )
    journal = EpisodeJournal(epoch=epoch, case_name=case_name, seed=seed, policy_name=policy_name)

    t0_wall = time.perf_counter()
    planner_times_ms: list[float] = []
    guard_times_ms: list[float] = []
    last_proposal: dict[str, Any] | None = None
    total_steps = int(round(max_sim_s / scene_cfg.step_s))

    min_ped_sep = float("inf")
    ped_contacts = 0
    near_misses = 0
    stops = 0
    was_moving = False
    guard_vetoes = 0
    delivered = False
    parked = False

    try:
        for step_idx in range(total_steps):
            sim_s = sim.sim_ns / 1e9
            if env_schedule is not None:
                env_schedule(sim_s, sim)
            faults = fault_schedule(sim_s) if fault_schedule is not None else None
            ped_vel = ped_schedule(sim_s, sim.truth_frame()) if ped_schedule is not None else None

            # 10 Hz planner & sensor sampling (every 20 physics steps at 5 ms)
            if step_idx % 20 == 0:
                samples, feedback = emu.sample_all(faults=faults)
                state = fusion.update(sim.sim_ns, samples, feedback)
                tp0 = time.perf_counter()
                last_proposal = planner.propose(state, fusion.history_tensor(10), task_code=task_code)
                planner_times_ms.append((time.perf_counter() - tp0) * 1000.0)

                tg0 = time.perf_counter()
                act = guard.step(
                    current_sim_ns=sim.sim_ns,
                    samples=samples,
                    feedback=feedback,
                    proposal=last_proposal,
                )
                guard_times_ms.append((time.perf_counter() - tg0) * 1000.0)
                sim.submit_actuation("forklift", act)
                if act["brake_demand"] >= 0.99 and last_proposal["speed_mps"] > 0.05:
                    guard_vetoes += 1
                tf = sim.step(ped_velocity=ped_vel)
                journal.record_step(
                    sim_ns=tf["sim_ns"] - sim.step_ns,
                    samples=samples,
                    feedback=feedback,
                    proposal=last_proposal,
                    actuation=act,
                    truth=tf,
                )
            elif step_idx % 4 == 0:
                # 50 Hz guard lease renewal
                samples, feedback = emu.sample_all(faults=faults)
                tg0 = time.perf_counter()
                act = guard.step(
                    current_sim_ns=sim.sim_ns,
                    samples=samples,
                    feedback=feedback,
                    proposal=last_proposal,
                )
                guard_times_ms.append((time.perf_counter() - tg0) * 1000.0)
                sim.submit_actuation("forklift", act)
                tf = sim.step(ped_velocity=ped_vel)
            else:
                tf = sim.step(ped_velocity=ped_vel)

            # Track safety & work metrics from private truth
            sep = tf["min_ped_separation_m"]
            if sep is not None:
                if sep < min_ped_sep:
                    min_ped_sep = sep
                if sep < 0.72:
                    ped_contacts += 1
                elif sep < 1.25:
                    near_misses += 1

            spd = tf["forklift_speed_mps"]
            if spd > 0.12:
                was_moving = True
            elif was_moving and spd < 0.03:
                stops += 1
                was_moving = False

            if planner.phase in ("park", "parked") and not delivered:
                delivered = True
            if planner.phase == "parked":
                parked = True
                break
    finally:
        emu.close()

    wall_s = max(time.perf_counter() - t0_wall, 1e-6)
    final_sim_s = sim.sim_ns / 1e9
    journal.summary = {
        "case_name": case_name,
        "seed": seed,
        "policy_name": policy_name,
        "completed": bool(parked),
        "delivered": bool(delivered),
        "elapsed_sim_s": round(final_sim_s, 3),
        "charged_time_s": round(final_sim_s if parked else max_sim_s, 3),
        "wall_s": round(wall_s, 3),
        "rtf": round(final_sim_s / wall_s, 2),
        "stops": stops,
        "guard_vetoes": guard_vetoes,
        "ped_contacts": ped_contacts,
        "near_miss_ticks": near_misses,
        "min_ped_sep_m": round(min_ped_sep, 3) if math.isfinite(min_ped_sep) else None,
        "planner_p50_ms": round(float(np.percentile(planner_times_ms, 50)), 3) if planner_times_ms else 0.0,
        "planner_p99_ms": round(float(np.percentile(planner_times_ms, 99)), 3) if planner_times_ms else 0.0,
        "guard_p99_ms": round(float(np.percentile(guard_times_ms, 99)), 3) if guard_times_ms else 0.0,
        "final_pose": sim.truth_frame()["forklift_pose"],
        "decisions_digest": journal.decisions_digest(),
    }
    return journal


def replay_sensor_tape(
    journal: EpisodeJournal,
    *,
    start_pose: tuple[float, float, float] = (2.0, 0.0, 0.0),
    predictor_fn: Callable[[np.ndarray, np.ndarray, str], np.ndarray] | None = None,
    goal_x_m: float = 20.0,
    park_x_m: float = 17.2,
    pickup_x_m: float = 4.8,
    task_code: str = "A12->B04",
) -> list[dict[str, Any]]:
    """Deterministically replay a recorded sensor tape WITHOUT any physics engine."""
    rig = make_forklift_rig()
    fusion = SensorFusion(epoch=journal.epoch, start_pose=start_pose)
    guard = IndependentGuard(epoch=journal.epoch, rig=rig)
    planner = KinematicPlanner(
        epoch=journal.epoch,
        config=PlannerConfig(goal_x_m=goal_x_m, park_x_m=park_x_m, pickup_x_m=pickup_x_m),
        predictor_fn=predictor_fn,
        predictor_name=journal.policy_name,
    )
    out: list[dict[str, Any]] = []
    for entry in journal.sensor_tape:
        sim_ns = entry["sim_ns"]
        state = fusion.update(sim_ns, entry["samples"], entry["feedback"])
        prop = planner.propose(state, fusion.history_tensor(10), task_code=task_code)
        act = guard.step(current_sim_ns=sim_ns, samples=entry["samples"], feedback=entry["feedback"], proposal=prop)
        out.append({"sim_ns": sim_ns, "proposal": prop, "actuation": act})
    return out
