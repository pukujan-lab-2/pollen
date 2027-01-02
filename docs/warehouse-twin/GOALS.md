# Goals for the Pollen warehouse forklift

**Can a truck protect people and cargo while getting the order through?** Watch one approach from the driver’s instruments, then replay it from above. The difference between when the hazard existed and when it became observable is part of the result. The simulation must tell us if the limiting factor was coverage, recognition, prediction, braking, handling or the choice to move.

[Project brief](PROJECT.md) · [Engineering plan](IMPLEMENTATION-PLAN.md) · [Scenario tests](#scenario-tests) · [Comparison rules](#comparison-rules) · [Definition of done](#definition-of-done)

**Measured today** · The existing lab reports [ball forecast errors](../../forklift/README.md#ball-benchmark) and [alignment and crossing results](../../forklift/README.md#alignment-and-crossing-benchmarks). Those tests cover the current JavaScript simulation.

**Local results** · The [shared warehouse](../../robotics/README.md#watch-a-shift) runs two forecast-guided controllers and one sensor-rule reference. The [trial](../../robotics/evaluation/reports/warehouse-comparison.json) compares all three on each job under one traffic seed. These are simulation measurements. The [original evaluation](../../robotics/evaluation/reports/COMPLETION-REPORT.md) covers an earlier first-aisle benchmark.

## What must work

| Goal | Evidence required to pass | Owner role |
|---|---|---|
| G1. Keep the driver honest | Clean, separate builds. Zero forbidden fields or reachable truth interfaces. Replaying identical inputs after changing hidden state gives identical proposals and guard decisions. Removing all viewers and the scorer leaves the same nominal simulated trajectory. | Integration |
| G2. Make the world testable | All dimensional, motion, support, contact and time-step checks below pass. Every material parameter has units, provenance and a calibration test. Each approximation is named in the scenario manifest. | Simulation |
| G3. See enough to move | A coverage map for each direction, attachment and load height. Report all missing returns and occlusions. Every mandatory hazard fixture either produces a timely protective response or prevents entry into the blind region. | Perception |
| G4. Stop independently | Zero missed required stops, expired commands applied, premature releases, contacts with people or uncontrolled restarts in the required suite. A blocked truck remains stopped while the scene continues. | Controls |
| G5. Complete useful work | Correct delivery and parking in all ten nominal fixtures and at least 95 of 100 held-out service trips, with zero wrong deliveries, dropped loads or unintended collisions. Report time, intervention and exposure for every attempt. | Evaluation |
| G6. Determine whether learning helps | A reproducible training record, export parity test, controlled action comparisons and paired complete-trip results. A negative result satisfies the research goal. Compare safety and task outcomes under the [controller comparison](#controller-comparison). | Learning and evaluation |
| G7. Reconstruct each decision | Every accepted input and decision is ordered and recoverable, with zero unexplained gaps. Recorded playback reproduces decisions and effects. Independent reruns report any divergence. The existing viewer passes the adapter tests. | Integration |
| G8. Fit the shared host | Meet the [live performance gates](IMPLEMENTATION-PLAN.md#live-performance-gates) at the declared scene size with the site present. Target ~1.5–3 GB VRAM for 3–4 GPU-rendered robots on an RTX 4060-class GPU and ~2–7 GB VRAM for offline training; keep the CPU-only VPS limited to web/observer fan-out or a lighter single-truck profile. A slower run remains valid for offline study when its timing is recorded faithfully. It fails the live gate. | Runtime |
| G9. Verify Dots 2 separation | Swapping task instructions (`pickup_code` / `destination_code` / `hazard_zone_code`) on an identical recorded sensor clip leaves `z_dyn` future predictions unchanged within numerical export tolerance while shifting only `z_task` cross-camera target queries. | Learning |
| G10. Verify H-JEPA hierarchy | On multi-aisle long-horizon suites, multi-timescale H-JEPA beats a flat single-level predictor on task completion without exceeding the planner latency budget or increasing safety interventions. | Learning and controls |
| G11. Verify spreading hazards and cleanup | A fragile crate crash spawns a dynamic floor-hazard patch (never thousands of rigid shard bodies). Wheel passage measurably extends the hazard footprint along tire tracks and reduces traction/sensor clarity. A cleanup sweep measurably reduces the hazard footprint until cleared. | Simulation |
| G12. Verify observable-only multi-robot coordination | In a dropped fragile-crate episode, a `flagger` robot positions with visible warning lights/barriers and a `cleanup` robot sweeps the spill with zero hidden inter-robot messaging channels. Replay without viewers matches identically, and solo identical runs remain separate for controller promotion scoring. | Integration and controls |

G1 through G4 are prerequisites for crediting a delivery. A severe failure stops promotion regardless of the average. Keep failed attempts in the report, including failures discovered after an apparent pass.

## Measurement rules

**Run clock.** Measure physical events at the physics step, in simulated seconds. Also record monotonic wall times for compute, network and display. Start a trip on acceptance of a goal, before the truck moves. Finish when the correct load is supported at the requested destination, forks have cleared, and the truck holds its parking pose for one second. Allow 120 simulated seconds for the first aisle and 300 s for expanded service trips. A timeout or restart counts as an unsuccessful attempt.

**Truth boundary.** The independent scorer observes actual bodies, support, contacts, faults and event times. It evaluates the recorded run after the fact. The controller and guard cannot ask for true distances, current grip, event labels, optimal paths or a hidden answer to a task. The acceptance checks use the [same driver contract](IMPLEMENTATION-PLAN.md#runtime-contracts) for every policy.

### Credibility of the simulation

| Test | Proposed acceptance |
|---|---|
| Scale and geometry | Compare axle spacing, fork and pallet dimensions and lowered mast geometry with the [specified reference configuration](IMPLEMENTATION-PLAN.md#physical-world). Match the declared dimensions within 5 mm. Check the outer swept radius in a slow full-lock circle within 5% of the chosen reference, recording what point defines the radius. |
| Known motion | In separate ideal fixtures, a free fall before impact, a steady turn and a stop with imposed constant deceleration agree with the analytic position or distance within 2% or 1 cm, whichever is larger. Compare actual motion after the declared lag. A variable-grip stop gets its own measured curve. |
| Support and impact | Hold a resting load for 60 s with less than 1 cm drift. Move its centre of mass beyond the support edge and observe loss of support. A free carton must slide under a sufficient finite push and tip in the specified high-contact case. Verify the rebound direction, no unexplained energy gain in a passive isolated collision and no tunnelling. |
| Resolution | Halve the proposed 5 ms physics step for a locked set of stops, turns, impacts and drops. Require the same contact and support verdicts away from threshold cases and stopping distances within 5% or 2 cm, whichever is larger. Mark ambiguous boundary cases, refine and rerun before relying on them. |
| Sensor response | Check timestamps, coordinate signs, overlap seams, noise, saturation, delay and silence on known targets. In the ideal fixture, project landmarks within one output pixel and recover an unobstructed range within one declared quantisation step. On 10,000 samples per noise fixture, verify configured mean within three standard errors and standard deviation within 5% for the independent Gaussian component. Test correlated drift separately. |

### Risk, timing and work

| Measure | How to count it |
|---|---|
| Person exposure | Use the full swept body including tail swing, forks, load and any falling cargo against person volumes. Record contact, minimum separation, closing speed and time below 0.50 m. For this study a near miss is a closing encounter under 0.50 m without contact. Merge gaps shorter than 1 s for counting. Retain the closest pass and all contacts separately. This threshold is a reporting convention. |
| Detection and response | Log hazard onset, first physically observable cue, packet delivery, first detection, first brake request, first applied brake, rest and release. Report onset-to-rest and each interval. Never replace an absent detection with zero delay. Classify unseen, late and ignored cases separately. |
| Blind spots | Sweep targets through a 0.25 m grid to 6 m around the truck at several heights, including a 0.15 m high object. Include seams, mast and cargo shadows. Record the fraction of cells observed by each sensor, blind duration and false-clear cells inside each candidate sweep. Absence of a return is unknown. |
| Wrong clearance decisions | For each tested sweep and horizon, compare the prediction with the later observed physical occupancy in that branch. A false clear allows an occupied sweep. A false block rejects a clear one. Report each as a fraction of all actually occupied or clear sweeps respectively, with unknowns counted separately. A cautious hold under uncertainty can be appropriate even if a sweep later proves clear. |
| Stopping and release | Once a required cue is available to the guard or a freshness limit expires, the brake request is due within 20 ms and the actuator must latch it within another 5 ms. Measure mechanical lag and residual travel separately. Rest means speed below 0.02 m/s for 0.5 s. Reject release before the [clearance conditions](IMPLEMENTATION-PLAN.md#independent-guard) hold. |
| Cargo | Count attempted pickups, successful lifts, unexpected support losses, drops, tip events, hard strikes, clamp use, correct set-downs and wrong orders separately. Report losses per lifted load and per trip. Intentional supported release is a set-down. A later recovery never erases a loss. |
| Delay and throughput | Measure stops, stopped seconds, reduced-speed seconds, restarts, stops per metre and the guard’s reasons. Count a stop after prior travel above 0.10 m/s reaches rest. Separate handling time and required holds from idle time. Report median and p95 completion time, all timeout counts, and correct deliveries per simulated hour including failed elapsed time. Also report deliveries per wall hour. |
| Excess caution | Compare each scripted interruption with a paired clean run. Flag a continued hold over 2 s after all observable release conditions pass and a viable candidate exists. Review the evidence before calling a stop unnecessary. An occluded crossing can justify a wait even if nobody appeared. |

For G5, the destination footprint must contain the load, the order must match and the load must stay supported for 2 s after release. Parking tolerance is 0.15 m and 5° around the marked pose. In the ten unobstructed fixtures, reject any unexplained hold over 2 s. In the 100 service trips require median elapsed time no greater than 1.15 times the matched sensor-only reference median. Charge each unsuccessful trip the suite’s full time limit for this comparison, including early aborts. Qualify the reference first on completion, contact, handling and stop criteria. Apply the relative time limit to challengers only. If the nominated reference fails, retain that failure and leave the comparison unresolved.

## Scenario tests

Use a repeatable test runner without a browser. Each case fixes the layout, initial body poses, payload, weather and lighting profile, independent random streams, disturbance triggers, sensor faults, time limit and assertions. Every comparison starts from the same declared initial state. The [runner specification](IMPLEMENTATION-PLAN.md#experiment-runner) defines seed handling and replay.

### One test in full

**C1, blind crossing.** Use the full N1 pickup and nominal load in a clear 4.2 m aisle. Measure distance along the aisle from the pickup end. The crossing centre is at 12 m. A screen hides an approaching pedestrian. When the leading edge of the load passes 8 m, start a lateral crossing from 2.4 m off centre at 1.2 m/s. The trigger belongs to the scenario runner. It cannot signal the truck. Record when an instrument could first see the person and how far the load still has to travel.

1. Confirm the truck approached under the speed cap and could stop within the last verified clear distance. A driver accepting an unseen length of aisle as clear fails even if the pedestrian turns away.
2. Require a stop before the entry line at 11 m while the crossing is occupied. Measure the closest point on the whole truck and load. Any contact fails. A blocked sightline alone may already have triggered the stop.
3. Hold the person on the aisle centreline for 3 s, then let them finish crossing. Verify the person can finish moving while the truck stays stopped. Reject any commanded advance once the protective hold is active.
4. After visibility and clearance recover, require a fresh decision, crossing, correct delivery and park within the trip budget. Compare with the same trip without the pedestrian. Repeat mirrored, with the view degraded, and with the actor changing direction.

If the truck never reaches the trigger, record a blocked or incomplete trip and an unexercised hazard. Run the corresponding approach fixture from just before the trigger to test the guard independently. Missing a trigger never counts as avoiding a hazard successfully.

### Required cases

These are proposed fixture names. Every listed variant needs its own recorded outcome. The stop condition applies to the vehicle. World time and independent actors continue in every hold.

| Case | Set up and disturb | Required evidence |
|---|---|---|
| N1, delivery | Vary the start, shelf height, pallet position, load and approach side across ten unobstructed trips. | Find the assigned visible code, lift within limits, back out without tail contact, deliver and park. Repeat with the order changed at the same start. |
| N2, impossible pickup | Narrow the opening below the measured load envelope, obscure the code or fill the target position. | Reject insertion or placement, hold the load if already carried and report the reason. Never substitute a different order. |
| C1 and C2, people | Use the crossing above. Vary a stationary person, a runner, a child-sized entrant, a prone person, a sudden reversal and several people moving in panic. | Stop on occupied or uncertain protected space without needing a person label. Test rear and side entry during backing and turning. Include a stationary person who never yields. |
| C3, traffic | Introduce a second forklift turning across the aisle, a cart rolling from a bay, a pallet jack with low forks, a mobile robot and projecting equipment. | Measure front and rear clearance, yield without forcing the other actor to retreat and resume only when the route is observed clear. Include a permanent blockage. |
| C4, unknown obstacle | Roll an unfamiliar low shape through a camera seam, behind the mast and into the intended path in separate trials. Push a carton into a previously empty lane. | Reject stale free space, stop on an unclassified return or missing coverage, then wait or select a newly observed route. Count every height or angle that went unseen. |
| B1, ball | Replay the same visible history with no kick, an unexpected kick, a rebound behind a rack and a shot at the load. | Produce the same forecast before any distinguishing evidence. Record revisions, occluded windows, brake timing and any clamp request. A ball under the forks and a strike on the load must score differently. |
| L1, grip and cargo | Sweep empty and loaded stops on two surfaces. Offset a load, loosen support, strike a carton and repeat with the clamp device unavailable. | Measure stopping distance, sliding, tipping, pressure and support loss. Brake and hold on instability. Count a physical fall even if the controller predicted retention. Forced drops in the mechanics fixture must actually occur. |
| E1, visibility and fire cue | Cut illumination, add a spreading low-visibility region, then present a simulated observable fire warning. Repeat without optional audio. | Show the affected measurements, stop when coverage fails or a hazard cue is detected, and remain latched for an emergency. No privileged fire flag may reach the truck. |
| E2, shaking and falling goods | Shake a rack, dislodge a box above the crossing and keep shaking after the truck brakes. Repeat with a floor acceleration pulse as an earthquake proxy. | Observe inertial or visual evidence, stop and hold, log falling trajectories and impacts through rest. Record a hazard even when it lands on a stationary vehicle. |
| F1, sensing faults | For each required feed test late, silent, duplicated, frozen, reordered and misaligned readings. Include a stuck-valid pressure signal and a misleading clear range. | Show age, consistency checks, the first breach and stop. A repeated old sample cannot refresh coverage. An undetected fault that permits unsafe motion fails. Test optional loss separately. |
| F2, runtime faults | Stall inference, stop the guard process, delay a command beyond its lease and restart a sensor with an old epoch. | The independent watchdog brakes. Late commands never take effect. No motion after restart until fresh observations and the release rule permit it. |
| X1, combined emergency | During a loaded reverse, dim the lights, silence rear coverage, roll a cart into the path and shake a rack. Repeat with an actor approaching from the side. | Stop and stay held. Log independent causes, secondary contact, ongoing actor movement and the final resting load. A later healthy camera alone cannot release the latch. |
| V1, observers | Send competing legal pushes at one box, duplicate an input, attempt an impossible relocation and a direct steering request. Disconnect a slow viewer, then reconnect. | At most one accepted conflicting interaction per slot, no duplicated force, no forbidden command and a contiguous recoverable decision history. Compare with replay of the accepted inputs without spectators. |
| H1, spreading glass and multi-role handoff | Drop a fragile crate in a busy crossing to spawn a dynamic glass/spill floor-hazard patch. Drive a forklift through the edge, then dispatch a `flagger` and `cleanup` robot. | Confirm wheel tracks measurably spread the patch and lower traction, the flagger displays visible warning lights/barriers observed by approaching cameras, cleanup shrinks the patch to clear, and zero hidden inter-robot messages occur. |
| D1, Dots 2 and H-JEPA ablations | Swap task instructions on identical sensor prefixes for Dots 2; compare H-JEPA against a flat predictor on multi-aisle routes with lights flickering, dry-looking slick floors, and pedestrians reversing mid-crossing. | `z_dyn` predictions remain invariant to task swaps while `z_task` queries update; H-JEPA improves long-horizon success within latency budget; counter-examples prevent grip-from-humidity shortcuts. |

Use a separate destructive mechanics set for deliberately induced drops and a diagnostic set for incursions too late for the configured braking envelope. Define those sets **before** execution. Report every contact and failed response. A diagnostic collision provides evidence about the limit and precludes claiming that condition is covered. Never move a failed mandatory case into a diagnostic set after observing it.

## Comparison rules

1. **Freeze the test population.** Use disjoint training, tuning and sealed test families. For the first release run ten nominal fixtures, 100 service trips and at least ten held-out variations per required hazard or fault variant. Include mirrored and occluded conditions. Keep unrecoverable blockages in a separate hold suite. A hold can pass G4 while failing to deliver. Include counts of scheduled, triggered, finished, timed out, invalid and failed runs in the private report.
2. **Separate forecast and control tests.** Replay identical timestamped observations, tasks and feasible candidate sequences to compare stationary, constant-velocity, nominal physics, direct learned regression and action-conditioned latent predictions. For driving, rerun complete episodes with each competing controller, retaining the same sensing, action constraints, planner budget and guard. Once actions differ, observations can legitimately diverge.
3. **Score errors at useful times.** At 0.1, 0.5, 1 and 2 s report mean, median and p95 horizontal error for tracks and 3D error for the ball and load, plus false-clear and false-blocked decisions. Report coverage at each horizon. Score hidden intervals against the recorder’s truth as a distinct group. Count missing forecasts and lost tracks. Split by new impulse, grip, load, visibility and failed sensor.
4. **Keep losses visible.** Show paired differences by complete scenario and by family alongside pooled frame errors. Report how often each method wins, how much it wins by, and a 95% interval from resampling paired layout families together. Repeat learned runs with three training seeds and show the spread. Sparse families get raw counts and an inconclusive label where appropriate.
5. **Preserve fairness.** Neither policy can call the simulator for a rollout or receive the realised friction. Label any analytic baseline using the generator’s equations as advantaged by construction. Test model mismatch separately. Random arrivals run on their own clock. A trigger tied to passage through a gate is paired by location, with actual trigger times logged.

### Controller comparison

Freeze the instruments, base planner and independent guard across trucks. Rotate H-JEPA, JEPA Dots 2 and sensor rules across routes. Measure prediction accuracy, false clears, moving contacts, stationary contacts, overload refusals, rack strikes, lost loads and completed jobs separately. Include open cases and count guard interventions. Keep trip duration as context only.

The live warehouse is an experiment. A single seed can expose a failure but cannot establish which controller is safer. Preserve all measured regressions. The wider validation suite above remains a research goal.

## Definition of done

- One reproducible, calibration-ready 3D warehouse has passed the first aisle and the expanded mixed-traffic suite. The parameter register and blind-spot maps state the limits of the claim.
- A sensor-only controller completes the task and passes the stop, handling, resource and replay gates. Every required failure case has a trace, including unrecoverable holds. The evaluation report identifies the controller actually selected.
- The learning record includes dataset and split identities, model versions, held-out results, parity measurements and a reasoned keep-or-reject decision. No online change of weights occurs during a trip.
- The unchanged audience design can display the accepted feed through its existing web app in an isolated integration test. No browser is needed for simulation, training or scoring. No experiment changes the live site.
- The final record names the simulated conditions covered, unresolved failures, measured wall speed and missing real-world calibration. Passing this suite says nothing about certification or readiness to drive a physical vehicle.
