"""Independent, model-free guard for the live hall. Runs at every lease renewal."""

import math
from collections import deque

import numpy as np

from robotics.controller.clearance import NEAR_M, WHEELBASE, bearing, cloud, gap_squared

FRACTIONS = np.linspace(0.0, 1.0, 7)[:, None]
REST_NS = 1_000_000_000


class SweepGuard:
    def __init__(self):
        self.history = deque(maxlen=10)
        self.holding = False
        self.clear_since = None
        self.last = {}

    def invalid(self):
        self.history.clear()
        self.holding = True
        self.clear_since = None
        self.last = {"reason": "missing_surround"}
        return "missing_surround"

    def check(self, ns, lidar, fb, command, limits):
        try:
            points = cloud(lidar)
            sectors = lidar["polar_36_m"]
            if len(sectors) != 36 or any(
                not isinstance(p, (float, int)) or not 0 <= p <= 20 for p in sectors
            ):
                return self.invalid()
            if not len(points) and min(sectors) < 4.9:
                return self.invalid()
        except (KeyError, TypeError, ValueError, OverflowError):
            return self.invalid()
        v = float(fb["wheel_speed_mps"])
        omega = float(fb["imu_gyro_rps"][2])
        target = float(command["speed_mps"])
        height = fb["fork_height_m"]
        lift = command.get("lift_rate_mps", 0.0)
        loaded = fb["clamp_closed_frac"] > 0.5
        # Bound mechanical travel after a veto, including momentum from the
        # previous gear when a new proposal requests the opposite direction.
        delay = limits["delay_budget_s"]
        decel = limits["min_decel_mps2"]
        speed = max(abs(v), min(abs(target), 0.32))
        length = speed * (delay + speed / (2 * decel))
        turning = target * math.tan(command["steering_rad"]) / WHEELBASE
        angle = math.copysign(min(abs(turning), speed * 1.0), turning) * (
            delay + speed / (2 * decel)
        )
        drift = omega * (delay + abs(v) / (2 * decel))
        upper = height + max(0.0, lift) * delay
        nearest = predicted = 6.0
        direction = nearest_bearing = None
        distances = np.full(12, 6.0)
        if len(points):
            x, y, z = points.T
            gaps = gap_squared(x, y, z, height, loaded)
            sectors = np.floor(np.arctan2(y, x) * 6 / np.pi).astype(int) % 12
            np.minimum.at(distances, sectors, np.sqrt(gaps))
            k = int(gaps.argmin())
            nearest = math.sqrt(float(gaps[k]))
            direction = nearest_bearing = bearing(x[k], y[k])
            predicted = nearest
            if nearest < 1.0 + length + 2 * (abs(angle) + abs(drift)):
                arcs = [(math.copysign(length, target or v), angle)]
                if abs(v) > 0.025 or abs(omega) > 0.025:
                    arcs.append((v * (delay + abs(v) / (2 * decel)), drift))
                for distance, turn in arcs:
                    a = FRACTIONS * turn
                    c, s = np.cos(a), np.sin(a)
                    # Transform returns into successive truck frames on the arc.
                    path = distance * FRACTIONS * np.sinc(a / (2 * np.pi))
                    u = c * x + s * y - path * np.cos(a / 2)
                    w = c * y - s * x + path * np.sin(a / 2)
                    d2 = gap_squared(u, w, z, upper, loaded)
                    j = int(d2.argmin())
                    if d2.flat[j] < predicted**2:
                        predicted = math.sqrt(float(d2.flat[j]))
                        direction = bearing(x[j % len(x)], y[j % len(x)])
        # Estimate intrusion from the measured change in nearest surface gap.
        # A new object entering view is treated conservatively. No identity required.
        closing = 0.0
        intrusion = False
        margin = NEAR_M + 0.015
        if self.history and not 0 < ns - self.history[-1][0] <= 100_000_000:
            self.history.clear()
            self.clear_since = None
        if self.history:
            then, prior = self.history[0]
            if 0.079 <= (ns - then) * 1e-9 <= 0.21 and len(points):
                # Neighbour overlap avoids treating a return crossing an
                # azimuth boundary as a sudden jump from the horizon.
                rates = np.clip(
                    (prior - distances - 0.035) * 1e9 / (ns - then), 0.0, 4.0
                )
                closing = float(rates[sectors[k]])
                risk = distances - rates * (0.32 + abs(v) / (2 * decel))
                j = int(risk.argmin())
                if distances[j] < 2.2 and risk[j] < margin and predicted >= margin:
                    intrusion = True
                    closing = float(rates[j])
                    at = int(np.argmin(np.where(sectors == j, gaps, np.inf)))
                    direction = bearing(x[at], y[at])
            if ns <= then or ns - then > 210_000_000:
                self.history.clear()
        prior = np.minimum(
            distances, np.minimum(np.roll(distances, 1), np.roll(distances, -1))
        )
        self.history.append((ns, prior))
        blocked = predicted < margin or intrusion
        reason = None
        if blocked:
            self.holding = True
            self.clear_since = None
            reason = "surround_intrusion" if predicted >= margin else "surround_stop"
        elif self.holding:
            if abs(v) > 0.035 or abs(omega) > 0.03:
                self.clear_since = None
            elif self.clear_since is None:
                self.clear_since = ns
            if self.clear_since is None or ns - self.clear_since < REST_NS:
                reason = "surround_wait"
            else:
                self.holding = False
        self.last = {
            "gap_m": round(nearest, 3) if len(points) else None,
            "nearest_bearing": nearest_bearing,
            "sweep_m": round(predicted, 3) if len(points) else None,
            "closing_mps": round(closing, 2),
            "bearing": direction,
            "reason": reason,
        }
        return reason
