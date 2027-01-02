# How Pollen reaches production

The [private Pollen repository](https://github.com/pukujan-lab-2/pollen/tree/main) owns application code, weights, [image build](Dockerfile) and [Compose](docker-compose.vps.yml). **GitHub main is the source of truth.** Komodo regularly compares that revision with the image serving [Pollen](https://pollen.design-bakery.com/).

[Server Management](https://github.com/pukujan-lab-2/server-management/blob/main/komodo/resources/pollen.toml) owns the Komodo resources. Its [service registry](https://github.com/pukujan-lab-2/server-management/blob/main/vps/services.toml) and [operating notes](https://github.com/pukujan-lab-2/server-management/blob/main/docs/pollen.md) cover the host, tunnel and DNS. Credentials and live data stay outside both repositories.

## From commit to container

1. Komodo’s `pollen-deploy-on-push` runs on a schedule, at second 19 of every third minute. It pulls the private `main` checkout into `/home/ubuntu/apps/pollen` on the VPS, cloning if needed.
2. If the running `web` image already matches the commit, Komodo skips deployment. A missing or different tag triggers the `pollen` stack. A documentation commit can therefore trigger a build too.
3. The stack calls [autodeploy.sh](vps/autodeploy.sh) from this directory. It takes an exclusive lock, checks the host-managed runtime configuration and builds `pollen` and `pollen-warehouse` with the first 12 characters of HEAD as their shared tag.
4. The Node 24 Alpine build installs locked dependencies, runs `node --test caretaker/test.mjs` and [bundles the client](build-client.mjs). The [warehouse build](../robotics/Dockerfile) bundles the truck camera, checks the six ONNX files and steps the simulation. Only two successful builds replace `deploy/.env` with the new `TAG` value.
5. Compose runs the selected image as `pollen-web`. The edge routes the public HTTPS host to `pollen-web:8080`. Server-sent events must pass through without buffering.

## Check changes locally

Run these commands from the repository root on Node 24.

```sh
npm ci
npm test
npm run test:audience
npm run build
npm run test:public
```

The [public smoke test](test-public.mjs) uses fake providers on loopback. It checks public assets and metadata, private paths, moderation, control restrictions and ten simultaneous submissions. The local suite covers more than the image build. Docker, live providers and edge routing need separate verification.

## Verify the release

From an authorized workstation with the `vps` SSH alias, compare the first 12 hexadecimal characters across GitHub, the checkout and the running image.

```sh
git ls-remote origin refs/heads/main
ssh vps 'cd /home/ubuntu/apps/pollen && git -c safe.directory="$PWD" rev-parse HEAD'
ssh vps 'docker inspect --format "{{.Config.Image}} {{.State.Health.Status}}" pollen-web'
curl --fail --silent --show-error https://pollen.design-bakery.com/healthz
```

Expect a matching tag, `healthy` and `{"ok":true}`. The health endpoint proves the process responds. Verify the [greenhouse](https://pollen.design-bakery.com/) and [forklift](https://pollen.design-bakery.com/forklift) separately. A healthy process can still have an unreachable provider.

| Symptom | Check |
| --- | --- |
| Checkout behind GitHub | Last scheduled action, repository authentication and pull or clone result. |
| Image behind checkout | Stack build log, deploy lock, runtime file availability and caretaker tests. The previous tag can remain after a failed build. |
| Local health succeeds, public page fails | Edge network, public host, tunnel and DNS in Server Management. |
| Lab loads but stops updating | Inspect the long-lived `/events?v=4` stream and edge buffering. |
| Public experiments cannot start | Check the existing reservation, rate limit and moderation provider before retrying. |

## State and rollback

The warehouse runs on a private Compose network behind the web service. Its 768 MiB memory limit and 1.5 CPU limit are separate from the web service. Contact logs and the warehouse stock checkpoint (`stock.json`) share `pollen-warehouse-incidents`. The warehouse restarts with a fresh shift. The greenhouse resubmits open tickets and keeps completed receipts. This configuration does not mount local Octo credentials or export hosted telemetry to DuckLake.

A single non-root Node process owns the greenhouse. Compose sets a 256 MiB limit and read-only filesystem. The writable `pollen-public-state` volume mounts at `/lab/caretaker/.state`. Preserve it across releases. The hosted lab skips the Mac’s Octo sync and private checkpoint.

`/home/ubuntu/apps/pollen.env` supplies `INFERHUB_API_KEY`. The fallback gateway uses the private model network. The generated Compose tag file is separate from that runtime file.

To roll back application code, revert the affected change on GitHub `main`, let the scheduled action deploy the revert, then repeat the checks above. A code revert leaves the public checkpoint intact. Check state compatibility before reverting a change to the checkpoint format. Direct edits to the host checkout can conflict with the next pull.
