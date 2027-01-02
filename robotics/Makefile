.PHONY: all m0 contracts-test isolation-test m1 m2 m3 m4_test m4 m5 m5_m6_test m6 m7 m8 viewer viewer-test web-regression-test sim-build-rtx4060 train-load train-surround compare-warehouse

NODE ?= node
PY ?= .venv/bin/python
PYTEST ?= .venv/bin/pytest

all: m0 m1 m2 m3 m4_test m5_m6_test m7 m8 viewer-test

m0: contracts-test isolation-test
	$(PYTEST) evaluation/tests/test_m0_parity.py

contracts-test:
	$(NODE) --test evaluation/tests/m0-contracts-isolation.test.mjs

isolation-test:
	$(NODE) ops/check-isolation.mjs

m1:
	$(PYTEST) evaluation/tests/test_m1_physics.py

m2:
	$(PYTEST) evaluation/tests/test_m2_sensors_guard.py

m3:
	$(PYTEST) evaluation/tests/test_m3_first_aisle.py

m4_test:
	$(PYTEST) evaluation/tests/test_m4_dataset.py

m4: m4_test
	PYTHONPATH=.. $(PY) -m robotics.training.collect

m5:
	PYTHONPATH=.. $(PY) -m robotics.training.train

m5_m6_test:
	$(PYTEST) evaluation/tests/test_m5_m6_models.py

m6:
	PYTHONPATH=.. $(PY) -m robotics.evaluation.compare

m7:
	$(PYTEST) evaluation/tests/test_m7_warehouse_multi_robot.py

m8:
	$(PYTEST) evaluation/tests/test_m8_bridge_viewer.py

viewer-test:
	$(PYTEST) evaluation/tests/test_viewer_server.py evaluation/tests/test_predictive.py evaluation/tests/test_surround.py evaluation/tests/test_hall_probes.py evaluation/tests/test_viewer_failures.py evaluation/tests/test_telemetry.py

train-load:
	PYTHONPATH=.. $(PY) -m robotics.training.load

train-surround:
	PYTHONPATH=.. $(PY) -m robotics.training.surround

compare-warehouse:
	PYTHONPATH=.. $(PY) -m robotics.evaluation.warehouse_comparison

viewer:
	PYTHONPATH=.. $(PY) -m robotics.viewer.server

web-regression-test:
	cd .. && npm test && npm run test:audience && npm run build

sim-build-rtx4060:
	@command -v docker >/dev/null 2>&1 || { echo "Docker not available on this host; run on the Windows RTX 4060 host."; exit 1; }
	docker build -f ops/Dockerfile.sim -t pollen-robotics-sim:m1-dev .
