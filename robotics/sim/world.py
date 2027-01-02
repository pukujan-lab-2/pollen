"""Fixed-step (5 ms / 200 Hz) MuJoCo warehouse physics engine & dynamic floor hazards.

Owns the single source of truth for world state, contacts, floor friction, hazard
spreading, lease-checked actuation, independent actor motion, checkpointing for
counterfactual action branching, and validated bounded viewer disturbances.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import mujoco
import numpy as np

from robotics.contracts.validate import (
    validate_driver_message,
    validate_observer_message,
)
from robotics.sim.floor_hazards import FloorHazardField
from robotics.sim.hall_layout import (
    BAYS,
    DOCKS,
    FACING,
    RACKS,
    truck_prefix,
    truck_start,
)
from robotics.sim.models import SceneConfig, build_aisle24_xml, build_warehouse60_xml


@dataclass
class Truck:
    index: int
    start: tuple[float, float, float]
    prefix: str
    role: str
    handle: str
    carrying: bool = False
    delivered: bool = False
    slip: float = 0.0
    crunch: float = 0.0
    label_kg: float = 0
    lot: int = 0
    manifest: tuple[str, str] | None = None


class WarehouseSim:
    # The original single-truck evaluation API refers to truck 1.
    @property
    def _carrying_pallet(self):
        return self.trucks[0].carrying

    @_carrying_pallet.setter
    def _carrying_pallet(self, value):
        self.trucks[0].carrying = value

    @property
    def _pallet_delivered(self):
        return self.trucks[0].delivered

    @_pallet_delivered.setter
    def _pallet_delivered(self, value):
        self.trucks[0].delivered = value

    def __init__(self, config: SceneConfig | None = None, *, epoch: int = 1, seed: int = 101) -> None:
        self.cfg = config or SceneConfig()
        self.epoch = int(epoch)
        self.seed = int(seed)
        self.rng = np.random.default_rng(self.seed)

        xml = build_warehouse60_xml(self.cfg) if self.cfg.mode == "warehouse60" else build_aisle24_xml(self.cfg)
        self.model = mujoco.MjModel.from_xml_string(xml)
        self.data = mujoco.MjData(self.model)
        mujoco.mj_forward(self.model, self.data)

        self.live_hall = self.cfg.mode == "warehouse60" and self.cfg.repeat_deliveries
        self.trucks = [
            Truck(
                i,
                truck_start(i) if i else self.cfg.forklift_start,
                truck_prefix(i),
                f"forklift-{i + 1}" if i else "forklift",
                f"carton-{BAYS[2 * i]}",
            )
            for i in range(self.cfg.fleet_size if self.live_hall else 1)
        ]
        if self.live_hall:
            for truck in self.trucks:
                self.data.joint(truck.prefix + "fork_yaw").qpos[0] = truck.start[2]
            mujoco.mj_forward(self.model, self.data)
        self.step_ns = round(self.cfg.step_s * 1e9)
        self.tick = 0
        self.sim_ns = 0
        self.hazards = FloorHazardField()
        self._active_actuation: dict[str, dict[str, Any]] = {}
        self._last_cmd_seq: dict[str, int] = {"cleanup": -1, "flagger": -1, **{t.role: -1 for t in self.trucks}}
        self._seen_nonces: dict[str, dict[str, Any]] = {}
        self._pending_pushes: list[dict[str, Any]] = []
        self._fragile_broken = False
        self._smoke_density = 0.0
        self._light_level = float(self.cfg.light_level)
        self._wheel_crunch_energy = 0.0
        self._last_wheel_slip = 0.0
        self._carrying_pallet = False
        self._pallet_delivered = False
        self._load_dropped = False
        self.hand_targets = {}

        # Cache joint / body indices safely
        self._jnt_adr = {}
        for i in range(self.model.njnt):
            name = mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_JOINT, i)
            if name:
                self._jnt_adr[name] = (int(self.model.jnt_qposadr[i]), int(self.model.jnt_dofadr[i]))
        self._body_id = {}
        for i in range(self.model.nbody):
            name = mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_BODY, i)
            if name:
                self._body_id[name] = i
        self._geom_id = {}
        for i in range(self.model.ngeom):
            name = mujoco.mj_id2name(self.model, mujoco.mjtObj.mjOBJ_GEOM, i)
            if name:
                self._geom_id[name] = i

        if self.live_hall:
            self._runner_ids = [
                {self._geom_id[t.prefix + f"pallet_runner_{n}"] for n in range(2)} for t in self.trucks
            ]

    def stage_mass(self, index, gross_kg, printed_kg, lot):
        """Supplier changes the rigid load on an unlatched deck. Only the label is scannable."""
        truck = self.trucks[index]
        if truck.carrying or not self.live_hall or not 25 < gross_kg <= 1000:
            raise ValueError("Invalid restaging")
        body = self.model.body(truck.prefix + "cargo_pallet")
        body.inertia[:] *= gross_kg / float(body.mass[0])
        body.mass[0] = gross_kg
        # Recompute constants on scratch state so the other trucks never reset.
        mujoco.mj_setConst(self.model, mujoco.MjData(self.model))
        truck.label_kg, truck.lot = printed_kg, lot
        truck.manifest = None

    def save_checkpoint(self) -> dict[str, Any]:
        buf = np.empty(mujoco.mj_stateSize(self.model, mujoco.mjtState.mjSTATE_FULLPHYSICS), dtype=np.float64)
        mujoco.mj_getState(self.model, self.data, buf, mujoco.mjtState.mjSTATE_FULLPHYSICS)
        return {
            "mujoco_state": buf,
            "rack_poses": self.data.mocap_pos.copy(),
            "hand_targets": self.hand_targets.copy(),
            "applied_forces": self.data.qfrc_applied.copy(),
            "actuator_targets": self.data.ctrl.copy(),
            "tick": self.tick,
            "sim_ns": self.sim_ns,
            "hazards": self.hazards.snapshot(),
            "active_actuation": {k: dict(v) for k, v in self._active_actuation.items()},
            "last_cmd_seq": dict(self._last_cmd_seq),
            "fragile_broken": self._fragile_broken,
            "smoke_density": self._smoke_density,
            "light_level": self._light_level,
            "carrying_pallet": self._carrying_pallet,
            "pallet_delivered": self._pallet_delivered,
            "load_dropped": self._load_dropped,
            "fleet": [(t.carrying, t.delivered, t.slip, t.crunch) for t in self.trucks],
            "loads": [(float(self.model.body(t.prefix+"cargo_pallet").mass[0]), t.label_kg, t.lot)
                      for t in self.trucks] if self.live_hall else [],
        }

    def restore_checkpoint(self, ckpt: dict[str, Any]) -> None:
        for truck, load in zip(self.trucks, ckpt.get("loads", [])):
            truck.carrying = False
            self.stage_mass(truck.index, *load)
        mujoco.mj_setState(self.model, self.data, ckpt["mujoco_state"], mujoco.mjtState.mjSTATE_FULLPHYSICS)
        self.data.mocap_pos[:] = ckpt["rack_poses"]
        self.hand_targets = ckpt["hand_targets"].copy()
        self.data.qfrc_applied[:] = ckpt["applied_forces"]
        self.data.ctrl[:] = ckpt["actuator_targets"]
        self.tick = int(ckpt["tick"])
        self.sim_ns = int(ckpt["sim_ns"])
        self.hazards.restore(ckpt["hazards"])
        self._active_actuation = {k: dict(v) for k, v in ckpt["active_actuation"].items()}
        self._last_cmd_seq = dict(ckpt["last_cmd_seq"])
        self._fragile_broken = bool(ckpt["fragile_broken"])
        self._smoke_density = float(ckpt["smoke_density"])
        self._light_level = float(ckpt["light_level"])
        self._carrying_pallet = bool(ckpt["carrying_pallet"])
        self._pallet_delivered = bool(ckpt["pallet_delivered"])
        self._load_dropped = bool(ckpt["load_dropped"])
        for truck, values in zip(self.trucks, ckpt["fleet"]):
            truck.carrying, truck.delivered, truck.slip, truck.crunch = values
            if self.live_hall:
                self.data.eq_active[truck.index] = truck.carrying
        self._last_wheel_slip, self._wheel_crunch_energy = self.trucks[0].slip, self.trucks[0].crunch
        mujoco.mj_forward(self.model, self.data)

    def submit_actuation(self, robot_role: str, cmd: dict[str, Any]) -> bool:
        """Accept only guard-issued, unexpired ActuationV1 commands."""
        res = validate_driver_message(
            "ActuationV1",
            cmd,
            expected_epoch=self.epoch,
            current_sim_ns=self.sim_ns,
        )
        if robot_role not in self._last_cmd_seq or not res["ok"]:
            return False
        self._active_actuation[robot_role] = dict(cmd)
        self._last_cmd_seq[robot_role] = int(cmd["sequence"])
        return True

    def apply_disturbance_request(self, req: dict[str, Any]) -> dict[str, Any]:
        """Validate and queue bounded physical disturbance requests from observer bridge."""
        check = validate_observer_message("DisturbanceRequestV1", req)
        if not check["ok"]:
            return {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": int(req.get("epoch", self.epoch)) if isinstance(req, dict) else self.epoch,
                "nonce": str(req.get("nonce", "invalid-nonce"))[:128]
                if isinstance(req, dict)
                else "invalid-nonce",
                "status": "rejected",
                "applied_tick": -1,
                "reason": check["errors"][0][:230],
            }
        nonce = req["nonce"]
        if nonce in self._seen_nonces:
            prior = dict(self._seen_nonces[nonce])
            prior["status"] = "duplicate"
            return prior
        target = req["target_handle"]
        allowed = {t.handle for t in self.trucks} if req["kind"] == "carton_push" else {"ball-1"}
        if self.live_hall and target not in allowed:
            return {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": self.epoch,
                "nonce": nonce,
                "status": "rejected",
                "applied_tick": -1,
                "reason": "Unknown body for this disturbance.",
            }
        if req["epoch"] != self.epoch:
            receipt = {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": self.epoch,
                "nonce": nonce,
                "status": "rejected",
                "applied_tick": -1,
                "reason": "Epoch mismatch.",
            }
            self._seen_nonces[nonce] = receipt
            return receipt
        if req["expiry_ns"] <= self.sim_ns:
            receipt = {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": self.epoch,
                "nonce": nonce,
                "status": "rejected",
                "applied_tick": -1,
                "reason": "Disturbance request expired before application.",
            }
            self._seen_nonces[nonce] = receipt
            return receipt
        self._pending_pushes.append(dict(req))
        receipt = {
            "version": "v1",
            "type": "DisturbanceReceiptV1",
            "epoch": self.epoch,
            "nonce": nonce,
            "status": "accepted",
            "applied_tick": self.tick,
            "reason": f"Queued bounded {req['kind']} on {req['target_handle']}.",
        }
        self._seen_nonces[nonce] = receipt
        return receipt

    def trigger_fragile_break(self, x: float | None = None, y: float | None = None) -> str:
        """Spawn a glass hazard patch at the fragile crate (or specified floor point)."""
        if x is None or y is None:
            pos = self.body_pos("fragile_crate")
            if pos is not None:
                x, y = float(pos[0]), float(pos[1])
            else:
                x, y = float(self.cfg.fragile_crate_pos[0]), float(self.cfg.fragile_crate_pos[1])
        self._fragile_broken = True
        return self.hazards.spawn_patch(
            x,
            y,
            kind="glass_shards",
            radius_m=0.90,
            density=0.88,
            traction_penalty=0.50,
            glare_factor=0.65,
            lidar_scatter=0.38,
        )

    def set_environment(self, *, light_level: float | None = None, smoke_density: float | None = None) -> None:
        if light_level is not None:
            self._light_level = float(max(0.02, min(1.0, light_level)))
        if smoke_density is not None:
            self._smoke_density = float(max(0.0, min(1.0, smoke_density)))

    def body_pos(self, name: str) -> np.ndarray | None:
        bid = self._body_id.get(name)
        if bid is None:
            return None
        return self.data.xpos[bid].copy()

    def forklift_pose(self, index: int = 0) -> tuple[float, float, float]:
        truck = self.trucks[index]
        x, y, h = truck.start
        p = truck.prefix
        q = self.data.qpos
        return (
            float(x + q[self._jnt_adr[p + "fork_x"][0]]),
            float(y + q[self._jnt_adr[p + "fork_y"][0]]),
            float((0 if self.live_hall else h) + q[self._jnt_adr[p + "fork_yaw"][0]]),
        )

    def robot_pose(self, role: str) -> tuple[float, float, float] | None:
        for truck in self.trucks:
            if role in (truck.role, f"forklift-{truck.index + 1}"):
                return self.forklift_pose(truck.index)
        prefix = "clean" if role == "cleanup" else "flag"
        start = self.cfg.cleanup_start if role == "cleanup" else self.cfg.flagger_start
        if f"{prefix}_x" not in self._jnt_adr:
            return None
        q_x, _ = self._jnt_adr[f"{prefix}_x"]
        q_y, _ = self._jnt_adr[f"{prefix}_y"]
        q_yaw, _ = self._jnt_adr[f"{prefix}_yaw"]
        return (
            float(start[0] + self.data.qpos[q_x]),
            float(start[1] + self.data.qpos[q_y]),
            float(start[2] + self.data.qpos[q_yaw]),
        )

    def set_posture(self, name: str, height: float) -> None:
        q, d = self._jnt_adr[f"{name}_rise"]
        self.data.qfrc_applied[d] = 4700 * (height - self.data.qpos[q])

    def _approach_velocity(self, dof: int, target: float, acceleration: float) -> None:
        # Bound the motor impulse per step. An obstructed helper must not
        # recover all its lost momentum each 5 ms and push the truck aside.
        if self.live_hall:
            current = self.data.qvel[dof]
            delta = acceleration * self.cfg.step_s
            target = max(current - delta, min(current + delta, target))
        self.data.qvel[dof] = target

    def set_actor_velocity(self, name: str, vx: float, vy: float) -> None:
        if name == "other_cart":
            if self.live_hall and math.hypot(vx, vy) > 0.06:
                q, d = self._jnt_adr["cart_yaw"]
                angle = math.remainder(math.atan2(vy, vx) - self.data.qpos[q], math.tau)
                self._approach_velocity(d, max(-2.5, min(2.5, angle * 6)), 8.0)
            name = "cart"
        for axis, v in (("x", vx), ("y", vy)):
            key = f"{name}_{axis}"
            if key in self._jnt_adr:
                _, dof = self._jnt_adr[key]
                self._approach_velocity(dof, v, 4.5 if name == "cart" else 9.0)

    def step(
        self,
        *,
        ped_velocity: dict[str, tuple[float, float]] | None = None,
        rack_shake_offset: float | None = None,
        rack_index: int = 1,
        observe: bool = True,
    ) -> dict[str, Any]:
        """Advance physics by one fixed 5 ms tick."""
        dt = self.cfg.step_s

        # 1. Apply queued validated viewer disturbances.
        self.data.xfrc_applied[:] = 0.0
        remaining: list[dict[str, Any]] = []
        for req in self._pending_pushes:
            d = np.array(req["direction"], dtype=np.float64)
            norm = float(np.linalg.norm(d))
            if norm > 1e-6:
                d = d / norm
            target = "cargo_pallet" if req["target_handle"].startswith("carton") else "ball"
            if self.live_hall and req["kind"] == "carton_push":
                target = next(
                    t.prefix + "cargo_pallet" for t in self.trucks if t.handle == req["target_handle"]
                )
            bid = self._body_id.get(target)
            if bid is not None:
                if req["kind"] == "carton_push":
                    self.data.xfrc_applied[bid, :3] = d * float(req["force_n"])
                    req["_elapsed"] = req.get("_elapsed", 0.0) + dt
                    if req["_elapsed"] < float(req["duration_s"]):
                        remaining.append(req)
                elif req["kind"] == "ball_flick":
                    self.data.xfrc_applied[bid, :3] = d * (float(req["impulse_ns"]) / dt)
        self._pending_pushes = remaining

        # 2. Enforce guard ActuationV1 lease expiry & apply controls with friction scaling.
        for truck in self.trucks:
            self._drive_truck(truck, dt)
        self._last_wheel_slip, self._wheel_crunch_energy = self.trucks[0].slip, self.trucks[0].crunch
        # Slip is local to each truck. Do not change friction under the entire fleet.
        eff_friction = (
            self.cfg.floor_friction * (1 - self._last_wheel_slip)
            if not self.live_hall
            else self.cfg.floor_friction
        )

        # Optional cleanup robot actuation & sweeping
        c_pose = self.robot_pose("cleanup")
        c_cmd = self._active_actuation.get("cleanup")
        if c_pose is not None:
            cx, cy, cyaw = c_pose
            if c_cmd is not None and c_cmd["lease_end_ns"] > self.sim_ns and c_cmd["brake_demand"] < 0.99:
                _, dof_x = self._jnt_adr["clean_x"]
                _, dof_y = self._jnt_adr["clean_y"]
                _, dof_yaw = self._jnt_adr["clean_yaw"]
                self._approach_velocity(dof_x, float(c_cmd["speed_mps"]) * math.cos(cyaw), 4.0)
                self._approach_velocity(dof_y, float(c_cmd["speed_mps"]) * math.sin(cyaw), 4.0)
                self._approach_velocity(
                    dof_yaw, float(c_cmd["steering_rad"]) * (1.7 if self.live_hall else 0.8), 8.0
                )
                if c_cmd.get("sweeper_target") == "on":
                    self.hazards.apply_cleanup_sweep(
                        cx + 0.42 * math.cos(cyaw),
                        cy + 0.42 * math.sin(cyaw),
                        2.15 if self.live_hall else 1.95,
                        dt,
                    )
            else:
                for k in ("clean_x", "clean_y", "clean_yaw"):
                    self.data.qvel[self._jnt_adr[k][1]] = 0.0

        # Optional flagger robot actuation & barrier deployment
        fl_pose = self.robot_pose("flagger")
        fl_cmd = self._active_actuation.get("flagger")
        if fl_pose is not None:
            _, _, flyaw = fl_pose
            if fl_cmd is not None and fl_cmd["lease_end_ns"] > self.sim_ns and fl_cmd["brake_demand"] < 0.99:
                _, dof_x = self._jnt_adr["flag_x"]
                _, dof_y = self._jnt_adr["flag_y"]
                _, dof_yaw = self._jnt_adr["flag_yaw"]
                self._approach_velocity(dof_x, float(fl_cmd["speed_mps"]) * math.cos(flyaw), 4.0)
                self._approach_velocity(dof_y, float(fl_cmd["speed_mps"]) * math.sin(flyaw), 4.0)
                self._approach_velocity(
                    dof_yaw, float(fl_cmd["steering_rad"]) * (1.7 if self.live_hall else 0.8), 8.0
                )
            else:
                for k in ("flag_x", "flag_y", "flag_yaw"):
                    self.data.qvel[self._jnt_adr[k][1]] = 0.0
            if (
                fl_cmd is not None
                and fl_cmd["lease_end_ns"] > self.sim_ns
                and "barrier_deploy" in self._jnt_adr
            ):
                q_b, d_b = self._jnt_adr["barrier_deploy"]
                target = 0.95 if fl_cmd.get("barrier_target") == "deploy" else 0.0
                self._approach_velocity(
                    d_b,
                    max(-1.5, min(1.5, (target - self.data.qpos[q_b]) * (10 if self.live_hall else 1 / dt))),
                    12.0,
                )

        # 3. Independent actors keep moving even while robots are stopped.
        if ped_velocity:
            for pname, (pvx, pvy) in ped_velocity.items():
                self.set_actor_velocity(pname, pvx, pvy)

        if self.live_hall and rack_shake_offset is not None:
            # The mocap bodies are created in the same order as the layout.
            self.data.mocap_pos[rack_index, 1] = RACKS[rack_index][1] + rack_shake_offset
        elif rack_shake_offset is not None and "rack_shake_j" in self._jnt_adr:
            q_r, _ = self._jnt_adr["rack_shake_j"]
            self.data.qpos[q_r] = float(np.clip(rack_shake_offset, -0.15, 0.15))

        # Update floor geom friction dynamically
        f_gid = self._geom_id.get("floor")
        if f_gid is not None:
            self.model.geom_friction[f_gid, 0] = eff_friction

        # Worker grip is compliant. A dropped order remains a rigid body.
        for body, target in self.hand_targets.items():
            pos = self.data.xpos[body]
            velocity = self.data.cvel[body]
            force = self.data.xfrc_applied[body]
            for axis in range(3):
                pull = 1450 * (target[axis] - pos[axis]) - 142 * velocity[axis + 3]
                force[axis] = max(-175.0, min(175.0, pull)) + (41.2 if axis == 2 else 0.0)
                force[axis + 3] = -0.85 * velocity[axis]
            # A two-handed hold keeps the base upright during a turn.
            up = self.data.xmat[body]
            force[3] += 7.0 * up[5]
            force[4] -= 7.0 * up[2]

        # 4. Step MuJoCo physics.
        mujoco.mj_step(self.model, self.data)
        self.tick += 1
        self.sim_ns += self.step_ns

        if self.live_hall:
            for truck in self.trucks:
                self._receive_load(truck.index)
            return self.truth_frame() if observe else {}

        # Single-aisle evaluation baseline.
        fx_n, fy_n, fyaw_n = self.forklift_pose()
        drop_x = 46.0 if self.cfg.mode == "warehouse60" else 20.0
        pickup_x = 5.0 if self.cfg.mode == "warehouse60" else 4.8
        if "cargo_free" in self._jnt_adr:
            q_p, d_p = self._jnt_adr["cargo_free"]
            if (
                not self._carrying_pallet
                and not self._pallet_delivered
                and not self.cfg.include_pickup_blockage
                and abs(fx_n - pickup_x) < 1.35
                and abs(fy_n) < 0.85
            ):
                self._carrying_pallet = True
            if self._carrying_pallet:
                if abs(fx_n - drop_x) < 1.30 and abs(fy_n) < 1.0:
                    self._carrying_pallet = False
                    self._pallet_delivered = True
                    self.data.qpos[q_p : q_p + 3] = [drop_x, 0.0, 0.072]
                else:
                    self.data.qpos[q_p] = fx_n + 1.48 * math.cos(fyaw_n)
                    self.data.qpos[q_p + 1] = fy_n + 1.48 * math.sin(fyaw_n)
                    self.data.qpos[q_p + 2] = 0.22
                self.data.qvel[d_p : d_p + 6] = 0.0

        return self.truth_frame()

    def _drive_truck(self, truck: Truck, dt: float) -> None:
        controls = self.data.ctrl[4 * truck.index : 4 * truck.index + 4]
        fx, fy, fyaw = self.forklift_pose(truck.index)
        hazard_q = self.hazards.apply_wheel_contact(fx, fy, self._forklift_speed(truck.index), truck.role, dt)
        truck.crunch = hazard_q.crunch_energy
        eff_friction = self.cfg.floor_friction * hazard_q.friction_multiplier
        if self.cfg.include_slick_patch and 8.8 <= fx <= 13.2 and -2.0 <= fy <= 2.0:
            eff_friction = min(eff_friction, self.cfg.slick_patch_friction)
        truck.slip = max(0.0, 1.0 - eff_friction / max(self.cfg.floor_friction, 1e-6))

        f_cmd = self._active_actuation.get(truck.role)
        if f_cmd is None or f_cmd["lease_end_ns"] <= self.sim_ns or f_cmd["brake_demand"] >= 0.99:
            controls[0] = 0.0
            controls[1] = 0.0
            controls[2] = 0.0
        else:
            # Slip degrades realized traction proportionally.
            spd = float(f_cmd["speed_mps"]) * (
                0.65 + 0.35 * (eff_friction / max(self.cfg.floor_friction, 1e-6))
            )
            steer = float(f_cmd["steering_rad"])
            controls[0] = spd * math.cos(fyaw)
            controls[1] = spd * math.sin(fyaw)
            controls[2] = spd * math.tan(steer) / 1.459 if abs(spd) > 0.01 else 0.0
        # A stationary truck can operate its mast. An expired or vetoed
        # lease holds the last actuator target and cannot manipulate cargo.
        leased = f_cmd and f_cmd["lease_end_ns"] > self.sim_ns and f_cmd["hold_state"] == "clear"
        if leased:
            if "lift_rate_mps" in f_cmd:
                controls[3] = float(np.clip(controls[3] + f_cmd["lift_rate_mps"] * dt, 0.0, 3.05))

            if self.live_hall:
                self._grip(f_cmd.get("clamp_target", "hold"), truck.index)

    def _grip(self, target: str, index: int = 0) -> None:
        """Latch only inside the fork pockets. MuJoCo carries the load."""
        truck = self.trucks[index]
        if target == "close" and not truck.carrying and not truck.delivered:
            carriage = self.data.body(truck.prefix + "fork_carriage")
            pos = self.data.body(truck.prefix + "cargo_pallet").xpos
            x, y, z = carriage.xmat.reshape(3, 3).T @ (pos - carriage.xpos)
            if abs(x - 0.50) < 0.14 and abs(y) < 0.19 and 0.064 < z < 0.155:
                self.data.eq_active[index] = True
                truck.carrying = True
        if target == "open" and truck.carrying:
            self.data.eq_active[index] = False
            truck.carrying = False

    def _receive_load(self, index: int = 0) -> None:
        truck = self.trucks[index]
        if truck.carrying:
            return
        x, y, z = self.data.body(truck.prefix + "cargo_pallet").xpos
        bx, by, shelf = DOCKS[2 * index + 1]
        if not truck.delivered:
            if abs(x - bx) < 0.55 and abs(y - by) < 0.36 and abs(z - shelf - 0.232) < 0.012:
                deck = self._geom_id[f"deck_{2 * index + 1}"]
                truck.delivered = any(
                    deck in c.geom and any(g in self._runner_ids[index] for g in c.geom)
                    for c in self.data.contact
                )
        elif (
            abs(self.forklift_pose(index)[1] - by) > 11
            if index == 3
            else abs(self.forklift_pose(index)[0] - bx) > (19 if index == 0 else 10)
        ):
            # Once the shelf has accepted the order, the supplier stages the next
            # pallet while the truck is still on the return leg.
            ax, ay, shelf = DOCKS[2 * index]
            cargo = self.data.joint(truck.prefix + "cargo_free")
            cargo.qpos[:] = [ax, ay, shelf + 0.232, 2**-0.5, 0, 0, FACING[index] * 2**-0.5]
            cargo.qvel[:] = 0
            truck.delivered = False

    def _forklift_speed(self, index: int = 0) -> float:
        prefix = self.trucks[index].prefix
        _, dx = self._jnt_adr[prefix + "fork_x"]
        _, dy = self._jnt_adr[prefix + "fork_y"]
        return float(math.hypot(self.data.qvel[dx], self.data.qvel[dy]))

    def truth_frame(self) -> dict[str, Any]:
        """Private ground-truth snapshot for evaluation recorder ONLY (never exposed to controller)."""
        fx, fy, fyaw = self.forklift_pose()
        pallet_pos = self.body_pos("cargo_pallet")
        ped_pos = self.body_pos("ped_1")
        min_ped_sep = None
        if ped_pos is not None:
            min_ped_sep = float(math.hypot(ped_pos[0] - fx, ped_pos[1] - fy))
        return {
            "epoch": self.epoch,
            "tick": self.tick,
            "sim_ns": self.sim_ns,
            "forklift_pose": [fx, fy, fyaw],
            "other_trucks": [
                (
                    t.index,
                    self.forklift_pose(t.index),
                    t.handle,
                    self.body_pos(t.prefix + "cargo_pallet").tolist(),
                )
                for t in self.trucks[1:]
            ],
            "forklift_speed_mps": self._forklift_speed(),
            "cleanup_pose": list(self.robot_pose("cleanup")) if self.robot_pose("cleanup") else None,
            "flagger_pose": list(self.robot_pose("flagger")) if self.robot_pose("flagger") else None,
            "pallet_pos": pallet_pos.tolist() if pallet_pos is not None else None,
            "ped_pos": ped_pos.tolist() if ped_pos is not None else None,
            "min_ped_separation_m": min_ped_sep,
            "hazard_area_m2": self.hazards.active_area_m2(),
            "hazard_max_density": self.hazards.max_density(),
            "hazard_spread_events": self.hazards.spread_events,
            "hazard_cleared_m2": self.hazards.total_cleared_area_m2,
            "light_level": self._light_level,
            "smoke_density": self._smoke_density,
            "wheel_slip": self._last_wheel_slip,
            "crunch_energy": self._wheel_crunch_energy,
            "fragile_broken": self._fragile_broken,
            "ncon": int(self.data.ncon),
        }
