"""Train an inverse regression baseline on the same recorded jaw interventions."""

import argparse
from pathlib import Path
import sys
import numpy as np
import torch
from torch import nn
from fit import check_data
from train_world import Dynamics

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "benchmark"))
from direct import Direct, force_basis

SEED = 604983
EPOCHS = 85
COUNT = 4


def prepare():
    check_data()
    with np.load(HERE / "data/band-input.npz", allow_pickle=False) as d:
        history = d["x"].astype(np.float32)
        cut = int(d["train"])
    with np.load(HERE / "data/stroke-input.npz", allow_pickle=False) as d:
        force = d["y"][:, :, 5]
        ok = d["outcome"] == "intact"
        delta = d["delta"]
        if int(d["train"]) != cut or cut != 2100 or list(d["outputs"])[5] != "carry_N":
            raise ValueError("Unexpected calibration split or label")
    loc = history[:cut].mean(0)
    scale = history[:cut].std(0).clip(min=0.06)
    z = np.clip((history - loc) / scale, -4.0, 4.0)
    # Each successful branch teaches the inverse, from its realized load to
    # the continuous position that produced it. Interpolate only inside a
    # rising segment bounded by two adjacent successful training branches.
    between = ok[:, :-1] & ok[:, 1:] & (np.diff(force, axis=1) > 0)
    between[cut:] = False

    def augment(arr):
        a, b = arr[:, :-1], arr[:, 1:]
        return np.concatenate([arr] + [a + (b - a) * t for t in (0.25, 0.5, 0.75)], axis=1)

    mask = np.concatenate([ok, between, between, between], axis=1)
    goals = augment(force)
    targets = augment(delta) / 5
    print(
        int(ok[:cut].sum()),
        "training observations,",
        int(between.sum() * 3),
        "interpolated training examples,",
        int(ok[cut:].sum()),
        "validation observations",
    )
    return (
        history,
        loc,
        scale,
        torch.from_numpy(z),
        torch.from_numpy(force_basis(goals)),
        torch.tensor(targets, dtype=torch.float32),
        torch.from_numpy(mask),
        cut,
        force,
    )


def fit(path, threads=2):
    if path.exists():
        raise FileExistsError("Choose a new file for the inverse baseline")
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    raw, loc, scale, x, goals, y, mask, cut, force = prepare()
    pack = dict(loc=loc, scale=scale, train=cut, valid=len(x) - cut, seed=SEED)
    val = slice(cut, None)
    check = []
    epochs = []
    for member in range(COUNT):
        seed = SEED + member
        torch.manual_seed(seed)
        rng = np.random.default_rng(seed)
        model = Dynamics(x.shape[-1])
        model.layers[-1] = nn.Linear(64, 1)
        opt = torch.optim.AdamW(model.parameters(), lr=0.004, weight_decay=0.004)
        schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, EPOCHS, eta_min=0.00012)
        best = np.inf
        for epoch in range(EPOCHS):
            model.train()
            order = rng.permutation(cut)
            for i in range(0, cut, 64):
                idx = order[i : i + 64]
                pred = model(x[idx], goals[idx]).squeeze(-1)
                error = pred - y[idx]
                element = (
                    nn.functional.smooth_l1_loss(pred, y[idx], beta=0.1, reduction="none")
                    + 0.19 * error.square()
                )
                loss = (element * mask[idx]).sum() / mask[idx].sum().clamp(min=1)
                opt.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
            schedule.step()
            model.eval()
            with torch.no_grad():
                estimate = model(x[val], goals[val]).squeeze(-1)
                mae = float(abs(estimate - y[val])[mask[val]].mean()) * 5.0
                if mae < best:
                    best = mae
                    pick = epoch + 1
                    validation = estimate.detach().numpy().copy()
                    weights = {
                        letter + str(j): getattr(layer, k).detach().numpy().copy()
                        for j, layer in enumerate(model.layers)
                        for letter, k in [("w", "weight"), ("b", "bias")]
                    }
        epochs.append(pick)
        check.append(validation)
        for key, value in weights.items():
            pack.setdefault(key, []).append(value)
        print("Member", member, "epoch", pick, "validation MAE", round(best, 5), "mrad", flush=True)
    np.savez_compressed(path, epochs=np.array(epochs), **pack)
    direct = Direct(path)
    expected = 5 * np.mean(check, axis=0)
    for j in range(len(x) - cut):
        pos = np.flatnonzero(mask[cut + j, :10].numpy())
        if len(pos):
            actual = direct(raw[cut + j], force[cut + j, pos])
            np.testing.assert_allclose(actual, expected[j, pos], rtol=1e-5, atol=2e-5)
    print("Verified exported ensemble on all observed intact validation branches.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/direct.npz"))
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()
    fit(a.out, a.threads)
