"""Cartesian paths sent only to the six native MuJoCo position actuators."""

import mujoco as mj
import numpy as np
from design import FLOOR, SHAPE, TARGET, X, Y

pi = np.pi
OPEN = 0.49
PAD_CLEAR = 5.0
TRAVEL_Z = 144.0
TEST_RISE = 6.0
TEST_PINCH = 0.016


def channels(m):
    """Return joint coordinates, degrees of freedom and controls of the SO-101 only."""
    joints = np.flatnonzero(m.jnt_type == mj.mjtJoint.mjJNT_HINGE)
    if len(joints) != 6:
        raise ValueError("Expected six arm hinges")
    motors = np.array([np.flatnonzero(m.actuator_trnid[:, 0] == j).item() for j in joints])
    return m.jnt_qposadr[joints], m.jnt_dofadr[joints], motors


def ik(pos, grasp=0.0, yaw=pi / 2):
    pos = np.atleast_2d(pos)
    x = pos[:, 0] + 140.0
    y = pos[:, 1]
    z = pos[:, 2] + 165.1 - 211.000049
    L1 = np.hypot(28.0, 112.57)
    L2 = np.hypot(134.9, 5.2)
    a = np.arctan2(28.0, 112.57)
    b = np.arctan2(134.9, 5.2)
    r = np.sqrt(x * x + y * y - 0.1762**2)
    pan = -np.arctan2(y, x) + np.arctan2(-0.1762, r)
    xx = r - 30.3993
    cos = (xx * xx + z * z - L1**2 - L2**2) / (2 * L1 * L2)
    if np.any(abs(cos) > 1):
        raise ValueError(("unreachable", pos[abs(cos) > 1][0]))
    theta = np.arccos(cos)
    q2 = np.arctan2(xx, z) - np.arctan2(L2 * np.sin(theta), L1 + L2 * cos) - a
    q3 = theta + a - b
    q4 = pi / 2 - q2 - q3
    q5 = yaw + pan
    return np.column_stack([pan, q2, q3, q4, q5, np.broadcast_to(grasp, len(pos))])


def blend(start, end, n):
    t = np.arange(1, n + 1) / n
    return start + (end - start) * (t**3 * (10 + t * (-15 + 6 * t)))[:, None]


def path(nodes, dt=0.002):
    return np.vstack(
        [
            blend(np.array(a[1]), np.array(b[1]), int(np.round(b[0] / dt)))
            for a, b in zip(nodes[:-1], nodes[1:], strict=True)
        ]
    )


def ff(m, q, coef=1.0, loss=0.10, gravity=True, hold=0.01):
    dt = m.opt.timestep
    d = mj.MjData(m)
    angles, dofs, motors = channels(m)
    w = np.gradient(q, dt, axis=0)
    a = np.gradient(w, dt, axis=0)
    tau = (
        (m.dof_damping[dofs] - m.actuator_biasprm[motors, 2]) * w
        + coef * np.array([0.119, 0.119, 0.110, 0.102, 0.100, 0.100]) * a
        + loss * np.tanh(w / 0.06)
    )
    if gravity:
        idx = np.r_[np.arange(0, len(q), 25), len(q) - 1]
        grav = np.empty((len(idx), 6))
        for j, i in enumerate(idx):
            d.qpos[angles] = q[i]
            # Use one reference jaw angle in gravity compensation. The other five
            # actuator commands must be bit-identical across squeeze alternatives.
            d.qpos[angles[-1]] = 0.0
            mj.mj_kinematics(m, d)
            mj.mj_comPos(m, d)
            mj.mj_comVel(m, d)
            mj.mj_rne(m, d, 0, d.qfrc_bias)
            grav[j] = d.qfrc_bias[dofs]
        for k in range(6):
            tau[:, k] += np.interp(np.arange(len(q)), idx, grav[:, k])
    u = q + tau / 50.0
    u[:, 5] = q[:, 5]
    n = round(hold / dt)
    return u[np.minimum(np.arange(len(q)) // n * n + n // 2, len(q) - 1)]


def gap(W, H, clear):
    # Estimated moving finger at the top corner.
    z = 80.6 - (H - clear)
    q = np.arctan2(W - 20.7, z)
    for _ in range(5):
        q = np.arctan2(W - 29.2 + 8.5 / np.cos(q), z)
    return q


class Moves:
    """Precompute all commands. Body parameters are never read by the motion selector."""

    def __init__(
        self,
        m,
        i,
        clear=None,
        offset=-0.6,
        high=None,
        probe=None,
        pinch=None,
        opening=OPEN,
        hold=0.010,
    ):
        self.m = m
        self.i = i
        # Offset the fixed pad slightly across the carton to cut rotation about the pinch.
        self.bias = 4.0
        self.motors = channels(m)[-1]
        self.yaw = pi / 2
        self.x = X[i] + self.bias
        self.dt = m.opt.timestep
        self.hold = hold
        self.opening = opening
        if clear is None:
            clear = PAD_CLEAR
        if pinch is None:
            pinch = TEST_PINCH
        if high is None:
            high = TRAVEL_Z
        if probe is None:
            probe = TEST_RISE
        self.pinch = pinch
        self.probe = probe
        W, H = SHAPE[i][1:]
        self.yoffset = 9.0 - W / 2 + offset
        self.z = FLOOR + clear
        self.high = high
        self.nominal = gap(W, H, clear)
        self.loose = self.nominal - pinch
        self.entry = self.pick(self.high, opening)

    def pick(self, z, grip):
        return np.array([self.x, -Y + self.yoffset, z, grip])

    def goal(self, j, z, grip, offset=0):
        return np.array([TARGET[j] + self.bias, Y + self.yoffset + offset, z, grip])

    def timed(self, knots, initial=None):
        p = path(knots, self.dt)
        q = ik(p[:, :3], p[:, 3], self.yaw)
        lead = 0
        if initial is not None:
            lead = round(1.65 / self.dt)
            q = np.vstack([blend(initial, ik(self.entry[:3], self.entry[3], self.yaw)[0], lead), q])
        u = ff(self.m, q, hold=self.hold)
        if not (
            np.all(u >= self.m.actuator_ctrlrange[self.motors, 0])
            and np.all(u <= self.m.actuator_ctrlrange[self.motors, 1])
        ):
            raise ValueError(f"Controls outside limits {u.min(0)}, {u.max(0)}")
        return u, lead + np.cumsum([round(t / self.dt) for t, _ in knots])

    def approach(self, initial=None, setback=0.0):
        a, b = self.entry, self.pick(self.z, self.opening)
        aligned = b.copy()
        # Optional extra clearance while descending. Approach the rear wall laterally
        # before closing, without changing the probe or the subsequent commands.
        if setback < 0:
            raise ValueError("Expected positive approach clearance")
        b[1] -= setback
        c = self.pick(self.z, self.loose)
        d = self.pick(self.z + self.probe, self.loose)
        near = self.pick(self.z, self.nominal + 0.034)
        return self.timed(
            [
                (0, a),
                (0.26, a),
                (0.62, b),
                (0.24, aligned),
                (0.48, near),
                (0.18, near),
                (0.54, c),
                (0.24, c),
                (0.26, d),
                (0.22, d),
            ],
            np.zeros(6) if initial is None else initial,
        )

    def ascend(self, effort, back=False, rise=0.55):
        gr = self.nominal - effort
        z = self.z + self.probe
        a = self.pick(z, self.loose)
        if back:
            z = self.z
        start = self.pick(z, self.loose)
        b = self.pick(z, gr)
        c = self.pick(self.high, gr)
        return self.timed(
            [(0, a), (0.25 if back else 0.03, start), (0.24, b), (0.14, b), (rise, c), (0.35, c)]
        )
