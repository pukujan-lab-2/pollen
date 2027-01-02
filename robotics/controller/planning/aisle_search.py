"""Short-horizon path search in the truck's odometry frame.

Only LiDAR observations enter the rolling map. A moving crossing gets a yield,
while a persistent obstruction can earn a diversion. Never change a shelf
approach or a reverse manoeuvre.
"""

import math
from collections import deque

import numpy as np

from robotics.controller.clearance import NEAR_M


def _surface(points, station, tangent, normal):
    delta = points - station
    return delta @ tangent, delta @ normal


def _smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def bypass(path, start, hits, target):
    """Search clearance on both sides, returning to the exact original tangent.

    Compare complete curves including the steered front load and rear corner.
    An empty result leaves the original route and the normal brake in charge.
    """
    if len(path) - start < 75:
        return None
    lane = np.asarray(path[start : start + 175])
    tangent = lane[5] - lane[0]
    tangent /= max(1e-8, np.linalg.norm(tangent))
    normal = np.array([-tangent[1], tangent[0]])
    forward, lateral = _surface(lane, lane[0], tangent, normal)
    distance, side = _surface(np.asarray(target), lane[0], tangent, normal)
    # The truck needs room to move out, straighten with a load, and merge.
    if not 5.1 <= distance <= 10.5 or abs(side) > 1.05:
        return None
    span = int(np.searchsorted(np.maximum.accumulate(forward), distance + 6.4))
    if span >= len(lane) or np.max(np.abs(lateral[:span])) > 0.95 or np.any(np.diff(forward[:span]) < 0.02):
        return None
    x = forward[:span]
    horizon = x[-1]
    lane = lane[:span]
    along, across = _surface(hits, lane[0], tangent, normal)
    nearby = (along > -1.2) & (along < horizon + 1.8) & (abs(across) < 4.4)
    if not nearby.any():
        return None
    obstacles = hits[nearby]
    best = math.inf
    choice = None
    # Smooth lateral ramps leave a straight section through the pinch point.
    ramp = _smooth(x / (distance - 0.9)) * _smooth((horizon - x) / (horizon - distance - 1.6))
    for width in (1.45, 1.85, 2.25, 2.65):
        for sign in (-1, 1):
            curve = lane + np.outer(sign * width * ramp, normal)
            direction = np.diff(curve, axis=0)
            ds = np.linalg.norm(direction, axis=1)
            direction /= np.maximum(1e-8, ds)[:, None]
            if (np.linalg.norm(np.diff(direction, axis=0), axis=1) / ds[1:]).max() > 0.63:
                continue
            # Discs cover the chassis, carriage and pallet. Sample every ~30 cm.
            spine = curve[:-1:2]
            fwd = direction[::2]
            # Check the overhangs at both ends too. When steering back to
            # the aisle centre the counterweight swings towards the rack.
            swept = np.vstack([spine + length * fwd for length in (-1.19, -0.60, 0.0, 0.65, 1.30, 1.96)])
            diff = swept[:, None] - obstacles
            gap = float(np.sqrt(np.min(np.einsum("ijk,ijk->ij", diff, diff))))
            # Load half-width, the independent guard's clearance and room
            # for tracking error between scan samples.
            if gap < 0.60 + NEAR_M + 0.25:
                continue
            cost = float(ds.sum()) + 0.24 * width + 0.22 / (gap - 0.81)
            if cost < best:
                best = cost
                choice = (path[:start] + tuple(map(tuple, curve.tolist())) + path[start + span :], start + span)
    return choice


class AisleSearch:
    """Each truck owns its own short scan history and committed passing curve."""

    def __init__(self):
        self.scans = deque(maxlen=12)
        self.active_path = self.baseline = None
        self.merge_at = self.count = 0
        self.next_search = 0

    def follow(self, st, path, index):
        if path is not self.baseline:
            self.baseline = self.active_path = path
            self.merge_at = 0
            self.scans.clear()
        if index < self.merge_at:
            return self.active_path
        if self.active_path is not path:
            self.active_path = path
            self.scans.clear()
        if not st.scan_xy or st.smoke_haze_est > 0.08 or st.dark_environment:
            self.scans.clear()
            return path
        now = st.sim_ns
        if self.scans and now - self.scans[-1][0] > 250_000_000:
            self.scans.clear()
        c, s = math.cos(st.odom_yaw), math.sin(st.odom_yaw)
        rays = np.asarray(st.scan_xy)
        hits = rays @ np.array([[c, s], [-s, c]]) + [st.odom_x, st.odom_y]
        self.scans.append((now, hits))
        if now < self.next_search or now - self.scans[0][0] < 700_000_000:
            return path
        self.next_search = now + 200_000_000
        front = (rays[:, 0] > 5.0) & (rays[:, 0] < 10.7) & (abs(rays[:, 1]) < 1.1)
        candidates = hits[front]
        if not len(candidates):
            return path
        # Require agreement across separated observations. A single noisy scan
        # or a runner passing between successive scans must not steer a truck.
        for _, cloud in list(self.scans)[:-1:3]:
            delta = candidates[:, None] - cloud
            candidates = candidates[np.min(np.einsum("ijk,ijk->ij", delta, delta), axis=1) < 0.29**2]
            if not len(candidates):
                return path
        target = candidates[np.argmin(np.linalg.norm(candidates - path[index], axis=1))]
        change = bypass(path, index, hits, target)
        if change:
            self.active_path, self.merge_at = change
            self.count += 1
        return self.active_path
