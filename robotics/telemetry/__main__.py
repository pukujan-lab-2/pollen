"""Tools for Pollen's workspace. No raw keys in process arguments or responses."""
from __future__ import annotations

import argparse
import json
import sys
import uuid
from pathlib import Path
from urllib.request import urlopen

from .events import contact_rows, encode, evaluation, prediction_fields, row
from .octo import Octo
from .recorder import Recorder, scene_row

ROOT = Path(__file__).resolve().parents[1]


def backfill(db):
    # Import known Pollen results, never arbitrary files that end up in the directory.
    reports = ROOT / "evaluation" / "reports"
    for name in ("m5-training-report", "m5-rtx4060-report", "m6-rtx4060-comparison",
                 "m6-sealed-comparison", "m7-concurrency-report", "rgb-camera-bench",
                 "completion-report", "hall-red-team", "load-dynamics", "surround-dynamics", "warehouse-comparison"):
        path = reports / f"{name}.json"
        if path.is_file():
            db.insert(encode([evaluation(path)]))
    contacts = {}
    summary = reports / "hall-contacts.json"
    if summary.exists():
        for event in json.loads(summary.read_text())["events"]:
            contacts[event["run"], event["id"]] = event
    for file in (ROOT / "artifacts" / "failures").glob("*.jsonl"):
        with file.open() as stream:
            for line in stream:
                if not line.endswith("\n"):  # the active simulator may still be writing
                    continue
                event = json.loads(line)
                if event["run"] == file.stem:
                    contacts[event["run"], event["id"]] = event
    rows = []
    for event in contacts.values():
        rows.extend(contact_rows(event, historical=True))
        if len(rows) >= 250:
            db.insert(encode(rows))
            rows = []
    if rows:
        db.insert(encode(rows))


def observer_rows(run, seed, frame, last_ns):
    """Earlier viewers expose scans and forecasts, but no per-tick guard command stream."""
    for index, (truck, scan) in enumerate(zip(frame["meta"]["trucks"], frame["meta"]["readings"]), 1):
        if not scan:
            continue
        ns = scan["ms"] * 1_000_000
        if last_ns.get(index, -1) >= ns:
            continue
        last_ns[index] = ns
        yield row(run, seed, "observation", ns, index, source="legacy_viewer",
                  front_m=scan["front"], rear_m=truck["rear_m"], speed_mps=truck["speed_mps"],
                  steering_rad=truck["steer"], guard=truck["guard"], phase=truck["forklift_phase"],
                  detail={"polar_m": scan["polar_m"], "state_at_ns": frame["observer"]["sim_ns"],
                          "fork_height": truck["fork_height"], "cargo": truck["cargo"],
                          "carrying": truck["forklift_carrying"], "deliveries": truck["deliveries"],
                          "reason": truck["reason"], "scan_code": truck["scan_code"],
                          "brightness": truck["brightness"], "ultrasound_m": truck["ultrasound_m"]},
                  **prediction_fields(ns, truck["forecasts"]))


def attach(db, port):
    """Read one running pre-recorder shift until the viewer exits. Never control or restart it."""
    base = f"http://127.0.0.1:{port}/api/"

    def failures():
        with urlopen(base + "failures", timeout=10) as response:
            return json.load(response)

    info = failures()
    run, seed, count = info["run"], info["seed"], info["count"]
    last_ns = {}
    attached = False
    with urlopen(base + "events", timeout=20) as events:
        recorder = Recorder(db)
        try:
            for line in events:
                if not line.startswith(b"data: "):
                    continue
                payload = json.loads(line[6:])
                ns = payload["observer"]["sim_ns"]
                if not attached:
                    if payload.get("recording") is not None or failures()["run"] != run:
                        raise RuntimeError("Viewer changed or already records its own data")
                    recorder.put(row(run, seed, "attach", ns, source="legacy_viewer",
                                     detail={"policy": payload["meta"]["policy"], "layout": payload["layout"]}))
                    for event in info["events"]:
                        for item in contact_rows(event, historical=True):
                            recorder.put(item)
                    attached = True
                for event in observer_rows(run, seed, payload, last_ns):
                    recorder.put(event)
                if payload["observer"]["type"] == "ViewEventV1" and ns % 100_000_000 == 0:
                    recorder.put(scene_row(run, seed, payload, source="legacy_viewer"))
                if payload["meta"]["failures"]["count"] > count:
                    current = failures()
                    if current["run"] != run:
                        break
                    for event in current["events"]:
                        if event["id"] > count:
                            for item in contact_rows(event, historical=True):
                                recorder.put(item)
                    count = current["count"]
        finally:
            recorder.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("setup", "status", "backfill", "note", "flush", "attach"))
    parser.add_argument("--port", type=int, default=18455)
    parser.add_argument("--run", default=None)
    args = parser.parse_args()
    db = Octo.configured()
    if not db:
        parser.error("Pollen workspace not configured")
    if args.action == "setup":
        db.setup()
    elif args.action == "backfill":
        backfill(db)
    elif args.action == "note":
        note = sys.stdin.read().strip()
        if not note:
            parser.error("Expected an experiment note on stdin")
        db.insert(encode([row(args.run or "project", None, "note", 0, source="pollen",
                              seq=uuid.uuid4().int >> 66, detail={"text": note})]))
    elif args.action == "flush":
        recorder = Recorder(db)
        recorder.close()
        if any(recorder.directory.glob("*.json.gz")):
            raise SystemExit("Some batches are still pending")
    elif args.action == "attach":
        attach(db, args.port)
        return
    print(json.dumps(db.query("""
        SELECT source, kind, count(*) AS rows, count(distinct run_id) AS runs
        FROM public.pollen_events GROUP BY source, kind ORDER BY kind, source
    """), indent=2))


if __name__ == "__main__":
    main()
