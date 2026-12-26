"""One causal probe shared by exploration, evaluation and every hypothetical squeeze."""

from functools import lru_cache
from pathlib import Path

import numpy as np
from observer import Observer

HOME = Path(__file__).resolve().parents[1] / "results"
OBS = HOME / "observer.npz"
DELAY = 23
TRIGGER = 0.365
SOFT = 0.155
OUTPUTS = (
    "pinch_N",
    "upward_N",
    "indent_mm",
    "lift_mm",
    "bridge_mm",
    "carry_N",
    "peak_mm",
    "end_y_mm",
)
SCALES = np.array([2.0, 1.0, 0.50, 6.0, 55.0, 2.0, 0.70, 154.0])


@lru_cache(maxsize=3)
def load(path):
    return Observer(path)


def release(cmd, i, turn, finish):
    r = min(1.0, (i - turn + 1) / (finish - turn))
    return cmd + (0.49 - cmd) * r**2 * (3 - 2 * r) + 0.015 * (1 - r)


def step_towards(cmd, new):
    return min(cmd + 0.0007, max(cmd - 0.0007, new))


class Probe:
    def __init__(self, lane, start, model=OBS):
        self.stream = load(model).stream(lane)
        self.norm = start + 0.003
        self.readings = []
        self.states = []
        self.joints = []
        self.halt = -1
        self.pos = start
        self.reason = ""

    def read(self, i, q):
        self.joints.append(q)
        y = self.stream.step(i, q, self.pos)
        self.states.append(self.stream.state)
        self.readings.append(y)
        return y

    def advance(self, i, q):
        self.read(i, q)
        t = i * 0.01
        if self.halt < 0:
            n, w, d, h = np.mean(self.readings[-4:], axis=0)
            if i >= 75 and d > SOFT:
                self.reason = "wall"
            elif i >= 85 and h > TRIGGER and w > 0.35:
                self.reason = "lift"
            elif i >= 215:
                self.reason = "timeout"
            if self.reason:
                self.halt = i
            else:
                self.pos = self.norm - min(
                    0.068, 0.003 + 0.004 * min(1.0, t / 0.38) + 0.036 * max(t - 0.62, 0.0)
                )
        return self.halt >= 0 and i == self.halt + DELAY

    def features(self):
        # The input is built strictly before the first divergent command.
        j = self.halt
        assert j >= 75 and len(self.readings) == j + DELAY + 1
        obs = np.asarray(self.readings)
        pre = np.vstack(
            [
                np.mean(obs[i - 4 : i + 1], axis=0)
                for i in [j - 25, j - 14, j - 7, j, j + 7, j + 14, j + DELAY]
            ]
        )
        joints = np.array(self.joints)
        blocks = np.vstack(
            [
                joints[i - 4 : i + 1, :].mean(0)
                - self.stream.model.ref[self.stream.lane, i - 4 : i + 1].mean(0)
                for i in (j - 8, j, j + 9, j + DELAY)
            ]
        )
        opening = np.array([self.joints[i][-1] for i in [j - 8, j, j + 9, j + DELAY]])
        return np.concatenate(
            [
                self.states[j],
                self.states[-1],
                pre.ravel(),
                blocks.ravel() * 1e3,
                opening * 1e3,
                [self.pos * 1e3, j, self.stream.lane],
            ]
        ).astype("float32")
