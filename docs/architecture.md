# How Pollen works

Pip has one greenhouse and one warehouse. The map and [truck cameras](http://127.0.0.1:18442/forklift) show the same shift.

[Shared repair](#follow-a-repair) · [Supply deliveries](#supply-deliveries) · [Local setup](#local-integrations-and-data) · [HTTP reference](#http-reference)

## Follow a repair

1. **Give Pip a problem.** In the [shared lab](https://pollen.design-bakery.com/), a visitor supplies a challenge and a proposed fix. [Admission](../caretaker/admission.mjs) reserves the lab during review, drawing and execution. Hosted review allows six attempts across the lab in a rolling minute and closes to new submissions if moderation is unavailable.
2. **Look for a clue.** Scene generation has both parts of the challenge. The inspection prompt gives Pip the name, a visual clue, a matching notebook entry if one exists, previous failures and the available tools. The answer can appear among those tools. Pip can infer it from the choices.
3. **Build a fix.** The language model chooses from actions allowed at the current station. [The simulation](../caretaker/world.mjs) checks location, inventory and workshop instructions before applying a change. A valid recipe ends in build and apply. Pip can request up to four refills.
4. **Fetch the missing part.** Pip returns the backpack, walks to the warehouse console and requests one box. When the receiving shelf confirms delivery and the forks clear it, the hatch unlocks. Pip carries the box to storage.
5. **Remember what happened.** At reflection Pip can keep, replace or forget a repair note. A later inspection looks for the same problem name, ignoring case. A different name can miss that memory even when the fix is identical.

The notebook holds up to 32 problem notes plus a stock note. This is an exact lookup. It uses neither a vector index nor training during play. [Speech](../caretaker/speech.mjs) streams Pip’s public remarks. [Mail](../caretaker/mailbox.mjs) lets Pip review up to eight reports and three recent letters when idle, at most once per hour. Pip may skip a letter. Costs and effort are estimates from the simulation.

## Supply deliveries

The [greenhouse](../caretaker/world.mjs) saves one ticket per request and polls the [receiving desk](../robotics/viewer/supply.py) through a private server connection. Browser clients cannot submit tickets or confirm deliveries. A manifest attaches the requested part to a staged pallet before the truck grips it. A passing background load cannot satisfy the order.

The truck follows its assigned pair of bays. H-JEPA, JEPA Dots 2 and sensor rules use the same guard. Drivers request an aisle from their route and odometry. Pip’s order wins ties for a free aisle. A loaded truck still has to stop for an obstruction. A refused, dropped, displaced or stalled pallet loses its assignment. After 120 simulated seconds without half a metre of movement or a change of manoeuvre, the desk can assign a different lot. If no new lot is available, the order stays open.

MuJoCo resolves the pallet, its grip, deck contact and withdrawal. The handoff from receiving shelf to hatch is a simulated transfer of one box from the delivered pallet. The hatch conveyor and Pip’s return trip run on the greenhouse clock. Inventory changes only at the supply shelf. An outage keeps the hatch locked unless the greenhouse has already saved a matching receipt. The order ID links dispatch, collection, deposit and [warehouse telemetry](../robotics/telemetry/README.md).

## Current lab and future digital twin

The simulation compares prediction and control under warehouse disturbances. See [warehouse goals](warehouse-twin/GOALS.md) for the limits of these tests. Pollen has no connection to real machinery.

## Local integrations and data

Start with the [local setup](../README.md#run-locally). Use Node 24. Leave `POLLEN_PUBLIC_ORIGIN` unset locally. The development server listens on loopback, normally port 18442. `POLLEN_PORT` overrides the port.

- [The server](../caretaker/server.mjs) owns the greenhouse in one Node process. It saves a JSON checkpoint in `caretaker/.state/lab.json` locally. The public instance uses `public-lab.json` on a persistent volume.
- [Provider selection](../caretaker/mistral.mjs) uses `cbcn/deepseek-v4.1-flash` when InferHub is configured and supports `vibe/mistral-medium` via a private LiteLLM gateway. Full repair runs need access to a provider. Local tests can use fake responses.
- [Local Octo sync](../caretaker/octo.mjs) attempts to reach the owner’s private ledger on startup and can write completed reports. It uses the owner’s configured Vault proxy and retries when unavailable. Hosted Pollen skips this integration. For an isolated service check, use `npm run test:public`.
- [The shared renderer](../caretaker/hall.js) draws the same bodies in the greenhouse and [truck view](../robotics/viewer/app.js). The [warehouse service](../robotics/viewer/server.py) owns the physics and ONNX models. Set `POLLEN_OFFLINE=1` with `npm start` for a UI check with a separate checkpoint and no background model or database calls.

## HTTP reference

| Request | Response or action |
| --- | --- |
| `GET /healthz` | Process liveness. Provider availability is a separate check. |
| `GET /state` | Current public lab snapshot. |
| `GET /events?v=4` | [Server-sent events](../caretaker/stream.mjs) with a first snapshot followed by compact updates. |
| `GET /warehouse` | Current greenhouse shipment and links to the floor. |
| `GET /api/floor` | Warehouse poses and visible activity at 10 Hz. |
| `GET /api/events` | Full observer stream at 20 Hz with the initial layout and sensor history. |
| `GET /api/snapshot` | Trucks, sensors, positions and latest shipment. |
| `POST /api/disturbance` | Bounded physical disturbance subject to the warehouse validator. |
| `GET /log?tab=runs&page=1` | Five [journal](../caretaker/journal.mjs) entries per page. Other tabs include `activity`, `mail` and `memory`. |
| `POST /control` | The shared lab accepts only a new experiment. Use the same-origin browser form with JSON, `X-Pollen: lab` and `X-Pollen-Version: 2`. |

For rejected public requests, check the origin and headers (403), lab availability or client version (409), submitted content (422), review rate (429) or provider availability (503). The public service reserves pause, speed and restart controls for local development.

## Data and retention

The shared journal retains up to 50 activities, 40 reports and 24 letters. Names, drawings and outcomes from accepted experiments can appear publicly. When the shared greenhouse has no event-stream viewers for 15 minutes, an idle lab can start a practice incident.

[Submission records](../caretaker/submissions.mjs) connect a successful visitor submission to a random run identifier, browser identifier, session identifier and time. The server keeps at most 500 for up to 30 days. Rejected attempts and automatic practice runs do not create these records. The browser and session identifiers stay private. A run identifier may be public.

The hosted service scopes Secure, HttpOnly, SameSite=Strict cookies to `/control`, renewing the browser identifier for 30 days and the session identifier for 30 minutes. A visitor can see their own experiment badges using up to 40 run identifiers kept in their browser.

The [eye counter](../caretaker/audience.mjs) is a synthetic fixture independent of connections and submissions. It ranges from 265 to 297 and moves by 3 to 16 every two to five minutes. `npm run preview:audience` serves the counter, `/audience.json` and `/events` on [loopback port 18454](http://127.0.0.1:18454/). `npm run test:audience` checks the fixture.
