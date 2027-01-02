"""Vehicle-relative geometry in metres. No scene handles or object identities."""

from __future__ import annotations

import math

import numpy as np

WHEELBASE = 1.459
NEAR_M = 0.50
SCAN_M = 5.5
LIDAR_X = 0.20


def gap_squared(x, y, z, height, loaded):
    """Distance to the protected body, forks and load, including space under them.

    Positive x is forward from the axle midpoint. The boxes also cover the
    wheels, mast, fork carriage and the largest rigid carton used in this hall.
    Height is the measured mast slide displacement, not the height of the tips.
    """
    lateral = np.abs(y)
    # Chassis half width .543 m, outermost wheel .55 m. Keep a small
    # geometric allowance separate from the guard's stop margin.
    body = (
        np.maximum(np.maximum(-1.19 - x, x - 0.99), 0) ** 2
        + np.maximum(lateral - 0.56, 0) ** 2
        + np.maximum(z - 2.19, 0) ** 2
    )
    forks = (
        np.maximum(np.maximum(0.92 - x, x - 1.96), 0) ** 2
        + np.maximum(lateral - (0.60 if loaded else 0.43), 0) ** 2
        + np.maximum(z - height - (1.52 if loaded else 0.55), 0) ** 2
    )
    return np.minimum(body, forks)


def bearing(x, y):
    # Distinguish a rear corner from the side of a long pallet.
    angle = math.atan2(float(y), float(x))
    return (
        "front",
        "front left",
        "left",
        "rear left",
        "rear",
        "rear right",
        "right",
        "front right",
    )[round(angle * 4 / math.pi) % 8]


def polar_points(polar):
    """Conservative planar reconstruction for old logged scans without XYZ."""
    ranges = np.asarray(polar, dtype=float)
    if (
        ranges.shape != (36,)
        or not np.isfinite(ranges).all()
        or np.any((ranges < 0) | (ranges > 20))
    ):
        raise ValueError("Invalid LiDAR sectors")
    idx = np.flatnonzero(ranges <= SCAN_M)
    phi = np.deg2rad(10 * idx[:, None] + np.array([0, 5, 10]))
    x = LIDAR_X + ranges[idx, None] * np.cos(phi)
    y = ranges[idx, None] * np.sin(phi)
    return np.column_stack((x.ravel(), y.ravel(), np.full(x.size, 0.4)))


def cloud(payload):
    """Decode bounded vehicle-frame returns. Empty and missing are distinct."""
    xyz = payload.get("surround_mm")
    if not isinstance(xyz, list) or len(xyz) > 1200 or len(xyz) % 3:
        raise ValueError("Missing or invalid surround scan")
    points = np.asarray(xyz, dtype=float).reshape(-1, 3) * 0.001
    if not np.isfinite(points).all() or np.any(np.abs(points) > 8):
        raise ValueError("Invalid return")
    return points
