"""Traffic and unscripted incidents for one shared warehouse shift.

Only the physics clock advances this schedule. Joining, reconnecting and moving
a camera have no effect on it. A seed makes a particular shift reproducible.
"""

import math
import random
from collections import deque
from typing import Any

from robotics.sim.hall_layout import BAYS, RACKS
from robotics.sim.models import SceneConfig
from robotics.sim.world import WarehouseSim
from robotics.viewer.traffic import FloorTraffic


def warehouse(fleet_size=3) -> SceneConfig:
    return SceneConfig(
        mode="warehouse60",
        repeat_deliveries=True,
        fleet_size=fleet_size,
        rack_shake=True,
        forklift_start=(5, 2.68, math.pi / 2),
        include_pedestrian=True,
        pedestrian_start=(9, -3.5),
        include_extra_traffic=True,
        ball_start=(12.5, 1.9),
        include_flagger_robot=True,
        flagger_start=(13.6, 2.6, 0),
        include_cleanup_robot=True,
        cleanup_start=(17.5, -2.75, 0),
    )


class Shift:
    def __init__(self, seed: int, fleet_size: int = 3):
        self.rng = random.Random(seed)
        self._bag: list[str] = []
        self.next_at = 1.5
        self.kind = ""
        self.since = 0.0
        self.history: deque[dict[str, Any]] = deque(maxlen=6)
        self.traffic = FloorTraffic(seed)
        self.started = {}
        self.rack = 1
        self.falling = False
        self.next_rush = 5.0
        self.drop: tuple[float, float] | None = None
        self.shake = 0.0
        self.sweep_target = (0.0, 0.0)
        self.counts = [0] * fleet_size
        self.delivered = set()
        self.spill = False
        self.loading_since = {}
        self.received = set()

    @staticmethod
    def supply(sim, first_load):
        for truck in sim.trucks:
            sim.stage_mass(truck.index, *first_load, 1)

    def restock(self, sim, drivers):
        """Replace refused freight only after the forks are down and unloaded."""
        for truck, driver in zip(sim.trucks, drivers):
            i = truck.index
            if truck.delivered:
                self.received.add(i)
                continue
            if i in self.received:
                self.received.remove(i)
                # The supplier cycles normal and wrongly labelled orders.
                order = ((285,285),(700,400),(335,335),(225,225))[(truck.lot-2)%4]
                sim.stage_mass(i,*order,truck.lot+1)
                continue
            if truck.carrying or driver.planner.rejected_lot != truck.lot:
                continue
            st = driver.fusion.state
            if st.fork_height_m > driver.planner.heights[0] - .025 or st.support_kg is None or st.support_kg > 15:
                self.loading_since.pop(i,None)
                continue
            if sim.sim_ns - self.loading_since.setdefault(i,sim.sim_ns) >= 1_000_000_000:
                self.loading_since.pop(i)
                sim.stage_mass(i,360,360,truck.lot+1)
                self.record(sim.sim_ns/1e9,"replacement",f"Truck {i+1} has a replacement pallet.")

    def record(self, t: float, kind: str, text: str) -> None:
        self.history.appendleft({"at": round(t, 2), "kind": kind, "text": text})

    def _choose(self) -> str:
        if not self._bag:
            self._bag = ["crossing", "lights", "smoke", "rack", "runner", "ball"]
            self.rng.shuffle(self._bag)
            if self._bag[-1] == self.kind:
                self._bag[0], self._bag[-1] = self._bag[-1], self._bag[0]
            if not self.kind:
                self._bag.remove("crossing")
                self._bag.append("crossing")
        return self._bag.pop()

    def _start(self, sim: WarehouseSim, t: float) -> None:
        self.kind = kind = self._choose()
        self.since = t
        self.next_at = t + self.rng.uniform(2.6, 5.6)
        self.started[kind] = t
        if kind in ("crossing", "runner"):
            fast = kind == "runner"
            if self.traffic.hurry(sim, t, fast):
                self.record(
                    t, kind, "A worker breaks into a sprint." if fast else "A worker cuts across the aisle."
                )
        elif kind == "rack":
            self.rack_truck = self.rng.randrange(len(sim.trucks))
            x, y, yaw = sim.forklift_pose(self.rack_truck)
            # Pick a shelf near the moving work. The launch is repeatable,
            # subsequent collisions and the landing point are physical.
            self.rack = min(
                range(len(RACKS)),
                key=lambda i: (
                    math.dist((x + 4 * math.cos(yaw), y + 3 * math.sin(yaw)), RACKS[i][:2])
                    + self.rng.uniform(0, 4)
                ),
            )
            cx, cy, _, _ = RACKS[self.rack]
            if not self.spill and not self.falling:
                self.drop = (max(cx - 5, min(cx + 5, x + self.rng.uniform(-3, 4))), cy)
            self.record(t, kind, "A shelf starts shaking.")
        elif kind == "lights":
            self.record(t, kind, "The lights dip. The cameras lose the aisle.")
        elif kind == "smoke":
            self.record(t, kind, "Smoke drifts through the warehouse.")
        elif kind == "ball":
            x, y, _ = sim.body_pos("ball")
            self._kick(
                sim,
                t,
                [0.35 if x < 16 else -0.35, -1 if y > 0 else 1, 0.2],
                self.rng.uniform(1.65, 2.35),
                "The ball rolls across the floor.",
            )

    def _kick(self, sim, t, direction, impulse, text):
        receipt = sim.apply_disturbance_request(
            {
                "version": "v1",
                "type": "DisturbanceRequestV1",
                "epoch": sim.epoch,
                "nonce": f"shift-ball-{sim.tick}",
                "expiry_ns": sim.sim_ns + 500_000_000,
                "kind": "ball_flick",
                "target_handle": "ball-1",
                "direction": direction,
                "impulse_ns": impulse,
            }
        )
        if receipt["status"] == "accepted":
            self.record(t, "ball", text)

    def tick(self, sim: WarehouseSim) -> dict[str, tuple[float, float]]:
        t = sim.sim_ns / 1e9
        if t >= self.next_at:
            self._start(sim, t)
        # These clocks keep running across other incidents.
        light_age = t - self.started.get("lights", -10.0)
        smoke_age = t - self.started.get("smoke", -10.0)
        age = t - self.started.get("rack", -10.0)
        light = 1 - 0.94 * max(0.0, min(1.0, light_age * 4, (2.65 - light_age) * 2))
        smoke = 0.61 * max(0.0, min(1.0, smoke_age * 1.5, (4.2 - smoke_age) * 0.7))
        sim.set_environment(light_level=light, smoke_density=smoke)
        self.shake = 0.09 * math.sin(age * 17) if age < 1.7 else 0.0
        if self.drop and age >= 0.82:
            x, cy = self.drop
            # On the return leg the load can fall off the back of a rack.
            sign = math.copysign(1, cy - sim.forklift_pose(self.rack_truck)[1])
            body = sim.data.joint("tumble_joint")
            body.qpos[:] = [x, cy - 1.48 * sign, 2.92, 1, 0, 0, 0]
            body.qvel[:] = [
                self.rng.uniform(-1.4, 1.4),
                -sign * self.rng.uniform(1.2, 3.7),
                0.12,
                sign * 3.4,
                1.7,
                0.5,
            ]
            self.falling = True
            self.drop = None
        # Contacts still refer to the previous physics step at release.
        # Wait for MuJoCo to move the carton and refresh its contacts.
        elif self.falling and any(sim._geom_id["falling"] in c.geom for c in sim.data.contact):
            box = sim.data.joint("tumble_joint")
            self.sweep_target = tuple(map(float, box.qpos[:2]))
            sim.trigger_fragile_break(*self.sweep_target)
            box.qpos[:3] = [62, 0, 0.35]
            box.qvel[:] = 0.0
            self.falling = False
            self.spill = True
            self.record(t, "glass", "A crate shatters. The sweeper heads for the glass.")
        if self.spill and sim.tick % 20 == 0 and sim.hazards.active_area_m2() == 0:
            self.spill = False
            self.record(t, "clear", "The sweeper cleared the glass.")
        for truck in sim.trucks:
            i = truck.index
            if truck.delivered and i not in self.delivered:
                self.counts[i] += 1
                self.delivered.add(i)
                self.record(t, "delivery", f"Truck {i + 1} delivered a pallet to {BAYS[i * 2 + 1]}.")
            if not truck.delivered:
                self.delivered.discard(i)
        if t >= self.next_rush:
            self.traffic.hurry(sim, t, self.rng.random() < 0.45)
            self.next_rush = t + self.rng.uniform(2.4, 5.0)
        direction = self.traffic.clear_ball(sim, t)
        if direction:
            self._kick(sim, t, direction, 2.3, "A worker kicks the ball out of the truck’s path.")
        return self.traffic.step(sim, t)
