"""Isolated observer/v1 presentation bridge and bounded disturbance ingress.

Read-only outward projection (ViewSnapshotV1 / ViewEventV1) stripping raw sensors and
private truth; inward bounded physical DisturbanceRequestV1 queue with nonce replay
protection, conflict serialization, and slow-client disconnect/reconnect resync.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any

from robotics.contracts.validate import validate_observer_message
from robotics.sim.world import WarehouseSim


@dataclass
class _ClientState:
    client_id: str
    last_seq: int = 0
    buffer: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=64))
    disconnected: bool = False
    dropped_poses: int = 0


class ObserverBridge:
    def __init__(self, sim: WarehouseSim, *, history_len: int = 256) -> None:
        self.sim = sim
        self._event_seq = 0
        self._decision_log: deque[dict[str, Any]] = deque(maxlen=history_len)
        self._clients: dict[str, _ClientState] = {}
        self._last_body_push_tick: dict[str, int] = {}
        self._receipts: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _poses(tf: dict[str, Any]) -> tuple[list, list, list]:
        robots = [
            {
                "robot_id": "forklift-1",
                "role": "forklift",
                "pose": [round(x, 3) for x in tf["forklift_pose"]],
            }
        ]
        if tf["cleanup_pose"] is not None:
            robots.append(
                {
                    "robot_id": "cleanup-1",
                    "role": "cleanup",
                    "pose": [round(x, 3) for x in tf["cleanup_pose"]],
                }
            )
        if tf["flagger_pose"] is not None:
            robots.append(
                {
                    "robot_id": "flagger-1",
                    "role": "flagger",
                    "pose": [round(x, 3) for x in tf["flagger_pose"]],
                }
            )
        cartons = []
        if tf["pallet_pos"] is not None:
            cartons.append({"handle": "carton-A12", "pose": [round(x, 3) for x in tf["pallet_pos"]]})
        for index, pose, handle, cargo in tf.get("other_trucks", []):
            robots.append(
                {"robot_id": f"forklift-{index + 1}", "role": "forklift", "pose": [round(x, 3) for x in pose]}
            )
            cartons.append({"handle": handle, "pose": [round(x, 3) for x in cargo]})
        actors = []
        if tf["ped_pos"] is not None:
            actors.append({"handle": "actor-1", "pose": [round(x, 3) for x in tf["ped_pos"]]})
        return robots, cartons, actors

    def make_snapshot(self) -> dict[str, Any]:
        robots, cartons, actors = self._poses(self.sim.truth_frame())
        snap = {
            "version": "v1",
            "type": "ViewSnapshotV1",
            "epoch": self.sim.epoch,
            "tick": self.sim.tick,
            "sim_ns": self.sim.sim_ns,
            "last_event_seq": self._event_seq,
            "robots": robots,
            "cartons": cartons,
            "actors": actors,
            "floor_hazards": self.sim.hazards.to_observer_patches(),
        }
        check = validate_observer_message("ViewSnapshotV1", snap)
        if not check["ok"]:
            raise RuntimeError(f"Invalid ViewSnapshotV1: {check['errors']}")
        return snap

    def publish_event(
        self,
        *,
        robot_id: str = "forklift-1",
        decision_seq: int = 0,
        reason_code: str = "",
        summary: str = "",
        guard_state: str = "clear",
    ) -> dict[str, Any]:
        robots, cartons, actors = self._poses(self.sim.truth_frame())
        self._event_seq += 1
        evt: dict[str, Any] = {
            "version": "v1",
            "type": "ViewEventV1",
            "epoch": self.sim.epoch,
            "event_seq": self._event_seq,
            "sim_ns": self.sim.sim_ns,
            "poses": robots + cartons + actors,
            "floor_hazard_updates": self.sim.hazards.to_observer_patches(),
        }
        if reason_code and summary:
            evt["decision_reason"] = {
                "robot_id": robot_id,
                "decision_seq": decision_seq,
                "reason_code": reason_code,
                "summary": summary[:230],
                "guard_state": guard_state,
            }
            self._decision_log.append(evt)
        check = validate_observer_message("ViewEventV1", evt)
        if not check["ok"]:
            raise RuntimeError(f"Invalid ViewEventV1: {check['errors']}")
        for c in self._clients.values():
            if not c.disconnected:
                if len(c.buffer) == c.buffer.maxlen:
                    c.dropped_poses += 1
                c.buffer.append(evt)
                c.last_seq = self._event_seq
        return evt

    def connect_client(self, client_id: str) -> dict[str, Any]:
        self._clients[client_id] = _ClientState(client_id=client_id, last_seq=self._event_seq)
        return self.make_snapshot()

    def disconnect_client(self, client_id: str) -> None:
        if client_id in self._clients:
            self._clients[client_id].disconnected = True

    def reconnect_client(self, client_id: str, last_seen_seq: int) -> dict[str, Any]:
        """Resynchronize a reconnecting viewer with snapshot + all missed decision events."""
        c = self._clients.setdefault(client_id, _ClientState(client_id=client_id))
        c.disconnected = False
        missed = [e for e in self._decision_log if e["event_seq"] > last_seen_seq]
        c.last_seq = self._event_seq
        return {"snapshot": self.make_snapshot(), "missed_decisions": missed}

    def submit_disturbance(self, req: dict[str, Any]) -> dict[str, Any]:
        """Apply conflict window (250 ms = 50 ticks per body) and nonce dedup before forwarding to sim."""
        check = validate_observer_message("DisturbanceRequestV1", req)
        if not check["ok"]:
            return {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": int(req.get("epoch", self.sim.epoch)) if isinstance(req, dict) else self.sim.epoch,
                "nonce": str(req.get("nonce", "invalid-nonce"))[:128]
                if isinstance(req, dict)
                else "invalid-nonce",
                "status": "rejected",
                "applied_tick": -1,
                "reason": check["errors"][0][:230],
            }
        nonce = req["nonce"]
        if nonce in self._receipts:
            dup = dict(self._receipts[nonce])
            dup["status"] = "duplicate"
            return dup
        handle = req["target_handle"]
        last_tick = self._last_body_push_tick.get(handle, -1000)
        if self.sim.tick - last_tick < 50:
            rec = {
                "version": "v1",
                "type": "DisturbanceReceiptV1",
                "epoch": self.sim.epoch,
                "nonce": nonce,
                "status": "rejected",
                "applied_tick": -1,
                "reason": "Conflict window active for target body (250 ms).",
            }
            self._receipts[nonce] = rec
            return rec
        rec = self.sim.apply_disturbance_request(req)
        if rec["status"] == "accepted":
            self._last_body_push_tick[handle] = self.sim.tick
        self._receipts[nonce] = rec
        return rec
