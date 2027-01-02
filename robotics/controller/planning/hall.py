"""Forklift duty cycle. Only delivered instruments advance a manoeuvre."""

import math
from dataclasses import dataclass

from robotics.controller.perception.fusion import PerceptionState
from robotics.controller.planning.aisle_search import AisleSearch
from robotics.controller.planning.kinematic_planner import KinematicPlanner


@dataclass(frozen=True)
class Manoeuvre:
    name: str
    speed: float = 0.0
    path: tuple = ()
    lift: float | None = None
    clamp: str = "hold"


def rounded(*corners, radius=2.35):
    """Sample a centreline, rounding orthogonal corners at the truck's turn radius."""
    pts = [corners[0]]

    def line(end):
        x, y = pts[-1]
        n = max(1, math.ceil(math.dist((x, y), end) / 0.12))
        for j in range(1, n + 1):
            pts.append((x + (end[0] - x) * j / n, y + (end[1] - y) * j / n))

    for a, b, c in zip(corners, corners[1:], corners[2:]):
        h = math.atan2(b[1] - a[1], b[0] - a[0])
        k = math.atan2(c[1] - b[1], c[0] - b[0])
        turn = math.remainder(k - h, math.tau)
        r = min(radius, 0.49 * math.dist(a, b), 0.49 * math.dist(b, c))
        d = r * math.tan(abs(turn) / 2)
        line((b[0] - d * math.cos(h), b[1] - d * math.sin(h)))
        x, y = pts[-1]
        r = math.copysign(r, turn)
        for i in range(1, 33):
            angle = h + turn * i / 32
            pts.append((x + r * (math.sin(angle) - math.sin(h)), y - r * (math.cos(angle) - math.cos(h))))
    line(corners[-1])
    return tuple(pts)


def itinerary(lap, truck_index=0, pickup=0.66, shelf=1.62):
    """Plan from the assigned work order and the surveyed aisle centre lines."""
    if truck_index == 0:
        origin, dest = (5, 2.68), (46, 2.68)
        take, put = (5, 4.27), (46, 4.27)
        exit_pick = (origin, (5, 0), (1.85, 0))
        loaded = (exit_pick[-1], (12, 0), (22, 0.38), (30, -0.45), (40, 0), (46, 0), dest)
        exit_drop = (dest, (46, -9), (49.6, -9))
        returns = (
            ((26, -9), (26, 0), (5, 0)),
            ((5, -9),),
            ((26, -9), (26, 9), (1.55, 9), (1.55, 0), (5, 0)),
        )
        empty = (exit_drop[-1], *returns[lap % len(returns)], origin)
    elif truck_index == 3:
        # East service aisle. Back into the turning pocket, square up to
        # the opposite shelf, then retrace the manoeuvre in the other gear.
        origin, dest = (54.6, -7.58), (54.6, 7.58)
        take, put = (54.6, -9.17), (54.6, 9.17)
        exit_pick = (origin, (54.6, -2), (50.5, -2))
        loaded = (exit_pick[-1], (54.6, -2), dest)
        exit_drop = (dest, (54.6, 2), (50.5, 2))
        empty = (exit_drop[-1], (54.6, 2), origin)
    else:
        # Opposite ends of the hall use the same manoeuvres rotated 180°.
        def point(x, y):
            return (x, y) if truck_index == 1 else (56 - x, -y)

        origin, dest = point(19, 15.24), point(37, 15.24)
        take, put = point(19, 16.83), point(37, 16.83)
        exit_pick = (origin, point(19, 9), point(15.85, 9))
        loaded = (exit_pick[-1], point(37, 9), dest)
        exit_drop = (dest, point(37, 9), point(40.4, 9))
        empty = (exit_drop[-1], point(19, 9), origin)
    return [
        Manoeuvre("raise_pickup", lift=pickup - 0.054),
        Manoeuvre("insert", 0.39, rounded(origin, take)),
        Manoeuvre("engage", lift=pickup + 0.014),
        Manoeuvre("clamp", clamp="close"),
        Manoeuvre("lift_clear", lift=pickup + 0.30),
        Manoeuvre("withdraw", -0.47, rounded(take, origin)),
        Manoeuvre("travel_height", lift=0.28),
        Manoeuvre("turn_out", -0.76, rounded(*exit_pick)),
        Manoeuvre("travel_to_drop", 1.15, rounded(*loaded)),
        Manoeuvre("raise_to_shelf", lift=shelf + 0.25),
        Manoeuvre("place", 0.36, rounded(dest, put)),
        Manoeuvre("set_down", lift=shelf + 0.02),
        Manoeuvre("release", clamp="open"),
        Manoeuvre("free_forks", lift=shelf - 0.058),
        Manoeuvre("clear_shelf", -0.47, rounded(put, dest)),
        Manoeuvre("lower_empty", lift=0.12),
        Manoeuvre("back_out", -0.96, rounded(*exit_drop)),
        Manoeuvre("return_to_pickup", 1.18, rounded(*empty)),
    ]


class AisleCoordinator:
    """Award an occupied single-lane section to one driver until it exits."""

    def __init__(self):
        self.owners = {}

    def update(self, requests, priority=None):
        # Requests come solely from assigned paths and estimated odometry.
        self.owners = {lane: i for lane, i in self.owners.items() if requests[i] == lane}
        # A greenhouse order wins a simultaneous bid for a free aisle only.
        # Never displace an existing owner or modify a guard decision.
        if priority is not None and requests[priority] is not None:
            self.owners.setdefault(requests[priority], priority)
        return [lane is not None and self.owners.setdefault(lane, i) != i for i, lane in enumerate(requests)]


class HallPlanner(KinematicPlanner):
    def __init__(self, epoch: int, truck_index=0, bays=("A12", "B04"), heights=(0.66, 1.62)):
        super().__init__(epoch)
        self.lap = self.index = self.segment = 0
        self.truck_index, self.bays, self.heights = truck_index, bays, heights
        self.search = AisleSearch()
        self.jobs = itinerary(0, truck_index, *heights)
        self.phase = self.jobs[0].name
        self.yield_lane = False
        self.await_work = False
        self.blocked_since = None
        self.retreat_to = None
        self.retry_after = 0
        self.rejected_lot = None
        self.probe_since = None
        self.probe_settled = 0

    def request_lane(self, st):
        if self.truck_index == 3:
            return None
        if self.truck_index:
            if self.phase in ("turn_out", "travel_to_drop", "back_out", "return_to_pickup"):
                return "north" if self.truck_index == 1 else "south"
        elif self.phase == "back_out":
            return "south"
        elif self.phase == "return_to_pickup":
            if st.odom_y < -4.6 and st.odom_x > 12:
                return "south"
            if self.lap % 3 == 2 and st.odom_y > 2.8 and st.odom_x > 11.9:
                return "north"
        return None

    def _clearance_recovery(self, st, job):
        # On a straight drive, give a persistent obstacle space before
        # searching for another way through. Never reverse around a bend,
        # into a shelf, or without fresh rear clearance.
        now = st.sim_ns
        if self.retreat_to is not None:
            pos = (st.odom_x, st.odom_y)
            self.segment = min(
                range(max(0, self.segment - 6), self.segment + 1), key=lambda i: math.dist(pos, job.path[i])
            )
            if self.segment > self.retreat_to and st.min_rear_m > 2.6 and now < self.retry_after:
                return True
            self.retreat_to = None
            self.blocked_since = None
        if st.min_front_m >= 2.23 and st.ultrasound_min_m >= 1.2:
            self.blocked_since = None
            return False
        if self.blocked_since is None:
            self.blocked_since = now
        if now - self.blocked_since < 3_000_000_000 or now < self.retry_after or st.min_rear_m < 3.2:
            return False
        if self.segment < 18 or self.segment < self.search.merge_at and job.path is self.search.baseline:
            return False
        c, s = math.cos(st.odom_yaw), math.sin(st.odom_yaw)
        goal = self.segment
        for i in range(self.segment - 1, max(-1, self.segment - 38), -1):
            dx, dy = job.path[i][0] - st.odom_x, job.path[i][1] - st.odom_y
            if abs(dy * c - dx * s) > 0.18 or dx * c + dy * s > 0:
                break
            goal = i
        if goal > self.segment - 14:
            return False
        self.retreat_to = goal
        self.retry_after = now + 12_000_000_000
        return True

    def _drive_path(self, st, job):
        pts, i = job.path, self.segment
        if job.speed > 0.6:
            pts = self.search.follow(st, pts, i)
        pos = st.odom_x, st.odom_y
        i = min(range(i, min(i + 32, len(pts))), key=lambda j: math.dist(pts[j], pos))
        self.segment = i
        dx, dy = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
        length = math.hypot(dx, dy)
        dx, dy = dx / length, dy / length
        remaining = (pts[-1][0] - pos[0]) * dx + (pts[-1][1] - pos[1]) * dy
        if i >= len(pts) - 3 and remaining < 0.025:
            return 0.0, 0.0, abs(st.speed_mps) < 0.046
        # Pure pursuit works in either gear. Extend the tangent past the
        # stopping point to avoid a sharp steering reversal at the shelf.
        look = 0.87 if abs(job.speed) < 0.55 else 1.15
        # Square the forks to the marked centreline before entering a bay.
        # A small heading error at the axle uses up the pallet's side gap.
        aligning = job.name in ("travel_to_drop", "return_to_pickup") and math.dist(pts[-1],pos)<2.8
        if aligning:
            look = 0.65
        while i + 1 < len(pts) and math.dist(pts[i], pos) < look:
            i += 1
        x, y = pts[i]
        if i == len(pts) - 1 and remaining < look:
            x += dx * (look - remaining)
            y += dy * (look - remaining)
        ax, ay = x - pos[0], y - pos[1]
        side = ay * math.cos(st.odom_yaw) - ax * math.sin(st.odom_yaw)
        steer = math.atan2(2 * 1.459 * side, max(0.4, ax * ax + ay * ay))
        limit = min(abs(job.speed), 0.72 if abs(steer) > 0.24 else 1.2)
        if aligning:
            limit=min(limit, .55)
        if i == len(pts) - 1:
            limit = min(limit, max(0.085, remaining * 1.85))
        return math.copysign(limit, job.speed), max(-0.94, min(0.94, steer)), False

    def propose(self, state: PerceptionState, history_52=None, task_code="A12->B04"):
        self._seq += 1
        job = self.jobs[self.index]

        def command(speed=0.0, steer=0.0, lift=0.0, clamp="hold", reason=None):
            prop = self._build(state.sim_ns, speed, steer, job.name, reason or job.name)
            return dict(prop, lift_rate_mps=round(lift, 4), clamp_target=clamp)

        if self.await_work and job.name=="raise_pickup":
            return command(reason="await_work_order")
        if state.dark_environment or state.smoke_haze_est > 0.42:
            return command(reason="hold_low_visibility")
        if job.lift is not None:
            error = job.lift - state.fork_height_m
            if abs(error) > 0.009:
                return command(lift=max(-0.48, min(0.48, error * 6)))
        elif job.clamp != "hold":
            if state.load_clamped != (job.clamp == "close"):
                expected = self.bays[0 if job.clamp == "close" else 1]
                if state.visible_code != expected:
                    return command(reason="scan_bay")
                if job.clamp == "close":
                    # Slowly transfer the load while the pallet still has deck support.
                    # Never infer its weight from a barcode or a simulator handle.
                    if state.lot is None or state.label_kg is None or state.support_kg is None:
                        return command(reason="missing_load_reading")
                    kg = state.support_kg
                    up = state.fork_height_m - self.heights[0]
                    if self.rejected_lot is not None:
                        if state.lot == self.rejected_lot:
                            return command(lift=-.08 if up > -.035 else 0, reason="reject_load")
                        self.rejected_lot = self.probe_since = None
                        self.probe_settled = 0
                    if self.probe_since is None:
                        self.probe_since = state.sim_ns
                    if up >= .042:
                        self.probe_settled += 1
                    mismatch = self.probe_settled >= 4 and abs(kg - state.label_kg) > 45
                    if (kg >= 500 or state.label_kg > 500 or mismatch or
                            state.sim_ns - self.probe_since > 12_000_000_000):
                        self.rejected_lot = state.lot
                        return command(reason="reject_load")
                    if up < .042:
                        return command(lift=.055, reason="probe_load")
                    if self.probe_settled < 4:
                        return command(reason="weigh_load")
                return command(clamp=job.clamp)
            if job.clamp == "close":
                self.probe_since = None
                self.probe_settled = 0
        else:
            if self.yield_lane:
                return command(reason="yield_forklift")
            if job.speed > 0.6 and self._clearance_recovery(state, job):
                return command(-0.46, reason="recheck_aisle")
            speed, steer, done = self._drive_path(state, job)
            if not done:
                if speed < 0 and state.min_rear_m < 2.15:
                    return command(reason="yield_rear_obstacle")
                if speed > 0 and (state.min_front_m < 2.23 or state.ultrasound_min_m < 1.2):
                    return command(reason="yield_front_obstacle")
                if speed > 0 and state.beacon_visible_ahead:
                    speed = min(0.33, speed)
                if state.glare_hazard_ahead or state.crunch_energy > 0.08:
                    speed = math.copysign(min(0.35, abs(speed)), speed)
                if self.search.baseline is job.path and self.segment < self.search.merge_at:
                    return command(min(speed, 0.92), steer, reason="bypass_obstacle")
                return command(speed, steer)
        self.blocked_since = self.retreat_to = None
        self.segment = 0
        self.index += 1
        if self.index == len(self.jobs):
            self.index = 0
            self.lap += 1
            self.jobs = itinerary(self.lap, self.truck_index, *self.heights)
        self.phase = self.jobs[self.index].name
        return command()
