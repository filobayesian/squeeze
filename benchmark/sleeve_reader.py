"""A small sensor-conditioned forward model for the deformable carton demonstration.

The input is 280 frames of six encoder ticks, sampled by the same frozen
probe as the main study. The regression targets are complete grip-response
curves measured at intervening material strengths. The online reader never
takes a material property, score, force or object pose as input.
"""

import gzip
import json
from pathlib import Path

import numpy as np

from export_web import ROOT, packed
from collect_sleeve import COLUMNS, DATA
from folding import Sleeve

ASSET = ROOT / "docs" / "assets" / "sleeve.pack"
# A minimum span avoids picking an isolated usable point. For the selected
# interval leave half a grid spacing below its firm end (5 mN·m).
LIMITS = dict(span=10, success=0.88, width=21.0, wall=0.08, clearance=28.0, margin=5)


def features(ticks):
    t = np.asarray(ticks, dtype=float)
    if (
        t.shape[-2:] != (280, 6)
        or not np.isfinite(t).all()
        or not (t == np.rint(t)).all()
    ):
        raise ValueError("Expected 280 frames of six encoder ticks")
    return t.reshape(*t.shape[:-2], 56, 5, 6).sum(axis=-2).reshape(*t.shape[:-2], 336)


def fit(path=DATA):
    with np.load(path, allow_pickle=False) as d:
        ticks = d["ticks"]
        if list(d["columns"]) != COLUMNS or np.any(
            np.isclose(d["resistance"] * 10, np.rint(d["resistance"] * 10))
        ):
            raise ValueError("Unexpected columns or test strength in training data")
        x = features(ticks)
        # Constant features add the same offset to every squared distance.
        cols = np.flatnonzero(np.ptp(x, axis=0) > 0)
        return dict(
            columns=cols.tolist(),
            x=x[:, cols].astype(int).tolist(),
            y=d["response"].round(7).tolist(),
            actions=d["command"].tolist(),
            examples=len(ticks) * len(d["command"]),
            sigma=0.32,
            limits=LIMITS,
        )


def predict(model, ticks):
    x = features(ticks)[model["columns"]]
    dist = np.sum((np.asarray(model["x"]) - x) ** 2, axis=1)
    w = np.exp((dist.min() - dist) / (2 * (model["sigma"] * 5) ** 2))
    knots = np.average(model["y"], weights=w, axis=0)
    actions = model["actions"]
    points = np.arange(int(actions[0]), int(actions[-1]) + 1)
    f, wall, bridge, width, pinch, ok = (
        np.interp(points, actions, col) for col in knots.T
    )
    lim = model["limits"]
    good = (
        (ok >= lim["success"])
        & (width >= lim["width"])
        & (wall <= lim["wall"])
        & (bridge > lim["clearance"])
    )
    ranges = np.flatnonzero(np.diff(np.r_[False, good, False])).reshape(-1, 2)
    response = np.column_stack((points, f, wall, bridge, ok, width, pinch))
    if not len(ranges) or np.max(ranges[:, 1] - ranges[:, 0] - 1) < round(lim["span"]):
        return dict(
            policy="sleeve",
            torque_mNm=0,
            low_mNm=0,
            high_mNm=0,
            predicted_N=0,
            response=response,
        )
    i, j = ranges[np.argmax(ranges[:, 1] - ranges[:, 0])]
    k = j - 1 - int(lim["margin"])
    return dict(
        policy="sleeve",
        torque_mNm=float(points[k]),
        low_mNm=float(points[i]),
        high_mNm=float(points[j - 1]),
        predicted_N=float(f[k]),
        wall_mm=float(wall[k]),
        bridge_mm=float(bridge[k]),
        min_width_mm=float(width[k]),
        pinch_N=float(pinch[k]),
        response=response,
    )


def load(path=ASSET):
    return json.loads(gzip.decompress(Path(path).read_bytes()))["reader"]


def export(path=DATA, asset=ASSET):
    model = fit(path)
    packed(asset, dict(scene=Sleeve().scene(), reader=model))


if __name__ == "__main__":
    export()
