"""Fit continuous lower grip limits directly from alternate physical pickups.

Calibration uses no simulator material labels. We supervise absolute transport
and wall limits relative to the probe as well as the load at a light delivery.
"""

import argparse
import hashlib
from pathlib import Path

import numpy as np
import torch
from torch import nn

N = 2400
FIT = 2100
SEED = 5189443
RIGHT = 9.5
LEFT = -8.0
STEPS = 120
HEADS = 6
SCALES = np.array([4.0, 7.0, 1.7, 0.15, 0.65, 6.0, 1.0], dtype=np.float32)
FIELDS = (
    "gentle_delta",
    "dent_delta",
    "force_N",
    "slope_N_mrad",
    "wall_at_gentle_mm",
    "transport_delta",
    "wall_near_end_mm",
)


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def label(values, onset):
    # The matrix contains only actions and physical outcomes collected at calibration.
    # An unstable slip can itself crush the carton early. The final wall bracket
    # follows the last successful closure, ignoring earlier impacts.
    values = np.asarray(values)
    u, f, z, ok = values[values[:, 0].argsort()].T
    assert u[-1] >= RIGHT - 1e-8 or ok.any() or (z >= 1).any()
    success = ok > 0
    observed = bool(success.any())
    if observed:
        assert (z[success] < 1).all()
        first = np.flatnonzero(success)[0]
        last = np.flatnonzero(success)[-1]
        lower = u[first]
        load = f[first]
        wall = z[first]
        close = success & (u >= lower + 0.5) & (u <= lower + 4)
        if not close.any():
            close = success & (u >= lower + 0.2)
        candidates = np.where(close)[0]
        if len(candidates):
            delta = u[candidates] - lower
            slope = np.clip(np.dot(delta, f[candidates] - load) / np.dot(delta, delta), 0, 0.40)
        else:
            slope = 0.0
        anchor = u[last]
    else:
        lower = load = wall = slope = 0.0
        anchor = LEFT - 1.0
    risk = np.flatnonzero((z >= 1.0) & (u >= anchor))
    if len(risk):
        b = risk[0]
        a = b - 1
        limit = u[b] if a < 0 or z[a] >= 1 else u[a] + (1.0 - z[a]) / (z[b] - z[a]) * (u[b] - u[a])
    else:
        limit = RIGHT
    upper = float(np.clip(limit, LEFT, RIGHT))
    lower = float(np.clip(lower, LEFT, RIGHT))
    y = np.array([lower, upper, load, slope, wall, onset[0], min(2.0, float(z[-1]))])
    use = np.array(
        [observed, True, observed, observed and len(candidates) > 0, observed, True, True],
        dtype=bool,
    )
    return y, use


def prepare(folder):
    with np.load(folder / "band-input.npz", allow_pickle=False) as d:
        raw = d["x"]
    with np.load(folder / "stroke-input.npz", allow_pickle=False) as d:
        assert str(d["source"]) == sha(folder / "band-input.npz")
        assert int(d["train"]) == FIT
        stops = d["offset"]
        raw_actions = d["delta"]
        initial = np.stack(
            [raw_actions, d["y"][:, :, 5], d["y"][:, :, 6], (d["outcome"] == "intact")], axis=-1
        )
    with np.load(folder / "edge-input.npz", allow_pickle=False) as d:
        # File digests are validated in fit.py. A rebuilt collection has
        # different provenance tags while preserving the same arrays.
        if tuple(d["fields"]) != (
            "index",
            "closure_mrad",
            "carry_N",
            "wall_mm",
            "placed",
            "intact",
        ):
            raise ValueError("Unexpected edge data columns")
        assert int(d["train"]) == FIT
        records = d["records"]
        onset = d["labels"]
    assert raw.shape == (N, 280) and onset.shape == (N, 7)
    assert np.array_equal(np.unique(records[:, 0]), np.arange(N))
    assert np.all(np.diff(records[:, 0]) >= 0)
    by_case = np.split(records, np.flatnonzero(np.diff(records[:, 0])) + 1)
    samples = []
    for i, extra in enumerate(by_case):
        v = extra[:, [1, 2, 3, 5]].copy()
        v[:, 0] -= stops[i]
        samples.append(label(np.vstack([initial[i], v]), onset[i]))
    y, use = map(np.stack, zip(*samples, strict=True))
    assert np.isfinite(y).all()
    return raw, y, use


class Network(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.ModuleList(
            [nn.Linear(280, 112), nn.Linear(112, 64), nn.Linear(64, 40), nn.Linear(40, len(FIELDS))]
        )
        self.drop = nn.Dropout(0.065)

    def forward(self, x):
        for layer in self.layers[:-1]:
            x = nn.functional.silu(layer(x))
            x = self.drop(x)
        return self.layers[-1](x)


def train(folder, threads):
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    raw, labels, mask = prepare(folder)
    loc = raw[:FIT].mean(0)
    scale = raw[:FIT].std(0).clip(min=0.06)
    norm = np.clip((raw - loc) / scale, -4.0, 4.0).astype("float32")
    x = torch.from_numpy(norm)
    y = torch.from_numpy((labels / SCALES).astype("float32"))
    weights = torch.tensor([2.0, 0.8, 1.35, 0.56, 0.45, 0.60, 0.25])
    use = torch.from_numpy(mask.astype("float32")) * weights[None, :]
    valid = slice(FIT, None)
    pack = dict(
        loc=loc, scale=scale, fields=FIELDS, units=SCALES, train=FIT, valid=N - FIT, seed=SEED
    )
    preds = []
    log = []
    epochs = []
    for member in range(HEADS):
        torch.manual_seed(member + SEED)
        rng = np.random.default_rng(member + SEED)
        net = Network()
        opt = torch.optim.AdamW(net.parameters(), lr=0.003, weight_decay=0.004)
        schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, STEPS, eta_min=0.00008)
        best = np.inf
        for epoch in range(STEPS):
            net.train()
            order = rng.permutation(FIT)
            for i in range(0, FIT, 64):
                part = order[i : i + 64]
                v = net(x[part])
                diff = nn.functional.smooth_l1_loss(v, y[part], beta=0.13, reduction="none")
                loss = ((diff + 0.10 * (v - y[part]).square()) * use[part]).mean()
                opt.zero_grad(set_to_none=True)
                loss.backward()
                nn.utils.clip_grad_norm_(net.parameters(), 1.0)
                opt.step()
            schedule.step()
            net.eval()
            with torch.no_grad():
                estimate = net(x[valid])
                mae = (torch.abs(estimate - y[valid]) * use[valid]).mean(0)
                score = float(mae.sum())
                log.append([member, epoch + 1, score, *mae.tolist()])
                if score < best:
                    best = score
                    pick = epoch + 1
                    pred = estimate.numpy().copy()
                    selected = {
                        k + str(j): getattr(layer, name).detach().numpy().copy()
                        for j, layer in enumerate(net.layers)
                        for k, name in [("w", "weight"), ("b", "bias")]
                    }
        epochs.append(pick)
        for key, z in selected.items():
            pack.setdefault(key, []).append(z)
        print("Regressor", member, "epoch", pick, "score", round(best, 5), flush=True)
        preds.append(pred)
    out = folder / "gentle.npz"
    np.savez_compressed(out, **pack, epochs=epochs)
    np.savetxt(
        folder / "gentle-training.csv",
        log,
        delimiter=",",
        comments="",
        header="member,epoch,score," + ",".join(FIELDS),
    )
    np.savez_compressed(
        folder / "gentle-labels.npz",
        labels=labels,
        mask=mask,
        fields=FIELDS,
        source=sha(folder / "edge-input.npz"),
        train=FIT,
    )
    from gentle import Boundaries

    observed = np.array([Boundaries.from_weights(pack, x) for x in raw[valid]])
    forecast = np.stack(preds, axis=1) * SCALES
    assert abs(forecast - observed).max() < 2e-4
    error = abs(observed.mean(1) - labels[valid])
    print(
        "Validation MAE",
        (np.sum(error * mask[valid], axis=0) / mask[valid].sum(0)).round(5),
        flush=True,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()
    train(a.out, a.threads)
