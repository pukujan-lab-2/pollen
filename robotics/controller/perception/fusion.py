"""Strict sensor-only perception & causal fusion (ZERO simulator or truth imports)."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import math
from typing import Any

import numpy as np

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
    ultrasound_min_m: float = 2.0
    mean_luma: float = 128.0
    views_amber_frac: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    views_glare_frac: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    smoke_haze_est: float = 0.0
    crunch_energy: float = 0.0
    low_obstacle_hits: int = 0
    visible_code: str | None = None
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

    def update(self, current_sim_ns: int, samples: list[dict[str, Any]], feedback: dict[str, Any]) -> PerceptionState:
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

        self.state.visible_code = None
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
            elif stream == "audio":
                self.state.crunch_energy = float(p.get("crunch_energy", 0.0))
            elif stream == "close_range_scanner":
                if p.get("checksum_ok"):
                    self.state.visible_code = str(p.get("decoded_code"))

        self.state.sim_ns = current_sim_ns
        self.history.append((current_sim_ns, self.state.to_feature_vector()))
        return self.state

    def history_tensor(self, length: int = 10) -> np.ndarray:
        """Return causal (length, 52) array padded at front with earliest frame."""
        if not self.history:
            return np.zeros((length, 52), dtype=np.float32)
        items = [x[1] for x in list(self.history)[-length:]]
        while len(items) < length:
            items.insert(0, items[0])
        return np.stack(items, axis=0)
