# Pollen warehouse forklift digital twin

**Today** · The [forklift lab](../../forklift/README.md) runs shared deliveries and private browser experiments. Five small predictors help a geometric planner and rule-based driver. The [architecture guide](../architecture.md#current-lab-and-future-digital-twin) shows where the current simulator steps in.

A loaded forklift approaches a blind crossing. A carton slides out from behind a rack. Someone runs after it. The truck has a fraction of a second to decide whether to brake, steer or hold its course. What could it see in time? What happened to the load? When was it reasonable to move again?

**Future goal** · Run that encounter in one shared 3D warehouse on the server. The warehouse would own the physics. A separate forklift controller would compare possible actions using its instruments, with an independent guard able to stop the truck. A recorder would see the whole scene and explain the outcome. The existing viewer is complete. The work ahead is in the simulation, training and tests.

**Planning edition · 29 December 2026.** No new system has been implemented or measured. Read [Goals and acceptance tests](GOALS.md) for what counts as success and [Implementation plan](IMPLEMENTATION-PLAN.md) for the repository, interfaces, training and order of work.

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

- **Warehouse.** Expand to connected aisles, racks and loading bays. Vary blind corners, shelf openings, loads and floor conditions. Mix walking, running, stopped and prone people with carts, pallet jacks, forklifts and mobile robots. Include disturbances, falling goods, lights out, smoke or fire cues, rack motion and combinations of failures.
- **Forklift.** Emulate overlapping cameras, LiDAR, short-range sensing, wheels, steering, inertial motion, mast and load feedback. Model delay, lost coverage, friction, braking and load support. Test optional sensing separately. Learn from recorded action consequences offline. Reobserve after each short command and retain an independent stop path.
- **Evidence.** Compare complete trips against simple and physics-based controllers with identical access. Preserve failed trials. Reconstruct every accepted disturbance and decision. Show movement and reasons promptly through the existing viewer once the internal tests pass.
- **Compute.** Target one shared simulation and CPU inference on a shared CPU-only VPS alongside the site, in separate services. Train offline on a Windows workstation with an RTX 4060-class GPU or in Google Colab. Real-time performance, compatibility and headroom remain open tests. [Resource limits and experiments](IMPLEMENTATION-PLAN.md#compute-budget) govern expansion.

## What completion means

Deliver a **calibration-ready simulation**. Each important value has a source or an explicit assumption, units, uncertainty, a sensitivity test and a way to replace it with measured data. There is no warehouse survey, instrumented truck or site calibration. This phase includes no physical connection, certification or assurance of safety around people.

The result can be useful even if a simple controller wins. The project is complete when the [acceptance record](GOALS.md#definition-of-done) shows which controller works under which conditions, what it costs to run, and where it fails. A learned model earns control only on evidence from complete trips.
