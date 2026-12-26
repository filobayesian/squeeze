"""Offline training only. Live control runs the frozen weights using NumPy."""

import argparse
from pathlib import Path

import numpy as np
import torch
from observer import OUTPUTS, SCALES, TICK, Observer, features
from torch import nn

SEED = 386401
SPLIT = 2800
EPOCHS = 32
BATCH = 96
HID = 48


class Net(nn.Module):
    def __init__(self, n, hidden=HID):
        super().__init__()
        self.gru = nn.GRU(n, hidden, batch_first=True)
        self.head = nn.Sequential(nn.Linear(hidden, 32), nn.Tanh(), nn.Linear(32, len(OUTPUTS)))

    def forward(self, x):
        v, _ = self.gru(x)
        return self.head(v)


def train(path, out, epochs=EPOCHS, hidden=HID, threads=3, seed=SEED, noise=0.0):
    torch.manual_seed(seed)
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    rng = np.random.default_rng(seed)
    with np.load(path, allow_pickle=False) as d:
        raw = d["data"].astype(float)
        cases = d["cases"]
        ref = d["ref"]
    n, m, _ = raw.shape
    lane = cases[:, 6].astype(int)
    idx = np.broadcast_to(np.arange(m), (n, m))

    def make_inputs(seq, jitter=0.0):
        q = raw[seq, :, :6]
        if jitter:
            q = q + rng.normal(0, jitter * TICK, size=q.shape)
        q = np.rint(q / TICK) * TICK
        return features(q, raw[seq, :, 6], ref[lane[seq], :m], idx[seq])

    X = torch.from_numpy(make_inputs(slice(None)))
    y = np.clip(raw[:, :, 7:11], [-1.0, -1.0, -0.1, -0.5], [9.0, 2.5, 1.8, 7.0])
    y = torch.from_numpy((y / SCALES).astype("float32"))
    weights = torch.tensor([1.0, 1.4, 0.65, 0.6])
    net = Net(X.shape[2], hidden)
    opt = torch.optim.AdamW(net.parameters(), lr=0.004, weight_decay=0.0003)
    lr = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.0002)
    mask = np.minimum.accumulate((raw[:, :, 9] < 1.4) & (raw[:, :, 10] < 6.5), axis=1).astype(
        np.float32
    )
    mask[:, :32] = 0.0
    m0 = torch.from_numpy(0.07 + 0.93 * mask)
    best = np.inf
    valid = slice(SPLIT, None)
    log = []
    for epoch in range(epochs):
        net.train()
        order = rng.permutation(SPLIT)
        for j in range(0, len(order), BATCH):
            rows = order[j : j + BATCH]
            x = (
                X[rows]
                if (noise == 0.0 or rng.random() < 0.30)
                else torch.from_numpy(make_inputs(rows, rng.uniform(0.0, noise)))
            )
            pred = net(x)
            losses = torch.nn.functional.smooth_l1_loss(pred, y[rows], beta=0.065, reduction="none")
            loss = (losses * weights * m0[rows, :, None]).mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
            opt.step()
        lr.step()
        net.eval()
        with torch.no_grad():
            v = net(X[valid])
            err = np.abs((v - y[valid]).numpy()) * SCALES
            stats = (err * mask[valid, :, None]).sum((0, 1)) / mask[valid].sum()
            objective = float((stats / SCALES * weights.numpy()).mean())
            log.append([epoch + 1, objective, *stats])
            print(epoch + 1, round(objective, 5), np.round(stats, 4), flush=True)
            if objective < best:
                best = objective
                payload = {k: v.detach().numpy().copy() for k, v in net.state_dict().items()}
                payload.update(
                    ref=ref,
                    outputs=OUTPUTS,
                    epoch=epoch + 1,
                    seed=seed,
                    train=SPLIT,
                    valid=n - SPLIT,
                )
                np.savez_compressed(out, **payload)
    np.savetxt(
        out.with_suffix(".csv"),
        log,
        delimiter=",",
        header="epoch,loss," + ",".join(OUTPUTS),
        comments="",
    )
    net.load_state_dict({k: torch.from_numpy(payload[k]) for k in net.state_dict()})
    net.eval()
    with torch.no_grad():
        test = net(X[valid][:2]).numpy() * SCALES
    loaded = Observer(out)
    mx = 0.0
    for j in (0, 1):
        row = SPLIT + j
        stream = loaded.stream(lane[row])
        z = np.array(
            [
                stream.step(i, np.rint(raw[row, i, :6] / TICK) * TICK, raw[row, i, 6])
                for i in range(m)
            ]
        )
        mx = max(mx, float(np.max(np.abs(test[j] - z))))
    if mx > 5e-4:
        raise RuntimeError(f"GRU replay difference {mx}")
    print("Selected", payload["epoch"], "max difference", mx)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--threads", type=int, default=3)
    p.add_argument("--epochs", type=int, default=EPOCHS)
    p.add_argument("--hidden", type=int, default=HID)
    p.add_argument("--noise", type=float, default=0.0)
    a = p.parse_args()
    train(a.data, a.out, a.epochs, a.hidden, a.threads, noise=a.noise)
