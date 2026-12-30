# Pollen’s forklift lab

[Start a sensor run](https://pollen.design-bakery.com/forklift) · [Compare ten routes](https://pollen.design-bakery.com/forklift#trials) · [Watch Pip](https://pollen.design-bakery.com/)

**Today** · The server runs shared deliveries. Your browser runs a private experiment when you open **Sensor run**. Both use JavaScript physics. The [three views](../docs/architecture.md#three-views-of-the-warehouse) show different parts of the lab.

**Future goal** · Could a loaded truck brake in time for someone emerging from a blind aisle, then finish the order? The [warehouse digital twin](../docs/warehouse-twin/PROJECT.md) would run 3D physics on the server, give the driver only emulated sensor readings and its own feedback, and check each move with an independent guard. The [crossing test](../docs/warehouse-twin/GOALS.md#one-test-in-full) and [implementation plan](../docs/warehouse-twin/IMPLEMENTATION-PLAN.md) describe future work.

![Four blue trucks replay different routes through one warehouse](../caretaker/previews/forklift-trials.png)

## Which run am I watching?

| View | Question | Where to look |
| --- | --- | --- |
| Sensor run | Can the truck keep its load when someone kicks the ball? | Flick the ball across the aisle and open **Sensor report**. This run is private. |
| All rooms | Which path clears the boxes and completes delivery? | Choose a room and open **Trial report**. The first batch comes from the shared server. |
| Home lab | What happens when Pip needs supplies? | Blue shows selected rehearsals. Yellow carries the accepted order. |

## What does JEPA predict?

Pollen’s five small models use a joint embedding predictive architecture (JEPA). Each was trained offline on simulated examples. An encoder turns measurements such as the spacing between two reflectors into a short list of numbers. A predictor estimates how that representation will change. The controller uses the estimates to compare actions or anticipate motion. The simulator measures the actual outcome.

| Model | Learned parameters | What it estimates | Used in |
| --- | ---: | --- | --- |
| [Fork alignment](../caretaker/forecaster.mjs) | 1,749 | Final offset for 125 control choices, half a second ahead | Route trials |
| [Aisle clearance](../caretaker/trials.mjs) | 1,749 | Where a carton will be relative to the truck after braking | Route trials |
| [Inspector](../caretaker/walker-model.mjs) | 1,765 | Six future positions up to 1.5 seconds ahead | Crossing trials, sensor runs and shared deliveries |
| [Ball](../caretaker/flight.mjs) | 5,872 | Free flight, bounce and roll out to three seconds | Sensor runs and shared deliveries |
| [Shelf fit](../caretaker/fit.mjs) | 1,765 | Space around a carton for each proposed lift | Shelf transfers |

The five networks contain 12,900 weights and biases in total. They run with fixed weights on a CPU. Alignment, aisle clearance and shelf fit already take proposed controls as inputs. The inspector and ball models take a time horizon. Changing the proposed steering angle alone won’t change where they predict a person or ball will go.

In a private run, [virtual sensors](../caretaker/instruments.mjs) supply measurements. [The driver](../caretaker/driver.mjs) plans a route geometrically and applies rules for yielding and braking. QR decoding, box motion after impacts and the damage indicator use separate algorithms. The proposed [driving model](../docs/warehouse-twin/IMPLEMENTATION-PLAN.md#driving-loop) would compare how different sequences of commands change what the truck expects to sense next.

## Shared dispatch

The blue room is a rehearsal. The server tests ten paths to each bay as soon as the warehouse changes. The yellow truck delivers one carton when Pip orders supplies. Pip needs empty hands at the computer, collects the fastest passing route from the blue room and loads it at the warehouse console. The controller checks the layout and tests the chosen route again. Pip can collect the carton only after the truck has parked.

Every five minutes between shared runs, a restocking cart drops three cartons across the warehouse floor. Both rooms have their own ball and four or five inspectors. The live controller and the browser replay their motion from the same seed and dispatch clock. Width, shelf positions, shelf angles, lift heights, approach speeds and floor grip can change. Layouts are reproducible from the time interval. Changes wait for a pending dispatch or delivery to finish. A stale route needs a fresh check. If all paths fail, the planner retries at lower speed and Pip waits for a fresh layout if necessary. In the shared warehouse, fallen cartons stay in place until the next restock. The truck yields to the inspector during a delivery. It cannot pick up fallen cartons.

## Compare the ten routes

Choose **All rooms** in the forklift lab. Four rooms replay the same warehouse at a time. Select any truck to stay with its route. The front, left, right and rear cameras share the same replay clock. The minimap stays north-up as you switch cameras. Labels and the map use simulated positions for viewers. Trial report compares predictions with independent measurements across all ten routes.

Choose Move a box and block a working route. The browser loads the trained models on demand and runs a fresh batch on a local copy. No LLM request, changes to shared supplies or writes to the journal occur. The shared replays use results the server computed for the current layout. Each trial starts with a planned path. The inspector can change how long the truck takes to complete it.

## Drop a ball

Opening the [forklift lab](https://pollen.design-bakery.com/forklift) starts a private supply run with a moving ball. Choose Drop again for a fresh throw near the inspector. Next layout keeps the ball in play. A flick throws the ball along the final part of the drag. A short arrow previews its direction. The throw speed tapers to zero after holding still for 410 ms. Tap the floor for a straight drop. Racks and walls block the ball up to the drop height. The simulator checks the path between samples and reflects the ball off the angled face it strikes. A high throw can still clear a floor carton.

After 60 seconds at rest, a new ball drops near the inspector with randomized speed, direction and spin. An inspector within 5.6 m can ignore the ball, change their mind, or pick it up and carry it before a shot. Kicks vary in power and can target a carton or the moving truck.

A low ball rolls under elevated cargo. A closing impact of 3.65 m/s can spill an unsecured carton. The controller can close the clamps while stationary, reversing or yielding. A nearby ball, a possible kick or an approaching shot triggers the pads. They take 0.32 seconds to close and hold for 0.8 seconds after the risk clears. Full grip raises the spill threshold to 6.8 m/s. Recovery takes 3.2 seconds.

In the private run, grip cycles automatically every minute of simulated time. The shared warehouse changes grip with its layout.

### Parcel scans and headroom

Tap a carton to open its QR card or follow the code with a phone. The link describes the parcel type, ID and height. It excludes all private session data. Opening it leaves the truck's observations alone. An unread carton shows ?? until a camera sees its printed face within 6.5 m and 55 degrees. The visibility check uses simulated depth, orientation and occlusion. A conventional QR decoder then reads a clean, rectified copy of that print. This is a simulation of the optics. It does not run object recognition on video. The truck remembers codes by physical track and checks a new carton separately.

In the private test, each bay has three slots on each of two levels. A delivery frees one slot. A floor carton must have a matching QR, an empty cell in that bay and enough overhead room. A fork switch confirms the transfer. In the shared lab Pip requests a supply run with a specific pickup cell. The shared runs can use every cell and leave the floor obstacles in place.

The clearance predictor trained on 24,000 simulated lifts. It consumes the observed carton profile, free space and proposed motion. A probe estimates headroom and lateral margins. The controller tests lifts from 24 down to 8 cm in 4 cm steps and chooses the highest with at least 4.5 cm of predicted headroom. The private simulator also checks actual height and edges before transfer. On 2,000 held-out simulated lifts the mean absolute top error was 1.39 mm. Of 1,928 accepted choices, 10 had less than 4.5 cm above them. Direct subtraction is exact when the gap and lift are known exactly.

Drag a carton to change the approach or use Undo to open a gap. These edits stay in the viewer's browser.

## Why the blue room crashes so often

The blue room on the home page cycles through two measured rack impacts and a checked delivery when available. Challenging examples can use alternate controls on a clear route. This selection is independent of the ten routes in the report and of Pip’s dispatches. The truck retraces its approach after an impact. A new example waits for the truck to park. The mix of outcomes is curated and cannot measure the overall failure rate.

## Impacts and audio

The browser synthesizes each box hit at 24 kHz. A hard hit on fragile cargo adds a sharp crack and 0.9 seconds of falling glass. A separate random stream sets the packing, shock tolerance and background noise. The truck samples the first 180 ms at 12 kHz with distance attenuation. A signal filter compares the initial ring (0 to 30 ms) and late rattles (60 to 150 ms) against the initial level. It flags possible fragility or damage without reading the contents. In the private run, a coarse bearing and current box tracks identify the source. Ambiguous and faint impacts add no mark. The last kick comes from the simulation event log, separate from sound classification. The model training and forecast scores exclude this heuristic.

Camera audio is local. Each source is projected into the current view for stereo panning and edge fading. Perspective distance and overhead zoom set the audible range. Muting or leaving the room has no effect on the truck’s sensor. No microphone permission, audio upload or streamed sound is used.

## Reading Sensor report

Every 0.1 seconds of simulation time, the private controller receives visible marker IDs, pixel centroids and depth from four simulated views, along with 72 planar range beams, wheel travel, heading, acceleration and fork readings. The [simulator labels the surfaces](../caretaker/instruments.mjs#L78-L92) that the beams hit. The truck can distinguish a worker from a crate without learning to recognise either in a photo.

The controller knows the dock origin and typical object sizes. Obstructions can hide a marker. The controller has no access to future kicks, user input, the patrol generator, the floor grip or simulator coordinates. A geometric planner routes around obstacles. A separate range check can stop the truck. The simulator handles contact and motion at 120 Hz and can [block a move](../caretaker/ball-game.mjs#L108-L128) using actual positions. Visitor labels and the minimap use scene coordinates.

The small joint embedding network learned free flight, ground bounce and rolling from 76,000 simulated examples. It uses three successive observed 3D positions to forecast up to 30 points over three seconds. The yellow dots include geometric collision checks against the measured room and cartons. After a predicted impact, physics continues the path. The controller reconsiders speed ten times a second and uses a separate inspector forecast. It cannot anticipate a random kick before observing a change. None of these networks are Meta’s V-JEPA 2 or process raw video.

In a private run, the Inspectors tab compares each helmet’s one-second X/Z forecast with the position observed ten sensor ticks later. The straight-line comparison extrapolates from the first and last sightings in the same 0.4-second window. Losing sight of that helmet resets its checks, leaving everyone else’s history intact. Each chart holds at most 60 completed checks.

Boxes shows QR heights, speeds estimated from consecutive sightings of the same carton, and one-second horizontal shifts from the physics baseline. An unseen ball contributes no predicted impact. Shelf fit shows the five JEPA headroom estimates for the current or last checked shelf target. Each transfer check belongs to that specific lift decision. A loaded return trip needs a path to a matching open slot. The private controller cannot put the load down in a corner or stack it to clear a blockage.

The Ball tab in Sensor report plots one-second 3D position errors against a physics-only forecast using the same measurements. Only forecasts during motion with continuous observations are scored. Both methods assume nominal grip for collision response. The chart keeps the last 60 pairs.

### Ball benchmark

In 64 seeded 90-second runs without viewer edits, 16,624 paired forecasts gave mean one-second errors of **68.28 cm for JEPA with collision handling** and **65.80 cm for physics alone**. Both used the [same three sightings and estimated map](../caretaker/driver.mjs#L111-L146). The [physics forecast](../caretaker/flight.mjs#L35-L88) had an advantage because it reused the [simulator’s motion equations](../caretaker/arena.mjs#L38-L61) at nominal grip. Both methods used explicit collision physics.

The [evaluator](evaluate-ball.mjs#L27-L30) counted 413 changes to a ball-related response. In 153 of those cases, the predicted conflict was more than a second away. All 64 runs included a supply pickup. In 36 runs the truck both delivered a carton and shelved a fallen one within 90 seconds. Median first pickup and return times among runs reaching those events were 17.95 and 67.85 seconds. These runs recorded 18 clamp saves and 9 spills. The truck delivered 73 of 80 boxes without a spill.

The 2.48 cm gap tells us which forecast was closer on average while **one controller** drove. It cannot tell us which controller would drop fewer boxes. The [proposed driving comparison](../docs/warehouse-twin/GOALS.md#comparison-rules) would let each controller drive a complete trip under matched conditions.

## Tracking an inspector in route trials

The route is a geometric plan. During a delivery, a separate controller checks the crossing at 10 Hz. A small JEPA trained on 48,000 synthetic samples estimates six future positions from 0.25 to 1.5 seconds ahead. Its inputs come from three simulated overhead helmet readings spaced 0.2 seconds apart, rounded to 2.5 cm. The patrol generator has the random destinations, turns and 1 to 3 second pauses. The predictor sees only marker observations and the requested time horizon. The visible camera views and object labels are for visitors.

The inspector moves in both floor dimensions between waypoints with clear walking paths. The controller can slow down or wait anywhere along the route. An independent rule checks the nearest part of the moving truck against the distance the inspector could cover before the next observation. The inspector also steps away from the vehicle. The route ranking excludes these live delays. The pink ring shows the one-second prediction. At each step the report compares the last one-second forecast with the current measured position.

Drag the orange cartons across the open floor in a focused overhead view. Move a box also opens controls to add or remove cartons and block the aisle. A new layout triggers a fresh search. A carton cannot appear under a truck that is already crossing. The controller defers such edits until the vehicle clears and uses the open strips on either side of the aisle to change lanes. If no candidate passes, the truck waits. These are bounded simulations on straight and curved approaches, with fixed model weights throughout each run.

## Predicting aisle clearance

The aisle model was trained on 32,000 simulated moves. At rest, two identical scans measure each fallen box’s position and angle. The controller compares up to nine braking points per lane and five steering offsets. Given the scans, speed, braking force and braking point, the model predicts how the box will sit relative to the truck after braking. The planner uses those predictions to estimate the tightest gap. The simulator computes where the truck stops using its own floor grip. The controller requires at least 16 cm of predicted and measured clearance, enough space to turn, accurate fork alignment, delivery and parking. This rule applies only to the virtual lab.

The shared layout generator screens placements for a path to each bay. Across 32 held-out shared layouts and four bays, 772 of 1,280 trials passed all checks. The mean absolute gap error was 7.07 cm and the largest was 108 cm. On 27 trials the prediction and measurement fell on opposite sides of the 16 cm threshold. Each of the 128 bay requests had a passing route. In a separate test of the first random placement for those seeds, 45 of 128 requests had no passing route. These include cartons blocking a required turning point. A visitor can still block a whole aisle in a private run.

## Predicting fork alignment

Two synthetic 144 by 96 infrared images, 150 ms apart, show a pair of reflectors. A detector measures their center and separation. A shared encoder projects those three measurements into four features. Given the two embeddings and controls for shift, drive and lift, a small network predicts the change in the embedding half a second ahead. The training loss compares the predicted and observed future embeddings. Variance and covariance terms discourage collapse. Only after that training finishes does a separate regression convert the frozen embeddings to centimeters.

The alignment model ranks 125 controls by predicted final offset. The simulator measures the resulting offset. A gap above 4 cm stops short. Overshooting by more than 5 cm or missing sideways or vertically by over 4 cm at the shelf causes an impact. The controller handles travel, pickup, delivery and parking. Neither model processes the RGB camera images shown to visitors.

## Evaluate the shipped models

Run these from the repository root with Node 24. They read the checked-in weights and do not require Python, a GPU or a running web service.

```sh
node forklift/evaluate.mjs
node forklift/evaluate-aisle.mjs
node forklift/evaluate-worker.mjs
node forklift/evaluate-ball.mjs
node forklift/evaluate-fit.mjs
```

## Retrain on a CPU

Use a separate checkout with Node 24 and uv installed. Training replaces the local model and parity fixture. The deployed container has no Python dependency.

```sh
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py
node forklift/evaluate.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py --aisle
node forklift/evaluate-aisle.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py --worker
node forklift/evaluate-worker.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train-flight.py
node forklift/evaluate-ball.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py --fit
node forklift/evaluate-fit.mjs
node --test forklift/ball.test.mjs
```

## Alignment and crossing benchmarks

Fork alignment training uses 24,000 generated transitions. With the checked-in weights, the top forecast aligned on 821 of 1,000 separate simulated approaches, compared with 836 for a calibrated controller that uses the same camera and the true equations at nominal load. Swapping camera pairs reduced alignment to 97. These are paired simulator measurements with the controller choosing its best candidate. They imply no advantage over calibrated physics or performance on a real vehicle.

On 4,200 held-out one-second predictions, mean position error was 18.9 cm for the crossing model, 18.5 cm for constant velocity, and 92.1 cm for a stationary estimate. In 180 separate simulated deliveries with one inspector, the controller stopped on 94 runs. All 180 finished with no detected contact at the sampled times. These results apply to the simulated patrol and controller only.
