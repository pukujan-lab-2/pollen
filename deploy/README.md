# Pollen hosting

This directory builds the public instance of Pollen at `pollen.design-bakery.com`. Server Management owns its Komodo job, tunnel and DNS.

## Runtime

- Komodo checks out a private Pollen repository and runs `vps/autodeploy.sh` from this directory. The script builds a Node image tagged with the checkout revision and writes only the tag to the Compose environment file.
- Compose runs one web container with a 256 MiB cap, a read-only filesystem and a dedicated writable volume at `/lab/caretaker/.state`. Only one process can own the shared world. The public lab never restores the Mac’s checkpoint or uses its Octo credentials.
- The service reads `INFERHUB_API_KEY` from the host-managed runtime environment file. The fallback gateway is on the private model network. Secrets stay outside source, images and browser files. No Hindsight, speech worker or audio files are required.
- The public origin must be HTTPS. The edge forwards the public host to port 8080 and must pass through the long-lived event stream without buffering. The liveness path is `/healthz`. Clients receive compact server-sent events, render WebGL and synthesize optional effects locally.
- A server reservation covers moderation, drawing and the active experiment. The public gate checks names, limits review attempts to six per rolling minute across the lab and rejects submissions when moderation is unavailable. A viewer cannot send a command to pause, restart or change speed. The loopback development server skips provider moderation.

## Local verification

From the Pollen directory, run `npm run test:caretaker`, `node deploy/build-client.mjs` and `node deploy/test-public.mjs`. The smoke test runs a temporary copy with fake provider responses bound to loopback. It checks static assets, private paths, public controls, moderation and ten simultaneous submissions. It does not exercise Docker, a live gateway or the shared tunnel.
