"""Work orders for the four physical lanes. Only confirmed moves post to stock."""

from __future__ import annotations

import json
import logging
from pathlib import Path

from robotics.sim.hall_layout import BAYS
from robotics.telemetry.events import row
from robotics.viewer.supply import PARTS, SupplyDesk, cleared_deck, on_deck

ROLES = ("Receiving", "Putaway", "Dispatch", "Garden")
WAITING = ("Awaiting freight", "Awaiting freight", "Awaiting stock", "Standby")
INBOUND_CAPACITY = 6
BATCH = 4
SLOTS = 8
log = logging.getLogger(__name__)


def opening_stock():
    # Count the pallets already on site at shift start. IDs survive splitting,
    # movement to storage, and shipping individual boxes out of the same lot.
    return {
        "serial": 6,
        "inbound": [dict(batch=5, part="Quartz", qty=BATCH), dict(batch=6, part="Amber", qty=BATCH)],
        "racks": [dict(batch=i + 1, part=part, qty=BATCH, slot=i + 1) for i, part in enumerate(PARTS)],
        "totals": [0] * 4,
        "moves": [],
        "receipt": None,
    }


class Operations(SupplyDesk):
    """One inbound queue, numbered pallet slots, outbound picks and Pip's drop box.

    Reservations are live only. A restart discards the physical floor, so an
    unfinished transfer must leave its stock at the source. The last posted
    garden receipt is durable in case the greenhouse retries after a restart.
    """

    def __init__(self, run, seed, recorder=None, directory: Path | None = None):
        super().__init__(run, seed, recorder)
        self.path = directory / "stock.json" if directory else None
        self.stock = (
            json.loads(self.path.read_text()) if self.path and self.path.exists() else opening_stock()
        )
        if receipt := self.stock["receipt"]:
            self.history[receipt["order"]] = receipt
        self.jobs = [None] * 4
        self.closed = [None] * 4
        self.error = False
        self.posted = [0] * 4

    def _plan(self, i):
        waiting, racks = self.stock["inbound"], self.stock["racks"]
        if i == 0:
            if len(waiting) >= INBOUND_CAPACITY:
                return None
            # Replenish the least abundant material, counting inbound stock too.
            part = min(PARTS, key=lambda p: sum(b["qty"] for b in waiting + racks if b["part"] == p))
            return dict(batch=self.stock["serial"] + 1, part=part, qty=BATCH)
        if i == 1:
            if not waiting or len(racks) >= SLOTS:
                return None
            slot = next(n for n in range(1, SLOTS + 1) if all(b["slot"] != n for b in racks))
            return dict(waiting[0], slot=slot)
        garden = self.current and self.current["phase"] != "ready"
        if i == 3 and not garden:
            return None
        # Allocate whole boxes, oldest batch first. Reserve the final unit
        # of each material for a garden shortage instead of exporting it.
        available = {p: sum(b["qty"] for b in racks if b["part"] == p) for p in PARTS}
        other = self.jobs[5 - i]
        for stock in sorted(racks, key=lambda b: b["batch"]):
            part = stock["part"]
            if i == 3 and part != self.current["part"]:
                continue
            free = stock["qty"]
            if other and other["batch"] == stock["batch"]:
                free -= other["qty"]
            qty = 1 if i == 3 else min(2, free, available[part] - 1)
            if free >= qty > 0:
                return dict(stock, qty=qty)
        return None

    def _post(self, i, job, ns):
        # Stage the small, bounded checkpoint separately. The garden cannot
        # see "ready" until the inventory and receipt are both durable.
        stock = self.stock
        inbound, racks = list(stock["inbound"]), list(stock["racks"])
        totals = list(stock["totals"])
        totals[i] += job["qty"]
        move = dict(job, truck=i + 1, role=ROLES[i], at=ns, run=self.run)
        if i == 0:
            inbound.append({k: job[k] for k in ("batch", "part", "qty")})
        elif i == 1:
            cargo = inbound.pop(0)
            assert cargo["batch"] == job["batch"]
            racks.append(dict(cargo, slot=job["slot"]))
        else:
            n = next(k for k, b in enumerate(racks) if b["batch"] == job["batch"])
            left = racks[n]["qty"] - job["qty"]
            assert left >= 0
            if left:
                racks[n] = dict(racks[n], qty=left)
            else:
                racks.pop(n)
        updated = dict(
            stock,
            inbound=inbound,
            racks=racks,
            totals=totals,
            serial=max(stock["serial"], job["batch"]),
            moves=[move, *stock["moves"][:15]],
        )
        if i == 3:
            updated["receipt"] = dict(self.current, phase="ready", cleared=ns, at=ns)
        if self.path:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                tmp = self.path.with_suffix(".tmp")
                tmp.write_text(json.dumps(updated, allow_nan=False))
                tmp.replace(self.path)
            except OSError:
                if not self.error:
                    log.exception("Stock checkpoint failed. Holding transfer.")
                self.error = True
                return False
        self.stock, self.error = updated, False
        if i == 3:
            self._change(ns, "ready", cleared=ns)
        if self.recorder:
            self.recorder.put(row(self.run, self.seed, "transfer", ns, i + 1, detail=move))
        return True

    def observe(self, sim, drivers):
        ns = sim.sim_ns
        for truck, driver in zip(sim.trucks, drivers):
            i, plan = truck.index, driver.planner
            job = self.jobs[i]
            if job and (job["lot"] != truck.lot or plan.rejected_lot == truck.lot):
                if i == 3:
                    self._retry(ns, truck, "refused" if plan.rejected_lot == truck.lot else "displaced")
                self.jobs[i] = job = truck.manifest = None
            if not job:
                if (
                    truck.delivered
                    or truck.carrying
                    or truck.lot in (self.closed[i], plan.rejected_lot)
                    or plan.phase not in ("raise_pickup", "insert", "engage", "clamp", "return_to_pickup")
                ):
                    continue
                offer = self._plan(i)
                if not offer:
                    continue
                ticket = self.current["order"] if i == 3 else f"{self.run}-{i + 1}-{truck.lot}"
                # A pallet plus a varying number of crates. The supplier
                # occasionally mislabels a load; a refused lot is replaced
                # by the shift with the forks down before a new offer.
                mass = 95 + (65, 51, 78, 45)[PARTS.index(offer["part"])] * offer["qty"]
                overweight = i == 0 and truck.lot % 4 == 1
                sim.stage_mass(i, 740 if overweight else mass, mass, truck.lot)
                truck.manifest = ticket, offer["part"]
                job = self.jobs[i] = dict(
                    offer, order=ticket, lot=truck.lot, assigned=ns, pickup=BAYS[2 * i], drop=BAYS[2 * i + 1]
                )
                if i == 3:
                    self._change(ns, "assigned", **job, truck=4, attempts=self.current["attempts"] + 1)
            if truck.manifest != (job["order"], job["part"]):
                continue
            if truck.carrying and "picked" not in job:
                job["picked"] = ns
                if i == 3:
                    self._change(ns, "carrying", picked=ns)
            if truck.carrying or not truck.delivered or "picked" not in job:
                continue
            if not on_deck(sim, truck):
                # A bounce or a sliding pallet restarts the settling interval.
                job.pop("received", None)
                continue
            if "received" not in job:
                job["received"] = ns
                if i == 3:
                    self._change(ns, "unloading", received=ns)
            if not cleared_deck(sim, truck, ns - job["received"]):
                continue
            if self._post(i, job, ns):
                self.posted[i] += 1
                self.closed[i] = truck.lot
                self.jobs[i] = truck.manifest = None

    def summary(self, trucks):
        status = []
        for i, job in enumerate(self.jobs):
            if job:
                state = "Unloading" if "received" in job else "In transit" if "picked" in job else "Assigned"
            elif trucks[i]["replacing_load"]:
                state = "Replacing load"
            elif trucks[i]["returning"]:
                state = "Returning"
            elif i == 0 and len(self.stock["inbound"]) >= INBOUND_CAPACITY:
                state = "Inbound full"
            elif i == 1 and len(self.stock["racks"]) >= SLOTS:
                state = "Racks full"
            elif i == 3 and self.current and self.current["phase"] != "ready":
                state = "Awaiting stock"
            else:
                state = WAITING[i]
            status.append(
                dict(
                    role=ROLES[i],
                    state=state,
                    completed=self.posted[i],
                    job=self._cargo(job) if job else None,
                )
            )
        return {
            **{k: self.stock[k] for k in ("inbound", "racks", "totals")},
            "moves": [dict(self._cargo(m), role=m["role"]) for m in self.stock["moves"][:6]],
            "tasks": status,
            "slots": SLOTS,
            "error": self.error,
        }

    @staticmethod
    def _cargo(job):
        return {k: job[k] for k in ("part", "batch", "qty", "slot") if k in job}
