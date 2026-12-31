"""Tests for the isolated 3D Digital Twin HTTP+SSE viewer server."""

from __future__ import annotations

import json
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from http.server import ThreadingHTTPServer

from robotics.contracts.validate import validate_observer_message
from robotics.viewer.server import TwinRuntime, make_handler


def test_viewer_api_snapshot_control_and_disturbances() -> None:
    rt = TwinRuntime(preset="glass_fleet", auto_start=False)
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(rt))
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        # Step sim once so event feed is populated
        evt_payload = rt.step_once()
        assert validate_observer_message("ViewEventV1", evt_payload["observer"])["ok"] is True

        # Snapshot endpoint returns schema-valid observer/v1 ViewSnapshotV1
        snap_data = json.loads(urlopen(f"http://127.0.0.1:{port}/api/snapshot").read())
        assert validate_observer_message("ViewSnapshotV1", snap_data["observer"])["ok"] is True
        assert snap_data["meta"]["mode"] == "warehouse60"
        assert snap_data["meta"]["hazard_area_m2"] > 0.5

        # Valid bounded push accepted
        req = Request(
            f"http://127.0.0.1:{port}/api/disturbance",
            data=json.dumps({
                "version": "v1",
                "type": "DisturbanceRequestV1",
                "epoch": snap_data["observer"]["epoch"],
                "nonce": "viewer-test-push-001",
                "expiry_ns": 9_999_999_999_999,
                "kind": "carton_push",
                "target_handle": "carton-A12",
                "direction": [1, 0, 0],
                "force_n": 40,
                "duration_s": 0.2,
            }).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        rec = json.loads(urlopen(req).read())
        assert rec["status"] == "accepted"

        # Illegal steer rejected with 422
        bad = Request(
            f"http://127.0.0.1:{port}/api/disturbance",
            data=json.dumps({
                "version": "v1",
                "type": "DisturbanceRequestV1",
                "epoch": snap_data["observer"]["epoch"],
                "nonce": "viewer-test-bad-002",
                "expiry_ns": 9_999_999_999_999,
                "kind": "steer",
                "target_handle": "forklift-1",
                "direction": [0, -1, 0],
            }).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            urlopen(bad)
            raise AssertionError("Expected 422 for illegal steer")
        except HTTPError as err:
            assert err.code == 422
            bad_rec = json.loads(err.read())
            assert bad_rec["status"] == "rejected"

        # Live policy/control endpoint must never deadlock
        ctl = Request(
            f"http://127.0.0.1:{port}/api/control",
            data=json.dumps({"action": "policy", "value": "jepa_dots2_onnx"}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        ctl_res = json.loads(urlopen(ctl).read())
        assert validate_observer_message("ViewSnapshotV1", ctl_res["observer"])["ok"] is True

        # Static HTML and Three.js vendor module serve cleanly
        html = urlopen(f"http://127.0.0.1:{port}/").read().decode()
        assert "Pollen Twin" in html
        three_js = urlopen(f"http://127.0.0.1:{port}/vendor/three.module.js").read()
        assert len(three_js) > 10_000
    finally:
        server.shutdown()
        server.server_close()
        rt.shutdown()
