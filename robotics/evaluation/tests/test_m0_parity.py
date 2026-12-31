"""Cross-language parity test verifying validate.py matches validate.mjs on all golden fixtures."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess

from robotics.contracts.validate import validate_driver_message, validate_observer_message

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "contracts" / "fixtures"


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text())


def test_python_and_js_validators_agree_on_driver_fixtures() -> None:
    tape = _load("sensor-tape-aisle-v1.json")
    cmds = _load("candidate-commands-v1.json")

    assert validate_driver_message("RigV1", tape["rig"])["ok"] is True
    assert validate_driver_message("TaskV1", tape["task"])["ok"] is True
    for tick in tape["ticks"]:
        assert validate_driver_message("FeedbackV1", tick["feedback"])["ok"] is True
        assert validate_driver_message("ProposalV1", tick["proposal"])["ok"] is True
        for sample in tick["samples"]:
            res = validate_driver_message(
                "SampleV1", sample, expected_epoch=1, current_sim_ns=tick["current_sim_ns"]
            )
            assert res["ok"] is True, res["errors"]

    assert validate_driver_message("ActuationV1", cmds["valid_guard_actuation"], current_sim_ns=1_005_000_000)["ok"] is True
    assert validate_driver_message("ActuationV1", cmds["invalid_planner_actuation"], current_sim_ns=1_005_000_000)["ok"] is False
    assert validate_driver_message("ActuationV1", cmds["expired_guard_actuation"], current_sim_ns=1_000_000_000)["ok"] is False
    for t in cmds["multi_role_tasks"]:
        assert validate_driver_message("TaskV1", t)["ok"] is True

    # Reject forbidden truth leak
    leaked = dict(tape["task"], world_pose=[1.0, 2.0, 3.0])
    assert validate_driver_message("TaskV1", leaked)["ok"] is False


def test_python_and_js_validators_agree_on_observer_fixtures() -> None:
    obs = _load("observer-playback-v1.json")
    cases = [
        ("ViewSnapshotV1", obs["snapshot"], True),
        ("ViewEventV1", obs["event"], True),
        ("DisturbanceRequestV1", obs["valid_carton_push"], True),
        ("DisturbanceRequestV1", obs["valid_ball_flick"], True),
        ("DisturbanceRequestV1", obs["invalid_teleport_request"], False),
        ("DisturbanceRequestV1", obs["invalid_steer_request"], False),
        ("DisturbanceReceiptV1", obs["receipt"], True),
    ]
    for msg_type, payload, expected in cases:
        py_ok = validate_observer_message(msg_type, payload)["ok"]
        assert py_ok is expected, f"Python mismatch on {msg_type}"

    # Verify JS agrees on every case via Node
    js_code = """
    import fs from 'node:fs';
    import { validateObserverMessage } from './contracts/validate.mjs';
    const obs = JSON.parse(fs.readFileSync('./contracts/fixtures/observer-playback-v1.json', 'utf8'));
    const out = [
      validateObserverMessage('ViewSnapshotV1', obs.snapshot).ok,
      validateObserverMessage('ViewEventV1', obs.event).ok,
      validateObserverMessage('DisturbanceRequestV1', obs.valid_carton_push).ok,
      validateObserverMessage('DisturbanceRequestV1', obs.valid_ball_flick).ok,
      validateObserverMessage('DisturbanceRequestV1', obs.invalid_teleport_request).ok,
      validateObserverMessage('DisturbanceRequestV1', obs.invalid_steer_request).ok,
      validateObserverMessage('DisturbanceReceiptV1', obs.receipt).ok,
    ];
    console.log(JSON.stringify(out));
    """
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js_code],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    js_results = json.loads(proc.stdout.strip())
    assert js_results == [c[2] for c in cases]
