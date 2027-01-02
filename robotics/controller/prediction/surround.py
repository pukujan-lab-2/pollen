"""Action-conditioned return tracking. Only a truck's own measurements enter this module."""

from __future__ import annotations

import math
from collections import deque

import numpy as np
import onnxruntime as ort

from robotics.controller.clearance import (
    LIDAR_X,
    NEAR_M,
    WHEELBASE,
    bearing,
    gap_squared,
)

TIMES = (0.25, 0.5, 1.0, 2.0)
# Check between predicted locations too, so a crossing can fall between two horizons.
CHECKS = np.arange(1, 17) / 8
RIGHT = np.searchsorted(TIMES, CHECKS)
LEFT_TIME = np.array((0.0, *TIMES))[RIGHT]
WEIGHT = ((CHECKS - LEFT_TIME) / (np.asarray(TIMES)[RIGHT] - LEFT_TIME))[
    None, :, None, None
]


class ReturnHistory:
    """Last three near-field scans with wheel and gyro motion removed."""

    def __init__(self):
        self.frames = deque(maxlen=2)

    def update(self, state):
        points = state.surround
        if points is None:
            self.frames.clear()
            return None
        # Keep the nearest surface per 10 degrees in each height band. The
        # independent guard checks the higher resolution original returns.
        if len(points):
            x, y, z = points.T
            sector = ((np.arctan2(y, x - LIDAR_X) % (2 * np.pi)) * (18 / np.pi)).astype(
                int
            ) + 36 * (z > 1.55)
            order = np.argsort((x - LIDAR_X) ** 2 + y**2)
            selection = np.unique(sector[order], return_index=True)[1]
            points = points[order[selection]]
        stamp = state.sim_ns
        if self.frames and stamp - self.frames[-1][0] != 100_000_000:
            self.frames.clear()
        v, w = state.speed_mps, state.yaw_rate
        c, s = math.cos(0.1 * w), math.sin(0.1 * w)
        positions = []
        for _, previous in self.frames:
            if len(previous):
                # Express each previous surface in the current vehicle frame.
                a = previous[:, 0] - 0.1 * v
                b = previous[:, 1].copy()
                previous[:, 0] = a * c + b * s
                previous[:, 1] = b * c - a * s
                dx = previous[None, :, 0] - points[:, None, 0]
                dy = previous[None, :, 1] - points[:, None, 1]
                dz = previous[None, :, 2] - points[:, None, 2]
                j = (dx * dx + dy * dy + 0.12 * dz * dz).argmin(axis=1)
                positions.append(previous[j, :2])
            else:
                positions.append(points[:, :2])
        self.frames.append((stamp, points.copy()))
        if not len(points):
            return (points, None)
        # Reject ambiguous jumps. Static returns do not gain an artificial
        # approach speed from range noise or a change of nearest surface.
        current = points[:, :2]
        velocity = np.zeros_like(current)
        if len(positions) == 2:
            old, prior = positions
            velocity = (current - old) * 5
            motion = np.linalg.norm(velocity, axis=1)
            error = np.linalg.norm(old - 2 * prior + current, axis=1)
            velocity[(motion < 0.28) | (motion > 3.8) | (error > 0.18)] = 0
        frames = np.empty((len(points), 3, 9), dtype=np.float32)
        for i, t in enumerate((-0.2, -0.1, 0.0)):
            frames[:, i, :2] = (current + t * velocity) / 4.0
            frames[:, i, 2] = (
                points[:, 2] - state.fork_height_m - t * state.lift_velocity
            ) / 3.0
        frames[:, :, 3:5] = velocity[:, None, :] / 3.0
        frames[:, :, 5:] = [v, w, state.lift_velocity, float(state.load_clamped)]
        return points, frames


class SurroundPredictor:
    def __init__(self, path):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(path), opts, providers=["CPUExecutionProvider"]
        )

    def forecast(self, state, tracked, menu):
        points, frames = tracked
        n = len(points)
        if not n:
            return [
                {"gap_m": None, "bearing": None, "at_s": None, "breach_s": None}
                for _ in menu
            ]
        actions = np.asarray(
            [[v, v * math.tan(steer) / WHEELBASE, lift] for v, steer, lift in menu],
            dtype=np.float32,
        )
        (delta,) = self.session.run(
            None,
            {
                "history": np.tile(frames, (len(menu), 1, 1)),
                "action": np.repeat(actions, n, axis=0),
            },
        )
        if delta.shape != (len(menu) * n, 4, 3) or not np.isfinite(delta).all():
            raise ValueError("Invalid surround forecast")
        trajectory = np.zeros((len(menu), 5, n, 3), np.float32)
        trajectory[:, 1:] = delta.reshape(len(menu), n, 4, 3).transpose(0, 2, 1, 3)
        displacement = (
            trajectory[:, RIGHT] * (1 - WEIGHT) + trajectory[:, RIGHT + 1] * WEIGHT
        )
        x = points[:, 0] + displacement[:, :, :, 0]
        y = points[:, 1] + displacement[:, :, :, 1]
        height = np.clip(state.fork_height_m + displacement[:, :, :, 2], 0, 3.05)
        gaps = gap_squared(x, y, points[:, 2], height, state.load_clamped)
        out = []
        for i, option in enumerate(gaps):
            k, j = divmod(int(option.argmin()), n)
            danger = np.flatnonzero(option.min(axis=1) < NEAR_M**2)
            out.append(
                {
                    "gap_m": round(math.sqrt(option[k, j]), 3),
                    "bearing": bearing(points[j, 0], points[j, 1]),
                    "at_s": float(CHECKS[k]),
                    "breach_s": float(CHECKS[danger[0]]) if len(danger) else None,
                }
            )
        return out
