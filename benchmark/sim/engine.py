"""Forward-only MuJoCo experiment. Scoring and sensor emulation stay outside the controller."""

from dataclasses import dataclass

import numpy as np
from design import X, Y
from instrument import DOCK, PADS, SOURCE, STRAY, WALL, Meter, assess, join
from pathbook import PathBook
from physics import shape
from plant import XML, Condition, Station

TICK = np.pi * 2 / 4096


@dataclass(frozen=True)
class Case:
    grams: float
    mu: float
    strength: float
    dx: float = 0.0
    dy: float = 0.0
    yaw: float = 0.0
    lane: int = 0
    seed: int = 0

    def reset(self):
        return Condition(
            kg=self.grams / 1000,
            surface=self.mu,
            resistance=self.strength,
            dx=self.dx,
            dy=self.dy,
            yaw=self.yaw,
            swapped=bool(self.lane),
        )


class Feedback:
    def __init__(self, policy, seed, ticknoise=0.0, digital=False):
        self.policy = policy
        self.i = 0
        self.obs = []
        self.digital = digital
        self.observation_channel = None
        self.blind = callable(getattr(policy, "joint_command", None))
        if not self.blind:
            raise TypeError("Only joint commands are supported")
        rng = np.random.default_rng(seed)
        self.qj = rng.standard_normal((1300, 6)) * ticknoise * TICK

    def __call__(self, q):
        i = self.i
        channel = self.observation_channel
        # A dropped sample never reaches the reconstruction code.
        if channel is None or channel.receives(i):
            joint = np.rint((q + self.qj[i]) / TICK) * TICK
        else:
            joint = None
        if channel is not None:
            joint = channel.read(i, joint)
        self.i += 1
        self.obs.append(joint.tolist())
        u = self.policy.joint_command(i, joint)
        return round(u / TICK) * TICK if self.digital else u

    def lower_to_source(self, u, channels):
        i = self.i - 1
        start = self.policy.abort
        duration = self.policy.lower
        floor = max(0, start - 56)
        if i <= start + duration:
            a, b = start, floor
            k = min(1.0, (i - start) / (duration - 14))
        else:
            a, b = floor, self.policy.N - 1
            k = max(0.0, (i - start - duration - 35) / (self.policy.N - 1 - start - duration - 35))
        frac = k * k * (3.0 - 2.0 * k)
        cmd = self.rise[a * 5, channels] * (1.0 - frac) + self.rise[b * 5, channels] * frac
        u[channels] = np.rint(cmd / TICK) * TICK if self.digital else cmd


def score(t, lib, k, opening):
    st = lib.station
    u = assess(t, lib, 0) if not k else {}
    p, z, above, tilt, dent = shape(t.q, st, 0)
    c = t.contact
    on_dock = np.flatnonzero(c & DOCK)
    held = t.normal.min(axis=1) > 0.01
    lift = np.flatnonzero(z > 2.0)
    first = lift[0] if lift.size else len(z)
    if k:
        landing = np.flatnonzero(((c & SOURCE) != 0) & (np.arange(len(z)) > first))
    else:
        landing = on_dock
    end = landing[0] if landing.size else len(z)
    in_air = np.arange(first, max(first, end), dtype=int)
    u["first_dock"] = int(on_dock[0]) if on_dock.size else -1
    u["lost_steps"] = 0 if not in_air.size else int((~held[in_air]).sum())
    u["unsupported"] = int((t.normal[in_air].max(axis=1) < 0.01).sum())
    u["high_loss"] = float(z[in_air[~held[in_air]]].max(initial=0.0))
    u["busy"] = bool(np.any(c & (STRAY | WALL)))
    u["early"] = bool(not k and (opening < 0 or end >= lib.start + 5 * opening))
    if k:
        source = bool(np.all(c[-200:] & SOURCE))
        free = not np.any(c[-200:] & PADS)
        stable = np.max(np.ptp(p[-200:], axis=0)) < 0.5
        err = np.linalg.norm(p[-1, :2] - [X[lib.lane], -Y])
        valid = source and free and stable and err <= 15 and tilt[-1] <= 10 and abs(z[-1]) <= 1
        damaged = bool(dent.max() >= 1.0)
        safe = bool(
            valid
            and not damaged
            and z.max() < 5
            and not np.any(c & (STRAY | WALL | DOCK))
            and not u["lost_steps"]
        )
        u = dict(
            ok=False,
            placed=False,
            reason="dented" if damaged else "returned" if safe else "miss",
            **u,
            damaged=damaged,
            dent=float(dent.max()),
            height=float(z.max()),
            mean_normal=0.0,
            gap=0.0,
            contact_depth=float(t.depth.max()),
            peak_normal=float(t.normal.max()),
            error=float(err),
            peak_tilt=float(tilt.max()),
            probe_dent=float(dent[: lib.np].max()),
            probe_height=float(z[lib.np - 1]),
        )
    u["spike"] = bool(u["peak_normal"] > 20 or u["contact_depth"] > 2.0)
    if u["ok"] and (u["lost_steps"] or u["early"] or u["spike"]):
        u.update(
            ok=False,
            reason="lost contact"
            if u["lost_steps"]
            else "early opening"
            if u["early"]
            else "contact spike",
        )
    if u["reason"] == "returned" and u["spike"]:
        u["reason"] = "contact spike"
    u["safe"] = bool(u["ok"] or u["reason"] == "returned")
    return u


class World:
    def __init__(self, path=XML, dims=None, **params):
        self.st = Station(path, dims)
        self.libraries = [PathBook(self.st, i, **params) for i in [0, 1]]
        self.meters = [Meter(self.st, i, 0) for i in (0, 1)]

    def run(
        self, case, controller, ticknoise=0.0, digital=False, observation_channel=None, **params
    ):
        st = self.st
        d = st.reset(case.reset())
        lib = self.libraries[case.lane]
        check = self.meters[case.lane]
        p = controller(lib.entry, lib.N, lib.turn, lib.finish, down=lib.down, **params)
        if hasattr(p, "select_lane"):
            p.select_lane(case.lane)
        cb = Feedback(p, case.seed, ticknoise, digital)
        cb.observation_channel = observation_channel

        def commands(u):
            return np.rint(u / TICK) * TICK if digital else u

        a = check.run(d, commands(lib.pre))
        cb.rise = lib.rise
        b = check.run(d, commands(lib.rise), feedback=cb)
        ret = p.abort >= 0
        c = check.run(d, commands(lib.withdraw if ret else lib.carry), feedback=cb)
        t = join(a, b, c)
        result = score(t, lib, ret, p.opening)
        return (result, p.report(), t, cb)
