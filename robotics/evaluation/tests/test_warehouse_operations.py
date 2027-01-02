"""Regressions for the live four-truck shift and the two service robots."""

import math
from types import SimpleNamespace

import mujoco
import pytest

from robotics.sim.hall_layout import DOCKS
from robotics.viewer.operations import Operations
from robotics.viewer.server import LIVE_FLEET, TwinRuntime, floor_frame
from robotics.viewer.supply import SECOND
from robotics.viewer.traffic import helper_target


@pytest.mark.parametrize(
    "brush,flag,arm,rig,target",
    [
        ((25.825, -6.765, 1329.994), (12.159, 3.399, 82.436), 0.0, (28.828, -8.995, 0.023), (31.948, -7.468)),
        (
            (32.893, -7.921, -2816.775),
            (19.739, 3.373, 359.331),
            0.946,
            (29.486, -10.838, 0.123),
            (30.99, -9.074),
        ),
    ],
)
def test_live_stall_beside_south_aisle_clears_without_moving_the_parked_truck(brush, flag, arm, rig, target):
    rt = TwinRuntime(auto_start=False, seed=1206539059, assignment=LIVE_FLEET)
    sim = rt.sim
    try:

        def position(prefix, origin, pose):
            for k, base, value in zip(("x", "y", "yaw"), origin, pose):
                sim.data.joint(prefix + "_" + k).qpos[0] = value - base

        # Positions from two observed stalls. Recreate a fresh spill at each centre.
        position("clean", sim.cfg.cleanup_start, brush)
        position("flag", sim.cfg.flagger_start, flag)
        sim.data.joint("barrier_deploy").qpos[0] = arm
        position("t3_fork", (*sim.trucks[2].start[:2], 0), rig)
        # In a fresh scene a staged parcel occupies the recorded truck pose.
        sim.data.joint("parcel_2_free").qpos[:3] = [16, -16, 0.223]
        mujoco.mj_forward(sim.model, sim.data)
        rt.shift.spill = True
        rt.shift.sweep_target = target
        sim.trigger_fragile_break(*rt.shift.sweep_target)
        for _ in range(3000):
            rt._fleet()
            sim.step(observe=False)
            if not sim.hazards.active_area_m2():
                break
        assert sim.hazards.active_area_m2() == 0
        assert sim.hazards.total_cleared_area_m2 >= 2.4
        assert math.dist(sim.robot_pose("flagger")[:2], flag[:2]) > 2
        assert sim.forklift_pose(2)[:2] == pytest.approx(rig[:2], abs=0.04)
    finally:
        rt.shutdown()


def test_flagger_marks_spill_and_retracts_near_a_truck():
    rt = TwinRuntime(auto_start=False, seed=4, assignment=LIVE_FLEET)
    sim = rt.sim
    try:
        rt.shift.spill = True
        rt.shift.sweep_target = (35.1, 6.56)
        sim.trigger_fragile_break(*rt.shift.sweep_target)
        # Keep the brush parked to isolate the warning response.
        for i in range(9600):
            rt._fleet()
            sim._active_actuation.pop("cleanup", None)
            sim.step(observe=False)
            if sim.data.joint("barrier_deploy").qpos[0] > 0.8:
                break
        flag = sim.robot_pose("flagger")
        assert math.dist(flag[:2], rt.shift.sweep_target) < 4.6
        assert rt.beacon == "amber" and sim.data.joint("barrier_deploy").qpos[0] > 0.8
        for k, base, v in zip(("x", "y"), sim.trucks[0].start, (flag[0] + 3.6, flag[1])):
            sim.data.joint("fork_" + k).qpos[0] = v - base
        for _ in range(15):
            rt._fleet()
            sim.step(observe=False)
        assert sim._active_actuation["flagger"]["barrier_target"] == "retract"
    finally:
        rt.shutdown()


def test_flagger_path_stays_inside_the_walls_at_north_dock():
    goal = (10.7, 16.2)
    pos = (22.73, 19.1)
    for _ in range(10):
        pos, final = helper_target(pos, goal, (19.0, 15.24, 1.57), gap=1.02)
        assert abs(pos[1]) <= 18.68
        if final:
            break
    assert math.dist(pos, goal) < 0.15


def test_four_independent_drivers_and_shared_stock():
    rt = TwinRuntime(auto_start=False, seed=5, assignment=LIVE_FLEET)
    try:
        for _ in range(4):
            frame = rt.step_once()
        trucks = frame["meta"]["trucks"]
        assert len(trucks) == len({id(d.guard) for d in rt.drivers}) == 4
        assert all(t["ready"] for t in trucks)
        assert [t["pickup"] for t in trucks] == ["A12", "C08", "E02", "G01"]
        assert [t["drop"] for t in trucks] == ["B04", "D06", "F10", "P01"]
        assert len(frame["meta"]["readings"]) == 4
        assert floor_frame(frame)["meta"]["racks"] == frame["meta"]["operations"]["racks"]
        assert rt.outcomes.last_lot[3] is None
        assert trucks[3]["supply"] is None and trucks[3]["applied"]["speed"] == 0
        rt.desk.request({"order": "alpha", "part": "Cobalt"}, rt.sim.sim_ns)
        for _ in range(4):
            frame = rt.step_once()
        assert rt.outcomes.last_lot[3] == rt.sim.trucks[3].lot
        assert frame["meta"]["shipment"]["truck"] == 4
        assert frame["meta"]["trucks"][3]["supply"] == "Cobalt"
        assert frame["meta"]["operations"]["totals"] == [0] * 4
    finally:
        rt.shutdown()


def test_stock_posts_only_after_supported_release_and_replays_once(tmp_path):
    desk = Operations("shift", 55, directory=tmp_path)
    command = dict(order="alpha", part="Copper")
    desk.request(command, 0)
    trucks = [
        SimpleNamespace(index=i, prefix=str(i), lot=1, carrying=False, delivered=False, manifest=None)
        for i in range(4)
    ]
    drivers = [
        SimpleNamespace(planner=SimpleNamespace(phase="raise_pickup", rejected_lot=None)) for t in trucks
    ]
    dock = lambda i: DOCKS[2 * i + 1]

    def pallet(name):
        x, y, h = dock(int(name[0]))
        return x, y, h + 0.232

    sim = SimpleNamespace(
        trucks=trucks,
        sim_ns=0,
        stage_mass=lambda *args: None,
        body_pos=pallet,
        forklift_pose=lambda i: dock(i),
    )

    def step():
        sim.sim_ns += SECOND
        desk.observe(sim, drivers)

    step()
    start = desk.stock
    assert desk.jobs[2]["batch"] == desk.jobs[3]["batch"] == 1
    for t in trucks:
        t.carrying = True
    step()
    for t in trucks:
        t.carrying = False
    step()
    assert desk.stock == start and desk.current["phase"] == "carrying"
    for t in trucks:
        t.delivered = True
    step()
    step()
    assert desk.stock == start and desk.current["phase"] == "unloading"
    sim.forklift_pose = lambda i: (dock(i)[0], 0, 0)
    sim.body_pos = lambda name: (0, 0, 0)
    step()
    assert desk.stock == start
    sim.body_pos = pallet
    step()
    assert desk.stock == start
    step()
    assert desk.stock["totals"] == [4, 4, 2, 1]
    assert desk.stock["racks"][0]["qty"] == 1
    assert desk.stock["racks"][-1]["batch"] == 5
    assert [b["batch"] for b in desk.stock["inbound"]] == [6, 7]
    step()
    recovered = Operations("next", 6, directory=tmp_path)
    assert recovered.request(command, 0) == desk.current
    assert recovered.stock["totals"] == [4, 4, 2, 1]
    assert recovered.current is None


def test_unavailable_stock_cannot_be_double_picked():
    desk = Operations("shift", 55)
    desk.request(dict(order="alpha", part="Copper"), 0)
    desk.stock["racks"] = [dict(batch=1, part="Copper", qty=1, slot=1)]
    assert desk._plan(2) is None
    assert desk._plan(3)["qty"] == 1
    desk.jobs[2] = dict(batch=1, part="Copper", qty=1)
    assert desk._plan(3) is None
    desk.stock["inbound"] = []
    assert desk._plan(1) is None


@pytest.mark.parametrize(
    "index,truck,start,parcel,packing,drop",
    [
        (1, (20.86, 9.43, 0.23), (22.20, 7.80), (22.06, 8.42), True, (24.0, 16.4)),
        (2, (31.451, -10.308, -2.809), (32.977, -11.509), (32.408, -11.1469), False, (28.0, -7.49)),
    ],
)
def test_box_carrier_finishes_the_errand_around_a_parked_truck(index, truck, start, parcel, packing, drop):
    """Two recorded jams. One picker was walking straight back after each sidestep."""
    rt = TwinRuntime(auto_start=False, seed=55, assignment=LIVE_FLEET)
    sim, traffic = rt.sim, rt.shift.traffic
    try:
        worker = next(w for w in traffic.people if w.name == f"picker_{index + 1}")
        traffic.people = [worker]
        rig = sim.trucks[index]
        for axis, origin, value in zip(("x", "y", "yaw"), (*rig.start[:2], 0.0), truck):
            sim.data.joint(rig.prefix + "fork_" + axis).qpos[0] = value - origin
        sim.data.joint(f"parcel_{index}_free").qpos[:3] = [*parcel, 1.11]
        for axis, value, origin in zip(("x", "y"), start, sim.body_pos(worker.name)):
            sim.data.joint(worker.name + "_" + axis).qpos[0] += value - origin
        order = traffic.orders[worker.name]
        order.packing = packing
        order.angle = math.atan2(parcel[1] - start[1], parcel[0] - start[0])
        worker.facing = order.angle + math.pi / 2
        worker.carrying = True
        mujoco.mj_forward(sim.model, sim.data)
        for k in range(6000):
            velocity = traffic.step(sim, 100 + k * sim.cfg.step_s)
            sim.step(ped_velocity=velocity, observe=False)
            if not worker.carrying:
                break
        assert not worker.carrying and order.packing != packing
        assert math.dist(sim.body_pos(f"parcel_{index}")[:2], drop) < 0.4
        assert math.dist(sim.forklift_pose(index)[:2], truck[:2]) < 0.05
    finally:
        rt.shutdown()


def test_refused_pallet_is_distinct_from_a_full_inbound_queue():
    rt = TwinRuntime(auto_start=False, seed=5, assignment=LIVE_FLEET)
    try:
        rt.step_once()
        truck = rt.sim.trucks[0]
        rt.drivers[0].planner.rejected_lot = truck.lot
        rt.desk.observe(rt.sim, rt.drivers)

        def status():
            return rt.snapshot_payload()["meta"]["operations"]["tasks"][0]["state"]

        assert status() == "Replacing load"
        rt.drivers[0].planner.rejected_lot = None
        rt.desk.stock["inbound"] *= 3
        assert status() == "Inbound full"
    finally:
        rt.shutdown()
