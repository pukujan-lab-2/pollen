"""Rotate controllers across the same three routes. Never turn travel time into a winner."""

import hashlib
import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from robotics.controller.clearance import NEAR_M
from robotics.controller.planning.predictive import POLICIES
from robotics.viewer.server import CKPT_DIR, TwinRuntime

REPORT = Path(__file__).parent / "reports" / "warehouse-comparison.json"
# Held out from training, distinct from the development shift. Each controller
# gets each truck once. Interacting traffic responds to actual motion.
SEED = 73001
SECONDS = 320


def run(offset):
    assignment = POLICIES[offset:] + POLICIES[:offset]
    runtime = TwinRuntime(auto_start=False, seed=SEED, assignment=assignment)
    events = []
    try:
        if any(
            len(models) != 2
            for models in (
                runtime._predictors,
                runtime._load_models,
                runtime._surround_models,
            )
        ):
            raise RuntimeError(
                "Missing models. Run the driving, load and surround training targets first."
            )
        for _ in range(SECONDS * 20):
            meta = runtime.step_once()["meta"]
            events.extend(runtime.outcomes.new)
        if any(
            not t["ready"] or t["results"]["counts"].get("unavailable")
            for t in meta["trucks"]
        ):
            raise RuntimeError("Predictor unavailable during the trial")
        return {
            "rotation": offset,
            "trucks": [
                {
                    key: t[key]
                    for key in (
                        "id",
                        "controller",
                        "pickup",
                        "drop",
                        "deliveries",
                        "forklift_phase",
                        "forecast_errors",
                        "results",
                    )
                }
                for t in meta["trucks"]
            ],
            "contacts": [
                {
                    k: v
                    for k, v in event.items()
                    if k not in ("samples", "forecast_for_last_scan")
                }
                for event in runtime.failures.events
            ],
            "events": events,
        }
    finally:
        runtime.shutdown()


def aggregate(runs):
    totals = {name: Counter() for name in POLICIES}
    for run in runs:
        for truck in run["trucks"]:
            counts = totals[truck["controller"]]
            counts.update(truck["results"]["counts"])
            counts["deliveries"] += truck["deliveries"]
            counts["open_encounters"] += truck["results"]["pending"]
    return dict(totals)


def main():
    hashes = {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in CKPT_DIR.glob("*.onnx")
    }
    with ProcessPoolExecutor(max_workers=3) as pool:
        rotations = list(pool.map(run, range(3)))
    result = {
        "seed": SEED,
        "seconds_per_rotation": SECONDS,
        "simulation_only": True,
        "near_m": NEAR_M,
        "scope": "Route-balanced, one seed. Traffic responds to motion. Unfinished encounters excluded.",
        "models": hashes,
        "totals": aggregate(rotations),
        "rotations": rotations,
    }
    tmp = REPORT.with_suffix(".tmp")
    tmp.write_text(json.dumps(result, allow_nan=False, indent=2) + "\n")
    tmp.replace(REPORT)
    print(json.dumps(result["totals"], indent=2))


if __name__ == "__main__":
    main()
