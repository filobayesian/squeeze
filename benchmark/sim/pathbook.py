"""One SO-101 path for all materials. Jaw control is supplied online."""

import numpy as np
from design import X
from motion import Moves


class PathBook:
    def __init__(
        self,
        st,
        lane=0,
        dist=14,
        dur=2.6,
        start=0.003,
        off=-0.6,
        clear=5,
        settle=0.22,
        bias=0.55,
        release=5.0,
        travel=1.2,
        slow=1.5,
        upper=23.0,
    ):
        self.lane = lane
        self.station = st
        p = self.motion = Moves(st.m, lane, pinch=start, probe=dist, offset=off, clear=clear)
        p.bias = bias
        p.x = X[lane] + bias
        p.entry = p.pick(p.high, p.opening)
        pre, clock = p.approach(setback=3.0)
        self.pre = st.commands(pre[: clock[-4]])
        z = p.z
        v = p.loose
        low = p.pick(z, v)
        raised = p.pick(z + dist, v)
        self.rise = st.commands(
            p.timed([(0, low), (settle, low), (dur, raised), (0.24, raised)])[0]
        )
        self.np = len(self.pre) + len(self.rise)
        lift, self.lift_t = p.ascend(start, rise=0.65)
        a = p.pick(p.high, v)
        b = p.goal(lane, p.high, v)
        near = p.goal(lane, p.z + upper, v)
        setdown = p.goal(lane, p.z + release, v)
        done = p.goal(lane, p.z + release, p.opening, -3.0)
        up = p.goal(lane, p.high, p.opening, -3.0)
        post, clock = p.timed(
            [
                (0, a),
                (travel, b),
                (0.18, b),
                (0.62, near),
                (0.14, near),
                (slow, setdown),
                (0.15, setdown),
                (0.43, done),
                (0.20, done),
                (0.65, up),
                (0.55, up),
            ]
        )
        self.post_t = clock[[0, 1, 2, 5, 6, 7, 8, 9, 10]]
        self.down = (len(lift) + clock[2]) // 5
        self.nl = len(lift)
        self.cross = self.nl + round(0.5 * travel / st.dt)
        self.letgo = self.nl + self.post_t[4]
        self.end_release = self.nl + self.post_t[5]
        self.carry = st.commands(np.vstack((lift, post)))
        out = p.pick(z + dist, p.opening)
        out[1] -= 3
        high = p.pick(p.high, p.opening)
        high[1] -= 3
        self.withdraw = st.commands(p.timed([(0, out), (0.12, out), (0.65, high), (0.65, high)])[0])
        self.entry = self.pre[-1, st.ctrl[-1]]
        self.normal = p.nominal
        self.start = len(self.pre)
        self.N = len(self.rise) // 5
        self.turn = self.letgo // 5
        self.finish = self.end_release // 5
        for seq in (self.pre, self.rise, self.carry, self.withdraw):
            if len(seq) % 5 or not np.array_equal(np.repeat(seq[::5], 5, 0), seq):
                raise ValueError("Expected 100 Hz arm targets")
