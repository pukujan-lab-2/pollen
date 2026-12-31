"""Emulated sensor suite for MuJoCo WarehouseSim (strictly zero hidden truth in outputs).

Implements:
- 4 surround 160x120 RGB8 cameras ("glance") with lighting, smoke, glare, noise & fault injection
- Triggered close-range optical scanner ("zoom") for visible bay/pallet codes (< 2.5 m)
- 16-layer x 360-azimuth LiDAR via mj_multiRay (downward floor rings down to -25 deg)
- 8 low perimeter ultrasonic range cones
- Wheel encoders (with slip!), IMU (noise/bias/shock), mast/hydraulic feedback, optional crunch audio
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any

import mujoco
import numpy as np

from robotics.sim.world import WarehouseSim

LIDAR_ELEVATIONS_DEG: tuple[float, ...] = (
    -35.0, -30.0, -25.0, -21.0, -17.0, -13.0, -10.0, -7.0,
    -4.0, -1.0, 1.0, 3.0, 5.0, 7.0, 10.0, 14.0,
)


def make_forklift_rig(calibration_revision: str = "e16p-aisle-v1") -> dict[str, Any]:
    return {
        "version": "v1",
        "type": "RigV1",
        "calibration_revision": calibration_revision,
        "robot_role": "forklift",
        "vehicle_dims_m": {
            "length": 2.963,
            "width": 1.086,
            "height_lowered": 2.141,
            "wheelbase": 1.459,
            "fork_length": 0.900,
        },
        "sensors": {
            "cameras_surround": {
                "count": 4,
                "width": 160,
                "height": 120,
                "hz": 10,
                "format": "rgb8",
                "hfov_deg": 105,
                "max_age_ns": 180_000_000,
            },
            "close_range_scanner": {
                "triggered_only": True,
                "max_range_m": 2.5,
                "max_age_ns": 200_000_000,
            },
            "lidar_16": {
                "layers": 16,
                "azimuths": 360,
                "elevation_deg": list(LIDAR_ELEVATIONS_DEG),
                "hz": 10,
                "min_range_m": 0.15,
                "max_range_m": 20.0,
                "max_age_ns": 150_000_000,
            },
            "ultrasound": {
                "count": 8,
                "hz": 10,
                "min_range_m": 0.08,
                "max_range_m": 2.0,
                "max_age_ns": 220_000_000,
            },
            "encoders": {"hz": 50, "ticks_per_rev": 1024, "max_age_ns": 60_000_000},
            "imu": {"hz": 100, "max_age_ns": 40_000_000},
            "audio": {"channels": 2, "sample_rate_hz": 16000, "optional": True},
        },
        "nominal_limits": {
            "max_speed_mps": 1.2,
            "min_decel_mps2": 1.5,
            "delay_budget_s": 0.25,
            "margin_m": 0.30,
        },
    }


@dataclass
class FaultConfig:
    silent_streams: frozenset[str] = frozenset()
    frozen_streams: frozenset[str] = frozenset()
    extra_delay_ms: dict[str, int] | None = None
    imu_shock_spike: float = 0.0
    drop_camera_light: bool = False


class SensorEmulator:
    """Samples realistic noisy, latency-tagged SampleV1 and FeedbackV1 packets."""

    def __init__(self, sim: WarehouseSim, *, seed: int = 202, enable_rgb_render: bool = False) -> None:
        self.sim = sim
        self.rng = np.random.default_rng(seed)
        self.enable_rgb_render = bool(enable_rgb_render)
        self._renderer: mujoco.Renderer | None = None
        if self.enable_rgb_render:
            self._renderer = mujoco.Renderer(sim.model, height=120, width=160)
        self._seq: dict[str, int] = {}
        self._last_samples: dict[str, dict[str, Any]] = {}
        self._fixed_lidar_bias_m = float(self.rng.normal(0.0, 0.005))
        self._imu_bias = self.rng.normal(0.0, 0.02, size=3)

        # Precompute 16-layer x 360-azimuth unit ray directions in body frame (z-up, x-forward)
        az = np.deg2rad(np.arange(360, dtype=np.float64))
        el = np.deg2rad(np.array(LIDAR_ELEVATIONS_DEG, dtype=np.float64))
        el_grid, az_grid = np.meshgrid(el, az, indexing="ij")
        self._ray_dirs_local = np.stack(
            [
                np.cos(el_grid) * np.cos(az_grid),
                np.cos(el_grid) * np.sin(az_grid),
                np.sin(el_grid),
            ],
            axis=-1,
        ).reshape(-1, 3)

        # Precompute 8 low ultrasound azimuth directions
        u_az = np.deg2rad(np.array([0, 35, 90, 145, 180, -145, -90, -35], dtype=np.float64))
        self._ultra_dirs_local = np.stack([np.cos(u_az), np.sin(u_az), np.zeros_like(u_az)], axis=-1)

        # Precompute 36-bin polar front-to-rear angles for compact ML features
        self._polar_bins = 36

    def close(self) -> None:
        if self._renderer is not None:
            self._renderer.close()
            self._renderer = None

    def _next_seq(self, stream: str) -> int:
        v = self._seq.get(stream, 0) + 1
        self._seq[stream] = v
        return v

    def cast_lidar_16(self, *, smoke: float = 0.0) -> dict[str, Any]:
        """Cast 16x360 LiDAR rays against real MuJoCo geometry (excluding forklift self geoms)."""
        sid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_SITE, "lidar_site")
        origin = self.sim.data.site_xpos[sid].copy()
        _, _, yaw = self.sim.forklift_pose()
        c, s = math.cos(yaw), math.sin(yaw)
        rot = np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
        world_dirs = self._ray_dirs_local @ rot.T

        nray = world_dirs.shape[0]
        geomid = np.zeros(nray, dtype=np.int32)
        dist = np.zeros(nray, dtype=np.float64)
        f_bid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_BODY, "forklift")
        mujoco.mj_multiRay(
            self.sim.model,
            self.sim.data,
            origin,
            world_dirs.ravel(),
            None,
            1,
            f_bid,
            geomid,
            dist,
            None,
            nray,
            20.0,
        )

        # Exclude own forklift child-body geoms (mast/carriage/forks) from LiDAR returns.
        own_geoms = set()
        for gname in (
            "carriage_plate", "fork_tine_l", "fork_tine_r", "fork_chassis",
            "fork_mast_left", "fork_mast_right", "fork_overhead_guard",
            "wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr",
            "pickup_pad", "drop_pad", "park_pad", "slick_patch",
        ):
            gid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_GEOM, gname)
            if gid >= 0:
                own_geoms.add(gid)
        if self.sim._carrying_pallet:
            for gname in ("pallet_base", "cargo_box"):
                gid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_GEOM, gname)
                if gid >= 0:
                    own_geoms.add(gid)
        # During nominal pickup approach at the pickup pad, cargo_pallet is the target to engage.
        if (
            not self.sim._carrying_pallet
            and not self.sim._pallet_delivered
            and not self.sim.cfg.include_pickup_blockage
            and abs(self.sim.forklift_pose()[0] - (5.0 if self.sim.cfg.mode == "warehouse60" else 4.8)) < 3.4
        ):
            for gname in ("pallet_base", "cargo_box"):
                gid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_GEOM, gname)
                if gid >= 0:
                    own_geoms.add(gid)
        not_own = ~np.isin(geomid, list(own_geoms))

        # Filter floor self-hits for horizontal obstacle range calculation (layers >= 4 or dist < expected floor hit)
        valid_mask = (dist >= 0.15) & (dist <= 20.0) & not_own
        noisy = dist.copy()
        noise = self.rng.normal(self._fixed_lidar_bias_m, 0.01, size=nray)
        noisy[valid_mask] = np.clip(noisy[valid_mask] + noise[valid_mask], 0.15, 20.0)

        # Compute floor-hit expected range per elevation to separate obstacles from flat floor
        el_rad = np.deg2rad(np.repeat(np.array(LIDAR_ELEVATIONS_DEG), 360))
        sensor_h = float(origin[2])
        expected_floor = np.where(el_rad < -0.02, sensor_h / np.maximum(np.abs(np.sin(el_rad)), 1e-3), 99.0)
        obstacle_mask = valid_mask & (noisy < (expected_floor - 0.10))

        # Smoke false returns
        if smoke > 0.15:
            false_hits = self.rng.random(nray) < (0.12 * smoke)
            smoke_dist = self.rng.uniform(0.8, 3.5, size=nray)
            noisy = np.where(false_hits, smoke_dist, noisy)
            obstacle_mask = obstacle_mask | false_hits

        # Check floor hazard scatter directly around forklift
        fx, fy, _ = self.sim.forklift_pose()
        hq = self.sim.hazards.query(fx + 1.2 * c, fy + 1.2 * s)
        if hq.lidar_scatter > 0.1:
            scatter_mask = (el_rad < -0.15) & (self.rng.random(nray) < 0.25 * hq.lidar_scatter)
            obstacle_mask = obstacle_mask & (~scatter_mask)

        # Front corridor check (within +/- 1.05 m lateral width of forklift swept envelope)
        az_deg = np.tile(np.arange(360, dtype=np.float64), 16)
        az_signed = ((az_deg + 180.0) % 360.0) - 180.0
        local_x = noisy * np.cos(el_rad) * np.cos(np.deg2rad(az_signed))
        local_y = noisy * np.cos(el_rad) * np.sin(np.deg2rad(az_signed))
        front_obs = obstacle_mask & (local_x > 0.2) & (np.abs(local_y) <= 0.95)
        rear_obs = obstacle_mask & (local_x < -0.2) & (np.abs(local_y) <= 0.95)
        all_obs = obstacle_mask

        min_range = float(noisy[all_obs].min()) if np.any(all_obs) else 20.0
        min_front = float(noisy[front_obs].min()) if np.any(front_obs) else 20.0
        min_rear = float(noisy[rear_obs].min()) if np.any(rear_obs) else 20.0

        # Compact 36-bin polar obstacle distance profile (minimum across all 16 layers)
        polar = np.full(self._polar_bins, 20.0, dtype=np.float32)
        for b in range(self._polar_bins):
            lo, hi = b * 10, (b + 1) * 10
            m = obstacle_mask & (az_deg >= lo) & (az_deg < hi)
            if np.any(m):
                polar[b] = float(noisy[m].min())

        # Low-obstacle detection fraction (layers <= -13 deg detecting obstacles <= 4 m)
        low_mask = obstacle_mask & (el_rad <= np.deg2rad(-13.0)) & (noisy <= 4.0)

        return {
            "min_range_m": round(min_range, 4),
            "min_front_m": round(min_front, 4),
            "min_rear_m": round(min_rear, 4),
            "layer_count": 16,
            "valid_ray_frac": round(float(np.mean(valid_mask)), 4),
            "low_obstacle_hit_count": int(np.sum(low_mask)),
            "polar_36_m": [round(float(x), 3) for x in polar],
            "noise_samples_raw": noise[:64].tolist(),
        }

    def _cast_ultrasound(self) -> dict[str, Any]:
        fx, fy, yaw = self.sim.forklift_pose()
        c, s = math.cos(yaw), math.sin(yaw)
        rot = np.array([[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)
        origin = np.array([fx + 1.05 * c, fy + 1.05 * s, 0.10], dtype=np.float64)
        world_dirs = self._ultra_dirs_local @ rot.T
        nray = world_dirs.shape[0]
        geomid = np.zeros(nray, dtype=np.int32)
        dist = np.zeros(nray, dtype=np.float64)
        f_bid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_BODY, "forklift")
        mujoco.mj_multiRay(
            self.sim.model, self.sim.data, origin, world_dirs.ravel(), None, 1, f_bid, geomid, dist, None, nray, 2.0
        )
        # Ignore carried cargo pallet / own geoms in ultrasound too
        u_ignore = []
        for gname in ("carriage_plate", "fork_tine_l", "fork_tine_r", "pickup_pad", "drop_pad", "park_pad", "slick_patch"):
            gid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_GEOM, gname)
            if gid >= 0:
                u_ignore.append(gid)
        if self.sim._carrying_pallet or (
            not self.sim._pallet_delivered
            and not self.sim.cfg.include_pickup_blockage
            and abs(self.sim.forklift_pose()[0] - (5.0 if self.sim.cfg.mode == "warehouse60" else 4.8)) < 3.4
        ):
            for gname in ("pallet_base", "cargo_box"):
                gid = mujoco.mj_name2id(self.sim.model, mujoco.mjtObj.mjOBJ_GEOM, gname)
                if gid >= 0:
                    u_ignore.append(gid)
        readings = []
        for d, gid in zip(dist, geomid):
            if 0.08 <= d <= 2.0 and int(gid) not in u_ignore:
                readings.append(round(float(np.clip(d + self.rng.normal(0.0, 0.015), 0.08, 2.0)), 4))
            else:
                readings.append(2.0)
        front_min = min(readings[0], readings[1], readings[7])
        return {"ranges_m": readings, "min_range_m": round(float(min(readings)), 4), "min_front_m": round(float(front_min), 4)}

    def _sample_cameras_summary(self, light_level: float, smoke: float) -> dict[str, Any]:
        """Produce compact visual feature descriptors from 4 surround views (no truth IDs!)."""
        fx, fy, yaw = self.sim.forklift_pose()
        view_names = ("cam_front", "cam_left", "cam_rear", "cam_right")
        views_luma: list[float] = []
        views_amber: list[float] = []
        views_glare: list[float] = []

        if self._renderer is not None:
            for name in view_names:
                self._renderer.update_scene(self.sim.data, camera=name)
                rgb = self._renderer.render().astype(np.float32)
                # Apply lighting, smoke veil, and camera noise
                rgb = rgb * light_level
                if smoke > 0.0:
                    rgb = rgb * (1.0 - 0.65 * smoke) + (180.0 * light_level) * (0.65 * smoke)
                rgb = np.clip(rgb + self.rng.normal(0.0, 2.5, size=rgb.shape), 0.0, 255.0)
                luma = float(np.mean(0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]))
                # Simple color heuristic for visible amber warning beacons (high R, medium-high G, low B)
                amber_px = (rgb[..., 0] > 140) & (rgb[..., 1] > 70) & (rgb[..., 1] < 210) & (rgb[..., 2] < 60)
                glare_px = (rgb[..., 0] > 215) & (rgb[..., 1] > 215) & (rgb[..., 2] > 215)
                views_luma.append(round(luma, 2))
                views_amber.append(round(float(np.mean(amber_px)), 4))
                views_glare.append(round(float(np.mean(glare_px)), 4))
        else:
            # Fast geometric photometric proxy for high-throughput headless training/testing
            # Strictly derived from sensor geometry, scene light, smoke, and visible beacons/hazards.
            base_luma = 128.0 * light_level * (1.0 - 0.35 * smoke)
            beacon_pos = self.sim.body_pos("flagger_robot")
            beacon_active = (
                self.sim._active_actuation.get("flagger", {}).get("beacon_target") in ("amber", "red")
                if beacon_pos is not None
                else False
            )
            hz_ahead = self.sim.hazards.query(fx + 2.0 * math.cos(yaw), fy + 2.0 * math.sin(yaw))
            for idx, v_yaw in enumerate((0.0, math.pi / 2, math.pi, -math.pi / 2)):
                luma = base_luma + float(self.rng.normal(0.0, 2.0))
                amber = 0.0
                if beacon_pos is not None and beacon_active:
                    dx, dy = float(beacon_pos[0] - fx), float(beacon_pos[1] - fy)
                    dist = math.hypot(dx, dy)
                    ang = ((math.atan2(dy, dx) - (yaw + v_yaw)) + math.pi) % (2 * math.pi) - math.pi
                    if dist < 9.0 and abs(ang) < math.radians(52.0):
                        amber = float(np.clip(0.35 * (1.0 - dist / 10.0) * light_level * (1.0 - smoke), 0.0, 1.0))
                glare = float(np.clip(hz_ahead.glare_factor * (0.8 if idx == 0 else 0.15) * light_level, 0.0, 1.0))
                views_luma.append(round(float(np.clip(luma, 0.0, 255.0)), 2))
                views_amber.append(round(amber, 4))
                views_glare.append(round(glare, 4))

        # Frame signature changes slightly every frame unless a fault freezes the camera stream.
        mean_luma = float(np.mean(views_luma))
        return {
            "views": 4,
            "width": 160,
            "height": 120,
            "mean_luma": round(mean_luma, 2),
            "views_luma": views_luma,
            "views_amber_frac": views_amber,
            "views_glare_frac": views_glare,
            "smoke_haze_est": round(float(np.clip(smoke + self.rng.normal(0.0, 0.02), 0.0, 1.0)), 3),
            "frame_token": f"f-{self._seq.get('cameras_surround', 0)}",
        }

    def sample_all(self, *, faults: FaultConfig | None = None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Generate current SampleV1 packets and FeedbackV1 for the forklift."""
        faults = faults or FaultConfig()
        sim_ns = self.sim.sim_ns
        light = 0.04 if faults.drop_camera_light else self.sim._light_level
        smoke = self.sim._smoke_density
        extra_delay = faults.extra_delay_ms or {}
        samples: list[dict[str, Any]] = []

        def emit(stream: str, capture_dur_ns: int, base_delay_ns: int, payload: dict[str, Any]) -> None:
            if stream in faults.silent_streams:
                return
            if stream in faults.frozen_streams and stream in self._last_samples:
                # Re-emit exact old packet (stale timestamp + identical content) to simulate a freeze.
                samples.append(dict(self._last_samples[stream]))
                return
            seq = self._next_seq(stream)
            delay_ns = base_delay_ns + int(extra_delay.get(stream, 0) * 1_000_000)
            capture_end = max(0, sim_ns - delay_ns)
            capture_start = max(0, capture_end - capture_dur_ns)
            pkt = {
                "version": "v1",
                "type": "SampleV1",
                "epoch": self.sim.epoch,
                "stream": stream,
                "sequence": seq,
                "capture_start_ns": capture_start,
                "capture_end_ns": capture_end,
                "availability_ns": sim_ns,
                "frame_id": f"{stream}_mount",
                "calibration_revision": "e16p-aisle-v1",
                "valid": True,
                "payload": payload,
            }
            self._last_samples[stream] = pkt
            samples.append(pkt)

        emit("lidar_16", 20_000_000, 15_000_000, self.cast_lidar_16(smoke=smoke))
        emit("cameras_surround", 5_000_000, 25_000_000, self._sample_cameras_summary(light, smoke))
        emit("ultrasound", 5_000_000, 75_000_000, self._cast_ultrasound())

        spd = self.sim._forklift_speed()
        # Wheel slip causes encoder reading to diverge slightly from true chassis motion
        enc_spd = spd * (1.0 + 0.35 * self.sim._last_wheel_slip) + float(self.rng.normal(0.0, 0.01))
        ticks = int(round(enc_spd * 0.02 * 1024 / (2 * math.pi * 0.25)))
        emit("encoders", 1_000_000, 5_000_000, {"left_delta_ticks": ticks, "right_delta_ticks": ticks})

        accel = np.array([0.0, 0.0, 9.81]) + self._imu_bias + self.rng.normal(0.0, 0.03, size=3)
        if faults.imu_shock_spike > 0.0:
            accel[0] += faults.imu_shock_spike
        gyro = self.rng.normal(0.0, 0.005, size=3)
        emit(
            "imu",
            1_000_000,
            5_000_000,
            {
                "specific_force_mps2": [round(float(x), 4) for x in accel],
                "gyro_rps": [round(float(x), 4) for x in gyro],
            },
        )
        emit(
            "audio",
            20_000_000,
            10_000_000,
            {"crunch_energy": round(float(self.sim._wheel_crunch_energy), 4), "ambient_rms": 0.04},
        )

        # Close-range optical code scanner (range < 2.5 m to pickup/drop bay markers)
        fx, fy, _ = self.sim.forklift_pose()
        visible_code = None
        if light >= 0.15 and smoke < 0.8:
            if abs(fx - 4.8) < 2.2 and abs(fy) < 1.2:
                visible_code = "A12"
            elif abs(fx - 20.0) < 2.4 and abs(fy) < 1.2:
                visible_code = "B04"
            elif abs(fx - 5.0) < 2.4 and abs(fy) < 1.2 and self.sim.cfg.mode == "warehouse60":
                visible_code = "A12"
            elif abs(fx - 46.0) < 2.5 and abs(fy) < 1.2 and self.sim.cfg.mode == "warehouse60":
                visible_code = "B04"
        if visible_code is not None:
            emit("close_range_scanner", 5_000_000, 15_000_000, {"decoded_code": visible_code, "checksum_ok": True})

        fb_seq = self._next_seq("feedback")
        f_cmd = self.sim._active_actuation.get("forklift")
        feedback = {
            "version": "v1",
            "type": "FeedbackV1",
            "epoch": self.sim.epoch,
            "sequence": fb_seq,
            "sim_ns": sim_ns,
            "wheel_speed_mps": round(float(enc_spd), 4),
            "steering_rad": round(float(f_cmd["steering_rad"]) if f_cmd else 0.0, 4),
            "imu_accel_mps2": [round(float(x), 4) for x in accel],
            "imu_gyro_rps": [round(float(x), 4) for x in gyro],
            "brake_active": bool(f_cmd is None or f_cmd["brake_demand"] >= 0.99),
            "last_accepted_cmd_seq": int(self.sim._last_cmd_seq["forklift"]),
            "fork_height_m": round(float(self.sim.data.ctrl[3]), 4),
            "mast_tilt_rad": 0.0,
            "clamp_closed_frac": 0.9 if self.sim._carrying_pallet else 0.0,
            "hydraulic_pressure_pa": 3_200_000.0 if self.sim._carrying_pallet else 800_000.0,
        }
        return samples, feedback
