"""Learn motor torque for a contact-free SO-101 near the weighing motion.

This implements the free-motion regression part of FACTR 2 (NEXT), adapted
to the elbow in the MuJoCo export. A 100 Hz packet contains shoulder, elbow
and wrist pitch positions and velocities, velocity changes over the last
tick, and the measured elbow motor torque averaged over that tick. Only the
first nine numbers and two functions of elbow velocity enter the LSTM.
We omit position tracking error because the ideal servo would turn that
error and the velocity into the measured torque algebraically.
"""

import argparse
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco as mj
import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "benchmark"))
from export_web import packed
from folding import model_xml
from plant import XML
from regrasp import Regrasp

SEED = 791017
HISTORY = 10
HIDDEN = 24
NTRAIN = 150
HOLDOUT = 25
LENGTH = 400


def free_motion(*, digital=False):
    tree = model_xml()
    tree.find("compiler").set("assetdir", str(XML.parent / "assets"))
    world = tree.find("worldbody")
    world.remove(world.find("flexcomp"))
    # No contacts, including table and parked prop. Joint friction stays on.
    world.remove(world.find('.//body[@name="procedural__fg_rigid__0"]'))
    ET.SubElement(tree.find("option"), "flag", contact="disable")
    m = mj.MjModel.from_xml_string(ET.tostring(tree.getroot(), encoding="unicode"))
    d = mj.MjData(m)
    rng = np.random.default_rng(SEED)
    center = Regrasp().world.libraries[0].carry[116 * 5, :6]
    data = np.empty((NTRAIN + HOLDOUT, LENGTH, 10))
    for block in data:
        mj.mj_resetData(m, d)
        pos = center.copy()
        pos[1:4] += rng.uniform([-0.024, -0.022, -0.032], [0.034, 0.035, 0.032])
        pos[5] = rng.uniform(0.005, 0.05)
        height = rng.uniform(-0.17, 1.22)
        direction = rng.choice([-1, 1]) * rng.uniform(0.0, 1.25)
        frequency = rng.uniform(1.7, 3.3)
        phase = rng.uniform(0, 2 * np.pi)
        amplitude = rng.uniform(0.003, 0.010)
        motion = np.array([0, 0.061, 0.101, -0.162, 0, 0])
        t = np.arange(-40, LENGTH) / 100
        h = height + direction * np.clip(t / 4, 0, 1)
        h = np.clip(h, 0, 1)
        commands = pos + np.outer(h * h * (3 - 2 * h), motion)
        commands[:, 2] += amplitude * np.sin(2 * np.pi * frequency * t + phase)
        d.qpos[:6] = commands[0]
        for k, cmd in enumerate(commands, -40):
            d.ctrl[:] = np.floor(cmd / (np.pi / 2048) + 0.5) * (np.pi / 2048) if digital else cmd
            v = d.qvel[1:4].copy()
            effort = 0.0
            for _ in range(10):
                mj.mj_step(m, d)
                effort += d.actuator_force[2] * 100.0
            if k >= 0:
                if digital:
                    # Commanded and reported encoder counts, then unsigned
                    # current in 10 mA bins on the final solver substep.
                    block[k] = 0
                    block[k,:3] = np.floor(d.ctrl[1:4] * (2048 / np.pi) + .5)
                    block[k,3:6] = np.floor(d.qpos[1:4] * (2048 / np.pi) + .5)
                    block[k,6] = np.floor(abs(d.actuator_force[2]) / .010 + .5)
                    continue
                block[k, :3] = d.qpos[1:4]
                block[k, 3:6] = d.qvel[1:4]
                block[k, 6:9] = d.qvel[1:4] - v
                block[k, 9] = effort
        if d.ncon or d.warning.number.any() or not np.isfinite(block).all():
            raise RuntimeError("Invalid unloaded movement")
    return data


class FreeTorque(nn.Module):
    def __init__(self):
        super().__init__()
        self.cell = nn.LSTM(11, HIDDEN, batch_first=True)
        self.head = nn.Linear(HIDDEN, 1)

    def forward(self, x):
        return self.head(self.cell(x)[0][:, -1]).squeeze(-1)


def fit(data, epochs=80):
    torch.manual_seed(SEED)
    # Resolve very low speeds at reversals, where static friction dominates.
    end = data[:, :, 4]
    begin = end - data[:, :, 7]
    data = np.concatenate(
        (
            data[:, :, :9],
            np.tanh(np.stack([begin, end], axis=-1) * 2000),
            data[:, :, 9:],
        ),
        axis=2,
    )
    center = data[:NTRAIN].mean(axis=(0, 1))
    scale = data[:NTRAIN].std(axis=(0, 1)).clip(min=1e-5)
    v = torch.tensor((data - center) / scale, dtype=torch.float32)
    X = (
        v[:, :, :11]
        .unfold(1, HISTORY, 1)
        .transpose(-1, -2)
        .reshape(-1, HISTORY, 11)
        .contiguous()
    )
    Y = v[:, HISTORY - 1 :, 11].reshape(-1)
    n = NTRAIN * (LENGTH + 1 - HISTORY)
    net = FreeTorque()
    opt = torch.optim.AdamW(net.parameters(), lr=0.005, weight_decay=0.0001)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.0002)
    for epoch in range(epochs):
        for idx in torch.randperm(n).split(512):
            out = net(X[idx])
            loss = (out - Y[idx]).square().mean()
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
        schedule.step()
        if (epoch + 1) % 10 == 0 or epoch == 0 or epoch == epochs - 1:
            with torch.no_grad():
                error = (net(X[n:]) - Y[n:]).numpy() * scale[11]
                errs = error.reshape(HOLDOUT, -1)
                smooth = np.array(
                    [np.convolve(row, np.ones(20) / 20, "valid") for row in errs]
                )
                print(
                    epoch + 1,
                    "validation MAE / 200 ms MAE in mN m",
                    np.abs(error).mean(),
                    np.abs(smooth).mean(),
                    flush=True,
                )
    state = net.state_dict()
    return {
        "history": HISTORY,
        "hidden": HIDDEN,
        "mean": center,
        "scale": scale,
        "input": state["cell.weight_ih_l0"].numpy(),
        "recurrent": state["cell.weight_hh_l0"].numpy(),
        "bias": (state["cell.bias_ih_l0"] + state["cell.bias_hh_l0"]).numpy(),
        "head": state["head.weight"][0].numpy(),
        "intercept": float(state["head.bias"][0]),
        "training": {"seed": SEED, "seconds": NTRAIN * LENGTH / 100, "epochs": epochs},
        "validation": {
            "seconds": HOLDOUT * LENGTH / 100,
            "mae_mNm": float(abs(error).mean()),
            "mean200_mae_mNm": float(abs(smooth).mean()),
        },
    }


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__)
    a.add_argument("--out", type=Path, default=ROOT / "runs/lift")
    a.add_argument("--epochs", type=int, default=80)
    a.add_argument("--threads", type=int, default=3)
    a.add_argument("--reuse", action="store_true")
    args = a.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    torch.set_num_threads(args.threads)
    torch.use_deterministic_algorithms(True)
    file = args.out / "free.npy"
    if not args.reuse:
        np.save(file, free_motion())
    raw = np.load(file, allow_pickle=False)
    packed(args.out / "elbow.pack", fit(raw, args.epochs))
