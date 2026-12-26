import numpy as np


def scale_of(measurement):
    # The scale comes from the joint observer alone. Clip cases with almost no contact.
    return float(np.clip(0.74 * measurement.estimate[0] + 0.20, 0.60, 5.6))


def action_of(force, scale):
    return 9.0 * np.log(np.asarray(force) / scale)
