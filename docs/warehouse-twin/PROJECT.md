# Pollen warehouse forklift digital twin

**Today** · The [forklift lab](../../forklift/README.md) runs shared deliveries and private browser experiments. Five small predictors help a geometric planner and rule-based driver. The [architecture guide](../architecture.md#current-lab-and-future-digital-twin) shows where the current simulator steps in.

A loaded forklift approaches a blind crossing. A carton slides out from behind a rack. Someone runs after it. The truck has a fraction of a second to decide whether to brake, steer or hold its course. What could it see in time? What happened to the load? When was it reasonable to move again?

**Future goal** · Run that encounter in one shared 3D warehouse on the server. The warehouse would own the physics. A separate forklift controller would compare possible actions using its instruments, with an independent guard able to stop the truck. A recorder would see the whole scene and explain the outcome. The existing viewer is complete. The work ahead is in the simulation, training and tests.

**Status · 31 December 2026 (Milestones M0–M8 built & verified locally on `feat/warehouse-twin`).** The complete isolated digital twin runtime (MuJoCo 4.2.0 physics, dynamic floor hazards, 16-layer LiDAR + 4-camera rig, independent guard, sensor-only planners, M4 counterfactual dataset, 3-seed JEPA Dots 2 / H-JEPA / Flat training on Apple M1 MPS, ONNX exports, M6 sealed comparison, M7 multi-robot hall, and M8 observer bridge) passes all automated checks locally. See [COMPLETION-REPORT.md](../../robotics/evaluation/reports/COMPLETION-REPORT.md). The Windows RTX 4060 Gazebo container recipe remains staged for remote parity runs when that machine is online.

## The first working aisle

Give the truck a pickup code and a destination. It locates the right pallet, checks the opening, inserts its forks, lifts, backs out and crosses to a marked receiving bay. It sets the load down, verifies release and parks. Repeat with the same start and a person entering from behind the rack. The truck must stop on evidence it can actually sense. While it waits, the person, other vehicles and unsecured cargo keep moving.

The first milestone that matters is a complete recorded trip without a browser. A reader can reconstruct what the sensors delivered before the turn, which alternatives the controller compared, whether the independent guard intervened and where the truck actually stopped. A truck that never leaves the bay fails the delivery test.

## One repository, separate programs

Keep the current Node.js site, Three.js viewer, browser lab and five-model baseline where they are. Add an isolated `robotics/` tree in a future implementation branch of the same Pollen repository. Keep the existing root build and deployment entry points intact. The web app needs a small, versioned event contract and a playback example. It has no reason to install Gazebo, train a model or advance the shared clock.

```text
                         private simulation
  warehouse and truck bodies → instrument sampling → delivered observations
            ↑                                              ↓
      simulated actuators                       estimation and sensor fusion
            ↑                                              ↓
       independent guard ← proposed move ← compare possible actions
            ↑                                 using learned predictions
  fresh instruments and command history

  world truth + delivered packets + decisions → isolated recorder and scorer
  selected poses + reasons → event bridge → existing Node app → existing viewer
  viewer disturbance request → validated physical event → warehouse only
```

A task can specify *which* order to carry and *where* it belongs by a visible bay code. Neither a task nor a viewer can supply a route, exact coordinates or a drive command. The controller knows its calibration, past accepted commands, measured motion and the current simulation time. It must infer where people and goods are. The scorer cannot answer its questions or veto a move on the basis of hidden geometry.

[Repository boundaries](IMPLEMENTATION-PLAN.md#one-repository) and [runtime contracts](IMPLEMENTATION-PLAN.md#runtime-contracts) describe how to enforce this split. A future adapter can feed the completed viewer. There is no redesign, second frontend or new public release in this planning phase.

## What exists today

The baseline is [Pollen](../../README.md) at commit `50c9103ef605b882bc31cca2d79007877d38ecf6`. The source links below follow the branch being read. Use that commit to reproduce the original evaluation. Deployed parity is unverified.

| Existing evidence | What carries forward |
|---|---|
| The [forklift guide](../../forklift/README.md) and [view breakdown](../architecture.md#three-views-of-the-warehouse) describe several modes. The private [browser loop](../../caretaker/fork-view.js) creates and steps its own game. | Preserve it for comparisons. In the future shared mode only the server advances the world. A spectator disconnect has no effect on the truck. |
| [Instrument generation](../../caretaker/instruments.mjs) supplies projected tag identities, ranges and 72 beams with surface categories. The [driver](../../caretaker/driver.mjs) combines forecasts and rules. [World motion](../../caretaker/ball-game.mjs) can reject an attempted move using actual worker and box positions. | Keep the distinction between what a driver requested and what physics allowed. Replace privileged perception shortcuts in the new path. Record an actual contact even when it prevents further motion. |
| [Five frozen exports](../../forklift/README.md#what-does-jepa-predict) contain 12,900 parameters including readouts. Alignment, aisle offset and fit predict effects of selected controls. Worker and ball forecasts take a time horizon. [The trainers](../../forklift/train.py) and [ball trainer](../../forklift/train-flight.py) learn future encodings of synthetic measurements. | They establish a small JEPA-style baseline. No Meta V-JEPA 2 weights or H-JEPA hierarchy are present. The new experiment asks how a proposed steering, brake or lift sequence changes what the truck expects to sense. |

### What the old scores mean

In [64 simulated runs](../../forklift/evaluate-ball.mjs), physics missed the ball by **65.80 cm** on average at one second. Learned motion with collision handling missed by **68.28 cm** on the same 16,624 visible pairs. Both started with the same three observations and measured map. The analytic forecast reused the simulator’s motion equations at nominal grip. The learned forecast also used explicit collision physics. Neither was given the next kick. See [forecast branches](../../caretaker/flight.mjs), [motion laws](../../caretaker/arena.mjs) and [pairing and exclusions](../../caretaker/driver.mjs#L111-L146).

That 2.48 cm advantage measures endpoint error under one driving policy. It cannot answer which truck would lose fewer loads. In the [separate 180-trip crossing test](../../forklift/evaluate-worker.mjs#L22-L41), 94 trips included a stop. The [simulated inspector could step away](../../caretaker/crossing.mjs#L61-L67). The [proposed evaluation](GOALS.md#comparison-rules) would measure near misses, cargo loss and delays together, including cases where the view goes dark.

The [evaluation commands](../../forklift/README.md#evaluate-the-shipped-models) reproduce the standard scores. A separate timing calculation on those 180 trips found 541 seconds of added travel time. To reconstruct it, record the first 0.1 s tick when `liftPose(lift, k/10)` reaches `ready` for each selected route. Compare that with the first tick when `liftPose(lift, p.time)` reaches `ready` under the crossing controller. Sum the differences across trips. The evaluator’s waiting counter alone excludes time lost while moving slowly.

## Scope after the first aisle

- **Warehouse.** Expand to connected aisles, racks and loading bays. Vary blind corners, shelf openings, loads and floor conditions. Mix walking, running, stopped and prone people (including child-sized actors) with carts, pallet jacks, forklifts and mobile robots. Include disturbances, falling fragile goods, lights going on and off, smoke or fire cues, rack motion and combinations of failures. Model broken glass and spills as a **dynamic floor-hazard layer** (grid/patch field, not thousands of rigid shard bodies) where wheels rolling through a patch drag hazard streaks along tire tracks, degrading traction, camera glare, LiDAR returns, and tire sound until cleared.
- **Sensor rig (glance + zoom + denser LiDAR).** Keep wide surround cameras ultra-low-resolution (160×120 RGB8 or grayscale option) with lightweight non-photorealistic geometry plus realistic shadows, lighting drops, glare, motion blur, and noise. Pair them with a triggered narrow close-range crop/scanner for reading pallet/bay codes and fork alignment, a denser **16-layer LiDAR** (including downward-angled floor rings), low perimeter ultrasonic sensors, wheel encoders/slip, IMU, mast/load pressure, and optional impact/crunch audio.
- **Model roadmap (JEPA Dots 2 → H-JEPA).** Stage 1 on the first aisle trains a compact local **JEPA Dots 2** dual-latent model (<1M–5M parameters) separating `z_dyn` (pure physical dynamics, blind to task instructions) from `z_task` (cross-camera object and destination queries). Stage 2 stacks an **H-JEPA** multi-timescale hierarchy on top for the multi-aisle chaotic hall: a slow top layer planning coarse macro sub-goals across aisles and blind corners, and a fast lower layer executing immediate braking, steering, and fork work.
- **Multi-role robot fleet.** After the single forklift passes M0–M6, expand the shared world to distinct robot roles—**forklift**, **cleanup** (sweeping/containing floor debris and glass patches), and **flagger** (blocking blind corners or hazard zones with visible warning lights/barriers)—optionally running 3–4 concurrent model-driven robots on the RTX 4060-class GPU. Zero hidden inter-robot messaging is allowed; coordination happens strictly through physically observable cues. Solo identical runs remain mandatory for apples-to-apples controller promotion tests.
- **Evidence.** Compare complete trips against simple and physics-based controllers with identical access. Preserve failed trials. Use counter-example training (counterfactual action branching, controlled failures/near-misses, shortcut-breaking swaps and faults). Reconstruct every accepted disturbance and decision. Show movement and reasons promptly through the existing viewer once the internal tests pass.
- **Compute split.** Run primary GPU-accelerated simulation rendering and offline training on a **Windows workstation with an NVIDIA RTX 4060-class GPU (8 GB VRAM, Linux/WSL2 + Docker GPU passthrough)** — target ~1.5–3 GB live VRAM for 3–4 full-sensor robots with compact cameras and ~2–7 GB VRAM for mixed-precision offline training. Use an **Apple Silicon laptop (16 GB unified memory)** for contracts, isolation tests, lightweight analysis, and small native experiments (not Linux Gazebo GPU camera rendering). Keep the **shared CPU-only VPS** for the existing Node web app, lightweight `observer/v1` fan-out, and optional lighter single-truck mode. [Resource limits and experiments](IMPLEMENTATION-PLAN.md#compute-budget) govern expansion.

## What completion means

Deliver a **calibration-ready simulation**. Each important value has a source or an explicit assumption, units, uncertainty, a sensitivity test and a way to replace it with measured data. There is no warehouse survey, instrumented truck or site calibration. This phase includes no physical connection, certification or assurance of safety around people.

The result can be useful even if a simple controller wins. The project is complete when the [acceptance record](GOALS.md#definition-of-done) shows which controller works under which conditions, what it costs to run, and where it fails. A learned model earns control only on evidence from complete trips.
