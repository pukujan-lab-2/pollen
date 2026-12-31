"""Zero-dependency Python runtime validator mirroring robotics/contracts/validate.mjs.

Enforces schema tightness, truth-leak blocking, monotonic timestamps, guard-only
actuation authority, and bounded physical viewer disturbances.
"""

from __future__ import annotations

import math
from typing import Any

FORBIDDEN_TRUTH_KEYS: tuple[str, ...] = (
    "truth",
    "world_pose",
    "true_pose",
    "entity_id",
    "true_grip",
    "surface_friction",
    "actor_itinerary",
    "mesh_key",
    "seed",
    "score",
    "scenario_id",
    "hidden_map",
    "hazard_truth",
    "segmentation_mask",
    "object_coords",
    "future_kick",
    "optimal_path",
    "true_load_mass",
    "spill_flag",
    "fire_flag",
    "alarm_truth",
    "true_friction",
)

_FORBIDDEN_TRUTH_SET = frozenset(FORBIDDEN_TRUTH_KEYS)
_FORBIDDEN_RAW_SENSOR_KEYS = frozenset(
    (
        "rgb_bytes",
        "raw_frame",
        "point_cloud_raw",
        "raw_lidar_rays",
        "audio_pcm_raw",
        "depth_buffer_raw",
    )
)
_FORBIDDEN_DISTURBANCE_KINDS = frozenset(
    (
        "steer",
        "drive",
        "teleport",
        "set_pose",
        "rewind",
        "reset",
        "undo",
        "goal_edit",
        "actuator_cmd",
        "brake_override",
    )
)

ROBOT_ROLES = frozenset(("forklift", "cleanup", "flagger"))
OPERATIONS = frozenset(("deliver", "retrieve_and_return", "park", "sweep_hazard", "flag_zone", "hold"))
FINISH_CONDITIONS = frozenset(("supported_and_parked", "zone_cleared", "beacon_active_until_cleared", "stationary_hold"))
STREAMS = frozenset(
    (
        "cameras_surround",
        "close_range_scanner",
        "lidar_16",
        "ultrasound",
        "encoders",
        "imu",
        "mast_load",
        "sweeper",
        "beacon",
        "audio",
    )
)
HOLD_STATES = frozenset(("clear", "routine_yield", "latched_fault"))
GUARD_VERDICTS = frozenset(("accept", "clamp", "veto_brake", "latch_hold"))
HAZARD_KINDS = frozenset(("glass_shards", "liquid_spill", "loose_debris"))
DISTURBANCE_KINDS = frozenset(("carton_push", "ball_flick"))
RECEIPT_STATUSES = frozenset(("accepted", "rejected", "duplicate"))

DRIVER_ALLOWED_KEYS: dict[str, frozenset[str]] = {
    "TaskV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "sequence",
            "task_token",
            "robot_role",
            "operation",
            "pickup_code",
            "destination_code",
            "hazard_zone_code",
            "finish_condition",
            "issued_sim_ns",
        )
    ),
    "RigV1": frozenset(
        ("version", "type", "calibration_revision", "robot_role", "vehicle_dims_m", "sensors", "nominal_limits")
    ),
    "SampleV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "stream",
            "sequence",
            "capture_start_ns",
            "capture_end_ns",
            "availability_ns",
            "frame_id",
            "calibration_revision",
            "valid",
            "payload",
        )
    ),
    "FeedbackV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "sequence",
            "sim_ns",
            "wheel_speed_mps",
            "steering_rad",
            "imu_accel_mps2",
            "imu_gyro_rps",
            "brake_active",
            "last_accepted_cmd_seq",
            "fork_height_m",
            "mast_tilt_rad",
            "clamp_closed_frac",
            "hydraulic_pressure_pa",
            "sweeper_active",
            "sweeper_bin_frac",
            "beacon_active",
            "barrier_deployed",
        )
    ),
    "ProposalV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "sequence",
            "obs_cutoff_ns",
            "intended_tick_ns",
            "expiry_ns",
            "speed_mps",
            "steering_rad",
            "lift_rate_mps",
            "tilt_rate_rps",
            "clamp_target",
            "sweeper_target",
            "beacon_target",
            "barrier_target",
            "candidate_id",
            "reason_code",
        )
    ),
    "ActuationV1": frozenset(
        (
            "version",
            "type",
            "issuer_role",
            "epoch",
            "sequence",
            "issued_sim_ns",
            "lease_end_ns",
            "brake_demand",
            "hold_state",
            "speed_mps",
            "steering_rad",
            "lift_rate_mps",
            "tilt_rate_rps",
            "clamp_target",
            "sweeper_target",
            "beacon_target",
            "barrier_target",
            "reason_code",
        )
    ),
    "DecisionV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "sequence",
            "obs_cutoff_ns",
            "input_sequences",
            "candidate_count",
            "selected_candidate_id",
            "guard_verdict",
            "reason_code",
            "planner_wall_ms",
            "guard_wall_ms",
        )
    ),
}

OBSERVER_ALLOWED_KEYS: dict[str, frozenset[str]] = {
    "ViewSnapshotV1": frozenset(
        ("version", "type", "epoch", "tick", "sim_ns", "last_event_seq", "robots", "cartons", "actors", "floor_hazards")
    ),
    "ViewEventV1": frozenset(
        ("version", "type", "epoch", "event_seq", "sim_ns", "poses", "decision_reason", "floor_hazard_updates")
    ),
    "DisturbanceRequestV1": frozenset(
        (
            "version",
            "type",
            "epoch",
            "nonce",
            "expiry_ns",
            "kind",
            "target_handle",
            "direction",
            "force_n",
            "duration_s",
            "impulse_ns",
        )
    ),
    "DisturbanceReceiptV1": frozenset(("version", "type", "epoch", "nonce", "status", "applied_tick", "reason")),
}


def _is_non_neg_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool) and val >= 0


def _is_finite_num(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def _is_non_empty_str(val: Any, max_len: int = 240) -> bool:
    return isinstance(val, str) and 1 <= len(val) <= max_len


def find_forbidden_truth_keys(obj: Any, prefix: str = "") -> list[str]:
    hits: list[str] = []
    if isinstance(obj, list):
        for i, item in enumerate(obj):
            hits.extend(find_forbidden_truth_keys(item, f"{prefix}[{i}]"))
        return hits
    if not isinstance(obj, dict):
        return hits
    for key, val in obj.items():
        path = f"{prefix}.{key}" if prefix else key
        if key in _FORBIDDEN_TRUTH_SET or key.startswith("hidden_") or key.startswith("truth_"):
            hits.append(path)
        hits.extend(find_forbidden_truth_keys(val, path))
    return hits


def _find_keys_in_set(obj: Any, key_set: frozenset[str], prefix: str = "") -> list[str]:
    hits: list[str] = []
    if isinstance(obj, list):
        for i, item in enumerate(obj):
            hits.extend(_find_keys_in_set(item, key_set, f"{prefix}[{i}]"))
        return hits
    if not isinstance(obj, dict):
        return hits
    for key, val in obj.items():
        path = f"{prefix}.{key}" if prefix else key
        if key in key_set:
            hits.append(path)
        hits.extend(_find_keys_in_set(val, key_set, path))
    return hits


def _find_non_finite(obj: Any, prefix: str = "") -> list[str]:
    if isinstance(obj, bool):
        return []
    if isinstance(obj, (int, float)):
        return [] if math.isfinite(obj) else [prefix or "<root>"]
    if isinstance(obj, list):
        hits: list[str] = []
        for i, item in enumerate(obj):
            hits.extend(_find_non_finite(item, f"{prefix}[{i}]"))
        return hits
    if isinstance(obj, dict):
        hits = []
        for key, val in obj.items():
            path = f"{prefix}.{key}" if prefix else key
            hits.extend(_find_non_finite(val, path))
        return hits
    return []


def _check_unknown_keys(obj: dict[str, Any], allowed: frozenset[str], errors: list[str]) -> None:
    for key in obj:
        if key not in allowed:
            errors.append(f"Unexpected field: {key}")


def _validate_vec3(val: Any, label: str, errors: list[str]) -> None:
    if not isinstance(val, list) or len(val) != 3 or not all(_is_finite_num(x) for x in val):
        errors.append(f"{label} must be a 3-element array of finite numbers")


def _validate_control_ranges(msg: dict[str, Any], errors: list[str]) -> None:
    if "speed_mps" in msg and (not _is_finite_num(msg["speed_mps"]) or msg["speed_mps"] < -1.5 or msg["speed_mps"] > 2.0):
        errors.append("speed_mps out of range [-1.5, 2.0]")
    if "steering_rad" in msg and (
        not _is_finite_num(msg["steering_rad"]) or msg["steering_rad"] < -1.2 or msg["steering_rad"] > 1.2
    ):
        errors.append("steering_rad out of range [-1.2, 1.2]")
    if "lift_rate_mps" in msg and (
        not _is_finite_num(msg["lift_rate_mps"]) or msg["lift_rate_mps"] < -0.5 or msg["lift_rate_mps"] > 0.5
    ):
        errors.append("lift_rate_mps out of range [-0.5, 0.5]")
    if "tilt_rate_rps" in msg and (
        not _is_finite_num(msg["tilt_rate_rps"]) or msg["tilt_rate_rps"] < -0.5 or msg["tilt_rate_rps"] > 0.5
    ):
        errors.append("tilt_rate_rps out of range [-0.5, 0.5]")
    if "clamp_target" in msg and msg["clamp_target"] not in ("hold", "open", "close"):
        errors.append("clamp_target must be hold, open, or close")
    if "sweeper_target" in msg and msg["sweeper_target"] not in ("off", "on"):
        errors.append("sweeper_target must be off or on")
    if "beacon_target" in msg and msg["beacon_target"] not in ("off", "amber", "red"):
        errors.append("beacon_target must be off, amber, or red")
    if "barrier_target" in msg and msg["barrier_target"] not in ("retract", "deploy"):
        errors.append("barrier_target must be retract or deploy")


def validate_driver_message(
    msg_type: str,
    payload: Any,
    *,
    expected_epoch: int | None = None,
    min_sequence: int | None = None,
    current_sim_ns: int | None = None,
) -> dict[str, Any]:
    errors: list[str] = []
    if msg_type not in DRIVER_ALLOWED_KEYS:
        return {"ok": False, "errors": [f"Unknown driver message type: {msg_type}"]}
    if not isinstance(payload, dict):
        return {"ok": False, "errors": ["Payload must be a plain object"]}

    truth_hits = find_forbidden_truth_keys(payload)
    if truth_hits:
        errors.append(f"Forbidden truth field(s): {', '.join(truth_hits)}")
    non_finite_hits = _find_non_finite(payload)
    if non_finite_hits:
        errors.append(f"Non-finite number(s): {', '.join(non_finite_hits)}")

    _check_unknown_keys(payload, DRIVER_ALLOWED_KEYS[msg_type], errors)
    if payload.get("version") != "v1":
        errors.append('version must be "v1"')
    if payload.get("type") != msg_type:
        errors.append(f'type must be "{msg_type}"')

    if expected_epoch is not None and payload.get("epoch") != expected_epoch:
        errors.append(f"epoch mismatch: expected {expected_epoch}, got {payload.get('epoch')}")
    if min_sequence is not None and (not _is_non_neg_int(payload.get("sequence")) or payload["sequence"] < min_sequence):
        errors.append(f"sequence must be monotonic integer >= {min_sequence}")

    if msg_type == "TaskV1":
        if not _is_non_neg_int(payload.get("epoch")):
            errors.append("epoch must be a non-negative integer")
        if not _is_non_neg_int(payload.get("sequence")):
            errors.append("sequence must be a non-negative integer")
        if not _is_non_empty_str(payload.get("task_token"), 128):
            errors.append("task_token required")
        if payload.get("robot_role") not in ROBOT_ROLES:
            errors.append("invalid robot_role")
        if payload.get("operation") not in OPERATIONS:
            errors.append("invalid operation")
        if "finish_condition" in payload and payload["finish_condition"] not in FINISH_CONDITIONS:
            errors.append("invalid finish_condition")
        if not _is_non_neg_int(payload.get("issued_sim_ns")):
            errors.append("issued_sim_ns must be a non-negative integer")

    elif msg_type == "RigV1":
        if not _is_non_empty_str(payload.get("calibration_revision"), 64):
            errors.append("calibration_revision required")
        if payload.get("robot_role") not in ROBOT_ROLES:
            errors.append("invalid robot_role")
        if not isinstance(payload.get("vehicle_dims_m"), dict):
            errors.append("vehicle_dims_m required")
        sensors = payload.get("sensors")
        if not isinstance(sensors, dict):
            errors.append("sensors required")
        else:
            for req in ("cameras_surround", "lidar_16", "encoders", "imu"):
                if not isinstance(sensors.get(req), dict):
                    errors.append(f"sensors.{req} required")
        limits = payload.get("nominal_limits")
        if not isinstance(limits, dict):
            errors.append("nominal_limits required")
        else:
            for k in ("max_speed_mps", "min_decel_mps2", "delay_budget_s", "margin_m"):
                if not _is_finite_num(limits.get(k)) or limits[k] < 0:
                    errors.append(f"nominal_limits.{k} must be a finite non-negative number")

    elif msg_type == "SampleV1":
        if not _is_non_neg_int(payload.get("epoch")):
            errors.append("epoch must be a non-negative integer")
        if payload.get("stream") not in STREAMS:
            errors.append(f"invalid stream: {payload.get('stream')}")
        if not _is_non_neg_int(payload.get("sequence")):
            errors.append("sequence must be a non-negative integer")
        cs = payload.get("capture_start_ns")
        ce = payload.get("capture_end_ns")
        av = payload.get("availability_ns")
        if not _is_non_neg_int(cs):
            errors.append("capture_start_ns must be a non-negative integer")
        if not _is_non_neg_int(ce):
            errors.append("capture_end_ns must be a non-negative integer")
        if not _is_non_neg_int(av):
            errors.append("availability_ns must be a non-negative integer")
        if _is_non_neg_int(cs) and _is_non_neg_int(ce) and ce < cs:
            errors.append("capture_end_ns must be >= capture_start_ns")
        if _is_non_neg_int(ce) and _is_non_neg_int(av) and av < ce:
            errors.append("availability_ns must be >= capture_end_ns")
        if current_sim_ns is not None and _is_non_neg_int(av) and av > current_sim_ns:
            errors.append("availability_ns cannot be in the future relative to current_sim_ns")
        if not _is_non_empty_str(payload.get("frame_id"), 64):
            errors.append("frame_id required")
        if not _is_non_empty_str(payload.get("calibration_revision"), 64):
            errors.append("calibration_revision required")
        if not isinstance(payload.get("valid"), bool):
            errors.append("valid must be boolean")
        if not isinstance(payload.get("payload"), dict):
            errors.append("payload must be an object")

    elif msg_type == "FeedbackV1":
        if not _is_non_neg_int(payload.get("epoch")):
            errors.append("epoch must be a non-negative integer")
        if not _is_non_neg_int(payload.get("sequence")):
            errors.append("sequence must be a non-negative integer")
        if not _is_non_neg_int(payload.get("sim_ns")):
            errors.append("sim_ns must be a non-negative integer")
        if not _is_finite_num(payload.get("wheel_speed_mps")):
            errors.append("wheel_speed_mps must be finite")
        if not _is_finite_num(payload.get("steering_rad")):
            errors.append("steering_rad must be finite")
        _validate_vec3(payload.get("imu_accel_mps2"), "imu_accel_mps2", errors)
        _validate_vec3(payload.get("imu_gyro_rps"), "imu_gyro_rps", errors)
        if not isinstance(payload.get("brake_active"), bool):
            errors.append("brake_active must be boolean")
        lac = payload.get("last_accepted_cmd_seq")
        if not (isinstance(lac, int) and not isinstance(lac, bool) and lac >= -1):
            errors.append("last_accepted_cmd_seq must be an integer >= -1")

    elif msg_type == "ProposalV1":
        for k in ("epoch", "sequence", "obs_cutoff_ns", "intended_tick_ns", "expiry_ns"):
            if not _is_non_neg_int(payload.get(k)):
                errors.append(f"{k} must be a non-negative integer")
        if _is_non_neg_int(payload.get("expiry_ns")) and _is_non_neg_int(payload.get("intended_tick_ns")):
            if payload["expiry_ns"] <= payload["intended_tick_ns"]:
                errors.append("expiry_ns must be > intended_tick_ns")
        if not _is_non_empty_str(payload.get("candidate_id"), 64):
            errors.append("candidate_id required")
        if not _is_non_empty_str(payload.get("reason_code"), 64):
            errors.append("reason_code required")
        _validate_control_ranges(payload, errors)

    elif msg_type == "ActuationV1":
        if payload.get("issuer_role") != "guard":
            errors.append(f'unauthorized issuer_role "{payload.get("issuer_role")}": only "guard" may issue ActuationV1')
        for k in ("epoch", "sequence", "issued_sim_ns", "lease_end_ns"):
            if not _is_non_neg_int(payload.get(k)):
                errors.append(f"{k} must be a non-negative integer")
        if _is_non_neg_int(payload.get("lease_end_ns")) and _is_non_neg_int(payload.get("issued_sim_ns")):
            if payload["lease_end_ns"] <= payload["issued_sim_ns"]:
                errors.append("lease_end_ns must be > issued_sim_ns")
        if current_sim_ns is not None and _is_non_neg_int(payload.get("lease_end_ns")):
            if payload["lease_end_ns"] <= current_sim_ns:
                errors.append(
                    f"actuation lease expired (lease_end_ns={payload['lease_end_ns']} <= current_sim_ns={current_sim_ns})"
                )
        bd = payload.get("brake_demand")
        if not _is_finite_num(bd) or bd < 0 or bd > 1:
            errors.append("brake_demand must be in [0, 1]")
        if payload.get("hold_state") not in HOLD_STATES:
            errors.append("invalid hold_state")
        if not _is_non_empty_str(payload.get("reason_code"), 64):
            errors.append("reason_code required")
        _validate_control_ranges(payload, errors)

    elif msg_type == "DecisionV1":
        for k in ("epoch", "sequence", "obs_cutoff_ns", "candidate_count"):
            if not _is_non_neg_int(payload.get(k)):
                errors.append(f"{k} must be a non-negative integer")
        if not isinstance(payload.get("input_sequences"), dict):
            errors.append("input_sequences must be an object")
        if payload.get("guard_verdict") not in GUARD_VERDICTS:
            errors.append("invalid guard_verdict")
        if not _is_non_empty_str(payload.get("reason_code"), 64):
            errors.append("reason_code required")
        if not _is_finite_num(payload.get("planner_wall_ms")) or payload["planner_wall_ms"] < 0:
            errors.append("planner_wall_ms must be >= 0")
        if not _is_finite_num(payload.get("guard_wall_ms")) or payload["guard_wall_ms"] < 0:
            errors.append("guard_wall_ms must be >= 0")

    return {"ok": len(errors) == 0, "errors": errors}


def _validate_floor_hazard_patch(patch: Any, label: str, errors: list[str]) -> None:
    if not isinstance(patch, dict):
        errors.append(f"{label} must be an object")
        return
    allowed = frozenset(
        ("patch_id", "kind", "center_m", "radius_m", "density", "traction_penalty", "glare_factor", "lidar_scatter")
    )
    _check_unknown_keys(patch, allowed, errors)
    if not _is_non_empty_str(patch.get("patch_id"), 64):
        errors.append(f"{label}.patch_id required")
    if patch.get("kind") not in HAZARD_KINDS:
        errors.append(f"{label}.kind invalid")
    cm = patch.get("center_m")
    if not isinstance(cm, list) or len(cm) != 2 or not all(_is_finite_num(x) for x in cm):
        errors.append(f"{label}.center_m must be [x, y]")
    if not _is_finite_num(patch.get("radius_m")) or patch["radius_m"] <= 0:
        errors.append(f"{label}.radius_m must be > 0")
    for field in ("density", "traction_penalty", "glare_factor", "lidar_scatter"):
        val = patch.get(field)
        if not _is_finite_num(val) or val < 0 or val > 1:
            errors.append(f"{label}.{field} must be in [0, 1]")


def validate_observer_message(msg_type: str, payload: Any) -> dict[str, Any]:
    errors: list[str] = []
    if msg_type not in OBSERVER_ALLOWED_KEYS:
        return {"ok": False, "errors": [f"Unknown observer message type: {msg_type}"]}
    if not isinstance(payload, dict):
        return {"ok": False, "errors": ["Payload must be a plain object"]}

    truth_hits = find_forbidden_truth_keys(payload)
    if truth_hits:
        errors.append(f"Forbidden truth field(s): {', '.join(truth_hits)}")
    raw_hits = _find_keys_in_set(payload, _FORBIDDEN_RAW_SENSOR_KEYS)
    if raw_hits:
        errors.append(f"Forbidden raw sensor field(s) in observer message: {', '.join(raw_hits)}")
    non_finite_hits = _find_non_finite(payload)
    if non_finite_hits:
        errors.append(f"Non-finite number(s): {', '.join(non_finite_hits)}")

    _check_unknown_keys(payload, OBSERVER_ALLOWED_KEYS[msg_type], errors)
    if payload.get("version") != "v1":
        errors.append('version must be "v1"')
    if payload.get("type") != msg_type:
        errors.append(f'type must be "{msg_type}"')

    if msg_type == "ViewSnapshotV1":
        for k in ("epoch", "tick", "sim_ns", "last_event_seq"):
            if not _is_non_neg_int(payload.get(k)):
                errors.append(f"{k} must be a non-negative integer")
        for k in ("robots", "cartons", "actors"):
            if not isinstance(payload.get(k), list):
                errors.append(f"{k} must be an array")
        haz = payload.get("floor_hazards")
        if not isinstance(haz, list):
            errors.append("floor_hazards must be an array")
        else:
            for i, p in enumerate(haz):
                _validate_floor_hazard_patch(p, f"floor_hazards[{i}]", errors)

    elif msg_type == "ViewEventV1":
        for k in ("epoch", "event_seq", "sim_ns"):
            if not _is_non_neg_int(payload.get(k)):
                errors.append(f"{k} must be a non-negative integer")
        if not isinstance(payload.get("poses"), list):
            errors.append("poses must be an array")
        if "decision_reason" in payload and payload["decision_reason"] is not None:
            dr = payload["decision_reason"]
            if not isinstance(dr, dict):
                errors.append("decision_reason must be an object")
            else:
                _check_unknown_keys(
                    dr, frozenset(("robot_id", "decision_seq", "reason_code", "summary", "guard_state")), errors
                )
                if not _is_non_empty_str(dr.get("robot_id"), 64):
                    errors.append("decision_reason.robot_id required")
                if not _is_non_neg_int(dr.get("decision_seq")):
                    errors.append("decision_reason.decision_seq must be non-negative int")
                if not _is_non_empty_str(dr.get("reason_code"), 64):
                    errors.append("decision_reason.reason_code required")
                if not _is_non_empty_str(dr.get("summary"), 240):
                    errors.append("decision_reason.summary required")
                if dr.get("guard_state") not in HOLD_STATES:
                    errors.append("decision_reason.guard_state invalid")
        hu = payload.get("floor_hazard_updates")
        if not isinstance(hu, list):
            errors.append("floor_hazard_updates must be an array")
        else:
            for i, p in enumerate(hu):
                _validate_floor_hazard_patch(p, f"floor_hazard_updates[{i}]", errors)

    elif msg_type == "DisturbanceRequestV1":
        if not _is_non_neg_int(payload.get("epoch")):
            errors.append("epoch must be a non-negative integer")
        nonce = payload.get("nonce")
        if not _is_non_empty_str(nonce, 128) or len(nonce) < 8:
            errors.append("nonce must be 8-128 chars")
        if not _is_non_neg_int(payload.get("expiry_ns")):
            errors.append("expiry_ns must be a non-negative integer")
        kind = payload.get("kind")
        if kind in _FORBIDDEN_DISTURBANCE_KINDS:
            errors.append(f'forbidden disturbance kind "{kind}": viewer cannot steer, teleport, rewind, or reset')
        elif kind not in DISTURBANCE_KINDS:
            errors.append(f'invalid disturbance kind "{kind}"')
        if not _is_non_empty_str(payload.get("target_handle"), 64):
            errors.append("target_handle required")
        _validate_vec3(payload.get("direction"), "direction", errors)
        if kind == "carton_push":
            fn = payload.get("force_n")
            ds = payload.get("duration_s")
            if not _is_finite_num(fn) or fn < 0 or fn > 60:
                errors.append("carton_push force_n must be in [0, 60]")
            if not _is_finite_num(ds) or ds <= 0 or ds > 0.25:
                errors.append("carton_push duration_s must be in (0, 0.25]")
            if "impulse_ns" in payload:
                errors.append("carton_push should not specify impulse_ns")
        elif kind == "ball_flick":
            imp = payload.get("impulse_ns")
            if not _is_finite_num(imp) or imp < 0 or imp > 3.0:
                errors.append("ball_flick impulse_ns must be in [0, 3.0]")
            if "force_n" in payload or "duration_s" in payload:
                errors.append("ball_flick should not specify force_n or duration_s")

    elif msg_type == "DisturbanceReceiptV1":
        if not _is_non_neg_int(payload.get("epoch")):
            errors.append("epoch must be a non-negative integer")
        nonce = payload.get("nonce")
        if not _is_non_empty_str(nonce, 128) or len(nonce) < 8:
            errors.append("nonce must be 8-128 chars")
        if payload.get("status") not in RECEIPT_STATUSES:
            errors.append("invalid status")
        at = payload.get("applied_tick")
        if not (isinstance(at, int) and not isinstance(at, bool) and at >= -1):
            errors.append("applied_tick must be an integer >= -1")
        if not _is_non_empty_str(payload.get("reason"), 240):
            errors.append("reason required")

    return {"ok": len(errors) == 0, "errors": errors}
