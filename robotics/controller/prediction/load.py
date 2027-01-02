"""Units shared by the mast instruments, learned dynamics and controller."""

from __future__ import annotations

import numpy as np
import onnxruntime as ort


def features(kg, pressure_pa, height, lift_velocity, wheel_speed, yaw_rate):
    return [
        kg / 500,
        pressure_pa / 10_000_000,
        height / 3,
        lift_velocity,
        wheel_speed,
        yaw_rate,
        abs(wheel_speed * yaw_rate),
    ]


class LoadPredictor:
    """Two horizons of hydraulic demand, lateral acceleration and fork travel."""

    def __init__(self, path):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(path), opts, providers=["CPUExecutionProvider"]
        )

    def predict(self, history, actions):
        batch = np.repeat(
            np.asarray(history, dtype=np.float32)[None], len(actions), axis=0
        )
        (values,) = self.session.run(
            None, {"history": batch, "action": np.asarray(actions, dtype=np.float32)}
        )
        if values.shape != (len(actions), 2, 3) or not np.isfinite(values).all():
            raise ValueError("Invalid load forecast")
        return values
