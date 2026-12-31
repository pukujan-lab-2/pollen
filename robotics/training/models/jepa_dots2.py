"""Compact local JEPA Dots 2 dual-latent world-action model.

Strictly separates two latent pathways sharing one compact sensor encoder:
  1. z_dyn  (dynamics pathway): sees ONLY sensor history + accepted actions.
     Task instructions NEVER enter z_dyn, guaranteeing exact task-swap invariance (G9).
  2. z_task (task pathway): injects task instruction embedding via residual FiLM
     modulation to produce goal-conditioned target queries across views.

Includes VICReg variance + covariance regularization to prevent latent collapse,
an EMA target encoder (stop-gradient, future commands withheld), and lightweight
physical readouts for clearance and displacement across [0.1s, 0.5s, 1.0s, 2.0s].
"""

from __future__ import annotations

import copy
import torch
import torch.nn as nn
import torch.nn.functional as F


def vicreg_loss(z: torch.Tensor, sim_weight: float = 0.0, var_weight: float = 1.0, cov_weight: float = 0.04) -> torch.Tensor:
    """Variance + off-diagonal covariance anti-collapse regularization."""
    del sim_weight
    z_flat = z.reshape(-1, z.shape[-1])
    if z_flat.shape[0] < 2:
        return z_flat.sum() * 0.0
    std = torch.sqrt(z_flat.var(dim=0) + 1e-4)
    var_l = F.relu(1.0 - std).mean()
    zc = z_flat - z_flat.mean(dim=0, keepdim=True)
    cov = (zc.T @ zc) / max(z_flat.shape[0] - 1, 1)
    off_diag = cov - torch.diag(torch.diag(cov))
    cov_l = (off_diag**2).sum() / z_flat.shape[-1]
    return var_weight * var_l + cov_weight * cov_l


class SensorHistoryEncoder(nn.Module):
    def __init__(self, feat_dim: int = 52, latent_dim: int = 64) -> None:
        super().__init__()
        self.frame_net = nn.Sequential(
            nn.Linear(feat_dim, 96),
            nn.LayerNorm(96),
            nn.GELU(),
            nn.Linear(96, latent_dim),
            nn.LayerNorm(latent_dim),
        )
        self.temporal = nn.GRU(input_size=latent_dim, hidden_size=latent_dim, num_layers=1, batch_first=True)
        self.proj = nn.Sequential(
            nn.Linear(latent_dim, latent_dim),
            nn.LayerNorm(latent_dim),
            nn.GELU(),
        )

    def forward(self, hist: torch.Tensor) -> torch.Tensor:
        # hist: (B, T, F)
        f = self.frame_net(hist)
        out, _ = self.temporal(f)
        return self.proj(out[:, -1, :])


class SingleFrameTargetEncoder(nn.Module):
    def __init__(self, feat_dim: int = 52, latent_dim: int = 64) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(feat_dim, 96),
            nn.LayerNorm(96),
            nn.GELU(),
            nn.Linear(96, latent_dim),
            nn.LayerNorm(latent_dim),
        )

    def forward(self, frame: torch.Tensor) -> torch.Tensor:
        return self.net(frame)


class JEPADots2(nn.Module):
    """Dual-latent action-conditioned JEPA Dots 2 model (< 250K trainable parameters)."""

    def __init__(
        self,
        feat_dim: int = 52,
        latent_dim: int = 64,
        action_dim: int = 2,
        num_horizons: int = 4,
        num_tasks: int = 4,
    ) -> None:
        super().__init__()
        self.feat_dim = feat_dim
        self.latent_dim = latent_dim
        self.num_horizons = num_horizons

        # Shared visual/sensor history encoder
        self.ctx_encoder = SensorHistoryEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        # EMA target encoder (stop-grad, sees ONLY future sensor frame, no commands)
        self.target_encoder = SingleFrameTargetEncoder(feat_dim=feat_dim, latent_dim=latent_dim)
        for p in self.target_encoder.parameters():
            p.requires_grad_(False)

        # Pure dynamics pathway (z_dyn) — BLIND to task_id!
        self.action_emb = nn.Sequential(
            nn.Linear(action_dim, 32),
            nn.GELU(),
            nn.Linear(32, 32),
        )
        self.dyn_predictor = nn.Sequential(
            nn.Linear(latent_dim + 32, 128),
            nn.LayerNorm(128),
            nn.GELU(),
            nn.Linear(128, 128),
            nn.GELU(),
            nn.Linear(128, num_horizons * latent_dim),
        )
        # Physical readout heads on z_dyn future predictions
        self.clearance_head = nn.Sequential(
            nn.Linear(latent_dim, 32),
            nn.GELU(),
            nn.Linear(32, 1),
        )
        self.disp_head = nn.Sequential(
            nn.Linear(latent_dim, 32),
            nn.GELU(),
            nn.Linear(32, 1),
        )

        # Separate task pathway (z_task) — FiLM modulation conditioned on task_id
        self.task_emb = nn.Embedding(num_tasks, latent_dim)
        self.film_scale = nn.Linear(latent_dim, latent_dim)
        self.film_shift = nn.Linear(latent_dim, latent_dim)
        self.task_query_head = nn.Sequential(
            nn.Linear(latent_dim, 64),
            nn.GELU(),
            nn.Linear(64, 2),  # predicted normalized target (x, y) query
        )

    @torch.no_grad()
    def ema_update(self, decay: float = 0.99) -> None:
        # Match frame_net weights into target_encoder
        for pt, ps in zip(self.target_encoder.net.parameters(), self.ctx_encoder.frame_net.parameters()):
            pt.data.mul_(decay).add_(ps.data, alpha=1.0 - decay)

    def encode_dynamics(self, hist: torch.Tensor, action: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        """Pure dynamics forward pass (NO task_id argument exists here by construction)."""
        z_ctx = self.ctx_encoder(hist)  # (B, D)
        a = self.action_emb(action)  # (B, 32)
        z_pred = self.dyn_predictor(torch.cat([z_ctx, a], dim=-1)).view(-1, self.num_horizons, self.latent_dim)
        # Residual update around context latent stabilizes short-horizon forecasts
        z_pred = z_ctx.unsqueeze(1) + z_pred
        pred_clear = self.clearance_head(z_pred).squeeze(-1)  # (B, H)
        pred_disp = self.disp_head(z_pred).squeeze(-1)        # (B, H)
        return z_pred, pred_clear, pred_disp

    def encode_task(self, hist: torch.Tensor, task_id: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        """Goal-conditioned task stream using residual FiLM modulation."""
        z_ctx = self.ctx_encoder(hist)
        t_e = self.task_emb(task_id)
        z_task = z_ctx * (1.0 + 0.5 * torch.tanh(self.film_scale(t_e))) + self.film_shift(t_e)
        target_xy = self.task_query_head(z_task)
        return z_task, target_xy

    def forward(
        self, hist: torch.Tensor, action: torch.Tensor, task_id: torch.Tensor
    ) -> dict[str, torch.Tensor]:
        z_dyn_pred, pred_clear, pred_disp = self.encode_dynamics(hist, action)
        z_task, pred_target_xy = self.encode_task(hist, task_id)
        return {
            "z_dyn_pred": z_dyn_pred,
            "pred_clearance": pred_clear,
            "pred_disp": pred_disp,
            "z_task": z_task,
            "pred_target_xy": pred_target_xy,
        }

    def export_dynamics_module(self) -> nn.Module:
        """Return a pure-dynamics wrapper module suitable for ONNX export."""

        class _DynExport(nn.Module):
            def __init__(self, core: JEPADots2) -> None:
                super().__init__()
                self.core = core

            def forward(self, hist: torch.Tensor, action: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
                return self.core.encode_dynamics(hist, action)

        return _DynExport(copy.deepcopy(self).cpu().eval())
