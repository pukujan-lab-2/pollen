"""Standalone HTTP + SSE server for the Pollen Warehouse Digital Twin 3D viewer.

Strictly isolated from the existing Node/Three.js web app (caretaker/, forklift/, src/).
Streams pure validated observer/v1 payloads alongside a separate UI metadata envelope,
exposes bounded DisturbanceRequestV1 ingress with receipts, and lets viewers switch
scenarios, controllers (kinematic / JEPA Dots 2 / H-JEPA), and chaos toggles live.
"""

from __future__ import annotations

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import queue
import threading
import time
from typing import Any
from urllib.parse import urlparse

from robotics.bridge.event_bridge import ObserverBridge
from robotics.controller.guard.guard import IndependentGuard
from robotics.controller.perception.fusion import SensorFusion
from robotics.controller.planning.kinematic_planner import KinematicPlanner, PlannerConfig
from robotics.controller.prediction.onnx_predictor import OnnxClearancePredictor
from robotics.sim.models import SceneConfig
from robotics.sim.sensors import SensorEmulator, make_forklift_rig
from robotics.sim.world import WarehouseSim

VIEWER_DIR = Path(__file__).resolve().parent
ROBOTICS_DIR = VIEWER_DIR.parent
REPO_ROOT = ROBOTICS_DIR.parent
THREE_PATH = REPO_ROOT / "node_modules" / "three" / "build" / "three.module.js"
THREE_CORE_PATH = REPO_ROOT / "node_modules" / "three" / "build" / "three.core.js"
CKPT_DIR = ROBOTICS_DIR / "artifacts" / "checkpoints"

REASON_TEXT: dict[str, str] = {
    "proposal_accepted": "Path looks clear — proceeding with normal speed.",
    "amber_beacon_slow": "Slowing down because the flagger's amber beacon is visible ahead.",
    "yield_visible_flagger_beacon": "Holding safely for the flagger's visible warning beacon.",
    "yield_front_obstacle": "Holding for an obstacle detected inside the front safety zone.",
    "yield_rear_obstacle": "Holding while reversing because something is behind the truck.",
    "obstacle_within_stop_distance": "Safety guard braked: raw laser scan hit an object inside stopping distance.",
    "ultrasound_within_stop_distance": "Safety guard braked: low bumper sonar detected an object ahead.",
    "low_visibility_darkness": "Safety guard braked: lighting dropped too low for safe camera coverage.",
    "imu_shock_detected": "Safety guard latched emergency stop: inertial shock detected.",
    "hold_low_visibility": "Holding because the cameras cannot see safely in the dark.",
    "caution_glass_glare_or_crunch": "Slowing for visible glass glare or tire crunch sound ahead.",
    "caution_blind_crossing": "Approaching blind crossing cautiously.",
    "back_to_park": "Order set down — backing out cleanly to the marked parking bay.",
    "mission_complete_parked": "Delivery complete and parked safely.",
}


def _human_reason(code: str) -> str:
    if code in REASON_TEXT:
        return REASON_TEXT[code]
    return code.replace("_", " ").capitalize() + "."


def _build_preset_config(preset: str) -> tuple[SceneConfig, float, float]:
    if preset == "blind_crossing":
        return (
            SceneConfig(
                mode="aisle24",
                include_pedestrian=True,
                pedestrian_profile="adult",
                pedestrian_start=(12.0, -2.5),
                include_ball=True,
                ball_start=(13.5, 1.1),
                include_cleanup_robot=False,
                include_flagger_robot=False,
                forklift_start=(2.0, 0.0, 0.0),
            ),
            0.0,
            1.0,
        )
    if preset == "lights_smoke":
        return (
            SceneConfig(
                mode="warehouse60",
                include_pedestrian=True,
                pedestrian_profile="runner",
                pedestrian_start=(19.0, -4.0),
                include_extra_traffic=True,
                include_fragile_crate=True,
                fragile_crate_pos=(15.0, 0.2),
                include_cleanup_robot=True,
                include_flagger_robot=True,
                rack_shake=True,
                light_level=0.22,
                forklift_start=(5.0, 0.0, 0.0),
                flagger_start=(14.0, 1.8, -1.57),
                cleanup_start=(20.0, -1.6, 3.14),
            ),
            0.48,
            0.22,
        )
    if preset == "chaotic_hall":
        return (
            SceneConfig(
                mode="warehouse60",
                include_pedestrian=True,
                pedestrian_profile="runner",
                pedestrian_start=(20.0, -4.0),
                include_extra_traffic=True,
                include_fragile_crate=True,
                fragile_crate_pos=(16.5, 0.1),
                include_cleanup_robot=True,
                include_flagger_robot=True,
                rack_shake=True,
                light_level=0.92,
                forklift_start=(4.0, 0.0, 0.0),
                flagger_start=(15.5, 1.9, -1.57),
                cleanup_start=(22.0, -1.6, 3.14),
            ),
            0.05,
            0.92,
        )
    # Default: "glass_fleet" — vivid 60m hall with all 3 robot roles + spreading glass patch
    return (
        SceneConfig(
            mode="warehouse60",
            include_pedestrian=True,
            pedestrian_profile="adult",
            pedestrian_start=(17.0, -3.5),
            include_extra_traffic=True,
            include_fragile_crate=True,
            fragile_crate_pos=(14.5, 0.0),
            include_cleanup_robot=True,
            include_flagger_robot=True,
            rack_shake=True,
            light_level=1.0,
            forklift_start=(4.0, 0.0, 0.0),
            flagger_start=(13.6, 1.8, -1.5708),
            cleanup_start=(19.5, -0.3, 3.14159),
        ),
        0.0,
        1.0,
    )


class TwinRuntime:
    """Thread-safe live digital twin simulation & observer/v1 SSE broadcaster."""

    def __init__(self, *, preset: str = "glass_fleet", policy: str = "kinematic", auto_start: bool = True) -> None:
        self._lock = threading.RLock()
        self._subscribers: list[queue.Queue[str]] = []
        self._stop_evt = threading.Event()
        self._thread: threading.Thread | None = None

        self._predictors: dict[str, OnnxClearancePredictor] = {}
        for name, fname in (("jepa_dots2_onnx", "jepa_dots2_dyn.onnx"), ("h_jepa_onnx", "h_jepa_dyn.onnx")):
            p = CKPT_DIR / fname
            if p.exists():
                try:
                    self._predictors[name] = OnnxClearancePredictor(p)
                except Exception:
                    pass

        self.preset = preset
        self.policy = policy if (policy == "kinematic" or policy in self._predictors) else "kinematic"
        self.light_flicker = False
        self.shake_active = False
        self._reset_locked(preset)
        if auto_start:
            self._thread = threading.Thread(target=self._run_loop, name="pollen-twin-loop", daemon=True)
            self._thread.start()

    def available_policies(self) -> list[str]:
        return ["kinematic"] + sorted(self._predictors.keys())

    def _reset_locked(self, preset: str) -> None:
        if hasattr(self, "emu") and self.emu is not None:
            self.emu.close()
        self.preset = preset
        cfg, smoke, light = _build_preset_config(preset)
        self.epoch = getattr(self, "epoch", 0) + 1
        self.sim = WarehouseSim(cfg, epoch=self.epoch, seed=700 + self.epoch)
        self.sim.set_environment(light_level=light, smoke_density=smoke)
        self.base_light = light
        self.light_flicker = (preset == "lights_smoke")
        self.shake_active = False
        self.rig = make_forklift_rig()
        self.emu = SensorEmulator(self.sim, seed=1700 + self.epoch, enable_rgb_render=False)
        self.fusion = SensorFusion(self.epoch, start_pose=cfg.forklift_start)
        self.guard = IndependentGuard(self.epoch, self.rig)
        goal_x = 46.0 if cfg.mode == "warehouse60" else 20.0
        park_x = 42.5 if cfg.mode == "warehouse60" else 17.2
        pickup_x = 5.0 if cfg.mode == "warehouse60" else 4.8
        pred_fn = self._predictors[self.policy].predict_clearance_m if self.policy in self._predictors else None
        self.planner = KinematicPlanner(
            self.epoch,
            config=PlannerConfig(goal_x_m=goal_x, park_x_m=park_x, pickup_x_m=pickup_x),
            predictor_fn=pred_fn,
            predictor_name=self.policy,
        )
        self.bridge = ObserverBridge(self.sim)
        self._last_proposal: dict[str, Any] | None = None
        self._last_reason_code = "proposal_accepted"
        self._last_guard_state = "clear"
        self._cleanup_dir = 1.0
        self._decision_seq = 0
        self._latest_rtf = 1.0
        self._latest_receipt: dict[str, Any] | None = None
        if preset == "glass_fleet":
            self.sim.trigger_fragile_break(14.5, 0.0)
            self._spread_demo_streak()

    def _spread_demo_streak(self) -> None:
        # Simulate a passing cart tracking glass shards down the lane so the viewer immediately shows spreading.
        x = 13.0
        while x <= 17.0:
            self.sim.hazards.apply_wheel_contact(x, 0.0, speed_mps=1.0, wheel_id="demo_cart", dt=0.05)
            x += 0.20

    def _make_role_cmd(self, seq: int, sim_ns: int, speed: float, steer: float = 0.0, **extra: Any) -> dict[str, Any]:
        cmd: dict[str, Any] = {
            "version": "v1",
            "type": "ActuationV1",
            "issuer_role": "guard",
            "epoch": self.epoch,
            "sequence": seq,
            "issued_sim_ns": sim_ns,
            "lease_end_ns": sim_ns + 25_000_000,
            "brake_demand": 1.0 if abs(speed) < 1e-4 else 0.0,
            "hold_state": "clear" if abs(speed) >= 1e-4 else "routine_yield",
            "speed_mps": round(float(speed), 4),
            "steering_rad": round(float(steer), 4),
            "reason_code": "viewer_role_tick",
        }
        cmd.update(extra)
        return cmd

    def _meta_locked(self) -> dict[str, Any]:
        tf = self.sim.truth_frame()
        extra_actors = []
        for name, prof in (("ped_child", "child"), ("ped_runner", "runner"), ("ped_prone", "prone"), ("other_cart", "cart"), ("ball", "ball"), ("fragile_crate", "fragile_crate")):
            p = self.sim.body_pos(name)
            if p is not None:
                extra_actors.append({"handle": name, "profile": prof, "pose": [round(float(x), 3) for x in p]})
        return {
            "mode": self.sim.cfg.mode,
            "preset": self.preset,
            "policy": self.policy,
            "policies_available": self.available_policies(),
            "light_level": round(self.sim._light_level, 3),
            "light_flicker": self.light_flicker,
            "smoke_density": round(self.sim._smoke_density, 3),
            "rack_shake": self.shake_active,
            "hazard_area_m2": round(tf["hazard_area_m2"], 2),
            "hazard_cleared_m2": round(tf["hazard_cleared_m2"], 2),
            "hazard_spread_events": tf["hazard_spread_events"],
            "fragile_broken": tf["fragile_broken"],
            "forklift_phase": self.planner.phase,
            "forklift_carrying": self.sim._carrying_pallet,
            "flagger_beacon": "red" if self.shake_active or self.sim._smoke_density > 0.3 else ("amber" if tf["hazard_area_m2"] > 0.1 else "off"),
            "flagger_barrier_deployed": tf["hazard_area_m2"] > 0.1 or self.shake_active,
            "cleanup_sweeping": tf["hazard_area_m2"] > 0.05,
            "extra_actors": extra_actors,
            "rtf": round(self._latest_rtf, 2),
            "latest_receipt": self._latest_receipt,
            "guard_latched": self.guard.latched_fault,
        }

    def snapshot_payload(self) -> dict[str, Any]:
        with self._lock:
            return {"observer": self.bridge.make_snapshot(), "meta": self._meta_locked()}

    def submit_disturbance(self, req: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            rec = self.bridge.submit_disturbance(req)
            self._latest_receipt = rec
            return rec

    def apply_control(self, body: dict[str, Any]) -> dict[str, Any]:
        action = str(body.get("action", ""))
        val = body.get("value")
        with self._lock:
            if action == "preset" and isinstance(val, str):
                self._reset_locked(val)
            elif action == "reset":
                self._reset_locked(self.preset)
            elif action == "policy" and isinstance(val, str):
                if val == "kinematic" or val in self._predictors:
                    self.policy = val
                    self.planner.predictor_name = val
                    self.planner.predictor_fn = self._predictors[val].predict_clearance_m if val in self._predictors else None
            elif action == "drop_glass":
                fx, fy, _ = self.sim.forklift_pose()
                gx = min(22.0, fx + 7.5) if self.sim.cfg.mode == "warehouse60" else min(15.0, fx + 5.5)
                self.sim.trigger_fragile_break(gx, 0.0)
                self._spread_demo_streak()
            elif action == "toggle_lights":
                self.light_flicker = not self.light_flicker
                if not self.light_flicker:
                    self.sim.set_environment(light_level=1.0)
                    self.base_light = 1.0
                else:
                    self.sim.set_environment(light_level=0.28)
                    self.base_light = 0.28
            elif action == "toggle_smoke":
                new_smoke = 0.0 if self.sim._smoke_density > 0.2 else 0.52
                self.sim.set_environment(smoke_density=new_smoke)
            elif action == "toggle_shake":
                self.shake_active = not self.shake_active
            elif action == "clear_latch":
                self.guard.latched_fault = False
                self.guard.latch_reason = None
            return {"observer": self.bridge.make_snapshot(), "meta": self._meta_locked()}

    def step_once(self) -> dict[str, Any]:
        """Advance ~0.05 s (10 physics steps) and emit one pure observer/v1 event."""
        with self._lock:
            t0 = time.perf_counter()
            for sub in range(10):
                sim_s = self.sim.sim_ns / 1e9
                # Dynamic flickering lights
                if self.light_flicker:
                    flick = 0.14 + 0.36 * (0.5 + 0.5 * math.sin(sim_s * 5.2))
                    self.sim.set_environment(light_level=flick)
                # Independent actors keep moving continuously
                ped_y = self.sim.body_pos("ped_1")
                py = float(ped_y[1]) if ped_y is not None else 0.0
                ped_v: dict[str, tuple[float, float]] = {}
                if "ped_1_y" in self.sim._jnt_adr:
                    ped_v["ped_1"] = (0.0, 0.9 if math.sin(sim_s * 0.55) >= 0 else -0.9)
                if "ped_child_x" in self.sim._jnt_adr:
                    ped_v["ped_child"] = (0.75 * math.sin(sim_s * 0.7), 0.9 * math.cos(sim_s * 0.8))
                if "ped_runner_x" in self.sim._jnt_adr:
                    ped_v["ped_runner"] = (1.15 * math.cos(sim_s * 0.65), 1.0 * math.sin(sim_s * 0.55))
                if "cart_x" in self.sim._jnt_adr:
                    ped_v["other_cart"] = (0.55 * math.cos(sim_s * 0.35), 0.0)

                # Flagger deploys beacon + barrier whenever a hazard or shake is present
                hz_area = self.sim.hazards.active_area_m2()
                if self.sim.robot_pose("flagger") is not None:
                    b_color = "red" if (self.shake_active or self.sim._smoke_density > 0.35) else ("amber" if hz_area > 0.08 else "off")
                    self.sim.submit_actuation(
                        "flagger",
                        self._make_role_cmd(
                            self.sim.tick + 1,
                            self.sim.sim_ns,
                            speed=0.0,
                            beacon_target=b_color,
                            barrier_target="deploy" if b_color != "off" else "retract",
                        ),
                    )

                # Cleanup robot patrols toward active hazard centroid and sweeps it down
                c_pose = self.sim.robot_pose("cleanup")
                if c_pose is not None:
                    cx = c_pose[0]
                    centroid = self.sim.hazards.centroid_xy()
                    if centroid is not None and hz_area > 0.05:
                        tx = centroid[0]
                        if cx > tx + 1.8:
                            self._cleanup_dir = -1.0
                        elif cx < tx - 1.8:
                            self._cleanup_dir = 1.0
                        c_spd = 0.75 * self._cleanup_dir if abs(tx - cx) < 6.0 else (0.95 if tx > cx else -0.95)
                        # Keep heading aligned along x (yaw ~ pi)
                        self.sim.submit_actuation(
                            "cleanup",
                            self._make_role_cmd(self.sim.tick + 1, self.sim.sim_ns, speed=-c_spd, sweeper_target="on"),
                        )
                    else:
                        self.sim.submit_actuation(
                            "cleanup",
                            self._make_role_cmd(self.sim.tick + 1, self.sim.sim_ns, speed=0.0, sweeper_target="off"),
                        )

                # Forklift 10 Hz planner + 50 Hz guard
                if self.sim.tick % 20 == 0 or self._last_proposal is None:
                    samples, fb = self.emu.sample_all()
                    st = self.fusion.update(self.sim.sim_ns, samples, fb)
                    self._last_proposal = self.planner.propose(st, self.fusion.history_tensor(10))
                    act = self.guard.step(current_sim_ns=self.sim.sim_ns, samples=samples, feedback=fb, proposal=self._last_proposal)
                    self.sim.submit_actuation("forklift", act)
                    self._last_reason_code = act["reason_code"] if act["reason_code"] != "proposal_accepted" else self._last_proposal["reason_code"]
                    self._last_guard_state = act["hold_state"]
                    self._decision_seq += 1
                elif self.sim.tick % 4 == 0:
                    samples, fb = self.emu.sample_all()
                    act = self.guard.step(current_sim_ns=self.sim.sim_ns, samples=samples, feedback=fb, proposal=self._last_proposal)
                    self.sim.submit_actuation("forklift", act)
                    if act["brake_demand"] >= 0.99:
                        self._last_reason_code = act["reason_code"]
                        self._last_guard_state = act["hold_state"]

                shake_off = 0.08 * math.sin(sim_s * 18.0) if self.shake_active else None
                self.sim.step(ped_velocity=ped_v, rack_shake_offset=shake_off)
                _ = py

            elapsed = max(time.perf_counter() - t0, 1e-6)
            self._latest_rtf = 0.05 / elapsed
            evt = self.bridge.publish_event(
                robot_id="forklift-1",
                decision_seq=self._decision_seq,
                reason_code=self._last_reason_code,
                summary=_human_reason(self._last_reason_code),
                guard_state=self._last_guard_state,
            )
            payload = {"observer": evt, "meta": self._meta_locked()}
            raw = f"data: {json.dumps(payload)}\n\n"
            subs = list(self._subscribers)
        # Fan out SSE outside the sim lock so HTTP controls stay instant.
        for q in subs:
            try:
                q.put_nowait(raw)
            except queue.Full:
                pass
        return payload

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with self._lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def _run_loop(self) -> None:
        while not self._stop_evt.is_set():
            t0 = time.perf_counter()
            try:
                self.step_once()
            except Exception:
                pass
            dt = time.perf_counter() - t0
            sleep_s = max(0.025, 0.06 - dt)
            self._stop_evt.wait(sleep_s)

    def shutdown(self) -> None:
        self._stop_evt.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        with self._lock:
            self.emu.close()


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
            if path in ("/", "/index.html"):
                return self._send_bytes((VIEWER_DIR / "index.html").read_bytes(), "text/html; charset=utf-8")
            if path == "/style.css":
                return self._send_bytes((VIEWER_DIR / "style.css").read_bytes(), "text/css; charset=utf-8")
            if path == "/app.js":
                return self._send_bytes((VIEWER_DIR / "app.js").read_bytes(), "application/javascript; charset=utf-8")
            if path == "/vendor/three.module.js" and THREE_PATH.exists():
                return self._send_bytes(THREE_PATH.read_bytes(), "application/javascript; charset=utf-8")
            if path == "/vendor/three.core.js" and THREE_CORE_PATH.exists():
                return self._send_bytes(THREE_CORE_PATH.read_bytes(), "application/javascript; charset=utf-8")
            if path == "/api/snapshot":
                return self._send_json(runtime.snapshot_payload())
            if path == "/api/events":
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                q = runtime.subscribe()
                try:
                    snap = json.dumps(runtime.snapshot_payload())
                    self.wfile.write(f"event: snapshot\ndata: {snap}\n\n".encode("utf-8"))
                    self.wfile.flush()
                    while True:
                        try:
                            msg = q.get(timeout=5.0)
                            self.wfile.write(msg.encode("utf-8"))
                            self.wfile.flush()
                        except queue.Empty:
                            self.wfile.write(b": keepalive\n\n")
                            self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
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
            except Exception:
                return self._send_json({"error": "Invalid JSON"}, 400)
            if parsed.path == "/api/disturbance":
                rec = runtime.submit_disturbance(body)
                status = 200 if rec.get("status") in ("accepted", "duplicate") else 422
                return self._send_json(rec, status)
            if parsed.path == "/api/control":
                return self._send_json(runtime.apply_control(body))
            self._send_json({"error": "Not found"}, 404)

    return Handler


def main() -> None:
    port = int(os.environ.get("POLLEN_TWIN_PORT", "18455"))
    runtime = TwinRuntime()
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(runtime))
    print(f"Pollen Digital Twin viewer listening on http://127.0.0.1:{port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        runtime.shutdown()


if __name__ == "__main__":
    main()
