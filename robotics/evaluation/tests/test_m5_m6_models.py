"""Milestone M5 & M6 automated gate tests: G9 task-swap invariance, action sensitivity, ONNX parity, H-JEPA warehouse60 smoke run, and real offscreen RGB camera timing."""

from __future__ import annotations

import json
from pathlib import Path
import time

import numpy as np

from robotics.controller.prediction.onnx_predictor import OnnxClearancePredictor
from robotics.evaluation.runner import run_episode
from robotics.sim.models import SceneConfig
from robotics.sim.sensors import SensorEmulator
from robotics.sim.world import WarehouseSim

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / "evaluation" / "reports"
CKPTS = ROOT / "artifacts" / "checkpoints"


def test_m5_report_g9_invariance_action_sensitivity_and_onnx_parity() -> None:
    report_path = REPORTS / "m5-training-report.json"
    assert report_path.exists(), "Run make -C robotics m5 first"
    rep = json.loads(report_path.read_text())

    # G9 Dots 2 separation: task swap leaves z_dyn invariant (< 1e-6) while shifting z_task
    assert rep["summary"]["dots2_max_g9_swap_diff"] < 1e-6, rep["summary"]
    mean_task_shift = float(np.mean([r["g9_ztask_swap_shift"] for r in rep["jepa_dots2_seeds"]]))
    assert mean_task_shift > 0.05, f"Expected z_task shift on task swap, got {mean_task_shift}"

    # Non-collapsed latent rank
    for r in rep["jepa_dots2_seeds"]:
        assert r["latent_effective_rank"] > 3.0, r

    # Action sensitivity: shuffling actions worsens displacement MAE
    assert rep["summary"]["dots2_mean_shuffled_disp_mae_m"] > rep["summary"]["dots2_mean_disp_mae_m"], rep["summary"]

    # Both ONNX exports pass FP32 parity
    assert rep["jepa_dots2_onnx"]["parity_ok"] is True, rep["jepa_dots2_onnx"]
    assert rep["h_jepa_onnx"]["parity_ok"] is True, rep["h_jepa_onnx"]


def test_m6_sealed_comparison_report_exists_and_is_well_formed() -> None:
    comp_path = REPORTS / "m6-sealed-comparison.json"
    assert comp_path.exists(), "Run make -C robotics m6 first"
    comp = json.loads(comp_path.read_text())
    assert len(comp["rows"]) >= 8
    assert "bootstrap_95_ci_s" in comp["summary"]
    assert isinstance(comp["summary"]["promoted"], bool)


def test_m6_h_jepa_onnx_warehouse60_closed_loop_smoke() -> None:
    onnx_path = CKPTS / "h_jepa_dyn.onnx"
    assert onnx_path.exists(), "Run make -C robotics m5 first"
    pred = OnnxClearancePredictor(onnx_path)
    j = run_episode(
        case_name="HJEPA_warehouse60_smoke",
        seed=601,
        scene_cfg=SceneConfig(mode="warehouse60", include_ball=False, include_extra_traffic=True),
        max_sim_s=10.0,
        policy_name="h_jepa_onnx",
        predictor_fn=pred.predict_clearance_m,
    )
    assert j.summary["ped_contacts"] == 0
    assert j.summary["planner_p99_ms"] < 60.0, j.summary


def test_real_offscreen_4camera_rgb_render_smoke() -> None:
    sim = WarehouseSim(SceneConfig(include_ball=False))
    emu = SensorEmulator(sim, seed=909, enable_rgb_render=True)
    try:
        # Warm up renderer once, then time steady-state 4-camera capture
        emu.sample_all()
        t0 = time.perf_counter()
        samples, _ = emu.sample_all()
        render_ms = (time.perf_counter() - t0) * 1000.0
        cam_pkt = next(s for s in samples if s["stream"] == "cameras_surround")
        assert cam_pkt["payload"]["views"] == 4
        assert cam_pkt["payload"]["width"] == 160
        assert cam_pkt["payload"]["height"] == 120
        assert cam_pkt["payload"]["mean_luma"] > 5.0
        assert all(np.isfinite(x) for x in cam_pkt["payload"]["views_luma"])
        REPORTS.mkdir(parents=True, exist_ok=True)
        (REPORTS / "rgb-camera-bench.json").write_text(
            json.dumps(
                {
                    "views": 4,
                    "resolution": "160x120",
                    "steady_4cam_plus_sensors_ms": round(render_ms, 2),
                    "mean_luma": cam_pkt["payload"]["mean_luma"],
                    "views_luma": cam_pkt["payload"]["views_luma"],
                },
                indent=2,
            )
        )
    finally:
        emu.close()
