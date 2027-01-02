"""A delivery belongs to one physical pallet and one greenhouse order."""
from types import SimpleNamespace

import pytest

from robotics.controller.planning.hall import AisleCoordinator
from robotics.sim.hall_layout import DOCKS
from robotics.viewer.supply import SupplyDesk, SECOND


def setup_order():
    events = []
    desk = SupplyDesk("test", 1, SimpleNamespace(put=events.append))
    truck = SimpleNamespace(index=0, prefix="", carrying=False, delivered=False, lot=8)
    dock_x, dock_y, height = DOCKS[1]
    sim = SimpleNamespace(trucks=[truck], sim_ns=1,
                          forklift_pose=lambda i: (dock_x, dock_y-1.5, 0),
                          body_pos=lambda name: (dock_x, dock_y, height+.232))
    driver = SimpleNamespace(planner=SimpleNamespace(phase="insert", rejected_lot=None))
    command = dict(part="Amber", order="run-1")
    desk.request(command, 0)

    def step(seconds=1):
        sim.sim_ns += int(seconds * SECOND)
        desk.observe(sim, [driver])
        return desk.current["phase"]

    return desk, sim, driver.planner, truck, command, events, step


def test_receipt_requires_fresh_grip_release_deck_and_withdrawal():
    desk, sim, _, truck, command, events, step = setup_order()
    truck.carrying = True
    assert step() == "queued"
    truck.carrying, truck.delivered = False, True
    assert step() == "queued"
    truck.delivered, truck.lot = False, 9
    assert step() == "assigned"
    truck.carrying = True
    assert step() == "carrying"
    truck.carrying, truck.delivered = False, True
    assert step() == "unloading"
    assert step(3) == "unloading"
    sim.forklift_pose = lambda i: (46, 2.68, 0)
    assert step() == "ready"
    receipt = desk.request(command, sim.sim_ns)
    assert receipt["lot"] == 9 and receipt["drop"] == "B04"
    assert receipt["picked"] < receipt["received"] < receipt["cleared"]
    assert [e["detail"]["phase"] for e in events] == ["queued","assigned","carrying","unloading","ready"]
    desk.request(dict(order="run-2", part="Quartz"), sim.sim_ns)
    assert desk.request(command, sim.sim_ns) == receipt
    assert desk.current["order"] == "run-2"


def test_untrusted_or_conflicting_ticket_does_not_change_current_order():
    desk, sim, _, _, command, _, step = setup_order()
    with pytest.raises(ValueError):
        desk.request(dict(command, phase="ready"), 1)
    with pytest.raises(ValueError):
        desk.request(dict(command, part="Quartz"), 2)
    with pytest.raises(ValueError):
        desk.request(dict(command, order=""), 3)
    with pytest.raises(RuntimeError):
        desk.request(dict(command, order="another"), 4)
    assert step() == "assigned"
    assert desk.request(command, sim.sim_ns)["attempts"] == 1


@pytest.mark.parametrize("reason", ["refused", "blocked", "dropped", "displaced"])
def test_failed_or_stuck_job_cannot_unlock_hatch(reason):
    desk, sim, planner, truck, _, _, step = setup_order()
    assert step() == "assigned"
    if reason == "refused":
        planner.rejected_lot = truck.lot
    elif reason == "blocked":
        step()
    else:
        truck.carrying = True
        assert step() == "carrying"
        truck.carrying = False
        truck.delivered = reason == "displaced"
        step()
        sim.body_pos = lambda name: (46, 1, 0)
    assert step(121 if reason == "blocked" else 2) == "retry"
    assert desk.current["problem"] == reason
    truck.delivered = True
    assert step() == "retry"


def test_priority_only_breaks_ties_on_free_aisles():
    desk, sim, _, truck, _, _, step = setup_order()
    assert step() == "assigned"
    assert truck.manifest == ("run-1", "Amber")
    assert desk.priority == 0
    lanes = AisleCoordinator()
    assert lanes.update(["south", "north", "south"], priority=2) == [True, False, False]
    assert lanes.update(["south", "north", "south"], priority=desk.priority) == [True, False, False]
    assert lanes.update(["south", "north", None], priority=desk.priority) == [False, False, False]
    truck.manifest = ("other", "Amber")
    assert step() == "retry"
    assert desk.current["problem"] == "mismatch" and desk.priority is None


def test_abandoned_pallet_cannot_be_reissued_to_the_same_request():
    desk, _, _, truck, _, _, step = setup_order()
    assert step() == "assigned"
    step()
    assert step(121) == "retry"
    assert step() == "retry"
    truck.lot += 1
    assert step() == "assigned"
    assert desk.current["attempts"] == 2
