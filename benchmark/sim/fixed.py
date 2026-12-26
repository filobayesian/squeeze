"""One locked real-valued closure, followed by a scheduled opening."""

from controller import Control
from probe import release


class FixedJaw(Control):
    def __init__(self, *args, value, **kwargs):
        super().__init__(*args, **kwargs)
        self.value = value
        self.norm = self.pos + 0.003
        self.chosen = value * 0.001
        self.decision = 0

    def joint_command(self, i, q):
        t = i * 0.01
        if i >= self.N + self.turn:
            if self.opening < 0:
                self.opening = i
                self.rel = self.pos
            self.pos = release(self.rel, i - self.N, self.turn, self.finish)
        else:
            amount = 0.003 + 0.004 * min(1.0, t / 0.38) + 0.036 * max(t - 0.62, 0.0)
            self.pos = self.norm - min(self.chosen, amount)
        return self.pos

    def report(self):
        return dict(**super().report(), chosen=self.chosen)
