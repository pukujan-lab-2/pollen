"""Train auxiliary action-conditioned load dynamics on an isolated MuJoCo truck.

Only instrument history and a constant candidate command go into the model.
Generate multiple futures from the same prefix. Keep masses and prefixes disjoint
between train and validation. The warehouse, disturbances and false labels are absent.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET

import mujoco
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from robotics.controller.prediction.load import LoadPredictor, features
from robotics.sim.mast import instruments
from robotics.sim.models import SceneConfig, build_warehouse60_xml
from robotics.training.models.h_jepa import HJEPA
from robotics.training.models.jepa_dots2 import JEPADots2, vicreg_loss

ROOT = Path(__file__).resolve().parents[1]
TRAIN = [110, 165, 200, 245, 290, 340, 380, 425, 460]
VALID = [150, 260, 395, 445]


def rig(kg):
    xml = build_warehouse60_xml(
        SceneConfig(
            mode="warehouse60",
            repeat_deliveries=True,
            load_mass_kg=kg - 25,
            forklift_start=(0, 0, 0),
        )
    )
    doc = ET.fromstring(xml)
    world = doc.find("worldbody")
    for child in list(world):
        if child.get("name") not in ("forklift", "cargo_pallet", "floor"):
            world.remove(child)
    return mujoco.MjModel.from_xml_string(ET.tostring(doc, encoding="unicode"))


def dataset(masses, prefixes, seed):
    rng = np.random.default_rng(seed)
    histories, actions, futures = [], [], []
    for mass in masses:
        for history, action, target in branches(mass, prefixes, rng):
            histories.append(history)
            actions.append(action)
            futures.append(target)
    return [
        torch.tensor(np.array(v), dtype=torch.float32)
        for v in (histories, actions, futures)
    ]


def branches(mass, prefixes, rng):
    """Generate alternative futures from each shared history on this truck."""
    model = rig(mass)
    d = mujoco.MjData(model)
    slide = model.joint("mast_lift")
    dof, adr = slide.dofadr[0], slide.qposadr[0]
    x, y, yaw = [model.joint("fork_" + k).dofadr[0] for k in ("x", "y", "yaw")]
    angle = model.joint("fork_yaw").qposadr[0]
    cargo = model.joint("cargo_free").qposadr[0]

    def observe():
        c, s = math.cos(d.qpos[angle]), math.sin(d.qpos[angle])
        weight, pressure, velocity = instruments(d, dof, 3)
        return features(
            weight,
            pressure,
            d.qpos[adr],
            velocity,
            d.qvel[x] * c + d.qvel[y] * s,
            d.qvel[yaw],
        )

    def advance(action):
        speed, steer, rate = action
        for _ in range(20):
            a = d.qpos[angle]
            d.ctrl[:] = (
                speed * math.cos(a),
                speed * math.sin(a),
                speed * math.tan(steer) / 1.459,
                min(3.05, max(0, d.ctrl[3] + rate * 0.005)),
            )
            mujoco.mj_step(model, d)
        return observe()

    for _ in range(prefixes):
        mujoco.mj_resetData(model, d)
        h = rng.uniform(0.28, 2.38)
        d.qpos[adr] = h
        d.qpos[cargo : cargo + 7] = (1.53, 0, h + 0.214, 1, 0, 0, 0)
        d.eq_active[0] = 1
        d.ctrl[3] = h + (mass + 74) * 9.81 / 145000
        mujoco.mj_forward(model, d)
        initial = (
            (rng.uniform(-0.9, 1.1), rng.uniform(-0.9, 0.9), 0)
            if rng.random() < 0.5
            else (0, 0, rng.uniform(-0.45, 0.45))
        )
        hist = [advance(initial) for _ in range(6)][1:]
        state = np.empty(
            mujoco.mj_stateSize(model, mujoco.mjtState.mjSTATE_INTEGRATION)
        )
        mujoco.mj_getState(model, d, state, mujoco.mjtState.mjSTATE_INTEGRATION)
        for action in (
            (0, 0, 0),
            (0, 0, rng.uniform(0.02, 0.48)),
            (0, 0, rng.uniform(-0.48, -0.02)),
            (rng.uniform(0.15, 1.2), rng.uniform(-0.94, 0.94), 0),
            (rng.uniform(-1.0, 1.1), rng.uniform(-0.94, 0.94), 0),
        ):
            mujoco.mj_setState(model, d, state, mujoco.mjtState.mjSTATE_INTEGRATION)
            future = [advance(action) for _ in range(10)]
            yield hist, action, [future[4], future[9]]


class LoadDynamics(nn.Module):
    def __init__(self, hierarchical):
        super().__init__()
        self.hierarchical = hierarchical
        cls = HJEPA if hierarchical else JEPADots2
        self.net = cls(feat_dim=7, action_dim=3, latent_dim=32, num_horizons=2)
        self.net.ema_update(0)
        self.travel = nn.Linear(32, 1)

    def latent(self, history, action):
        if self.hierarchical:
            out = self.net(history, action)
            z, pressure, lateral = (
                out["z_pred"],
                out["pred_clearance"],
                out["pred_disp"],
            )
            macro = out["z_macro"]
        else:
            z, pressure, lateral = self.net.encode_dynamics(history, action)
            macro = z[:, -1]
        return (
            torch.stack([pressure, lateral, self.travel(z).squeeze(-1)], -1),
            z,
            macro,
        )

    def forward(self, history, action):
        return self.latent(history, action)[0]


def fit(name, train, val):
    torch.manual_seed(718)
    model = LoadDynamics(name == "h_jepa")
    opt = torch.optim.AdamW(model.parameters(), lr=0.002)
    x, a, y = train
    target = torch.stack(
        (y[:, :, 1], y[:, :, 6], 3 * (y[:, :, 2] - x[:, -1:, 2])), dim=-1
    )
    for epoch in range(45):
        if epoch == 34:
            opt.param_groups[0]["lr"] = 0.00045
        for i in torch.randperm(len(x)).split(128):
            pred, z, macro = model.latent(x[i], a[i])
            goal = model.net.target_encoder(y[i])
            latent = F.mse_loss(z, goal) + 0.35 * F.mse_loss(macro, goal[:, -1])
            loss = latent + 0.03 * vicreg_loss(z) + 30 * F.mse_loss(pred, target[i])
            opt.zero_grad()
            loss.backward()
            opt.step()
            model.net.ema_update(0.99)
    model.eval()
    x, a, y = val
    path = ROOT / "artifacts/checkpoints" / (name + "_load.onnx")
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        (x[:2], a[:2]),
        str(path),
        input_names=["history", "action"],
        output_names=["forecast"],
        dynamic_axes={key: {0: "batch"} for key in ("history", "action", "forecast")},
        opset_version=18,
        dynamo=False,
    )
    with torch.no_grad():
        reference = model(x, a)
        observed = torch.stack(
            (y[:, :, 1], y[:, :, 6], 3 * (y[:, :, 2] - x[:, -1:, 2])), dim=-1
        )
        error = (reference - observed).abs().mean(0)
        shuffled = (model(x, a.roll(2, 0)) - observed).abs().mean(0)
        session = LoadPredictor(path)
        batch = session.predict(x[0], a[:5])
        np.testing.assert_allclose(
            batch, reference[:5].numpy(), rtol=0.0002, atol=0.00002
        )
    return {
        "mae": error.tolist(),
        "action_shuffle_mae": shuffled.tolist(),
        "onnx_batch_parity": True,
    }


def main():
    torch.set_num_threads(1)
    train = dataset(TRAIN, 46, 31889)
    val = dataset(VALID, 14, 93713)
    report = {
        "training_kg": TRAIN,
        "validation_kg": VALID,
        "train_examples": len(train[0]),
        "validation_examples": len(val[0]),
        "targets": ["pressure_10MPa", "lateral_mps2", "fork_travel_m"],
        "horizons_s": [0.5, 1],
    }
    for name in ("h_jepa", "jepa_dots2"):
        report[name] = fit(name, train, val)
        print(name, report[name], flush=True)
    (ROOT / "evaluation/reports/load-dynamics.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
