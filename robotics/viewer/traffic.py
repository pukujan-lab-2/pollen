"""Free-roaming warehouse traffic. No controller or browser input."""

import heapq
import math
import random
from dataclasses import dataclass, field
from functools import lru_cache

from robotics.sim.hall_layout import DOCKS, ORDERS, RACKS, WALKERS

# A visibility graph around the solid footprints. A path can use either
# side of an island and cross any open floor, including the loading bays.
BLOCKS = RACKS + [(x, y, 1.35, 0.62) for x, y, _ in DOCKS]


def clear(a, b, gap):
    x, y = a
    dx, dy = b[0] - x, b[1] - y
    for cx, cy, w, h in BLOCKS:
        lo, hi = 0.0, 1.0
        for v, delta, radius in ((cx - x, dx, w + gap), (cy - y, dy, h + gap)):
            if abs(delta) < 1e-7:
                if abs(v) > radius:
                    break
                continue
            l, r = (v - radius) / delta, (v + radius) / delta
            lo, hi = max(lo, min(l, r)), min(hi, max(l, r))
            if lo > hi:
                break
        else:
            return False
    return True


@lru_cache(None)
def corners(gap):
    nodes = [
        (x + sx * (w + gap + 0.28), y + sy * (h + gap + 0.28))
        for x, y, w, h in BLOCKS
        for sx in (-1, 1)
        for sy in (-1, 1)
    ]
    return {a: [(b, math.dist(a, b)) for b in nodes if b != a and clear(a, b, gap)] for a in nodes}


def route(a, b, gap=0.41):
    if clear(a, b, gap):
        return [b]
    if not clear(a, a, gap) or not clear(b, b, gap):
        return []
    graph = corners(gap)
    frontier = [(0.0, 0.0, a, [])]
    seen = set()
    while frontier:
        _, cost, here, path = heapq.heappop(frontier)
        if here in seen:
            continue
        seen.add(here)
        if clear(here, b, gap):
            return path + [b]
        edges = graph.get(here)
        if edges is None:
            edges = [(pt, math.dist(a, pt)) for pt in graph if clear(a, pt, gap)]
        for pt, length in edges:
            if pt not in seen:
                heapq.heappush(frontier, (cost + length + math.dist(pt, b), cost + length, pt, path + [pt]))
    return []


def off_shelf(point, gap):
    """Nearest accessible centre for a helper reaching under a rack lip."""
    x, y = point
    for cx, cy, w, d in BLOCKS:
        if abs(x - cx) < w + gap and abs(y - cy) < d + gap:
            if w + gap - abs(x - cx) < d + gap - abs(y - cy):
                x = cx + math.copysign(w + gap, x - cx)
            else:
                y = cy + math.copysign(d + gap, y - cy)
    return x, y


def helper_target(start, end, truck):
    """Return a clear waypoint and whether the brush is on final approach."""
    x, y = start
    if not clear(start, start, 0.72):
        return off_shelf(start, 0.92), False
    approach = off_shelf(end, 0.76)
    path = route(start, approach, 0.72)
    goal = path[0] if path else approach
    if len(path) > 1 and math.dist(start, goal) < 0.32:
        goal = path[1]
    # Clear the width of the truck before turning across its nose.
    # A brush trying to reach glass under the pallet must let it pass.
    tx, ty, yaw = truck
    c, s = math.cos(yaw), math.sin(yaw)
    along = (x - tx) * c + (y - ty) * s
    side = (y - ty) * c - (x - tx) * s
    if -2.8 < along < 3.6 and abs(side) < 2.26:
        outward = math.copysign(1.0, side)
        for offset in (2.73, 2.38, 2.05):
            delta = outward * offset - side
            point = (x - s * delta, y + c * delta)
            if clear(start, point, 0.72):
                return point, False
    if -2.95 < along < 3.75 and abs(side) >= 2.26:
        delta = (goal[1] - ty) * c - (goal[0] - tx) * s
        if delta * side < 0 or abs(delta) < 1.9:
            # Track alongside until there is room to go around the end.
            gap = (-3.1 if along < 0.4 else 3.95) - along
            point = (x + c * gap, y + s * gap)
            if clear(start, point, 0.72):
                return point, False
    if goal == approach and math.dist(start, goal) < 1.25:
        return end, True
    return goal, goal == end


@dataclass
class Walker:
    name: str
    role: str
    pace: float
    path: list = field(default_factory=list)
    velocity: tuple = (0.0, 0.0)
    rush_until: float = 0.0
    pause_until: float = 0.0
    progress_at: float = 0.0
    best: float = math.inf
    carrying: bool = False
    bend: float = 0.0
    stride: float = 0.0
    kick_until: float = 0.0
    kick_yaw: float = 0.0
    facing: float | None = None
    last_place: tuple | None = None
    last_move: float = 0.0
    aside_until: float = 0.0
    aside: tuple = (0.0, 0.0)

    def head_for(self, path, t):
        self.path = path
        self.best = math.inf
        self.pause_until = 0
        self.progress_at = t


# Reserve packing spots beside the racks, away from the six loading bays.
PACKING = [
    (9.0, 16.4),
    (24.0, 16.4),
    (31.0, -16.4),
    (42.0, 16.4),
    (11.0, -16.4),
    (51.0, 16.4),
    (48.0, -16.4),
    (15.0, 16.4),
]


@dataclass
class FloorOrder:
    """Pick up an actual box, carry it to the other station and set it down."""

    index: int
    ready: float
    packing: bool = True
    reach_since: float | None = None
    angle: float = 0.0
    next_plan: float = 0.0
    pickups: int = 0
    releasing: bool = False
    reach_at: tuple = ()
    alternate: tuple | None = None

    def update(self, w, sim, pos, trucks, t):
        name = f"parcel_{self.index}"
        body = sim._body_id[name]
        box = sim.body_pos(name)
        x, y, _ = ORDERS[self.index]
        if self.packing:
            x, y = PACKING[self.index]
        if w.carrying:
            # A worker waiting to set down a parcel in front of a waiting
            # forklift blocks both forever. Use the open shoulder instead.
            site = self.alternate or (x, y)
            if math.dist(site, pos) < 5 and any(math.dist(site, q[:2]) < 4.0 for q in trucks):
                spots = [(x + dx, y + dy) for dy in (-1.75, 1.75, 0) for dx in (0, -3.0, 3.0, -5.0, 5.0)]
                spots = [
                    pt
                    for pt in spots
                    if clear(pt, pt, 0.86)
                    and abs(pt[1]) < 17.6
                    and 1 < pt[0] < 55
                    and all(math.dist(pt, q[:2]) > 4.25 for q in trucks)
                ]
                if spots:
                    self.alternate = min(spots, key=lambda pt: math.dist(pt, pos))
                    self.reach_since = None
                    self.next_plan = t
                    w.path = []
            x, y = self.alternate or (x, y)
        if self.reach_since is None:
            self.releasing = w.carrying
            self.reach_at = (x, y) if w.carrying else tuple(box[:2])
        goal = self.reach_at
        dx, dy = goal[0] - pos[0], goal[1] - pos[1]
        distance = math.hypot(dx, dy)
        if w.carrying and math.dist(box[:2], pos) > 1.25:
            # Lost grip after a collision. Retrieve it where it fell.
            w.carrying = False
            self.alternate = None
            self.ready = t + 0.6
            self.reach_since = None
            sim.hand_targets.pop(body, None)
            w.path = []
            return
        if (not w.path or t - w.progress_at > 2.5) and t >= self.next_plan and distance > 0.79:
            path = route(pos, off_shelf(goal, 0.51), 0.43)
            if path:
                w.head_for(path, t)
            self.next_plan = t + 0.8
        target = w.path[0] if w.path and distance > 1 else goal
        angle = math.atan2(target[1] - pos[1], target[0] - pos[0])
        self.angle += max(-0.29, min(0.29, math.remainder(angle - self.angle, math.tau)))
        # Face the parcel during the bend, even after the feet stop.
        w.facing = self.angle + math.pi / 2
        w.bend = 0.0
        if distance < 0.79 and (not w.carrying or all(math.dist(goal, q[:2]) > 3.2 for q in trucks)):
            w.path = []
            if self.reach_since is None:
                self.reach_since = t
            age = t - self.reach_since
            w.bend = min(1.0, age * 2.4, max(0.0, (1.0 - age) * 2.4))
            if age >= 0.45 and not w.carrying:
                w.carrying = True
                self.pickups += 1
            elif age >= 0.45 and w.carrying and self.releasing:
                sim.hand_targets.pop(body, None)
                self.alternate = None
                self.packing = not self.packing
                self.ready = t + (4.0 if not self.packing else 18.0) + self.index * 0.63
                self.reach_since = None
                w.carrying = False
                w.pause_until = t + 0.42
                return
            if age >= 1:
                self.reach_since = None
                self.next_plan = t
        else:
            self.reach_since = None
        if w.carrying:
            sim.hand_targets[body] = (
                pos[0] + 0.64 * math.cos(self.angle),
                pos[1] + 0.64 * math.sin(self.angle),
                1.11 - 0.81 * w.bend,
            )


class FloorTraffic:
    def __init__(self, seed):
        self.rng = random.Random(seed + 347)
        self.people = [
            Walker(name, role, self.rng.uniform(1.05, 1.8) * (1.5 if role == "runner" else 1))
            for name, role, _, _ in WALKERS
        ]
        self.people.append(Walker("other_cart", "cart", 1.3))
        self.orders = {f"picker_{i + 1}": FloorOrder(i, ready) for i, (_, _, ready) in enumerate(ORDERS)}
        self.velocities = {}
        self.ball_wait = 0.0
        self.fetcher = None

    def choose(self, w, pos, truck, t):
        rng = self.rng
        gap = 0.92 if w.role == "cart" else 0.41
        for _ in range(12):
            draw = rng.random()
            if draw < 0.32 and w.role != "cart":
                # Cut diagonally toward activity, wherever the work moved.
                q = (truck[0] + rng.uniform(-8, 8), truck[1] + rng.uniform(-6, 6))
            elif draw < 0.68:
                x, y, width, depth = rng.choice(RACKS)
                q = (x + rng.uniform(-width, width), y + rng.choice([-1, 1]) * (depth + gap + 0.65))
            else:
                q = (rng.uniform(0.5, 55), rng.uniform(-17.8, 17.8))
            if not (0 < q[0] < 56 and -18 < q[1] < 18 and math.dist(q, pos) > 4 and clear(q, q, gap)):
                continue
            path = route(pos, q, gap)
            if path:
                w.head_for(path, t)
                break

    def hurry(self, sim, t, fast):
        # Pull a nearby person out from whichever side of the moving truck
        # they are on. A different encounter follows each blind approach.
        i = self.rng.randrange(len(sim.trucks))
        x, y, yaw = sim.forklift_pose(i)
        if sim.data.ctrl[4 * i] * math.cos(yaw) + sim.data.ctrl[4 * i + 1] * math.sin(yaw) < 0:
            yaw += math.pi
        a, b = math.cos(yaw), math.sin(yaw)
        pick = (x + 4.8 * a, y + 4.8 * b)
        candidates = [
            (math.dist(sim.body_pos(w.name)[:2], pick) + self.rng.random() * 3, w)
            for w in self.people
            if w.role not in ("cart", "child") and w.facing is None
        ]
        for _, w in sorted(candidates, key=lambda z: z[0]):
            pos = tuple(sim.body_pos(w.name)[:2])
            side = -1 if (pos[1] - y) * a - (pos[0] - x) * b > 0 else 1
            for _ in range(5):
                d = self.rng.uniform(2.8, 7.6)
                offset = side * self.rng.uniform(2.1, 6.5)
                dest = (x + d * a - offset * b, y + d * b + offset * a)
                if 0 < dest[0] < 56 and -18 < dest[1] < 18 and clear(dest, dest, 0.46):
                    path = route(pos, dest)
                    if path:
                        w.head_for(path, t)
                        w.rush_until = t + (7 if fast else 2.2)
                        return

    def clear_ball(self, sim, t):
        """A nearby worker runs over to kick a stationary ball clear."""
        if sim.tick % 20:
            return
        bx, by, _ = sim.body_pos("ball")
        x, y, yaw = min(
            (sim.forklift_pose(tr.index) for tr in sim.trucks), key=lambda pose: math.dist((bx, by), pose[:2])
        )
        dx, dy = bx - x, by - y
        c, s = math.cos(yaw), math.sin(yaw)
        side = dy * c - dx * s
        if (
            abs(dx * c + dy * s) > 3.1
            or abs(side) > 1.22
            or math.hypot(*sim.data.joint("ball_free").qvel[:2]) > 0.25
        ):
            self.ball_wait = t
            self.fetcher = None
            return
        if t - self.ball_wait < 1.6:
            return
        if self.fetcher is None or t - self.ball_wait > 6:
            self.ball_wait = t - 1.6
            self.fetcher = None
            for w in sorted(self.people, key=lambda w: math.dist(sim.body_pos(w.name)[:2], (bx, by))):
                if w.role in ("cart", "child") or w.carrying or w.facing is not None:
                    continue
                path = route(tuple(sim.body_pos(w.name)[:2]), (bx, by), 0.32)
                if path:
                    self.fetcher = w
                    w.head_for(path, t)
                    w.rush_until = t + 4.5
                    break
        if self.fetcher is None:
            return
        w = self.fetcher
        if math.dist(sim.body_pos(w.name)[:2], (bx, by)) > 1.1:
            return
        sign = math.copysign(1, side)
        vx, vy = dx * 0.24 - sign * s, dy * 0.24 + sign * c
        w.kick_until = t + 0.39
        w.kick_yaw = math.atan2(vx, -vy)
        self.fetcher = None
        self.ball_wait = t
        return [float(vx), float(vy), 0.12]

    def step(self, sim, t):
        if sim.tick % 10:
            return self.velocities
        trucks = [sim.forklift_pose(tr.index) for tr in sim.trucks]
        chassis = []
        for x, y, yaw in trucks:
            a, b = math.cos(yaw), math.sin(yaw)
            chassis.extend((x + u * a, y + u * b, 0.7) for u in (-0.72, 0.15, 1.0, 1.62))
        others = [(*sim.robot_pose(k)[:2], 0.65) for k in ("cleanup", "flagger")]
        current = {w.name: tuple(map(float, sim.body_pos(w.name)[:2])) for w in self.people}
        for w in self.people:
            pos = px, py = current[w.name]
            cart = w.role == "cart"
            radius = 0.82 if cart else 0.32
            order = self.orders.get(w.name)
            on_duty = order and t >= order.ready and w is not self.fetcher
            if bool(on_duty) != (w.facing is not None):
                w.facing = None
                w.path = []
            if w.path and math.dist(pos, w.path[0]) < 0.27:
                w.path.pop(0)
                w.best = math.inf
                if not w.path:
                    w.pause_until = t + self.rng.uniform(0.15, 1.5)
            w.bend = 0.0
            if on_duty:
                order.update(w, sim, pos, trucks, t)
            elif (not w.path and t >= w.pause_until) or (w.path and t - w.progress_at > 2.5):
                self.choose(w, pos, self.rng.choice(trucks), t)
            speed = min(w.pace, 1.48) if w.carrying else max(w.pace, 3.15 if w.rush_until > t else 0.0)
            vx = vy = 0.0
            if w.path:
                dist = math.dist(pos, w.path[0])
                if dist < w.best - 0.12:
                    w.progress_at = t
                    w.best = dist
                scale = speed / max(0.12, dist)
                vx, vy = (w.path[0][0] - px) * scale, (w.path[0][1] - py) * scale
            # Steer around a vehicle already occupying the crossing, without
            # moving the truck or reading its intended path.
            bodies = (
                chassis
                + others
                + [(u, v, 0.82 if n == "other_cart" else 0.29) for n, (u, v) in current.items() if n != w.name]
            )
            for ox, oy, r in bodies:
                dx, dy = px - ox, py - oy
                dist = math.hypot(dx, dy)
                gap = dist - r - radius
                if gap < 0.65 and dist > 0.0001:
                    ux, uy = dx / dist, dy / dist
                    approach = max(0.0, -ux * vx - uy * vy)
                    force = max(0.0, 0.28 - gap) * 7 + approach * max(0.0, 1 - gap / 0.55)
                    vx += ux * force - uy * approach * 0.65
                    vy += uy * force + ux * approach * 0.65
            if w.carrying:
                # Make room for the carton ahead of the worker's torso.
                for tx, ty, heading in trucks:
                    if abs(px - tx) > 4 or abs(py - ty) > 4:
                        continue
                    c, s = math.cos(heading), math.sin(heading)
                    front = (px - tx) * c + (py - ty) * s
                    side = (py - ty) * c - (px - tx) * s
                    if -2.1 < front < 3.55 and abs(side) < 1.95:
                        escape = math.copysign(1.85, side)
                        vx -= escape * s
                        vy += escape * c
            # A person can become wedged at the lip of a loading bay,
            # pushed equally by the avoidance fields of a shelf and the forks.
            # Step sideways after stalling, then resume the original errand.
            if w.last_place is None or math.dist(pos, w.last_place) > 0.28:
                w.last_move, w.last_place = t, pos
            if t - w.last_move > 2.4 and t > w.aside_until:
                for tx, ty, heading in trucks:
                    c, s = math.cos(heading), math.sin(heading)
                    along, across = (px - tx) * c + (py - ty) * s, (py - ty) * c - (px - tx) * s
                    if -2.85 < along < 3.3 and abs(across) < 1.5:
                        outward = math.copysign(1.0, across)
                        for side in (outward, -outward):
                            delta = side * (2.1 if cart else 1.82) - across
                            end = (px - s * delta, py + c * delta)
                            if clear(end, end, radius):
                                w.aside = (-s * side, c * side)
                                w.aside_until = t + max(1.0, abs(delta) / speed + 0.4)
                                break
                        break
            if t < w.aside_until:
                vx, vy = (speed * component for component in w.aside)
            for cx, cy, width, depth in BLOCKS:
                dx = px - max(cx - width, min(cx + width, px))
                dy = py - max(cy - depth, min(cy + depth, py))
                dist = math.hypot(dx, dy)
                if 0 < dist < radius + 0.33:
                    force = (radius + 0.33 - dist) * 9 / dist
                    vx += dx * force
                    vy += dy * force
            scale = max(1.0, math.hypot(vx, vy) / speed)
            oldx, oldy = w.velocity
            blend = 0.24 if cart else 0.49
            w.velocity = (oldx + (vx / scale - oldx) * blend, oldy + (vy / scale - oldy) * blend)
            self.velocities[w.name] = w.velocity
            if not cart:
                pace = math.hypot(*w.velocity)
                w.stride += pace * 0.05 * 4.65
                sim.set_posture(w.name, 0.036 * math.sin(2 * w.stride) * min(1, pace) - 0.37 * w.bend)
        return self.velocities
