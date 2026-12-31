.PHONY: m0 contracts-test isolation-test web-regression-test sim-build-rtx4060 physics-test

NODE ?= node

m0: contracts-test isolation-test

contracts-test:
	$(NODE) --test evaluation/tests/m0-contracts-isolation.test.mjs

isolation-test:
	$(NODE) ops/check-isolation.mjs

web-regression-test:
	cd .. && npm test && npm run test:audience && npm run build

sim-build-rtx4060:
	@command -v docker >/dev/null 2>&1 || { echo "Docker not available on this host; run on the Windows RTX 4060 host."; exit 1; }
	docker build -f ops/Dockerfile.sim -t pollen-robotics-sim:m1-dev .

physics-test:
	@echo "Milestone M1 placeholder: requires built pollen-robotics-sim:m1-dev image on Linux/RTX 4060 host."
	@exit 1
