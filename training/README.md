# Train Squeeze

[Results](../RESULTS.md) · [Simulator and grading](../benchmark/) · [Frozen inference](../Squeeze/source/what_if.py)

The release includes simulated training signals, per-action outcomes and NumPy checkpoints. PyTorch is only needed to train. Use Python 3.11 in a virtual environment and run the commands below from the repository root. CPU training is supported. Keep Python assertions enabled.

## Train the motor-only controller

The [current grip experiment](../benchmark/MOTOR.md) uses a separate unloaded elbow model, motor observer and action model. All learning is offline on simulation. Browser inference uses frozen weights. The following commands run from the project root using Python 3.11 and Node. The collector writes its own files in `runs/motor/`. The full training data are generated locally.

```sh
python -m pip install -r training/requirements.txt -r benchmark/requirements.txt
python training/free_motor.py
python training/collect_motor.py --branches 510 --calibrate 900 --transitions 450 --slides 150 --pulses 1080 --jobs 6
python training/fit_motor.py
cmp runs/motor/motor.pack docs/assets/motor.pack
cmp runs/motor/motor-scene.pack docs/assets/motor-scene.pack
python training/check_motor.py
python training/check_timing.py --out runs/motor/timing.json
```

- [Free motion](free_motor.py) trains a 24-unit LSTM from 150 four-second trajectories. Another 25 are held out. Commands and joint readings are rounded to the same units as live inference. The targets are the average magnitude of the elbow current and position error during the last ten samples.
- [Collection](collect_motor.py) includes 900 calibration, 450 transition and 1,080 pulsed-grip episodes plus 510 supported histories for observation learning. It separately forks the 510 supported grasps and 150 moving grasps into 27 physical alternatives each. True motion, force and material values select or label examples and grade their outcomes. They never enter the deployed observer. The world model sees material labels during training and estimates during use.
- [Fitting](fit_motor.py) holds out index 2 of each group of seven within each collection, grouping all samples and interventions from one original trajectory. Augmented copies stay with their training episode. Current perturbations of up to one or two integer bins and random gain errors train the full observer. A position-only observer is trained separately with only features that survive removing the currents. The detection target ramps with downward travel from 0.08 to 0.42 mm per 100 ms. Extra weight is given to moving windows. Friction regression uses moving grasps. Numeric slip and material values are privileged training targets.
- [Cross-check](check_motor.py) recomputes all motor features, residuals, squeeze estimates and slip scores from a saved log using NumPy and PyTorch. It compares with the deployed JavaScript and checks that replacing all currents leaves the position-only features unchanged. The log defaults to [the filmed trial](../benchmark/results/motor_log.json). Pass a downloaded motor log to check another run. If it enables automatic current alignment, the Python check independently estimates the offset before comparing the features.
- [Timing check](check_timing.py) supplies one interior segment from each of 347 held-out motor episodes to the [JavaScript timing test](../web/check-timing.mjs). Only jaw count, position target and gripper current are included. Five preceding samples allow causal delays up to four 10 ms steps. Each of the five lag options is tested on each segment with no noise, one-bin noise, two-sample smoothing, half-rate updates and constant current. The timing rule uses no learned weights. [Results and limits](../benchmark/MOTOR.md#what-if-current-is-one-sample-late)

Two additional fits retain the same response model and retrain the observer on current readings held until the next sample. Positions and commands remain at 100 Hz. The tests use the published weights in [benchmark/weights](../benchmark/weights/).

```sh
python training/fit_motor.py --current-hz 50
python training/fit_motor.py --current-hz 25
cmp runs/motor/motor-50.pack benchmark/weights/motor-50.pack
cmp runs/motor/motor-25.pack benchmark/weights/motor-25.pack
```

Model files are gzip-compressed JSON. Exact byte equality may depend on the platform and library versions. Re-run the [motor tests](../benchmark/MOTOR.md#reproduce-the-tests) before replacing any published checkpoint.

## Earlier changing-carton experiment with an optical tracker

The [grip challenge](../benchmark/ADAPT.md) uses the frozen elbow from [lift.pack](../docs/assets/lift.pack). It adds estimates of wall strength and sliding friction plus a new model of the consequences of changing force. The mass calibration uses the elbow effort residual. A simulated optical tracker supplies relative vertical motion. Only the data collector, training targets and physical grader have access to true carton settings.

From the root with Python 3.11 and Node installed, run the following commands. The first collection writes the shared pickup checkpoint. Leave that checkpoint in place when collecting the second set.

```sh
python -m pip install -r training/requirements.txt -r benchmark/requirements.txt
python training/collect_adapt.py --jobs 6
python training/sense_adapt.py --jobs 3
python training/fit_adapt.py
python benchmark/evaluate_adapt.py --jobs 4 --out runs/adapt/fresh.json
```

The two collections write 432 matched grasps with 27 actions each and 324 additional calibration episodes under `runs/adapt/`. The fit uses deterministic CPU training and writes `runs/adapt/adapt.pack`. The last command evaluates the **deployed** model in `docs/assets/adapt.pack` on 90 new supported grasps. Compare a local fit with the deployed checkpoint using `cmp runs/adapt/adapt.pack docs/assets/adapt.pack`. Replacing the deployed model changes the experiment. Recheck the live demo, film and all [controls](../benchmark/ADAPT.md#reproduce-the-tests) after a model update.

## Learn the unloaded elbow and in-flight grip response

The [mid-lift experiment](../benchmark/LIFT.md) uses a separate checkpoint. From the repository root, install both requirements files. The first script creates 150 four-second contact-free sequences for training and 25 for validation. The second restores 132 airborne states and tries 25 jaw targets from each. The two stages share the same 100 Hz motor packet definition.

```sh
python -m pip install -r training/requirements.txt -r benchmark/requirements.txt
python training/free_elbow.py --threads 3
python training/lift_response.py --jobs 6
```

The files under `runs/lift/` include the raw training and validation sequences, the frozen elbow model, branch outcomes and a browser pack. Pass `--reuse` to skip recollecting the corresponding raw data. The committed [pack](../docs/assets/lift.pack) is enough to run the demo and checks. Replacing it changes the model under test. Rerun the lift benchmarks after changing a checkpoint.

## Refit from recorded data

```sh
python -m pip install -r training/requirements.txt -r benchmark/requirements.txt
python training/fit.py --threads 2 --out runs/fit
python benchmark/simulate.py --weights runs/fit --film --out runs/refit-film
python benchmark/verify_physics.py --weights runs/fit
```

`fit.py` checks the [data hashes](data/sha256.json), fits each component, writes training curves and compares every exported array and the fitted menus with the published versions. Use a fresh output directory. You can compare an existing run without training via `python training/fit.py --stage compare --out runs/fit`. The native verification uses the published baseline menus and your new observer, response model, threshold estimates and reserve.

Refitting the recorded data holds the probe features fixed when training the second stage. If you change the observer or the probe procedure, regenerate the intervention set.

## Rebuild from the portable Cyberwave scene

```sh
python training/collect.py --stage ramps --out runs/data --workers 4 --compare
python training/fit.py --stage observer --data runs/data --out runs/rebuilt --threads 2
python training/collect.py --stage grips --out runs/data --workers 4 --observer runs/rebuilt/band-observer.npz --compare
python training/fit.py --stage models --data runs/data --out runs/rebuilt --threads 2
python benchmark/verify_physics.py --weights runs/rebuilt --all --workers 4 --log runs/rebuilt.jsonl
```

For a quick physical smoke test with the published observer, use `python training/collect.py --limit 4 --out runs/small --compare`. The full collection is substantial. It simulates 3,200 calibration ramps and 2,400 probes, ten primary pickups per probe and extra pickups near the grip boundaries. A limited collection cannot train the full model.

`--compare` reads the bundled archive **after** the new files are closed. It compares all generated measurements, histories, labels, release hashes and case assignments on the sampled prefix. Provenance fields such as the hash of the generating source code can differ. The primary models accept no test labels. The final comparison with the frozen export is a reproducibility check. Bitwise identity can depend on CPU math libraries, package versions, thread count and the physics build.

### What we reproduced

We regenerated all 3,200 observer trajectories, 2,400 probe histories, 24,000 main interventions and 18,693 additional boundary actions from the portable scene. [The collection report](../benchmark/results/collection.json) lists the arrays compared against the original archive. No measurement, case assignment or release digest differed in this run.

We then repeated fitting on CPU with two threads. [All 48 exported arrays and the three fitted menus matched](../benchmark/results/refit.json). The observer accounts for 14 arrays, the response model 17, the lower-bound ensemble 16 and the reserve one. The new archive includes the current collector and label-code hashes. The 300 validation cartons are shared by checkpoint selection and calibration, and are separate from all evaluation suites.

## What is learned?

1. [Contact observer](train.py). Train a GRU with 72 hidden units on 2,800 ramp trajectories and select a checkpoint on 400 more. It estimates inward load, upward load, wall travel and lift. The inputs use quantized joint positions and known robot commands and references. The physical quantities are supervision. During the live probe the arm estimates when contact has become informative enough to stop closing.
2. [Conditional response](train_stroke.py). For 2,400 independently sampled cartons, run one probe and save the complete release. Execute ten jittered jaw offsets from that release in [collect.py](collect.py). The split is 2,100 training cartons and 300 validation cartons. All pickups sharing a probe stay together. The model receives a 280-dimensional summary of the six encoder histories and a candidate jaw offset. [Four networks](train_world.py) predict pinch, upward force, early indentation, early lift, crossing height, mean carry force, maximum wall movement and final position along the transfer axis. The loss includes a within-carton difference term with weight 0.28.
3. [Grip boundaries](train_gentle.py). Search additional continuous closures near low-load and damage boundaries. The extra 18,693 branch measurements support a separate six-member estimator. A grip is chosen by combining the response curve, the learned lower limit and an empirical reserve. The reserve uses the same 300 validation histories as checkpoint selection. It has no formal coverage guarantee.
4. [Preset controls](calibrate.py). Fit eight absolute levels for ordinary delivery. Fit separate absolute and probe-relative levels for force requests. All use calibration examples. The [frozen menus](../benchmark/menus.json) and tests share the same attempt decisions as the continuous policy.

The nominal training intervals in [cases.py](../benchmark/cases.py) leave gaps on all three material axes. The evaluation cases come from independent random streams. A second full-range test allows values from the training intervals.

## Data layout

Load archives with `numpy.load(path, allow_pickle=False)`. The fields below are the ones used by the released protocol.

| File under `training/data/` | Important fields |
| --- | --- |
| `band-ramps.npz` | `data` has shape 3,200 × 306 × 11. Columns are six arm angles, last jaw command, two load labels, wall displacement and lift. `ref` holds unloaded paths. |
| `band-input.npz` | `ticks` has shape 2,400 × 280 × 6. `x` is 2,400 × 280 derived features. `hash` identifies each release. `cases` and `bands` are for the generator and audits. |
| `stroke-input.npz` | `offset` is the probe closure. `delta` holds ten conditional offsets. `y` is 2,400 × 10 × 8. `outputs` names the quantities. `outcome` and `aux` record the physical scores. |
| `edge-input.npz` | `labels` holds boundary supervision. `records` has 18,693 rows of carton index, jaw closure, load, wall motion, placement and intact flag. |

Raw fixture columns are mass in g, friction, wall resistance in N, x and y offsets in mm, yaw in degrees, lane and generator seed. The seed varies the scripted calibration procedure. Neither the fixture nor the release digest is included in the decision features.

## Train the alternative models

```sh
python training/fit_direct.py --out runs/direct.npz --threads 2
python benchmark/inverse_test.py --checkpoint runs/direct.npz --workers 4 --out runs/inverse.csv
python training/fit_ablations.py --out runs/ablations --threads 1
python benchmark/effects.py --models runs/ablations --out runs/effects.csv
python training/fit_sparse.py --out runs/restore.npz --threads 2
python benchmark/recovery.py --checkpoint runs/restore.npz --workers 3 --out runs/recovery.csv
```

The direct arm maps the same summary and a requested load to a continuous offset, using intact calibration pickups and interpolation between successful neighbours. The unassisted regression baseline uses no predicted curve for its command. Its decision to attempt a pickup is supplied by the common planner.

The ablations vary how many branches per carton receive supervised loss. The sparse allocations spend 2,100 unique grip labels each, balanced over action ranks. Replicating selected examples keeps the number of optimizer updates constant. All configurations use one dense validation set. They do not measure the cost of collecting the observer data.

The sparse-input models reconstruct missing arm readings from received packets and the known unloaded trajectory, then complete missing jaw samples after probing. [Recovery results](../benchmark/results/recovery.json) come from fresh trajectories in the simulator. The original controller weights stay fixed throughout.
