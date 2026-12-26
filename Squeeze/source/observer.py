"""Causal estimator. Public arguments are a time index, arm encoders and the last jaw target."""

import numpy as np

TICK = np.pi * 2 / 4096.0
OUTPUTS = ("pinch_N", "lift_N", "wall_mm", "height_mm")
SCALES = np.array([2.0, 1.0, 0.50, 3.0])


def features(q, u, ref, i):
    # ref contains only free-space motion, computed with both pad contacts disabled.
    # Joint variation is expressed relative to that trajectory, in ticks.
    arm = np.clip((q[..., :5] - ref[..., :5]) / TICK, -8.0, 8.0)
    jaw = q[..., 5]
    return np.concatenate(
        [
            arm / 2.0,
            np.stack(
                [
                    (jaw - u) * 100.0,
                    jaw * 32.0,
                    u * 32.0,
                    ref[..., 0] * 3.0 - 1.25,
                    ref[..., 2],
                    (ref[..., 1] * 1000 + 100.0) / 60.0,
                    i * 0.005,
                    np.sin(0.055 * i),
                    np.cos(0.055 * i),
                ],
                axis=-1,
            ),
        ],
        axis=-1,
    ).astype(np.float32)


class Observer:
    def __init__(self, path):
        with np.load(path, allow_pickle=False) as data:
            self.data = dict(data)
        self.ref = self.data["ref"]
        self.w = self.data["gru.weight_ih_l0"]
        self.b = self.data["gru.bias_ih_l0"]
        self.r = self.data["gru.weight_hh_l0"]
        self.d = self.data["gru.bias_hh_l0"]
        self.w1 = self.data["head.0.weight"]
        self.b1 = self.data["head.0.bias"]
        self.w2 = self.data["head.2.weight"]
        self.b2 = self.data["head.2.bias"]
        self.size = self.r.shape[1]

    def stream(self, lane):
        return Stream(self, lane)


class Stream:
    def __init__(self, observer, lane):
        self.model = observer
        self.lane = lane
        self.state = np.zeros(observer.size, np.float32)

    def step(self, i, joints, command):
        m = self.model
        p = m.size
        x = features(joints, np.asarray(command), m.ref[self.lane, i], np.asarray(i))
        a = m.w @ x + m.b
        b = m.r @ self.state + m.d
        z = 1.0 / (1.0 + np.exp(-(a[: 2 * p] + b[: 2 * p])))
        h = np.tanh(a[2 * p :] + z[:p] * b[2 * p :])
        self.state = h + z[p:] * (self.state - h)
        return (m.w2 @ np.tanh(m.w1 @ self.state + m.b1) + m.b2) * SCALES
