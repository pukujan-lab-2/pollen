"""The existing forklift UI observes one server-owned warehouse."""

from __future__ import annotations

import json
import math
import threading
import zlib
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import mujoco
import pytest

from robotics.contracts.validate import validate_observer_message
from robotics.controller.perception.fusion import SensorFusion
from robotics.controller.planning.hall import AisleCoordinator, HallPlanner, itinerary
from robotics.viewer.server import TwinRuntime, make_handler
from robotics.viewer.traffic import clear, helper_target, route


def test_viewer_api_snapshot_control_and_disturbances() -> None:
    rt = TwinRuntime(auto_start=False, seed=55)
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
        assert snap_data["meta"]["hazard_area_m2"] == 0
        assert "preset" not in snap_data["meta"]
        assert len(snap_data["layout"]["racks"]) == 10
        assert len(snap_data["layout"]["people"]) == 20
        assert len(snap_data["meta"]["workers"]) == 20
        assert len(snap_data["meta"]["parcels"]) == 8
        trucks = snap_data["meta"]["trucks"]
        assert [u["id"] for u in trucks] == ["forklift-1", "forklift-2", "forklift-3"]
        assert [u["cargo"] for u in trucks] == [q["handle"] for q in snap_data["observer"]["cartons"]]
        assert [u["pickup"] for u in trucks] == ["A12", "C08", "E02"]
        assert {u["drop"] for u in trucks} == {"B04", "D06", "F10"}
        assert all(set(u["forecasts"]) == set(rt._predictors) for u in trucks)
        assert all(not u["forecast_errors"] for u in trucks)
        assert len(snap_data["history"]) == len(trucks)
        for i, scan in enumerate(snap_data["meta"]["readings"]):
            assert len(scan["polar_m"]) == 36 and scan["ms"] == 0 and scan["expected"] == {}
            assert scan["front"] == trucks[i]["front_m"]
            assert scan["polar_m"] == [round(float(x), 3) for x in rt.drivers[i].fusion.state.polar_36_m]
            assert snap_data["history"][i] == [{"ms": 0, "front": scan["front"], "expected": {}}]
        assert snap_data["meta"]["failures"]["count"] == 0
        log = json.loads(urlopen(f"http://127.0.0.1:{port}/api/failures").read())
        assert log == rt.failure_payload() and log["events"] == []
        assert all(
            len({id(getattr(d, part)) for d in rt.drivers}) == 3
            for part in ("fusion", "emu", "guard", "planner", "forecasts")
        )
        assert len(snap_data["meta"]["cargo_q"]) == 4
        assert len(snap_data["meta"]["suspension"]) == 3
        assert evt_payload["observer"]["poses"] == (
            snap_data["observer"]["robots"] + snap_data["observer"]["cartons"] + snap_data["observer"]["actors"]
        )

        # Valid bounded push accepted
        req = Request(
            f"http://127.0.0.1:{port}/api/disturbance",
            data=json.dumps(
                {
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
                }
            ).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        rec = json.loads(urlopen(req).read())
        assert rec["status"] == "accepted"

        # Illegal steer rejected with 422
        bad = Request(
            f"http://127.0.0.1:{port}/api/disturbance",
            data=json.dumps(
                {
                    "version": "v1",
                    "type": "DisturbanceRequestV1",
                    "epoch": snap_data["observer"]["epoch"],
                    "nonce": "viewer-test-bad-002",
                    "expiry_ns": 9_999_999_999_999,
                    "kind": "steer",
                    "target_handle": "forklift-1",
                    "direction": [0, -1, 0],
                }
            ).encode(),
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

        # Neither a stale page nor a second viewer can change the shared run.
        for action in ("policy", "preset", "reset"):
            ctl = Request(
                f"http://127.0.0.1:{port}/api/control",
                data=json.dumps({"action": action, "value": "blind_crossing"}).encode(),
            )
            with pytest.raises(HTTPError) as error:
                urlopen(ctl)
            assert error.value.code == 404
        assert rt.snapshot_payload()["observer"] == snap_data["observer"]

        html = urlopen(f"http://127.0.0.1:{port}/").read().decode()
        assert html == urlopen(f"http://127.0.0.1:{port}/forklift").read().decode()
        assert 'id="truckHUD"' in html and "data-preset" not in html and "data-policy" not in html
        script = urlopen(f"http://127.0.0.1:{port}/app.js").read()
        assert b"/api/events" in script and b"/api/control" not in script
        assert b"forecastPlot" in script and b"polar_m" in script
        css = urlopen(f"http://127.0.0.1:{port}/style.css").read()
        assert b".forkReplay" in css and b"#followList" in css
        assert urlopen(f"http://127.0.0.1:{port}/Manrope").read()[:4] == b"wOF2"
    finally:
        server.shutdown()
        server.server_close()
        rt.shutdown()


def test_shift_keeps_the_same_warehouse_and_recovers_after_incidents() -> None:
    rt = TwinRuntime(auto_start=False, seed=55)
    try:
        sim = rt.sim
        command = {"order": "greenhouse-1", "part": "Copper"}
        rt.desk.request(command, sim.sim_ns)
        a, b = rt.subscribe(), rt.subscribe()
        rt.step_once()
        assert a.get_nowait() == b.get_nowait()
        rt.unsubscribe(a)
        start = rt.snapshot_payload()["observer"]
        kinds = set()
        observed = set()
        previous_positions = {}
        max_loaded_x = 0
        max_fork_height = 0
        loaded, delivered = set(), set()
        roaming = set()
        visited = set()
        # Allow two job windows for the fleet to deliver and return through
        # pedestrian holds. Individual delivery timeouts remain 300 seconds.
        for _ in range(20 * 600):
            frame = rt.step_once()
            event, meta = frame["observer"], frame["meta"]
            assert sim is rt.sim and event["epoch"] == start["epoch"]
            for i, truck in enumerate(meta["trucks"]):
                assert truck["guard"] != "latched_fault"
                if truck["forklift_carrying"]:
                    assert sim.data.eq_active[i]
                    loaded.add(truck["id"])
                if truck["deliveries"]:
                    delivered.add(truck["id"])
            assert meta["fleet_deliveries"] == sum(truck["deliveries"] for truck in meta["trucks"])
            positions = {r.get("robot_id", r.get("handle")): r["pose"] for r in event["poses"]}
            for key in ("carton-A12", "actor-1", "cleanup-1"):
                if key in previous_positions and previous_positions[key] != positions[key]:
                    observed.add(key)
            previous_positions = positions
            x, y, yaw = positions["forklift-1"]
            if abs(meta["steer"]) > 0.4 and abs(yaw) > 0.2 and meta["speed_mps"] < -0.2:
                observed.add("reverse turn")
            if meta["falling"] and max(map(abs, meta["falling"][4:])) > 0.15:
                observed.add("tumbling")
            if any(v[2] < -0.18 for v in meta["workers"].values()):
                observed.add("crouch")
            for person in meta["extra_actors"]:
                if person["profile"] not in ("picker", "runner", "child"):
                    continue
                px, py, _ = person["pose"]
                if abs(px - 9) > 2 and abs(px - 26) > 2:
                    visited.add((int(px // 12), int((py + 20) // 8)))
                    if abs(py) > 7:
                        roaming.add(person["handle"])
            if meta["forklift_carrying"]:
                max_fork_height = max(max_fork_height, meta["fork_height"])
                assert sim.data.eq_active[0]
                if meta["fork_height"] > 1.9:
                    assert positions["carton-A12"][2] > 1.85
                max_loaded_x = max(max_loaded_x, positions["forklift-1"][0])
            if meta["incidents"]:
                kinds.add(meta["incidents"][0]["kind"])
            if meta["light_level"] < 0.12 and meta["guard"] == "routine_yield":
                observed.add("dark stop")
            if meta["smoke_density"] > 0.3:
                observed.add("smoke")
            if event["floor_hazard_updates"] and meta["flagger_beacon"] == "amber":
                observed.add("warning")
            if (
                meta["deliveries"]
                and meta["forklift_phase"] == "return_to_pickup"
                and meta["speed_mps"] > 0.1
                and 30 < x < 41
                and y < -7
            ):
                # A released pallet used to snag on the tines and follow the
                # truck all the way back despite a successful delivery count.
                assert abs(positions["carton-A12"][0] - 46) < 0.65
                assert positions["carton-A12"][2] == pytest.approx(1.852, abs=0.02)
                assert not meta["forklift_carrying"] and not sim.data.eq_active[0]
                observed.add("return")
            if "return" in observed and "clear" in kinds and "ball" in kinds and len(delivered) == 3:
                break
        receipt = rt.desk.request(command, sim.sim_ns)
        assert receipt["phase"] == "ready" and receipt["part"] == "Copper"
        assert receipt["picked"] < receipt["received"] < receipt["cleared"]
        assert receipt["attempts"] > 1 and receipt["problem"] == "refused"
        assert {"crossing", "lights", "smoke", "runner", "rack", "glass", "clear", "ball", "delivery"} <= kinds
        assert {"carton-A12", "actor-1", "cleanup-1", "dark stop", "smoke", "warning", "return"} <= observed
        assert {"reverse turn", "tumbling", "crouch"} <= observed
        assert loaded == delivered == {"forklift-1", "forklift-2", "forklift-3"}
        assert meta["floor_pickups"] >= 8
        assert sum(u["detours"] for u in meta["trucks"]) >= 1
        assert len(roaming) >= 8 and len(visited) >= 15
        assert max_fork_height > 1.95
        assert max_loaded_x > 44 and meta["hazard_cleared_m2"] > 0
        assert rt.snapshot_payload()["observer"]["last_event_seq"] == event["event_seq"]
        assert rt.snapshot_payload()["meta"]["incidents"] == meta["incidents"]
        assert b.qsize() <= 3
    finally:
        rt.shutdown()


def test_returns_use_both_aisles_and_yield_in_each_gear() -> None:
    first, second = itinerary(0)[-1].path, itinerary(1)[-1].path
    assert max(y for x, y in first if 13 < x < 21) > -1
    assert max(y for x, y in second if 13 < x < 21) < -8
    state = SensorFusion(1, start_pose=(5.0, 2.67, math.pi / 2)).state
    planner = HallPlanner(1)
    for name, sign in (("turn_out", -1), ("insert", 1)):
        planner.index = next(i for i, v in enumerate(planner.jobs) if v.name == name)
        planner.segment = 0
        state.min_front_m = state.min_rear_m = 20.0
        assert planner.propose(state)["speed_mps"] * sign > 0
        state.min_front_m = state.min_rear_m = 1.0
        assert planner.propose(state)["speed_mps"] == 0


def test_navigation_between_shelves_and_relocalisation_after_a_skid() -> None:
    start, end = (16.0, 1.0), (36.0, 16.0)
    points = route(start, end)
    assert len(points) > 1 and points[-1] == end
    assert all(clear(a, b, 0.41) for a, b in zip([start] + points, points))
    # A crate can land closer to the rack lip than the sweeper radius.
    q, final = helper_target((21.0, -2.0), (5.0, 11.54), (46.0, 2.0, 0.0))
    assert not final and clear((21.0, -2.0), q, 0.72)
    fusion = SensorFusion(1, start_pose=(5.0, 5.2, 1.6))
    for _ in range(12):
        fusion._read_floor_tag("F1/1", {"along_m": 0, "across_m": 1, "skew_rad": -math.pi / 2})
    assert fusion.state.odom_y == pytest.approx(4.0, abs=0.01)
    assert fusion.state.odom_x == pytest.approx(5.0, abs=0.01)


def test_clamp_needs_physical_alignment_and_no_free_lift_on_an_expired_lease() -> None:
    rt = TwinRuntime(auto_start=False, seed=32)
    try:
        sim = rt.sim
        sim._grip("close")
        assert not sim._carrying_pallet and not sim.data.eq_active[0]
        rt.step_once()
        target = sim.data.ctrl[3]
        assert target > 0
        ckpt = sim.save_checkpoint()
        for _ in range(15):
            sim.step()
        assert sim.data.ctrl[3] < target + 0.02
        sim.restore_checkpoint(ckpt)
        assert sim.data.ctrl[3] == pytest.approx(target)
    finally:
        rt.shutdown()


def test_worker_approaches_and_clears_a_ball_without_moving_the_truck() -> None:
    rt = TwinRuntime(auto_start=False, seed=8)
    try:
        sim = rt.sim
        sim.data.joint("ball_free").qpos[:3] = [6.1, 3.12, 0.14]
        mujoco.mj_forward(sim.model, sim.data)
        pos = sim.forklift_pose()
        assert rt.shift.traffic.clear_ball(sim, 0.6) is None
        kick = rt.shift.traffic.clear_ball(sim, 2.0)
        assert kick and kick[0] > 0 and sim.forklift_pose() == pos
        assert any(w.kick_until > 2.0 for w in rt.shift.traffic.people)
        # A helper between the pallet and the spill must yield sideways.
        target, final = helper_target((18.0, 0.9), (19.0, -0.9), (17.0, 0.0, 0.0))
        assert not final and target[1] > 2.0
    finally:
        rt.shutdown()


def test_sweeper_backs_clear_of_a_rack_before_turning_towards_glass() -> None:
    rt = TwinRuntime(auto_start=False, seed=55)
    try:
        sim = rt.sim
        rt.shift.spill = True
        sim.trigger_fragile_break(40.69, -7.94)
        # A real corner contact from the outside return aisle. The brush
        # is angled into the rack and continued forward torque jams it.
        x, y, h = sim.cfg.cleanup_start
        for joint, value in zip(("clean_x", "clean_y", "clean_yaw"), (36 - x, -6.62 - y, 1.134 - h)):
            sim.data.joint(joint).qpos[0] = value
        mujoco.mj_forward(sim.model, sim.data)
        for _ in range(1500):
            rt._fleet()
            sim.step()
            if not sim.hazards.active_area_m2():
                break
        assert rt._brush_reverse_until > 0 and not sim.hazards.active_area_m2()
    finally:
        rt.shutdown()


def test_sensor_coverage_and_disturbance_are_vehicle_specific():
    rt = TwinRuntime(auto_start=False, seed=17)
    try:
        sim = rt.sim

        def place(i, x):
            truck = sim.trucks[i]
            sim.data.joint(truck.prefix + "fork_x").qpos[0] = x - truck.start[0]
            sim.data.joint(truck.prefix + "fork_y").qpos[0] = -truck.start[1]
            sim.data.joint(truck.prefix + "fork_yaw").qpos[0] = 0
            mujoco.mj_forward(sim.model, sim.data)

        place(0, 29.0)
        place(1, 34.0)
        lead = rt.drivers[0].emu
        assert 3.0 < lead.cast_lidar_16()["min_front_m"] < 5.0
        place(1, 43.0)
        assert lead.cast_lidar_16()["min_front_m"] > 9.0
        cmd = {
            "version": "v1",
            "type": "DisturbanceRequestV1",
            "epoch": sim.epoch,
            "nonce": "test-fleet-abc2",
            "expiry_ns": 999999999,
            "kind": "carton_push",
            "target_handle": "carton-C08",
            "direction": [1, 0, 0],
            "force_n": 40,
            "duration_s": 0.2,
        }
        assert (
            rt.submit_disturbance(dict(cmd, target_handle="carton-fake", nonce="test-fleet-abc1"))["status"]
            == "rejected"
        )
        assert rt.submit_disturbance(cmd)["status"] == "accepted"
        sim.step()
        forces = [sim.data.xfrc_applied[sim._body_id[t.prefix + "cargo_pallet"], 0] for t in sim.trucks]
        assert forces == [0, 40, 0]
    finally:
        rt.shutdown()


def test_lane_claims_release_and_do_not_halt_unrelated_trucks():
    lanes = AisleCoordinator()
    assert lanes.update([None, "north", "south"]) == [False, False, False]
    assert lanes.update(["south", "north", "south"]) == [True, False, False]
    assert lanes.update(["south", "north", None]) == [False, False, False]
    assert lanes.update(["south", "north", "south"]) == [False, False, True]
    assert lanes.update(["north", "north", "south"]) == [True, False, False]


def test_lidar_path_search_requires_consistent_scans_and_rejoins_aisle():
    from robotics.controller.planning.aisle_search import AisleSearch
    from robotics.controller.planning.hall import rounded

    path = rounded((0.0, 0.0), (23.0, 0.0))
    st = SensorFusion(1, start_pose=(0.0, 0.0, 0.0)).state
    search = AisleSearch()
    for i in range(15):
        st.sim_ns = i * 100_000_000
        st.scan_xy = [[7.0, i * 0.4 - 3]]
        assert search.follow(st, path, 0) is path
    for i in range(15, 31):
        st.sim_ns = i * 100_000_000
        st.scan_xy = [[7.0, 0.0], [7.0, -0.5], [7.0, -1.0], [7.0, -1.5], [7.0, -2.0], [7.0, -2.5]]
        detour = search.follow(st, path, 0)
    assert search.count == 1 and max(y for x, y in detour) > 1.3
    assert detour[search.merge_at :] == path[search.merge_at :]
    assert search.follow(st, path, search.merge_at) is path


def test_worker_steps_clear_of_a_stalled_forklift_at_a_loading_bay():
    rt = TwinRuntime(auto_start=False, seed=21)
    try:
        sim, traffic = rt.sim, rt.shift.traffic
        worker = traffic.people[0]
        worker.pause_until = 20
        for axis, goal, current in zip(("x", "y"), (19.86, 17.43), sim.body_pos(worker.name)):
            sim.data.joint(f"{worker.name}_{axis}").qpos[0] += goal - current
        mujoco.mj_forward(sim.model, sim.data)
        scan = rt.drivers[1].emu.cast_lidar_16
        assert scan()["min_front_m"] < 2.23
        for i in range(820):
            sim.step(ped_velocity=traffic.step(sim, i * sim.cfg.step_s), observe=False)
        assert worker.aside_until > 0 and scan()["min_front_m"] > 3
        assert abs(sim.body_pos(worker.name)[0] - 19) > 1.8
    finally:
        rt.shutdown()


def test_persistent_obstruction_requires_clear_rear_before_backing_up():
    planner = HallPlanner(1)
    planner.index = next(i for i, v in enumerate(planner.jobs) if v.name == "travel_to_drop")
    planner.segment = 54
    x, y = planner.jobs[planner.index].path[planner.segment]
    state = SensorFusion(1, start_pose=(x, y, 0.0)).state
    state.min_front_m = 1.9
    state.min_rear_m = 1.0
    for sec in (1, 2, 3, 4):
        state.sim_ns = sec * 1_000_000_000
        assert planner.propose(state)["speed_mps"] == 0
    state.min_rear_m = 9.0
    state.sim_ns += 100_000_000
    step = planner.propose(state)
    assert step["speed_mps"] < 0 and step["reason_code"] == "recheck_aisle"
    state.min_rear_m = 1.6
    state.sim_ns += 100_000_000
    assert planner.propose(state)["speed_mps"] == 0


@pytest.mark.parametrize("encoding", ["identity", "gzip"])
def test_live_stream_delivers_complete_frames_without_buffering(encoding):
    rt = TwinRuntime(auto_start=False, seed=21)
    http = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(rt))
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    try:
        req = Request(
            f"http://127.0.0.1:{http.server_address[1]}/api/events", headers={"Accept-Encoding": encoding}
        )
        with urlopen(req, timeout=4) as res:
            assert res.headers.get("Content-Encoding", "identity") == encoding
            decoder = zlib.decompressobj(wbits=31) if encoding == "gzip" else None

            def read_frame():
                data = b""
                while not data.endswith(b"\n\n"):
                    chunk = res.read1(8192)
                    assert chunk
                    data += decoder.decompress(chunk) if decoder else chunk
                return json.loads(data.split(b"data: ", 1)[1])

            assert len(read_frame()["meta"]["trucks"]) == 3
            for _ in range(2):
                sent = rt.step_once()
                assert read_frame()["observer"] == sent["observer"]
    finally:
        rt.shutdown()
        http.shutdown()
        http.server_close()
        thread.join(timeout=2.0)


def test_only_private_order_posts_can_request_new_supply():
    rt = TwinRuntime(auto_start=False, seed=55)
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(rt))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_address[1]}/internal/supply"
    body = {"order": "pip-1", "part": "Copper"}
    headers = {"Content-Type": "application/json", "X-Pollen": "supply"}

    def request(data=body, auth=headers):
        return json.load(urlopen(Request(url, json.dumps(data).encode(), headers=auth), timeout=3))

    try:
        for auth in ({}, {**headers, "Origin": "https://example.org"}):
            with pytest.raises(HTTPError) as err:
                request(auth=auth)
            assert err.value.code == 403
        with pytest.raises(HTTPError) as err:
            request({**body, "phase": "ready"})
        assert err.value.code == 400
        assert request()["phase"] == "queued"
        floor = rt.subscribe(floor=True)
        rt.step_once()
        rt.step_once()
        assigned = request()
        assert assigned == request() == rt.snapshot_payload()["meta"]["shipment"]
        assert assigned["phase"] == "assigned"
        frame = json.loads(floor.get_nowait().removeprefix("data: "))
        assert frame["meta"]["trucks"][assigned["truck"]-1]["supply"] == "Copper"
        assert "readings" not in frame["meta"]
        rt.unsubscribe(floor)
    finally:
        server.shutdown()
        server.server_close()
        rt.shutdown()
