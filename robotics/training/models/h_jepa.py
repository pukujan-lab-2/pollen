"""Compact Multi-Timescale H-JEPA and matched Flat JEPA ablation baseline.

H-JEPA stacks two temporal levels:
  - Upper (slow) level: predicts coarse macro sub-goal latent at long horizon (2.0 s).
  - Lower (fast) level: predicts short-horizon dynamics [0.1s, 0.5s, 1.0s, 2.0s]
    conditioned on both the action sequence AND the upper level's macro sub-goal.
"""

from __future__ import annotations

import copy
import torch
import torch.nn as nn

from robotics.training.models.jepa_dots2 import SensorHistoryEncoder, SingleFrameTargetEncoder


class HJEPA(nn.Module):
    """Two-level hierarchical action-conditioned JEPA."""

    def __init__(self, feat_dim: int = 52, latent_dim: int = 64, action_dim: int = 2, num_horizons: int = 4) -> None:
        super().__init__()
        self.num_horizons = num_horizons
        self.latent_dim = latent_dim
        self.ctx_encoder = SensorHistoryEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        self.target_encoder = SingleFrameTargetEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        for p in self.target_encoder.parameters():
            p.requires_grad_(False)

        self.action_emb = nn.Sequential(nn.Linear(action_dim, 32), nn.GELU(), nn.Linear(32, 32))
        # Upper (slow) macro predictor -> 2.0 s sub-goal latent
        self.upper_predictor = nn.Sequential(
            nn.Linear(latent_dim + 32, 96),
            nn.LayerNorm(96),
            nn.GELU(),
            nn.Linear(96, latent_dim),
        )
        # Lower (fast) predictor conditioned on context + action + upper macro sub-goal
        self.lower_predictor = nn.Sequential(
            nn.Linear(latent_dim * 2 + 32, 128),
            nn.LayerNorm(128),
            nn.GELU(),
            nn.Linear(128, num_horizons * latent_dim),
        )
        self.clearance_head = nn.Sequential(nn.Linear(latent_dim, 32), nn.GELU(), nn.Linear(32, 1))
        self.disp_head = nn.Sequential(nn.Linear(latent_dim, 32), nn.GELU(), nn.Linear(32, 1))

    @torch.no_grad()
    def ema_update(self, decay: float = 0.99) -> None:
        for pt, ps in zip(self.target_encoder.net.parameters(), self.ctx_encoder.frame_net.parameters()):
            pt.data.mul_(decay).add_(ps.data, alpha=1.0 - decay)

    def forward(self, hist: torch.Tensor, action: torch.Tensor) -> dict[str, torch.Tensor]:
        z_ctx = self.ctx_encoder(hist)
        a = self.action_emb(action)
        z_macro = z_ctx + self.upper_predictor(torch.cat([z_ctx, a], dim=-1))
        z_pred = z_ctx.unsqueeze(1) + self.lower_predictor(torch.cat([z_ctx, z_macro, a], dim=-1)).view(
            -1, self.num_horizons, self.latent_dim
        )
        return {
            "z_macro": z_macro,
            "z_pred": z_pred,
            "pred_clearance": self.clearance_head(z_pred).squeeze(-1),
            "pred_disp": self.disp_head(z_pred).squeeze(-1),
        }

    def export_module(self) -> nn.Module:
        class _HExport(nn.Module):
            def __init__(self, core: HJEPA) -> None:
                super().__init__()
                self.core = core

            def forward(self, hist: torch.Tensor, action: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
                o = self.core(hist, action)
                return o["z_pred"], o["pred_clearance"], o["pred_disp"]

        return _HExport(copy.deepcopy(self).cpu().eval())


class FlatJEPA(nn.Module):
    """Single-level flat JEPA ablation baseline matched against H-JEPA."""

    def __init__(self, feat_dim: int = 52, latent_dim: int = 64, action_dim: int = 2, num_horizons: int = 4) -> None:
        super().__init__()
        self.num_horizons = num_horizons
        self.latent_dim = latent_dim
        self.ctx_encoder = SensorHistoryEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        self.target_encoder = SingleFrameTargetEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        for p in self.target_encoder.parameters():
            p.requires_grad_(False)
        self.action_emb = nn.Sequential(nn.Linear(action_dim, 32), nn.GELU(), nn.Linear(32, 32))
        self.predictor = nn.Sequential(
            nn.Linear(latent_dim + 32, 128),
            nn.LayerNorm(128),
            nn.GELU(),
            nn.Linear(128, num_horizons * latent_dim),
        )
        self.clearance_head = nn.Sequential(nn.Linear(latent_dim, 32), nn.GELU(), nn.Linear(32, 1))
        self.disp_head = nn.Sequential(nn.Linear(latent_dim, 32), nn.GELU(), nn.Linear(32, 1))

    @torch.no_grad()
    def ema_update(self, decay: float = 0.99) -> None:
        for pt, ps in zip(self.target_encoder.net.parameters(), self.ctx_encoder.frame_net.parameters()):
            pt.data.mul_(decay).add_(ps.data, alpha=1.0 - decay)

    def forward(self, hist: torch.Tensor, action: torch.Tensor) -> dict[str, torch.Tensor]:
        z_ctx = self.ctx_encoder(hist)
        a = self.action_emb(action)
        z_pred = z_ctx.unsqueeze(1) + self.predictor(torch.cat([z_ctx, a], dim=-1)).view(
            -1, self.num_horizons, self.latent_dim
        )
        return {
            "z_pred": z_pred,
            "pred_clearance": self.clearance_head(z_pred).squeeze(-1),
            "pred_disp": self.disp_head(z_pred).squeeze(-1),
        }
