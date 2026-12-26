"""Choose one absolute pinch setpoint from the probe, before starting a fresh grasp."""

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from forecast import Forecast
from probe import HOME as RESULTS
from retouch import action_of, scale_of

PRESSURE = RESULTS / "pressure.npz"


@lru_cache(maxsize=3)
def load_pressure(path):
    return Forecast(path)


@dataclass
class Proposal:
    force: float
    lo: float
    hi: float
    forecast: np.ndarray
    support: bool


class Curves:
    def __init__(self, x, scale, model=PRESSURE):
        self.scale = scale
        self.model = load_pressure(model).condition(x)

    def predict(self, f):
        return self.model(action_of(np.atleast_1d(f), self.scale))

    def members(self, f):
        return self.model.members(action_of(np.atleast_1d(f), self.scale))

    def grid(self, n=129):
        return np.geomspace(max(0.435, self.scale * 0.48), min(7.25, self.scale * 1.94), n)

    def plan(
        self,
        *,
        lift=50.0,
        travel=136.0,
        dent=0.64,
        risk=0.36,
        pad=0.10,
        mix=0.43,
        minimum=0.035,
        ratio=0.77,
    ):
        f = self.grid()
        members = self.members(f)
        mu = members.mean(0)
        sigma = members.std(0)
        low = mu - risk * sigma
        high = mu + risk * sigma
        # The model forecasts continuous physical outcomes. A usable region must have
        # enough lift, horizontal progress and normal load without excessive wall travel.
        margin = np.min(
            np.stack(
                [
                    (low[:, 4] - lift) / 8.0,
                    (low[:, 7] - travel) / 20.0,
                    (dent - high[:, 6]) / 0.6,
                    (low[:, 5] / f - ratio) / 0.25,
                    (low[:, 3] - 1.9) / 3.0,
                ]
            ),
            axis=0,
        )
        hits = np.flatnonzero(margin > 0.0)
        if not len(hits):
            k = np.argmax(margin)
            return Proposal(0.0, 0.0, 0.0, mu[k], False)

        def root(i, j):
            if j < 0 or j >= len(f):
                return f[i]
            return f[i] + margin[i] / (margin[i] - margin[j]) * (f[j] - f[i])

        parts = np.split(hits, np.flatnonzero(np.diff(hits) > 1) + 1)
        intervals = [(root(p[0], p[0] - 1), root(p[-1], p[-1] + 1)) for p in parts]
        lo, hi = max(intervals, key=lambda pair: pair[1] / pair[0])
        chosen = min(lo + mix * (hi - lo), lo * (1 + pad))
        ok = hi >= lo * (1.0 + minimum)
        return Proposal(
            float(chosen) if ok else 0.0, float(lo), float(hi), self.predict([chosen])[0], bool(ok)
        )


def decide(measurement, model=PRESSURE, **options):
    curve = Curves(measurement.memory, scale_of(measurement), model)
    plan = curve.plan(**options)
    return plan, curve
