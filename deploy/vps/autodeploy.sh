#!/usr/bin/env bash
# Komodo has already pulled the private repository. Pin the image to that checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
exec 9>/tmp/pollen-deploy.lock
flock -n 9 || { echo 'A Pollen build is already running.' >&2; exit 1; }
test -r /home/ubuntu/apps/pollen.env
grep -q '^INFERHUB_API_KEY=.' /home/ubuntu/apps/pollen.env
tag="$(git -c safe.directory="$PWD" rev-parse HEAD | cut -c1-12)"
[[ "$tag" =~ ^[0-9a-f]{12}$ ]]
docker build -t "pollen:$tag" -f deploy/Dockerfile .
bash tools/build-warehouse.sh "$tag"
umask 077
printf 'TAG=%s\n' "$tag" > deploy/.env.tmp
mv deploy/.env.tmp deploy/.env
