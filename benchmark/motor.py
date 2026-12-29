"""Quantized SO-101 feedback for the in-flight experiment.

Positions and commands use signed counts relative to each calibrated zero.
The unsigned current channel is a synthetic transducer, not a model of the
electronics inside a particular STS3215. Only the simulator sees true effort.
"""

import math

import numpy as np
from adapt import Grip
from adapt import prepare as original
from export_web import ROOT
from folding import LAW

ASSET = ROOT / "docs/assets/motor-scene.pack"
WEIGHTS = ROOT / "docs/assets/motor.pack"
RAD = math.tau / 4096
# Nominal conversion 1 N m/A. Model 10 mA bins, including on the gripper.
CURRENT = 0.010


def counts(q):
    return np.floor(q / RAD + 0.5)


def prepare():
    plan = original()
    c = plan["settings"]
    del c["tracker_mm"]
    c.update(max_slew=0.09, cycle=10, current_step_A=CURRENT, counts_per_rev=4096, stop_count=-94)
    return plan


class Motor(Grip):
    """Like Grip, with an integer command stream and no angular velocity feedback."""

    def reset(self):
        super().reset()
        self.angle_filter = None
        self.fraction = 0.0

    def pack(self):
        return *super().pack(), self.angle_filter, self.fraction

    def restore(self, packed):
        *base, self.angle_filter, self.fraction = packed
        super().restore(base)

    def motor_angle(self, angle):
        return math.floor(angle / RAD + 0.5) * RAD

    def position_commands(self, cmd):
        return counts(cmd) * RAD

    def gripper_command(self, k, angle):
        # The only sensor in this low-level regulator is the jaw encoder.
        # Issue a small alternating position bias plus a feed-forward term
        # on changes of force. Carry over the fractional position request.
        q = math.floor(angle * 0.001 / RAD + 0.5)
        if q <= self.cfg["stop_count"] and self.opening is None:
            self.opening = q * RAD
        if self.opening is not None:
            self.opening = min(0.49, self.opening + LAW["open_step"])
            return self.opening
        self.derivative = 0.4 * self.derivative + 0.6 * (self.goal - self.prev)
        self.prev = self.goal
        self.angle_filter = q if self.angle_filter is None else 0.4 * self.angle_filter + 0.6 * q
        offset = 0.69 * self.goal + 0.135
        period = self.cfg["cycle"]
        pulse = min(2.4, 4.5 - offset) * (1 if k % period < period // 2 else -1)
        raw = self.angle_filter - offset - 4.0 * self.derivative * (0.020 / RAD) + pulse
        command = math.floor(raw + self.fraction + 0.5)
        # Match the browser even at half-count ties.
        self.fraction = math.floor((self.fraction + raw - command) * 1e9 + 0.5) / 1e9
        return max(-110, command) * RAD

    def training_packet(self, packet):
        return np.concatenate(self.read())

    def read(self):
        # The servo register proxy samples the final motor effort of the tick.
        # It carries no contact torque, sign oracle or unrounded velocity.
        d = self.d
        position = counts(d.qpos[:6])
        target = counts(d.ctrl[:6])
        current = np.floor(np.abs(d.actuator_force[[2, 5]]) / CURRENT + 0.5)
        return position, target, current
