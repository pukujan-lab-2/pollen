# Pollen Robotics — Isolated Digital Twin Runtime

This directory is the isolated project root for Pollen's physics-backed warehouse digital twin. It is completely decoupled from the existing Node/Three.js web app (`caretaker/`, `forklift/`, `src/`, `deploy/`, `package.json`, `.dockerignore`), which can build, test, and deploy with `robotics/` absent.

## Status

- **Milestone M0 (complete locally):** Versioned `driver/v1` and `observer/v1` schemas, strict runtime validator (truth-leak blocker, guard-only actuator gate, bounded viewer disturbances), deterministic independent `stub-guard`, golden fixtures, automated isolation check, and RTX 4060 GPU simulator container recipe.
- **Milestone M1+ (ready for Windows RTX 4060):** Ubuntu 26.04 / Gazebo Jetty / ROS 2 Lyrical / DART simulation container under `ops/Dockerfile.sim` and `ops/docker-compose.rtx4060.yml`.

See [../docs/warehouse-twin/PROJECT.md](../docs/warehouse-twin/PROJECT.md), [../docs/warehouse-twin/GOALS.md](../docs/warehouse-twin/GOALS.md), and [../docs/warehouse-twin/IMPLEMENTATION-PLAN.md](../docs/warehouse-twin/IMPLEMENTATION-PLAN.md).

## Commands

```sh
make -C robotics m0                  # Run contract, truth-leak, guard & isolation checks
make -C robotics contracts-test      # Run golden fixture & validator test suite
make -C robotics isolation-test      # Verify strict web/sim/controller separation
make -C robotics web-regression-test # Run existing root web checks unchanged
make -C robotics sim-build-rtx4060   # M1: build isolated GPU Gazebo image (needs Docker + NVIDIA)
make -C robotics physics-test        # M1 placeholder (requires built sim container)
```
