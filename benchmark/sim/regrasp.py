"""A broken-contact test. Let go, withdraw, and pass ONE number to a new controller."""

from dataclasses import dataclass

import numpy as np
from engine import TICK, Feedback, World, score
from fixed import FixedJaw
from instrument import PADS, SOURCE, join
from planner import Planner
from plant import XML


@dataclass
class Measurement:
    memory: np.ndarray
    trigger: str
    estimate: np.ndarray


class Regrasp:
    def __init__(self, path=XML, dims=None):
        self.world = World(path, dims=dims, release=0.5)
        self.st = self.world.st
        self.skip = round(1.65 / self.st.dt)

    def touch(self, c, **kwargs):
        r, p, t, cb = self.world.run(c, Planner, **kwargs)
        ctrl = cb.policy
        self.lane = c.lane
        self.seed = c.seed
        self.probe = t
        self.sensing = cb
        self.first = r
        self.closure = p["decision"]
        # The last 400 ms must be fully open, unsupported by the arm and settled on the pad.
        self.clear = bool(
            not np.any(t.contact[-200:] & PADS)
            and np.all(t.contact[-200:] & SOURCE)
            and t.q[-200:, self.st.q[-1]].min() > 0.45
        )
        return Measurement(ctrl.memory.copy(), ctrl.trigger, ctrl.snapshot.copy())

    def pick(self, value, controller=FixedJaw, *, feedback_options=None, **params):
        """Continue the same physical run. No plant reset or transfer of a hidden recurrent state."""
        st = self.st
        d = st.data
        lane = self.lane
        lib = self.world.libraries[lane]
        check = self.world.meters[lane]
        p = controller(lib.entry, lib.N, lib.turn, lib.finish, down=lib.down, value=value, **params)
        if hasattr(p, "select_lane"):
            p.select_lane(lane)
        cb = Feedback(p, self.seed + 1, **(feedback_options or {}))

        def commands(u):
            return np.rint(u / TICK) * TICK if cb.digital else u

        # Re-approach from the known high pose, omitting the initial home-to-high move.
        common = check.run(d, commands(lib.pre[self.skip :]))
        cb.rise = commands(lib.rise)
        rise = check.run(d, cb.rise, feedback=cb)
        carry = check.run(d, commands(lib.carry), feedback=cb)
        full = join(self.probe, common, rise, carry)
        # Shift the scoring clock to the start of the second approach. Score the probe separately.
        from copy import copy

        layout = copy(lib)
        layout.start -= self.skip
        layout.np -= self.skip
        window = join(common, rise, carry)
        r = score(window, layout, False, p.opening)
        r["dent"] = max(r["dent"], self.first["dent"])
        if not self.clear or not self.first["safe"]:
            r.update(ok=False, safe=False, reason="bad probe")
        if r["dent"] >= 1.0:
            r.update(ok=False, safe=False, damaged=True, reason="dented")
        return r, p.report(), full, cb
