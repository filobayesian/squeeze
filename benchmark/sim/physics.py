"""Independent geometry checks and forward replay."""

import hashlib

import mujoco as mj
import numpy as np
from design import BARRIER, DENT_LIMIT, FLOOR, SHAPE, TARGET, Y
from mujoco.rollout import rollout

HOLD = 200


def state(m, d, layout=mj.mjtState.mjSTATE_FULLPHYSICS):
    out = np.empty(mj.mj_stateSize(m, layout))
    mj.mj_getState(m, d, out, layout)
    return out


def digest(m, d):
    return hashlib.sha256(state(m, d, mj.mjtState.mjSTATE_INTEGRATION).tobytes()).hexdigest()


def shape(q, s, kind):
    """Actual package envelope in world axes. The moving wall retracts along local -Y."""
    start = s.start[kind]
    xyz = q[:, start : start + 3] * 1000.0
    w, x, y, z = q[:, start + 3 : start + 7].T
    dz = q[:, s.dent] * 1000 if not kind else np.zeros(len(q))
    ry = np.column_stack([2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)])
    rz = np.column_stack([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)])
    center = xyz - 0.5 * dz[:, None] * np.column_stack([2 * (x * y - w * z), ry[:, 1], rz[:, 1]])
    radii = np.tile(np.asarray(s.dims if kind == 0 else SHAPE[1]) / 2, (len(q), 1))
    radii[:, 1] -= dz * 0.5
    bottom = center[:, 2] - (np.abs(rz) * radii).sum(1) - FLOOR
    above = np.abs(center[:, 1]) <= 4.0 + (np.abs(ry) * radii).sum(1)
    tilt = np.degrees(np.arccos(np.clip(rz[:, 2], -1, 1)))
    return center, bottom, above, tilt, dz


def metrics(q, lib, kind, pre_peak, *, hold=HOLD):
    """Geometric outcomes of one branch after the test lift. Distance and length in mm."""
    p, z, above, tilt, dent = shape(q, lib.station, kind)
    err = np.linalg.norm(p[-1, :2] - [TARGET[lib.lane], Y])
    peak = max(float(dent.max()), pre_peak)
    gap = float(z[above].min() + FLOOR - BARRIER) if np.any(above) else -BARRIER
    drift = float(np.max(np.ptp(p[-hold:], axis=0)))
    stable = drift < 0.5
    dock = err <= 15.0 and abs(z[-1]) <= 1.0 and tilt[-1] <= 10 and stable
    carried = gap > 0 and p[:, 1].max() > 10 and z[lib.cross] > BARRIER - FLOOR
    placed = bool(dock and carried)
    damaged = bool(peak >= DENT_LIMIT)
    return dict(
        ok=placed and not damaged,
        placed=placed,
        damaged=damaged,
        dent=float(peak),
        residual=float(dent[-1]),
        height=float(z.max()),
        gap=gap,
        mid=float(z[lib.cross]),
        error=float(err),
        tilt=float(tilt[-1]),
        drift=drift,
        landing=p[-1].tolist(),
    )


def forward(st, d, u):
    """Repeated actions share a full physics snapshot, including the solver warm start."""
    m = st.m
    x = state(m, d)
    warm = d.qacc_warmstart.copy()
    if np.any(u[..., st.unused]) or np.any(d.qfrc_applied) or np.any(d.xfrc_applied):
        raise ValueError("Only the SO-101 may be driven")
    states, _ = rollout(m, d, initial_state=x, initial_warmstart=warm, control=u)
    if not (
        np.isfinite(states).all()
        and np.allclose(states[:, -1, 0], x[0] + u.shape[-2] * st.dt, rtol=0, atol=1e-8)
    ):
        raise RuntimeError("Invalid simulation trajectory")
    return states[:, :, 1 : 1 + m.nq]
