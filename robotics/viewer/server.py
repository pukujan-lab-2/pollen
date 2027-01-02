"""Serve the original Pollen forklift interface with one live observer/v1 stream."""

from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import queue
import random
import signal
import subprocess
import threading
import time
import zlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import numpy as np

from robotics.bridge.event_bridge import ObserverBridge
from robotics.controller.guard.guard import IndependentGuard
from robotics.controller.perception.fusion import SensorFusion
from robotics.controller.planning.hall import AisleCoordinator, HallPlanner
from robotics.controller.planning.predictive import BASE, POLICIES, PredictivePolicy
from robotics.controller.prediction.load import LoadPredictor
from robotics.controller.prediction.surround import SurroundPredictor, TIMES
from robotics.controller.clearance import NEAR_M
from robotics.controller.prediction.onnx_predictor import OnnxClearancePredictor
from robotics.sim.hall_layout import BAYS, DOCKS, ORDERS, RACKS, TAGS, WALKERS
from robotics.sim.sensors import SensorEmulator, make_forklift_rig
from robotics.sim.world import WarehouseSim
from robotics.telemetry.events import contact_rows, row
from robotics.telemetry.recorder import Recorder, configured_recorder, drive_row, scene_row
from robotics.viewer.failures import ContactLog, ForecastTrace
from robotics.viewer.outcomes import Outcomes
from robotics.viewer.operations import Operations
from robotics.viewer.shift import Shift, warehouse
from robotics.viewer.traffic import clear, helper_target, truck_blocks
from robotics.viewer.supply import SupplyDesk

LIVE_FLEET = (*POLICIES, POLICIES[0])
VIEWER_DIR = Path(__file__).resolve().parent
ROBOTICS_DIR = VIEWER_DIR.parent
REPO_ROOT = ROBOTICS_DIR.parent
LAB_DIR = REPO_ROOT / "caretaker"
FONT_PATHS = {
    "/Manrope": REPO_ROOT
    / "node_modules"
    / "@fontsource-variable"
    / "manrope"
    / "files"
    / "manrope-latin-wght-normal.woff2",
    "/Space": REPO_ROOT
    / "node_modules"
    / "@fontsource-variable"
    / "space-grotesk"
    / "files"
    / "space-grotesk-latin-wght-normal.woff2",
    "/Plex": REPO_ROOT
    / "node_modules"
    / "@fontsource"
    / "ibm-plex-mono"
    / "files"
    / "ibm-plex-mono-latin-500-normal.woff2",
}
CKPT_DIR = ROBOTICS_DIR / "artifacts" / "checkpoints"
COMPARISON = ROBOTICS_DIR / "evaluation" / "reports" / "warehouse-comparison.json"

logger = logging.getLogger(__name__)

REASON_TEXT = {
    "forecast_surround_hold": "Holding for a predicted clearance below 0.50 m.",
    "forecast_surround_slow": "Slowing to keep clearance around the truck.",
    "surround_stop": "Braking for the space the truck, forks or load will occupy.",
    "surround_wait": "Waiting for one clear second at rest.",
    "surround_intrusion": "Braking for a rapidly closing gap.",
    "missing_surround": "Holding until a valid surround scan arrives.",
    "forecast_slow": "Slowing for a predicted loss of front clearance.",
    "forecast_hold": "Holding for an obstruction forecast ahead.",
    "forecast_turn": "Taking the turn more gently to limit lateral acceleration.",
    "forecast_lift": "Reducing lift speed to limit predicted hydraulic pressure.",
    "predictor_unavailable": "Holding. The assigned predictor is unavailable.",
    "probe_load": "Testing fork support against the weight on the label.",
    "weigh_load": "Waiting for the load sensor to settle.",
    "reject_load": "Refusing this pallet and returning its weight to the deck.",
    "missing_load_reading": "Waiting for fresh load instruments.",
    "overload_interlock": "The load guard has blocked further lifting.",
    "kinematic_approach_pickup": "Lining up the forks at A12.",
    "kinematic_travel_to_drop": "Taking the pallet to B04.",
    "raise_pickup": "Raising the forks to the pickup shelf.",
    "insert": "Sliding the forks under the pallet at A12.",
    "engage": "Taking the weight of the pallet.",
    "clamp": "Securing the pallet.",
    "lift_clear": "Lifting clear of the shelf.",
    "withdraw": "Reversing out of A12.",
    "travel_height": "Lowering the load for the drive.",
    "turn_out": "Backing around the end of the aisle.",
    "travel_to_drop": "Taking the pallet to B04.",
    "raise_to_shelf": "Lifting the pallet to the high shelf.",
    "place": "Easing the load onto B04.",
    "set_down": "Lowering the pallet onto the shelf.",
    "release": "Releasing the pallet at B04.",
    "free_forks": "Lowering the forks clear of the pallet.",
    "clear_shelf": "Withdrawing the forks.",
    "lower_empty": "Lowering the empty forks.",
    "back_out": "Reversing into the next aisle.",
    "return_to_pickup": "Returning through the racks to A12.",
    "yield_forklift": "Waiting for the other forklift to clear the aisle.",
    "recheck_aisle": "Backing up to find another way around the blockage.",
    "bypass_obstacle": "Steering around a blockage detected by LiDAR.",
    "scan_bay": "Looking for the bay marker.",
    "amber_beacon_slow": "Slowing for the flagger’s beacon.",
    "yield_visible_flagger_beacon": "Waiting for the flagger to lower the warning.",
    "yield_front_obstacle": "Waiting for the path ahead to clear.",
    "yield_rear_obstacle": "Waiting for space behind the truck.",
    "obstacle_within_stop_distance": "The laser picked up an obstacle. Brakes on.",
    "ultrasound_within_stop_distance": "The bumper sensor detected something low.",
    "low_visibility_darkness": "Too dark to see. Waiting for the lights.",
    "imu_shock_detected": "A sudden impact triggered an emergency stop.",
    "hold_low_visibility": "Waiting for the cameras to see the aisle.",
    "caution_glass_glare_or_crunch": "Slowing for signs of broken glass.",
    "caution_blind_crossing": "Slowing at the blind crossing.",
}


class TruckDriver:
    """One independent instrument history, guard and work order per vehicle."""

    def __init__(self, sim, seed, truck, policy=BASE):
        self.truck = truck
        i = truck.index
        self.bays = BAYS[2 * i : 2 * i + 2]
        self.emu = SensorEmulator(sim, truck_index=i, seed=seed + i + 1)
        self.fusion = SensorFusion(sim.epoch, start_pose=truck.start)
        self.guard = IndependentGuard(sim.epoch, make_forklift_rig(mast=sim.live_hall))
        self.planner = HallPlanner(sim.epoch, i, self.bays, tuple(deck[2] for deck in DOCKS[2 * i : 2 * i + 2]))
        self.proposal = None
        self.reason = "kinematic_approach_pickup"
        self.guard_state = "clear"
        self.forecasts = {}
        self.trace = ForecastTrace()
        self.seq = 0
        self.steer = 0.0
        self.policy = PredictivePolicy(policy)
        self.command = {}

    def summary(self):
        line = REASON_TEXT.get(self.reason, self.reason.replace("_", " ").capitalize() + ".")
        return line.replace("A12", self.bays[0]).replace("B04", self.bays[1])

    def readings(self):
        if not self.trace.history:
            return None
        row = self.trace.history[-1]
        polar = self.fusion.state.polar_36_m
        return {**row, "polar_m": [round(float(x), 3) for x in polar] if row["front"] is not None else []}

    def report(self, sim, shift):
        i, p = self.truck.index, self.truck.prefix
        st, plan = self.fusion.state, self.planner
        drive = plan.jobs[plan.index].path
        if drive is plan.search.baseline:
            drive = plan.search.active_path
        route = []
        if plan.retreat_to is not None:
            route = [drive[plan.segment], drive[plan.retreat_to]]
        elif drive:
            route = [[round(x, 2), round(y, 2)] for x, y in drive[plan.segment :: 10]]
            route.append(drive[-1])
        return {
            "id": f"forklift-{i + 1}",
            "controller": self.policy.name,
            "decision": self.policy.last,
            "applied": self.command,
            "support_kg": st.support_kg, "label_kg": st.label_kg,
            "pressure_mpa": round(st.pressure_pa/1e6, 2),
            "cargo": self.truck.handle,
            "supply": self.truck.manifest[1] if self.truck.manifest else None,
            "replacing_load": plan.rejected_lot == self.truck.lot,
            "pickup": self.bays[0],
            "drop": self.bays[1],
            "returning": plan.phase
            in ("free_forks", "clear_shelf", "lower_empty", "back_out", "return_to_pickup"),
            "outside": bool(plan.lap % 3),
            "route": route,
            "detours": plan.search.count,
            "forecasts": self.forecasts.copy(),
            "forecast_errors": self.trace.scores(),
            "cargo_q": sim.data.joint(p + "cargo_free").qpos[3:].round(5).tolist(),
            "fork_height": round(float(sim.data.joint(p + "mast_lift").qpos[0]) + 0.14, 4),
            "suspension": [
                round(float(sim.data.joint(p + k).qpos[0]), 5)
                for k in ("fork_heave", "fork_pitch", "fork_roll")
            ],
            "steer": self.steer,
            "forklift_phase": plan.phase,
            "forklift_carrying": self.truck.carrying,
            "speed_mps": round(st.speed_mps, 2),
            "brightness": round(st.mean_luma, 1),
            "scan_code": st.visible_code,
            "front_m": round(st.min_front_m, 2),
            "rear_m": round(st.min_rear_m, 2),
            "ultrasound_m": round(st.ultrasound_min_m, 2),
            "deliveries": shift.counts[i],
            "reason": self.reason,
            "waiting": self.reason.startswith("yield_") or self.reason in ("scan_bay", "hold_low_visibility"),
            "guard": self.guard_state,
            "surround": self.guard.sweep.last,
            "summary": self.summary(),
        }


def floor_frame(payload):
    """The greenhouse needs moving bodies, not complete sensor reports."""
    meta = payload["meta"]
    keys = ("id", "cargo", "supply", "cargo_q", "fork_height", "forklift_carrying", "returning",
            "speed_mps", "steer", "suspension")
    visible = ("light_level", "smoke_density", "rack_offset", "rack", "falling", "ball_q", "cart_yaw",
               "kick", "parcels", "workers", "flagger_beacon", "barrier_m", "cleanup_sweeping", "extra_actors")
    reduced = {k: meta[k] for k in visible}
    reduced["racks"] = (meta.get("operations") or {}).get("racks",[])
    reduced["trucks"] = [{k: truck[k] for k in keys} for truck in meta["trucks"]]
    reduced["failures"] = {"latest": meta["failures"]["latest"]}
    frame = {"observer": payload["observer"], "meta": reduced}
    if "layout" in payload:
        frame["layout"] = payload["layout"]
    return frame


class TwinRuntime:
    """One warehouse per server, independent of the number of spectators."""

    def __init__(
        self, *, auto_start: bool = True, seed: int | None = None, failure_dir: Path | None = None,
        recorder: Recorder | None = None, assignment=POLICIES, first_load=(800,400),
    ) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[queue.Queue[str]] = []
        self._floor = []
        self._stop_evt = threading.Event()
        self._thread: threading.Thread | None = None
        self._predictors: dict[str, OnnxClearancePredictor] = {}
        self._load_models = {}
        self._surround_models = {}
        self.recorder = recorder
        self._disturbance_seq = 0
        versions = {}
        for label, filename in (("JEPA Dots 2", "jepa_dots2_dyn.onnx"), ("H-JEPA", "h_jepa_dyn.onnx")):
            path = CKPT_DIR / filename
            if path.exists():
                try:
                    self._predictors[label] = OnnxClearancePredictor(path)
                    if recorder:
                        versions[label] = hashlib.sha256(path.read_bytes()).hexdigest()
                except Exception:
                    logger.exception("Could not load %s", label)
            aux = CKPT_DIR / filename.replace("_dyn", "_load")
            if aux.exists():
                try:
                    self._load_models[label] = LoadPredictor(aux)
                    versions[label+" load"] = hashlib.sha256(aux.read_bytes()).hexdigest()
                except Exception:
                    logger.exception("Could not load mast predictor for %s", label)
            path = CKPT_DIR / filename.replace("_dyn", "_surround")
            if path.exists():
                try:
                    self._surround_models[label] = SurroundPredictor(path)
                    versions[label+" surround"] = hashlib.sha256(path.read_bytes()).hexdigest()
                except Exception:
                    logger.exception("Could not load surround predictor for %s", label)
        self.seed = seed if seed is not None else random.randrange(1, 2**31)
        self.shift = Shift(self.seed, len(assignment))
        cfg = warehouse(len(assignment))
        self.sim = WarehouseSim(cfg, seed=self.seed)
        self.epoch = self.sim.epoch
        if len(assignment) != len(self.sim.trucks):
            raise ValueError("One controller is required per truck")
        self.drivers = [TruckDriver(self.sim, self.seed, truck, assignment[truck.index]) for truck in self.sim.trucks]
        self.shift.supply(self.sim, first_load)
        self.failures = ContactLog(self.sim, self.seed, failure_dir)
        self.desk = (
            Operations(self.failures.run, self.seed, recorder, failure_dir)
            if len(assignment) == 4
            else SupplyDesk(self.failures.run, self.seed, recorder)
        )
        self.aisles = AisleCoordinator()
        self.outcomes = Outcomes(self.sim, self.drivers, self.failures)
        self.bridge = ObserverBridge(self.sim)
        self.beacon = "off"
        self._fleet_commands = {}
        self._deploy = False
        self._brush_reverse_until = 0.0
        self._marker = None
        self._helper_targets = {}
        if recorder:
            recorder.put(row(self.failures.run, self.seed, "run_start", 0, detail={
                "policy": assignment, "models_sha256": versions, "forecast_role": "action_selection",
                "surround_horizons_ms": [round(t*1000) for t in TIMES], "near_m": NEAR_M,
                "horizon_ms": 1000, "trucks": len(self.drivers), "layout": cfg.mode,
                "planner_hz": 10, "guard_hz": 50, "physics_hz": 200,
                "bays": BAYS[: 2 * len(self.drivers)], "racks": RACKS, "docks": DOCKS[: 2 * len(self.drivers)],
            }))
        if auto_start:
            self._thread = threading.Thread(target=self._run_loop, name="pollen-twin-loop", daemon=True)
            self._thread.start()

    def _role_command(self, role: str, speed: float, **extra: Any) -> None:
        command = {
            "version": "v1",
            "type": "ActuationV1",
            "issuer_role": "guard",
            "epoch": self.epoch,
            "sequence": self.sim.tick + 1,
            "issued_sim_ns": self.sim.sim_ns,
            "lease_end_ns": self.sim.sim_ns + 25_000_000,
            "brake_demand": 0.0,
            "hold_state": "clear",
            "speed_mps": speed,
            "steering_rad": 0.0,
            "reason_code": "viewer_role_tick",
            **extra,
        }
        if not self.sim.submit_actuation(role, command):
            raise ValueError(f"Invalid {role} command")

    def _fleet(self) -> None:
        shift = self.shift
        warning = abs(shift.shake) > 0 or self.sim._smoke_density > 0.35
        self.beacon = "red" if warning else "amber" if shift.spill else "off"
        if self.sim.tick % 10 == 0:
            t = self.sim.sim_ns / 1e9
            dest = (20 + 7 * math.sin(t * 0.14), -2.65 + 0.62 * math.cos(t * 0.51))
            if shift.spill:
                dest = self.sim.hazards.centroid_xy() or shift.sweep_target
                if not self.sim.hazards.query(*dest).density:
                    # Follow the last tyre streak even after the centre is clean.
                    field = self.sim.hazards
                    i, j = np.unravel_index(field.density.argmax(), field.density.shape)
                    dest = (
                        field.x_min + (i + 0.5) * field.cell_size,
                        field.y_min + (j + 0.5) * field.cell_size,
                    )
            trucks = [self.sim.forklift_pose(t.index) for t in self.sim.trucks]
            # Stand beside the actual spill. Leave room to turn and extend
            # the arm, and don't place a marker across a rack from the glass.
            obstacles = tuple(truck_blocks(trucks))
            if not shift.spill:
                self._marker = None
            elif (
                not self._marker
                or not 2.1 <= math.dist(self._marker, dest) <= 4.4
                or not clear(self._marker, self._marker, 1.1, obstacles)
            ):
                spots = [
                    (dest[0] + r * math.cos(a * math.pi / 8), dest[1] + r * math.sin(a * math.pi / 8))
                    for r in (3.0, 4.0)
                    for a in range(16)
                ]
                here = self.sim.robot_pose("flagger")[:2]
                self._marker = min(
                    (
                        q
                        for q in spots
                        if 1 < q[0] < 55
                        and abs(q[1]) < 17.6
                        and clear(q, q, 1.95)
                        and clear(q, dest, 0.1)
                        and clear(q, q, 1.1, obstacles)
                    ),
                    key=lambda q: math.dist(q, here),
                    default=None,
                )
            marker = self._marker if shift.spill and self._marker else (16.5, 1.85)
            fx, fy, _ = self.sim.robot_pose("flagger")
            self._deploy = (
                self.beacon != "off"
                and (self._marker is not None or not shift.spill)
                and math.dist((fx, fy), marker) < 0.30
                and clear((fx, fy), (fx, fy), 1.92)
                and all(math.dist((fx, fy), pose[:2]) > 4 for pose in trucks)
            )
            for role, goal, pace in (("cleanup", dest, 1.45), ("flagger", marker, 1.14)):
                x, y, h = self.sim.robot_pose(role)
                gap = 0.79 if role == "cleanup" else 1.02
                cached = self._helper_targets.get(role)
                if (
                    not cached
                    or t >= cached[0]
                    or math.dist(goal, cached[1]) > 0.26
                    or math.dist((x, y), cached[2]) < 0.12
                ):
                    target, final = helper_target((x, y), goal, trucks[0], others=trucks[1:], gap=gap)
                    self._helper_targets[role] = (t + 0.30, goal, target, final)
                _, _, (gx, gy), final = self._helper_targets[role]
                distance = math.hypot(gx - x, gy - y)
                angle = math.remainder(math.atan2(gy - y, gx - x) - h, math.tau)
                offset = max(0.0, 0.42 - math.dist((gx, gy), goal)) if final and role == "cleanup" else 0.0
                turn = max(-1.18, min(1.18, angle * 1.85))
                speed = min(pace, max(0.0, (distance - offset) * 2.3)) * max(0.0, math.cos(angle))
                if (
                    role == "flagger"
                    and (not clear((x, y), (x, y), gap) or abs(y) > 18.65)
                    and math.cos(angle) < -0.12
                ):
                    # Alongside a rack, back away before swinging the retracted arm.
                    speed, turn = -0.55, 0.0
                if distance < 0.06 or (role == "flagger" and final and distance < 0.12):
                    turn = speed = 0.0
                if role == "cleanup":
                    brush = self.sim._geom_id["clean_brush"]
                    if (
                        t >= self._brush_reverse_until
                        and abs(turn) > 0.7
                        and any(brush in contact.geom for contact in self.sim.data.contact)
                    ):
                        self._brush_reverse_until = t + 0.55
                    if t < self._brush_reverse_until:
                        speed, turn = -0.58, 0.0
                elif not self._deploy and self.sim.data.joint("barrier_deploy").qpos[0] > 0.08:
                    speed = turn = 0.0
                self._fleet_commands[role] = speed, turn
        speed, turn = self._fleet_commands["flagger"]
        self._role_command(
            "flagger",
            speed,
            steering_rad=turn,
            beacon_target=self.beacon,
            barrier_target="deploy" if self._deploy else "retract",
        )
        speed, turn = self._fleet_commands["cleanup"]
        self._role_command("cleanup", speed, steering_rad=turn, sweeper_target="on" if shift.spill else "off")

    def _drive(self) -> None:
        planning = self.sim.tick % 20 == 0
        packets = [driver.emu.sample_all(planner_scan=planning) for driver in self.drivers]
        if planning:
            states = [d.fusion.update(self.sim.sim_ns, *packet) for d, packet in zip(self.drivers, packets)]
            lanes = [d.planner.request_lane(st) for d, st in zip(self.drivers, states)]
            for d, st, wait in zip(self.drivers, states, self.aisles.update(lanes, self.desk.priority)):
                d.planner.yield_lane = wait
                d.planner.await_work = isinstance(self.desk, Operations) and not d.truck.manifest
                base = d.planner.propose(st)
                name = d.policy.name
                try:
                    d.proposal = d.policy.choose(st, d.fusion.history_tensor(), base,
                                                self._predictors.get(name), self._load_models.get(name),
                                                self._surround_models.get(name))
                except Exception:
                    logger.exception("Holding on %s inference error", name)
                    d.proposal = d.policy.unavailable(base)
                d.seq += 1
        for d, (samples, feedback) in zip(self.drivers, packets):
            act = d.guard.step(
                current_sim_ns=self.sim.sim_ns, samples=samples, feedback=feedback, proposal=d.proposal
            )
            if not self.sim.submit_actuation(d.truck.role, act):
                raise ValueError("Invalid guard command")
            d.reason = (
                d.proposal["reason_code"] if act["reason_code"] == "proposal_accepted" else act["reason_code"]
            )
            d.guard_state = act["hold_state"]
            d.steer = act["steering_rad"]
            d.command = {"speed":act["speed_mps"], "lift":act.get("lift_rate_mps",0),
                         "brake":act["brake_demand"], "reason":act["reason_code"]}
            if planning:
                # Score both models on the approved action, never on an unexecuted option.
                history = d.fusion.history_tensor(10)
                action = np.array([[act["speed_mps"], act["steering_rad"]]], dtype=np.float32)
                for name, model in list(self._predictors.items()):
                    try:
                        estimate = float(model.predict_clearance_m(history, action)[0])
                        if not math.isfinite(estimate):
                            raise ValueError("Non-finite clearance forecast")
                        d.forecasts[name] = round(estimate, 2)
                    except Exception:
                        logger.exception("Disabling unavailable forecast: %s", name)
                        del self._predictors[name]
                        for other in self.drivers:
                            other.forecasts.pop(name, None)
                state = d.fusion.state
                valid_lidar = any(
                    s["stream"] == "lidar_16"
                    and s["valid"]
                    and s["availability_ns"] == state.sim_ns
                    and s["sequence"] == state.last_seq_by_stream.get("lidar_16")
                    for s in samples
                )
                d.trace.sample(state, act, d.forecasts, valid_lidar=valid_lidar)
            load_match = self.outcomes.command(d, act, planning)
            if self.recorder:
                self.recorder.put(drive_row(
                    self.failures.run, self.seed, d, samples, feedback, act, planning,
                    self.shift.counts[d.truck.index], load_match=load_match,
                ))

    def _meta_locked(self) -> dict[str, Any]:
        sim, shift = self.sim, self.shift
        extras = []
        for name, profile in [(n, p) for n, p, _, _ in WALKERS[1:]] + [
            ("other_cart", "cart"),
            ("ball", "ball"),
        ]:
            xyz = sim.body_pos(name)
            if xyz is not None:
                extras.append({"handle": name, "profile": profile, "pose": [round(float(x), 3) for x in xyz]})
        trucks = [d.report(sim, shift) for d in self.drivers]
        for i, report in enumerate(trucks):
            report["results"] = self.outcomes.summary(i)
            name = self.drivers[i].policy.name
            report["ready"] = name == BASE or (name in self._predictors and name in self._load_models
                                               and name in self._surround_models)
        return {
            **trucks[0],  # Existing observer/v1 clients track the first truck.
            "trucks": trucks,
            "readings": [d.readings() for d in self.drivers],
            "shipment": self.desk.current,
            "operations": self.desk.summary(trucks) if isinstance(self.desk, Operations) else None,
            "fleet_deliveries": sum(shift.counts),
            "mode": sim.cfg.mode,
            "policy": "sensor_comparison",
            "light_level": round(sim._light_level, 3),
            "smoke_density": round(sim._smoke_density, 3),
            "rack_offset": round(shift.shake, 3),
            "rack": shift.rack,
            "falling": sim.data.joint("tumble_joint").qpos.round(5).tolist() if shift.falling else None,
            "ball_q": sim.data.joint("ball_free").qpos[3:].round(5).tolist(),
            "cart_yaw": round(float(sim.data.joint("cart_yaw").qpos[0]), 4),
            "kick": next(
                (
                    [w.name, round(w.kick_until, 3), round(w.kick_yaw, 3)]
                    for w in shift.traffic.people
                    if w.kick_until > sim.sim_ns / 1e9
                ),
                None,
            ),
            "floor_pickups": sum(job.pickups for job in shift.traffic.orders.values()),
            "parcels": [
                sim.data.joint(f"parcel_{i}_free").qpos.round(4).tolist() for i in range(len(ORDERS))
            ],
            "workers": {
                w.name: [
                    round(w.bend, 2),
                    w.carrying,
                    round(float(sim.data.joint(w.name + "_rise").qpos[0]), 3),
                    round(w.facing, 3) if w.facing is not None else None,
                ]
                for w in shift.traffic.people
                if w.role != "cart"
            },
            "hazard_area_m2": round(sim.hazards.active_area_m2(), 2),
            "hazard_cleared_m2": round(sim.hazards.total_cleared_area_m2, 2),
            "flagger_beacon": self.beacon,
            "barrier_m": round(float(sim.data.qpos[sim._jnt_adr["barrier_deploy"][0]]), 3),
            "cleanup_sweeping": shift.spill,
            "brush_gap_m": round(
                math.dist(sim.robot_pose("cleanup")[:2], sim.hazards.centroid_xy() or shift.sweep_target), 2
            )
            if shift.spill
            else None,
            "barrier_deployed": self._deploy,
            "extra_actors": extras,
            "incidents": list(shift.history),
            "failures": self.failures.summary(),
        }

    def failure_payload(self) -> dict[str, Any]:
        with self._lock:
            return self.failures.export()

    def comparison_payload(self):
        with self._lock:
            return {"run": self.failures.run, "seed": self.seed, "sim_ns": self.sim.sim_ns,
                    "trucks": [{"controller":d.policy.name, "truck":i+1, "deliveries":self.shift.counts[i],
                                **self.outcomes.summary(i)} for i,d in enumerate(self.drivers)],
                    "recent":list(self.outcomes.recent)}

    def snapshot_payload(self) -> dict[str, Any]:
        with self._lock:
            return {
                "observer": self.bridge.make_snapshot(),
                "meta": self._meta_locked(),
                "history": [list(d.trace.history) for d in self.drivers],
                "recording": self.recorder.status() if self.recorder else None,
                "layout": {
                    "racks": RACKS,
                    "docks": DOCKS[: 2 * len(self.drivers)],
                    "carton_heights": [2*float(self.sim.model.geom(t.prefix+"cargo_box").size[2])
                                       for t in self.sim.trucks],
                    "bays": BAYS[: 2 * len(self.drivers)],
                    "people": WALKERS,
                    "tags": TAGS,
                    "parcel_count": len(ORDERS),
                },
            }

    def submit_disturbance(self, req: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            result = self.bridge.submit_disturbance(req)
            if self.recorder and result.get("status") == "accepted":
                self.recorder.put(row(self.failures.run, self.seed, "disturbance", self.sim.sim_ns,
                                      seq=self._disturbance_seq, detail={"request": req, "result": result}))
                self._disturbance_seq += 1
            return result

    def step_once(self) -> dict[str, Any]:
        """Ten 5 ms physics steps, 50 Hz guard, 10 Hz planner and 20 Hz observer."""
        with self._lock:
            previous_contacts = self.failures.count
            self.outcomes.new.clear()
            for _ in range(10):
                if self.sim.tick % 20 == 0:
                    self.shift.restock(self.sim, self.drivers)
                velocities = self.shift.tick(self.sim)
                self._fleet()
                if self.sim.tick % 4 == 0:
                    self._drive()
                self.sim.step(
                    ped_velocity=velocities,
                    rack_shake_offset=self.shift.shake,
                    rack_index=self.shift.rack,
                    observe=False,
                )
                self.failures.observe(self.sim, self.drivers)
                self.outcomes.check_proximity(self.sim)
                self.outcomes.check_racks(self.sim)
            hits = []
            for event in self.failures.events:
                if event["id"] <= previous_contacts:
                    break
                hits.append(event)
            for event in reversed(hits):
                self.outcomes.contact(event)
            self.outcomes.observe(self.sim, self.drivers, self.shift.counts)
            self.desk.observe(self.sim, self.drivers)
            lead = self.drivers[0]
            evt = self.bridge.publish_event(
                robot_id="forklift-1",
                decision_seq=lead.seq,
                reason_code=lead.reason,
                summary=lead.summary(),
                guard_state=lead.guard_state,
            )
            payload = {"observer": evt, "meta": self._meta_locked()}
            if self.recorder:
                self.recorder.put(scene_row(self.failures.run, self.seed, payload))
                for event in hits:
                    self.recorder.put(next(contact_rows(event)))
                for item in self.outcomes.new:
                    self.recorder.put(row(self.failures.run,self.seed,"outcome",item["sim_ns"],
                                          item["truck"],seq=item["seq"],detail=item))
            subs = list(self._subscribers)
            floor = list(self._floor) if self.sim.tick % 20 == 0 else []
        for subs, frame in ((subs, payload), (floor, floor_frame(payload) if floor else None)):
            if not subs:
                continue
            raw = f"data: {json.dumps(frame, allow_nan=False, separators=(',', ':'))}\n\n"
            for q in subs:
                try:
                    q.put_nowait(raw)
                except queue.Full:
                    # Full pose frames are independent. A slow client can skip to the latest.
                    try:
                        q.get_nowait()
                    except queue.Empty:
                        pass
                    q.put_nowait(raw)
        return payload

    def subscribe(self, floor=False) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=3)
        with self._lock:
            (self._floor if floor else self._subscribers).append(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            if q in self._floor:
                self._floor.remove(q)
            if q in self._subscribers:
                self._subscribers.remove(q)

    def _run_loop(self) -> None:
        deadline = time.perf_counter()
        while not self._stop_evt.is_set():
            try:
                self.step_once()
            except Exception:
                logger.exception("Warehouse step failed")
                self._stop_evt.wait(1.0)
                continue
            now = time.perf_counter()
            deadline = max(now - 0.1, deadline + 0.05)
            self._stop_evt.wait(max(0.0, deadline - now))

    def shutdown(self) -> None:
        self._stop_evt.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        with self._lock:
            for driver in self.drivers:
                driver.emu.close()
            recorder, self.recorder = self.recorder, None
            if recorder:
                recorder.put(row(self.failures.run, self.seed, "run_end", self.sim.sim_ns, detail={
                    "deliveries": self.shift.counts, "contacts": self.failures.count,
                    "scores": [d.trace.scores() for d in self.drivers], "dropped": recorder.dropped,
                    "outcomes": [self.outcomes.summary(i) for i in range(len(self.drivers))],
                }))
        if recorder:
            recorder.close()


def make_handler(runtime: TwinRuntime):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _send_bytes(self, body: bytes, content_type: str, status: int = 200) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_json(self, obj: Any, status: int = 200) -> None:
            self._send_bytes(json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8", status)

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if path in ("/", "/index.html", "/forklift"):
                page = (
                    (LAB_DIR / "index.html")
                    .read_text()
                    .replace("<!-- page metadata -->", "<title>Pollen Twin · JEPA simulation</title>")
                )
                return self._send_bytes(page.encode(), "text/html; charset=utf-8")
            if path == "/style.css":
                base = (REPO_ROOT / "src/style.css").read_text().split("#dock{", 1)[0]
                css = base + (LAB_DIR / "style.css").read_text() + (VIEWER_DIR / "style.css").read_text()
                return self._send_bytes(css.encode(), "text/css; charset=utf-8")
            if path == "/app.js":
                compiled = VIEWER_DIR / "bundle.js"
                if compiled.is_file():
                    return self._send_bytes(compiled.read_bytes(), "application/javascript; charset=utf-8")
                bundle = subprocess.check_output(
                    [
                        str(REPO_ROOT / "node_modules/.bin/esbuild"),
                        str(VIEWER_DIR / "app.js"),
                        "--bundle",
                        "--minify",
                        "--target=es2021",
                        "--loader:.html=text",
                    ],
                    cwd=REPO_ROOT,
                )
                return self._send_bytes(bundle, "application/javascript; charset=utf-8")
            if path in FONT_PATHS and FONT_PATHS[path].exists():
                return self._send_bytes(FONT_PATHS[path].read_bytes(), "font/woff2")
            if path in ("/favicon.ico", "/pollen.svg"):
                return self._send_bytes((LAB_DIR / "previews/pollen.svg").read_bytes(), "image/svg+xml")
            if path == "/api/snapshot":
                return self._send_json(runtime.snapshot_payload())
            if path == "/api/failures":
                return self._send_json(runtime.failure_payload())
            if path == "/api/comparison":
                return self._send_json(runtime.comparison_payload())
            if path == "/api/rotations":
                return self._send_bytes(COMPARISON.read_bytes() if COMPARISON.exists() else b"{}",
                                        "application/json; charset=utf-8")
            if path == "/api/recording":
                recorder = runtime.recorder
                return self._send_json({"enabled": bool(recorder), **(recorder.status() if recorder else {})})
            if path in ("/api/events", "/api/floor"):
                floor = path == "/api/floor"
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Vary", "Accept-Encoding")
                accepts = {part.strip().lower() for part in self.headers.get("Accept-Encoding", "").split(",")}
                encoder = None
                if "gzip" in accepts:
                    self.send_header("Content-Encoding", "gzip")
                    encoder = zlib.compressobj(level=1, wbits=31)
                self.end_headers()

                def send_event(message):
                    # Successive frames have very similar data. Stream each
                    # immediately, keeping a dictionary per spectator so
                    # skipped frames and reconnects remain independent.
                    chunk = message.encode("utf-8")
                    if encoder:
                        chunk = encoder.compress(chunk) + encoder.flush(zlib.Z_SYNC_FLUSH)
                    self.wfile.write(chunk)
                    self.wfile.flush()

                q = runtime.subscribe(floor)
                try:
                    snapshot = runtime.snapshot_payload()
                    snap = json.dumps(floor_frame(snapshot) if floor else snapshot)
                    send_event(f"event: snapshot\ndata: {snap}\n\n")
                    while not runtime._stop_evt.is_set():
                        try:
                            send_event(q.get(timeout=5.0))
                        except queue.Empty:
                            send_event(": keepalive\n\n")
                    if encoder:
                        self.wfile.write(encoder.flush())
                except (BrokenPipeError, ConnectionResetError, OSError):
                    self.close_connection = True
                finally:
                    runtime.unsubscribe(q)
                return
            self._send_json({"error": "Not found"}, 404)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 65536)) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8"))
            except (ValueError, UnicodeError):
                return self._send_json({"error": "Invalid JSON"}, 400)
            if parsed.path == "/internal/supply":
                if (self.headers.get("Origin") or self.headers.get("X-Pollen") != "supply"
                        or self.headers.get_content_type() != "application/json"):
                    return self._send_json({}, 403)
                try:
                    with runtime._lock:
                        receipt = runtime.desk.request(body, runtime.sim.sim_ns)
                except ValueError:
                    return self._send_json({}, 400)
                except RuntimeError:
                    return self._send_json({}, 409)
                return self._send_json(receipt)
            if parsed.path == "/api/disturbance":
                rec = runtime.submit_disturbance(body)
                status = 200 if rec.get("status") in ("accepted", "duplicate") else 422
                return self._send_json(rec, status)
            self._send_json({"error": "Not found"}, 404)

    return Handler


def main() -> None:
    port = int(os.environ.get("POLLEN_TWIN_PORT", "18455"))
    host = os.environ.get("POLLEN_TWIN_HOST", "127.0.0.1")
    failures = Path(os.environ.get("POLLEN_FAILURE_DIR", ROBOTICS_DIR / "artifacts" / "failures"))
    runtime = TwinRuntime(assignment=LIVE_FLEET, failure_dir=failures, recorder=configured_recorder())

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    try:
        server = ThreadingHTTPServer((host, port), make_handler(runtime))
        print(f"Pollen warehouse listening on http://{host}:{port}/", flush=True)
        with server:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        runtime.shutdown()


if __name__ == "__main__":
    main()
