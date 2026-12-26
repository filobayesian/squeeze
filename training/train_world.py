"""Regress continuous physical measurements under future commands on grouped simulator branches."""

import argparse
from pathlib import Path

import numpy as np
import torch
from forecast import Forecast, basis
from probe import OUTPUTS, SCALES
from torch import nn

SEED = 604983
SPLIT = 3500
EPOCHS = 85
ENSEMBLE = 4


class Dynamics(nn.Module):
    def __init__(self, input_size):
        super().__init__()
        self.layers = nn.ModuleList(
            [
                nn.Linear(input_size, 96),
                nn.Linear(96, 48),
                nn.Linear(48 + 5, 96),
                nn.Linear(96 + 5, 64),
                nn.Linear(64, len(OUTPUTS)),
            ]
        )
        self.drop = nn.Dropout(0.065)

    def forward(self, x, a):
        v = x
        for layer in self.layers[:2]:
            v = nn.functional.silu(layer(v))
        v = self.drop(v)[:, None, :].expand(x.shape[0], a.shape[1], -1)
        for layer in self.layers[2:-1]:
            v = nn.functional.silu(layer(torch.cat([v, a], dim=2)))
        return self.layers[-1](v)


def prepare(path, split):
    with np.load(path, allow_pickle=False) as f:
        # Exclude ground-truth case metadata, simulator state, other branches and future labels from inputs.
        x = f["x"].astype("float32")
        act = f["action"]
        y = f["y"]
        assert tuple(f["outputs"]) == OUTPUTS
    if not split < len(x):
        raise ValueError("Need a nonempty independent validation set")
    loc = x[:split].mean(0)
    scale = x[:split].std(0).clip(min=0.06)
    z = np.clip((x - loc) / scale, -4.0, 4.0)
    a = basis(act).reshape(*act.shape, -1)
    # Bound extreme numbers only in the regression loss. Evaluation always uses the raw outcomes.
    target = np.clip(
        y,
        [0.0, -0.25, 0.0, -0.3, -5.0, 0.0, 0.0, -10.0],
        [7.0, 2.2, 1.8, 14.0, 72.0, 7.0, 2.5, 160.0],
    )
    return (
        loc,
        scale,
        torch.from_numpy(z),
        torch.from_numpy(a),
        torch.tensor(target / SCALES, dtype=torch.float32),
        y,
        act,
        x,
    )


def train(
    path,
    out,
    split=SPLIT,
    epochs=EPOCHS,
    count=ENSEMBLE,
    threads=3,
    *,
    supervision=None,
    effect_weight=0.28,
):
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    loc, scale, x, a, y, raw, act, X = prepare(path, split)
    # For comparisons, retain the same 300 validation cartons and the
    # same batching schedule. The mask excludes unsampled outcomes from
    # all training losses. Labels behind the mask never affect a gradient.
    if supervision is not None:
        mask = torch.as_tensor(supervision, dtype=torch.bool)
        if (
            tuple(mask.shape) != tuple(a[:split].shape[:2])
            or not mask.any(1).all()
            or len(mask.sum(1).unique()) != 1
        ):
            raise ValueError("Invalid training label mask")
    pack = dict(loc=loc, scale=scale, outputs=OUTPUTS, train=split, valid=len(x) - split, seed=SEED)
    valid = slice(split, None)
    logs = []
    selected = []
    pred = []
    weights = torch.tensor([1.2, 0.65, 0.95, 0.75, 1.35, 1.2, 1.0, 0.55])
    for n in range(count):
        seed = SEED + n
        torch.manual_seed(seed)
        rng = np.random.default_rng(seed)
        net = Dynamics(x.shape[-1])
        opt = torch.optim.AdamW(net.parameters(), lr=0.004, weight_decay=0.004)
        lr = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.00012)
        best = np.inf
        for epoch in range(epochs):
            net.train()
            order = rng.permutation(split)
            for i in range(0, split, 64):
                batch = order[i : i + 64]
                train_a, train_y = a[batch], y[batch]
                if supervision is not None:
                    # Each row carries the same number of observations.
                    # Never feed an excluded label to the training step.
                    if effect_weight:
                        raise ValueError("Use a zero effect weight with a sparse mask")
                    train_a = train_a[mask[batch]].reshape(len(batch), -1, a.size(-1))
                    train_y = train_y[mask[batch]].reshape(len(batch), -1, y.size(-1))
                v = net(x[batch], train_a)
                e = v - train_y
                component = (
                    nn.functional.smooth_l1_loss(v, train_y, beta=0.1, reduction="none")
                    + 0.19 * e.square()
                )
                loss = (component * weights).mean()
                if effect_weight:
                    # Compare neighboring interventions from one release.
                    d = nn.functional.smooth_l1_loss(
                        v[:, 1:] - v[:, :-1],
                        train_y[:, 1:] - train_y[:, :-1],
                        beta=0.12,
                        reduction="none",
                    )
                    loss = loss + effect_weight * (d * weights).mean()
                opt.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(net.parameters(), 1.0)
                opt.step()
            lr.step()
            net.eval()
            with torch.no_grad():
                v = net(x[valid], a[valid])
                mae = np.abs(v.numpy() * SCALES - raw[valid]).mean(axis=(0, 1))
                score = float(np.mean(mae / SCALES * weights.numpy()))
                logs.append([n, epoch + 1, score, *mae])
                if score < best:
                    best = score
                    pick = epoch + 1
                    forecast = v.numpy() * SCALES
                    state = {
                        letter + str(j): getattr(layer, k).detach().numpy().copy()
                        for j, layer in enumerate(net.layers)
                        for letter, k in [("w", "weight"), ("b", "bias")]
                    }
        selected.append(pick)
        pred.append(forecast)
        for k, v in state.items():
            pack.setdefault(k, []).append(v)
        print("Model", n, "best epoch", pick, "loss", round(best, 5), flush=True)
    pack["epochs"] = np.array(selected)
    np.savez_compressed(out, **pack)
    np.savetxt(
        out.with_name(out.stem + "-training.csv"),
        logs,
        delimiter=",",
        comments="",
        header="member,epoch,loss," + ",".join(OUTPUTS),
    )
    pred = np.mean(pred, axis=0)
    mae = np.abs(pred - raw[valid]).mean(axis=(0, 1))
    print("Combined absolute error", np.round(mae, 4))
    model = Forecast(out)
    ref = np.stack([model.condition(X[j])(act[j]) for j in range(split, len(x))])
    mx = np.max(np.abs(ref - pred))
    print("NumPy replay max difference", mx)
    if mx > 1.0e-3:
        raise AssertionError("Prediction replay failed")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--split", type=int, default=SPLIT)
    p.add_argument("--epochs", type=int, default=EPOCHS)
    p.add_argument("--count", type=int, default=ENSEMBLE)
    p.add_argument("--threads", type=int, default=3)
    a = p.parse_args()
    train(a.data, a.out, a.split, a.epochs, a.count, a.threads)
