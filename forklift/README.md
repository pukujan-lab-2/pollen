# Comparing ten forklift routes

The blue room is a rehearsal. The server tests ten paths to each bay as soon as the warehouse changes. The yellow truck delivers one carton when Pip orders supplies. Pip needs empty hands at the computer, collects the fastest passing route from the blue room and loads it at the warehouse console. The controller checks the layout and tests the chosen route again. Pip can collect the carton only after the truck has parked.

Every five minutes a restocking cart drops three cartons in the aisle. Width, shelf positions, shelf angles, lift heights, approach speeds and floor grip can change. Layouts are reproducible from the time interval. Changes wait for a pending dispatch or delivery to finish. A stale route needs a fresh check. If all paths fail, the planner retries at lower speed and Pip waits for a fresh layout if necessary. In the shared warehouse, fallen cartons stay in place until the next restock. The truck yields to the inspector during a delivery. It cannot pick up fallen cartons.

## Try the experiment

Choose All rooms in /forklift or open /forklift#trials. Four rooms replay the same warehouse at a time. Select any truck to stay with its route. The front, left, right and rear cameras share the same replay clock. The minimap stays north-up as you switch cameras. Labels and the map use simulated positions for viewers. Trial report compares predictions with independent measurements across all ten routes.

Choose Move a box and block a working route. The browser loads the trained models on demand and runs a fresh batch on a local copy. No LLM request, changes to shared supplies or writes to the journal occur. The shared replays use results the server computed for the current layout. Each trial starts with a planned path. The inspector can change how long the truck takes to complete it.

## Drop a ball

Opening /forklift or /forklift#ball starts a private supply run with a moving ball. Choose Drop again for a fresh throw near the inspector. Next layout keeps the ball in play. A flick throws the ball along the final part of the drag. A short arrow previews its direction. The throw speed tapers to zero after holding still for 410 ms. Tap the floor for a straight drop. Racks and walls block the ball up to the drop height. The simulator checks the path between samples and reflects the ball off the angled face it strikes. A high throw can still clear a floor carton. After 60 seconds at rest, a new ball drops near the inspector with randomized speed, direction and spin. The inspector can interrupt a patrol or pause to intercept a ball within 2.65 m. A kick requires a clear path and a low ball within 96 cm. A blocked approach sends the inspector back on patrol.

The truck takes a shelf carton to the belt and uses the vacant slot to store an orange carton from the floor. It measures rack orientation and slot height from markers. It confirms each transfer using a fork switch. The simulator checks physical reach, fork height, orientation, load and shelf occupancy. Moving a target forces another approach. When the wheels or steering stop responding, the controller can reverse and try a new turn. The truck waits if the aisle is blocked. Move a carton or use Undo to open a gap. All changes stay in this browser. Pip’s shared supply runs continue to use the ten-route planner.

The controller receives four simulated camera views encoded as visible marker IDs, pixel centroids and depth, 72 planar range beams, wheel travel, heading, acceleration and fork readings every 0.1 seconds of simulation time. It knows the dock origin and typical object sizes. Obstructions can hide a marker. The controller has no access to future kicks, user input, the patrol generator, the floor grip or simulator coordinates. A geometric planner routes around obstacles. A separate range check can stop the truck. The simulator handles contact and motion at 120 Hz. Visitor labels and the minimap use scene coordinates.

The small joint embedding network learned free flight, ground bounce and rolling from 76,000 simulated examples. It uses three successive observed 3D positions to forecast up to 30 points over three seconds. The yellow dots include geometric collision checks against the measured room and cartons. After a predicted impact, physics continues the path. The controller reconsiders speed ten times a second and uses a separate inspector forecast. It cannot anticipate a random kick before observing a change. None of these networks are Meta’s V-JEPA 2 or process raw video.

Sensor report plots one-second 3D position errors against a physics-only forecast using the same measurements. Only forecasts during motion with continuous observations are scored. Both methods assume nominal grip for collision response. The chart keeps the last 60 pairs. In 64 seeded 90-second runs, 8,755 pairs gave mean errors of 44.39 cm for JEPA with collision handling and 37.67 cm for physics alone. The truck slowed or braked for the ball 208 times. In 87 cases it projected a conflict more than a second ahead. All 64 runs completed at least one delivery and one return. Median times to the first pickup and first floor box put away were 8.9 and 39.15 seconds. These measurements describe the simulator with no viewer edits.

## The walking inspector

The route is a geometric plan. During a delivery, a separate controller checks the crossing at 10 Hz. A small JEPA trained on 48,000 synthetic samples estimates six future positions from 0.25 to 1.5 seconds ahead. Its inputs come from three simulated overhead helmet readings spaced 0.2 seconds apart, rounded to 2.5 cm. The patrol generator has the random destinations, turns and 1 to 3 second pauses. The predictor sees only marker observations and the requested time horizon. The visible camera views and object labels are for visitors.

The inspector moves in both floor dimensions between waypoints with clear walking paths. The controller can slow down or wait anywhere along the route. An independent rule checks the nearest part of the moving truck against the distance the inspector could cover before the next observation. The inspector also steps away from the vehicle. The route ranking excludes these live delays. The pink ring shows the one-second prediction. At each step the report compares the last one-second forecast with the current measured position.

Drag the orange cartons across the open floor in a focused overhead view. Move a box also opens controls to add or remove cartons and block the aisle. A new layout triggers a fresh search. A carton cannot appear under a truck that is already crossing. The controller defers such edits until the vehicle clears and uses the open strips on either side of the aisle to change lanes. If no candidate passes, the truck waits. These are bounded simulations on straight and curved approaches, with fixed model weights throughout each run.

## Predicting aisle clearance

The first small JEPA was trained on 32,000 simulated moves. At rest, two identical scans measure each fallen box’s position and angle. The controller compares up to nine braking points per lane and five steering offsets. Given the scans, speed, braking force and braking point, the model predicts how the box will sit relative to the truck after braking. The planner uses those predictions to estimate the tightest gap. The simulator computes where the truck stops using its own floor grip. The controller requires at least 16 cm of predicted and measured clearance, enough space to turn, accurate fork alignment, delivery and parking. This rule applies only to the virtual lab.

Across 32 held-out layouts and four bays, 828 of 1,280 trials passed all checks. The mean absolute gap error was 5.86 cm and the worst was 32 cm. On 28 trials the prediction and measurement were on opposite sides of the 16 cm threshold. Every layout and bay in this test had a passing route.

## Predicting fork alignment

Two synthetic 144 by 96 infrared images, 150 ms apart, show a pair of reflectors. A detector measures their center and separation. A shared encoder projects those three measurements into four features. Given the two embeddings and controls for shift, drive and lift, a small network predicts the change in the embedding half a second ahead. The training loss compares the predicted and observed future embeddings. Variance and covariance terms discourage collapse. Only after that training finishes does a separate regression convert the frozen embeddings to centimeters.

The second JEPA ranks 125 controls by predicted final offset. The simulator measures the resulting offset. A gap above 4 cm stops short. Overshooting by more than 5 cm or missing sideways or vertically by over 4 cm at the shelf causes an impact. Both models keep their weights fixed during play. The controller handles travel, pickup, delivery and parking. Neither model processes the RGB camera images shown to visitors.

## Reproduce on a CPU

Run from the repository root with Node 24 and uv installed. Training replaces the local model and parity fixture. The deployed container has no Python dependency.

```sh
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py
node forklift/evaluate.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py --aisle
node forklift/evaluate-aisle.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py --worker
node forklift/evaluate-worker.mjs
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train-flight.py
node forklift/evaluate-ball.mjs
node --test forklift/ball.test.mjs
```

Fork alignment training uses 24,000 generated transitions. With the checked-in weights, the top forecast aligned on 821 of 1,000 separate simulated approaches, compared with 836 for a calibrated controller that uses the same camera and the true equations at nominal load. Swapping camera pairs reduced alignment to 97. These are paired simulator measurements with the controller choosing its best candidate. They imply no advantage over calibrated physics or performance on a real vehicle.

On 4,200 held-out one-second predictions, mean position error was 18.9 cm for the crossing model, 18.5 cm for constant velocity, and 92.1 cm for a stationary estimate. On 180 separate simulated deliveries the controller stopped for an inspector on 86 runs. All 180 finished with no detected contact at the sampled times. These results apply to the simulated patrol and controller only.
