"""Strict sensor-only perception & causal fusion (ZERO simulator or truth imports)."""

from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from robotics.controller.clearance import cloud

from robotics.contracts.validate import validate_driver_message


@dataclass
class PerceptionState:
    sim_ns: int = 0
    odom_x: float = 0.0
    odom_y: float = 0.0
    odom_yaw: float = 0.0
    speed_mps: float = 0.0
    min_front_m: float = 20.0
    min_rear_m: float = 20.0
    min_any_m: float = 20.0
    polar_36_m: np.ndarray = field(default_factory=lambda: np.full(36, 20.0, dtype=np.float32))
    scan_xy: list[list[float]] = field(default_factory=list)
    surround: np.ndarray | None = None
    ultrasound_min_m: float = 2.0
    mean_luma: float = 128.0
    views_amber_frac: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    views_glare_frac: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    smoke_haze_est: float = 0.0
    crunch_energy: float = 0.0
    low_obstacle_hits: int = 0
    visible_code: str | None = None
    load_clamped: bool = False
    fork_height_m: float = 0.0
    support_kg: float | None = None
    label_kg: float | None = None
    lot: int | None = None
    lift_velocity: float = 0
    pressure_pa: float = 0
    yaw_rate: float = 0
    beacon_visible_ahead: bool = False
    glare_hazard_ahead: bool = False
    dark_environment: bool = False
    wheel_slip_est: float = 0.0
    last_seq_by_stream: dict[str, int] = field(default_factory=dict)

    def to_feature_vector(self) -> np.ndarray:
        """Compact 52-D normalized sensor feature vector for JEPA Dots 2 / H-JEPA."""
        polar_norm = np.clip(self.polar_36_m / 20.0, 0.0, 1.0)
        scalars = np.array(
            [
                np.clip(self.odom_x / 60.0, -1.0, 1.0),
                np.clip(self.odom_y / 20.0, -1.0, 1.0),
                math.sin(self.odom_yaw),
                math.cos(self.odom_yaw),
                np.clip(self.speed_mps / 1.5, -1.0, 1.0),
                np.clip(self.min_front_m / 20.0, 0.0, 1.0),
                np.clip(self.min_rear_m / 20.0, 0.0, 1.0),
                np.clip(self.ultrasound_min_m / 2.0, 0.0, 1.0),
                np.clip(self.mean_luma / 255.0, 0.0, 1.0),
                float(self.views_amber_frac[0]),
                float(self.views_glare_frac[0]),
                float(self.smoke_haze_est),
                float(self.crunch_energy),
                np.clip(self.low_obstacle_hits / 50.0, 0.0, 1.0),
                float(self.beacon_visible_ahead),
                float(self.wheel_slip_est),
            ],
            dtype=np.float32,
        )
        return np.concatenate([polar_norm, scalars], axis=0)


class SensorFusion:
    """Maintains causal 2-second stream buffers and produces sensor-only PerceptionState."""

    def __init__(self, epoch: int, start_pose: tuple[float, float, float] = (2.0, 0.0, 0.0)) -> None:
        self.epoch = int(epoch)
        self.history: deque[tuple[int, np.ndarray]] = deque(maxlen=20)
        self._last_odom_ns: int | None = None
        self.state = PerceptionState(odom_x=start_pose[0], odom_y=start_pose[1], odom_yaw=start_pose[2])
        self._prev_imu_ax = 0.0

    def update(
        self, current_sim_ns: int, samples: list[dict[str, Any]], feedback: dict[str, Any]
    ) -> PerceptionState:
        fb_ok = validate_driver_message("FeedbackV1", feedback, expected_epoch=self.epoch)["ok"]
        if fb_ok:
            if self._last_odom_ns is not None and current_sim_ns > self._last_odom_ns:
                dt = (current_sim_ns - self._last_odom_ns) / 1e9
                spd = float(feedback["wheel_speed_mps"])
                yaw_rate = float(feedback["imu_gyro_rps"][2])
                self.state.odom_yaw += yaw_rate * dt
                self.state.odom_x += spd * math.cos(self.state.odom_yaw) * dt
                self.state.odom_y += spd * math.sin(self.state.odom_yaw) * dt
                # Rough slip indicator: disagreement between wheel speed and IMU longitudinal trend
                ax = float(feedback["imu_accel_mps2"][0])
                self.state.wheel_slip_est = float(min(1.0, abs(ax - self._prev_imu_ax) * 0.2))
                self._prev_imu_ax = ax
            self._last_odom_ns = current_sim_ns
            self.state.speed_mps = float(feedback["wheel_speed_mps"])
            self.state.load_clamped = feedback.get("clamp_closed_frac", 0.0) > 0.5
            self.state.fork_height_m = float(feedback.get("fork_height_m", 0.0))
            self.state.pressure_pa = float(feedback.get("hydraulic_pressure_pa", 0))
            self.state.yaw_rate = float(feedback["imu_gyro_rps"][2])

        self.state.visible_code = None
        self.state.label_kg = self.state.lot = self.state.support_kg = None
        self.state.surround = None
        for sample in samples:
            res = validate_driver_message(
                "SampleV1", sample, expected_epoch=self.epoch, current_sim_ns=current_sim_ns
            )
            if not res["ok"] or not sample["valid"]:
                continue
            stream = sample["stream"]
            self.state.last_seq_by_stream[stream] = int(sample["sequence"])
            p = sample["payload"]
            if stream == "lidar_16":
                if "surround_mm" in p:
                    try:
                        self.state.surround = cloud(p)
                    except (TypeError, ValueError, OverflowError):
                        continue  # The independent guard also rejects the raw packet.
                self.state.scan_xy = p.get("scan_xy", [])
                self.state.min_any_m = float(p.get("min_range_m", 20.0))
                self.state.min_front_m = float(p.get("min_front_m", self.state.min_any_m))
                self.state.min_rear_m = float(p.get("min_rear_m", self.state.min_any_m))
                self.state.low_obstacle_hits = int(p.get("low_obstacle_hit_count", 0))
                polar = p.get("polar_36_m")
                if isinstance(polar, list) and len(polar) == 36:
                    self.state.polar_36_m = np.array(polar, dtype=np.float32)
            elif stream == "ultrasound":
                self.state.ultrasound_min_m = float(p.get("min_front_m", p.get("min_range_m", 2.0)))
            elif stream == "cameras_surround":
                self.state.mean_luma = float(p.get("mean_luma", 128.0))
                va = p.get("views_amber_frac")
                if isinstance(va, list) and len(va) == 4:
                    self.state.views_amber_frac = tuple(float(x) for x in va)  # type: ignore[assignment]
                vg = p.get("views_glare_frac")
                if isinstance(vg, list) and len(vg) == 4:
                    self.state.views_glare_frac = tuple(float(x) for x in vg)  # type: ignore[assignment]
                self.state.smoke_haze_est = float(p.get("smoke_haze_est", 0.0))
                self.state.beacon_visible_ahead = self.state.views_amber_frac[0] >= 0.04
                self.state.glare_hazard_ahead = self.state.views_glare_frac[0] >= 0.12
                self.state.dark_environment = self.state.mean_luma < 18.0
            elif stream == "mast_load" and current_sim_ns - sample["capture_end_ns"] <= 60_000_000:
                self.state.support_kg = p.get("supported_kg")
                self.state.lift_velocity = p.get("velocity_mps", 0)
            elif stream == "audio":
                self.state.crunch_energy = float(p.get("crunch_energy", 0.0))
            elif stream == "close_range_scanner" and p.get("checksum_ok"):
                code = str(p.get("decoded_code"))
                if code.startswith("F") and "/" in code:
                    self._read_floor_tag(code, p)
                else:
                    self.state.visible_code = code
                    if current_sim_ns - sample["capture_end_ns"] <= 200_000_000:
                        self.state.label_kg, self.state.lot = p.get("label_kg"), p.get("lot")

        self.state.sim_ns = current_sim_ns
        self.history.append((current_sim_ns, self.state.to_feature_vector()))
        return self.state

    def _read_floor_tag(self, code: str, p: dict[str, Any]) -> None:
        """Correct accumulated wheel and gyro drift from a nearby 4 m grid tag."""
        try:
            i, j = map(int, code[1:].split("/"))
            along, across, angle = float(p["along_m"]), float(p["across_m"]), -float(p["skew_rad"])
        except (ValueError, KeyError, TypeError):
            return
        if not (abs(angle) <= 3.2 and math.hypot(along, across) < 2.55):
            return
        c, s = math.cos(angle), math.sin(angle)
        x, y = 4 * i - c * along + s * across, 4 * j - s * along - c * across
        st = self.state
        # Recover after sliding on debris or being pushed in a blackout.
        # Reject jumps of a full marker pitch to an adjacent square.
        if math.hypot(x - st.odom_x, y - st.odom_y) < 3.8:
            st.odom_x += 0.42 * (x - st.odom_x)
            st.odom_y += 0.42 * (y - st.odom_y)
            st.odom_yaw += 0.35 * math.remainder(angle - st.odom_yaw, math.tau)

    def history_tensor(self, length: int = 10) -> np.ndarray:
        """Return causal (length, 52) array padded at front with earliest frame."""
        if not self.history:
            return np.zeros((length, 52), dtype=np.float32)
        items = [x[1] for x in list(self.history)[-length:]]
        while len(items) < length:
            items.insert(0, items[0])
        return np.stack(items, axis=0)
