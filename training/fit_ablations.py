"""Vary training observations per probe, diversity, and explicit effect loss."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np
from fit import check_data
from train_world import train

HERE = Path(__file__).resolve().parent
SEED = 80206113
CUT = 2100
TOTAL = 2400
CONFIGS = {"single": 1, "doubles": 2, "ten": 10, "dense": None}


def selection(k):
    """Hold the number of unique (probe, action) outcomes fixed at 2,100.

    Sample the same number of observations from each of ten action strata.
    Replicate each probe k times to equalize minibatch updates and the
    validation schedule. No replica supplies an additional outcome.
    """
    if k not in (1, 2, 10):
        raise ValueError("Choose 1, 2 or 10 observations per probe")
    rng = np.random.default_rng(SEED)
    subset = rng.permutation(CUT)[: CUT // k]
    action = np.vstack([rng.permutation(10) for _ in range(CUT // 10)]).reshape(-1, k)
    mask = np.zeros((len(subset), 10), dtype=bool)
    mask[np.arange(len(subset))[:, None], action] = True
    order = rng.permutation(np.repeat(np.arange(len(subset)), k))
    return np.r_[subset[order], np.arange(CUT, TOTAL)], mask[order]


def fit(folder, threads):
    check_data()
    folder.mkdir(exist_ok=True, parents=True)
    with (
        np.load(HERE / "data/band-input.npz", allow_pickle=False) as b,
        np.load(HERE / "data/stroke-input.npz", allow_pickle=False) as d,
    ):
        fields = {"x": b["x"], "y": d["y"], "action": d["delta"]}
        columns = d["outputs"]
    for name, k in CONFIGS.items():
        out = folder / f"{name}.npz"
        if out.exists():
            raise FileExistsError(f"Choose a fresh output directory, found {out}")
        i, mask = (np.arange(TOTAL), None) if k is None else selection(k)
        print(name, len(np.unique(i[:CUT])), "unique histories", flush=True)
        with TemporaryDirectory() as work:
            temp = Path(work) / "train.npz"
            np.savez(temp, outputs=columns, **{key: x[i] for key, x in fields.items()})
            train(temp, out, split=CUT, threads=threads, supervision=mask, effect_weight=0.0)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/ablations"))
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()
    fit(a.out, a.threads)
