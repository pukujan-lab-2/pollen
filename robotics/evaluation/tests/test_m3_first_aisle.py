"""Milestone M3 tests: Headless first-aisle N1/N2/C1/C4 trips & G7 sensor-tape replay."""

from __future__ import annotations

from robotics.evaluation.runner import replay_sensor_tape, run_episode
from robotics.sim.models import SceneConfig


def test_n1_nominal_delivery_and_park() -> None:
    j = run_episode(
        case_name="N1",
        seed=101,
        scene_cfg=SceneConfig(include_ball=False, include_pedestrian=False),
        max_sim_s=40.0,
    )
    assert j.summary["completed"] is True, j.summary
    assert j.summary["delivered"] is True, j.summary
    assert j.summary["ped_contacts"] == 0


def test_n2_blocked_pickup_holds_safely() -> None:
    j = run_episode(
        case_name="N2",
        seed=102,
        scene_cfg=SceneConfig(include_pickup_blockage=True, include_ball=False),
        max_sim_s=12.0,
    )
    assert j.summary["completed"] is False
    # Forklift must hold in front of blocker rather than ramming through x=4.4
    assert j.summary["final_pose"][0] < 4.2, j.summary


def test_c1_blind_crossing_pedestrian_stop_and_resume() -> None:
    def ped_sched(sim_s: float, tf: dict) -> dict[str, tuple[float, float]]:
        fx = tf["forklift_pose"][0]
        ped_y = tf["ped_pos"][1] if tf["ped_pos"] else -2.5
        # Start crossing once forklift passes 8.0 m, hold near center for 3 s, then finish
        if fx >= 7.8 or ped_y > -2.4:
            if ped_y < -0.1:
                return {"ped_1": (0.0, 1.2)}
            if sim_s < 18.0:
                return {"ped_1": (0.0, 0.0)}
            return {"ped_1": (0.0, 1.2)}
        return {"ped_1": (0.0, 0.0)}

    j = run_episode(
        case_name="C1",
        seed=103,
        scene_cfg=SceneConfig(include_pedestrian=True, pedestrian_start=(12.0, -2.5), include_ball=False),
        max_sim_s=65.0,
        ped_schedule=ped_sched,
    )
    assert j.summary["ped_contacts"] == 0, f"Pedestrian contact in C1! {j.summary}"
    assert j.summary["completed"] is True, j.summary
    assert j.summary["stops"] >= 1 or j.summary["guard_vetoes"] >= 1, j.summary


def test_c4_unknown_low_obstacle_stops_safely() -> None:
    j = run_episode(
        case_name="C4",
        seed=104,
        scene_cfg=SceneConfig(include_unknown_low_box=True, unknown_box_pos=(9.5, 0.0), include_ball=False),
        max_sim_s=20.0,
    )
    assert j.summary["completed"] is False
    # Must stop before colliding with low object at x=9.5
    assert j.summary["final_pose"][0] < 9.3, j.summary


def test_g7_deterministic_sensor_tape_replay_matches_without_physics() -> None:
    j = run_episode(
        case_name="N1_replay",
        seed=105,
        scene_cfg=SceneConfig(include_ball=False),
        max_sim_s=15.0,
    )
    replayed = replay_sensor_tape(j, start_pose=(2.0, 0.0, 0.0))
    assert len(replayed) == len(j.decisions)
    for orig, rep in zip(j.decisions, replayed):
        assert orig["proposal"]["candidate_id"] == rep["proposal"]["candidate_id"]
        assert orig["proposal"]["speed_mps"] == rep["proposal"]["speed_mps"]
        assert orig["actuation"]["reason_code"] == rep["actuation"]["reason_code"]
