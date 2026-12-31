"""Milestone M8 tests: Observer bridge, bounded disturbances (V1), reconnect, and JS/Python parity."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess

from robotics.bridge.event_bridge import ObserverBridge
from robotics.sim.models import SceneConfig
from robotics.sim.world import WarehouseSim

ROOT = Path(__file__).resolve().parents[2]


def test_v1_observer_bridge_bounded_disturbances_and_reconnect() -> None:
    sim = WarehouseSim(SceneConfig(include_fragile_crate=True, include_cleanup_robot=True, include_flagger_robot=True))
    sim.trigger_fragile_break(11.5, 0.0)
    bridge = ObserverBridge(sim)

    snap = bridge.connect_client("viewer-1")
    assert snap["type"] == "ViewSnapshotV1"
    assert len(snap["robots"]) == 3
    assert len(snap["floor_hazards"]) == 1

    # Valid bounded push
    push_req = {
        "version": "v1",
        "type": "DisturbanceRequestV1",
        "epoch": 1,
        "nonce": "nonce-v1-push-101",
        "expiry_ns": 5_000_000_000,
        "kind": "carton_push",
        "target_handle": "carton-A12",
        "direction": [1.0, 0.0, 0.0],
        "force_n": 40.0,
        "duration_s": 0.2,
    }
    r1 = bridge.submit_disturbance(push_req)
    assert r1["status"] == "accepted"

    # Duplicate nonce returns duplicate
    r_dup = bridge.submit_disturbance(push_req)
    assert r_dup["status"] == "duplicate"

    # Competing push within 250 ms conflict window rejected
    push_req2 = dict(push_req, nonce="nonce-v1-push-102")
    r_conf = bridge.submit_disturbance(push_req2)
    assert r_conf["status"] == "rejected"
    assert "Conflict window" in r_conf["reason"]

    # Illegal steer / teleport rejected
    bad_steer = dict(push_req, nonce="nonce-v1-steer-99", kind="steer", target_handle="forklift-1")
    bad_steer.pop("force_n")
    bad_steer.pop("duration_s")
    assert bridge.submit_disturbance(bad_steer)["status"] == "rejected"

    # Disconnect viewer, step sim & emit decisions, reconnect & verify zero lost decisions
    bridge.disconnect_client("viewer-1")
    last_seq = snap["last_event_seq"]
    for i in range(3):
        sim.step()
        bridge.publish_event(
            robot_id="forklift-1",
            decision_seq=i + 1,
            reason_code="yield_glass_hazard",
            summary="Slowing for visible glass hazard ahead.",
            guard_state="routine_yield",
        )
    resync = bridge.reconnect_client("viewer-1", last_seq)
    assert len(resync["missed_decisions"]) == 3

    # Cross-validate Python-generated ViewSnapshotV1 + ViewEventV1 directly through Node validate.mjs
    payload_json = json.dumps({"snapshot": resync["snapshot"], "event": resync["missed_decisions"][-1]})
    js_code = f"""
    import {{ validateObserverMessage }} from './contracts/validate.mjs';
    const data = {payload_json};
    console.log(JSON.stringify([
      validateObserverMessage('ViewSnapshotV1', data.snapshot).ok,
      validateObserverMessage('ViewEventV1', data.event).ok,
    ]));
    """
    proc = subprocess.run(["node", "--input-type=module", "-e", js_code], cwd=ROOT, check=True, capture_output=True, text=True)
    assert json.loads(proc.stdout.strip()) == [True, True]
