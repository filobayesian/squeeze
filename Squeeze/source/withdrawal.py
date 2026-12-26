import numpy as np
from observer import TICK


def extend(memory, observations, j, delay):
    """Add quantised joint response only, aligned to the known time of opening."""
    q = np.asarray(observations)
    assert q.shape[1] == 6
    # Compare the first angle with the end of the brief hold. The nominal jaw
    # command stays constant until the gripper is asked to release.
    first = q[j, -1] / TICK
    k = j + int(delay)
    hold = q[np.rint(np.linspace(j, k, 16)).astype(int), -1] / TICK
    # Commands continue to open at the same rate. Capture the transient, including
    # small timing differences as each encoder tick is crossed.
    open_jaw = q[k + 1 : k + 33, -1] / TICK
    offset = hold - first
    u = memory[-3] / 1000.0
    # A running sum of jaw angle differences is less sensitive to tick quantisation.
    residual = open_jaw - first
    arm = q[[j, min(k, j + 30), k, k + 6, k + 12], 1:4] / TICK
    arm_delta = arm[1:] - arm[:1]
    extras = np.r_[
        offset,
        open_jaw - u / TICK,
        residual.reshape(8, 4).mean(axis=1),
        arm_delta.ravel(),
        offset.mean(),
        offset.min(),
        offset.max(),
        residual[:8].mean(),
        residual[:16].mean(),
        residual[:24].mean(),
        residual.mean(),
        first - u / TICK,
        delay,
    ]
    return np.r_[memory, extras].astype("float32")
