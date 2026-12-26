"""Common fixed timing for the two position-only controllers."""


class Control:
    def __init__(self, start, N, turn, finish, *, down=270):
        self.pos = start
        self.N = N
        self.turn = turn
        self.finish = finish
        self.down = down
        self.decision = -1
        self.abort = -1
        self.opening = -1
        self.lower = 0

    def report(self):
        return dict(decision=self.decision, abort=self.abort, opening=self.opening)
