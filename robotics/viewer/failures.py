"""Observer-only evidence for physical person–forklift contacts in the live hall."""

from __future__ import annotations

import json
import logging
from collections import defaultdict, deque
from pathlib import Path
from uuid import uuid4

import mujoco
import numpy as np

from robotics.sim.hall_layout import WALKERS

logger = logging.getLogger(__name__)
SECOND = 1_000_000_000


def point_velocity(sim, geom, point):
    """Use the solver's pre-integration velocity, including turning and mast motion."""
    body = sim.model.geom_bodyid[geom]
    velocity = sim.data.cvel[body]
    offset = point - sim.data.subtree_com[sim.model.body_rootid[body]]
    return velocity[3:] + np.cross(velocity[:3], offset)


class ForecastTrace:
    """Match each 10 Hz forecast to this truck's front reading one second later."""

    def __init__(self):
        self.samples = deque(maxlen=21)
        self.history = deque(maxlen=121)  # 12 s at the 10 Hz planning clock
        self.error_sum = defaultdict(float)
        self.count = defaultdict(int)
        self.matched = None

    def sample(self, state, act, forecasts, *, valid_lidar: bool):
        ns = state.sim_ns
        self.matched = next((s for s in self.samples if s["sim_ns"] == ns - SECOND), None)
        if self.matched and valid_lidar:
            for name, estimate in self.matched["forecast_front_1s_m"].items():
                self.error_sum[name] += abs(estimate - state.min_front_m)
                self.count[name] += 1
        # Plot at target time, never at the time a prediction was issued.
        self.history.append(
            {
                "ms": ns // 1_000_000,
                "front": round(state.min_front_m, 2) if valid_lidar else None,
                "expected": self.matched["forecast_front_1s_m"] if self.matched else {},
            }
        )
        self.samples.append(
            {
                "sim_ns": ns,
                "front_m": state.min_front_m if valid_lidar else None,
                "rear_m": state.min_rear_m if valid_lidar else None,
                "speed_mps": state.speed_mps,
                "command_mps": act["speed_mps"],
                "steering_rad": act["steering_rad"],
                "brake_demand": act["brake_demand"],
                "reason": act["reason_code"],
                "forecast_front_1s_m": forecasts.copy(),
            }
        )

    def scores(self):
        return {name: {"n": n, "mae_m": round(self.error_sum[name] / n, 2)} for name, n in self.count.items()}


class ContactLog:
    """Record first positive solver force, even between consecutive viewer frames."""

    def __init__(self, sim, seed: int, directory: Path | None):
        self.seed = seed
        self.run = uuid4().hex
        self.path = directory / f"{self.run}.jsonl" if directory is not None else None
        self.write_failed = False
        self.count = 0
        self.events = deque(maxlen=50)
        self.last_touch = {}
        self.force = np.empty(6)
        # Body roots include the articulated torso, carriage and both forks.
        model = sim.model
        roots = model.body_rootid[model.geom_bodyid]
        self.people = {}
        self.rigs = {}
        for name, role, *_ in WALKERS:
            for geom in np.flatnonzero(roots == model.body(name).id):
                self.people[geom] = name, role
        for truck in sim.trucks:
            for body in ("forklift", "cargo_pallet"):
                for geom in np.flatnonzero(roots == model.body(truck.prefix + body).id):
                    self.rigs[geom] = truck, body == "cargo_pallet"
        self.kind = np.zeros(model.ngeom, dtype=np.uint8)
        self.kind[list(self.people)] = 1
        self.kind[list(self.rigs)] = 2

    def observe(self, sim, drivers):
        contacts = sim.data.contact
        pairs = contacts.geom
        # Filter the many floor, shelf and parcel contacts in a single pass.
        candidates = (self.kind[pairs[:, 0]] | self.kind[pairs[:, 1]]) == 3
        for k in np.flatnonzero(candidates):
            a, b = pairs[k]
            if a in self.people:
                a, b = b, a
            truck, load = self.rigs[a]
            if load and not truck.carrying:
                continue
            contact = contacts[k]
            if contact.efc_address < 0:
                continue
            mujoco.mj_contactForce(sim.model, sim.data, k, self.force)
            if self.force[0] <= 0:
                continue
            name, role = self.people[b]
            # mj_step leaves contacts at the start of the just-integrated step.
            ns = sim.sim_ns - sim.step_ns
            key = truck.index, name
            last = self.last_touch.get(key)
            self.last_touch[key] = ns
            if last is not None and ns - last < SECOND // 2:
                continue
            driver = drivers[truck.index]
            trace = driver.trace
            cmd = sim._active_actuation[truck.role]
            chassis = sim.data.body(truck.prefix + "forklift")
            normal = contact.frame[:3] if a == pairs[k, 0] else -contact.frame[:3]
            local = chassis.xmat.reshape(3, 3).T @ normal
            axis = int(np.argmax(abs(local)))
            side = ("front", "left", "top")[axis] if local[axis] > 0 else ("rear", "right", "bottom")[axis]
            rig_velocity = point_velocity(sim, a, contact.pos)
            person_velocity = point_velocity(sim, b, contact.pos)
            self.count += 1
            self._record(
                {
                    "run": self.run,
                    "seed": self.seed,
                    "id": self.count,
                    "sim_ns": ns,
                    "truck": truck.index + 1,
                    "controller": driver.policy.name,
                    "selection": driver.policy.last,
                    "point_speed_mps": float(np.linalg.norm(rig_velocity)),
                    "person_speed_mps": float(np.linalg.norm(person_velocity)),
                    "person": name,
                    "role": role,
                    "side": side,
                    "part": sim.model.geom(int(a)).name,
                    "carried_load": load,
                    "position_m": contact.pos.tolist(),
                    "initial_force_n": float(self.force[0]),
                    "truck_point_velocity_mps": rig_velocity.tolist(),
                    "person_point_velocity_mps": person_velocity.tolist(),
                    "closing_speed_mps": float(normal @ (rig_velocity - person_velocity)),
                    "phase": driver.planner.phase,
                    "guard": cmd["hold_state"],
                    "surround": driver.guard.sweep.last,
                    "reason": cmd["reason_code"],
                    "brake_demand": cmd["brake_demand"],
                    "command_mps": cmd["speed_mps"],
                    "forecast_for_last_scan": trace.matched,
                    "samples": list(trace.samples),
                }
            )

    def _record(self, event):
        self.events.appendleft(event)
        if self.path is not None:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a", encoding="utf-8") as out:
                    out.write(json.dumps(event, allow_nan=False) + "\n")
            except OSError:
                self.write_failed = True
                logger.exception("Could not save contact %s. Retained in memory.", event["id"])

    def summary(self):
        latest = None
        if self.events:
            event = self.events[0]
            latest = {
                key: event[key]
                for key in (
                    "sim_ns",
                    "truck",
                    "controller",
                    "point_speed_mps",
                    "person_speed_mps",
                    "role",
                    "side",
                    "carried_load",
                    "brake_demand",
                    "position_m",
                    "surround",
                )
            }
            scan = event["samples"][-1]
            prediction = event["forecast_for_last_scan"]
            latest["front_m"] = scan["front_m"]
            latest["rear_m"] = scan["rear_m"]
            latest["forecast_front_m"] = prediction["forecast_front_1s_m"] if prediction else {}
        return {"count": self.count, "latest": latest, "write_failed": self.write_failed}

    def export(self):
        return {"run": self.run, "seed": self.seed, "count": self.count, "events": list(self.events)}
