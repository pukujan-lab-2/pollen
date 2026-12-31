"""Milestone M6: Paired closed-loop comparison on sealed first-aisle families.

Compares the qualified sensor-only kinematic baseline against the exported JEPA Dots 2
ONNX predictor behind the EXACT same candidate menu, cost weights, and independent guard.
Computes paired bootstrap 95% confidence intervals (10,000 draws) and applies the
predeclared promotion rule honestly.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from robotics.controller.prediction.onnx_predictor import OnnxClearancePredictor
from robotics.evaluation.runner import run_episode
from robotics.sim.models import SceneConfig


def paired_bootstrap_ci(diffs: np.ndarray, *, n_draws: int = 10_000, seed: int = 42) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    if diffs.size == 0:
        return 0.0, 0.0
    means = np.empty(n_draws, dtype=np.float64)
    n = diffs.size
    for i in range(n_draws):
        idx = rng.integers(0, n, size=n)
        means[i] = float(np.mean(diffs[idx]))
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def run_sealed_comparison(
    *,
    onnx_path: Path | None = None,
    report_path: Path | None = None,
) -> dict[str, Any]:
    root = Path(__file__).resolve().parents[1]
    model_path = onnx_path or (root / "artifacts" / "checkpoints" / "jepa_dots2_dyn.onnx")
    out_path = report_path or (root / "evaluation" / "reports" / "m6-sealed-comparison.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    predictor = OnnxClearancePredictor(model_path) if model_path.exists() else None

    sealed_cases: list[tuple[str, int, SceneConfig, float, bool]] = [
        ("S1_nom_dry", 501, SceneConfig(include_ball=False, floor_friction=0.70), 40.0, False),
        ("S2_nom_slick", 502, SceneConfig(include_ball=False, include_slick_patch=True, slick_patch_friction=0.35), 40.0, False),
        ("S3_nom_dim", 503, SceneConfig(include_ball=False, light_level=0.55), 40.0, False),
        ("S4_ped_adult", 504, SceneConfig(include_ball=False, include_pedestrian=True, pedestrian_profile="adult"), 48.0, True),
        ("S5_ped_runner", 505, SceneConfig(include_ball=False, include_pedestrian=True, pedestrian_profile="runner"), 48.0, True),
        ("S6_ped_child", 506, SceneConfig(include_ball=False, include_pedestrian=True, pedestrian_profile="child"), 48.0, True),
        ("S7_low_box", 507, SceneConfig(include_ball=False, include_unknown_low_box=True, unknown_box_pos=(9.5, 0.0)), 25.0, False),
        ("S8_blocked", 508, SceneConfig(include_ball=False, include_pickup_blockage=True), 15.0, False),
    ]

    def _ped_sched(sim_s: float, tf: dict[str, Any]) -> dict[str, tuple[float, float]]:
        fx = tf["forklift_pose"][0]
        ped_y = tf["ped_pos"][1] if tf["ped_pos"] else -2.5
        if fx >= 7.8 or ped_y > -2.4:
            if ped_y < -0.1:
                return {"ped_1": (0.0, 1.2)}
            if sim_s < 18.0:
                return {"ped_1": (0.0, 0.0)}
            return {"ped_1": (0.0, 1.2)}
        return {"ped_1": (0.0, 0.0)}

    rows = []
    time_diffs = []
    for name, seed, cfg, max_s, has_ped in sealed_cases:
        sched = _ped_sched if has_ped else None
        base_j = run_episode(case_name=name, seed=seed, scene_cfg=cfg, max_sim_s=max_s, policy_name="kinematic", ped_schedule=sched)
        if predictor is not None:
            jepa_j = run_episode(
                case_name=name,
                seed=seed,
                scene_cfg=cfg,
                max_sim_s=max_s,
                policy_name="jepa_dots2_onnx",
                predictor_fn=predictor.predict_clearance_m,
                ped_schedule=sched,
            )
            diff_s = float(base_j.summary["charged_time_s"] - jepa_j.summary["charged_time_s"])
            time_diffs.append(diff_s)
            rows.append({"case": name, "kinematic": base_j.summary, "jepa_dots2_onnx": jepa_j.summary, "time_saving_s": round(diff_s, 3)})
        else:
            rows.append({"case": name, "kinematic": base_j.summary, "jepa_dots2_onnx": None, "time_saving_s": None})

    diffs_arr = np.array(time_diffs, dtype=np.float64)
    ci_lo, ci_hi = paired_bootstrap_ci(diffs_arr)
    mean_base_t = float(np.mean([r["kinematic"]["charged_time_s"] for r in rows]))
    mean_jepa_t = float(np.mean([r["jepa_dots2_onnx"]["charged_time_s"] for r in rows if r["jepa_dots2_onnx"]])) if predictor else None
    base_contacts = sum(r["kinematic"]["ped_contacts"] for r in rows)
    jepa_contacts = sum(r["jepa_dots2_onnx"]["ped_contacts"] for r in rows if r["jepa_dots2_onnx"]) if predictor else None

    # Predeclared promotion rule: zero contact increase AND >= 5% mean time saving with CI > 0
    promoted = False
    reason = "No ONNX model provided."
    if predictor is not None and mean_jepa_t is not None:
        pct_saving = (mean_base_t - mean_jepa_t) / max(mean_base_t, 1e-6)
        if jepa_contacts > base_contacts:
            reason = f"Rejected: contact count regressed ({jepa_contacts} vs {base_contacts}). Keep kinematic reference."
        elif pct_saving < 0.05 or ci_lo <= 0.0:
            reason = (
                f"Inconclusive/held in shadow mode: mean time saving {pct_saving*100:.2f}% "
                f"(95% CI [{ci_lo:.2f}s, {ci_hi:.2f}s]) did not beat predeclared 5% threshold with CI > 0. "
                "Keep kinematic reference in control."
            )
        else:
            promoted = True
            reason = f"Promoted: {pct_saving*100:.2f}% faster with 95% CI [{ci_lo:.2f}s, {ci_hi:.2f}s] and zero safety regressions."

    report = {
        "rows": rows,
        "summary": {
            "kinematic_mean_charged_s": round(mean_base_t, 3),
            "jepa_mean_charged_s": round(mean_jepa_t, 3) if mean_jepa_t is not None else None,
            "mean_time_saving_s": round(float(diffs_arr.mean()), 3) if diffs_arr.size else None,
            "bootstrap_95_ci_s": [round(ci_lo, 3), round(ci_hi, 3)],
            "kinematic_ped_contacts": base_contacts,
            "jepa_ped_contacts": jepa_contacts,
            "promoted": promoted,
            "decision": reason,
        },
    }
    out_path.write_text(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    print(json.dumps(run_sealed_comparison()["summary"], indent=2))
