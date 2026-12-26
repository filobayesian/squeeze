"""Fit an action-conditioned model to physical measurements under direct jaw commands."""

import argparse
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from train_world import train


def fit(folder, *, threads=2):
    # Reuse the original world-model training procedure with the actual intervention variable.
    # Only the probe features, command, eight measured outputs and grouping enter this fit.
    src = folder / "band-input.npz"
    with (
        np.load(src, allow_pickle=False) as first,
        np.load(folder / "stroke-input.npz", allow_pickle=False) as data,
    ):
        assert str(data["source"]) == hashlib.sha256(src.read_bytes()).hexdigest()
        assert int(data["train"]) == int(first["train"]) == 2100
        assert first["x"].shape == (2400, 280) and data["y"].shape == (2400, 10, 8)
        assert np.all(np.diff(data["delta"], axis=1) > 0)
        rows = {
            "x": first["x"],
            "action": data["delta"],
            "y": data["y"],
            "outputs": data["outputs"],
        }
    with TemporaryDirectory() as work:
        path = Path(work) / "training.npz"
        np.savez(path, **rows)
        train(path, folder / "stroke-world.npz", split=2100, threads=threads)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()
    fit(a.out, threads=a.threads)
