"""Reconstruct missing encoder counts without reading unsampled joint states."""

from pathlib import Path
import numpy as np

LAGS = np.arange(0, 22, 3)
TICK = 2 * np.pi / 4096
HERE = Path(__file__).resolve().parent


def causal_features(q, ref, t, lane):
    """Inputs at t, t-3, ..., t-21 and the known, unloaded path.

    The first reading at t=0 is retained for every phase. Positive sample
    times follow the phase grid. No future measured angle enters this call.
    """
    idx = np.maximum(0, t[..., None] - LAGS)
    x = q[..., 0:5] - ref[lane[..., None], idx, :5] / TICK
    history = np.concatenate((x, q[..., 5:6]), axis=-1).reshape(*t.shape, -1)
    now = ref[lane, t, :5] / TICK
    motion = ref[lane, t + 2, :5] / TICK - now
    return np.concatenate([history, now, motion, t[..., None], lane[..., None]], axis=-1)


def release_features(q, j, delay, command, phase):
    """Use only the received counts, after completing the 2.8 s log.

    Opening is aligned to the controller's recorded stop and release times.
    Return the observations, linear reconstruction and missing-entry mask.
    """
    batch = np.arange(len(q))[:, None]
    k = j + delay
    # The final scheduled reading is always at least index 277.
    t = np.minimum(277, k[:, None] + np.arange(1, 33))
    earlier = t - (t - phase[:, None]) % 3
    later = np.minimum(earlier + 3, 279 - (279 - phase[:, None]) % 3)
    end = q[batch, later, 5]
    start = q[batch, earlier, 5]
    linear = start + (end - start) * (t - earlier) / 3
    polarity = (k - phase) % 3
    sensor = np.concatenate(
        [
            linear - command[:, None],
            np.eye(3)[polarity],
            j[:, None],
            delay[:, None],
            command[:, None],
        ],
        axis=1,
    )
    return sensor, linear, (t != earlier)


class Restore:
    def __init__(self, path=HERE / "results/restore.npz"):
        with np.load(path, allow_pickle=False) as d:
            self.data = dict(d)

    def predict(self, x, kind):
        w = self.data
        v = np.clip((x.astype(np.float32) - w[kind + "loc"]) / w[kind + "scale"], -5.0, 5.0)
        for i in range(3):
            v = v @ w[kind + "w" + str(i)].T + w[kind + "b" + str(i)]
            if i < 2:
                v = v / (1 + np.exp(-np.clip(v, -40.0, 40.0)))
        return v


class Sampled:
    """Hold only a bounded history of actual packets. Predict two missing ticks."""

    def __init__(self, phase, reference, lane, model):
        self.ref, self.phase, self.lane, self.model = reference, phase, lane, model
        self.q = np.zeros((len(reference[lane]), 6), dtype=np.int16)
        self.count = 0

    def receives(self, i):
        return i == 0 or i % 3 == self.phase

    def read(self, i, packet):
        if self.receives(i):
            if packet is None:
                raise ValueError("Missing scheduled sample")
            self.count += int(i < 280)
            self.q[i] = np.rint(packet / TICK)
            self.prev = i
            self.predicted = None
            return packet
        if packet is not None:
            raise ValueError("Received a skipped tick")
        if self.predicted is None:
            t = np.array([self.prev])
            lane = np.array([self.lane])
            history = self.q[np.maximum(0, t[:, None] - LAGS)]
            x = causal_features(history, self.ref, t, lane)
            self.predicted = np.rint(self.model.predict(x, "arm").reshape(2, 6))
        return (self.q[self.prev] + self.predicted[i - self.prev - 1]) * TICK


def complete(ticks, j, delay, cmd, phase, model=None):
    """Keep the original probe's observations through decision time j.

    Between j and the final inference, all needed samples have arrived.
    The controller has already stopped closing, so the interpolation cannot
    change the causal probe. The gripper command is known to the controller.
    """
    q = ticks.copy()
    t = np.arange(len(q))
    keep = np.union1d([0], t[phase::3])
    for c in range(6):
        q[j + 1 :, c] = np.rint(np.interp(t[j + 1 :], keep, ticks[keep, c]))
    k = j + delay
    if model is not None and k + 32 <= 277:
        x, linear, missing = release_features(
            ticks[None], np.array([j]), np.array([delay]), np.array([cmd]), np.array([phase])
        )
        estimate = linear + model.predict(x, "jaw") * missing
        q[k + 1 : k + 33, 5] = np.rint(estimate[0])
    return q
