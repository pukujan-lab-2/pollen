# Pollen

Pip has a greenhouse to save, a workshop to run and a warehouse full of people who keep kicking a ball at the forklift.

[Visit the greenhouse](https://pollen.design-bakery.com/) · [Open the warehouse](https://pollen.design-bakery.com/forklift)

In this checkout, Pip requests a box from the [three-truck warehouse](robotics/README.md). A forklift picks up a pallet, delivers it to a receiving shelf and backs clear. The hatch passes one box to Pip. The supply count changes only after Pip carries the box to storage. All equipment is simulated.

[![Pip beside a row of greenhouse plants. Can Pip save the plants?](caretaker/previews/greenhouse.png)](https://pollen.design-bakery.com/)

## What can I try?

| Open | Try this | Who sees it? |
| --- | --- | --- |
| [Greenhouse](https://pollen.design-bakery.com/) | When the lab is free, choose **New experiment**. Give Pip a problem and a fix. Watch the attempts in **Lab journal**. | Everyone watches the same experiment. |
| [Truck cameras](http://127.0.0.1:18442/forklift) | Follow a truck, switch to its cab or flick the ball. Open **Sensor report** for clearance, predictions and incidents. | Everyone sees the same motion and disturbances. Camera choices stay local. |
| [Pip’s shipment](http://127.0.0.1:18442/forklift#pip) | Follow the assigned truck during an order. Select a truck manually to stop following the order. | Both views use the same shipment and clock for the warehouse. |

## What is the AI doing?

**Pip** uses a language model to interpret clues, choose tools, write short workshop programs and review earlier repairs. The simulation checks every action against Pip’s location, inventory and task.

**The forklifts** use onboard sensors, independent guards and three controllers. H-JEPA, JEPA Dots 2 and the sensor rules baseline each run on one truck. A route reservation keeps two trucks from entering a shared narrow aisle at once. A reservation never overrides a stop. [How Pollen works](docs/architecture.md) describes the order and safety checks.

## Run locally

Use Node.js 24, npm and Python 3.12. From a checkout of this repository, run

```sh
npm ci
python3.12 -m venv robotics/.venv
robotics/.venv/bin/python -m pip install -r robotics/requirements-viewer.txt
npm start
```

Open [the local greenhouse](http://127.0.0.1:18442/) or [the local forklift](http://127.0.0.1:18442/forklift). Use the server URL so the page can load its scripts, styles and simulation data.

`npm start` starts the warehouse on loopback port 18455 and waits for all three controllers before starting the greenhouse. Set `POLLEN_TWIN_URL` to use an existing warehouse service. The forklift runs without provider credentials. The development server also tries the owner’s Octo integration on startup. Pip’s full repair loop needs a reachable model provider. For a self-contained check with simulated provider responses, run the checks below instead. See [local integrations and data](docs/architecture.md#local-integrations-and-data).

## Verify a change

```sh
npm test
npm run test:audience
npm run build
npm run test:public
```

The first two commands test the simulation and the audience fixture. The build creates the browser bundles in `public/`. The final check runs an isolated copy of the hosted service on loopback with fake provider responses. It checks the public pages, crawler metadata, routes and concurrent submissions.

## Where production comes from

**[GitHub `main`](https://github.com/pukujan-lab-2/pollen/tree/main) is authoritative for Pollen’s application code**, including the model weights, build and Compose file. Komodo checks it every three minutes and deploys two revision-tagged images when the running version differs.

[Server Management](https://github.com/pukujan-lab-2/server-management/blob/main/komodo/resources/pollen.toml) owns the Komodo configuration and public routing. Runtime credentials and the live greenhouse checkpoint stay outside Git. The [deployment guide](deploy/README.md) covers verification, troubleshooting and rollback.

## Find your way around

| Area | Start here |
| --- | --- |
| Shared simulation and HTTP service | [World](caretaker/world.mjs) · [Server](caretaker/server.mjs) · [Event stream](caretaker/stream.mjs) |
| Pip’s decisions and memory | [Prompts](caretaker/mistral.mjs) · [Journal](caretaker/journal.mjs) · [Mailbox](caretaker/mailbox.mjs) |
| Warehouse and sensors | [Orders](robotics/viewer/supply.py) · [Planner](robotics/controller/planning/hall.py) · [Sensor report](robotics/viewer/report.html) |
| 3D scene and sound | [Lab view](caretaker/view.js) · [Forklift view](robotics/viewer/app.js) · [3D helpers](src/kit.js) · [Audio](caretaker/effects.mjs) |
| Training and measurements | [Forklift experiments](forklift/) · [Test scripts](package.json) |
| Warehouse digital twin | [Current vs. planned](docs/architecture.md#current-lab-and-future-digital-twin) · [Project](docs/warehouse-twin/PROJECT.md) · [Acceptance tests](docs/warehouse-twin/GOALS.md#scenario-tests) · [Milestones](docs/warehouse-twin/IMPLEMENTATION-PLAN.md#milestones) |
| Release and dependencies | [Deployment](deploy/) · [Third-party notices](notices/) |

The eye counter is synthetic. It measures neither visitors nor experiment submissions. [Data and retention](docs/architecture.md#data-and-retention) explains what the lab actually records.
