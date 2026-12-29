"""Native counterpart of the three live grasps. Units are g, N, mm and 10 ms ticks."""

from copy import deepcopy

import mujoco as mj
from export_web import ROOT
from folding import LAW
from lift import Plant, Sleeve, approach, checkpoint

ASSET = ROOT / "docs/assets/adapt.pack"
START = (100.0, 0.70, 4.0)
# All three arms use the same servo and material law. Friction and yield
# are separate interventions. A weaker wall is also more compliant.
RATES = (0.55, 0.002, 0.009)


def solver(m):
    m.opt.cone = mj.mjtCone.mjCONE_ELLIPTIC
    m.opt.impratio = 5.0
    m.opt.tolerance = 1e-10


def prepare():
    sleeve = Sleeve()
    solver(sleeve.m)
    spec = checkpoint(sleeve)
    spec["settings"] = {
        **spec["settings"],
        "weigh": 110,
        "initial": 1.76,
        "max_slew": 0.04,
        "forecast": 120,
        "rates": RATES,
        "bounds": [[80, 180], [0.22, 0.95], [1.5, 4.5]],
        "actions": [round(0.8 + i * 0.1, 1) for i in range(27)],
        "tracker_mm": 0.02,
        "min_grip": 0.80,
        "max_grip": 3.40,
    }
    return spec


class Grip(Plant):
    def __init__(self, spec):
        super().__init__({**spec, "settings": deepcopy(spec["settings"])})
        solver(self.m)
        self.reset()

    def material(self, grams, friction, strength):
        self.set_mass(grams)
        self.mu = friction
        self.limit = strength
        self.cfg["yield_N"] = strength
        self.m.flex_friction[0, 0] = friction
        self.m.eq_solref[0, 0] = 0.009 * (3.0 / strength) ** 0.5

    @property
    def conditions(self):
        return self.grams, self.mu, self.limit

    def reset(self):
        self.material(*START)
        super().reset()
        self.prev = self.goal
        self.derivative = 0.0
        self.opening = None

    def pack(self):
        return (
            super().pack(),
            self.mu,
            self.limit,
            self.prev,
            self.derivative,
            self.opening,
        )

    def restore(self, packed):
        state, mu, limit, prev, derivative, self.opening = packed
        self.material(state[2], mu, limit)
        super().restore(state)
        self.prev = prev
        self.derivative = derivative

    def gripper_command(self, k, angle):
        # Motor feedback only. A 6-tick alternating bias overcomes the
        # simulated servo's stiction. Feed-forward on a change of target
        # compensates for response lag. A force request is not a force clamp.
        if angle * 0.001 <= LAW["encoder_stop"] and self.opening is None:
            self.opening = angle * 0.001
        if self.opening is not None:
            self.opening = min(0.49, self.opening + LAW["open_step"])
            return self.opening
        self.derivative = 0.4 * self.derivative + 0.6 * (self.goal - self.prev)
        self.prev = self.goal
        pulse = 0.15 if k % 6 >= 3 else -0.15
        torque = (
            0.053 * self.goal + pulse + 2.4 * self.derivative - 4.25 * self.d.qvel[5]
        )
        return max(-0.17, (angle - torque * 20) * 0.001)

    def step(self, k, force, conditions, finish=-1, *, sub=1):
        self.material(*conditions)
        p, r = self.advance(k, force, self.grams, finish, sub=sub)
        r.update(
            k=k,
            mu=self.mu,
            strength=self.limit,
            command=self.d.ctrl[5],
            speed=self.d.qvel[5] * 1000,
            motor=self.d.actuator_force[5] * 1000,
        )
        return p, r

    def training_packet(self, packet):
        return packet

    def lead(self):
        self.reset()
        for k in range(self.cfg["start"], 0):
            _, r = self.step(k, self.cfg["initial"], START)
            if not r["held"] or r["wall"] > 1e-7:
                raise ValueError("Check common pickup")
        return self.pack()


def change(before, target, rates=RATES):
    return tuple(
        approach(a, b, d) for a, b, d in zip(before, target, rates, strict=True)
    )
