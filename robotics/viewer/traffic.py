"""Free-roaming warehouse traffic. No controller or browser input."""

import heapq
import math
import random
from dataclasses import dataclass, field
from functools import lru_cache

from robotics.sim.hall_layout import DOCKS, ENCOUNTER_M, ORDERS, RACKS, WALKERS

# A visibility graph around the solid footprints. A path can use either
# side of an island and cross any open floor, including the loading bays.
BLOCKS = RACKS + [(x, y, 1.35, 0.62) for x, y, _ in DOCKS]
# Centreline of the overlapping circles pedestrians steer around.
TRUCK_SPINE = (-0.72, 0.15, 1.0, 1.62)


def clear(a, b, gap, blocks=BLOCKS):
    x, y = a
    dx, dy = b[0] - x, b[1] - y
    for cx, cy, w, h in blocks:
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


def off_shelf(point, gap, blocks=BLOCKS):
    """Nearest accessible centre for a helper reaching under a rack lip."""
    x, y = point
    for cx, cy, w, d in blocks:
        if abs(x - cx) < w + gap and abs(y - cy) < d + gap:
            if w + gap - abs(x - cx) < d + gap - abs(y - cy):
                x = cx + math.copysign(w + gap, x - cx)
            else:
                y = cy + math.copysign(d + gap, y - cy)
    return x, y


def truck_blocks(trucks):
    """Enclose the rear body and projecting tines, including on a turn."""
    for x, y, yaw in trucks:
        c, s = math.cos(yaw), math.sin(yaw)
        yield (x + 0.52 * c, y + 0.52 * s, 1.65 * abs(c) + 0.94 * abs(s), 1.65 * abs(s) + 0.94 * abs(c))


def traffic_path(start, end, trucks, gap):
    """Local detour around every rig, using the same rack graph as the workers.

    A moving truck can temporarily cover a waypoint or even the spill.
    Approach from a reachable edge instead of shuttling between two
    incompatible rack and truck avoidance commands.
    """

    def inside(p):
        x, y = p
        return -1.7 + gap <= x <= 57.7 - gap and abs(y) <= 19.7 - gap

    obstacles = tuple(truck_blocks(trucks))
    if not inside(start):
        return [(max(-0.45, min(56.45, start[0])), max(-18.45, min(18.45, start[1])))], False
    if not clear(start, start, gap):
        return [off_shelf(start, gap + 0.20)], False
    if not clear(start, start, gap, obstacles):
        # Escape across the nearest open edge, never through a rack.
        exits = []
        for x, y, w, h in obstacles:
            if abs(x - start[0]) > w + gap or abs(y - start[1]) > h + gap:
                continue
            for sign in (-1, 1):
                for p in ((x + sign * (w + gap + 0.4), start[1]), (start[0], y + sign * (h + gap + 0.4))):
                    if inside(p) and clear(start, p, gap) and clear(p, p, gap, obstacles):
                        exits.append(p)
        return [min(exits, key=lambda p: math.dist(start, p), default=start)], False
    goal = off_shelf(off_shelf(end, gap + 0.06), gap + 0.06, obstacles)
    path = route(start, goal, gap)
    if not path:
        return [], False
    if all(inside(b) and clear(a, b, gap, obstacles) for a, b in zip([start] + path, path)):
        return path, True
    # Reuse static visibility edges. Add only the corners
    # needed for dynamic obstacles. Never cut through an occupied rig.
    graph = corners(gap)
    dynamic = [
        (x + sx * (w + gap + 0.15), y + sy * (h + gap + 0.15))
        for x, y, w, h in obstacles
        for sx in (-1, 1)
        for sy in (-1, 1)
    ]
    dynamic = [p for p in dynamic if inside(p) and clear(p, p, gap) and clear(p, p, gap, obstacles)]
    frontier = [(0.0, 0.0, start, [])]
    visited = set()
    while frontier:
        _, cost, here, path = heapq.heappop(frontier)
        if here in visited:
            continue
        visited.add(here)
        if here == goal:
            return path, True
        fixed = (n for n, _ in graph[here]) if here in graph else graph
        for p in (goal, *dynamic, *fixed):
            if p in visited or not inside(p) or not clear(here, p, gap, obstacles):
                continue
            if (here not in graph or p not in graph) and not clear(here, p, gap):
                continue
            price = cost + math.dist(here, p)
            heapq.heappush(frontier, (price + math.dist(p, goal), price, p, path + [p]))
    return [], False


def helper_target(start, end, truck, *, others=(), gap=0.78):
    path, reaches = traffic_path(start, end, (truck, *others), gap)
    return (path[0] if path else start), reaches and len(path) == 1


@dataclass
class Walker:
    name: str
    role: str
    pace: float
    path: list = field(default_factory=list)
    velocity: tuple = (0.0, 0.0)
    rush_until: float = 0.0
    replan_at: float = 0.0
    rush_after: float = 0.0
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


# Reserve packing spots beside the racks, away from loading bays.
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


def pickup_stance(goal, trucks):
    """Approach a loose box from its exposed side with the hands facing it."""
    for x, y, yaw in trucks:
        dx, dy = goal[0] - x, goal[1] - y
        c, s = math.cos(yaw), math.sin(yaw)
        along = max(TRUCK_SPINE[0], min(TRUCK_SPINE[-1], dx * c + dy * s))
        dx, dy = dx - c * along, dy - s * along
        d = math.hypot(dx, dy)
        if 0.01 < d < 1.6:
            return goal[0] + 0.60 * dx / d, goal[1] + 0.60 * dy / d
    return goal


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
            stance = goal if w.carrying else pickup_stance(goal, trucks)
            path = route(pos, off_shelf(stance, 0.51), 0.43)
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


def carton_exit(pos, trucks, goal):
    """Find room to turn with a box when a shelf blocks a sideways step."""
    px, py = pos
    candidates = []
    for i in range(16):
        a = i * math.pi / 8
        dx, dy = math.cos(a), math.sin(a)
        end = px + 2.6 * dx, py + 2.6 * dy
        ahead = end[0] + 0.64 * dx, end[1] + 0.64 * dy
        if not (0 < ahead[0] < 56 and abs(ahead[1]) < 18.5 and clear(pos, ahead, 0.42)):
            continue
        for tx, ty, heading in trucks:
            # Keep both hands and feet on the same side of the chassis.
            c, s = math.cos(heading), math.sin(heading)
            along, across = (px - tx) * c + (py - ty) * s, (py - ty) * c - (px - tx) * s
            u, v = dx * c + dy * s, dy * c - dx * s
            if not clear((along, across), (along + 3.24 * u, across + 3.24 * v), 0.32, ((0.4, 0, 1.6, 0.6),)):
                break
            if math.dist(end, (tx, ty)) < 3.3:
                break
        else:
            candidates.append(end)
    return min(candidates, key=lambda p: math.dist(p, goal), default=None)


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

    def choose(self, w, pos, t, urgent=False):
        """Pick a place to work. No vehicle position or driving command enters the draw."""
        rng = self.rng
        gap = 0.92 if w.role == "cart" else 0.41
        for _ in range(12):
            draw = rng.random()
            if draw < 0.30 and w.role != "cart":
                # The destinations are packing tables and receiving stations,
                # with room beside them for the workers handling actual parcels.
                x, y = rng.choice(PACKING)
                q = x + rng.uniform(-1.4, 1.4), y + rng.uniform(-1.0, 1.0)
            elif draw < 0.68:
                x, y, width, depth = rng.choice(RACKS)
                q = x + rng.uniform(-width, width), y + rng.choice([-1, 1]) * (depth + gap + 0.65)
            else:
                q = rng.uniform(0.5, 55), rng.uniform(-17.8, 17.8)
            if not (0 < q[0] < 56 and -18 < q[1] < 18 and math.dist(q, pos) > 4 and clear(q, q, gap)):
                continue
            if urgent and abs(q[1] - pos[1]) < 5:
                continue
            path = route(pos, q, gap)
            if path:
                w.head_for(path, t)
                w.replan_at = t
                return True
        return False

    def hurry(self, sim, t, fast):
        """Give one available adult an urgent errand across the hall."""
        candidates = [
            w
            for w in self.people
            if w.role not in ("cart", "child")
            and not w.carrying
            and w.facing is None
            and w is not self.fetcher
            and t >= max(w.rush_after, w.aside_until)
            and (w.name not in self.orders or self.orders[w.name].ready > t)
        ]
        self.rng.shuffle(candidates)
        for w in candidates:
            pos = tuple(sim.body_pos(w.name)[:2])
            if self.choose(w, pos, t, urgent=True):
                w.rush_until = t + (7 if fast else 2.2)
                w.rush_after = w.rush_until + 8
                return True
        return False

    @staticmethod
    def avoid_trucks(w, pos, trucks, t):
        """Replan at walking range before local avoidance wedges a worker against a rack."""
        if not w.path or t < max(w.replan_at, w.aside_until):
            return
        w.replan_at = t + 0.35
        gap = 0.96 if w.role == "cart" else 0.68 if w.carrying else 0.54
        nearby = [q for q in trucks if math.dist(pos, q[:2]) < 6.0]
        if not nearby:
            return
        obstacles = tuple(truck_blocks(nearby))
        if clear(pos, w.path[0], gap, obstacles):
            return
        # Starting inside the padded rectangle calls for a step out, never a
        # shortcut through the vehicle to an edge on the far side.
        if not clear(pos, pos, gap, obstacles):
            return
        path, reaches = traffic_path(pos, w.path[-1], nearby, gap)
        if reaches and path:
            w.head_for(path, t)
            w.rush_until = min(t, w.rush_until)
            w.rush_after = max(w.rush_after, t + 4)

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
            chassis.extend((x + u * a, y + u * b, 0.7) for u in TRUCK_SPINE)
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
                self.choose(w, pos, t)
            self.avoid_trucks(w, pos, trucks, t)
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
                + [
                    (u, v, 0.82 if n == "other_cart" else 0.29)
                    for n, (u, v) in current.items()
                    if n != w.name
                ]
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
            # Reserve the longer detour for a stalled picker inside the
            # encounter radius. Let the ordinary sideways step work first.
            if (
                w.carrying
                and on_duty
                and t - w.last_move > 8.0
                and t > w.aside_until
                and any(math.dist(pos, q[:2]) <= ENCOUNTER_M for q in trucks)
            ):
                # Face the detour too. Sidestepping while the hands still
                # point into the truck leaves the carton in its path.
                end = carton_exit(pos, trucks, order.reach_at)
                if end:
                    # Route the rest of the errand around the parked rig.
                    # Otherwise the picker immediately walks back into it.
                    onward, _ = traffic_path(end, order.reach_at, trucks, 0.68)
                    w.head_for([end, *onward], t)
                    w.aside = ((end[0] - px) / 2.6, (end[1] - py) / 2.6)
                    w.aside_until = t + 2.3 / speed
                    w.last_move = t
            if t - w.last_move > 2.4 and t > w.aside_until:
                for tx, ty, heading in trucks:
                    c, s = math.cos(heading), math.sin(heading)
                    along, across = (px - tx) * c + (py - ty) * s, (py - ty) * c - (px - tx) * s
                    if -2.85 < along < 3.3 and abs(across) < 1.5:
                        # Never step through the truck if a rack blocks this side.
                        side = math.copysign(1.0, across)
                        delta = side * (2.1 if cart else 1.82) - across
                        end = (px - s * delta, py + c * delta)
                        if clear(end, end, radius):
                            w.aside = (-s * side, c * side)
                            w.aside_until = t + max(1.0, abs(delta) / speed + 0.4)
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
            # Crowd and shelf avoidance can undo an earlier yield. Limit the
            # inward walking speed at the end, while keeping the sideways
            # component. Physics still resolves impacts and vehicle motion.
            for ox, oy, r in chassis:
                dx, dy = px - ox, py - oy
                dist = math.hypot(dx, dy)
                if 0.001 < dist < r + radius + 1.1:
                    nx, ny = dx / dist, dy / dist
                    inward = -(vx * nx + vy * ny)
                    limit = (dist - r - radius - 0.36) * 2.7
                    correction = max(0.0, inward - limit)
                    vx += nx * correction
                    vy += ny * correction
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
