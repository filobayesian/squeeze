"""Learn material cues from sensor histories, then action consequences from
restored-world simulations. Hold out entire trajectories and originating states.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from export_web import packed
from lift import network, unpack

SEED = 908118


def fit(x, y, train, *, hidden=32, epochs=80, batch=512):
    xm = x[train].mean(axis=0)
    xs = x[train].std(axis=0).clip(min=1e-5)
    ym = y[train].mean(axis=0)
    ys = y[train].std(axis=0).clip(min=1e-5)
    a = torch.tensor(np.clip((x - xm) / xs, -5, 5), dtype=torch.float32)
    b = torch.tensor((y - ym) / ys, dtype=torch.float32)
    net = nn.Sequential(
        nn.Linear(x.shape[1], hidden),
        nn.Tanh(),
        nn.Linear(hidden, hidden),
        nn.Tanh(),
        nn.Linear(hidden, y.shape[1]),
    )
    opt = torch.optim.AdamW(net.parameters(), lr=0.004, weight_decay=0.0005)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.00017)
    ids = torch.from_numpy(np.flatnonzero(train))
    for _ in range(epochs):
        for idx in ids[torch.randperm(len(ids))].split(batch):
            diff = net(a[idx]) - b[idx]
            loss = torch.mean(diff**2)
            opt.zero_grad()
            loss.backward()
            opt.step()
        sched.step()
    with torch.no_grad():
        pred = net(a).numpy() * ys + ym
        layers = [
            {"w": layer.weight.numpy(), "b": layer.bias.numpy()}
            for layer in net
            if isinstance(layer, nn.Linear)
        ]
    metrics = {
        "train": int(train.sum()),
        "test": int((~train).sum()),
        "test_mae": abs(y - pred)[~train].mean(0),
    }
    print("Network", metrics, flush=True)
    return {
        "xm": xm,
        "xs": xs,
        "ym": ym,
        "ys": ys,
        "layers": layers,
        "metrics": metrics,
    }, pred


def obs(h, free):
    """Causal input from the last 24 control samples and the elbow observer.
    Measurements at a fixed phase of the gripper's alternating motor bias.
    """
    packet = h[:, 13:]
    f = free(packet)
    t = packet[-len(f) :]
    vel = t[:, 4]
    prior = vel - t[:, 7]
    accepted = (abs(vel) > 0.003) & (abs(prior) > 0.003) & (prior * vel > 0)
    residual = np.full(len(h), np.nan)
    residual[-len(f) :] = np.where(accepted, f - t[:, 9], np.nan)
    ticks = np.arange(35, len(h), 6)
    load = np.nanmedian(residual[ticks[:, None] - np.arange(20)], axis=1)
    # A simulated marker tracker reports vertical separation relative to
    # the pads at 50 Hz, rounded to the nearest 0.02 mm.
    marker = np.repeat(np.floor(h[::2, 8] * 50 + 0.5) / 50, 2)[: len(h)]

    def avg(x, offset=0):
        return x[ticks[:, None] - offset - np.arange(6)].mean(axis=1)

    jaw = avg(h[:, 5])
    goal = avg(h[:, 4])
    motion = avg(marker)
    d1 = motion - avg(marker, 6)
    d2 = motion - avg(marker, 18)
    features = np.column_stack(
        [
            load,
            jaw,
            goal,
            avg(h[:, 6]),
            avg(h[:, 7]),
            jaw - avg(h[:, 5], 12),
            goal - avg(h[:, 4], 12),
            motion,
            d1,
            d2,
        ]
    )
    truth = np.column_stack([h[ticks, 1:4], avg(h[:, 9])])
    return features, truth


def calibration(dest, elbow, files):
    groups = []
    free = network(elbow)
    for name in files:
        with np.load(dest / name, allow_pickle=False) as d:
            h, edges = d["history"], np.cumsum(d["lengths"])
        for i, row in enumerate(np.split(h, edges[:-1])):
            if len(row) < 40:
                continue
            val, truth = obs(row, free)
            groups.append((val, truth, np.full(len(val), i % 6 != 0)))
    x, y, tr = (np.concatenate(values) for values in zip(*groups, strict=True))
    valid = (x[:, 7] < 15) & np.isfinite(x).all(axis=1) & (x[:, 0] > 60)
    x, y, tr = x[valid], y[valid], tr[valid]
    # The median is delayed by about a tenth of a second. Deliberately use
    # a one-dimensional calibration so that the mass estimate must use NEXT.
    coeff = np.polyfit(x[tr, 0], y[tr, 0], 1)
    mass_error = np.abs(y[~tr, 0] - np.polyval(coeff, x[~tr, 0])).mean()
    print("Load conversion", coeff, "held-out grams MAE", mass_error, flush=True)
    wall, _q = fit(x[:, :8], y[:, [2, 3]], tr, epochs=90)
    # Friction is poorly observable when the carton is sticking. Only fit
    # and query this regressor on measurable downward drift.
    moving = (x[:, 9] > 0.046) & (x[:, 9] < 2.5)
    print("Slip observations", moving.sum(), flush=True)
    traction, _mu = fit(
        x[moving], y[moving, 1:2], tr[moving], hidden=24, epochs=128, batch=128
    )
    return {
        "scale": coeff,
        "mass_mae_g": float(mass_error),
        "wall": wall,
        "traction": traction,
    }


def branches(dest):
    with np.load(dest / "interventions.npz", allow_pickle=False) as d:
        y = d["outcomes"]
        stops = d["history"][np.cumsum(d["lengths"]) - 1]
        actions = d["actions"]
    m, mu, b, prev = np.repeat(stops[:, 1:5], len(actions), axis=0).T
    a = np.tile(actions, len(y))
    # Normalize support demand by the nominal symmetric Coulomb load. The
    # actual targets come from the simulated contact and actuator dynamics.
    demand = 0.004905 * m / mu
    x = np.column_stack([demand, mu, b, prev, a, demand - a, a - b, prev - a])
    slip, set_mm, peak, lost, mean = y.reshape(-1, 5).T
    target = np.column_stack(
        [np.log1p(20 * slip), np.log1p(100 * set_mm), peak, lost, mean]
    )
    train = np.repeat(np.arange(len(y)) % 6 != 0, len(actions))
    model, p = fit(x, target, train, epochs=180, hidden=40, batch=256)

    def report(s, w, loss):
        return (s <= 1.8) & (w <= 0.015) & (loss < 0.18)

    ok = report(slip, set_mm, lost)
    predicted = report(np.expm1(p[:, 0]) / 20, np.expm1(p[:, 1]) / 100, p[:, 3])
    heldout = ~train
    stats = {
        "origin_states": len(y),
        "branches": len(y) * len(actions),
        "held_out": int(heldout.sum()),
        "correct": int((ok == predicted)[heldout].sum()),
        "false_safe": int((predicted & ~ok & heldout).sum()),
        "predicted_safe": int((predicted & heldout).sum()),
        "false_unsafe": int((~predicted & ok & heldout).sum()),
    }
    print(stats, flush=True)
    return model, stats


def main(dest):
    torch.manual_seed(SEED)
    torch.use_deterministic_algorithms(True)
    torch.set_num_threads(1)
    plan = unpack(dest / "base.pack")
    elbow = unpack()["elbow"]
    plan["observer"] = calibration(
        dest, elbow, ["observations.npz", "interventions.npz"]
    )
    plan["response"], plan["validation"] = branches(dest)
    packed(dest / "adapt.pack", plan)


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("--out", type=Path, default=ROOT / "runs/adapt")
    main(a.parse_args().out)
