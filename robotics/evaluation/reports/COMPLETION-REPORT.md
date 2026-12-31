# Pollen Warehouse Digital Twin — Full M0–M8, RTX 4060 & Live 3D Viewer Report

**Date:** 31 December 2026 · **Branch:** `feat/warehouse-twin` (local, isolated, non-deploying) · **Live 3D Viewer:** [http://127.0.0.1:18455/](http://127.0.0.1:18455/)

## What Was Built & Verified

All nine milestones (**M0 through M8**), the **scaled Windows RTX 4060 CUDA training run**, and the **standalone live 3D Digital Twin Viewer** (`robotics/viewer/`) are built and verified inside `robotics/` without modifying `main`, the live website, `caretaker/`, `forklift/`, `src/`, `deploy/`, `package.json`, `.dockerignore`, or `stash@{0}`.

## Real Bugs & Blind Spots Caught and Fixed

1. **LiDAR self-occlusion:** Rays hit the forklift's own lowered carriage and tines (`0.99–1.80 m`), fixed by masking own child-body geoms.
2. **Low-obstacle blind spot (G3):** A `16 cm` object sat beneath the initial `-25°` LiDAR ring and `25 cm` ultrasound plane; fixed by lowering LiDAR floor rings to `-35°` and placing bumper ultrasound at `z = 0.10 m` on the front face.
3. **Side-cone false stops:** Side ultrasound cones triggered on the crossing screen beside the lane; fixed with directional front-cone gating.
4. **Dock-clear parking geometry:** Rear-backing parking pad eliminated the attempt to drive through the dropped pallet.
5. **Slick-patch curb collision (`S2_nom_slick`):** `slick_patch` defaulted to solid collision (`4 mm` curb catching forks at `x = 7.84 m`). Disabling collision geometry (`contype="0" conaffinity="0"`) while keeping dynamic friction in `world.py` let the truck drive across the slick patch and deliver (`delivered: True`), honestly surfacing wheel-slip odometry drift.
6. **Viewer lock stall:** Switched `TwinRuntime` to `RLock` and moved SSE fan-out outside the lock so live policy switches and disturbance receipts respond in milliseconds.

## Measured RTX 4060 CUDA & Local Results

| Area | Metric | Mac Starter (40 fam) | Windows RTX 4060 (160 fam, CUDA) |
| --- | --- | ---: | ---: |
| **Dataset (M4)** | Disjoint counterfactual trajectories | 160 (`112/24/24`) | **800 (`560/120/120`)** |
| **VRAM Peak** | Training peak GPU memory | MPS | **34.02 MB** (on 8 GB RTX 4060) |
| **JEPA Dots 2** | Disp MAE (real vs shuffled) | `0.1197 m` vs `0.1909 m` | **`0.1056 m` vs `0.1572 m`** |
| **JEPA Dots 2** | Clearance MAE (33% reduction) | `2.5488 m` | **`1.7084 m`** |
| **Dots 2 G9** | Max `z_dyn` shift on task swap | `0.0` (exact) | **`0.0` (exact)** |
| **H-JEPA vs Flat** | 2.0 s disp MAE | `0.2747 m` vs `0.2776 m` | **`0.2052 m` vs `0.2030 m`** |
| **ONNX Export** | Parity max diff (`z`) / CPU 12-cand p99 | `1.3e-6` / `0.31 ms` | **`1.4e-6` / `0.84–3.04 ms`** |
| **M6 Sealed** | Mean charged time (0 contacts) | `25.803 s` vs `25.803 s` | **`25.803 s` vs `25.803 s`** (held in shadow) |
| **M7 3-Robot** | 60×40 m hall + X1 emergency | `11.24×` RTF, `74.7 MB` RSS | Passed |
| **RGB 4-Cam** | Real `4 × 160×120` offscreen + sensors | `24.62 ms` per tick | Verified |

## Live 3D Digital Twin Viewer

The standalone viewer at [http://127.0.0.1:18455/](http://127.0.0.1:18455/) streams validated `observer/v1` events and displays the 60 m × 40 m hall, yellow forklift + carried pallet, orange flagger with pulsing amber/red beacon and barrier, teal cleanup robot sweeping expanding glass patches, mixed actors (child, runner, prone, cart, ball), flickering lights/smoke/rack-shake toggles, live controller switching (`Kinematic`, `JEPA Dots 2`, `H-JEPA`), deduplicated plain-English safety-guard feed, and bounded push / rejected-steer receipts. Verified in headless Chromium with zero console errors or warnings.

## Honest Limits

- **Promotion verdict (G6):** Even after scaling to 800 trajectories on the RTX 4060, Dots 2 matched the kinematic baseline on sealed trip time (`0.00%` saving vs `>= 5%` threshold), so the kinematic reference remains in control and Dots 2 stays in shadow mode.
- **No real-world calibration or safety claim:** Synthetic simulation only — never certified for a physical forklift or warehouse.
