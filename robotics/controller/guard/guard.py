"""Production 50 Hz independent deterministic safety guard (ZERO sim or ML imports)."""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

from robotics.contracts.validate import validate_driver_message
from robotics.controller.guard.sweep import SweepGuard

REQUIRED_STREAMS: tuple[str, ...] = ("lidar_16", "cameras_surround", "encoders", "imu")
LEASE_DURATION_NS = 20_000_000


def compute_required_stop_distance_m(speed_mps: float, limits: dict[str, Any]) -> float:
    v = abs(float(speed_mps))
    return v * float(limits["delay_budget_s"]) + (v * v) / (2.0 * float(limits["min_decel_mps2"])) + float(limits["margin_m"])


def _digest_payload(payload: dict[str, Any]) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


class IndependentGuard:
    """Stateless-policy-independent safety monitor with its own freshness & freeze checks."""

    def __init__(self, epoch: int, rig: dict[str, Any], *, imu_shock_limit_mps2: float = 24.0) -> None:
        self.epoch = int(epoch)
        self.rig = rig
        self.imu_shock_limit_mps2 = float(imu_shock_limit_mps2)
        self.latched_fault = False
        self.latch_reason: str | None = None
        self._last_capture_ns: dict[str, int] = {}
        self._last_digest: dict[str, str] = {}
        self._frozen_repeat_count: dict[str, int] = {}
        self._cmd_seq = 0
        self.sweep = SweepGuard()

    def _brake(self, current_sim_ns: int, hold_state: str, reason: str) -> dict[str, Any]:
        # An invalid stream cannot count towards the continuous clear interval.
        if ("_stream_" in reason or reason == "invalid_sample_or_truth_leak") and (
            self.rig["sensors"]["lidar_16"].get("surround_mm")
        ):
            self.sweep.invalid()
        if reason != "surround_wait":
            self.sweep.clear_since = None
        self._cmd_seq += 1
        cmd = {
            "version": "v1",
            "type": "ActuationV1",
            "issuer_role": "guard",
            "epoch": self.epoch,
            "sequence": self._cmd_seq,
            "issued_sim_ns": current_sim_ns,
            "lease_end_ns": current_sim_ns + LEASE_DURATION_NS,
            "brake_demand": 1.0,
            "hold_state": hold_state,
            "speed_mps": 0.0,
            "steering_rad": 0.0,
            "reason_code": reason,
        }
        check = validate_driver_message("ActuationV1", cmd, expected_epoch=self.epoch, current_sim_ns=current_sim_ns)
        if not check["ok"]:
            raise RuntimeError(f"Guard internal ActuationV1 error: {check['errors']}")
        return cmd

    def step(
        self,
        *,
        current_sim_ns: int,
        samples: list[dict[str, Any]],
        feedback: dict[str, Any],
        proposal: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        self.sweep.last = {}
        if self.latched_fault:
            return self._brake(current_sim_ns, "latched_fault", self.latch_reason or "latched_fault_active")

        if not validate_driver_message("RigV1", self.rig)["ok"]:
            self.latched_fault = True
            self.latch_reason = "invalid_rig_calibration"
            return self._brake(current_sim_ns, "latched_fault", self.latch_reason)

        if not validate_driver_message("FeedbackV1", feedback, expected_epoch=self.epoch)["ok"]:
            self.latched_fault = True
            self.latch_reason = "invalid_feedback_packet"
            return self._brake(current_sim_ns, "latched_fault", self.latch_reason)

        # Check inertial shock (rack shake / collision)
        accel = feedback["imu_accel_mps2"]
        accel_mag = math.sqrt(sum(float(a) * float(a) for a in accel))
        if accel_mag > self.imu_shock_limit_mps2:
            self.latched_fault = True
            self.latch_reason = "imu_shock_detected"
            return self._brake(current_sim_ns, "latched_fault", self.latch_reason)

        latest: dict[str, dict[str, Any]] = {}
        for s in samples:
            res = validate_driver_message("SampleV1", s, expected_epoch=self.epoch, current_sim_ns=current_sim_ns)
            if not res["ok"]:
                self.latched_fault = True
                self.latch_reason = "invalid_sample_or_truth_leak"
                return self._brake(current_sim_ns, "latched_fault", self.latch_reason)
            stream = s["stream"]
            prev = latest.get(stream)
            if prev is None or s["sequence"] > prev["sequence"]:
                latest[stream] = s

        for stream in REQUIRED_STREAMS:
            pkt = latest.get(stream)
            if pkt is None:
                return self._brake(current_sim_ns, "routine_yield", f"missing_stream_{stream}")
            if not pkt["valid"]:
                return self._brake(current_sim_ns, "routine_yield", f"invalid_stream_{stream}")
            max_age = int(self.rig["sensors"][stream]["max_age_ns"])
            if current_sim_ns - int(pkt["capture_end_ns"]) > max_age:
                return self._brake(current_sim_ns, "routine_yield", f"stale_stream_{stream}")

            # Detect frozen/duplicated frames on camera & LiDAR streams
            if stream in ("cameras_surround", "lidar_16"):
                dig = _digest_payload(pkt["payload"])
                cap = int(pkt["capture_end_ns"])
                if self._last_digest.get(stream) == dig and self._last_capture_ns.get(stream) == cap:
                    self._frozen_repeat_count[stream] = self._frozen_repeat_count.get(stream, 0) + 1
                    if self._frozen_repeat_count[stream] >= 2:
                        return self._brake(current_sim_ns, "routine_yield", f"frozen_stream_{stream}")
                else:
                    self._frozen_repeat_count[stream] = 0
                    self._last_digest[stream] = dig
                    self._last_capture_ns[stream] = cap

        # Darkness / blind camera check
        cam_p = latest["cameras_surround"]["payload"]
        if float(cam_p.get("mean_luma", 128.0)) < 15.0:
            return self._brake(current_sim_ns, "routine_yield", "low_visibility_darkness")

        if proposal is None:
            return self._brake(current_sim_ns, "routine_yield", "missing_proposal")
        if not validate_driver_message("ProposalV1", proposal, expected_epoch=self.epoch)["ok"]:
            return self._brake(current_sim_ns, "routine_yield", "invalid_proposal")
        if int(proposal["expiry_ns"]) <= current_sim_ns:
            return self._brake(current_sim_ns, "routine_yield", "expired_proposal")

        # First check the entire vehicle, including the side opposite travel.
        # Longitudinal braking and bumper checks below remain additional vetoes.
        lidar_p = latest["lidar_16"]["payload"]
        if self.rig["sensors"]["lidar_16"].get("surround_mm"):
            reason = self.sweep.check(current_sim_ns, lidar_p, feedback, proposal, self.rig["nominal_limits"])
            if reason:
                return self._brake(current_sim_ns, "routine_yield", reason)
        spd = float(feedback["wheel_speed_mps"])
        d_req = compute_required_stop_distance_m(spd, self.rig["nominal_limits"])
        # Account for fork/load front overhang when moving forward (1.5 m front sweep envelope)
        is_reversing = proposal is not None and float(proposal.get("speed_mps", 0.0)) < -0.02
        req_dir_range = float(lidar_p.get("min_rear_m", lidar_p.get("min_range_m", 20.0))) if is_reversing else float(lidar_p.get("min_front_m", lidar_p.get("min_range_m", 20.0)))
        effective_d_req = d_req + (0.9 if is_reversing else 1.55)
        if req_dir_range < effective_d_req:
            return self._brake(current_sim_ns, "routine_yield", "obstacle_within_stop_distance")

        if "ultrasound" in latest and latest["ultrasound"]["valid"]:
            u_front = float(latest["ultrasound"]["payload"].get("min_front_m", latest["ultrasound"]["payload"].get("min_range_m", 2.0)))
            if not is_reversing and u_front < 1.20:
                return self._brake(current_sim_ns, "routine_yield", "ultrasound_within_stop_distance")

        # Visible flagger beacon caution: cap speed or hold if very close
        amber_ahead = 0.0
        va = cam_p.get("views_amber_frac")
        if isinstance(va, list) and va:
            amber_ahead = float(va[0])

        # Every policy uses this same interlock. Lowering to return a refused
        # pallet to its support must remain possible with the drive stopped.
        mast = latest.get("mast_load")
        if "mast_load" in self.rig["sensors"] and (proposal.get("lift_rate_mps", 0) > 0
                or proposal.get("clamp_target") == "close" or feedback.get("clamp_closed_frac", 0) > .5):
            if not mast or not mast["valid"] or current_sim_ns - mast["capture_end_ns"] > 60_000_000:
                return self._brake(current_sim_ns, "routine_yield", "missing_load_reading")
            kg = mast["payload"].get("supported_kg")
            if not isinstance(kg, (float, int)) or not math.isfinite(kg) or kg < 0:
                return self._brake(current_sim_ns, "routine_yield", "missing_load_reading")
            if (kg >= self.rig["sensors"]["mast_load"]["capacity_kg"] and
                    (proposal.get("clamp_target") == "close" or proposal.get("lift_rate_mps", 0) > 0
                     or abs(proposal["speed_mps"]) > 0)):
                return self._brake(current_sim_ns, "routine_yield", "overload_interlock")

        max_spd = float(self.rig["nominal_limits"]["max_speed_mps"])
        if amber_ahead >= 0.10:
            max_spd = min(max_spd, 0.25)
        speed = max(-max_spd, min(max_spd, float(proposal["speed_mps"])))
        self._cmd_seq += 1
        cmd: dict[str, Any] = {
            "version": "v1",
            "type": "ActuationV1",
            "issuer_role": "guard",
            "epoch": self.epoch,
            "sequence": self._cmd_seq,
            "issued_sim_ns": current_sim_ns,
            "lease_end_ns": current_sim_ns + LEASE_DURATION_NS,
            "brake_demand": 1.0 if abs(speed) < 1e-4 else 0.0,
            "hold_state": "clear",
            "speed_mps": round(speed, 4),
            "steering_rad": round(float(proposal["steering_rad"]), 4),
            "reason_code": "amber_beacon_slow" if amber_ahead >= 0.10 else "proposal_accepted",
        }
        for opt in ("lift_rate_mps", "tilt_rate_rps", "clamp_target", "sweeper_target", "beacon_target", "barrier_target"):
            if opt in proposal:
                cmd[opt] = proposal[opt]
        check = validate_driver_message("ActuationV1", cmd, expected_epoch=self.epoch, current_sim_ns=current_sim_ns)
        if not check["ok"]:
            return self._brake(current_sim_ns, "latched_fault", "internal_actuation_check_failed")
        return cmd
