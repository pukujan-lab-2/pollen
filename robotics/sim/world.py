"""Fixed-step (5 ms / 200 Hz) MuJoCo warehouse physics engine & dynamic floor hazards.

Owns the single source of truth for world state, contacts, floor friction, hazard
spreading, lease-checked actuation, independent actor motion, checkpointing for
counterfactual action branching, and validated bounded viewer disturbances.
"""

from __future__ import annotations

import math
from typing import Any

import mujoco
import numpy as np

from robotics.contracts.validate import validate_driver_message, validate_observer_message
from robotics.sim.floor_hazards import FloorHazardField
from robotics.sim.models import SceneConfig, build_aisle24_xml, build_warehouse60_xml


class WarehouseSim:
    def __init__(self, config: SceneConfig | None = None, *, epoch: int = 1, seed: int = 101) -> None:
        self.cfg = config or SceneConfig()
        self.epoch = int(epoch)
        self.seed = int(seed)
        self.rng = np.random.default_rng(self.seed)

        xml = build_warehouse60_xml(self.cfg) if self.cfg.mode == "warehouse60" else build_aisle24_xml(self.cfg)
        self.model = mujoco.MjModel.from_xml_string(xml)
        self.data = mujoco.MjData(self.model)
        mujoco.mj_forward(self.model, self.data)

        self.step_ns = int(round(self.cfg.step_s * 1e9))
        self.tick = 0
        self.sim_ns = 0
        self.hazards = FloorHazardField()
        self._active_actuation: dict[str, dict[str, Any]] = {}
        self._last_cmd_seq: dict[str, int] = {"forklift": -1, "cleanup": -1, "flagger": -1}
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

    def save_checkpoint(self) -> dict[str, Any]:
        buf = np.empty(mujoco.mj_stateSize(self.model, mujoco.mjtState.mjSTATE_FULLPHYSICS), dtype=np.float64)
        mujoco.mj_getState(self.model, self.data, buf, mujoco.mjtState.mjSTATE_FULLPHYSICS)
        return {
            "mujoco_state": buf,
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
        }

    def restore_checkpoint(self, ckpt: dict[str, Any]) -> None:
        mujoco.mj_setState(self.model, self.data, ckpt["mujoco_state"], mujoco.mjtState.mjSTATE_FULLPHYSICS)
        mujoco.mj_forward(self.model, self.data)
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

    def submit_actuation(self, robot_role: str, cmd: dict[str, Any]) -> bool:
        """Accept only guard-issued, unexpired ActuationV1 commands."""
        res = validate_driver_message(
            "ActuationV1",
            cmd,
            expected_epoch=self.epoch,
            current_sim_ns=self.sim_ns,
        )
        if not res["ok"]:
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
                "nonce": str(req.get("nonce", "invalid-nonce"))[:128] if isinstance(req, dict) else "invalid-nonce",
                "status": "rejected",
                "applied_tick": -1,
                "reason": check["errors"][0][:230],
            }
        nonce = req["nonce"]
        if nonce in self._seen_nonces:
            prior = dict(self._seen_nonces[nonce])
            prior["status"] = "duplicate"
            return prior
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

    def forklift_pose(self) -> tuple[float, float, float]:
        q_x, _ = self._jnt_adr["fork_x"]
        q_y, _ = self._jnt_adr["fork_y"]
        q_yaw, _ = self._jnt_adr["fork_yaw"]
        return (
            float(self.cfg.forklift_start[0] + self.data.qpos[q_x]),
            float(self.cfg.forklift_start[1] + self.data.qpos[q_y]),
            float(self.cfg.forklift_start[2] + self.data.qpos[q_yaw]),
        )

    def robot_pose(self, role: str) -> tuple[float, float, float] | None:
        if role == "forklift":
            return self.forklift_pose()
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

    def set_actor_velocity(self, name: str, vx: float, vy: float) -> None:
        for axis, v in (("x", vx), ("y", vy)):
            key = f"{name}_{axis}"
            if key in self._jnt_adr:
                _, dof = self._jnt_adr[key]
                self.data.qvel[dof] = v

    def step(
        self,
        *,
        ped_velocity: dict[str, tuple[float, float]] | None = None,
        rack_shake_offset: float | None = None,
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
        fx, fy, fyaw = self.forklift_pose()
        hazard_q = self.hazards.apply_wheel_contact(fx, fy, self._forklift_speed(), "forklift_main", dt)
        self._wheel_crunch_energy = hazard_q.crunch_energy
        eff_friction = self.cfg.floor_friction * hazard_q.friction_multiplier
        if self.cfg.include_slick_patch and 8.8 <= fx <= 13.2 and -2.0 <= fy <= 2.0:
            eff_friction = min(eff_friction, self.cfg.slick_patch_friction)
        self._last_wheel_slip = max(0.0, 1.0 - eff_friction / max(self.cfg.floor_friction, 1e-6))

        f_cmd = self._active_actuation.get("forklift")
        if f_cmd is None or f_cmd["lease_end_ns"] <= self.sim_ns or f_cmd["brake_demand"] >= 0.99:
            self.data.ctrl[0] = 0.0
            self.data.ctrl[1] = 0.0
            self.data.ctrl[2] = 0.0
        else:
            # Slip degrades realized traction proportionally.
            spd = float(f_cmd["speed_mps"]) * (0.65 + 0.35 * (eff_friction / max(self.cfg.floor_friction, 1e-6)))
            steer = float(f_cmd["steering_rad"])
            self.data.ctrl[0] = spd * math.cos(fyaw)
            self.data.ctrl[1] = spd * math.sin(fyaw)
            self.data.ctrl[2] = spd * math.tan(steer) / 1.459 if abs(spd) > 0.01 else 0.0
            if "lift_rate_mps" in f_cmd:
                self.data.ctrl[3] = float(np.clip(self.data.ctrl[3] + f_cmd["lift_rate_mps"] * dt, 0.0, 3.05))

        # Optional cleanup robot actuation & sweeping
        c_pose = self.robot_pose("cleanup")
        c_cmd = self._active_actuation.get("cleanup")
        if c_pose is not None:
            cx, cy, cyaw = c_pose
            if c_cmd is not None and c_cmd["lease_end_ns"] > self.sim_ns and c_cmd["brake_demand"] < 0.99:
                _, dof_x = self._jnt_adr["clean_x"]
                _, dof_y = self._jnt_adr["clean_y"]
                _, dof_yaw = self._jnt_adr["clean_yaw"]
                self.data.qvel[dof_x] = float(c_cmd["speed_mps"]) * math.cos(cyaw)
                self.data.qvel[dof_y] = float(c_cmd["speed_mps"]) * math.sin(cyaw)
                self.data.qvel[dof_yaw] = float(c_cmd["steering_rad"]) * 0.8
                if c_cmd.get("sweeper_target") == "on":
                    self.hazards.apply_cleanup_sweep(cx + 0.42 * math.cos(cyaw), cy + 0.42 * math.sin(cyaw), 1.95, dt)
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
                self.data.qvel[dof_x] = float(fl_cmd["speed_mps"]) * math.cos(flyaw)
                self.data.qvel[dof_y] = float(fl_cmd["speed_mps"]) * math.sin(flyaw)
                self.data.qvel[dof_yaw] = float(fl_cmd["steering_rad"]) * 0.8
            else:
                for k in ("flag_x", "flag_y", "flag_yaw"):
                    self.data.qvel[self._jnt_adr[k][1]] = 0.0
            if fl_cmd is not None and fl_cmd.get("barrier_target") == "deploy" and "barrier_deploy" in self._jnt_adr:
                q_b, _ = self._jnt_adr["barrier_deploy"]
                self.data.qpos[q_b] = min(0.95, float(self.data.qpos[q_b] + 1.5 * dt))

        # 3. Independent actors keep moving even while robots are stopped.
        if ped_velocity:
            for pname, (pvx, pvy) in ped_velocity.items():
                self.set_actor_velocity(pname, pvx, pvy)

        if rack_shake_offset is not None and "rack_shake_j" in self._jnt_adr:
            q_r, _ = self._jnt_adr["rack_shake_j"]
            self.data.qpos[q_r] = float(np.clip(rack_shake_offset, -0.15, 0.15))

        # Update floor geom friction dynamically
        f_gid = self._geom_id.get("floor")
        if f_gid is not None:
            self.model.geom_friction[f_gid, 0] = eff_friction

        # 4. Step MuJoCo physics.
        mujoco.mj_step(self.model, self.data)
        self.tick += 1
        self.sim_ns += self.step_ns

        # Physical pickup/carry/release coupling for cargo_pallet along forks
        fx_n, fy_n, fyaw_n = self.forklift_pose()
        drop_x = 46.0 if self.cfg.mode == "warehouse60" else 20.0
        pickup_x = 5.0 if self.cfg.mode == "warehouse60" else 4.8
        if "cargo_free" in self._jnt_adr:
            q_p, d_p = self._jnt_adr["cargo_free"]
            if not self._carrying_pallet and not self._pallet_delivered and not self.cfg.include_pickup_blockage:
                if abs(fx_n - pickup_x) < 1.35 and abs(fy_n) < 0.85:
                    self._carrying_pallet = True
            if self._carrying_pallet:
                if abs(fx_n - drop_x) < 1.30 and abs(fy_n) < 1.0:
                    self._carrying_pallet = False
                    self._pallet_delivered = True
                    self.data.qpos[q_p : q_p + 3] = [drop_x, 0.0, 0.072]
                    self.data.qvel[d_p : d_p + 6] = 0.0
                else:
                    self.data.qpos[q_p] = fx_n + 1.48 * math.cos(fyaw_n)
                    self.data.qpos[q_p + 1] = fy_n + 1.48 * math.sin(fyaw_n)
                    self.data.qpos[q_p + 2] = 0.22
                    self.data.qvel[d_p : d_p + 6] = 0.0

        return self.truth_frame()

    def _forklift_speed(self) -> float:
        _, dx = self._jnt_adr["fork_x"]
        _, dy = self._jnt_adr["fork_y"]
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
