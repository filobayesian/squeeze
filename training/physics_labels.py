"""Calibration-only motion, physics labels and local boundary searches.

The ramp is specified before the first measurement. During collection only,
a common post-release state permits multiple physical interventions. These
routines receive ground-truth simulation labels. They never run in a policy.
"""

import mujoco as mj
import numpy as np
from simulate import Case, FixedJaw
from engine import World
from physics import digest, forward, shape, state
from reader import ENTRY
from stroke import LEFT, RIGHT
from withdrawal import extend
from engine import TICK

LEN = 306
MODE = mj.mjtState.mjSTATE_INTEGRATION


def ramp(i, n=LEN):
    rng = np.random.default_rng(i)
    t = np.arange(n) * 0.01
    wait = rng.uniform(0.32, 0.85)
    speed = rng.uniform(0.019, 0.059)
    p0 = rng.uniform(0.0045, 0.011)
    lim = rng.uniform(0.017, 0.076)
    if rng.random() < 0.30:
        wait = 0.62
        speed = 0.036
        p0 = 0.007
        lim = 0.068
    u = 0.003 + (p0 - 0.003) * np.minimum(1.0, t / 0.38)
    u += speed * np.maximum(t - wait, 0)
    u = np.minimum(u, lim)
    if rng.random() < 0.32:
        # Additional command variability, fixed before the first measurement.
        u += (
            rng.uniform(0.0003, 0.0025)
            * np.sin(2 * np.pi * rng.uniform(1.0, 5.0) * t)
            * np.minimum(t / 0.6, 1.0)
        )
    return u


def explore(bench, c):
    lane = c.lane
    lib = bench.libraries[lane]
    st = bench.st
    d = st.reset(c.reset())
    check = bench.meters[lane]
    # The common approach is integrated at the original 500 Hz.
    pre_q = forward(st, d, lib.pre)[0][-1, :6]
    u = lib.rise.copy()
    u[:, 5] = np.repeat(lib.normal - ramp(c.seed), 5)
    b = check.run(d, u)
    # Sensor frame i is measured immediately before sending target i.
    q = np.vstack((pre_q, b.q[4:-1:5, :6]))
    jaw = np.r_[lib.entry, u[4:-1:5, 5]]
    force = np.vstack((np.zeros((1, 2)), b.pads.reshape(-1, 5, 2).mean(1)[:-1]))
    dent = np.r_[0, b.q[4:-1:5, st.dent] * 1e3]
    height = np.r_[0, b.q[4:-1:5, st.start[0] + 2] * 1e3 - 91.0]
    return np.column_stack((q, jaw, force, dent, height)).astype(np.float32)


def unloaded(path):
    w = World(path)
    st = w.st
    st.m.geom_contype[st.pads] = 0
    st.m.geom_conaffinity[st.pads] = 0
    curves = []
    # No contact. Even the idle parcel's settings fall in the calibration ranges.
    for side in range(2):
        lib = w.libraries[side]
        d = st.reset(Case(120, 0.40, 2.75, lane=side).reset())
        q = forward(st, d, np.vstack([lib.pre, lib.rise, lib.carry]))[0]
        curves.append(q[lib.start - 1 :: 5, :6])
    return np.stack(curves)


def outcomes(t, lib, split, past):
    st = lib.station
    p, z, above, tilt, dent = shape(t.q, st, 0)
    end = (lib.N - split) * 5
    i = end + lib.nl
    stop = i + lib.post_t[1]
    mid = end + lib.cross
    return [
        t.pads[end - 180 : end - 25, 0].mean(),
        t.pads[end - 180 : end - 25, 1].mean(),
        max(past, dent[:end].max()),
        z[end - 1],
        z[mid],
        t.normal[end + int(lib.lift_t[3]) : stop].mean(),
        max(past, dent.max()),
        p[-1, 1] + 77.0,
    ]


def sense(w, c, weights):
    reading = w.touch(c, encoder=weights)
    assert w.sensing.blind and w.sensing.policy.encoder == weights
    ticks = np.rint(np.array(w.sensing.obs[:280]) / TICK).astype(np.int16)
    stop = w.closure
    delay = w.sensing.policy.lower
    assert stop + delay + 32 < len(ticks) and ticks.shape == (280, 6)
    x = extend(reading.memory, ticks * TICK, stop, delay)
    return reading, x, ticks


DELTAS = np.array([-8.0, -5.0, -3.1, -1.7, -0.82, 0.0, 1.15, 2.65, 5.3, 9.5])


AUX = (
    "gap_mm",
    "xy_error_mm",
    "tilt_degrees",
    "lost_steps",
    "peak_normal_N",
    "depth_mm",
    "release_lead_ms",
    "final_height_mm",
    "drift_mm",
    "reserve_N",
    "floor_mm",
    "peak_tilt_degrees",
    "position_error_z_mm",
)


def base(x):
    """Recover the known command from the feature for the recorded probe stop."""
    return float((ENTRY + 0.003) * 1e3 - float(x[200]))


def measure(w, result):
    r, p, t, cb = result
    assert cb.blind and not t.u[:, w.st.unused].any() and not t.actuator[:, w.st.unused].any()
    lib = w.world.libraries[w.lane]
    cut = len(w.probe.q) + len(lib.pre) - w.skip
    window = type(t)(**{k: v[cut:] for k, v in t.export().items()})
    labels = outcomes(window, lib, 0, w.first["dent"])
    assert abs(labels[5] - r["mean_normal"]) < 1e-8
    # Extra continuous supervision for unintended early opening, contact loss and landing errors.
    # No simulator measurement is ever part of the controller's inputs.
    _, z, _, tilt, _ = shape(window.q, w.st, 0)
    late = lib.start - w.skip + p["opening"] * 5
    lead = (late - r["first_dock"]) * 2 if r["first_dock"] >= 0 else -600
    mid = lib.N * 5 + lib.cross
    reserve = window.normal[mid - 100 : mid + 100].min()
    floor = z[mid - 100 : mid + 100].min()
    return labels, (
        r["gap"],
        r["error"],
        r["tilt"],
        r["lost_steps"],
        r["peak_normal"],
        r["contact_depth"],
        lead,
        z[-1],
        r["drift"],
        reserve,
        floor,
        tilt.max(),
        abs(z[-1]),
    )


TOLERANCE = 0.075


FIELDS = ("closure_mrad", "carry_N", "wall_mm", "placed", "intact")


class Fork:
    """The post-release dynamics are independent of earlier hypothetical actions."""

    def __init__(self, w, c):
        self.w = w
        self.c = c
        self.st = st = w.st
        self.token = digest(st.m, st.data)
        self.snapshot = state(st.m, st.data, MODE)
        self.points = {}

    def restore(self):
        st = self.st
        mj.mj_setState(st.m, st.data, self.snapshot, MODE)
        assert digest(st.m, st.data) == self.token

    def query(self, u):
        if u in self.points:
            return self.points[u]
        self.restore()
        w = self.w
        assert 5.0 < u < 56.0
        r, p, t, cb = w.pick(float(u), FixedJaw)
        assert cb.blind and abs(p["chosen"] * 1e3 - u) < 1.0e-8
        assert np.array_equal(t.q[: len(w.probe.q)], w.probe.q)
        assert np.array_equal(t.u[: len(w.probe.u)], w.probe.u)
        assert not t.u[:, self.st.unused].any() and not t.actuator[:, self.st.unused].any()
        assert np.all(t.u >= self.st.m.actuator_ctrlrange[:, 0]) and np.all(
            t.u <= self.st.m.actuator_ctrlrange[:, 1]
        )
        assert np.allclose(t.mu[t.mu > 0], self.c.mu, rtol=0.0, atol=1.0e-12)
        # Separate a sustained, delivered grip from damage. A crushed delivery
        # can bracket the lift threshold but never earns a success.
        placed = bool(r["placed"] and not (r["lost_steps"] or r["early"] or r["spike"]))
        ok = bool(r["reason"] == "intact")
        assert ok == (placed and r["dent"] < 1 and w.clear and w.first["safe"])
        item = (float(u), float(r["mean_normal"]), float(r["dent"]), placed, ok)
        self.points[float(u)] = item
        return item


def cross(lower, upper, positive):
    """Find a locally bracketed transition. Neither a proof of monotonicity nor a global optimum."""
    assert lower <= upper and positive(upper)
    while upper - lower > TOLERANCE:
        u = (upper + lower) * 0.5
        if positive(u):
            upper = u
        else:
            lower = u
    return upper


def search(fork, probe, known=()):
    query = fork.query
    left, right = probe + LEFT, probe + RIGHT
    # The first ten calibration branches, if present, only shorten the bracket.
    # No settings or labels from any other carton are used.
    known = sorted((u, ok, wall) for u, ok, wall in known if left < u < right)
    first = next((u for u, ok, _ in known if ok), right)

    def rises(u):
        return query(u)[3]

    def damages(u):
        return query(u)[2] >= 1.0

    lifted = rises(first)
    if lifted:
        lower = max([left] + [u for u, ok, wall in known if u < first and not ok and wall < 1.0])
        start = cross(lower, first, rises)
    else:
        start = right
    stop = next((u for u, _, wall in known if wall >= 1), right)
    dented = damages(stop)
    if dented:
        lower = max([left] + [u for u, _, wall in known if u < stop and wall < 1])
        limit = cross(lower, stop, damages)
    else:
        limit = right
    labels = (
        start - probe,
        limit - probe,
        query(start)[1],
        query(start)[2],
        int(lifted),
        int(dented),
        int(query(start)[4]),
    )
    assert np.isfinite(labels).all()
    return labels
