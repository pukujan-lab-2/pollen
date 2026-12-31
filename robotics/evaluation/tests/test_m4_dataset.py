"""Milestone M4 test: Dataset integrity, disjoint family splits, and counterfactual action contrast."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from robotics.training.collect import collect_dataset


def test_m4_dataset_disjoint_splits_and_counterfactual_contrast(tmp_path: Path) -> None:
    ds_dir = tmp_path / "ds_smoke"
    manifest = collect_dataset(ds_dir, num_families=20, branches_per_family=3, seed_base=5000)

    train_fams = set(manifest["splits"]["train"]["families"])
    val_fams = set(manifest["splits"]["val"]["families"])
    test_fams = set(manifest["splits"]["sealed_test"]["families"])
    # Strict zero family overlap across splits
    assert train_fams.isdisjoint(val_fams)
    assert train_fams.isdisjoint(test_fams)
    assert val_fams.isdisjoint(test_fams)

    tr = np.load(ds_dir / "train.npz")
    assert tr["hist"].ndim == 3 and tr["hist"].shape[2] == 52
    assert tr["future"].ndim == 3 and tr["future"].shape[1] == 4
    assert np.all(np.isfinite(tr["hist"]))
    assert np.all(np.isfinite(tr["future"]))

    # Confirm counterfactual branches from the same family share an identical prefix
    # while producing distinct future observations / displacements across actions!
    fams = tr["family_id"]
    first_fam = int(fams[0])
    idxs = np.where(fams == first_fam)[0]
    assert len(idxs) >= 2
    assert np.array_equal(tr["hist"][idxs[0]], tr["hist"][idxs[1]]), "Counterfactual prefix must be byte-identical"
    assert not np.array_equal(tr["action"][idxs[0]], tr["action"][idxs[1]]), "Branch actions must differ"
    max_disp_contrast = max(
        float(np.max(np.abs(tr["disp"][i] - tr["disp"][j])))
        for i in idxs
        for j in idxs
        if i != j
    )
    assert max_disp_contrast > 0.02, f"Expected measurable displacement contrast, got {max_disp_contrast}"
