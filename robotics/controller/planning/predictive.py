"""Onboard-only safety decisions between the route planner and the independent guard."""

from __future__ import annotations

from collections import deque

import numpy as np

from robotics.controller.prediction.load import features
from robotics.controller.prediction.surround import ReturnHistory

H, DOTS, BASE = POLICIES = ("H-JEPA", "JEPA Dots 2", "Sensor rules")
FRONT_LIMIT = 2.23
# Experimental soft limits. The independent guard enforces the capacity interlock.
PRESSURE_MPA = 6.0
TURN_ACCEL = 0.21


class PredictivePolicy:
    """Choose only among the planner's path, a gentler command and a hold.

    The baseline never queries a learned model. Model failures can only remove
    authority, and the raw sensor checks still run on every 20 ms command.
    """

    def __init__(self, name):
        if name not in POLICIES:
            raise ValueError(name)
        self.name = name
        self.history = deque(maxlen=5)
        self.track = ReturnHistory()
        self.last = {}

    def choose(self, state, history, proposal, clearance, loads, surround=None):
        v, steer, lift = (
            proposal.get(k, 0.0) for k in ("speed_mps", "steering_rad", "lift_rate_mps")
        )
        self.history.append(
            features(
                state.support_kg or 0,
                state.pressure_pa,
                state.fork_height_m,
                state.lift_velocity,
                state.speed_mps,
                state.yaw_rate,
            )
        )
        self.last = {
            "policy": self.name,
            "base_mps": v,
            "base_lift": lift,
            "choice": "planned",
            "reason": proposal["reason_code"],
            "options": [],
        }
        if self.name == BASE:
            return proposal
        tracked = self.track.update(state)
        # No forecast can turn a stationary proposal into a drive command.
        drive = v > 0.02
        loaded = state.load_clamped and (abs(v) > 0.02 or lift > 0.005)
        if not (v or lift):
            return proposal
        if tracked is None or surround is None:
            return self.unavailable(proposal)
        menu = [
            (v, steer, lift),
            (round(0.45 * v, 4), steer, round(0.45 * lift, 4)),
            (0.0, 0.0, 0.0),
        ]
        options = [
            {"speed": speed, "steer": angle, "lift": rate}
            for speed, angle, rate in menu
        ]
        self.last["options"] = options
        choice, reason = 0, proposal["reason_code"]
        if drive:
            if clearance is None:
                return self.unavailable(proposal)
            distances = np.asarray(
                clearance.predict_clearance_m(
                    history, np.array(menu, dtype=np.float32)[:, :2]
                )
            )
            if distances.shape != (3,) or not np.isfinite(distances).all():
                raise ValueError("Invalid driving forecast")
            for opt, front in zip(options, distances):
                opt["front_m"] = round(float(front), 3)
            if distances[0] < FRONT_LIMIT:
                # A shelf can make all three estimates low even at rest.
                # Reserve holds for a closing scan or a clearly safer stop.
                closing = (
                    float(history[-3, 41]) * 20 - state.min_front_m
                    > 0.2 * abs(state.speed_mps) + 0.12
                )
                stop_helps = (
                    distances[2] >= FRONT_LIMIT and distances[2] - distances[1] > 0.15
                )
                if (
                    distances[1] < FRONT_LIMIT
                    and state.min_front_m <= 3.8
                    and (closing or stop_helps)
                ):
                    choice, reason = 2, "forecast_hold"
                elif v > 0.2:
                    choice, reason = 1, "forecast_slow"
        if loaded:
            if loads is None or state.support_kg is None:
                return self.unavailable(proposal)
            hist = [self.history[0]] * (5 - len(self.history)) + list(self.history)
            outcomes = loads.predict(hist, menu)
            for opt, future in zip(options, outcomes):
                opt.update(
                    pressure_mpa=round(float(future[:, 0].max()) * 10, 3),
                    lateral_mps2=round(max(0.0, float(future[:, 1].max())), 3),
                    travel_m=round(float(future[-1, 2]), 3),
                )
            # Require the alternative to actually improve the forecast. A stop
            # never becomes a moving or lifting command.
            for key, limit, why in (
                ("pressure_mpa", PRESSURE_MPA, "forecast_lift"),
                ("lateral_mps2", TURN_ACCEL, "forecast_turn"),
            ):
                if (key == "pressure_mpa" and lift <= 0.005) or (
                    key == "lateral_mps2" and abs(v) <= 0.02
                ):
                    continue
                if (
                    choice == 0
                    and options[0][key] > limit
                    and options[1][key] < options[0][key]
                ):
                    choice, reason = 1, why
        forecasts = surround.forecast(state, tracked, menu)
        for option, future in zip(options, forecasts, strict=True):
            option.update(future)
        # Restrict, never relax, the front and load decisions. Only prefer
        # a slower motion if its own forecast clears the entire envelope.
        if choice < 2 and options[choice]["breach_s"] is not None:
            if choice == 0 and options[1]["breach_s"] is None:
                choice, reason = 1, "forecast_surround_slow"
            elif (
                options[2]["breach_s"] is None
                or options[2]["gap_m"] > options[choice]["gap_m"] + 0.05
                or options[choice]["breach_s"] <= 0.5
            ):
                choice, reason = 2, "forecast_surround_hold"
        self.last.update(choice=("planned", "slow", "hold")[choice], reason=reason)
        if choice == 0:
            return proposal
        speed, angle, rate = menu[choice]
        return dict(
            proposal,
            speed_mps=speed,
            steering_rad=angle,
            lift_rate_mps=rate,
            candidate_id=self.last["choice"],
            reason_code=reason,
        )

    def unavailable(self, proposal):
        self.last.update(choice="unavailable", reason="predictor_unavailable")
        return dict(
            proposal,
            speed_mps=0.0,
            steering_rad=0.0,
            lift_rate_mps=0.0,
            clamp_target="hold",
            candidate_id="hold",
            reason_code="predictor_unavailable",
        )
