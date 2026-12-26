"""First contact ends in release. Only the six joint angles enter this controller."""

import numpy as np
from controller import Control
from probe import Probe


class Planner(Control):
    def __init__(self, *args, encoder, **kwargs):
        super().__init__(*args, **kwargs)
        self.encoder = encoder

    def select_lane(self, lane):
        self.sensor = Probe(lane, self.pos, self.encoder)

    def joint_command(self, i, q):
        r = self.sensor
        if self.abort < 0:
            ready = r.advance(i, q)
            self.pos = r.pos
            if ready:
                self.abort = self.decision = i
                self.memory = r.features()
                self.trigger = r.reason
                self.snapshot = np.asarray(r.readings[-8:]).mean(0)
                if i < 185 and r.reason == "lift":
                    self.lower = 62
                self.rel = self.pos
        if self.abort >= 0:
            self.pos = min(0.49, self.rel + 0.006 * max(0, i - self.abort + 1 - self.lower))
        return self.pos
