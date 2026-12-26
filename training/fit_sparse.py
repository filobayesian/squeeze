"""Learn missing counts from the original calibration probes, without contact labels."""

import argparse
import sys
from pathlib import Path
import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from sparse import LAGS, TICK, causal_features, release_features


def fit_one(x, y, valid, kind, epochs, batch):
    x, y = x.astype(np.float32), y.astype(np.float32)
    center = x[~valid].mean(0)
    scale = x[~valid].std(0).clip(min=0.06)
    z = torch.from_numpy(np.clip((x - center) / scale, -5.0, 5.0))
    target = torch.from_numpy(y)
    train = torch.from_numpy(np.flatnonzero(~valid))
    val = torch.from_numpy(np.flatnonzero(valid))
    net = nn.Sequential(
        nn.Linear(z.size(1), 72), nn.SiLU(), nn.Linear(72, 64), nn.SiLU(), nn.Linear(64, y.shape[1])
    )
    opt = torch.optim.AdamW(net.parameters(), lr=0.004)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=0.0001)
    best = float("inf")
    state = None
    for epoch in range(epochs):
        order = train[torch.randperm(len(train))]
        for idx in order.split(batch):
            output = net(z[idx])
            loss = (output - target[idx]).square().mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
        schedule.step()
        with torch.no_grad():
            gap = (net(z[val]) - target[val]).square().mean().item()
            if gap < best:
                best = gap
                state = {kind + "loc": center, kind + "scale": scale, kind + "epoch": epoch + 1}
                for i, layer in enumerate(net[::2]):
                    state[kind + "w" + str(i)] = layer.weight.detach().numpy().copy()
                    state[kind + "b" + str(i)] = layer.bias.detach().numpy().copy()
        if (epoch + 1) % 10 == 0:
            print(kind, epoch + 1, "validation RMSE (counts)", round(gap**0.5, 5), flush=True)
    print(kind, "best epoch", state[kind + "epoch"], "RMSE", round(best**0.5, 6), flush=True)
    return state


def fit(out, threads=2):
    if out.exists():
        raise FileExistsError("Choose a new weights path")
    torch.manual_seed(220312)
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    with np.load(ROOT / "training/data/band-input.npz", allow_pickle=False) as d:
        ticks = d["ticks"].astype(int)
        x = d["x"]
        cut = int(d["train"])
    with np.load(ROOT / "Squeeze/results/band-observer.npz", allow_pickle=False) as d:
        ref = d["ref"]
    lane = x[:, 202].astype(int)
    end = x[:, 201].astype(int) + 23
    delay = x[:, -1].astype(int)
    command = x[:, 200] / (1000 * TICK)
    # Forecast one and two steps ahead on each early calibration history.
    obj, t = np.nonzero(np.arange(end.max() + 1)[None, :] + 2 <= end[:, None])
    history = ticks[obj[:, None], np.maximum(0, t[:, None] - LAGS)]
    feats = causal_features(history, ref, t, lane[obj])
    target = ticks[obj[:, None], t[:, None] + [1, 2]] - ticks[obj, t, None, :]
    weights = fit_one(feats, target.reshape(len(t), 12), obj >= cut, "arm", 45, 2048)
    # The second network only sees samples available by the end of the log.
    ids = np.tile(np.arange(len(ticks)), 3)
    phases = np.repeat(np.arange(3), len(ticks))
    q = ticks[ids]
    feat, linear, missing = release_features(q, end[ids], delay[ids], command[ids], phases)
    y = ticks[ids[:, None], (end + delay)[ids, None] + np.arange(1, 33), 5]
    weights.update(fit_one(feat, (y - linear) * missing, ids >= cut, "jaw", 100, 256))
    out.parent.mkdir(exist_ok=True, parents=True)
    np.savez_compressed(out, **weights)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=Path("runs/restore.npz"))
    p.add_argument("--threads", type=int, default=2)
    a = p.parse_args()
    fit(a.out, a.threads)
