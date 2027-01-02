"""Telemetry tests use an in-memory sink, never the operator's configured workspace."""
import json
from collections import Counter

import pytest

from robotics.telemetry.__main__ import observer_rows
from robotics.telemetry.events import SECOND, contact_rows, row
from robotics.telemetry.recorder import Recorder
from robotics.viewer.server import TwinRuntime


class Sink:
    workspace = "test-scope"

    def __init__(self):
        self.rows = []

    def insert(self, encoded):
        self.rows.extend(json.loads(encoded))


def test_recording_is_one_way_and_captures_every_guard_tick(tmp_path):
    sink = Sink()
    out = Recorder(sink, tmp_path)
    logged = TwinRuntime(auto_start=False, seed=89, recorder=out)
    reference = TwinRuntime(auto_start=False, seed=89)
    try:
        for _ in range(24):
            l, r = logged.step_once(), reference.step_once()
            assert l["observer"]["poses"] == r["observer"]["poses"]
            assert l["meta"]["trucks"] == r["meta"]["trucks"]
    finally:
        logged.shutdown()
        reference.shutdown()
    assert out.status()["dropped"] == 0
    assert Counter(rec["kind"] for rec in sink.rows) == {
        "run_start": 1, "scene": 24, "decision": 36, "guard": 144, "run_end": 1,
    }
    for truck in (1, 2, 3):
        ticks = [v for v in sink.rows if v["truck"] == truck]
        assert [r["sim_ns"] for r in ticks] == list(range(0, 1_200_000_000, 20_000_000))
        for event in ticks:
            info = json.loads(event["detail"])
            assert "gap_m" in info["surround"] and "sweep_m" in info["surround"]
            if event["kind"] == "guard":
                assert "target_ns" not in event
                continue
            assert len(info["inputs"]) == 52
            assert len(info["streams"]["lidar_16"]["data"]["polar_36_m"]) == 36
            assert len(info["streams"]["lidar_16"]["data"]["surround_mm"])%3 == 0
            if truck!=3 and info["selection"]["options"]:
                assert all("gap_m" in opt for opt in info["selection"]["options"])
            assert event["command_mps"] == info["action"]["speed_mps"]
            assert event["requested_mps"] == info["proposal"]["speed_mps"]
            assert "poses" not in info
            if logged._predictors:
                assert event["target_ns"] == event["sim_ns"] + SECOND
    assert not list(out.directory.glob("*.gz"))


def test_outage_retries_from_disk_with_same_identity(tmp_path):
    class Unavailable(Sink):
        def insert(self, encoded):
            raise TimeoutError()

    recorder = Recorder(Unavailable(), tmp_path)
    recorder.put(row("seeded-run", 44, "guard", 50, 2, detail={"reason": "hold"}))
    recorder.close()
    assert len(list(recorder.directory.glob("*.json.gz"))) == 1
    db = Sink()
    retry = Recorder(db, tmp_path)
    retry.close()
    assert [r["run_id"] for r in db.rows] == ["seeded-run"]
    assert json.loads(db.rows[0]["detail"]) == {"reason": "hold"}
    assert not list(retry.directory.glob("*.json.gz"))


def test_legacy_observer_has_no_invented_commands():
    sim = TwinRuntime(auto_start=False, seed=55)
    try:
        prior = {}
        first = list(observer_rows("run", 55, sim.step_once(), prior))
        assert len(first) == 3
        assert all("command_mps" not in v and v["sim_ns"] == 0 for v in first)
        assert not list(observer_rows("run", 55, sim.step_once(), prior))
        assert len(list(observer_rows("run", 55, sim.step_once(), prior))) == 3
    finally:
        sim.shutdown()


def test_archived_forecasts_use_the_time_they_predicted():
    from pathlib import Path
    data = json.loads((Path(__file__).parents[1] / "reports/hall-contacts.json").read_text())
    events = data["events"]
    for e in events:
        contact, *clip = contact_rows(e, historical=True)
        assert e["sim_ns"] == contact["sim_ns"]
        assert len(clip) == 21
        matches = {r["target_ns"]: r for r in clip}
        assert sum(r["sim_ns"] in matches for r in clip) == 11
        assert matches[clip[-1]["sim_ns"]]["h_jepa_m"] == pytest.approx(
            e["forecast_for_last_scan"]["forecast_front_1s_m"]["H-JEPA"]
        )
