"""Measure sensitivity to missing samples in fixed simulated SO-101 recordings.

The policy infers controls from past readings. This diagnostic never drives a
robot and never assigns a physical outcome to a changed decision.
"""
from pathlib import Path
import argparse
import csv
import sys
import numpy as np

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'source'))
from reader import load_batch
from what_if import Reader

DATA = ROOT / 'data'
N = 1024
ORDER = np.random.default_rng(30861815).permutation(N)  # continuous_view.order()


def restore(ticks, phase, method):
    """Keep the first sample, then every third sample at the specified phase."""
    when = np.arange(ticks.shape[1])
    keep = np.union1d([0], when[phase::3])
    pos = np.searchsorted(keep, when, side="right") - 1
    prev = keep[pos]
    if method == 'hold':
        return ticks[:, prev]
    if method != 'linear':
        raise ValueError(method)
    # This alternative requires a completed log. No lookahead for 'hold'.
    after = keep[np.minimum(pos + 1, len(keep) - 1)]
    frac = ((when - prev) / np.maximum(after - prev, 1))[None, :, None]
    blended = ticks[:, prev] + frac * (ticks[:, after] - ticks[:, prev])
    return np.rint(blended).astype(ticks.dtype)


def replay(reader, ticks, lane):
    return np.asarray([reader.plan(q, int(s))[0]['closure_mrad']
                       for q, s in zip(ticks, lane, strict=True)])


def compare(original, modified):
    attempt, new_attempt = original > 0, modified > 0
    both = attempt & new_attempt
    diff = np.abs(original[both] - modified[both])
    return dict(changed=int(np.count_nonzero(attempt ^ new_attempt)),
                try_to_skip=int(np.count_nonzero(attempt & ~new_attempt)),
                skip_to_try=int(np.count_nonzero(new_attempt & ~attempt)),
                both_try=int(both.sum()),
                median_shift_mrad=round(float(np.median(diff)), 4) if diff.size else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--all', action='store_true', help='All three phases, hold and offline interpolation')
    args = parser.parse_args()
    ticks, lane = load_batch(DATA / 'blind-continuous.npz')
    assert ticks.shape == (N, 280, 6)
    reader = Reader()
    original = replay(reader, ticks, lane)
    with (DATA / 'continuous-test.csv').open(newline='') as f:
        archived = {int(r['index']): float(r['command_mrad'])
                    for r in csv.DictReader(f) if r['policy'] == 'steady'}
    expected = np.asarray([archived[i] for i in ORDER])
    assert np.array_equal(original > 0, expected > 0)
    np.testing.assert_allclose(original, expected, rtol=0, atol=1e-3)
    print(f'100 Hz baseline reproduced on {N} logs. Attempts: {sum(original > 0)}.', flush=True)
    for method in (['hold', 'linear'] if args.all else ['hold']):
        for phase in range(3 if args.all else 1):
            reduced = restore(ticks, phase, method)
            modified = replay(reader, reduced, lane)
            print(method, 'phase', phase, compare(original, modified), flush=True)


if __name__ == '__main__':
    main()
