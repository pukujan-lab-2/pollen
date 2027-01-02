#!/usr/bin/env bash
# The warehouse has its own build context allowlist and no greenhouse state.
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -t "pollen-warehouse:${1:?Missing release tag}" -f robotics/Dockerfile .
