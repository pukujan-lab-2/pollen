"""Pip's receiving desk. Route tickets never supply observations to the drivers."""
import math
import re
from collections import OrderedDict

from robotics.sim.hall_layout import BAYS, DOCKS
from robotics.telemetry.events import row

PARTS = ("Copper", "Quartz", "Cobalt", "Amber")
SECOND = 1_000_000_000


def on_deck(sim, truck):
    bx, by, shelf = DOCKS[2 * truck.index + 1]
    px, py, pz = sim.body_pos(truck.prefix + "cargo_pallet")
    return truck.delivered and abs(px - bx) < 0.55 and abs(py - by) < 0.36 and abs(pz - shelf - 0.232) < 0.012


def cleared_deck(sim, truck, elapsed):
    by = DOCKS[2 * truck.index + 1][1]
    return elapsed >= SECOND and abs(sim.forklift_pose(truck.index)[1] - by) >= 2.95 and on_deck(sim, truck)


class SupplyDesk:
    """One Pip, one outstanding order. Only a new pickup can fulfil it."""

    def __init__(self, run, seed, recorder=None):
        self.run, self.seed, self.recorder = run, seed, recorder
        self.current = None
        self.history = OrderedDict()
        self.seq = 0
        self.retired = {}

    def _change(self, ns, phase, **fields):
        self.current = dict(self.current, **fields, phase=phase, at=ns)
        self.history[self.current["order"]] = self.current
        if len(self.history) > 128:
            self.history.popitem(last=False)
        if self.recorder:
            self.seq += 1
            self.recorder.put(row(self.run, self.seed, "supply", ns, self.current.get("truck") or 0,
                                  seq=self.seq, detail=self.current))

    def request(self, body, ns):
        if not isinstance(body, dict) or set(body) != {"order", "part"}:
            raise ValueError
        order, part = body["order"], body["part"]
        if not isinstance(order, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,96}", order) or part not in PARTS:
            raise ValueError
        if order in self.history:
            if self.history[order]["part"] != part:
                raise ValueError
            return self.history[order]
        if self.current and self.current["phase"] != "ready":
            raise RuntimeError("Already dispatching")
        self.retired.clear()
        self.current = dict(body, run=self.run, requested=ns, attempts=0)
        self._change(ns, "queued")
        return self.current

    def _retry(self, ns, truck, reason):
        self.retired[truck.index] = self.current["lot"]
        truck.manifest = None
        self._change(ns, "retry", problem=reason, previous=self.current["truck"],
                     truck=None, pickup=None, drop=None, lot=None, picked=None, received=None)

    @property
    def priority(self):
        job = self.current
        if job and job["phase"] in ("assigned", "carrying"):
            return job["truck"] - 1
        return None

    def observe(self, sim, drivers):
        job = self.current
        if not job or job["phase"] == "ready":
            return
        ns = sim.sim_ns
        if not job.get("truck"):
            # A manifest is attached to a staged lot before clamping. Never
            # count a background delivery already in transit when Pip ordered.
            for t in sorted(sim.trucks, key=lambda t: (t.index+1 == job.get("previous"), -t.index)):
                p = drivers[t.index].planner
                if (t.carrying or t.delivered or p.rejected_lot == t.lot or self.retired.get(t.index) == t.lot or
                        p.phase not in ("raise_pickup", "insert", "engage", "clamp", "return_to_pickup")):
                    continue
                t.manifest = job["order"], job["part"]
                self.progress = ns
                self.last = None
                self.release = None
                self._change(ns, "assigned", truck=t.index+1, lot=t.lot, pickup=BAYS[2*t.index],
                             drop=BAYS[2*t.index+1], attempts=job["attempts"]+1)
                break
            return

        i = job["truck"]-1
        truck, planner = sim.trucks[i], drivers[i].planner
        if truck.lot != job["lot"] or planner.rejected_lot == job["lot"]:
            return self._retry(ns, truck, "refused")
        if truck.manifest != (job["order"], job["part"]):
            return self._retry(ns, truck, "mismatch")
        # A stalled truck keeps its guard and its route. Retire only its
        # manifest so a different staged pallet can fulfil this request.
        x, y, _ = sim.forklift_pose(i)
        if self.last is None or self.last[2] != planner.phase or math.dist(self.last[:2], (x, y)) > .5:
            self.last, self.progress = (x, y, planner.phase), ns
        if ns - self.progress > 120 * SECOND:
            return self._retry(ns, truck, "blocked")
        if truck.carrying:
            if job["phase"] == "assigned":
                self._change(ns, "carrying", picked=ns)
            return
        if job["phase"] == "carrying":
            if truck.delivered:
                self._change(ns, "unloading", received=ns)
            elif self.release is None:
                self.release = ns
            elif ns-self.release >= SECOND:
                self._retry(ns, truck, "dropped")
        elif job["phase"] == "unloading":
            # _receive_load verifies runner/deck contact. Confirm the cargo
            # stayed on that deck after the forks physically withdrew.
            if not on_deck(sim, truck):
                self._retry(ns, truck, "displaced")
            elif cleared_deck(sim, truck, ns - job["received"]):
                truck.manifest = None
                self._change(ns, "ready", cleared=ns)
