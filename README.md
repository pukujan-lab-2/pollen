# Pollen

Pip has a greenhouse to save, a workshop to run and a warehouse full of people who keep kicking a ball at the forklift.

[Visit the greenhouse](https://pollen.design-bakery.com/) · [Try the forklift](https://pollen.design-bakery.com/forklift) · [Compare ten routes](https://pollen.design-bakery.com/forklift#trials)

**Today** · Watch a shared delivery or run a private simulation in the [forklift lab](forklift/README.md). Block an aisle, flick a ball toward the load and see why the simulated truck slows down.

**Future goal** · Could the truck spot someone at a blind crossing, stop without losing its load and still finish the order? The proposed [warehouse digital twin](docs/warehouse-twin/PROJECT.md) would test that in a shared 3D physics simulation on the server. The driver would have to rely on its own instruments. Pollen has no connection to a real forklift. See the [goals](docs/warehouse-twin/GOALS.md) and [implementation plan](docs/warehouse-twin/IMPLEMENTATION-PLAN.md).

[![Pip beside a row of greenhouse plants. Can Pip save the plants?](caretaker/previews/greenhouse.png)](https://pollen.design-bakery.com/)

## What can I try?

| Open | Try this | Who sees it? |
| --- | --- | --- |
| [Greenhouse](https://pollen.design-bakery.com/) | When the lab is free, choose **New experiment**. Give Pip a problem and a fix. Watch the attempts in **Lab journal**. | Everyone watches the same experiment. |
| [Sensor run](https://pollen.design-bakery.com/forklift) | Drag a box into the truck’s path or flick the ball. Open **Sensor report** to see what the truck predicted and how far it missed. | The run and your edits stay in your browser. |
| [Route trials](https://pollen.design-bakery.com/forklift#trials) | Pick one of four replay rooms. **Trial report** compares all ten routes. Move a box to test the same delivery again. | The starting layout is shared. Edits create a private copy. |

One way to stump the truck is to block the only open shelf for a box it’s already carrying. It can look for another path. It can’t put the load down in a corner to move the obstacle. Clear the approach and watch it try again.

## What is the AI doing?

**Pip** uses a language model to interpret clues, choose tools, write short workshop programs and review earlier repairs. The simulation checks every action against Pip’s location, inventory and task.

**The forklift** uses five small, custom JEPA-style models for fork alignment, aisle clearance, inspector motion, ball motion and shelf fit. They run on a CPU with fixed weights trained offline on simulated measurements such as marker positions and distances. A geometric planner picks the route. Rules decide when to brake. JavaScript physics determines what happens to the load.

[How Pollen works](docs/architecture.md) follows a repair from the first clue to the last delivery. The [forklift guide](forklift/README.md) explains the models, their limits and how to reproduce the results.

## Run locally

Use Node.js 24 and npm. From a checkout of this repository, run

```sh
npm ci
npm start
```

Open [the local greenhouse](http://127.0.0.1:18442/) or [the local forklift](http://127.0.0.1:18442/forklift). Use the server URL so the page can load its scripts, styles and simulation data.

The forklift runs without provider credentials. The development server also tries the owner’s Octo integration on startup. Pip’s full repair loop needs a reachable model provider. For a self-contained check with simulated provider responses, run the checks below instead. See [local integrations and data](docs/architecture.md#local-integrations-and-data).

## Verify a change

```sh
npm test
npm run test:audience
npm run build
npm run test:public
```

The first two commands test the simulation and the audience fixture. The build creates the browser bundles in `public/`. The final check runs an isolated copy of the hosted service on loopback with fake provider responses. It checks the public pages, crawler metadata, routes and concurrent submissions.

## Where production comes from

**[GitHub `main`](https://github.com/pukujan-lab-2/pollen/tree/main) is authoritative for Pollen’s application code**, including the model weights, build and Compose file. Komodo checks it every three minutes and deploys a revision-tagged image when the running version differs.

[Server Management](https://github.com/pukujan-lab-2/server-management/blob/main/komodo/resources/pollen.toml) owns the Komodo configuration and public routing. Runtime credentials and the live greenhouse checkpoint stay outside Git. The [deployment guide](deploy/README.md) covers verification, troubleshooting and rollback.

## Find your way around

| Area | Start here |
| --- | --- |
| Shared simulation and HTTP service | [World](caretaker/world.mjs) · [Server](caretaker/server.mjs) · [Event stream](caretaker/stream.mjs) |
| Pip’s decisions and memory | [Prompts](caretaker/mistral.mjs) · [Journal](caretaker/journal.mjs) · [Mailbox](caretaker/mailbox.mjs) |
| Warehouse and sensors | [Route trials](caretaker/trials.mjs) · [Private run](caretaker/ball-game.mjs) · [Driver](caretaker/driver.mjs) · [Sensor report](caretaker/sensor-report.js) |
| 3D scene and sound | [Lab view](caretaker/view.js) · [Forklift view](caretaker/fork-view.js) · [3D helpers](src/kit.js) · [Audio](caretaker/effects.mjs) |
| Training and measurements | [Forklift experiments](forklift/) · [Test scripts](package.json) |
| Future warehouse digital twin | [Current vs. planned](docs/architecture.md#current-lab-and-future-digital-twin) · [Project](docs/warehouse-twin/PROJECT.md) · [Acceptance tests](docs/warehouse-twin/GOALS.md#scenario-tests) · [Milestones](docs/warehouse-twin/IMPLEMENTATION-PLAN.md#milestones) |
| Release and dependencies | [Deployment](deploy/) · [Third-party notices](notices/) |

The eye counter is synthetic. It measures neither visitors nor experiment submissions. [Data and retention](docs/architecture.md#data-and-retention) explains what the lab actually records.
