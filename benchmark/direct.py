"""A direct force-to-jaw control. At inference it never queries a response curve."""

from pathlib import Path
import numpy as np

MODEL = Path(__file__).parent / "results/direct.npz"


def force_basis(force):
    a = (np.asarray(force, dtype=np.float32) - 2.0) / 2.0
    return np.stack(
        (a, abs(a), np.minimum(a + 0.55, 0.0), np.maximum(a - 0.4, 0.0), np.tanh(3 * a)), axis=-1
    )


def silu(x):
    return x / (1 + np.exp(-np.clip(x, -40.0, 40.0)))


class Direct:
    def __init__(self, path=MODEL):
        with np.load(path, allow_pickle=False) as d:
            self.data = dict(d)

    def __call__(self, summary, goals):
        """One vector of 280 features from the history and positive requested forces."""
        if np.shape(summary) != (280,) or np.ndim(goals) != 1 or not len(goals):
            raise ValueError("Check probe summary and goals")
        if not np.all(np.isfinite(summary)) or not np.all(np.isfinite(goals)) or np.min(goals) <= 0:
            raise ValueError("Expected finite features and positive finite goals")
        m = self.data
        z = np.clip((np.asarray(summary, dtype=np.float32) - m["loc"]) / m["scale"], -4, 4)
        g = force_basis(goals)
        v = np.broadcast_to(z, (m["w0"].shape[0], len(goals), len(z)))
        for i in range(5):
            if i in (2, 3):
                v = np.concatenate([v, np.broadcast_to(g, (*v.shape[:2], 5))], axis=2)
            v = v @ m[f"w{i}"].swapaxes(1, 2) + m[f"b{i}"][:, None]
            if i != 4:
                v = silu(v)
        return v[:, :, 0].mean(axis=0).astype(float) * 5.0
