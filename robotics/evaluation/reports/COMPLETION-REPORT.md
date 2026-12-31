# Pollen Warehouse Digital Twin — M0–M8 Completion Report

**Date:** 31 December 2026 · **Branch:** `feat/warehouse-twin` (local, isolated, non-deploying)

## What Was Built & Verified

All nine milestones (**M0 through M8**) were built, trained, evaluated, and verified inside the isolated `robotics/` directory without modifying `main`, the live website, `caretaker/`, `forklift/`, `src/`, `deploy/`, `package.json`, `.dockerignore`, or `stash@{0}`.

Because the Windows RTX 4060 PC was offline during this run, physics, sensors, and model training ran natively on the Apple M1 MacBook Pro (16 GB unified memory) using **MuJoCo 4.2.0** (fixed 5 ms / 200 Hz rigid-body simulation), **PyTorch 2.16.0 (Apple MPS GPU)**, and **ONNX Runtime 1.32.0 (CPU)**. The Gazebo Jetty / ROS 2 Lyrical GPU container recipe remains staged under `robotics/ops/` behind the exact same `driver/v1` and `observer/v1` wire contracts.

## Real Bugs & Blind Spots Caught by the Simulator

1. **LiDAR self-occlusion:** Rays hit the forklift's own lowered carriage and fork tines (`0.99 m`–`1.80 m`), causing permanent stops until own child-body geoms were excluded.
2. **Low-obstacle blind spot (Goal G3):** A `16 cm` object sat underneath the initial `-25°` LiDAR ring and `25 cm` ultrasound plane. Lowering the bottom LiDAR ring to `-35°` and mounting front bumper ultrasound at `z = 0.10 m` on the front bumper closed the blind zone.
3. **Side-cone false stops:** Side ultrasound cones triggered on the blind-crossing screen beside the lane; gating on front bumper cones eliminated false lane holds.
4. **Dock-clear parking geometry:** After dropping the pallet on `drop_pad`, the forward park pad sat behind the dropped pallet; moving the park target to a backing pose completed deliveries cleanly.

## Measured Results

| Area | Metric | Measured Result |
| --- | --- | --- |
| **M0 Contracts & Isolation** | JS/Python validator parity & import separation | Passed (zero truth leaks, guard-only actuation, Python dotted-import check clean) |
| **M1 Physics (G2/G11)** | Resting load drift (60 s), step resolution (5 vs 2.5 ms), lease auto-brake, glass spread & cleanup | All passed |
| **M2 Sensors & Guard (G2/G3/F1/F2)** | 10k+ LiDAR noise stats, 16 cm low box + prone person, silent/frozen/dark/IMU-shock stops | All passed |
| **M3 First Aisle (N1/N2/C1/C4/G7)** | Nominal delivery+park, blocked hold, blind-crossing zero-contact yield+resume, low-box stop, physics-free replay | All passed |
| **M4 Dataset** | 40 disjoint families × 4 counterfactual branches (`train=112`, `val=24`, `sealed_test=24`) | Zero overlap; `89.3%` train / `100%` val / `83.3%` test counter-examples |
| **M5 JEPA Dots 2 (3 seeds, MPS)** | `132,932` params · real vs shuffled action disp MAE | `0.1197 m` vs `0.1909 m` (genuine action sensitivity) |
| **M5 Dots 2 Separation (G9)** | Max `z_dyn` shift on task swap / mean `z_task` shift | `0.0` (bit-identical) / `0.345` |
| **M5 H-JEPA vs Flat (2.0 s)** | `127,458` vs `103,554` params · 2 s disp MAE | `0.2747 m` vs `0.2776 m` |
| **M5 ONNX Export Parity** | Dots 2 (`441.0 KB`) / H-JEPA (`472.7 KB`) CPU 12-cand p99 | `max_diff_z <= 1.3e-6`, `0.307 ms` / `0.308 ms` |
| **M6 Sealed Closed-Loop** | Kinematic vs Dots 2 ONNX (`8` sealed cases, `0` contacts each) | `25.803 s` vs `25.803 s` (`95% CI [0.0, 0.0]`) → **held in shadow mode** |
| **M7 Multi-Robot Hall (G11/G12)** | Fragile glass break → wheel spread → flagger beacon → camera yield → cleanup sweep | Passed (zero hidden inter-robot messages) |
| **M7 3-Robot Concurrency + X1** | 60×40 m hall (`forklift` + `flagger` + `cleanup` + rack shake + dark/smoke) | `11.24x` real time, `74.7 MB` RSS, emergency stopped |
| **M8 Observer Bridge (V1)** | Bounded push, dup nonce, conflict window, steer rejection, reconnect + JS validator check | Passed |
| **Offscreen 4-Cam RGB** | Real MuJoCo `4 × 160×120` RGB + all sensors (steady state) | `24.62 ms` per tick |

## Honest Limits & Unresolved Cases

- **Promotion verdict (G6):** JEPA Dots 2 ONNX did not improve mean charged time over the kinematic baseline (`0.00%` saving vs `>= 5%` threshold), so the kinematic reference stays in control and Dots 2 remains in shadow mode.
- **Unresolved sealed case:** `S2_nom_slick` stopped at `x = 7.84 m` within the `40 s` window and is retained unedited in `m6-sealed-comparison.json`.
- **Clearance readout:** `val_clearance_mae_m` (`2.55 m` on `20 m` range) reflects only 40 compact training families; larger datasets on the RTX 4060 should tighten it before learned clearance drives control.
- **No real-world calibration or safety claim:** This is a calibration-ready synthetic simulation, never certified for a physical truck or warehouse.
