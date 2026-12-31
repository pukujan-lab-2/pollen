"""CPU ONNX Runtime predictor wrapper for controller planning (ZERO sim/training imports)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import onnxruntime as ort


class OnnxClearancePredictor:
    """Runs exported JEPA Dots 2 or H-JEPA dynamics model on CPU with 1 intra-op thread."""

    def __init__(self, onnx_path: str | Path) -> None:
        self.onnx_path = Path(onnx_path)
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        self.session = ort.InferenceSession(str(self.onnx_path), sess_options=opts, providers=["CPUExecutionProvider"])

    def predict_clearance_m(self, history_52: np.ndarray, actions: np.ndarray, task_code: str = "") -> np.ndarray:
        """Return predicted 1.0 s front clearance in metres for each candidate action.

        task_code is accepted for interface parity and deliberately ignored by the pure
        dynamics model (enforcing Dots 2 z_dyn invariance).
        """
        del task_code
        n_cand = actions.shape[0]
        hist_batch = np.repeat(history_52[np.newaxis, :, :].astype(np.float32), n_cand, axis=0)
        act_batch = actions.astype(np.float32)
        _, pred_clear_norm, _ = self.session.run(None, {"hist": hist_batch, "action": act_batch})
        # Horizon index 2 corresponds to 1.0 s ([0.1, 0.5, 1.0, 2.0])
        return np.clip(pred_clear_norm[:, 2] * 20.0, 0.0, 20.0)
