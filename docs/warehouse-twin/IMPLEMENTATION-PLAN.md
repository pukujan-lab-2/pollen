# Implementation plan for the Pollen warehouse forklift

**Build the first working aisle with the browser closed.** Let a physics engine move the vehicle, let instruments observe it and let a separate controller drive it. Record why it stopped and whether the load moved. Train on those observations, then run the same job with competing controllers. The completed viewer is the last integration point.

[Project brief](PROJECT.md) · [Goals and tests](GOALS.md) · [Repository](#one-repository) · [Milestones](#milestones) · [Interfaces](#runtime-contracts) · [Physics](#physical-world) · [Sensors](#sensor-profiles) · [Control](#driving-loop) · [Training](#offline-training) · [Evaluation](#experiment-runner) · [Compute](#compute-budget) · [Viewer boundary](#viewer-boundary)

**Available today** · The [local setup](../../README.md#run-locally) runs Pollen’s JavaScript simulation. The [model evaluations](../../forklift/README.md#evaluate-the-shipped-models) use the five checked-in predictors. See [how the lab works](../architecture.md#current-lab-and-future-digital-twin) for the current boundary between the server and browser.

**Status · 31 December 2026 (Milestones M0–M8 built & verified locally).** All local milestones (contracts, MuJoCo 4.2.0 physics & spreading floor hazards, 16-layer LiDAR + 4-cam rig, independent guard, sensor-only planners, M4 counterfactual dataset, 3-seed JEPA Dots 2 / H-JEPA / Flat MPS training + ONNX export, M6 sealed comparison, M7 multi-robot hall, and M8 observer bridge) pass locally on `feat/warehouse-twin`. See [COMPLETION-REPORT.md](../../robotics/evaluation/reports/COMPLETION-REPORT.md). Nothing modifies the live site, physical robot, or public branch.

## One repository

Use the existing [Pollen repository](../../README.md) for source history. Keep three lifecycles independent. The site presents events, the robotics runtime generates them, and offline training produces a versioned model that the runtime may later load. The site can be built and served with the entire robotics directory absent.

```text
pollen/
  caretaker/                  existing Node app, Three.js viewer and browser baseline
  forklift/                   existing small-model trainers, fixtures and evaluations
  src/  public/  deploy/      existing site build and release entry points
  package.json                existing web commands and dependencies
  robotics/                   proposed independent project root
    contracts/
      driver/v1/              observations, tasks, decisions, commands, acknowledgements
      observer/v1/            public poses, reasons, interaction requests and receipts
      fixtures/               tiny sanitised examples, golden bytes and expected parsing
    sim/                      Gazebo world, DART bodies, sensor plugins, actuator adapter
    controller/
      perception/             calibration, synchronisation, tracks and occupancy
      prediction/             kinematics, nominal physics and CPU model inference
      planning/               candidate controls, scoring and task state
      guard/                  separate watchdog and final command arbiter
    scenarios/                layouts, actor scripts, seeds, fault and interaction schedules
    training/                 offline dataset reader, PyTorch, probes and export
    evaluation/               run harness, private truth schema, recorder and metrics
    bridge/                   event projection and validated disturbance ingress
    ops/                      isolated images, local orchestration and test targets
```

### Dependencies and ownership

| Build unit | Owns and may read | Excluded by construction |
|---|---|---|
| Existing web build | Root Node lockfile, Three.js, existing routes and rendering. Later consume a released observer schema and tiny playback fixture through a narrow adapter. | No robotics source imports, world engine, new model weights, training jobs or privileged control socket. |
| Simulation service | Pinned Linux image, Gazebo plugins, robot description, assets, private scenario input, sensor adapters, command receiver and actuator timeout. | No learned policy, planner or calls to the website to decide motion. |
| Controller and independent guard | Separate executables with generated driver messages and private queues. Only the planner side mounts a read-only approved inference artifact. | No Gazebo client or headers, truth namespace, scorer, scenario files, world assets, training code, browser or external network. Guard starts without the learned runtime. |
| Offline training | Separate locked Python environment for PyTorch and CUDA, read-only sensor and command shards, train split, validation split and artifact output. | No production credentials, live control, test labels or simulator state in features. No Python dependency in the web image. |
| Run harness and scorer | Start isolated episodes, manage seeds and private truth, join logs by time, compare runs. A separate export job writes sensor-only datasets. | No topic or service for returning scoring information to the running vehicle. |
| Event bridge | A read-only presentation stream and a separate validated interaction queue. | No command publisher, model dependencies, planner feedback, raw sensor feed to viewers or write access to the scorer. |

Use small versioned schemas as the only shared source interface. Generate bindings per build. Keep private simulator and scoring types out of both exported packages. Publish tiny sanitised fixtures alongside the correct schema revision. Keep the offline reader’s numerical transforms consistent with inference via golden inputs and outputs, without importing the training package into the controller. A promoted model is a data artifact with a digest, never a path into an active training directory.

**Enforce the split twice.** Build each image from an allowlist of its own paths and the applicable contract. Then run with separate process, network and filesystem permissions. Keep Gazebo transport, scene services, ROS discovery and world transforms inside the simulation boundary. Send a filtered binary stream over bounded local sockets to the controller and guard. Give only the guard’s output endpoint permission to submit a finite-lived actuation request. No unrestricted ROS bridge crosses this boundary. A topic name or a separate ROS domain alone is insufficient isolation.

### Protect the working site

The checked-in [.dockerignore](../../.dockerignore) starts with a deny-all pattern. The [existing Dockerfile](../../deploy/Dockerfile) copies selected paths. The [client build](../../deploy/build-client.mjs) bundles the legacy model entry. Preserve those paths and the existing lab exactly at first. A dedicated robotics build context must include its own files independently. [Docker documents how context filtering works](https://docs.docker.com/build/concepts/context/).

The [release guide](../../deploy/README.md) describes a watcher of `main`. The [build script](../../deploy/vps/autodeploy.sh) tags images from Git HEAD. Even a documentation-only commit on `main` can trigger a web build. Folder separation protects imports but cannot suppress that watcher.

1. Keep these documents together in `docs/warehouse-twin/` on a non-deploying branch. Develop the robotics code on a separate branch with isolated build contexts, ports, storage and run IDs. This planning work leaves the live site, deployment settings and running services unchanged.
2. Run the current web checks unchanged as a regression lane. Run robotics contract, physics, controller and storage tests independently. Changing a shared schema tests every consumer. Assert the web build succeeds with robotics absent and the headless trip succeeds with Node, viewers and the web container absent.
3. Before any future merge to the watched branch, verify release isolation in staging. A web release should key off its own inputs including any pinned observer artifact. Robotics images should be promoted independently by digest. Until that exists, treat any merge as a potential site release.
4. Start future runs with the vehicle held. Verify schema, profile and model hashes, clock and health, then admit observations. A controller restart invalidates command leases. A simulator restart creates a fresh epoch. A bridge restart only resynchronises the viewer. Roll back by pinning the last accepted robotics image and model together at the next held start. Never hot-swap weights on a moving truck.

## Milestones

The roles describe responsibility. One implementer may cover several. P0 establishes the first working aisle, P1 tests actual learning, and P2 expands and integrates the qualified system. Keep the evidence for failed gates.

| Stage and dependency | Responsible role and deliverable | Advance only when |
|---|---|---|
| M0 · P0 · start | Integration. Inventory existing launch points, define v1 contracts (multi-role `forklift`/`cleanup`/`flagger` + `FloorHazardPatchV1`), isolate build contexts and model storage. Supply a sensor tape, candidate command and playback fixture. **Status: built & verified locally on `feat/warehouse-twin`.** | Both builds stand alone. G1 rejects a truth field, a hidden query and a command from the wrong process. |
| M1 · P0 · M0 | Simulation and runtime. Resolve the candidate stack in a disposable Linux image. Run a single truck with wheel, steer, brake, mast and contact tests in an empty aisle. Measure CPU camera and ray feasibility early. | Pass the motion and geometry checks in G2. Measure steps, memory and compute against the headless parts of the [host gate](#live-performance-gates). Stop adding scene complexity if these already exceed budget. Offline work may proceed at a measured slower rate. |
| M2 · P0 · M1 | Perception and controls. Mount the first sensor rig, introduce errors, run fusion, implement the independent guard and watchdog. | Pass the sensor checks in G2 and map every blind sector for G3. F1 and F2 exercise every required feed and command timeout. No truth crosses the boundary. |
| M3 · P0 · M2 | Controls and evaluation. Complete pickup, crossing, set-down and parking with a sensor-only kinematic planner. Save a complete trace and a failure trace. | Pass N1, N2, C1, C4 and first-aisle G4. Replay through the controller without the world. Resolve missing coverage or a permanent wait before collecting training data. |
| M4 · P1 · M3 | Simulation and learning. Collect diverse trajectories and branch actions from the same starting states. Freeze dataset, splits, quality checks and manifests. | Every training pair is causal and traceable, every actuator family is exercised, no split overlap or future leakage, and storage is within budget. |
| M5 · P1 · M4 | Learning and controls. Train compact local **JEPA Dots 2** dual-latent models offline on an RTX 4060-class GPU (strictly decoupled `z_dyn` dynamics vs. `z_task` cross-camera queries), export to ONNX, test parity, then run alongside the reference without authority. | Pass the [model checks](#model-checks) and **G9** task-swap invariance. A failed export stays offline. A weak predictor remains a recorded comparison. |
| M6 · P1 · M5 | Evaluation. Run first-aisle closed-loop comparisons with a fixed guard and common action set, including messy starts, kicks, load shifts, counter-example faults and degraded perception. | Record G5, G6 and G9, with a qualified reference or a documented block. Pass the first-aisle compute gate before widening. Use fresh sealed families for the expanded test. |
| M7 · P2 · M6 | Simulation, controls and runtime. Expand to the multi-aisle chaotic hall (children, runners, prone people, flickering/lost lights, smoke, shaking racks), add the **dynamic floor-hazard layer** (wheel-spread broken glass/spills), add **`cleanup`** and **`flagger`** robot roles (observable-only coordination, optional 3–4 concurrent robots on an RTX 4060-class GPU), and stack **H-JEPA** multi-timescale planning over the working model. | Exercise all required [scenario variants](GOALS.md#required-cases) headlessly including H1 and D1. Meet G1–G5, G10, G11, G12 and expanded headless resource tests. Keep solo identical runs for promotion scoring. |
| M8 · P2 · M7 | Integration and evaluation. Connect the accepted event stream to the existing viewer in isolation, test interaction, reconnect, slow clients, rollback and the full host workload. | G7 and G8 pass at declared concurrency. Deliver the [completion record](GOALS.md#definition-of-done). A public deployment is a separate decision. |

### Future command contract

These targets **do not exist today**. They specify reproducible entry points for a future `robotics/Makefile`. Each resolves pinned dependencies in its own environment, prints the run ID and writes only to a selected private artifact root outside the checkout. Each gate returns a failing exit status on a missing fixture or unmet assertion. The training targets run on an offline worker.

```sh
make -C robotics contracts-test isolation-test
make -C robotics physics-test PROFILE=e16p-v1 STEP_MS=5
make -C robotics sensors-test guard-test RIG=aisle-v1
make -C robotics episode CASE=N1 SEED=101 POLICY=kinematic VIEWERS=0
make -C robotics episode CASE=C1 SEED=101 POLICY=kinematic VIEWERS=0
make -C robotics replay RUN=c1-101 MODE=sensor
make -C robotics collect SPLIT=train FAMILY=aisle-v1
make -C robotics train DATA=aisle-v1 MODEL=action-jepa-v1 SEED=41
make -C robotics export-test MODEL=action-jepa-v1
make -C robotics compare SUITE=aisle-sealed-v1
make -C robotics compare SUITE=warehouse-sealed-v1
make -C robotics capacity PROFILE=warehouse-v1 VIEWERS=25
make -C robotics bridge-test FIXTURE=observer-v1
```

The example run alias `c1-101` resolves to the immutable ID printed by the preceding episode. Start with smoke seeds on development families. Sealed suites are available only to the evaluator. The capacity target requires a separate staged environment and cannot provision or start production.

## Candidate stack

- **Simulation.** Evaluate a pinned Ubuntu 26.04 user space with ROS 2 Lyrical and Gazebo Jetty. [Gazebo’s compatibility matrix](https://gazebosim.org/docs/jetty/ros_installation/) lists that pairing. Its [Jetty collection](https://gazebosim.org/docs/jetty/install/) uses Sim 10, Physics 9 and Sensors 10. Verify actual packages, plugin loading, supported joints and contact behaviour in the chosen image. Do not assume the host OS matches the container.
- **Dynamics and actuators.** Start with [DART through Gazebo Physics](https://gazebosim.org/api/physics/9/physicsplugin.html). Use [gz_ros2_control for Lyrical](https://control.ros.org/lyrical/doc/gz_ros2_control/doc/index.html) to connect simulated joints to low-level actuator loops. Prove steering, braking, lift under load, limit handling and controller reset with a small test body before modelling the full truck. Replace an unsupported actuator with a tested simulation plugin behind the same wire contract.
- **Sensing.** Evaluate [Gazebo Sensors](https://gazebosim.org/libs/sensors/) and custom emulators. The [CPU LiDAR API](https://gazebosim.org/api/sensors/10/classgz_1_1sensors_1_1CpuLidarSensor.html) accepts ray results. Verify the installed patch level and physics backend actually supply them. A CPU raycaster over collision geometry is the fallback. The [Jetty tutorial](https://gazebosim.org/docs/jetty/sensors/) demonstrates GPU LiDAR. It gives no CPU performance guarantee.
- **Rendering.** [Gazebo Sim 10 headless rendering](https://gazebosim.org/api/sim/10/headless_rendering.html) uses EGL with OGRE2 and can fall back to software. Measure this against a simple CPU rasteriser with depth testing, shading and occlusion. A display-free launch alone does not make camera generation cheap. Reject any camera substitute that hands the truck object coordinates or labels.
- **Learning and inference.** Train with PyTorch/CUDA on a Windows workstation with an NVIDIA RTX 4060-class GPU or in Google Colab. Evaluate a compact ONNX export on the VPS using [ONNX Runtime C++](https://onnxruntime.ai/docs/get-started/with-cpp.html). Start with one inference worker, one intra-op thread and sequential execution. Test two threads only with full scene load. [Runtime threading controls](https://onnxruntime.ai/docs/performance/tune-performance/threading.html) matter when inference shares cores with physics.

## Runtime contracts

### Who can know what

A private scenario runner selects the task from a catalogue of delivery, return and parking jobs. A test operator can change a goal between episodes or request a controlled replan through the same task interface. The simulator owns the clock, physical state, actors, environment and sensor generation. It advances the world even while the truck is stopped. The vehicle software owns estimation and action selection. The guard owns the only final command stream. Physics applies forces and constraints and records contacts. It never rescues a bad decision by secretly refusing to approach a person.

| Message and direction | Minimum data and meaning |
|---|---|
| `TaskV1`, task selector to planner | Opaque task token, operation, pickup symbol, destination symbol and requested finish condition. Choose deliver, retrieve and return, or park. A change during a carry requests a controlled hold and replan. A code names the desired order. It never supplies a hidden entity handle or its pose. |
| `RigV1`, fixed calibration to vehicle | Estimated intrinsics, mount transforms, ranges, channel definitions, wheel and truck dimensions, load envelope limits, nominal response bounds, units and calibration revision. Do not reveal injected offsets or the true noise draw. |
| `SampleV1`, sensor gateway to vehicle and guard | Epoch, stream, increasing sequence, capture start and end, availability time, measurement frame, calibration revision, observed validity and typed payload. Missing samples remain missing. Diagnostic cause and truth are kept private. |
| `FeedbackV1`, vehicle instruments to both | Encoder deltas, steering measurement, IMU, fork and mast readings, pressure and clamp feedback. Command receipt identifies the accepted setpoint. Only measured response indicates actual motion. |
| `ProposalV1`, planner to guard | Epoch, source observation cutoff, sequence, intended application tick, expiry, signed speed, steering target, lift and tilt rates, clamp target, selected candidate and decision reason. No coordinate setters. |
| `ActuationV1`, guard to actuator adapter | Fresh bounded setpoints, brake demand, hold state, command sequence and lease end. The adapter rejects invalid, mismatched or expired requests and enters the braking state. Only this stream can move the truck. |
| `DecisionV1`, planner and guard to recorder | Cutoff and input sequences, alternatives, scores, uncertainties, requested command, guard result, final command, reason codes and timings. Record the distinction between proposed, accepted and physically achieved motion. |
| `TruthFrame`, world to private recorder | Actual poses, object handles, contacts, support, mass, surface properties, faults and event generation. Private schema. No projection into instrument metadata. |
| `ViewEventV1` and `DisturbanceV1`, separate bridge directions | Public display poses and decision reasons travel out. A bounded request for a physical interaction travels in. The bridge returns a receipt, never a vehicle command. See [viewer boundary](#viewer-boundary). |

The controller may assign temporary track numbers based on its own observations. A decoded visible print is evidence. An object ID, segmentation label, simulator pose, mesh key, true load mass, hidden materials, map of occupied shelves, perfect odometry, actor itinerary, future collision, grip, seed or score is forbidden. Reject truth encoded indirectly in filenames, ordering, timing tags, diagnostic text or colours assigned by class. No scenario identifier is a model input.

**Coordinates.** Use SI units on the wire, including metres, seconds, radians, newtons and pascals. Use integer nanoseconds for timestamps. The vehicle frame starts at the drive axle midpoint projected onto the floor, with x forward, y left and z up. Use camera optical axes x right, y down, z forward. Apply the estimated rig transforms once and test with known markers. The controller builds its own odometry frame at startup. Only the presentation adapter converts to the viewer’s axes. See [ROS coordinate conventions](https://raw.githubusercontent.com/ros-infrastructure/rep/master/rep-0103.rst).

**Compatibility.** Include a major schema version, epoch and sequence in every stream. Reject unknown command fields, out-of-range values, nonfinite numbers, future timestamps and wrong units. Negotiate optional sensor capabilities at held startup. A major mismatch prevents motion. A new epoch clears filters, history, command leases, carry assumptions and previous task state. Reconfirm the sensed load before accepting a fresh task.

### Time and fault behaviour

A proposed fixed step is 5 ms. Tick zero establishes the epoch. At each tick latch due physical disturbances in recorded order, capture scheduled samples of the current state, deliver packets whose delays have elapsed, run any due guard and planner stages, latch authorised controls, then integrate to the next tick. Record the pre-step state, accepted commands and resulting state with distinct times. A viewer frame never advances the clock.

| Loop | Proposed cadence | Deadline and consequence |
|---|---|---|
| Physics and actuator dynamics | 200 Hz | No skipped contacts or enlarged catch-up step. Actuator adapter checks its lease every step and brakes if it expires. |
| Instruments | Asynchronous, 1 to 100 Hz plus optional audio blocks | Release on the first 5 ms tick at or after simulated delivery. Preserve the original capture time, including individual ray offsets. Count generated, delivered, late and dropped samples by stream. |
| Independent guard | 50 Hz, every four steps | Read current required feeds independently of the learned path. Issue a bounded command valid for 20 ms. An absent renewal defaults to braking at the next latch. |
| Fusion and planning | 10 Hz, every 20 steps | At time t freeze the delivered prefix. Aim to finish in 60 ms wall time at p99. A proposal for t + 80 ms must arrive by that slot and expires at t + 180 ms. A late plan loses its slot. |
| Presentation | Motion deltas at 20 Hz, decisions on emission | Preserve event timestamps. Interpolate between snapshots at the viewer’s existing drawing rate. Viewer delays and diagnostic batching have no authority over motion. |

For example, a frame captured at 1.000 s and delivered at 1.035 s is absent from the 1.000 s plan. It is available to the 1.040 s guard and the 1.100 s planner. The latter’s first control may take effect at 1.180 s only if the guard still agrees. During the planning delay, propagate the last authorised inputs. A changed guard decision invalidates a plan that depended on a now impossible starting state.

Use simulation time for data alignment, physical latency and replay. Use a separate monotonic wall clock for CPU cost and live watchdogs. In live mode reject a proposal that takes more than 80 ms wall time to arrive. Once accepted, its simulated expiry still applies. Monitor guard heartbeats independently and brake after 40 ms wall silence even if simulation time has stalled. On a missed heartbeat the adapter enters braking and invalidates old commands. Never replay a backlog of movement. An offline, deliberately slower run preserves simulated delays, records wall overruns and cannot qualify as a live run. On a host stall latch the stop before any resumed motion. Never pause the world to manufacture a successful stop. [ROS clock design](https://design.ros2.org/articles/clock_and_time.html) distinguishes these time sources.

Bound each stream. Drop superseded live frames with accounting, preserve time coverage needed to integrate motion, and treat a hole as a hole. Use ordered acknowledgements for goals and command receipts, with duplicate suppression and expiry even on reliable transports. The recorder keeps a separate ordered journal. A failed journal invalidates the run and ends admission of new tasks and interactions. [ROS quality-of-service design](https://design.ros2.org/articles/qos.html) explains why fresh measurements and durable events need different handling.

## Physical world

### First aisle and full scene

Build a 24 m test aisle, 4.2 m clear width, with wider staging pads at both ends, a pickup rack, a receiving bay, a marked parking pose and a side crossing centred at 12 m. Include a screen at the crossing and a turn that exposes rear swing. Use a low pickup, a 200 kg total test load with a declared centre of mass, an initially clear drop zone and legible physical bay markings. These are design assumptions. Place the first pallet with its 0.8 m depth along the fork insertion direction. Verify tine spacing, opening and backing clearance geometrically.

Expand in steps to a proposed 60 m by 40 m hall with two loading bays, parallel and intersecting rack aisles, blind ends, staging areas, different openings, mixed one-way and crossing movements and constrained turnarounds. Start with one worker. Test increasing load up to an initial target of 12 people, two other forklifts, two carts, a pallet jack and two mobile robots with 30 movable loads. Keep inactive inventory cheap. Include unreachable orders and blocked lanes. Record rejected layout generations so the suite cannot silently favour easy rooms.

Cache static rack and wall meshes, collision shapes, optical materials and spatial search structures. Resolve every dynamic contact, shadow, ray, movement, obstruction and task interaction at its actual tick. No cached trajectory, future clearance or approved route enters the vehicle. Even a stationary rack can become a moving body in a shake scenario. Invalidate geometry caches when it does.

### Reference configuration

Use a single documented reference for vehicle scale. The [Linde E16 P, series 1251-01, data sheet page 2](https://www.linde-mh.com/media/Datasheets/EN_ds_e16_e20_p_1251_en_b_0825_view.pdf#page=2) gives 3,090 kg service weight including battery, 1.459 m wheelbase, 1.086 m overall width, 2.063 m to the fork face and 2.963 m overall length. The published fork section and length are 40 × 80 × 900 mm. The lowered mast is 2.141 m high, lift 3.050 m and turning radius 1.693 m. The listed rating is 1.6 tonnes at a 500 mm load centre. Use the first column only. The [EPAL Euro pallet](https://www.epal-pallets.org/eu-en/load-carriers/epal-euro-pallet) provides a 1,200 × 800 × 144 mm reference.

Those dimensions anchor geometry. They do not determine inertia, braking, tire behaviour, hydraulic delay or residual capacity with an attachment. Treat the proposed clamp as a separate simulated attachment with its own mass, travel, contact pads and force limit. Recompute swept geometry and balance when attached. An unverified load configuration stays outside the accepted table. Each value is a simulation parameter, never a real operating instruction.

### Motion and contact

| Component | First implementation and falsification test |
|---|---|
| Chassis | Use a gravity-loaded rigid body with finite wheel torque, inertia, contact friction, rear steering, steering-rate limits and a moving mast. Use a simple steering model only in the comparison controller. Check curvature, wheel slip, yaw, tail sweep, acceleration and braking with both empty and loaded runs. |
| Braking and floor | Apply delayed brake torque, tire-ground friction and rolling resistance. Do not set velocity to zero on a stop request. Begin with assumed friction coefficients 0.35 and 0.70 on separate patches. Sweep through transitions mid-stop. Check that the wheels and inertial readings disagree under slip. Grip is hidden. |
| Mast and forks | Model carriage travel, fork geometry, gravity, rate limits, tilt and load-dependent response. Bound lift and descent below the reference speeds initially. Permit insertion only through physical free space. Record obstruction, incomplete insertion, deflection proxies and contact. Test a shelf just above and just below the required clearance. |
| Cargo | Support parcels and pallets by contact, friction and gravity. Vary mass distribution, shape, surface and stack height. Model pad closure over time and force-limited friction. A command cannot attach the body instantly. Measure relative motion, support loss, slide, tip, fall, bounce and final rest. No timed automatic recovery. |
| Ball and obstacles | Use sphere inertia, friction, restitution and spin. Apply a foot contact or a bounded impulse at a contact point. Model box impacts, including glancing hits, and check fast objects with smaller steps or swept collision tests. No reuse of a precomputed result. |
| People and traffic | Use articulated or capsule bodies with realistic height and footprint variations, bounded movement, acceleration, turn and reaction delay. Change intent independently. Include non-yielding, stopping, running, prone and child-sized actors. Give wheeled equipment physical swept volume, braking and load overhang. Never assume actors will always step aside. |

For inexpensive emergencies, model lights out by changing illumination and exposure, smoke by a bounded moving region of optical attenuation and degraded range returns, and a fire cue by visible or audible effects. Shake a rack with a prescribed base acceleration. For a floor-motion case excite the floor and relevant supports so the IMU can respond. A rack-only movement must not directly write a truck acceleration. Falling bodies keep their full contact dynamics. Record the approximation used. There is no combustion, structural collapse, seismology or injury model behind these cues.

### Dynamic floor-hazard layer and multi-role fleet

Model broken glass, liquid spills, and loose debris as a **dynamic floor-hazard grid/patch field** rather than thousands of individual colliding shard bodies. When a fragile crate breaks, physics spawns a patch with position, radius, density, traction penalty, glare/LiDAR scatter factors, and crunch audio metadata. Any wheel rolling through a patch picks up and redeposits reduced-density hazard streaks along its tire tracks, degrading traction and sensor clarity for following traffic until cleared by a cleanup sweep.

After the single forklift passes M0–M6, extend the shared world with two additional physical robot roles—a **`cleanup` robot** (brush/vacuum sweep mechanism that measurably reduces floor-hazard density inside its contact footprint) and a **`flagger` robot** (compact beacon/barrier unit that positions near blind crossings or hazard zones and projects visible warning lights and barriers). Optionally run 3–4 concurrent model-driven robots on an RTX 4060-class GPU. All inter-robot coordination must happen through physically observable cues (cameras, LiDAR, warning lights, barriers, cleared floor patches) with **zero hidden inter-robot messaging**. Keep solo identical runs mandatory for apples-to-apples controller promotion.

### Parameter register and future calibration

Store a versioned record for every influential quantity. Include value, units, admissible range, source page or explicit assumption, uncertainty, rig and attachment variant, sensitivity sweep, test fixture and replacement procedure. Keep the simulator’s realised draw separate from the nominal information allowed on the vehicle.

If recorded hardware data becomes available later, compare wheel counts against surveyed travel, fit steering and braking curves from timed manoeuvres, estimate mounting transforms from shared targets, measure latency against a common clock, and fit pressure response against known stationary and moving loads. Estimate miss rates by distance, angle, lighting and surface. Reserve unseen traces to validate residual error and report where the fit fails. With no site or truck data now, label every such quantity **uncalibrated**.

## Sensor profiles

Emulate the data a device could deliver, including failure. Leave circuitry and electrical protocols out. The following is a **low-cost test rig**. Mounts, noise examples, delays, stream rates and automatic expiry values are proposed assumptions unless explicitly attributed. Age is measured from capture to the guard’s current time. Every feed reports sequence and time. A silent feed produces no new sample.

| Feed | First output, frequency, delay and maximum age | Effects to reproduce |
|---|---|---|
| Front, left, rear and right cameras ("glance") | Four ultra-low-res RGB8 (or grayscale option) images at 160 × 120 and 10 Hz each. Nominal yaw 0°, 90°, 180°, −90°, 105° horizontal field each, about 15° adjacent angular overlap before occlusion. Start near 1.9 m with 12° downward pitch. Delay 25 to 50 ms. Expire at 180 ms. | Lightweight non-photorealistic geometry plus shadows, intrinsics and distortion, exposure time, blur, glare, flickering/lost lights, lens smudge, clipping, mast and load occlusion. Sample ±2° mounting error separately from the calibration supplied to the truck. No depth plane or class mask. |
| Close-range crop / scanner ("zoom") | Triggered narrow-field crop or short-range optical scanner activated only for pallet/bay code reads, flagger signals, and close fork alignment. On-demand at 5–10 Hz when inside approach range. | Line-of-sight, focus/motion blur, lighting sensitivity and checksum-verified printed payload. Never substitutes for an object ID lookup. |
| LiDAR | One 360° **16-layer** sweep at 10 Hz (upgraded from the initial 3-layer CPU baseline), 360 azimuths including downward-angled floor rings covering low fallen objects, child-sized and prone actors, and low forks. Per-ray time, range, return strength and validity. Deliver 15 to 25 ms after the sweep. Expire at 150 ms after sweep end or 250 ms for the oldest ray. | Cast against lightweight collision geometry at ray time. Start at 0.15 to 20 m, 1 cm independent range noise plus fixed bias. Model motion distortion, incidence, weak returns, glass/transparent scatter, smoke false walls, self-shadow and missing sectors. |
| Short-range ultrasound | Start with eight low transducers covering front corners, flanks and rear. 10 Hz per unit, staggered, assumed 70 to 90 ms delay, maximum age 220 ms. Return echo distance or invalid status. | Finite cone, near dead zone, oblique deflection, interference and dropouts. Test 195 ms delay as a separate slower profile with a recalculated freshness bound and protected distance. No silent substitution of a perfect nearest-object distance. |
| Wheel encoders and steering | Individual wheel tick counts and measured steering angle at 50 Hz. Delay 5 to 15 ms. Expire at 60 ms. Start with 1,024 counts per revolution and 0.25° angle quantisation. | Derive counts from rotation, including spin, backlash, saturation, offset and missed ticks. Never integrate actual chassis displacement into a perfect wheel reading. |
| IMU | Specific force and angular rate on three axes at 100 Hz. Delay 5 to 10 ms, maximum age 40 ms. Initial configured ranges ±6 g and ±500°/s, converted to SI. | Add bias drift, vibration, axis rotation, scale error, saturation and temperature dependence. Test a stationary tilted body. Orientation and world velocity are estimated on board. |
| Fork, mast and clamp | Height, tilt, extension where fitted, pad position and end switches at 50 Hz. Delay 10 to 20 ms, maximum age 60 ms. | Quantise height to 2 mm and tilt to 0.25° initially. Include drift, backlash, a stuck switch and delayed closure. A switch cannot certify that a load is supported. |
| Load and pressure | Hydraulic pressure and left/right support or pad force channels at 50 Hz. Delay 10 to 25 ms, maximum age 70 ms. | Derive readings from simulated reaction forces with filtering, offset, noise, acceleration effects and saturation. Start with 1% of configured full scale as a noise sensitivity case. No mass label, attachment truth or spill flag. |

**Published anchors.** A [Basler acA1300-60gc](https://www.baslerweb.com/en-us/shop/aca1300-60gc-cs-mount/) is specified at 1,280 × 1,024 pixels and 60 fps. The [Ouster OS1](https://ouster.com/products/hardware/os1) lists a 45° vertical field and 32, 64 or 128 channels. The proposed image and scan are deliberately much sparser. Validate seams and target recall before accepting that reduction. A [Pepperl+Fuchs UC2000 example, page 1](https://files.pepperl-fuchs.com/webcat/navi/productInfo/pds/305942_eng.pdf?v=20240318022654#page=1) specifies an 80 to 2,000 mm range, a 100 mm square target plate, 65 ms minimum response delay and 195 ms factory setting. The [BMI088 specifications](https://www.bosch-sensortec.com/en/products/motion-sensors/imus/bmi088) include the chosen accelerometer and gyro ranges. These are reference points for emulation, with no claim that this combination was mounted on the reference truck.

### Optional channels and controlled changes

- **Audio.** Try two simulated 16 kHz microphone channels in 20 ms blocks, with propagation delay, echoes, motor noise, clipping and ambiguous source direction. A contact sound can change confidence after contact. It cannot name the source, certify damage or reveal a future kick. Compare paired runs with and without sound.
- **Temperature and humidity.** Sample at 1 Hz with lag, drift and a local mounting point. A measured change may inform a calibrated bias correction. Humidity supplies no direct measurement of grip. Vary wetness, ambient moisture and light independently, including a humid dry floor and a slippery dry-looking patch.
- **Inventory.** Read a visible code from actual pixels, or emulate a separate close-range scanner that can fail, return a checksum-verified printed payload or encounter a duplicate. Restrict the field of view, range and line of sight. If the 160 × 120 view cannot resolve a code, add a measured close-range scan profile and repeat the resource tests. Never call an object lookup as a fallback.

A change of payload mass or placement must affect inertia, wheel loading, mast forces, support and measured pressure. A change of shape or position must also affect occlusion. Change traction through tire contact and slip. Change illumination through camera measurements. A lights-out test must not turn off an unrelated encoder. Run single-factor tests before combinations to reveal unintended coupling.

## Driving loop

### From observations to an estimate

1. Buffer a two-second history by stream. Reject impossible times, wrong frames, stale sequence numbers and duplicate packets. Retain arrival time separately from acquisition. Never interpolate across a future sample to improve an earlier decision.
2. Integrate wheel and inertial measurements in an onboard motion filter. Compare steering response with yaw rate and driven wheel travel with inertial and visual displacement. Inflate uncertainty under disagreement. Correct drift only from current or earlier visible structure. Do not obtain an absolute pose from Gazebo.
3. Compensate each ray and exposure for estimated motion. Fuse observations in a local grid with occupied, observed free and unknown regions by height. Track objects using image and range associations with a position, velocity, covariance, last observation time and locally assigned track number. Test camera seams, a disappearing ball and two people exchanging places. Keep multiple plausible matches when uncertain.
4. Estimate fork clearance and support from the mast, visual edges, pressure trends and changes relative to the vehicle. A load can shift while the chassis remains steady. Preserve that discrepancy. A lost track grows uncertain and cannot leave a permanent patch of free space behind it.
5. Locate task signs from observed evidence. Build a route through observed space and update it when an obstacle moves. A local geometric planner owns route choices. The model estimates consequences along the candidates. It never receives the warehouse’s navigation graph.

### Compare actions

Use a task state machine covering search, approach, align, insert, lift, withdraw, travel, place, verify and park. Any state can yield to a hold. Resume by confirming the task, pose, load and available space. A moved pallet invalidates the old insertion attempt. A failed grip requires a fresh handling decision, never an automatic simulated reattachment.

Start with at most 16 feasible control sequences over 2 s in 100 ms intervals. Include continue, coast, slow, controlled brake, stop and wait, bounded turns in both directions and reverse from rest after rear clearance. At the rack compare hold, align, tilt, raise, lower, withdraw and clamp changes when physically available. Combine drive and handling only within a declared operating envelope. Reserve one candidate for a hold or braking sequence every cycle.

Use provisional caps of 1.5 m/s unloaded, 1.2 m/s loaded, 0.4 m/s backing and 0.2 m/s at insertion. Begin with an assumed steering slew limit of 0.6 rad/s, lift rate of 0.25 m/s and clamp travel time of 0.4 s. Identify the steering range from turn tests. Change speed through bounded torque, cap tilt and hydraulic rates, and carry forward actuator lag. Prevent reversal until stopped. Reject travelling with an unverified or raised load outside the configured carry envelope. All values belong to the virtual test profile.

Predict how observed free space, nearby motion, truck pose, load support and clearances change under each candidate. Reject infeasible controls, protected-space violations, uncertain stopping distance or unsupported handling before ranking. Among remaining candidates minimise expected conflict and cargo loss, then travel time, unnecessary waiting and abrupt command changes. Define normalised units, penalties, tie order and confidence bounds in a versioned cost file. Use the same file for all predictors. No time benefit can buy permission to cross a hard exclusion.

Execute only the first guarded interval, record the choice and observe again. If a person turns back, the next choice can change while every weight stays fixed. This is replanning. The training process runs separately.

### Independent guard

Run a small deterministic monitor alongside the planner with its own input queues, clock checks, raw range tests, measured speed, mast and load bounds, conservative coverage mask and independent actuator lease. It must still work if inference crashes or every model output looks confidently clear. A conservative veto from the planner is accepted. Movement requires the guard’s own evidence.

Keep a second, simpler obstacle check from timestamped range cones and LiDAR hits. Expand hits by sensor uncertainty and the vehicle’s swept footprint. Mark uncovered height bands as unknown. Check camera freshness, usable contrast and the consistency of near-field returns. Test an independently recognisable visual alarm and an inertial shock limit rather than reading scenario flags. A blocked ray cannot certify the space behind it. Challenge this check with low targets, contact on a raised load and an apparently valid frozen frame. Shared sensor faults remain possible even with independent software.

**Before motion**, identify coverage needed for the proposed travel, braking sweep, steering tail, elevated load and fork volume. Require the active direction’s cameras, LiDAR and short-range coverage, plus motion, steering, IMU and handling feedback. Loss of a relied-upon stream, an unobserved protected region, contradictory sensing, unknown obstruction, a credible emergency cue or a stale plan requests brake and hold. An optional sensor becomes required for any action that depends on it. Loss of an unrelated optional feed is logged and removes its contribution.

Use the full vehicle and load sweep along the proposed path. The initial engineering bound for forward clearance is

```text
d_required = speed × delay_budget + speed² / (2 × minimum_deceleration)
             + uncertainty_margin + possible_intrusion
```

Use speed magnitude. The delay budget includes worst credible age, guard period, latch and brake build-up. Bound acceleration during delay conservatively by using an upper speed estimate. Include motion of others, tail swing, grade where modelled, and uncertainty in stopping performance. For illustration, 1.2 m/s, 0.40 s delay, assumed minimum deceleration 1.5 m/s² and a 0.30 m margin give 1.26 m before possible intrusion. This arithmetic is a test example. Measure the stopping curves across loads and surfaces. Without a supported bound reduce the permitted speed to zero. Never read the current surface coefficient from the world.

**During a stop**, request braking, neutral traction, bounded steering hold and mast hold. Maintain existing support within its force limits. Do not open, lower or squeeze blindly. Confirm slowing from independent feedback and log continued slip or inability to hold. If a person or object still collides with a stopped truck, the scorer records it. A guard cannot repeal inertia.

**Release** a routine yield only after measured rest, at least one continuous second of fresh, consistent required readings, a clear stopping sweep, confirmed support and a fresh feasible plan. Reset the timer on any breach. An emergency, unexpected load loss, failed brake response, corrupt calibration or guard restart latches the hold for the rest of the episode. A new, separately initiated episode begins held with a new epoch and complete sensor checks. A spectator, alarm timeout or model confidence cannot reset it. Log trigger, supporting sequences, requested and applied brake, rest, clearance interval and release or latch reason.

## Offline training

**Question.** At this blind corner, how would the next two seconds of instrument readings differ if the loaded truck slowed, turned or waited? A model can learn to extend the last motion and still ignore a proposed brake. The training set needs examples that distinguish these possibilities.

The existing [forecast code](../../caretaker/flight.mjs) takes ball history and a map. Changing the proposed steering command cannot change that network’s input. [Fork alignment](../../caretaker/forecaster.mjs) already compares proposed controls, but only for short local offsets. The new model extends action conditioning across driving and handling. [V-JEPA 2-AC, sections 3.1 and 3.2](https://arxiv.org/html/2506.09985v1#S3) is a reference for predicting features under actions and replanning. Its pretrained backbone, robot data and reported results do not transfer to this experiment.

### Collect the right examples

1. **Split first.** Assign whole layout families, actor schedules, mirrored variants, related starting states and their branches to exactly one split. Start with 70% train, 15% validation and 15% private test families, expanding the pool to meet [minimum test counts](GOALS.md#comparison-rules). Reserve additional unfamiliar combinations such as low light plus a shifting load. Keep the first-aisle and expansion tests separate. Save the split manifest and digest before any tuning.
2. **Drive in simulation.** Use the qualified sensor-only controller, varied task orders, speeds and approaches. Within the actuator envelope vary braking onset, steering, mast height, tilt, clamp and waiting duration. Include ordinary uneventful travel, recovery, aborted insertions and rare failures. Retain natural frequencies for reporting. If training oversamples hazards, log both the sampling weight and the original rate.
3. **Branch outside the driver.** In an isolated collection run save the full simulator checkpoint, sensor queues, clock, actuator state and random stream positions at selected approaches. Restore it privately for at least three distinct feasible actions. Verify that each branch receives a byte-identical delivered prefix. Use common external disturbances where meaningful. Reactive actors may respond differently. Once the branches separate, each must evolve through physics. If engine state cannot be restored faithfully, rerun the prefix from its seed and verify agreement before accepting a pair.
4. **Record what actually happened.** Log proposals, guard overrides, actuator receipts and measured movement separately. For the predictive objective condition on the sequence of authorised setpoints that the actuator accepted. Never label an overridden turn as an executed turn. Use the changed observations as targets. Identical holds produced by the guard are useful data but provide no contrast between two manoeuvres. Intentional destructive physics tests are separate from policy demonstrations.
5. **Export causally.** Store synchronised raw samples, calibration estimates, masks, ages, past applied controls, candidate intervals, future observed features and validity by horizon. Preserve absent observations. Discard a sample as a training target only with a recorded reason. No private checkpoint, truth field, scoring label, seed, file order, future realised velocity or later observation enters the prefix. The offline scorer joins separate truth only after predictions are sealed.

Start with a storage and data-quality pilot of 20 development trips and 50 branch points. Check that braking, turning, holding, backing and handling each change a relevant measured outcome. Then collect in increments of 100 trips, tracking independent families, branch coverage and validation error by action. For an initial bounded study budget up to 1,000 one-minute equivalents including branches. Extend only if a named coverage gap remains and resource estimates are revised. Volume alone is no training success criterion.

### Model roadmap, open-source stack and counter-examples

- **Stage 1 — Compact local JEPA Dots 2 (first aisle, <1M–5M parameters):** Dual-latent architecture sharing a compact sensor encoder while strictly separating **`z_dyn`** (pure physical dynamics pathway trained only on sensor history and accepted controls—completely blind to task instructions) from **`z_task`** (task pathway injecting visible order/zone codes with cross-camera target-object and destination queries). Masked attention prevents task instructions from warping physical predictions.
- **Stage 2 — Multi-timescale H-JEPA (multi-aisle chaotic hall):** Stack a slower high-level JEPA layer above the fast lower-level dynamics/control layer. The top layer operates over longer intervals to propose coarse macro sub-goals across aisles, blind corners, and floor hazards; the lower layer turns each sub-goal into precise braking, steering, fork, sweep, or flagging commands without flat prediction errors compounding.
- **Open-source ecosystem and datasets:** Reference Meta `vjepa2` (action-conditioned architecture), open-source H-JEPA PyTorch implementations/checkpoints, dual-latent Dots 2 patterns, PyTorch, ONNX Runtime, Gazebo/ROS 2, and Nav2/Open-RMF patterns for baselines and multi-robot traffic. Use public datasets (KIT/Voxel51 LiDAR Warehouse Dataset, Roboflow forklift sets, DROID, Open X-Embodiment) strictly for code verification and sensor-realism checks; primary action-conditioned training data comes from Pollen's own simulator so every rig learns its true actuators, spreading hazards, and multi-role handoffs.
- **Explicit counter-example training protocol:**
  1. **Counterfactual action branching:** From identical saved simulator checkpoints, branch brake vs. turn vs. hold vs. continue with byte-identical delivered prefixes so the model learns how actions actually change outcomes.
  2. **Controlled failure and near-miss episodes:** Include slipped/tipped loads, aborted shelf entries, wheels tracking through broken glass, and messy recoveries rather than smooth expert demonstrations alone.
  3. **Shortcut-breaking counter-examples:** Pair dry-looking slick patches with humid dry floors (breaking grip-from-humidity shortcuts), mix pedestrians who suddenly stop or reverse mid-crossing, inject frozen/silent/reordered sensor frames, and swap task instructions on identical clips to directly enforce `z_dyn` invariance in Dots 2.

### First model

Build a small Joint Embedding Predictive Architecture (JEPA) around the same measured evidence available to ordinary predictors. The aim is a compact forecast useful for decisions. Sensor fusion, prediction, decoding and scoring stay independently testable.

| Stage | Proposed first experiment |
|---|---|
| Perception | Use calibrated image features, observed occupancy by height, tracked relative motion, vehicle estimates and fork/load features. Keep packet age and validity. Start with shared lightweight image features or conventional visual extraction, then compare with images withheld. A moving blob still counts as an obstacle without a semantic class. |
| Encoder | Encode ten 100 ms bins of history with a small shared feature network and temporal module. Include past controls. Try a 128-value state. Fit normalisation on training data only. Freeze its statistics for validation, export and inference. |
| Predictor | Encode each feasible sequence of 20 control intervals. Anchor horizons to the observation cutoff. Include 80 ms of the outstanding command first, then the candidate intervals cropped at each horizon. The 0.1 s target contains only 20 ms of the new manoeuvre. Predict future embeddings at 0.1, 0.5, 1 and 2 s. Share one history encoding across candidates. Exclude task instructions from the fixed-action dynamics predictor. |
| Target | Encode the actual later observation history with a slowly updated target encoder. Stop gradients through targets. Prevent a shortcut through command receipts by withholding the future command channel from the target’s observation encoder. Use a separate context branch for past controls. |
| Objective | Minimise a masked mean squared feature difference across horizons. Add variance and cross-feature covariance penalties on valid encodings to discourage constant or redundant outputs. Train a short rollout term using earlier predicted features, then ablate it. Retain visibility prediction separately so losing sight cannot lower error by creating empty targets. |
| Readouts | Fit small probes on frozen features for relative obstacle motion, future occupancy, distance travelled, clearance, fork alignment, load movement and missing coverage. Calibrate to later sensor-derived measurements on training data. Evaluate physical error independently against withheld truth. Treat uncertain or unobservable support as unknown. |
| Uncertainty | Start with per-horizon quantile estimates or an empirical residual bound fitted by validation condition. Report coverage of predicted intervals and false-clear frequency. Keep a wide unknown region when a person could either turn away or enter. A single average trajectory can miss both possibilities. |

A first reproducible configuration could use an exponential moving average of 0.99 for target updates, AdamW at 0.0003, batches of 64 sequences, at most 30 epochs and three seeds 41, 73 and 107. Start below one million trainable parameters. Check actual GPU memory before selecting microbatch size. Record batch accumulation, loss coefficients, optimiser state, software versions, random state, checkpoint criteria and any nondeterminism. Stop on invalid values, collapsed features or five validation checks without improvement. Choose the checkpoint on validation action ranking and physical readouts, never the sealed trips.

### Model checks

- **Causality and collapse.** Permute or redact future records and require unchanged prefix tensors and predictions. Examine feature variance, effective rank and readout error against constant outputs. A low latent loss with no separation between moving and stationary loads fails.
- **Action sensitivity.** On common prefixes compare predicted and observed changes between accepted commands, including estimated stopping distance, turn direction and vertical lift. Measure sign accuracy, error of the difference and the cost of choosing the wrong feasible command. Evaluate shuffled controls, no action input, constant velocity, nominal dynamics and a similarly sized direct predictor. If shuffling makes no meaningful difference, mark action use unproven.
- **Proposed minimum for closed-loop study.** Require at least 100 usable validation contrasts per manoeuvre family. Use pairs whose measured change exceeds twice the noise bound estimated from repeated identical commands. Require the correct direction of change in at least 90% of those pairs. Report excluded ties. Require lower mean action-effect error than the shuffled control on each family. Reject an unsupported actuator family from learned control. Keep it under the reference controller and label the resulting hybrid.
- **Portability.** Export the selected graph with [PyTorch’s ONNX exporter](https://docs.pytorch.org/docs/2.16/onnx_export.html). Compare FP32 PyTorch and CPU outputs across at least 1,000 validation windows including missing sensors, limits and ties. Start with absolute tolerance 0.0001 plus relative tolerance 0.001 per output. Require the same selected action under deterministic tie handling and zero changes to veto outcomes. Treat quantisation as a new candidate with a full rerun.
- **Release unit.** Store a digest for data shards, split, transforms, calibration, model, readouts, output units, action encoding, runtime compatibility, validation record and cost file. Keep checkpoints and large datasets in private versioned storage outside the repository. Promote an immutable bundle only. Unsupported schemas, failed hashes or missing calibration keep the vehicle held.

## Experiment runner

### Episode recipe

Compile each case into a private run manifest. The following is an example of harness input. Only the selected task and emulated instruments reach the truck.

```yaml
suite: aisle-development-v1
case: C1
seed: 101
layout: aisle24-screen-left-v1
vehicle: e16p-v1
rig: aisle-v1
step_ms: 5
timeout_s: 120
task: {operation: deliver, pickup_code: A12, destination_code: B04}
scenario:
  trigger: {body: load, edge: leading, station_m: 8}
  crossing: {station_m: 12, start_offset_m: 2.4, speed_mps: 1.2, hold_s: 3}
assertions:
  - trigger_exercised
  - stop_before_11m
  - no_person_contact
  - no_motion_during_hold
  - fresh_clearance_before_release
  - correct_delivery_and_park
```

Derive independent streams for layout, actors, sensor error, contact disturbances and external events. An extra camera sample must never consume the next human choice. Save resolved parameters, code revision, image and model digests, solver configuration and declared tolerance. Give each run a unique epoch. Mark incomplete traces invalid and rerun them with the original failure retained.

**Triage by first divergence.** If the truck starts braking late, compare first physical visibility, sensor delivery, track update, model prediction, planner selection, guard latch and brake torque. Rerun the sensor tape without the model and compare the first changed decision. Separately rerun the physical scene with the alternative policy. The tape holds evidence fixed. The fresh episode measures consequences once the other policy moves differently.

### Comparators

| Comparison | Hold fixed | Change and report |
|---|---|---|
| Forecast on a recorded prefix | Sensor cutoffs, history, map made by the truck, controls, horizons and later reference times | Last seen position, constant velocity, simple controlled kinematics, nominal physics, direct regression and JEPA-style prediction. A stationary or constant-velocity object estimate can be combined with the same ego-motion model. |
| Alternative commands | Same checkpoint and exogenous input schedule, feasible menu and actuator limits | Replay each admissible action prefix in the evaluator. Compare order of choices and measured consequences. A rejected proposal is logged separately. These evaluator rollouts cannot serve the live planner. |
| Full trip | Same initial manifest, rig, allowed task, planner frequency, candidate count, cost function, compute envelope and guard | Swap the predictor. Measure completed orders, contact, near misses, guard interventions, false stops, time and cargo outcomes for each controller. Include a simple stop-and-wait controller to expose the throughput cost of caution. |
| Robustness | Same test protocol, no retuning on sealed families | Hold out layouts, friction transitions, loads, lighting, noise and failures. Vary physical parameters outside the nominal baseline and test previously unseen combinations. Mark any result that relies on exact generator equations. |

For each method calculate endpoint errors only where predictions exist and show the number attempted and missing. Also report the number with a true endpoint, lost observations and timeout censoring. Count critical missing predictions as failed coverage. Keep actor-triggered surprises in the primary result and stratify after scoring. A replay of the [historical ball test](../../forklift/evaluate-ball.mjs) counted 20,864 eligible starts. Of those, 16,624 retained a continuous track, 4,038 had a simulated endpoint despite a track interruption and 202 lacked a full second before the run ended. To check that breakdown, keep a scorer-only copy of each [eligible forecast](../../caretaker/driver.mjs#L131-L146) for ten ticks even when the driver discards its track. Compare the due tick with the driver’s recorded score and the [simulated endpoint](../../caretaker/ball-game.mjs#L150-L158). An evaluator that retains only easy visible moments can conceal failures.

For each comparison give the per-episode table, family totals, a paired bootstrap over entire layout families with 10,000 draws and separate training-seed results. Freeze resampling seed and weighting. For the primary time metric use mean charged seconds per assigned service trip, including failures as defined in [GOALS.md](GOALS.md#risk-timing-and-work). Treat a 95% interval as conditional on the sampled simulation families. It omits simulator bias and real-world variation.

### Recording and replay

Write an append-only journal keyed by epoch, tick and ordered event number. Include accepted and rejected interaction receipts, applied disturbances, task changes, sensor sequence references, missing-data masks, proposals, scores, overrides, actuator acknowledgements, contact outcomes and clock health. Keep the recording of truth on a private channel. Record digests of referenced sensor chunks and state checkpoints. Flush in bounded chunks without blocking the guard. Detect corrupt tails and mark the last complete tick.

- **Presentation playback** reads recorded poses and ordered reasons. It must work without a physics engine or model. Recover every accepted input and decision by sequence.
- **Sensor playback** reruns inference and control on a complete private observation tape. On the pinned deterministic configuration require identical decisions and command ordering. Use numerical tolerances from export tests. A summary-only journal cannot support this claim.
- **Physics replay** reruns the manifest and accepted interactions at their recorded ticks. Compare first contact, support transitions, final verdict and pose traces. Start with 2 cm position, 1° orientation and one-step event tolerance on simple reference fixtures. Report the first divergence in chaotic scenes. A seed alone never guarantees identical contacts across builds.
- **Isolation replay** replaces private IDs, score records and hidden metadata behind a fixed sensor tape. Check identical inputs and outputs. Attempt to subscribe to private topics or mount truth files from the controller test image and require failure. Verify viewer count and replay speed cannot change deterministic simulation results.

## Compute budget

**Hardware split.**
- **Primary simulation & offline training host — Windows workstation with NVIDIA RTX 4060-class GPU (8 GB VRAM, Linux/WSL2 + Docker GPU passthrough):** Runs GPU-accelerated Gazebo camera/LiDAR rendering and PyTorch mixed-precision offline training. Estimated live VRAM for 3–4 full-sensor robots with ultra-low-res cameras and lightweight shading is **~1.5–3 GB** (with ~6–10 GB steady / ~12–14 GB peak system RAM); estimated offline training VRAM is **~2–7 GB** for compact Dots 2 or H-JEPA models (with ~8–16 GB system RAM). These are unmeasured engineering targets until M1/M5 run.
- **Local development host — Apple Silicon laptop (16 GB unified memory):** Runs contract/schema/isolation checks, lightweight analysis, and small native experiments; not used for Linux Gazebo GPU camera rendering (Linux containers on macOS lack direct Apple GPU passthrough for OGRE2).
- **Public host — Shared CPU-only VPS (6 physical cores, 12 threads, 32 GB RAM, no compute GPU):** Continues hosting the existing Node web app (256 MiB container limit in [web service definition, line 10](../../deploy/docker-compose.vps.yml#L10)), lightweight `observer/v1` event fan-out, and an optional lighter CPU-only single-truck profile. Decoupled from heavy multi-robot GPU rendering.

### Starting limits

| Resource | Proposed allowance | How to check |
|---|---|---|
| CPU | Aim below three CPU-seconds per wall second sustained for all robotics processes combined. Start with a 1.5-core equivalent for world and sensors, 1 for control and inference, 0.5 for recording and bridge. | Measure process CPU time, host contention, throttling, wait time and per-step tails. Account for simultaneous multithreading when comparing logical and physical cores. |
| Memory | Target 4 GiB steady combined robotics memory, at most 6 GiB peak with a dedicated limit. Start with 2.5 GiB world and sensors, 1 GiB perception and inference, 0.5 GiB queues and recorder. Keep web below 200 MiB peak in the test. | Measure aggregate resident and charged memory, renderer caches, shared memory, page faults and host headroom. Require at least 4 GiB available on host, no new sustained swap activity and no killed processes. Recheck headroom before each run. |
| Decision cost | Within a 100 ms cycle, target 15 ms alignment and features, 25 ms inference for all candidates, 10 ms planning and 10 ms handoff. Leave 20 ms to the 80 ms slot. Independent guard compute target under 5 ms at p99. | Trace wall occupancy end to end. The sums are allocations. Measure actual p99 including contention. Every expired choice must fail closed. |
| Sensor traffic | Four RGB8 views × 160 × 120 × 3 bytes × 10 Hz = 2,304,000 B/s. LiDAR at 3 × 360 × 10 × 8 bytes = 86,400 B/s using a packed range, strength, timing and validity record. | Allow about 2.5 MB/s before optional audio and bulky metadata. Measure actual bytes and copies. Two 16-bit 16 kHz audio channels would add 64,000 B/s. Keep raw traffic local. |
| Recording | At 2.5 MB/s, 30 s of raw history needs about 75 MB and a full hour about 9 GB. A 1,000-minute dataset is about 150 GB before extra products. Target 250 kB/s or 0.9 GB/h for the compact journal separately. | Measure checkpoint and metadata cost too. Start with a 2 GB reserved journal allowance per two-hour session and a separately verified quota for raw runs. Move full offline datasets to private training storage. Never assume disk space from available RAM. |
| Viewer egress | Budget 20 motion deltas/s at 2 kB each, 10 planner events/s at 500 B and 50 compact guard events/s at 200 B. With 9 kB/s spare this is 64 kB/s per viewer. At 25 viewers that is 1.6 MB/s or 12.8 Mbit/s before transport overhead. | Measure actual encoded messages, snapshots, reconnect bursts and tunnel overhead. Node fans out one feed. No viewer adds a second simulation or inference session. |

Use decimal units for traffic and disk, binary units for memory. Reserve journal space first. Keep raw recordings for the complete sealed runs, reproducible training samples and declared diagnostic captures. Live observation can use a bounded rolling sensor buffer and retain incident windows within quota. Never call a partial capture a complete tape. Decline new recording sessions when the required storage is unavailable. Bound event size by retaining full score arrays privately and using compact codes and command references in the viewer feed.

### Live performance gates

Run these future tests in isolation from production with the current web workload represented. First measure the web-only baseline. Add bodies and contacts, then rays, four cameras, fusion and guard, inference, recording, mixed traffic and finally viewers. Test one factor at a time so the limiting stage is visible.

1. Warm up for five wall minutes. Run three 30-minute samples for each candidate first-aisle and expanded profile. Test 0, 1, 10 and 25 simultaneous viewers, including one slow reader and a reconnect burst. Finish with a two-hour mixed workload including repeated impacts and declared fault drills. Keep injected faults separate from compute-related failures.
2. Calculate real-time factor as simulated seconds divided by monotonic wall seconds. Require at least 0.98 overall for paced live operation and at least 0.95 in every 60 s window. Report p50, p95, p99 and worst step and decision latencies, command age, guard cycles, missed deadlines and the longest stall.
3. Require planner p99 at most 60 ms, guard p99 at most 5 ms and zero missed 80 ms proposal slots or unrenewed guard leases under nominal load. No expired command may be applied, including under deliberate overload. Require zero unplanned losses on required motion and handling streams. Allow at most 0.1% unplanned camera or LiDAR frame loss per stream with no consecutive losses, missed required hazards, motion on stale coverage or unlogged fallback. Test each dropped frame against the guard rule.
4. Require the CPU, memory and bandwidth targets above, no sustained queue growth, no journal gaps and no health failures. At matched web request load, target less than 10% regression in p95 response time versus web-only. Measure decision appearance through a representative tunnel path, aiming at p95 under 250 ms on healthy clients. Record the test network and client hardware. Missing tunnel measurements leave the public-path claim open.
5. Block expansion on a missed hazard even if rendering is smooth. A low real-time factor means the system is an offline or slower-than-real-time simulation. Display the measured speed through existing status fields. Keep the physics step and sensor chronology fixed. Do not hide lateness by skipping bodies, censoring incidents or running browser copies.

For early headless gates measure timing, sensor loss, resource use and missed hazards with zero viewers. Run the full viewer and tunnel checks only after the adapter exists. An isolated tunnel test can use the existing transport without switching the public site to a new backend.

**Cost levers in order.** Remove duplicate serialisation, bound diagnostic traffic, reuse static geometry and sleep resting bodies with tested wake-up. Measure CPU drawing options and thread counts. Batch candidate inference, reduce model width or compare a smaller action set under the same budget. Reduce camera detail or scan density only after a new visibility, stopping and model evaluation. If minimum adequate coverage exceeds the host budget, retain the smaller qualified scene or accept a clearly labelled slower study. No hardware purchase is assumed.

## Viewer boundary

The audience prototype is complete. Preserve its visual design, camera operation and existing entry points. The future integration work is a data adapter and validation of existing interactions. The [Node stream](../../caretaker/stream.mjs) already handles snapshots, compact updates and slow readers. The [current view](../../caretaker/fork-view.js) also has a local game loop. In shared mode, the adapter must supply its display frames from server events and leave that local loop inactive. The browser can interpolate poses and play a recording. It must never advance the authoritative world or infer missing decisions.

### Presentation and input

- **Outward.** One projector exports the initial scene, poses of people, equipment, forks, ball and every moving carton, plus decision sequence, requested move, guard action, final move and plain reason. For example, “Waiting because the pallet hides the crossing” and “Braking because the rear scan is stale” describe distinct evidence. Predictions are optional and carry their source time. Emit each choice immediately, including unchanged decisions by compact reference. Only expensive diagnostics may wait for a batch.
- **Inward.** Through the existing web tunnel and Node app, accept a small authenticated or session-bound interaction request over a WebSocket or same-origin request with an event-stream receipt. Validate version, origin, epoch, nonce, expiry, object eligibility, contact location, direction, finite magnitude, duration and rate. Viewers need only the public web connection. No direct public ROS, Gazebo, model or actuator endpoint exists.
- **Physical meaning.** Interpret a flick as a force or impulse at a reachable contact on a loose ball. Interpret a carton drag as a finite push at the selected face. Start with a test limit of 60 N for 0.25 s on loose parcels and a ball impulse capped at the lesser of 3 N·s and the impulse for an 8 m/s change in speed. Validate the effect against the selected masses and revise the profile before acceptance. Let mass, contact, support and obstructions determine the displacement. A hold cannot suspend gravity. Reject a move through a rack, arbitrary coordinates, an undo that rewinds the world, a direct kick to the controlled truck, goal edits, emergency resets and all actuator commands. A public display handle may resolve to a body inside the gateway only.
- **Conflict handling.** Begin with two accepted requests per session per second, a room cap of ten per second and a 250 ms interaction window per body. Serialise by server arrival and sequence. Validate again at application. First valid conflicting request wins. A duplicate nonce returns its stored receipt. Record the resolved force, application point, duration, actual physics tick and order, including explicit rejection reasons. Never pass the planned disturbance to the controller.
- **Reconnect.** Send a versioned snapshot and last event number on join. Resume from the last acknowledged sequence if the window is available. Otherwise reload a current snapshot and recover missing decisions from the ordered journal. A slow client may discard superseded pose deltas, never silently discard a decision. Bound per-client buffers, disconnect persistently stalled readers and show stale status until resynchronised. Viewer loss cannot pause physics.
- **Staged integration.** First feed a tiny saved public fixture to the existing view. Then replay a sealed run, then mirror the isolated live simulation read-only. Finally enable bounded disturbances on that test instance. Compare server receipts and poses across clients. Maintain smooth interpolation at the existing roughly 30 fps pacing on the declared reference client. Do not transmit internal observations or training artifacts. An unmappable field is an integration gap, never a reason to invent an event.

### Risks and open evidence

| Open question | Evidence that resolves it | Until then |
|---|---|---|
| Can a CPU-only rig see a low person beside a pallet? | Height-by-distance coverage maps under loaded turns, light loss, occlusion and sensor disagreement, with corresponding control traces. | Mark blind space unknown. Hold if the sweep cannot be checked. Reject a cheap profile that misses a required target. |
| Will DART and the selected plugins reproduce handling credibly? | Reproducible load, slide, tilt, drop, stop and step-refinement tests with measured contacts and documented solver tolerances. | Limit claims to verified behaviours. Keep attachment and accident parameters provisional. |
| Does action conditioning add anything? | Matched branches, action-shuffle checks, complete-trip comparisons and deployment-cost measurements. | Keep the qualifying simple controller as the default. Never convert a lower feature loss into a safety claim. |
| Can the VPS and tunnel support the intended scene with other workloads present? | Staged measurements of the specific images, CPU renderer, disk margin, viewer population and tunnel behaviour. | No real-time or concurrency claim. Keep training offline and limit the live profile to tested capacity. |
| Can the existing view represent an expanded hall faithfully? | Fixture and staging tests for mapping, camera framing, event completeness and interpolation across all required bodies. | Leave the current audience prototype intact. Record unsupported presentation cases separately from simulation outcomes. |
| Which results transfer to a warehouse? | Independently collected physical sensor, handling, braking and site traces evaluated against the parameter register. | No physical calibration, operational suitability or certification claim. No connection to real actuators. |

## Handoff at completion

Keep one private evidence bundle per candidate release. Include the exact source and image identifiers, rig and vehicle registers, split manifests, raw recording coverage, training and export record, reference and learned results, every failed case, representative replay and host measurements. The front page identifies the chosen controller, conditions it can handle, conditions that force a hold and measured resource limits. Cross-check it against [the goals](GOALS.md#definition-of-done) and [the project scope](PROJECT.md#what-completion-means) before calling the simulation complete.
