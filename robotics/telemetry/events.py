"""Rows shared by the realtime recorder and the import of pre-recorder contact clips."""
from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime

SECOND = 1_000_000_000


def compact(obj):
    return json.dumps(obj, allow_nan=False, separators=(",", ":"))


def row(run, seed, kind, sim_ns, truck=0, *, source="viewer", seq=0, detail=None, **fields):
    return {
        "run_id": run, "seed": seed, "kind": kind, "truck": truck, "sim_ns": sim_ns, "seq": seq,
        "recorded_at": datetime.now(UTC).isoformat(), "source": source,
        "detail": detail or {}, **fields,
    }


def encode(records):
    return compact([{**r, "detail": compact(r["detail"])} for r in records])


def prediction_fields(ns, forecasts):
    if not forecasts:
        return {}
    return {"target_ns": ns + SECOND, "h_jepa_m": forecasts.get("H-JEPA"),
            "dots2_m": forecasts.get("JEPA Dots 2")}


def contact_rows(event, *, historical=False):
    run, seed, truck = event["run"], event["seed"], event["truck"]
    source = "contact_log" if historical else "viewer"
    yield row(run, seed, "contact", event["sim_ns"], truck, seq=event["id"], source=source,
              brake=event["brake_demand"], command_mps=event["command_mps"], guard=event["guard"],
              phase=event["phase"], detail={k: v for k, v in event.items() if k != "samples"})
    if historical:
        for sample in event["samples"]:
            ns = sample["sim_ns"]
            yield row(run, seed, "clip", ns, truck, source=source,
                      front_m=sample["front_m"], rear_m=sample["rear_m"],
                      speed_mps=sample["speed_mps"], command_mps=sample["command_mps"],
                      steering_rad=sample["steering_rad"], brake=sample["brake_demand"],
                      detail={"reason": sample["reason"]},
                      **prediction_fields(ns, sample["forecast_front_1s_m"]))


def evaluation(path):
    data = path.read_bytes()
    return row("report-" + hashlib.sha256(data).hexdigest(), None, "evaluation", 0,
               source=path.name, detail=json.loads(data))
