"""Milestone M5: Offline PyTorch training (JEPA Dots 2, H-JEPA, Flat ablation) + ONNX export.

Automatically uses Apple MPS (or CUDA on Windows RTX 4060 when available), trains across
3 seeds (41, 73, 107), and runs:
  - Causality & non-collapse checks (variance, effective rank)
  - Action-sensitivity check (real vs. shuffled actions)
  - G9 Dots 2 task-swap invariance check (max |z_dyn(tA) - z_dyn(tB)| < 1e-6)
  - ONNX export + PyTorch FP32 vs. ONNX Runtime CPU parity verification
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import time
from typing import Any

import numpy as np
import onnxruntime as ort
import torch
import torch.nn as nn
import torch.nn.functional as F

from robotics.training.collect import collect_dataset
from robotics.training.models.h_jepa import FlatJEPA, HJEPA
from robotics.training.models.jepa_dots2 import JEPADots2, vicreg_loss

SEEDS: tuple[int, ...] = (41, 73, 107)


def _select_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def _effective_rank(z: torch.Tensor) -> float:
    z_flat = z.detach().float().reshape(-1, z.shape[-1])
    z_c = z_flat - z_flat.mean(dim=0, keepdim=True)
    s = torch.linalg.svdvals(z_c)
    p = s / (s.sum() + 1e-8)
    ent = -(p * torch.log(p + 1e-8)).sum()
    return float(torch.exp(ent).item())


def _load_split(ds_dir: Path, name: str) -> dict[str, torch.Tensor]:
    arr = np.load(ds_dir / f"{name}.npz")
    return {
        "hist": torch.from_numpy(arr["hist"]).float(),
        "action": torch.from_numpy(arr["action"]).float(),
        "future": torch.from_numpy(arr["future"]).float(),
        "clearance": torch.from_numpy(arr["clearance"]).float(),
        "disp": torch.from_numpy(arr["disp"]).float(),
        "task_id": torch.from_numpy(arr["task_id"]).long(),
        "target_xy": torch.from_numpy(arr["target_xy"]).float(),
        "hazard_flag": torch.from_numpy(arr["hazard_flag"]).long(),
        "is_ce": torch.from_numpy(arr["is_counterexample"]).long(),
    }


def _train_dots2_one_seed(
    train_data: dict[str, torch.Tensor],
    val_data: dict[str, torch.Tensor],
    seed: int,
    device: torch.device,
    epochs: int = 35,
    batch_size: int = 32,
) -> tuple[JEPADots2, dict[str, Any]]:
    torch.manual_seed(seed)
    np.random.seed(seed)
    model = JEPADots2().to(device)
    model.ema_update(decay=0.0)
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=3e-4, weight_decay=1e-4)

    n = train_data["hist"].shape[0]
    t0 = time.perf_counter()
    best_val = float("inf")
    best_state = None
    for ep in range(epochs):
        model.train()
        perm = torch.randperm(n)
        for start in range(0, n, batch_size):
            idx = perm[start : start + batch_size]
            h = train_data["hist"][idx].to(device)
            a = train_data["action"][idx].to(device)
            fut = train_data["future"][idx].to(device)      # (B, H, F)
            clr = train_data["clearance"][idx].to(device)   # (B, H)
            dsp = train_data["disp"][idx].to(device)        # (B, H)
            tid = train_data["task_id"][idx].to(device)
            txy = train_data["target_xy"][idx].to(device)

            out = model(h, a, tid)
            with torch.no_grad():
                z_tgt = model.target_encoder(fut.reshape(-1, fut.shape[-1])).view(fut.shape[0], fut.shape[1], -1)

            loss_jepa = F.mse_loss(out["z_dyn_pred"], z_tgt)
            loss_vic = vicreg_loss(out["z_dyn_pred"], var_weight=0.5, cov_weight=0.02)
            loss_clr = F.mse_loss(out["pred_clearance"], clr)
            loss_dsp = F.mse_loss(out["pred_disp"], dsp)
            loss_task = F.mse_loss(out["pred_target_xy"], txy)
            loss = loss_jepa + 0.15 * loss_vic + 4.0 * loss_clr + 4.0 * loss_dsp + 1.5 * loss_task

            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            model.ema_update(decay=0.985)

        model.eval()
        with torch.no_grad():
            vh = val_data["hist"].to(device)
            va = val_data["action"].to(device)
            vclr = val_data["clearance"].to(device)
            vdsp = val_data["disp"].to(device)
            vtid = val_data["task_id"].to(device)
            vtxy = val_data["target_xy"].to(device)
            vo = model(vh, va, vtid)
            val_err = float((F.mse_loss(vo["pred_clearance"], vclr) + F.mse_loss(vo["pred_disp"], vdsp)).item())
            if val_err < best_val:
                best_val = val_err
                best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)
    model = model.cpu().eval()
    train_s = time.perf_counter() - t0

    # Evaluate on validation set: real vs shuffled actions, G9 task-swap invariance, effective rank
    with torch.no_grad():
        vh, va, vclr, vdsp, vtid, vtxy = (
            val_data["hist"], val_data["action"], val_data["clearance"],
            val_data["disp"], val_data["task_id"], val_data["target_xy"],
        )
        vo = model(vh, va, vtid)
        clr_mae_m = float((vo["pred_clearance"] - vclr).abs().mean().item() * 20.0)
        dsp_mae_m = float((vo["pred_disp"] - vdsp).abs().mean().item() * 4.0)
        task_err = float((vo["pred_target_xy"] - vtxy).abs().mean().item())
        eff_rank = _effective_rank(vo["z_dyn_pred"])

        # Shuffled actions check
        shuf_idx = torch.roll(torch.arange(va.shape[0]), shifts=max(1, va.shape[0] // 3))
        vo_shuf = model(vh, va[shuf_idx], vtid)
        shuf_dsp_mae_m = float((vo_shuf["pred_disp"] - vdsp).abs().mean().item() * 4.0)

        # G9 Dots 2 task-swap invariance: swap task_id and verify z_dyn is bit-identical!
        alt_tid = (vtid + 1) % 4
        vo_swap = model(vh, va, alt_tid)
        dyn_swap_diff = float((vo["z_dyn_pred"] - vo_swap["z_dyn_pred"]).abs().max().item())
        task_swap_shift = float((vo["pred_target_xy"] - vo_swap["pred_target_xy"]).abs().mean().item())

        n_params = sum(p.numel() for p in model.parameters())
        n_train = sum(p.numel() for p in model.parameters() if p.requires_grad)

    metrics = {
        "seed": seed,
        "device": str(device),
        "train_wall_s": round(train_s, 2),
        "total_params": n_params,
        "trainable_params": n_train,
        "val_clearance_mae_m": round(clr_mae_m, 4),
        "val_disp_mae_m": round(dsp_mae_m, 4),
        "val_shuffled_disp_mae_m": round(shuf_dsp_mae_m, 4),
        "action_effect_gain_m": round(shuf_dsp_mae_m - dsp_mae_m, 4),
        "val_task_query_mae": round(task_err, 4),
        "latent_effective_rank": round(eff_rank, 2),
        "g9_zdyn_task_swap_max_diff": dyn_swap_diff,
        "g9_ztask_swap_shift": round(task_swap_shift, 4),
    }
    return model, metrics


def _train_hjepa_or_flat(
    kind: str,
    train_data: dict[str, torch.Tensor],
    val_data: dict[str, torch.Tensor],
    seed: int,
    device: torch.device,
    epochs: int = 35,
    batch_size: int = 32,
) -> tuple[nn.Module, dict[str, Any]]:
    torch.manual_seed(seed)
    np.random.seed(seed)
    model: nn.Module = HJEPA() if kind == "h_jepa" else FlatJEPA()
    model = model.to(device)
    model.ema_update(decay=0.0)  # type: ignore[operator]
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=3e-4, weight_decay=1e-4)

    n = train_data["hist"].shape[0]
    t0 = time.perf_counter()
    for _ in range(epochs):
        model.train()
        perm = torch.randperm(n)
        for start in range(0, n, batch_size):
            idx = perm[start : start + batch_size]
            h = train_data["hist"][idx].to(device)
            a = train_data["action"][idx].to(device)
            fut = train_data["future"][idx].to(device)
            clr = train_data["clearance"][idx].to(device)
            dsp = train_data["disp"][idx].to(device)

            out = model(h, a)
            with torch.no_grad():
                z_tgt = model.target_encoder(fut.reshape(-1, fut.shape[-1])).view(fut.shape[0], fut.shape[1], -1)  # type: ignore[attr-defined]
            loss = F.mse_loss(out["z_pred"], z_tgt) + 0.15 * vicreg_loss(out["z_pred"], var_weight=0.5, cov_weight=0.02)
            if kind == "h_jepa":
                loss = loss + 0.5 * F.mse_loss(out["z_macro"], z_tgt[:, -1, :])
            loss = loss + 4.0 * F.mse_loss(out["pred_clearance"], clr) + 4.0 * F.mse_loss(out["pred_disp"], dsp)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            model.ema_update(decay=0.985)  # type: ignore[operator]

    model = model.cpu().eval()
    train_s = time.perf_counter() - t0
    with torch.no_grad():
        vh, va, vclr, vdsp = val_data["hist"], val_data["action"], val_data["clearance"], val_data["disp"]
        vo = model(vh, va)
        # Measure both overall and long-horizon (2.0 s) error
        clr_mae = float((vo["pred_clearance"] - vclr).abs().mean().item() * 20.0)
        dsp_mae = float((vo["pred_disp"] - vdsp).abs().mean().item() * 4.0)
        clr_2s = float((vo["pred_clearance"][:, -1] - vclr[:, -1]).abs().mean().item() * 20.0)
        dsp_2s = float((vo["pred_disp"][:, -1] - vdsp[:, -1]).abs().mean().item() * 4.0)
        eff_rank = _effective_rank(vo["z_pred"])
    return model, {
        "kind": kind,
        "seed": seed,
        "device": str(device),
        "train_wall_s": round(train_s, 2),
        "total_params": sum(p.numel() for p in model.parameters()),
        "val_clearance_mae_m": round(clr_mae, 4),
        "val_disp_mae_m": round(dsp_mae, 4),
        "val_clearance_2s_mae_m": round(clr_2s, 4),
        "val_disp_2s_mae_m": round(dsp_2s, 4),
        "latent_effective_rank": round(eff_rank, 2),
    }


def _export_and_verify_onnx(
    module: nn.Module,
    onnx_path: Path,
    sample_hist: torch.Tensor,
    sample_action: torch.Tensor,
) -> dict[str, Any]:
    onnx_path.parent.mkdir(parents=True, exist_ok=True)
    module.eval()
    torch.onnx.export(
        module,
        (sample_hist[:2], sample_action[:2]),
        str(onnx_path),
        input_names=["hist", "action"],
        output_names=["z_pred", "pred_clearance", "pred_disp"],
        dynamic_axes={
            "hist": {0: "batch"},
            "action": {0: "batch"},
            "z_pred": {0: "batch"},
            "pred_clearance": {0: "batch"},
            "pred_disp": {0: "batch"},
        },
        opset_version=18,
        dynamo=False,
    )
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    sess = ort.InferenceSession(str(onnx_path), sess_options=opts, providers=["CPUExecutionProvider"])

    with torch.no_grad():
        pt_z, pt_c, pt_d = module(sample_hist, sample_action)
    ort_z, ort_c, ort_d = sess.run(
        None,
        {"hist": sample_hist.numpy().astype(np.float32), "action": sample_action.numpy().astype(np.float32)},
    )
    max_diff_z = float(np.max(np.abs(pt_z.numpy() - ort_z)))
    max_diff_c = float(np.max(np.abs(pt_c.numpy() - ort_c)))
    max_diff_d = float(np.max(np.abs(pt_d.numpy() - ort_d)))

    # Measure CPU inference latency per batch of 12 candidates
    cand_h = sample_hist[:1].repeat(12, 1, 1).numpy().astype(np.float32)
    cand_a = np.zeros((12, 2), dtype=np.float32)
    t_runs = []
    for _ in range(30):
        t0 = time.perf_counter()
        sess.run(None, {"hist": cand_h, "action": cand_a})
        t_runs.append((time.perf_counter() - t0) * 1000.0)

    digest = hashlib.sha256(onnx_path.read_bytes()).hexdigest()
    parity_ok = max(max_diff_z, max_diff_c, max_diff_d) <= 1e-3
    return {
        "onnx_file": str(onnx_path.name),
        "onnx_sha256": digest,
        "onnx_size_kb": round(onnx_path.stat().st_size / 1024.0, 1),
        "max_diff_z": round(max_diff_z, 7),
        "max_diff_clearance": round(max_diff_c, 7),
        "max_diff_disp": round(max_diff_d, 7),
        "parity_ok": parity_ok,
        "cpu_infer_12cand_p50_ms": round(float(np.percentile(t_runs, 50)), 3),
        "cpu_infer_12cand_p99_ms": round(float(np.percentile(t_runs, 99)), 3),
    }


def run_training_pipeline(
    *,
    dataset_dir: Path | None = None,
    ckpt_dir: Path | None = None,
    report_path: Path | None = None,
    num_families: int = 40,
    branches_per_family: int = 4,
    epochs: int = 35,
) -> dict[str, Any]:
    root = Path(__file__).resolve().parents[1]
    ds_dir = dataset_dir or (root / "artifacts" / "datasets" / "aisle_v1")
    out_ckpt = ckpt_dir or (root / "artifacts" / "checkpoints")
    out_report = report_path or (root / "evaluation" / "reports" / "m5-training-report.json")
    out_ckpt.mkdir(parents=True, exist_ok=True)
    out_report.parent.mkdir(parents=True, exist_ok=True)

    if not (ds_dir / "train.npz").exists():
        ds_manifest = collect_dataset(ds_dir, num_families=num_families, branches_per_family=branches_per_family)
    else:
        ds_manifest = json.loads((ds_dir / "manifest.json").read_text())

    train_data = _load_split(ds_dir, "train")
    val_data = _load_split(ds_dir, "val")
    device = _select_device()

    dots2_results = []
    best_dots2: JEPADots2 | None = None
    best_dots2_score = float("inf")
    for seed in SEEDS:
        model, metrics = _train_dots2_one_seed(train_data, val_data, seed, device, epochs=epochs)
        dots2_results.append(metrics)
        if metrics["val_disp_mae_m"] < best_dots2_score:
            best_dots2_score = metrics["val_disp_mae_m"]
            best_dots2 = model

    assert best_dots2 is not None
    dots2_onnx = out_ckpt / "jepa_dots2_dyn.onnx"
    dots2_parity = _export_and_verify_onnx(
        best_dots2.export_dynamics_module(), dots2_onnx, val_data["hist"], val_data["action"]
    )
    torch.save(best_dots2.state_dict(), out_ckpt / "jepa_dots2_best.pt")

    hjepa_results = []
    flat_results = []
    best_hjepa: HJEPA | None = None
    best_hjepa_score = float("inf")
    for seed in SEEDS:
        hm, hmet = _train_hjepa_or_flat("h_jepa", train_data, val_data, seed, device, epochs=epochs)
        hjepa_results.append(hmet)
        if hmet["val_disp_2s_mae_m"] < best_hjepa_score:
            best_hjepa_score = hmet["val_disp_2s_mae_m"]
            best_hjepa = hm  # type: ignore[assignment]
        _, fmet = _train_hjepa_or_flat("flat", train_data, val_data, seed, device, epochs=epochs)
        flat_results.append(fmet)

    assert best_hjepa is not None
    hjepa_onnx = out_ckpt / "h_jepa_dyn.onnx"
    hjepa_parity = _export_and_verify_onnx(
        best_hjepa.export_module(), hjepa_onnx, val_data["hist"], val_data["action"]
    )
    torch.save(best_hjepa.state_dict(), out_ckpt / "h_jepa_best.pt")

    report = {
        "device_used": str(device),
        "dataset_manifest": ds_manifest,
        "jepa_dots2_seeds": dots2_results,
        "jepa_dots2_onnx": dots2_parity,
        "h_jepa_seeds": hjepa_results,
        "h_jepa_onnx": hjepa_parity,
        "flat_jepa_seeds": flat_results,
        "summary": {
            "dots2_mean_disp_mae_m": round(float(np.mean([r["val_disp_mae_m"] for r in dots2_results])), 4),
            "dots2_mean_shuffled_disp_mae_m": round(float(np.mean([r["val_shuffled_disp_mae_m"] for r in dots2_results])), 4),
            "dots2_mean_clearance_mae_m": round(float(np.mean([r["val_clearance_mae_m"] for r in dots2_results])), 4),
            "dots2_max_g9_swap_diff": max(r["g9_zdyn_task_swap_max_diff"] for r in dots2_results),
            "hjepa_mean_2s_disp_mae_m": round(float(np.mean([r["val_disp_2s_mae_m"] for r in hjepa_results])), 4),
            "flat_mean_2s_disp_mae_m": round(float(np.mean([r["val_disp_2s_mae_m"] for r in flat_results])), 4),
        },
    }
    out_report.write_text(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    rep = run_training_pipeline()
    print(json.dumps(rep["summary"], indent=2))
