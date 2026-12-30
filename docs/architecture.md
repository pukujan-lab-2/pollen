# How Pollen works

Pip has one greenhouse. A hundred people can watch a single repair there. The [forklift lab](https://pollen.design-bakery.com/forklift) gives each visitor a separate place to throw a ball or block an aisle.

[Shared repair](#follow-a-repair) · [Warehouse views today](#three-views-of-the-warehouse) · [Current lab and future digital twin](#current-lab-and-future-digital-twin) · [Local setup](#local-integrations-and-data) · [HTTP reference](#http-reference)

## Follow a repair

1. **Give Pip a problem.** In the [shared lab](https://pollen.design-bakery.com/), a visitor supplies a challenge and a proposed fix. [Admission](../caretaker/admission.mjs) reserves the lab during review, drawing and execution. Hosted review allows six attempts across the lab in a rolling minute and closes to new submissions if moderation is unavailable.
2. **Look for a clue.** Scene generation has both parts of the challenge. The inspection prompt gives Pip the name, a visual clue, a matching notebook entry if one exists, previous failures and the available tools. The answer can appear among those tools. Pip can infer it from the choices.
3. **Build a fix.** The language model chooses from actions allowed at the current station. [The simulation](../caretaker/world.mjs) checks location, inventory and workshop instructions before applying a change. A valid recipe ends in build and apply. Pip can request up to four refills.
4. **Fetch the missing part.** Pip arrives at the computer empty-handed, collects the fastest passing route and brings it to the truck console. The controller rechecks the route against the current layout. The truck retrieves a carton, drops it at the belt and parks. Then Pip can collect it.
5. **Remember what happened.** At reflection Pip can keep, replace or forget a repair note. A later inspection looks for the same problem name, ignoring case. A different name can miss that memory even when the fix is identical.

The notebook holds up to 32 problem notes plus a stock note. This is an exact lookup. It uses neither a vector index nor training during play. [Speech](../caretaker/speech.mjs) streams Pip’s public remarks. [Mail](../caretaker/mailbox.mjs) lets Pip review up to eight reports and three recent letters when idle, at most once per hour. Pip may skip a letter. Costs and effort are estimates from the simulation.

## Three views of the warehouse

| View | Who computes it? | What changes? |
| --- | --- | --- |
| [Greenhouse warehouse](https://pollen.design-bakery.com/) | The [server](../caretaker/world.mjs#L288-L300) controls shared deliveries. Browsers [replay the motion](../caretaker/match.mjs#L151-L169) from the shared clock. | The blue room showcases difficult trials. The yellow truck moves Pip’s supply order. |
| [All rooms](https://pollen.design-bakery.com/forklift#trials) | The server caches ten route trials per bay. The browser can rerun them locally. | Four replays share one layout. Editing a box makes a private copy. |
| [Sensor run](https://pollen.design-bakery.com/forklift) | The browser runs sensors, models, controller and physics. | Kicks, spills, returned boxes and edits stay with the visitor. |

The [shared layout clock](../caretaker/warehouse-clock.mjs) changes the warehouse every five minutes, deferring changes during dispatch or delivery. [Route trials](../caretaker/trials.mjs) check turning, clearance, pickup, drop and parking. If a batch fails, the planner can try two more at reduced speed. Passing routes are ordered by elapsed time, then clearance. The controller verifies the winner and can reject a stale selection.

In the private run, predicted headroom helps the truck choose a lift. For example, a 107 cm carton in a 122 cm opening has 15 cm to spare. Lifting 8 cm leaves 7 cm. **Sensor report → Shelf fit** separates the model estimate from that physical check. The [forklift guide](../forklift/README.md) describes all five models and the separate rules for QR scans, routing and impact sounds.

## Current lab and future digital twin

Suppose the truck stops just short of a worker. Did the driver spot the worker, or did the simulator prevent the truck from moving closer? Today both can happen. The [proposed warehouse digital twin](warehouse-twin/PROJECT.md) would record the driver’s request, the independent stop decision and the physical result separately.

| Question | Current Pollen | Future goal |
| --- | --- | --- |
| What moves the truck? | JavaScript advances the shared delivery on the server. The [private lab](../caretaker/fork-view.js#L331-L340) steps its own game in the browser. | One server-side 3D physics engine would advance the shared warehouse, even with no viewers. The existing Three.js viewer would display its events. |
| What can the driver see? | [Shared deliveries](../caretaker/match.mjs#L71-L85) use overhead markers and room geometry. The [private instruments](../caretaker/instruments.mjs#L17-L92) supply visible tag identities, ranges, surface categories and vehicle readings. | A separate controller would combine delayed camera images, LiDAR, proximity, wheel, inertial and load readings. It would have no access to hidden positions or scheduled events. |
| Who chooses a move? | Five focused predictors support geometric planning and rules. The [alignment model](../caretaker/forecaster.mjs#L6-L48) already helps rank 125 commands. The ball model forecasts motion from observations. | An action-conditioned model would predict how steering, braking or lifting changes the next observations. A planner would compare commands and reconsider after each move. |
| What stops it? | [Driver checks](../caretaker/driver.mjs#L171-L202) can request a stop. The [private simulator](../caretaker/ball-game.mjs#L108-L128) can also block movement using actual positions. | An [independent guard](warehouse-twin/IMPLEMENTATION-PLAN.md#independent-guard) would brake on sensor evidence, blind spots or lost feedback. The world would keep moving as the truck decelerates. |
| What counts as evidence? | The [existing evaluations](../forklift/README.md#evaluate-the-shipped-models) measure the shipped models and specific simulated trips. | [Offline training](warehouse-twin/IMPLEMENTATION-PLAN.md#offline-training) and [matched driving tests](warehouse-twin/GOALS.md#comparison-rules) would compare complete orders, near misses, dropped loads and time lost waiting. |

The proposed [first aisle](warehouse-twin/PROJECT.md#the-first-working-aisle) starts with published dimensions and explicit assumptions. Calibration would require measurements from a physical site and truck. No real forklift has been controlled, validated or certified through this work.

## Local integrations and data

Start with the [local setup](../README.md#run-locally). Use Node 24. Leave `POLLEN_PUBLIC_ORIGIN` unset locally. The development server listens on loopback, normally port 18442. `POLLEN_PORT` overrides the port.

- [The server](../caretaker/server.mjs) owns the shared world in one Node process. It saves a JSON checkpoint in `caretaker/.state/lab.json` locally. The public instance uses `public-lab.json` on a persistent volume.
- [Provider selection](../caretaker/mistral.mjs) uses `cbcn/deepseek-v4.1-flash` when InferHub is configured and supports `vibe/mistral-medium` via a private LiteLLM gateway. Full repair runs need access to a provider. Local tests can use fake responses.
- [Local Octo sync](../caretaker/octo.mjs) attempts to reach the owner’s private ledger on startup and can write completed reports. It uses the owner’s configured Vault proxy and retries when unavailable. Hosted Pollen skips this integration. For an isolated service check, use `npm run test:public`.
- [The client build](../deploy/build-client.mjs) bundles JavaScript modules with esbuild. [The lab](../caretaker/app.js) and [truck view](../caretaker/fork-view.js) use the DOM and Three.js. The prediction bundle loads separately. The browser generates sound effects locally. The truck’s simulated microphone works even on mute.

## HTTP reference

| Request | Response or action |
| --- | --- |
| `GET /healthz` | Process liveness. Provider availability is a separate check. |
| `GET /state` | Current public lab snapshot. |
| `GET /events?v=4` | [Server-sent events](../caretaker/stream.mjs) with a first snapshot followed by compact updates. |
| `GET /warehouse?bay=A` | Trials and dispatch status. Append `&since=<key>` to omit unchanged trial data. |
| `GET /log?tab=runs&page=1` | Five [journal](../caretaker/journal.mjs) entries per page. Other tabs include `activity`, `mail` and `memory`. |
| `POST /control` | The shared lab accepts only a new experiment. Use the same-origin browser form with JSON, `X-Pollen: lab` and `X-Pollen-Version: 2`. |

For rejected public requests, check the origin and headers (403), lab availability or client version (409), submitted content (422), review rate (429) or provider availability (503). The public service reserves pause, speed and restart controls for local development.

## Data and retention

The shared journal retains up to 50 activities, 40 reports and 24 letters. Names, drawings and outcomes from accepted experiments can appear publicly. When the shared greenhouse has no event-stream viewers for 15 minutes, an idle lab can start a practice incident.

[Submission records](../caretaker/submissions.mjs) connect a successful visitor submission to a random run identifier, browser identifier, session identifier and time. The server keeps at most 500 for up to 30 days. Rejected attempts and automatic practice runs do not create these records. The browser and session identifiers stay private. A run identifier may be public.

The hosted service scopes Secure, HttpOnly, SameSite=Strict cookies to `/control`, renewing the browser identifier for 30 days and the session identifier for 30 minutes. A visitor can see their own experiment badges using up to 40 run identifiers kept in their browser.

The [eye counter](../caretaker/audience.mjs) is a synthetic fixture independent of connections and submissions. It ranges from 265 to 297 and moves by 3 to 16 every two to five minutes. `npm run preview:audience` serves the counter, `/audience.json` and `/events` on [loopback port 18454](http://127.0.0.1:18454/). `npm run test:audience` checks the fixture.
