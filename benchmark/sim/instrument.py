"""Per-step contact audit and direct measurements, downstream of the arm controller."""

from dataclasses import dataclass

import mujoco as mj
import numpy as np
from physics import metrics, shape

FIXED, MOVING, SOURCE, DOCK, WALL, STRAY = 1, 2, 4, 8, 16, 32
PADS = FIXED | MOVING


@dataclass
class Trace:
    q: np.ndarray
    u: np.ndarray
    actuator: np.ndarray
    normal: np.ndarray
    contact: np.ndarray
    mu: np.ndarray
    depth: np.ndarray
    pads: np.ndarray

    def export(self):
        return vars(self)


def join(*logs):
    return Trace(**{k: np.concatenate([getattr(log, k) for log in logs]) for k in vars(logs[0])})


class Meter:
    def __init__(self, st, lane, kind):
        self.st = st
        m = st.m
        flags = np.full((m.ngeom, m.ngeom), STRAY, dtype=np.uint8)

        def pair(a, b, value):
            flags[a, b] = flags[b, a] = value

        for g in st.geoms[1 - kind]:
            for b in (st.sources[1 - lane], st.docks[1 - lane]):
                pair(g, b, 0)
        for g in st.geoms[kind]:
            pair(g, st.pads[0], FIXED)
            pair(g, st.pads[1], MOVING)
            pair(g, st.sources[lane], SOURCE)
            pair(g, st.docks[lane], DOCK)
            pair(g, st.wall, WALL)
        self.flags = flags

    def run(self, d, ctrl, *, feedback=None):
        """With both packages always free, send controls exclusively to the six arm joints."""
        st = self.st
        m = st.m
        n = len(ctrl)
        if not np.array_equal(ctrl, st.commands(ctrl[:, st.ctrl])):
            raise ValueError("Non-arm input")
        q = np.empty((n, m.nq))
        normal = np.zeros((n, 2))
        mu = np.zeros((n, 2))
        depth = np.zeros((n, 2))
        actuator = np.empty((n, m.nu))
        contact = np.zeros(n, dtype=np.uint8)
        wrench = np.zeros(6)
        pads = np.zeros((n, 2))  # inward load per finger and total upward load
        sign = np.ones(m.ngeom)
        sign[st.pads] = -1.0
        start = d.time
        if d.qfrc_applied.any() or d.xfrc_applied.any():
            raise RuntimeError("No external forces allowed")
        # The controller receives only arm angles. Contact traces stay in the grader.
        if feedback is not None:
            ctrl = ctrl.copy()
        for t, u in enumerate(ctrl):
            if feedback is None:
                d.ctrl[:] = u
            else:
                if t % 5 == 0:
                    d.ctrl[:] = u
                    d.ctrl[st.ctrl[-1]] = feedback(d.qpos[st.q].copy())
                    if (
                        getattr(feedback.policy, "lower", 0)
                        and feedback.policy.abort >= 0
                        and feedback.i <= feedback.policy.N
                    ):
                        feedback.lower_to_source(d.ctrl, st.ctrl[:-1])
                ctrl[t] = d.ctrl
            mj.mj_step(m, d)
            q[t] = d.qpos
            actuator[t] = d.actuator_force
            geom = d.contact.geom
            bits = self.flags[geom[:, 0], geom[:, 1]]
            contact[t] = np.bitwise_or.reduce(bits)
            if contact[t] & PADS:
                for c, k in enumerate(bits):
                    if k == FIXED or k == MOVING:
                        idx = int(k) - 1
                        mj.mj_contactForce(m, d, c, wrench)
                        pt = d.contact[c]
                        f = pt.frame
                        a, b, h = wrench[:3]
                        direction = sign[geom[c, 1]]
                        pads[t, 0] += (
                            (0.5 if k == 1 else -0.5) * direction * (f[1] * a + f[4] * b + f[7] * h)
                        )
                        pads[t, 1] += direction * (f[2] * a + f[5] * b + f[8] * h)
                        normal[t, idx] += wrench[0]
                        mu[t, idx] = d.contact.friction[c, 0]
                        depth[t, idx] = max(depth[t, idx], -d.contact.dist[c] * 1000.0)
        if not (np.isfinite(q).all() and np.isclose(d.time, start + n * st.dt)) or np.any(
            d.warning.number
        ):
            raise RuntimeError("Numerical failure")
        if d.qfrc_applied.any() or d.xfrc_applied.any() or actuator[:, st.unused].any():
            raise RuntimeError("Unexpected external or cargo forces")
        if feedback and not np.array_equal(ctrl, st.commands(ctrl[:, st.ctrl])):
            raise RuntimeError("Bad command")
        return Trace(q, ctrl, actuator, normal, contact, mu, depth, pads)


def assess(t, lib, kind):
    """Test actual hold, divider clearance, release and the last 400 ms of target support."""
    st = lib.station
    p, z, above, tilt, damage = shape(t.q, st, kind)
    c = t.contact
    n = lib.np
    hold = round(0.4 / st.dt)
    row = metrics(t.q[n:], lib, kind, float(damage[:n].max()), hold=hold)
    held = np.all(t.normal > 0.01, axis=1)
    crossed = bool(np.any((np.abs(p[:, 1]) <= 4) & held))
    supported = bool(np.all(c[-hold:] & DOCK))
    free = bool(not np.any(c[-hold:] & PADS))
    unexpected = bool(np.any(c & STRAY))
    hit = bool(np.any(c & WALL))
    carried = crossed and row["gap"] > 0 and not hit and not unexpected
    placed = bool(row["placed"] and carried and supported and free)
    ok = placed and not row["damaged"]
    if ok:
        reason = "intact"
    elif row["damaged"]:
        reason = "dented"
    elif hit:
        reason = "divider"
    elif unexpected:
        reason = "other contact"
    elif not crossed:
        reason = "slipped" if row["height"] >= 5 else "no lift"
    elif not carried:
        reason = "clearance"
    elif not free:
        reason = "still held"
    else:
        reason = "off target"
    # Report task forces over the same clock interval for every action and zero after loss.
    a = n + int(lib.lift_t[3])
    b = n + lib.nl + int(lib.post_t[1])
    other = st.start[1 - kind]
    xyz = t.q[:, other : other + 3]
    crossing = t.normal[above]
    mu = t.mu[t.mu > 0]
    row.update(
        ok=ok,
        placed=placed,
        reason=reason,
        carried=carried,
        held_over_wall=crossed,
        released=free,
        supported=supported,
        wall_hit=hit,
        unexpected=unexpected,
        peak_tilt=float(tilt.max()),
        probe_height=float(z[n - 1]),
        probe_dent=float(damage[:n].max()),
        probe_normal=float(t.normal[n - round(0.1 / st.dt) : n].mean()),
        probe_best_height=float(z[:n].max()),
        other_motion=float(np.linalg.norm(xyz - xyz[0], axis=1).max() * 1e3),
        mean_normal=float(t.normal[a:b].mean()),
        peak_normal=float(t.normal.max()),
        contact_depth=float(t.depth.max()),
        normal_std=float(t.normal[a:b].std()),
        carry_torque=float(np.abs(t.actuator[a:b, st.ctrl[-1]]).max()),
        peak_torque=float(np.abs(t.actuator[:, st.ctrl[-1]]).max()),
        hold_normal=float(t.normal[n + lib.nl - round(0.12 / st.dt) : n + lib.nl].mean()),
        crossing_normal=float(crossing.mean()) if len(crossing) else 0.0,
        contact_mu=[float(mu.min()), float(mu.max())] if len(mu) else [],
        extra_motor=float(np.abs(t.actuator[:, st.unused]).max(initial=0)),
        at_release=float(damage[n + lib.letgo - 1]),
    )
    return row
