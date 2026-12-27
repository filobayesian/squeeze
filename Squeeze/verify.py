"""Recompute the Squeeze results from the frozen model and local MuJoCo records.

This checks the predictions against independent, archived trajectories. It
does not step a physics engine, connect to Cyberwave or control an arm.
"""
import csv
import json
from collections import Counter
import numpy as np
from replay_rate import N, DATA, ORDER, Reader, load_batch
from reader import csv_ticks
from what_if import predict


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def rows(name):
    with (DATA / name).open(newline='') as f:
        yield from csv.DictReader(f)


def run_model():
    ticks, lane = load_batch(DATA / 'blind-continuous.npz')
    goals = np.loadtxt(DATA / 'force-goals.csv', delimiter=',')
    offsets = np.loadtxt(DATA / 'continuous-offsets.csv', delimiter=',')
    require(ticks.shape == (N, 280, 6), 'Bad joint records')
    require(goals.shape == offsets.shape == (N, 2), 'Bad queries')
    reader = Reader()
    positions, changes = np.zeros(N), np.zeros(N)
    commands, looked_up = np.zeros((N, 2)), np.zeros((N, 2))
    for j, i in enumerate(ORDER):
        choice, curve = reader.plan(ticks[j], int(lane[j]))
        positions[i] = choice['closure_mrad']
        changes[i] = np.diff(predict(curve, offsets[j])[:, 0])[0]
        looked_up[i] = curve.probe + offsets[j]
        commands[i] = [curve.invert(v).chosen for v in goals[j]]
    return positions, looked_up, changes, commands, goals[np.argsort(ORDER)]


def check_packages():
    """Choose from the two actual film packets before reading any outcomes."""
    print('Two selected packages of different sizes')
    keys = ('tall', 'short')
    model = Reader()
    decisions = {k: model.plan(csv_ticks(DATA / f'package-{k}.csv'), 0)[0] for k in keys}
    report = json.loads((DATA / 'package-results.json').read_text())['parcels']
    for i, key in enumerate(keys):
        branches = report[key]['runs']
        own = branches['own']
        swap = branches['swapped']
        for field in ('closure_mrad', 'predicted_N'):
            require(abs(decisions[key][field] - report[key]['choice'][field]) < .001,
                    'Package choice differs from the frozen model')
        for label, who in [('own', key), ('swapped', keys[1-i])]:
            branch = branches[label]
            gap = abs(branch['command_mrad'] - decisions[who]['closure_mrad'])
            require(gap < .001, 'Unexpected package grip')
            require(len(branch['steps']) == 4 and
                    all(x['outcome'] == branch['outcome'] for x in branch['steps']),
                    'Inconsistent sensitivity check')
        require(own['outcome'] == 'intact', 'Expected an intact delivery')
        require(swap['outcome'] == ('dented' if not i else 'slipped'), 'Check the swap')
        print(f"  {key} {own['command_mrad']:.3f} mrad, {own['outcome']}. "
              f"With the other grip it {swap['outcome']}.")


def check_film():
    print('Fixed-size study, three material intervals withheld together')
    records = list(rows('withheld.csv'))
    for rule, expected in [('steady', 668), ('menu', 647), ('matched', 631)]:
        subset = [r for r in records if r['rule'] == rule]
        require(len(subset) == N and {int(r['index']) for r in subset} == set(range(N)),
                'Missing or duplicate film study outcomes')
        counts = Counter(r['outcome'] for r in subset)
        require(counts['intact'] == expected, 'Unexpected withheld result')
        print(f"  {rule:9} {counts['intact']} intact, {counts['returned']} returned, "
              f"{N-counts['intact']-counts['returned']} failed (including {counts['dented']} dented)")
    model = Reader()
    film = {(int(r['trial']), r['rule']): r for r in rows('film-pair.csv')}
    for letter, trial, donor, error in [('A', 804, 245, 'dented'), ('B', 245, 804, 'slipped')]:
        ticks = csv_ticks(DATA / f'squeeze-{letter}-lane-0.csv')
        command = model.plan(ticks, 0)[0]['closure_mrad']
        own, swapped = film[trial,'own'], film[trial,'swap']
        source = next(r for r in records if int(r['index']) == trial - 1 and r['rule'] == 'steady')
        require(abs(command - float(own['closure_mrad'])) < 0.001, 'Unexpected film command')
        require(source['closure_mrad'] == own['closure_mrad'], 'Mismatch with withheld study')
        require(own['outcome'] == 'intact' and swapped['outcome'] == error, 'Unexpected film result')
        require(swapped['closure_mrad'] == film[donor,'own']['closure_mrad'], 'Swap mismatch')
        print(f"  {letter} {command:.3f} mrad, mean {float(own['carry_N']):.3f} N per finger. "
              f"Swapped command: {error}.")


def check():
    check_packages()
    check_film()
    print('Separate study, full material range')
    # Keep trial outcomes out of model inference.
    pos, queries, changes, commands, targets = run_model()
    print(f'Inference finished for {N} probes. Checking the archived outcomes.')
    trials = {}
    for r in rows('continuous-test.csv'):
        key = (r['policy'], int(r['index']))
        require(key not in trials, 'Duplicate record')
        trials[key] = r
    def column(rule, key, kind=float):
        return np.array([kind(trials[rule, i][key]) for i in range(N)])
    close = dict(rtol=0, atol=1e-3)  # mrad tolerance across NumPy implementations
    np.testing.assert_allclose(pos, column('steady','command_mrad'), **close)
    np.testing.assert_array_equal(pos > 0, column('steady','command_mrad') > 0)
    for k, rule in enumerate(('lo','hi')):
        np.testing.assert_allclose(queries[:, k], column(rule,'command_mrad'), **close)
    observed = column('hi','carry_N') - column('lo','carry_N')
    mae = abs(changes - observed).mean()
    require(round(float(mae),3) == 0.055, 'Unexpected force-change error')
    print(f'Force-change mean absolute error per finger: {mae:.4f} N')
    print('Autonomous transfers, including refusals and all failures')
    for rule, expected in [('steady',796), ('menu',791), ('whole',795), ('matched',681)]:
        np.testing.assert_array_equal(pos > 0, column(rule,'command_mrad') > 0)
        counts = Counter(column(rule,'outcome',str))
        require(counts['intact'] == expected, 'Unexpected number of transfers')
        failures = N-counts['intact']-counts['returned']
        print(f"  {rule:9} {counts['intact']} intact, {counts['returned']} returned, "
              f"{failures} failed (including {counts['dented']} dented)")

    # Slots 0 and 1 are the object-independent targets. Slots 2 and 3 are
    # easier requests conditioned on the forecast. They are excluded here.
    expected = dict(inverse=182, eight=77, relative=107, whole=129)
    loads = {}
    for r in rows('load-test.csv'):
        if r['rule'] not in expected or int(r['slot']) > 1:
            continue
        key = (r['rule'], int(r['index']), int(r['slot']))
        require(key not in loads, 'Duplicate target record')
        loads[key] = r
    def matrix(rule, key, kind=float):
        return np.array([[kind(loads[rule,i,j][key]) for j in (0,1)] for i in range(N)])
    np.testing.assert_allclose(commands, matrix('inverse', 'command_mrad'), **close)
    mask = commands > 0
    require(mask.sum() == 865 and mask.all(1).sum() == 312, 'Unexpected attempt count')
    print(f'Two external requests. Both attempted on {mask.all(1).sum()} of {N} cartons.')
    for rule, score in expected.items():
        np.testing.assert_array_equal(mask, matrix(rule,'command_mrad') > 0)
        ok = matrix(rule, 'outcome', str) == 'intact'
        error = abs(matrix(rule, 'carry_N') - targets)
        both = (ok & mask & (error <= 0.10)).all(axis=1).sum()
        require(both == score, 'Unexpected force score')
        print(f'  {rule:9} {both:3} / {N} both intact within 0.10 N per finger')
    print('Verified all autonomous decisions, alternative queries and requested positions.')


if __name__ == '__main__':
    check()
