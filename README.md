# Pollen

Pip cares for one shared greenhouse. When the lab is free, visitors can start a problem for Pip to solve. Each browser controls its own tour, camera and sound. The server owns the world, experiment slot, stock, patrols, recovery and timing.

Open [the lab](https://pollen.design-bakery.com) or [compare forklift routes](https://pollen.design-bakery.com/forklift). The replay follows the shared warehouse layout. Moving a box creates a private copy in your browser.

## Run locally

Use Node 24. Install with `npm ci`, run `npm test`, then `npm run build` and `npm run test:public`. Start with `npm start`. The development service listens on loopback port 18442. Its model and private journal integrations need the owner’s local setup. The tests and the forklift replay work without those credentials.

The [hosting guide](deploy/README.md) covers the isolated public instance. The [forklift experiment](forklift/README.md) explains training, the controller baseline and how to reproduce the measurements. The public app ships the trained numerical models. All 3D rendering and sound effects run on the visitor’s device.

## Private experiment records

After accepting a visitor’s experiment, the server stores a random browser ID, session ID, run ID and timestamp in the private state volume. A browser can be recognized for 30 days after a submission. A session expires after 30 minutes without an accepted submission. The log retains the latest 500 records within 30 days. Rejected, automatic and earlier experiments have no such attribution. Clearing cookies or switching browsers starts a new identity. This can count distinct submitting browsers only. A person may use several browsers.

The journal marks submissions saved in this browser using up to 40 local run IDs. Private IDs stay out of reports, model prompts and the event stream. The in-game eye counter is synthetic and separate from both the log and the actual number of open connections that controls practice runs.

## Local audience fixture

Run `npm run preview:audience` to serve a synthetic sample on `http://127.0.0.1:18454/`. The JSON endpoint at `/audience.json` and the event stream at `/events` share one value, between 265 and 297, changing by 3 to 16 every two to five minutes. The local endpoints stay outside the public runtime. Test the audience generator with `npm run test:audience`.
