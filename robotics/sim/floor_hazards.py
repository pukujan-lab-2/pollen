"""Dynamic 2D floor-hazard field for broken glass, liquid spills, and loose debris.

Models spreading hazards efficiently as a spatial density grid instead of thousands
of individual rigid shard bodies. Wheels crossing a hazard patch pick up material
and redeposit reduced-density streaks along their tire tracks, degrading traction,
camera glare, LiDAR scatter, and tire crunch audio until swept by a cleanup robot.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Any

import numpy as np


@dataclass
class HazardPatchMeta:
    patch_id: str
    kind: str  # "glass_shards" | "liquid_spill" | "loose_debris"
    origin_xy: tuple[float, float]
    traction_penalty: float
    glare_factor: float
    lidar_scatter: float


@dataclass
class WheelCarryState:
    density: float = 0.0
    kind: str = "glass_shards"
    traction_penalty: float = 0.45
    glare_factor: float = 0.55
    lidar_scatter: float = 0.35


@dataclass
class HazardQuery:
    density: float
    kind: str | None
    friction_multiplier: float
    glare_factor: float
    lidar_scatter: float
    crunch_energy: float


class FloorHazardField:
    """Grid-backed dynamic hazard layer covering the warehouse floor."""

    def __init__(
        self,
        *,
        x_min: float = -4.0,
        x_max: float = 64.0,
        y_min: float = -22.0,
        y_max: float = 22.0,
        cell_size: float = 0.25,
    ) -> None:
        self.x_min = float(x_min)
        self.x_max = float(x_max)
        self.y_min = float(y_min)
        self.y_max = float(y_max)
        self.cell_size = float(cell_size)
        self.nx = int(math.ceil((self.x_max - self.x_min) / self.cell_size))
        self.ny = int(math.ceil((self.y_max - self.y_min) / self.cell_size))
        self.density = np.zeros((self.nx, self.ny), dtype=np.float32)
        self.traction_penalty = np.zeros((self.nx, self.ny), dtype=np.float32)
        self.glare_factor = np.zeros((self.nx, self.ny), dtype=np.float32)
        self.lidar_scatter = np.zeros((self.nx, self.ny), dtype=np.float32)
        self.kind_id = np.zeros((self.nx, self.ny), dtype=np.int8)  # 0=none,1=glass,2=liquid,3=debris
        self._id_to_kind = {1: "glass_shards", 2: "liquid_spill", 3: "loose_debris"}
        self._kind_to_id = {v: k for k, v in self._id_to_kind.items()}
        self._patches: list[HazardPatchMeta] = []
        self._wheels: dict[str, WheelCarryState] = {}
        self.total_cleared_area_m2: float = 0.0
        self.spread_events: int = 0

    def _xy_to_idx(self, x: float, y: float) -> tuple[int, int] | None:
        ix = int(math.floor((x - self.x_min) / self.cell_size))
        iy = int(math.floor((y - self.y_min) / self.cell_size))
        if 0 <= ix < self.nx and 0 <= iy < self.ny:
            return ix, iy
        return None

    def snapshot(self) -> dict[str, Any]:
        return {
            "density": self.density.copy(),
            "traction_penalty": self.traction_penalty.copy(),
            "glare_factor": self.glare_factor.copy(),
            "lidar_scatter": self.lidar_scatter.copy(),
            "kind_id": self.kind_id.copy(),
            "patches": list(self._patches),
            "wheels": {k: WheelCarryState(**v.__dict__) for k, v in self._wheels.items()},
            "total_cleared_area_m2": self.total_cleared_area_m2,
            "spread_events": self.spread_events,
        }

    def restore(self, snap: dict[str, Any]) -> None:
        self.density = snap["density"].copy()
        self.traction_penalty = snap["traction_penalty"].copy()
        self.glare_factor = snap["glare_factor"].copy()
        self.lidar_scatter = snap["lidar_scatter"].copy()
        self.kind_id = snap["kind_id"].copy()
        self._patches = list(snap["patches"])
        self._wheels = {k: WheelCarryState(**v.__dict__) for k, v in snap["wheels"].items()}
        self.total_cleared_area_m2 = float(snap["total_cleared_area_m2"])
        self.spread_events = int(snap["spread_events"])

    def spawn_patch(
        self,
        x: float,
        y: float,
        kind: str = "glass_shards",
        radius_m: float = 0.85,
        density: float = 0.85,
        traction_penalty: float = 0.45,
        glare_factor: float = 0.60,
        lidar_scatter: float = 0.35,
        patch_id: str | None = None,
    ) -> str:
        if kind not in self._kind_to_id:
            raise ValueError(f"Unsupported hazard kind: {kind}")
        pid = patch_id or f"haz-{kind.split('_')[0]}-{len(self._patches) + 1:03d}"
        self._patches.append(
            HazardPatchMeta(
                patch_id=pid,
                kind=kind,
                origin_xy=(float(x), float(y)),
                traction_penalty=float(traction_penalty),
                glare_factor=float(glare_factor),
                lidar_scatter=float(lidar_scatter),
            )
        )
        kid = self._kind_to_id[kind]
        r_cells = int(math.ceil(radius_m / self.cell_size))
        center = self._xy_to_idx(x, y)
        if center is None:
            return pid
        cx, cy = center
        for ix in range(max(0, cx - r_cells), min(self.nx, cx + r_cells + 1)):
            for iy in range(max(0, cy - r_cells), min(self.ny, cy + r_cells + 1)):
                px = self.x_min + (ix + 0.5) * self.cell_size
                py = self.y_min + (iy + 0.5) * self.cell_size
                dist = math.hypot(px - x, py - y)
                if dist <= radius_m:
                    falloff = 1.0 - 0.55 * (dist / max(radius_m, 1e-6))
                    new_d = min(1.0, float(density * falloff))
                    if new_d > self.density[ix, iy]:
                        self.density[ix, iy] = new_d
                        self.traction_penalty[ix, iy] = traction_penalty
                        self.glare_factor[ix, iy] = glare_factor
                        self.lidar_scatter[ix, iy] = lidar_scatter
                        self.kind_id[ix, iy] = kid
        return pid

    def query(self, x: float, y: float, speed_mps: float = 0.0) -> HazardQuery:
        idx = self._xy_to_idx(x, y)
        if idx is None:
            return HazardQuery(0.0, None, 1.0, 0.0, 0.0, 0.0)
        ix, iy = idx
        d = float(self.density[ix, iy])
        if d <= 0.01:
            return HazardQuery(0.0, None, 1.0, 0.0, 0.0, 0.0)
        kind = self._id_to_kind.get(int(self.kind_id[ix, iy]), "loose_debris")
        tp = float(self.traction_penalty[ix, iy])
        gf = float(self.glare_factor[ix, iy])
        ls = float(self.lidar_scatter[ix, iy])
        fric_mult = max(0.30, 1.0 - tp * d)
        crunch = min(1.0, d * (abs(speed_mps) / 1.2)) if kind == "glass_shards" else 0.0
        return HazardQuery(d, kind, fric_mult, gf * d, ls * d, crunch)

    def apply_wheel_contact(
        self,
        x: float,
        y: float,
        speed_mps: float,
        wheel_id: str,
        dt: float,
    ) -> HazardQuery:
        idx = self._xy_to_idx(x, y)
        if idx is None:
            return HazardQuery(0.0, None, 1.0, 0.0, 0.0, 0.0)
        ix, iy = idx
        state = self._wheels.setdefault(wheel_id, WheelCarryState())
        cell_d = float(self.density[ix, iy])
        if cell_d > 0.05:
            # Pick up debris onto tire tread (proportional to density and rolling speed).
            pickup = max(state.density, cell_d * 0.65)
            state.density = min(1.0, pickup)
            state.kind = self._id_to_kind.get(int(self.kind_id[ix, iy]), "glass_shards")
            state.traction_penalty = float(self.traction_penalty[ix, iy])
            state.glare_factor = float(self.glare_factor[ix, iy])
            state.lidar_scatter = float(self.lidar_scatter[ix, iy])
        elif state.density > 0.03 and abs(speed_mps) > 0.02:
            # Redeposit streak onto previously clean floor cell along tire path.
            travel = min(1.0, abs(speed_mps) * dt * 10.0 + 0.12)
            deposit = state.density * 0.52 * travel
            if deposit > 0.02:
                if self.density[ix, iy] <= 0.02:
                    self.spread_events += 1
                self.density[ix, iy] = min(1.0, max(float(self.density[ix, iy]), deposit))
                self.traction_penalty[ix, iy] = max(float(self.traction_penalty[ix, iy]), state.traction_penalty)
                self.glare_factor[ix, iy] = max(float(self.glare_factor[ix, iy]), state.glare_factor)
                self.lidar_scatter[ix, iy] = max(float(self.lidar_scatter[ix, iy]), state.lidar_scatter)
                if self.kind_id[ix, iy] == 0:
                    self.kind_id[ix, iy] = self._kind_to_id[state.kind]
                state.density = max(0.0, state.density - deposit * 0.40)
        return self.query(x, y, speed_mps)

    def apply_cleanup_sweep(self, x: float, y: float, sweep_width_m: float, dt: float, rate_per_s: float = 1.6) -> float:
        """Sweep floor hazard density inside cleanup brush footprint; returns newly cleared m^2."""
        r = 0.5 * sweep_width_m
        center = self._xy_to_idx(x, y)
        if center is None:
            return 0.0
        cx, cy = center
        r_cells = int(math.ceil(r / self.cell_size))
        cleared = 0.0
        cell_area = self.cell_size * self.cell_size
        decay = max(0.0, 1.0 - rate_per_s * dt)
        for ix in range(max(0, cx - r_cells), min(self.nx, cx + r_cells + 1)):
            for iy in range(max(0, cy - r_cells), min(self.ny, cy + r_cells + 1)):
                px = self.x_min + (ix + 0.5) * self.cell_size
                py = self.y_min + (iy + 0.5) * self.cell_size
                if math.hypot(px - x, py - y) <= r:
                    before = float(self.density[ix, iy])
                    if before > 0.01:
                        after = before * decay
                        if after <= 0.03:
                            after = 0.0
                            self.kind_id[ix, iy] = 0
                            self.traction_penalty[ix, iy] = 0.0
                            self.glare_factor[ix, iy] = 0.0
                            self.lidar_scatter[ix, iy] = 0.0
                            cleared += cell_area
                        self.density[ix, iy] = after
        self.total_cleared_area_m2 += cleared
        return cleared

    def active_area_m2(self, threshold: float = 0.03) -> float:
        return float(np.sum(self.density > threshold)) * (self.cell_size * self.cell_size)

    def max_density(self) -> float:
        return float(np.max(self.density))

    def centroid_xy(self, threshold: float = 0.03) -> tuple[float, float] | None:
        mask = self.density > threshold
        if not np.any(mask):
            return None
        ixs, iys = np.nonzero(mask)
        weights = self.density[ixs, iys].astype(np.float64)
        total = float(weights.sum())
        if total <= 0:
            return None
        xs = self.x_min + (ixs + 0.5) * self.cell_size
        ys = self.y_min + (iys + 0.5) * self.cell_size
        return float((xs * weights).sum() / total), float((ys * weights).sum() / total)

    def to_observer_patches(self, threshold: float = 0.05) -> list[dict[str, Any]]:
        """Export compact FloorHazardPatchV1 records strictly matching observer/v1 schema."""
        mask = self.density > threshold
        if not np.any(mask):
            return []
        ixs, iys = np.nonzero(mask)
        weights = self.density[ixs, iys]
        xs = self.x_min + (ixs + 0.5) * self.cell_size
        ys = self.y_min + (iys + 0.5) * self.cell_size
        cx = float(np.sum(xs * weights) / np.sum(weights))
        cy = float(np.sum(ys * weights) / np.sum(weights))
        spread_r = float(np.max(np.hypot(xs - cx, ys - cy)) + 0.5 * self.cell_size)
        kind_counts = np.bincount(self.kind_id[ixs, iys].clip(min=1), minlength=4)
        dom_kind = self._id_to_kind.get(int(np.argmax(kind_counts[1:]) + 1), "glass_shards")
        patch_id = self._patches[0].patch_id if self._patches else "haz-001"
        return [
            {
                "patch_id": patch_id,
                "kind": dom_kind,
                "center_m": [round(cx, 3), round(cy, 3)],
                "radius_m": round(max(0.15, spread_r), 3),
                "density": round(float(np.clip(np.mean(weights), 0.0, 1.0)), 3),
                "traction_penalty": round(float(np.clip(np.max(self.traction_penalty[ixs, iys]), 0.0, 1.0)), 3),
                "glare_factor": round(float(np.clip(np.max(self.glare_factor[ixs, iys]), 0.0, 1.0)), 3),
                "lidar_scatter": round(float(np.clip(np.max(self.lidar_scatter[ixs, iys]), 0.0, 1.0)), 3),
            }
        ]
