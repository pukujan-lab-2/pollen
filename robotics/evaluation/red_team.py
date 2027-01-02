"""Repeatable, offline checks of the continuous hall. Never connects to a live viewer."""

from __future__ import annotations

import argparse
import json
import time
from collections import Counter
from functools import wraps
from pathlib import Path

import numpy as np

from robotics.viewer.server import TwinRuntime


def compare_cpu(seed, seconds):
    """Alternate execution order, holding the traffic, scan rate and ONNX weights fixed."""
    previous = TwinRuntime(auto_start=False, seed=seed)
    current = TwinRuntime(auto_start=False, seed=seed)
    try:
        # Recreate the old path which packed 2-degree waypoints at every guard tick.
        for driver in previous.drivers:
            sample = driver.emu.sample_all
            driver.emu.sample_all = lambda *, planner_scan, fn=sample: fn(planner_scan=True)
        costs = Counter()
        runs = [(previous, "before"), (current, "after")]
        for step in range(seconds * 20):
            results = []
            for rt, label in runs:
                start = time.thread_time_ns()
                frame = rt.step_once()
                costs[label] += time.thread_time_ns() - start
                results.append((frame, rt.sim._active_actuation.copy()))
            if results[0] != results[1] or not np.array_equal(previous.sim.data.qpos, current.sim.data.qpos):
                raise AssertionError(f"Runs diverged at observer frame {step}")
            runs.reverse()
        return {
            "seed": seed,
            "seconds": seconds,
            "matched_frames": seconds * 20,
            "before_cpu_s": round(costs["before"] * 1e-9, 4),
            "after_cpu_s": round(costs["after"] * 1e-9, 4),
            "reduction_pct": round(100 * (1 - costs["after"] / costs["before"]), 2),
        }
    finally:
        previous.shutdown()
        current.shutdown()


def profile(owner, method, label, costs, calls):
    original = getattr(owner, method)

    @wraps(original)
    def timed(*args, **kwargs):
        start = time.thread_time_ns()
        value = original(*args, **kwargs)
        costs[label] += time.thread_time_ns() - start
        calls[label] += 1
        return value

    setattr(owner, method, timed)


def replay(seed, seconds):
    rt = TwinRuntime(auto_start=False, seed=seed)
    try:
        if not rt._predictors:
            raise RuntimeError("The local ONNX checkpoints are required to score the models.")
        timings, calls = Counter(), Counter()
        for d in rt.drivers:
            profile(d.emu, "cast_lidar_16", "lidar", timings, calls)
            profile(d.guard, "step", "guard", timings, calls)
        for model in rt._predictors.values():
            profile(model, "predict_clearance_m", "forecast", timings, calls)
        profile(rt.sim, "step", "physics", timings, calls)
        profile(rt.failures, "observe", "contacts", timings, calls)
        profile(rt.shift, "tick", "traffic", timings, calls)
        rows = []
        start = time.thread_time_ns()
        for tick in range(seconds * 20):
            rt.step_once()
            if tick % 2:
                continue
            for d in rt.drivers:
                trace = d.trace
                origin, target = trace.matched, trace.samples[-1]
                if not origin or target["front_m"] is None or origin["front_m"] is None:
                    continue
                if len(origin["forecast_front_1s_m"]) != 2:
                    raise RuntimeError("Both predictors must be available for the paired comparison.")
                rows.append(
                    {
                        "seed": seed,
                        "truck": d.truck.index + 1,
                        "sim_ns": target["sim_ns"],
                        "speed": origin["speed_mps"],
                        "actual": target["front_m"],
                        "last": origin["front_m"],
                        **origin["forecast_front_1s_m"],
                    }
                )
        elapsed = time.thread_time_ns() - start
        return rows, {
            "seed": seed,
            "seconds": seconds,
            "deliveries": rt.shift.counts,
            "contacts": rt.failures.count,
            "cpu_s": round(elapsed * 1e-9, 3),
            "cpu_percent": {k: round(100 * v / elapsed, 2) for k, v in timings.items()},
            "calls": dict(calls),
            "scores": scores(rows),
        }
    finally:
        rt.shutdown()


def scores(rows):
    if not rows:
        return {}
    actual = np.array([r["actual"] for r in rows])
    # HallPlanner uses 2.23 m to yield on the front reading. Here it only
    # partitions forecasts, never actual guard decisions or contact labels.
    near = actual < 2.23
    output = {"n": len(rows), "near": int(near.sum())}
    for name in ("last", "JEPA Dots 2", "H-JEPA"):
        estimates = np.array([r[name] for r in rows])
        error = np.abs(estimates - actual)
        output[name] = {
            "mae_m": round(float(error.mean()), 3),
            "p95_m": round(float(np.percentile(error, 95)), 3),
            "missed_near": int(np.sum(near & (estimates >= 2.23))),
            "false_near": int(np.sum(~near & (estimates < 2.23))),
        }
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seeds", nargs="+", type=int, default=[55, 89, 289])
    parser.add_argument("--seconds", type=int, default=120)
    parser.add_argument("--compare-cpu", action="store_true", help="Pair the old and new scan paths")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    if args.compare_cpu:
        reports = [compare_cpu(seed, args.seconds) for seed in args.seeds]
        (args.out / "cpu.json").write_text(json.dumps(reports, indent=2) + "\n")
        print(json.dumps(reports))
        return
    all_rows, shifts = [], []
    for seed in args.seeds:
        rows, result = replay(seed, args.seconds)
        all_rows.extend(rows)
        shifts.append(result)
        (args.out / f"seed-{seed}.json").write_text(json.dumps({"shift": result, "rows": rows}))
        print(json.dumps(result), flush=True)
    summary = {
        "shifts": shifts,
        "pooled": scores(all_rows),
        "moving_forward": scores([r for r in all_rows if r["speed"] > 0.1]),
        "reversing": scores([r for r in all_rows if r["speed"] < -0.1]),
    }
    (args.out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary["pooled"]), flush=True)


if __name__ == "__main__":
    main()
