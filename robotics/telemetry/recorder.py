"""Off-thread warehouse history. Failed writes stay in a workspace-specific disk outbox."""
from __future__ import annotations

import gzip
import json
import logging
import os
import queue
import threading
import time
import uuid
from pathlib import Path

from .events import compact, prediction_fields, row
from .octo import Octo

log = logging.getLogger(__name__)
OUTBOX = Path(__file__).resolve().parents[1] / "artifacts" / "outbox"


def drive_row(run, seed, driver, samples, feedback, command, planning, deliveries, *, load_match=None):
    """Take immutable packet references, never simulation handles. Packets are replaced each tick."""
    ns = feedback["sim_ns"]
    lidar = next((s for s in samples if s["stream"] == "lidar_16"), None)
    scan = lidar["payload"] if lidar and lidar["valid"] and lidar["availability_ns"] == ns else {}
    proposal = driver.proposal or {}
    fields = {}
    detail = {"action": command, "feedback": feedback, "proposal_seq": driver.seq,
              "selection": driver.policy.last, "load_history": list(driver.policy.history)}
    if planning:
        if load_match:
            detail["load_match"] = load_match
        # Synthetic noise draws are diagnostics, not sensor observations.
        streams = {}
        for sample in samples:
            streams[sample["stream"]] = {
                "seq": sample["sequence"], "capture_ns": sample["capture_end_ns"],
                "valid": sample["valid"], "available_ns": sample["availability_ns"],
                "data": {k: v for k, v in sample["payload"].items() if k != "noise_samples_raw"},
            }
        detail.update(streams=streams, inputs=driver.fusion.history[-1][1].tolist(),
                      proposal=proposal, deliveries=deliveries, job=driver.planner.index,
                      detours=driver.planner.search.count, carrying=driver.truck.carrying)
        fields = prediction_fields(ns, driver.forecasts)
        scan = driver.trace.samples[-1]
    else:
        # Keep the safety loop at its own rate without duplicating full planning frames.
        detail = {"action_seq": command["sequence"], "proposal_seq": driver.seq, "policy": driver.policy.name,
                  "reason": command["reason_code"], "fork_height_m": feedback["fork_height_m"],
                  "lift_rate_mps": command.get("lift_rate_mps"), "clamp": command.get("clamp_target")}
    detail["surround"] = driver.guard.sweep.last
    return row(run, seed, "decision" if planning else "guard", ns, driver.truck.index + 1,
               front_m=scan.get("front_m" if planning else "min_front_m"),
               rear_m=scan.get("rear_m" if planning else "min_rear_m"),
               speed_mps=feedback["wheel_speed_mps"], requested_mps=proposal.get("speed_mps"),
               command_mps=command["speed_mps"], brake=command["brake_demand"],
               steering_rad=command["steering_rad"], guard=command["hold_state"],
               phase=driver.planner.phase, detail=detail, **fields)


def scene_row(run, seed, payload, source="viewer"):
    """Observer-only ground truth stays separate from model inputs."""
    evt, meta = payload["observer"], payload["meta"]
    keys = ("workers", "extra_actors", "parcels", "light_level", "smoke_density", "rack_offset",
            "rack", "falling", "ball_q", "cart_yaw", "kick", "incidents", "floor_pickups",
            "flagger_beacon", "barrier_m", "cleanup_sweeping", "fleet_deliveries")
    detail = {key: meta[key] for key in keys}
    detail["observer"] = evt
    detail["cargo"] = [t["cargo_q"] for t in meta["trucks"]]
    return row(run, seed, "scene", evt["sim_ns"], source=source, detail=detail)


class Recorder:
    def __init__(self, db, directory=OUTBOX, *, flush_seconds=2, batch_bytes=380_000):
        self.db = db
        self.directory = Path(directory) / db.workspace
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.flush_seconds, self.batch_bytes = flush_seconds, batch_bytes
        self.inbox = queue.Queue(maxsize=4096)
        self.done = threading.Event()
        self.wake = threading.Event()
        self.written = self.dropped = 0
        self.pending = sum(1 for _ in self.directory.glob("*.json.gz"))
        self.last_error = None
        self.writer = threading.Thread(target=self._journal, name="pollen-journal", daemon=True)
        self.sender = threading.Thread(target=self._upload, name="pollen-octo", daemon=True)
        self.writer.start()
        self.sender.start()

    def put(self, event):
        try:
            self.inbox.put_nowait(event)
        except queue.Full:
            self.dropped += 1
            if self.dropped == 1:
                log.error("Recording buffer full. Some observations are missing.")

    def status(self):
        return {"acknowledged": self.written, "dropped": self.dropped, "error": self.last_error,
                "buffered": self.inbox.qsize(), "pending_batches": self.pending}

    def _save(self, lines):
        file = self.directory / f"{time.time_ns()}-{uuid.uuid4().hex}.json.gz"
        tmp = file.with_suffix(".part")
        with tmp.open("xb") as out:
            out.write(gzip.compress(("[" + ",".join(lines) + "]").encode(), compresslevel=2))
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(file)
        self.wake.set()

    def _journal(self):
        lines, size = [], 0
        deadline = time.monotonic() + self.flush_seconds
        while True:
            stop = False
            try:
                event = self.inbox.get(timeout=max(0, deadline - time.monotonic()))
                if event is None:
                    stop = True
                else:
                    try:
                        line = compact({**event, "detail": compact(event["detail"])})
                        lines.append(line)
                        size += len(line)
                    except (TypeError, ValueError):
                        self.dropped += 1
                        log.error("Invalid telemetry row, skipped")
            except queue.Empty:
                pass
            if stop or time.monotonic() >= deadline or size >= self.batch_bytes:
                if lines:
                    try:
                        self._save(lines)
                    except OSError:
                        self.dropped += len(lines)
                        log.error("Cannot persist telemetry batch")
                    lines, size = [], 0
                deadline = time.monotonic() + self.flush_seconds
            if stop:
                self.done.set()
                self.wake.set()
                return

    def _upload(self):
        delay = 1
        while True:
            self.wake.clear()
            batch = None
            try:
                # Read the stop flag before scanning. Otherwise the writer's last
                # rename could race with an empty scan and be missed on shutdown.
                finished = self.done.is_set()
                files = list(self.directory.glob("*.json.gz"))
                self.pending = len(files)
                batch = min(files, default=None)
                if batch is None:
                    if finished:
                        return
                    self.wake.wait(timeout=2)
                    continue
                data = gzip.decompress(batch.read_bytes()).decode()
                self.db.insert(data)
                self.written += len(json.loads(data))
                batch.unlink(missing_ok=True)
                self.last_error, delay = None, 1
            except FileNotFoundError:
                # A concurrent recorder may have acknowledged the same batch.
                if batch is not None and not batch.exists():
                    continue
                self.last_error = "Missing configuration"
                if self.done.wait(15):
                    return
            except Exception as exc:
                # Never log HTTP bodies or authentication headers.
                self.last_error = type(exc).__name__
                log.warning("Octo upload deferred (%s). Retaining local batch.", self.last_error)
                if self.done.wait(delay):
                    return
                delay = min(60, delay * 2)

    def close(self):
        self.inbox.put(None)
        self.writer.join()
        self.sender.join(timeout=20)


def configured_recorder():
    if os.getenv("POLLEN_RECORD", "1") == "0":
        return None
    try:
        db = Octo.configured()
        return Recorder(db) if db else None
    except (OSError, ValueError):
        log.error("Pollen recording unavailable. Check the local Octo configuration.")
        return None
