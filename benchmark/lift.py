"""A change in mass during an SO-101 pickup. Native reference for web/lift-*.mjs.

A MuJoCo control interval is 10 ms. The motion, controller packet and physical
grader are separate so a visitor's input never becomes a policy observation.
"""

import gzip
import json

import mujoco as mj
import numpy as np
from export_web import ROOT
from folding import INTEGRATION, Sleeve, retain_set
from physics import state
from sleeve_reader import load, predict

ASSET = ROOT / "docs/assets/lift.pack"
# All units here are grams, seconds, milliradians or control intervals.
SETTINGS = {
    "start": -325,
    "split": 116,
    "weigh": 80,
    "rise": 320,
    "period": 40,
    "wave": 0.006,
    "travel": [0, 0.061, 0.101, -0.162, 0, 0],
    "rate": 0.55,
    "low": 80,
    "high": 180,
    "yield_N": 4.0,
    "initial": 17.0,
    "max_slew": 0.16,
    "torque_limit": 0.320,
    "settle": 80,
    "fade": 40,
    "forecast": 140,
}


def unpack(file=ASSET):
    with gzip.open(file, "rt") as f:
        return json.load(f)


def smooth(t):
    x = min(1.0, max(0.0, t))
    return x * x * (3 - 2 * x)


def checkpoint(sleeve=None):
    """The existing probe and sleeve model select the common approach.

    Use the first 10 mN m grid point at least 5 above the lower boundary.
    This leaves room to add force once in flight. Snapshot 1 mm off the pad.
    """
    s = sleeve if sleeve is not None else Sleeve()
    s.probe(SETTINGS["yield_N"])
    plan = predict(load(), s.packet)
    value = int(10 * np.ceil((plan["low_mNm"] + 5) / 10))
    if not s.first["safe"] or not value <= plan["high_mNm"] - 5:
        raise RuntimeError("No common test grip")
    pickup = s.pick(value)
    m, d = s.m, s.data
    at = (s.path.start - s.skip) // 5
    k = at + 410 + s.path.N + SETTINGS["split"] + SETTINGS["start"]
    mj.mj_setState(m, d, s.release, INTEGRATION)
    m.flexedge_length0[:] = s.saved
    m.actuator_forcerange[5, 0] = s.default_cap
    for i, u in enumerate(pickup.u[:k]):
        if i == at:
            m.actuator_forcerange[5, 0] = -value / 1000
        d.ctrl[:] = u
        mj.mj_step(m, d, nstep=10)
    if pickup.wall[: k * 10].max() > 1e-7 or not np.allclose(
        d.qpos, pickup.q[k * 10], atol=2e-10
    ):
        raise RuntimeError("The test lift or starting state changed")
    return {
        "settings": SETTINGS,
        "checkpoint": state(m, d, INTEGRATION).tolist(),
        "ticks": s.packet.tolist(),
        "initial_cap": value,
        "reference": pickup.u[k : k - SETTINGS["start"] + 1].tolist(),
    }


def position_target(goal, angle):
    """Servo with static-friction compensation. Both arguments in mrad."""
    bias = min(0.20, max(0.03, (23 - goal) * 0.015)) + 0.101 * min(
        1, max(-1, (angle - goal) / 0.23)
    )
    return 0.001 * (goal - bias * 20)


def approach(value, target, step):
    return value + min(step, max(-step, target - value))


class Plant:
    """Mass is attached to the four bottom flex nodes. No changes to the arm."""

    def __init__(self, model):
        self.model = model
        self.s = Sleeve()
        self.m = m = self.s.m
        self.d = self.s.data
        self.spare = mj.MjData(m)
        self.ids = m.flex_vertbodyid[::3].copy()
        self.mass = m.body_mass.copy()
        self.inertia = m.body_inertia.copy()
        self.pads = [
            m.geom("so101__" + name + "_finger_pad").id for name in ["fixed", "moving"]
        ]
        self.cfg = model["settings"]
        self.move = np.asarray(self.cfg["travel"])
        self.ref = np.asarray(model["reference"])
        self.carry = self.s.path.carry[::5, :6]
        self.grams = 100.0
        self.reset()

    def set_mass(self, grams):
        if self.grams == grams:
            return
        if not 75 <= grams <= 200:
            raise ValueError("outside the payload experiment")
        m = self.m
        self.grams = grams
        ratio = 1 + (grams - 100) * 0.03
        m.body_mass[self.ids] = self.mass[self.ids] * ratio
        m.body_inertia[self.ids] = self.inertia[self.ids] * ratio
        rest = m.flexedge_length0.copy()
        # setConst recomputes mass-dependent terms. Use scratch data so that
        # only physical parameters change, including when a crease is present.
        mj.mj_setConst(m, self.spare)
        m.flexedge_length0[:] = rest

    def reset(self):
        self.set_mass(100.0)
        self.m.flexedge_length0[:] = self.s.original
        self.m.eq_solref[0, 0] = 0.009 * (3 / self.cfg["yield_N"]) ** 0.5
        mj.mj_setState(self.m, self.d, np.array(self.model["checkpoint"]), INTEGRATION)
        self.goal = self.cfg["initial"]
        self.rel = None

    def pack(self):
        return (
            state(self.m, self.d, INTEGRATION),
            self.m.flexedge_length0.copy(),
            self.grams,
            self.goal,
        )

    def restore(self, packed):
        q, rest, grams, goal = packed
        self.set_mass(grams)
        mj.mj_setState(self.m, self.d, q, INTEGRATION)
        self.m.flexedge_length0[:] = rest
        self.goal = goal
        self.rel = None

    def motion(self, k, finish=-1):
        c = self.cfg
        split = c["split"]
        if finish >= c["fade"]:
            return self.carry[split + finish - c["fade"]].copy()
        cmd = self.ref[min(k, 0) - c["start"]].copy()
        # Slow down the last 2 cm of the lift. The elbow keeps moving a
        # fraction of a degree so that stiction cannot hide a new load.
        ramp = (
            smooth((k + split - 40) / 66)
            if k < 0
            else 1 - smooth((k - c["weigh"]) / c["rise"])
        )
        cmd += self.move * ramp
        wave = smooth((k + 25) / 25) * (1 - smooth(finish / c["fade"]))
        cmd[2] += wave * c["wave"] * np.sin(2 * np.pi * (k + 1) / c["period"])
        return cmd

    def gripper_command(self, k, angle):
        return position_target(self.goal, angle)

    def motor_angle(self, angle):
        return angle

    def position_commands(self, cmd):
        return cmd

    def advance(self, k, goal, grams, finish=-1, *, sub=1):
        c, m, d, s = self.cfg, self.m, self.d, self.s
        self.set_mass(grams)
        cmd = self.motion(k, finish)
        self.goal = approach(self.goal, goal, c["max_slew"])
        i = finish - c["fade"] + c["split"]
        if k < 0:
            m.actuator_forcerange[5, 0] = -self.model["initial_cap"] * 0.001
        elif i >= s.path.turn:
            if self.rel is None:
                self.rel = self.motor_angle(d.qpos[5])
            t = (i + 1 - s.path.turn) / (s.path.finish - s.path.turn)
            cmd[5] = (
                self.rel + (0.49 - self.rel) * smooth(t) + 0.015 * (1 - min(1.0, t))
            )
        else:
            m.actuator_forcerange[5, 0] = -c["torque_limit"]
            cmd[5] = self.gripper_command(k, self.motor_angle(d.qpos[5]) * 1000)
        d.ctrl[:] = self.position_commands(cmd)
        m.opt.timestep = 0.001 / sub
        v = d.qvel[1:4].copy()
        peak = effort = 0.0
        held = True
        for _ in range(10 * sub):
            mj.mj_step(m, d)
            a, b, bits, _depth = s._sample()
            pinch = min(a, b)
            peak = max(peak, pinch)
            held &= pinch > 0.01
            effort += d.actuator_force[2] * (100 / sub)
            if pinch > c["yield_N"]:
                retain_set(
                    m.flexedge_length0,
                    d.flexedge_length,
                    s.limit,
                    pinch,
                    c["yield_N"],
                    m.opt.timestep,
                )
        packet = np.concatenate((d.qpos[1:4], d.qvel[1:4], d.qvel[1:4] - v, [effort]))
        verts = d.flexvert_xpos
        center = verts.mean(axis=0) * 1000
        gap = d.geom_xpos[self.pads, 2].mean() * 1000 - center[2]
        bottom = 1000 * verts[:, 2].min() - 71.5
        wall = max(0.0, 19 - 1000 * m.flexedge_length0[s.side].min())
        return packet, {
            "grams": grams,
            "goal": self.goal,
            "pinch": pinch,
            "peak": peak,
            "wall": wall,
            "gap": gap,
            "height": bottom,
            "x": center[0],
            "y": center[1],
            "bits": bits,
            "held": held,
            "jaw": d.qpos[5] * 1000,
        }

    @property
    def delivery_steps(self):
        return len(self.carry) - self.cfg["split"] + self.cfg["fade"]


def network(model):
    """Vectorized, independent LSTM windows for offline data preparation."""
    n = model["hidden"]
    mean, scale = np.array(model["mean"]), np.array(model["scale"])
    U, R = np.array(model["input"]).T, np.array(model["recurrent"]).T
    bias = np.array(model["bias"])

    def apply(packets):
        p = np.asarray(packets)[:, :9]
        vel = p[:, 4]
        x = np.column_stack([p, np.tanh((vel - p[:, 7]) * 2000), np.tanh(vel * 2000)])
        x = (x - mean[:11]) / scale[:11]
        windows = np.lib.stride_tricks.sliding_window_view(x, model["history"], axis=0)
        h = np.zeros((len(windows), n))
        cell = h.copy()
        for i in range(windows.shape[-1]):
            z = windows[:, :, i] @ U + h @ R + bias
            a, b, g, o = np.split(z, 4, axis=1)
            cell = cell / (1 + np.exp(-b)) + np.tanh(g) / (1 + np.exp(-a))
            h = np.tanh(cell) / (1 + np.exp(-o))
        return (h @ model["head"] + model["intercept"]) * scale[11] + mean[11]

    return apply
