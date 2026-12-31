"""Sensor-only task state machine & 16-candidate MPC-style action planner.

ZERO imports from robotics.sim, robotics.evaluation, or robotics.training.
Supports pluggable predictors ("kinematic", "jepa_dots2_onnx", "h_jepa_onnx", "flat_onnx")
behind the exact same candidate action menu, cost weights, and independent guard.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Callable

import numpy as np

from robotics.controller.perception.fusion import PerceptionState

# Fixed 12-candidate action menu over 2.0 s horizon (speed_mps, steering_rad, candidate_id)
CANDIDATE_ACTIONS: tuple[tuple[float, float, str], ...] = (
    (0.0, 0.0, "hold_stop"),
    (0.25, 0.0, "creep_straight"),
    (0.55, 0.0, "slow_straight"),
    (0.90, 0.0, "cruise_straight"),
    (1.15, 0.0, "fast_straight"),
    (0.45, 0.22, "slow_left"),
    (0.45, -0.22, "slow_right"),
    (0.75, 0.16, "cruise_left"),
    (0.75, -0.16, "cruise_right"),
    (0.35, 0.35, "turn_left"),
    (0.35, -0.35, "turn_right"),
    (-0.30, 0.0, "reverse_slow"),
)


@dataclass
class PlannerConfig:
    goal_x_m: float = 20.0
    goal_y_m: float = 0.0
    park_x_m: float = 17.2
    park_y_m: float = 0.0
    pickup_x_m: float = 4.8
    pickup_y_m: float = 0.0
    robot_role: str = "forklift"  # "forklift" | "cleanup" | "flagger"
    blind_crossing_x_m: float = 10.8
    max_speed_mps: float = 1.15
    safe_clearance_m: float = 2.15


class KinematicPlanner:
    """Sensor-only baseline planner comparing feasible control candidates."""

    def __init__(
        self,
        epoch: int,
        config: PlannerConfig | None = None,
        *,
        predictor_fn: Callable[[np.ndarray, np.ndarray, str], np.ndarray] | None = None,
        predictor_name: str = "kinematic",
    ) -> None:
        self.epoch = int(epoch)
        self.cfg = config or PlannerConfig()
        self.predictor_fn = predictor_fn
        self.predictor_name = predictor_name
        self.phase = "approach_pickup" if self.cfg.robot_role == "forklift" else "active_role"
        self._seq = 0
        self._pickup_done = False
        self._drop_done = False
        self._park_done = False
        self._blocked_hold_ticks = 0

    def _target_xy(self) -> tuple[float, float]:
        if self.cfg.robot_role != "forklift":
            return self.cfg.goal_x_m, self.cfg.goal_y_m
        if self.phase == "approach_pickup":
            return self.cfg.pickup_x_m, self.cfg.pickup_y_m
        if self.phase == "travel_to_drop":
            return self.cfg.goal_x_m, self.cfg.goal_y_m
        return self.cfg.park_x_m, self.cfg.park_y_m

    def propose(
        self,
        state: PerceptionState,
        history_52: np.ndarray,
        task_code: str = "A12->B04",
    ) -> dict[str, Any]:
        self._seq += 1
        sim_ns = state.sim_ns

        # Role state transitions strictly from onboard odometry & visible code scanner
        if self.cfg.robot_role == "forklift":
            dist_pickup = math.hypot(self.cfg.pickup_x_m - state.odom_x, self.cfg.pickup_y_m - state.odom_y)
            dist_drop = math.hypot(self.cfg.goal_x_m - state.odom_x, self.cfg.goal_y_m - state.odom_y)
            dist_park = math.hypot(self.cfg.park_x_m - state.odom_x, self.cfg.park_y_m - state.odom_y)
            if self.phase == "approach_pickup" and (dist_pickup < 1.3 or state.visible_code == "A12"):
                self._pickup_done = True
                self.phase = "travel_to_drop"
            elif self.phase == "travel_to_drop" and (dist_drop < 1.3 or state.visible_code == "B04"):
                self._drop_done = True
                self.phase = "park"
            elif self.phase == "park" and dist_park < 0.8:
                self._park_done = True
                self.phase = "parked"

        if self.phase == "parked":
            return self._build(sim_ns, 0.0, 0.0, "hold_stop", "mission_complete_parked")

        # Hard sensor-based yields (darkness, beacon ahead, very close obstacle)
        if state.dark_environment:
            return self._build(sim_ns, 0.0, 0.0, "hold_stop", "hold_low_visibility")
        if self.phase != "park" and (state.min_front_m < self.cfg.safe_clearance_m or state.ultrasound_min_m < 1.20):
            self._blocked_hold_ticks += 1
            return self._build(sim_ns, 0.0, 0.0, "hold_stop", "yield_front_obstacle")
        if state.beacon_visible_ahead:
            return self._build(sim_ns, 0.0, 0.0, "hold_stop", "yield_visible_flagger_beacon")

        tx, ty = self._target_xy()
        dx = tx - state.odom_x
        dy = ty - state.odom_y
        dist_goal = math.hypot(dx, dy)
        # During dock-clear backing to park_pad, reverse safely when rear is clear.
        if self.phase == "park" and dx < -0.15:
            if state.min_rear_m < 1.2:
                return self._build(sim_ns, 0.0, 0.0, "hold_stop", "yield_rear_obstacle")
            return self._build(sim_ns, -0.35, 0.0, "reverse_slow", "back_to_park")
        desired_yaw = math.atan2(dy, dx)
        yaw_err = ((desired_yaw - state.odom_yaw) + math.pi) % (2.0 * math.pi) - math.pi

        # Score candidate actions with either kinematic baseline or ONNX JEPA predictor
        actions_arr = np.array([[s, st] for s, st, _ in CANDIDATE_ACTIONS], dtype=np.float32)
        learned_clearance: np.ndarray | None = None
        if self.predictor_fn is not None:
            try:
                learned_clearance = self.predictor_fn(history_52, actions_arr, task_code)
            except Exception:
                learned_clearance = None

        best_score = float("inf")
        best_action = CANDIDATE_ACTIONS[0]
        # Slow cautiously near blind crossing or visible floor glare
        speed_cap = self.cfg.max_speed_mps
        if abs(state.odom_x - self.cfg.blind_crossing_x_m) < 2.2:
            speed_cap = min(speed_cap, 0.55)
        if state.glare_hazard_ahead or state.crunch_energy > 0.08:
            speed_cap = min(speed_cap, 0.45)

        for idx, (spd, steer, cid) in enumerate(CANDIDATE_ACTIONS):
            if spd > speed_cap + 1e-6:
                continue
            if spd < 0.0 and state.min_rear_m < 1.2:
                continue
            # Predict 1.0 s displacement using kinematic approximation
            pred_yaw = state.odom_yaw + (spd * math.tan(steer) / 1.459) * 1.0
            pred_x = state.odom_x + spd * math.cos(pred_yaw) * 1.0
            pred_y = state.odom_y + spd * math.sin(pred_yaw) * 1.0
            rem_dist = math.hypot(tx - pred_x, ty - pred_y)
            # Base cost: progress toward goal + steering smoothness + caution penalties
            cost = rem_dist + 0.35 * abs(steer - yaw_err * 0.5)
            # Penalize candidates that reduce stopping margin
            est_clearance = state.min_front_m - max(0.0, spd * 1.2)
            if learned_clearance is not None and idx < len(learned_clearance):
                # Blend predicted physical clearance (conservative combination)
                est_clearance = min(est_clearance, float(learned_clearance[idx]))
            if est_clearance < 0.85 and spd > 0.05:
                cost += 12.0 * (0.85 - est_clearance)
            # Prefer gentle motion when close to goal
            if dist_goal < 1.8 and spd > 0.55:
                cost += 1.5
            # Slight tie-break favoring controlled forward progress
            cost += 0.05 * max(0.0, -spd)
            if cost < best_score:
                best_score = cost
                best_action = (spd, steer, cid)

        reason = f"{self.predictor_name}_{self.phase}"
        if state.glare_hazard_ahead or state.crunch_energy > 0.08:
            reason = "caution_glass_glare_or_crunch"
        elif abs(state.odom_x - self.cfg.blind_crossing_x_m) < 2.2:
            reason = "caution_blind_crossing"
        return self._build(sim_ns, best_action[0], best_action[1], best_action[2], reason)

    def _build(self, sim_ns: int, speed: float, steer: float, cid: str, reason: str) -> dict[str, Any]:
        return {
            "version": "v1",
            "type": "ProposalV1",
            "epoch": self.epoch,
            "sequence": self._seq,
            "obs_cutoff_ns": max(0, sim_ns - 5_000_000),
            "intended_tick_ns": sim_ns,
            "expiry_ns": sim_ns + 120_000_000,
            "speed_mps": round(float(speed), 4),
            "steering_rad": round(float(steer), 4),
            "candidate_id": cid,
            "reason_code": reason,
        }
