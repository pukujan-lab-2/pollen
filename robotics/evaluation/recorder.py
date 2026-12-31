"""Append-only decision journal and private truth recorder for deterministic replay (Goal G7)."""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
from typing import Any


@dataclass
class EpisodeJournal:
    epoch: int
    case_name: str
    seed: int
    policy_name: str
    sensor_tape: list[dict[str, Any]] = field(default_factory=list)
    decisions: list[dict[str, Any]] = field(default_factory=list)
    truth_frames: list[dict[str, Any]] = field(default_factory=list)
    summary: dict[str, Any] = field(default_factory=dict)

    def record_step(
        self,
        *,
        sim_ns: int,
        samples: list[dict[str, Any]],
        feedback: dict[str, Any],
        proposal: dict[str, Any],
        actuation: dict[str, Any],
        truth: dict[str, Any],
    ) -> None:
        self.sensor_tape.append(
            {
                "sim_ns": sim_ns,
                "samples": samples,
                "feedback": feedback,
            }
        )
        self.decisions.append(
            {
                "sim_ns": sim_ns,
                "proposal": proposal,
                "actuation": actuation,
            }
        )
        self.truth_frames.append(truth)

    def decisions_digest(self) -> str:
        raw = json.dumps(self.decisions, sort_keys=True, separators=(",", ":")).encode("utf-8")
        return hashlib.sha256(raw).hexdigest()
