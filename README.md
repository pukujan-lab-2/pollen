# Pollen

Pip cares for one shared greenhouse. When the lab is free, visitors can start a problem for Pip to solve. Each browser controls its own tour, camera and sound. The server owns the world, experiment slot, stock, patrols, recovery and timing.

Open [the lab](https://pollen.design-bakery.com) or [replay a forklift pickup](https://pollen.design-bakery.com/forklift). The replay is independent of the current experiment.

## Run locally

Use Node 24. Install with `npm ci`, run `npm test`, then `npm run build` and `npm run test:public`. Start with `npm start`. The development service listens on loopback port 18442. Its model and private journal integrations need the owner’s local setup. The tests and the forklift replay work without those credentials.

The [hosting guide](deploy/README.md) covers the isolated public instance. The [forklift experiment](forklift/README.md) explains training, the controller baseline and how to reproduce the measurements. The public app ships only the trained numerical model. All 3D rendering and sound effects run on the visitor’s device.
