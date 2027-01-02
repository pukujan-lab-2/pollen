"""Regression scenes from the shared warehouse, with the trucks left parked."""

import math
from types import SimpleNamespace

import mujoco
import numpy as np
import pytest

from robotics.controller.clearance import gap_squared
from robotics.controller.planning.aisle_search import bypass
from robotics.controller.planning.hall import rounded
from robotics.viewer.server import LIVE_FLEET, TwinRuntime
from robotics.viewer.traffic import PACKING, FloorTraffic

SEED = 409803155


def test_urgent_errands_need_no_truck_pose_or_command_and_respect_existing_work():
    traffic = FloorTraffic(SEED)
    inspector = next(w for w in traffic.people if w.role == "inspector")
    picker = next(w for w in traffic.people if w.name == "picker_7")
    traffic.people = [inspector, picker]
    # Even before the picker's first step, their current order is reserved.
    traffic.orders[picker.name].ready = 0
    sim = SimpleNamespace(body_pos=lambda _: (20.0, 7.0, 0.86))
    assert traffic.hurry(sim, 1, fast=True)
    assert not picker.path
    goal = inspector.path[-1]
    assert abs(goal[1] - 7.0) >= 5
    for t in (4, 9):
        assert not traffic.hurry(sim, t, fast=False)
        assert inspector.path[-1] == goal


@pytest.fixture
def hall():
    rt = TwinRuntime(auto_start=False, seed=SEED, assignment=LIVE_FLEET)
    try:
        yield rt
    finally:
        rt.shutdown()


def place(hall, truck_id, pose, name, start):
    sim, traffic = hall.sim, hall.shift.traffic
    worker = next(w for w in traffic.people if w.name == name)
    traffic.people = [worker]
    truck = sim.trucks[truck_id - 1]
    for axis, initial, value in zip(("x", "y", "yaw"), (*truck.start[:2], 0), pose):
        sim.data.joint(f"{truck.prefix}fork_{axis}").qpos[0] = value - initial
    positions = {name: start}
    if truck_id == 2:
        # The shift's initial runner spawn overlaps Truck 2 at the later
        # rack pose. Put that runner where they were in the same snapshot.
        positions["runner_4"] = (20.734, 17.988)
    for actor, point in positions.items():
        for axis, value, initial in zip(("x", "y"), point, sim.body_pos(actor)):
            sim.data.joint(f"{actor}_{axis}").qpos[0] += value - initial
    mujoco.mj_forward(sim.model, sim.data)
    return worker


def walk_until(hall, seconds, done, start=0):
    sim, traffic = hall.sim, hall.shift.traffic
    for i in range(int(seconds / sim.cfg.step_s)):
        sim.step(ped_velocity=traffic.step(sim, start + i * sim.cfg.step_s), observe=False)
        # No driving commands in this fixture. Check the physics contacts
        # directly on every step, including the limbs, forks and carriage.
        a, b = sim.data.contact.geom.T
        kinds = hall.failures.kind
        assert not np.any((kinds[a] | kinds[b]) == 3)
        if done():
            return
    pytest.fail(f"Worker did not finish within {seconds} simulated seconds")


@pytest.mark.parametrize(
    "name, start, goal",
    [
        ("ped_1", (20.4, 10.8), (32.8, 10.9)),
        ("ped_1", (24.5, 11.58), (25.7, 8.38)),
        ("runner_5", (23.6, 11.45), (30.0, 9.6)),
    ],
)
def test_crossing_at_rack_g_clears_parked_truck_two(hall, name, start, goal):
    pose = (24.998, 10.309, 0.063)
    worker = place(hall, 2, pose, name, start)
    worker.head_for([goal], 0)
    worker.rush_until = 7

    def crossed():
        # The old route could finish while skimming the truck. Allow for the
        # walker's 32 cm radius and check clearance along the entire crossing.
        x, y, yaw = hall.sim.forklift_pose(1)
        pos = hall.sim.body_pos(name)[:2]
        dx, dy = pos[0] - x, pos[1] - y
        c, s = math.cos(yaw), math.sin(yaw)
        gap2 = gap_squared(dx * c + dy * s, dy * c - dx * s, 0, 0, loaded=True)
        assert gap2 >= (0.32 + 0.30) ** 2
        return math.dist(pos, goal) < 0.4

    walk_until(hall, 15, crossed)
    assert hall.sim.forklift_pose(1) == pytest.approx(pose, abs=0.01)


def test_picker_recovers_carton_beside_rear_wheel_from_other_side_of_truck(hall):
    pose = (36.955, -15.249, -1.601)
    sim = hall.sim
    sim.data.joint("parcel_6_free").qpos[:3] = [37.78, -14.22, 0.22]
    worker = place(hall, 3, pose, "picker_7", (35.64, -16.95))
    order = hall.shift.traffic.orders[worker.name]
    walk_until(hall, 25, lambda: not order.packing, start=880)
    assert order.pickups == 1 and not worker.carrying
    assert math.dist(sim.body_pos("parcel_6")[:2], PACKING[order.index]) < 0.5
    assert sim.forklift_pose(2) == pytest.approx(pose, abs=0.01)


def test_detour_leaves_space_for_counterweight_and_forks_at_the_rack():
    path = rounded((0.0, 0.0), (23.0, 0.0))
    target = (7.0, 0.0)

    def between_racks(offset):
        scan = np.array([target] + [(x, y) for x in np.arange(-1, 16, 0.1) for y in (-offset, offset)])
        return bypass(path, 0, scan, target)

    assert between_racks(2.7) is None
    assert between_racks(3.5) is not None
