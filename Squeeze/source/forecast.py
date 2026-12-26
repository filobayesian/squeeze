"""An action-conditioned forward model of the rest of the pick.
Parameters are read-only. Uses neither MuJoCo nor the ground-truth material fields.
"""

import numpy as np
from probe import HOME, OUTPUTS, SCALES

MODEL = HOME / "world.npz"


def basis(delta):
    a = np.asarray(delta).reshape(-1, 1) / 7.0
    return np.concatenate(
        [a, np.abs(a), np.minimum(a + 0.72, 0.0), np.maximum(a - 0.4, 0.0), np.tanh(a * 3.0)],
        axis=1,
    ).astype("float32")


def silu(x):
    return x / (1.0 + np.exp(-np.clip(x, -40.0, 40.0)))


class Forecast:
    def __init__(self, path=MODEL):
        with np.load(path, allow_pickle=False) as d:
            data = dict(d)
        if tuple(data["outputs"]) != OUTPUTS:
            raise ValueError("Unexpected predictor output")
        self.loc = data["loc"]
        self.scale = data["scale"]
        self.layers = []
        for i in range(5):
            self.layers.append((data[f"w{i}"].swapaxes(-2, -1), data[f"b{i}"][:, None, :]))
        self.count = len(self.layers[0][0])

    def condition(self, features):
        return Conditional(
            self, np.clip((features - self.loc) / self.scale, -4.0, 4.0).astype("float32")
        )


class Conditional:
    def __init__(self, model, x):
        self.model = model
        v = x.reshape(1, 1, -1)
        for w, b in model.layers[:2]:
            v = silu(v @ w + b)
        self.hidden = v

    def members(self, delta):
        a = basis(delta)
        h = np.broadcast_to(self.hidden, (self.model.count, len(a), self.hidden.shape[-1]))
        action = np.broadcast_to(a, (self.model.count, *a.shape))
        z = h
        for w, b in self.model.layers[2:-1]:
            z = silu(np.concatenate([z, action], axis=-1) @ w + b)
        w, b = self.model.layers[-1]
        return (z @ w + b) * SCALES

    def __call__(self, delta):
        return self.members(delta).mean(axis=0)
