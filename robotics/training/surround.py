"""Train auxiliary H-JEPA and Dots predictors for all bearings on isolated synthetic returns.

Every prefix has three counterfactual futures. The trajectories and sensor noise
are generated here, independently of any recorded warehouse encounters.
"""

import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from torch import nn
from torch.nn import functional as F

from robotics.training.models.h_jepa import HJEPA
from robotics.training.models.jepa_dots2 import JEPADots2, vicreg_loss

ROOT = Path(__file__).resolve().parents[1]
TIMES = (0.25, 0.5, 1.0, 2.0)


def generate(seed, n):
    rng = np.random.default_rng(seed)

    def r(a, b):
        return rng.uniform(a, b, n)

    theta = r(-np.pi, np.pi)
    radius = r(0.65, 4.8)
    x, y = radius * np.cos(theta), radius * np.sin(theta)
    z = r(0.08, 3.6)
    h = r(0.02, 2.9)
    moving = r(0, 1) < 0.55
    speed = r(0, 3.35) * moving
    angle = r(-np.pi, np.pi)
    vx, vy = speed * np.cos(angle), speed * np.sin(angle)
    drive = r(0, 1) < 0.7
    v0 = r(-1.1, 1.2) * drive
    yaw0 = v0 * r(-0.91, 0.91)
    lift0 = r(-0.48, 0.48) * ~drive
    carrying = r(0, 1) < 0.55
    # Past returns have been aligned with the current axes via wheel/gyro increments.
    history = []
    for t in [-0.2, -0.1, 0]:
        history.append(
            np.stack(
                [
                    (x + vx * t) / 4,
                    (y + vy * t) / 4,
                    (z - h + lift0 * (-t)) / 3,
                    (vx + r(-0.065, 0.065)) / 3,
                    (vy + r(-0.065, 0.065)) / 3,
                    v0,
                    yaw0,
                    lift0,
                    carrying,
                ],
                -1,
            )
        )
    history = np.stack(history, 1)
    v1 = r(-1.1, 1.2) * drive
    w1 = v1 * r(-0.94, 0.94)
    l1 = r(-0.48, 0.48) * ~drive
    actions = []
    futures = []
    labels = []
    for fraction in (1.0, 0.45, 0.0):
        v, w, l = fraction * v1, fraction * w1, fraction * l1
        actions.append(np.stack([v, w, l], -1))
        px, py, phi, dh = (np.zeros(n) for _ in range(4))
        seq = []
        targets = []
        for step in range(1, 41):
            t = step * 0.05
            alpha = np.exp(-(t - 0.025) / 0.12)
            u, omega, rate = (
                v + (v0 - v) * alpha,
                w + (yaw0 - w) * alpha,
                l + (lift0 - l) * alpha,
            )
            mid = phi + omega * 0.025
            px += 0.05 * u * np.cos(mid)
            py += 0.05 * u * np.sin(mid)
            phi += 0.05 * omega
            dh += 0.05 * rate
            if step not in (5, 10, 20, 40):
                continue
            c, s = np.cos(phi), np.sin(phi)
            dx, dy = x + t * vx - px, y + t * vy - py
            a, b = c * dx + s * dy, c * dy - s * dx
            seq.append(
                np.stack(
                    [
                        a / 4,
                        b / 4,
                        (z - h - dh) / 3,
                        (c * vx + s * vy) / 3,
                        (c * vy - s * vx) / 3,
                        u,
                        omega,
                        rate,
                        carrying,
                    ],
                    -1,
                )
            )
            targets.append(np.stack([a - x, b - y, dh], -1))
        futures.append(np.stack(seq, 1))
        labels.append(np.stack(targets, 1))
    return tuple(
        torch.tensor(a, dtype=torch.float32)
        for a in (
            np.tile(history, (3, 1, 1)),
            np.concatenate(actions),
            np.concatenate(futures),
            np.concatenate(labels),
        )
    )


class Dynamics(nn.Module):
    def __init__(self, hierarchical):
        super().__init__()
        self.hierarchical = hierarchical
        self.core = (HJEPA if hierarchical else JEPADots2)(
            feat_dim=9, latent_dim=40, action_dim=3, num_horizons=4
        )
        self.core.ema_update(0.0)
        self.head = nn.Sequential(nn.Linear(40, 48), nn.GELU(), nn.Linear(48, 3))

    def dynamics(self, history, action):
        if self.hierarchical:
            out = self.core(history, action)
            z, macro = out["z_pred"], out["z_macro"]
        else:
            z, _, _ = self.core.encode_dynamics(history, action)
            macro = z[:, -1]
        return self.head(z), z, macro

    def forward(self, history, action):
        return self.dynamics(history, action)[0]


def train(name, data, val):
    torch.manual_seed(731)
    net = Dynamics(name == "h_jepa")
    opt = torch.optim.AdamW(net.parameters(), lr=0.0025)
    x, a, f, y = data
    weights = torch.tensor(
        [[[2.0, 2.0, 4.0], [1.5, 1.5, 4.0], [1.0, 1.0, 3.0], [0.4, 0.4, 2.0]]]
    )
    for epoch in range(36):
        if epoch in (25, 32):
            opt.param_groups[0]["lr"] *= 0.27
        for i in torch.randperm(len(x)).split(256):
            pred, z, macro = net.dynamics(x[i], a[i])
            target = net.core.target_encoder(f[i])
            latent = F.mse_loss(z, target) + 0.3 * F.mse_loss(macro, target[:, -1])
            loss = (
                latent
                + 0.025 * vicreg_loss(z)
                + 20 * ((pred - y[i]).square() * weights).mean()
            )
            opt.zero_grad()
            loss.backward()
            opt.step()
            net.core.ema_update(0.99)
    x, a, _, y = val
    net.eval()
    path = ROOT / "artifacts/checkpoints" / (name + "_surround.onnx")
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        net,
        (x[:3], a[:3]),
        str(path),
        input_names=["history", "action"],
        output_names=["delta"],
        dynamic_axes={key: {0: "points"} for key in ("history", "action", "delta")},
        opset_version=18,
        dynamo=False,
    )
    with torch.no_grad():
        pred = net(x, a)
        mismatch = net(x, a.roll(len(a) // 3, 0))
        error = (pred - y).abs()
        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        (result,) = session.run(
            None, {"history": x[:91].numpy(), "action": a[:91].numpy()}
        )
        np.testing.assert_allclose(result, pred[:91].numpy(), atol=2e-5, rtol=1e-4)

        def dist(output):
            return (output - y)[:, :, :2].norm(dim=-1).mean(0).tolist()

        return {
            "mean_xy_error_m": dist(pred),
            "swapped_commands_xy_error_m": dist(mismatch),
            "mean_lift_error_m": error[:, :, 2].mean(0).tolist(),
            "onnx_parity": True,
        }


def main():
    torch.set_num_threads(2)
    data, val = generate(53218, 3600), generate(9612, 650)
    report = {
        "scope": "Synthetic point histories. Constant target velocity with a lagged turning and lifting truck. No warehouse observations.",
        "horizons_s": TIMES,
        "train_prefixes": 3600,
        "validation_prefixes": 650,
        "branches": 3,
    }
    for name in ("h_jepa", "jepa_dots2"):
        report[name] = train(name, data, val)
        print(name, report[name], flush=True)
    (ROOT / "evaluation/reports/surround-dynamics.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
