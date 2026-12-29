"""Learn the unloaded elbow response for the integer-command protocol.

Inspired by FACTR 2's NEXT residual. Inputs are a command history alone.
Two targets measure free-arm current magnitude and tracking error. A loaded
position, error or current cannot leak into the unloaded prediction.
"""

import argparse
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmark"))
from export_web import packed
from free_elbow import HOLDOUT, LENGTH, NTRAIN, ROOT, SEED, free_motion

HISTORY = 36
HIDDEN = 24


def features(cmd):
    # Three commanded joint counts, first differences, 5-tick changes
    # and elbow motion on two longer time scales.
    u = np.asarray(cmd)
    last = np.arange(u.shape[1])

    def delta(n):
        return u - u[:, np.maximum(0, last - n)]

    return np.concatenate(
        [u, delta(1), delta(5), delta(10)[:, :, 1:2], delta(20)[:, :, 1:2]], axis=2
    )


def windows(x):
    return x.unfold(1, HISTORY, 1).transpose(-1, -2)


class EmptyArm(nn.Module):
    def __init__(self):
        super().__init__()
        self.cell = nn.LSTM(11, HIDDEN, batch_first=True)
        self.head = nn.Linear(HIDDEN, 2)

    def forward(self, h):
        return self.head(self.cell(h)[0][:, -1])


def fit(raw, epochs):
    torch.manual_seed(SEED)
    z = features(raw[:, :, :3])
    y0 = np.stack([raw[:, :, 6], raw[:, :, 4] - raw[:, :, 1]], axis=2)
    y0 = np.lib.stride_tricks.sliding_window_view(y0, 10, axis=1).mean(axis=-1)
    xm = z[:NTRAIN].mean(axis=(0, 1))
    xs = z[:NTRAIN].std(axis=(0, 1)).clip(min=0.1)
    ym = y0[:NTRAIN].mean(axis=(0, 1))
    ys = y0[:NTRAIN].std(axis=(0, 1)).clip(min=0.1)
    X = (
        windows(torch.tensor((z - xm) / xs, dtype=torch.float32))[:, 20::2]
        .reshape(-1, HISTORY, 11)
        .contiguous()
    )
    Y = (
        torch.tensor((y0 - ym) / ys, dtype=torch.float32)[:, HISTORY + 20 - 10 :: 2]
        .reshape(-1, 2)
        .contiguous()
    )
    n = NTRAIN * len(X) // (NTRAIN + HOLDOUT)
    net = EmptyArm()
    opt = torch.optim.AdamW(net.parameters(), lr=0.006, weight_decay=0.0001)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.0002)
    for epoch in range(epochs):
        for batch in torch.randperm(n).split(512):
            loss = (net(X[batch]) - Y[batch]).square().mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
        schedule.step()
        if epoch == 0 or epoch + 1 == epochs or (epoch + 1) % 10 == 0:
            with torch.no_grad():
                error = (net(X[n:]) - Y[n:]).numpy() * ys
                print(
                    epoch + 1,
                    "holdout current (10 mA), position error (counts) MAE",
                    abs(error).mean(0),
                    flush=True,
                )
    state = {k: v.detach().numpy() for k, v in net.state_dict().items()}
    return {
        "history": HISTORY,
        "hidden": HIDDEN,
        "xm": xm,
        "xs": xs,
        "ym": ym,
        "ys": ys,
        "input": state["cell.weight_ih_l0"],
        "recurrent": state["cell.weight_hh_l0"],
        "bias": state["cell.bias_ih_l0"] + state["cell.bias_hh_l0"],
        "head": state["head.weight"],
        "intercept": state["head.bias"],
        "training": {"seed": SEED, "seconds": NTRAIN * LENGTH / 100, "epochs": epochs},
        "validation": {"seconds": HOLDOUT * LENGTH / 100, "mae": abs(error).mean(0)},
    }


def restore(model):
    net = EmptyArm()
    s = net.state_dict()
    for name, key in [
        ("cell.weight_ih_l0", "input"),
        ("cell.weight_hh_l0", "recurrent"),
        ("cell.bias_ih_l0", "bias"),
        ("head.weight", "head"),
        ("head.bias", "intercept"),
    ]:
        s[name].copy_(torch.tensor(np.asarray(model[key])))
    s["cell.bias_hh_l0"].zero_()
    net.load_state_dict(s)
    net.eval()
    return net


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--out", type=Path, default=ROOT / "runs/motor")
    p.add_argument("--epochs", type=int, default=60)
    p.add_argument("--reuse", action="store_true")
    args = p.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    file = args.out / "free.npy"
    if not args.reuse:
        np.save(file, free_motion(digital=True))
    packed(args.out / "free.pack", fit(np.load(file, allow_pickle=False), args.epochs))
