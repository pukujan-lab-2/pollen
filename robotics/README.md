# Pollen Robotics — Isolated Digital Twin Runtime

The local MuJoCo warehouse uses Pollen’s existing forklift page, models, cameras and controls. The Node image builds separately. The hosted stack also needs the warehouse service and its six ONNX files. See [integrated startup](../README.md#run-locally) to run Pip and the warehouse together.

## Watch a shift

From the repository root, run `make -C robotics viewer` and open [the forklift lab](http://127.0.0.1:18455/forklift). The viewer needs the root web dependencies (`npm ci`) and a Python 3.12 environment in `robotics/.venv` with the dependencies in [pyproject.toml](pyproject.toml).

Four trucks work in one continuous shift. Truck 1 receives pallets from A12 to B04. Truck 2 puts stock away from C08 to D06. Truck 3 dispatches orders from E02 to F10. Truck 4 takes garden orders from G01 to P01. Twenty people cross the hall, including eight runners and eight pickers who shuttle loose parcels between the floor and packing stations. Crates can fall, glass can scatter and lights can fail while other incidents are still unfolding.

Workers choose destinations at racks, packing stations and across the open floor independently of the trucks. Urgent errands can still send someone across a busy aisle. Workers replan around nearby trucks and pickers approach loose cartons from the exposed side. The physics engine still resolves contacts and the report records them across the fleet.

Select **1**, **2**, **3** or **4** to switch the camera and report together. **Labels** shows the selected truck’s planned path and nearby objects. Tap the map to enlarge it, or use **Follow → Whole floor**. **Push carton** applies a bounded force to the selected truck’s pallet. Switching views and reconnecting leave the shift running. Open **Inventory & shipments** in the report to see reservations, assignments and recent transfers. Restarting the server starts a fresh shift and reloads posted inventory when a storage directory is configured.

MuJoCo computes lift, tilt, suspension, collisions and load motion. A clamp secures each pallet inside the fork pockets. The physical delivery counter records shelf contact. The stock ledger also requires a stable load and withdrawn forks. The brush routes around trucks to reach glass. The flagger moves beside a spill and retracts its arm before moving or when a truck comes close. Pedestrians use simplified bodies, programmed goals and local avoidance. The cab views are 3D spectator cameras. The live server estimates visual signals from each rig’s geometry and lighting without rendering per-truck RGB streams.

Each truck has its own instrument history, planner and brake guard. The planner starts with a surveyed aisle map, an initial pose and a work order with shelf heights. It uses wheel, gyro and marker readings to localize, and searches 360° LiDAR scans to pass persistent obstructions. Moving people, other trucks and obstacles must be sensed. Scoring has access to the physical scene and runs outside the decision loop.

### Compare controllers

**Sensor report → Compare controllers** shows the current shift. **Rotated trial** opens [three recorded three-truck runs](evaluation/reports/warehouse-comparison.json) of 320 simulated seconds each. Every controller works each job once, starting from seed 73001. Traffic responds to the trucks, so later observations can differ. This is one simulated traffic schedule. It cannot establish a safety advantage. Close the report with **×** or **Escape**. Small screens start with it closed.

| Truck | Controller | Authority |
| --- | --- | --- |
| 1 | H-JEPA | Compare the planned command, 45% speed or lift, and a hold |
| 2 | JEPA Dots 2 | Same options and thresholds with its own forecasts |
| 3 | Sensor rules | Use the base plan directly. The observer still scores both forecasts |
| 4 | H-JEPA | Same options as Truck 1 on the garden route |

Every 100 ms the two learned controllers compare the plan, a slower command and a hold. Each uses its own [surround predictor](evaluation/reports/surround-dynamics.json) to estimate how close observed surfaces will come to the truck, forks and clamped load. Three recent scans, wheel speed, gyro and mast readings feed the predictor. It estimates relative motion at 0.25, 0.5, 1 and 2 seconds for each proposed action. The controller checks intermediate positions too. It can slow or hold motion in either gear or during a lift. The separate one-second front forecast and loaded-turn and pressure limits remain in effect. **Decision and load** shows the last model change the guard accepted. A matching independent brake veto receives no model credit.

All four trucks run the same independent guard every 20 ms. It checks nearby 3D returns against the body, forks and load, including the space underneath. It checks closing gaps and the curved stopping path for both the proposed command and measured motion. After a clearance stop it requires one second of fresh, clear scans at rest. **360° gap** is the nearest measured surface gap. It can differ from the gap during a turn or stop and from the sensor-centred front and rear ranges.

The surround predictors trained on synthetic moving points and simulated truck motion, without warehouse encounters. The training report measures position errors on held-out synthetic histories. It does not establish safety in traffic. The scan uses sampled elevation bands, a low forward fan and returns within 5.5 m. Occlusion, false returns and ambiguous motion can all affect decisions. The simulator filters the truck's own geometry, its attached cargo and the designated deck and pallet during aligned docking. Controllers receive measurements without scene identities.

The receiving truck encounters a 740 kg load with a lighter label every fourth lot, starting with its first pallet. The 500 kg interlock, gradual support check and label tolerance of 45 kg are common to all four trucks. The mast measures combined support from simulated constraints, actuator pressure and lift velocity. A refusal can happen on partial support. The observer records actual mass separately. This tests rigid loads with simulated instruments, without independent left and right gauges or a liquid model.

**Person encounters** start within 2.75 m of a truck's centre, within the 0.50 m surface margin or on contact. They end after one second clear. Every 5 ms a separate observer measures physical separation, relative closing speed and motion at the closest point. A closing gap under 0.50 m without contact counts as a near miss. A contact or closing breach with the relevant truck, fork or load surface moving at least 0.05 m/s fails the encounter, even during braking. Stationary cases go to review. A person can approach a moving truck and touch it after it stops. That encounter fails and the contact itself is logged as stationary. These labels describe motion without assigning fault.

The guard count tracks distinct command overrides. **Pallet checks** score pickup decisions including refusals. **Delivery jobs** require shelf support within five minutes without a moving contact or closing breach, rack strike or load failure. A later delivery can still increment throughput after a job has failed. Refused pallets are counted separately. Pass rates exclude open cases and reviews. Time savings never select a controller.

### Read the forecasts

Every 100 ms, two trained ONNX models evaluate each truck separately. They use ten samples of 52 sensor features, including ranges, motion and camera summaries, plus the approved speed and steering. **JEPA Dots 2** predicts future sensor representations directly, with its task branch excluded from the export. **H-JEPA** first predicts a two-second representation and uses it to refine the shorter-term estimates. Both estimate front range and displacement at 0.1, 0.5, 1 and 2 seconds.

**Sensor report** shows the one-second front range, measured from the sensor. **Avg. error** is the mean absolute difference in metres between earlier forecasts and this truck’s front LiDAR readings one second later, across this shift. The command can change during that second. The score measures the forecast in live traffic. Neither model identifies pedestrians or calculates a collision probability.

**Missed front readings** measures the fraction of front readings below 2.23 m that lacked a one-second warning. **Front false alarms** uses the remaining readings as its denominator. The sensor reference repeats its last range for these plots only. The [load predictors](evaluation/reports/load-dynamics.json) use five instrument samples and a candidate action to forecast fork travel, pressure and lateral acceleration estimated from speed and yaw rate. **Incidents and interventions** shows mean absolute errors only when the same command ran for the full second. For pressure and lateral acceleration it compares the larger of the two readings at 0.5 and 1 s. Model change counts refer to 10 Hz decisions.

### Review a contact

An independent observer checks every 5 ms for a positive contact force between a person and any forklift, its forks or its attached load. Repeated touches by the same pair less than half a second apart count once. A contact can also occur when a person walks into a stopped truck. The count excludes near misses, ordinary braking and loose parcels. The floor marker lasts five seconds and the latest contact stays in the report across camera changes and reconnects.

**Before contact** compares the last scan with forecasts issued one second before that scan, when available. **Save log** downloads the latest 50 contacts from [the local log](http://127.0.0.1:18455/api/failures) with simulation time, truck, person, contact point, velocities, brake command and up to two seconds of preceding readings. The server appends every event to `robotics/artifacts/failures/<run>.jsonl`. Each restart begins a new shift and preserves the previous files.

See [../docs/warehouse-twin/PROJECT.md](../docs/warehouse-twin/PROJECT.md), [../docs/warehouse-twin/GOALS.md](../docs/warehouse-twin/GOALS.md), and [../docs/warehouse-twin/IMPLEMENTATION-PLAN.md](../docs/warehouse-twin/IMPLEMENTATION-PLAN.md).

### Record and compare shifts

The configured local viewer records all four trucks to the [Pollen workspace](telemetry/README.md). Its safety controller never reads the database. The recorder keeps the proposed action, the command after the guard, and the one-second prediction separate. That distinction matters when investigating whether the truck had already braked. Historical contact clips cover only the two seconds preceding a contact.

## Commands

```sh
make -C robotics m0                  # Run contract, truth-leak, guard & isolation checks
make -C robotics contracts-test      # Run golden fixture & validator test suite
make -C robotics isolation-test      # Verify strict web/sim/controller separation
make -C robotics viewer-test         # Check shared delivery, incidents and browser API
make -C robotics train-load          # Train and export both auxiliary models on an isolated simulated rig
make -C robotics train-surround      # Train and export both 360° motion predictors on synthetic histories
make -C robotics compare-warehouse   # Repeat the three rotations without changing the live shift
make -C robotics m1                  # Run local MuJoCo physics tests
make -C robotics web-regression-test # Run existing root web checks unchanged
make -C robotics sim-build-rtx4060   # M1: build isolated GPU Gazebo image (needs Docker + NVIDIA)
```

The viewer loads `h_jepa_dyn.onnx`, `jepa_dots2_dyn.onnx`, `h_jepa_load.onnx`, `jepa_dots2_load.onnx`, `h_jepa_surround.onnx` and `jepa_dots2_surround.onnx` from `robotics/artifacts/checkpoints/`. These local artifacts are excluded from version control. The original driving dataset and training targets are `m4` and `m5`. An unavailable forecast causes a hold when that model is required. The trial refuses to publish results if a predictor is missing.
