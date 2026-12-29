# Reproduce the SO-101 experiment

[Back to Squeeze](../README.md) · [Results and controls](../RESULTS.md) · [Motor-only grip challenge](MOTOR.md) · [Optical baseline](ADAPT.md) · [Changing weight in midair](LIFT.md) · [Force and permanent deformation](FOLDING.md) · [Live lab](https://filobayesian.github.io/squeeze/live/)

All shell examples run from the **repository root**. We used Python 3.11, MuJoCo 3.17.0 and NumPy 2.4.6. A CPU is enough. Create a clean virtual environment and keep Python assertions enabled.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r benchmark/requirements.txt
python benchmark/cyberwave_scene.py
python benchmark/showcase.py --audit --out runs/packages
python benchmark/simulate.py --film --out runs/fixed-pair
python benchmark/verify_physics.py
```

The first command after installation checks the portable scene and mesh digests locally. The showcase runs two first contacts and four separate pickups with the two printed packages. The older `--film` option reproduces the original fixed-size pair. The short verification checks eight cartons against archived decisions and outcomes. Use a fresh output directory for each run.

## Reproduce the two-package demo

[showcase.py](showcase.py) varies the length, height, starting height and inertia of the two-piece shell using the existing [stress-shape code](sim/plant.py). The surface artwork has no collision geometry. Width stays at 22 mm. Each of the two simulations uses the frozen controller, a 280 × 6 packet of joint encoder ticks and the pickup side. Both grip commands are chosen before either transfer.

Each package directory contains `ticks.csv`, the shared `probe.npz` and its saved release state, `own.npz`, `swapped.npz` and `report.json`. The two replay branches share the probe history. The summary includes the command, forecast when in range and measured outcomes. With `--audit`, it also includes four time-step checks per pickup. [Inspect the reference](results/showcase.json) and [the visualisation method](../film/).

To rebuild the browser geometry in the physics engine use `python benchmark/showcase.py --export docs/assets/parcels.pack`. This writes only relative-path MJCF and the two physical settings. The controller reads the probe packet. The browser runs each intervention locally.

## Ask a different question

```sh
python benchmark/simulate.py --trial 197 --controls --out runs/force197
python benchmark/simulate.py --withheld 804 --out runs/withheld804
python benchmark/simulate.py --carton 150 .60 1.8 --at 19.83 22.32 --goals 1.50 5.00 --out runs/tip
python benchmark/simulate.py --seed 312 --out runs/new
python benchmark/contact_log.py --out runs/contact
```

- `--carton` takes mass in g, friction coefficient and wall yield in N. Use `--lane 1` to pick from the other side. The custom carton starts centred, unless you use the Python interface to vary placement.
- `--at` adds jaw closures in milliradians. Higher means tighter. The schedule can execute 5–56 mrad. The model forecasts a smaller probe-relative range. Outside that range the forecast fields are null.
- `--goals` asks for mean normal load per finger during transport, in N. A zero command records a decline. `--controls` adds the fitted eight-position comparator and whole-tick rounding. In force mode it also tests eight probe-relative offsets.
- `--trial` selects the full-range test and defaults to the two external force requests. `--withheld` selects a carton from the withheld intervals. Both CLI trial numbers start at 1. The raw evaluation CSV index starts at 0. Trial 197 is index 196.
- `--seed` draws a repeatable carton and starting pose. [cases.py](cases.py) records all sampler seeds. The original fixed-size pair is [specified separately](film.json) and corresponds to withheld trials 804 and 245.

## What the model gets to see

The original station contains a six-joint position-controlled SO-101, two free cartons, a divider, start pads and landing pads. The target carton has one passive sliding wall. Material interventions change body mass and inertia, shell contact friction and sliding resistance. The gripper geometry and arm motion path are held fixed. No object is welded to a finger. The exported scene contains a seventh actuator on the wall. Its command and actuation are checked to be zero. The [plant](sim/plant.py) and [instrumentation](sim/instrument.py) stay on the simulator side.

1. **Probe.** Simulate at 500 Hz. Every 10 ms a recurrent observer reads six joint positions quantized to 4,096 counts per turn. Its own estimates of load, wall movement and lift determine when the arm backs off. Ground-truth contact forces never reach this controller.
2. **Return.** A passing probe lifts below 5 mm, returns the carton to its original pad and clears it. We require 400 ms of stable pad support with the gripper open and out of contact. The evaluator marks unsafe probes as failures, including when a policy declines.
3. **Choose.** [The model interface](../Squeeze/source/what_if.py) is `Reader.plan(ticks, lane)`. Input is a 280 × 6 integer history from the probing phase and one pickup-side bit. The model also knows its fixed probe procedure and unloaded reference. The early controller never reads future angles. The second decision can use the completed history, including opening motion. Neither sees a carton ID, pose, mass, friction, wall resistance, measured contact forces, actuator effort, outcomes or pair membership.
4. **Predict.** Four networks predict eight quantities conditional on the probe and candidate closure. The controller checks a 141-point grid from −8 to +9.5 mrad relative to the probe, interpolates a working range and allows a continuous choice. Ensemble disagreement and validation margins are heuristics. The range is not a calibrated safety guarantee. Raw forecasts are unconstrained and may be slightly negative near zero load.
5. **Lock and fork.** [Experiment.execute](simulate.py) computes every requested prediction first. Each branch restores the complete `mjSTATE_INTEGRATION` snapshot, including the solver warm start, and verifies its SHA-256 digest. The new pickup gets a single jaw command and follows the shared path. No recurrent state is passed to the pickup controller. We also check that the probe prefix is unchanged, auxiliary inputs are zero and external force arrays are empty.

To evaluate your own action on a fresh probe, run this from the repository root. Keep the candidate policy separate from the evaluator. Do not select actions by reading `test.carton`, the saved state or the branch results.

```python
import sys

sys.path.insert(0, "benchmark")
from simulate import Case, Experiment

test = Experiment.probe(Case(150.0, 0.6, 1.8))
chosen = test.choice["closure_mrad"]
report = test.execute([("model", chosen, None), ("alternative", 19.83, None)])
for branch in report["branches"]:
    print(branch["policy"], branch["predicted_N"], branch["carry_N"], branch["outcome"])
```

## Compare your own policy

[challenge.py](challenge.py) has two phases. The evaluator generates a private set of fixtures and exports only the allowed inputs for a policy. Once every answer is fixed, the grader regenerates each physical probe, checks the release state, restores that state for each of the three commands and scores them independently.

```sh
python benchmark/challenge.py make --count 16 --out runs/session
python benchmark/policy.py < runs/session/probes.jsonl > runs/reference.jsonl
python benchmark/policy.py --mode constant < runs/session/probes.jsonl > runs/constant.jsonl
python benchmark/challenge.py grade runs/session runs/reference.jsonl --out runs/reference.json
python benchmark/challenge.py grade runs/session runs/constant.jsonl --out runs/constant.json
```

Share only `probes.jsonl` until the policies have committed their answers. Keep `evaluator.json` with the evaluator. One JSON object per line contains an opaque ticket, `lane`, `ticks` and `goals_N`. Copy the ticket into the answer. The first entry in `goals_mrad` responds to the first requested load and the second to the second. An example action is

```json
{"ticket":"replace-with-the-received-ticket","grip_mrad":22.44,"goals_mrad":[22.32,0]}
```

Use 0 for a refusal or a real command from 5 through 56 mrad. Each policy makes its own attempt decisions. Counts include all refusals and unsafe probes. The grader reports ordinary deliveries and paired force successes separately. It validates complete coverage, unique tickets, finite numbers and release identity before accepting results. The participant can use any language. The grader only accepts data files. For a fair test keep the private receipt, other answers and measured outcomes away from the policy.

The [worked example](example/) uses `--seed 202612 --count 16`. The reference model delivered 13 and met both force targets on three cartons. A constant 23 mrad grip delivered 12 and met both targets on none. This is a small interface check. The seed and answers are public. Leave out `--seed` for new cases and add `--distribution withheld` to restrict all three properties to unused intervals.

Release hashes can depend on the machine and solver build. If the example receipt does not match your platform, generate and grade a new session locally. Keep both phases on the same physics build. The exported probes can be sent anywhere for prediction.

## What counts as a delivery?

The carton measures 32 × 22 × 42 mm. Its bottom must clear a divider 28 mm above the pad without touching it. The arm needs contact on both pads during transport until landing. An early opening, loss of contact, unexpected collision, excessive penetration or force spike invalidates an otherwise successful run. On the far pad the carton must be released, supported, upright within 10°, within 15 mm of target and stable over the final 400 ms. Peak inward wall travel of **at least 1 mm** at any time counts as a simulated dent. The event is scored even if the wall springs back.

The force target is the mean of both normal loads across a fixed time window spanning transport. The clock continues after a slip. The precision test also requires an intact delivery and an absolute error no greater than 0.10 N per finger on each request. Read [engine.py](sim/engine.py), [instrument.py](sim/instrument.py) and [physics.py](sim/physics.py) for the exact event priority, coordinate transforms and timestamps.

## Read the logs

Start with the included [100 Hz fixed-size reference traces](contact/) and [summary](contact/report.json). Each compressed CSV row takes the last pose in a 10 ms block, averages finger forces, records the maximum wall displacement within that block and combines its contact flags. The files include data for evaluation beyond what the policy may see.

| File produced by `simulate.py` | Contents |
| --- | --- |
| `ticks.csv` | The 280 × 6 encoder counts the decision model can read |
| `report.json` | Fixture, probe checks, release digest, choices, forecasts and outcomes |
| `probe.npz` | Probe trace and full `release` state |
| `steady.npz`, `swap.npz`, `target0.npz` and other executed branches | 500 Hz trace including the common probe prefix. A decline has no pickup trace |

Load NPZ files with `numpy.load(path, allow_pickle=False)`. Each row is one integrated 2 ms step. `q` holds the six arm angles, target translation and quaternion, wall displacement and the second carton pose. Distances are in metres and angles in radians. `u` holds commanded actuator inputs. `actuator` is simulated actuator force or torque. `normal` gives the two pad forces in N, `pads` gives inward and upward load, `mu` is contact friction and `depth` is penetration in mm. The `contact` bit mask uses 1 for the fixed finger, 2 moving finger, 4 source pad, 8 dock, 16 divider and 32 other contact.

## Reproduce the studies

These commands re-score the shipped results without running thousands of simulations.

```sh
python Squeeze/verify.py
python benchmark/delivery.py
python benchmark/score_twins.py
python benchmark/check_browser.py
python benchmark/effects.py
python benchmark/inverse_test.py --score-only --out benchmark/results/inverse.csv
python benchmark/rate_study.py --score-only --out benchmark/results/rate.csv
python benchmark/recovery.py --score-only --out benchmark/results/recovery.csv
```

For new physics runs start with a clean `runs/` directory or choose new paths. Limit parallelism to what your machine can handle. The complete tests take much longer than the eight-case check.

```sh
python benchmark/verify_physics.py --all --workers 4 --log runs/native.jsonl
python benchmark/inverse_test.py --workers 4 --out runs/inverse.csv
python benchmark/resolution.py --out runs/resolution.json
python benchmark/friction_steps.py --workers 3 --out runs/friction_steps.csv
```

- [Native audit](results/native.json) recomputes 2,048 probes, 15,360 decisions and 9,310 executed pickups. We compare command, outcome, mean finger force and peak wall travel to archived data. The check covers two single-grip rules on withheld cartons and thirteen branches per full-range carton. A log resumes a previous run. Use a new log if inputs changed.
- [Direct inverse control](results/inverse.json) runs the full and fresh force tests. All methods use the planner’s attempt mask. The unassisted direct network receives the probe and force request. The guarded version also receives the working interval.
- [Step-size audit](results/resolution.json) repeats 15 specific grips using 2, 1, 0.5 and 0.25 ms integration steps after one common release. [Friction sensitivity](friction_steps.py) replays the locked browser decisions on native releases with 2 and 1 ms integration. Only the integration rate after release changes. Neither study alters the control rate.

For the matched study and the independent browser audit, [install the Node dependencies and build the site](../web/README.md) first. Node runs the same WebAssembly and controller code as the live lab.

```sh
python benchmark/twins.py --workers 3 --out runs/twins.csv
python benchmark/score_twins.py runs/twins.csv
python benchmark/run_browser.py --out runs/browser.csv
python benchmark/check_browser.py runs/browser.csv
```

The matched experiment uses 128 groups of eight. Each row in [twins.csv](results/twins.csv) identifies the receiving carton by `group` and `corner`. The donor determines which command to use. Flipping bit 0 changes mass, bit 1 friction and bit 2 wall resistance. The remaining values and placement match. The browser only gets the fixtures. It computes the decision and the outcome on demand.

## What if the encoders report less often?

The [Cyberwave SO-101 driver](https://github.com/cyberwave-os/cyberwave-edge-so101) describes remote updates around 33 Hz. A physical arm’s available local sensor and command rates would need measurement. We studied the consequence of sparser observations in simulation. The physics runs at 500 Hz and arm commands stay at 100 Hz.

```sh
python Squeeze/replay_rate.py --all
python benchmark/rate_study.py --workers 3 --out runs/rate.csv
python benchmark/recovery.py --workers 3 --out runs/recovery.csv
```

The first script only changes recordings. It cannot score a different trajectory. The second reruns the control loop on 512 new cartons. We observed 393 intact deliveries with normal sensing and 345 when quantizing all motor targets throughout the task to whole encoder counts. Retaining only the first sample and every third observation, then holding each value, caused all three sampling phases to return zero intact deliveries. [First study](results/rate.json).

We trained a small [reconstruction model](../training/fit_sparse.py) on calibration probes and tested on a **different 512 cartons**. The first reading and each phase’s later packets give 94 measured samples per log.

| Method | Intact for phases 0 / 1 / 2 | Unsafe probes for phases 0 / 1 / 2 |
| --- | ---: | ---: |
| Original 100 Hz reference | 399 | 0 |
| Hold latest reading | 0 / 0 / 0 | 127 / 205 / 244 |
| Carry deviation from the unloaded arm, interpolate late jaw samples | 170 / 297 / 284 | 102 / 33 / 45 |
| Learned reconstruction | 363 / 361 / 362 | 6 / 0 / 14 |

During the probe, the predictor only uses already received counts and the known unloaded motion. After the probe, it can also interpolate the missing jaw readings from received packets. The early trajectory and measured samples cannot be rewritten. We train on dense simulated logs and hold the original controller fixed. [Recovery data](results/recovery.csv) · [Per-phase scores](results/recovery.json). These tests omit network jitter, packet loss, backlash, physical calibration and unexpected object geometries.

## Cyberwave scene and optional SDK

The [scene recipe and asset credits](scene/NOTICE.md) explain the export. We checked the private source through the Cyberwave SDK against a fresh export. [The receipt](results/cyberwave.json) contains no account or environment identifier. A public copy of the portable XML and 13 mesh files is included.

```sh
python benchmark/create_scene.py
python benchmark/cyberwave_scene.py --zip /path/to/your/export.zip
```

The first command prints a local summary. The second compares an existing export in memory. An optional SDK path was tested using `cyberwave==0.7.8`. Install it separately if needed. `python benchmark/create_scene.py --validate-sdk` checks the request types offline.

Only for a connected account, provide `CYBERWAVE_API_KEY` through your local secret manager. `python benchmark/cyberwave_scene.py --environment UUID` reads a specific environment. **`python benchmark/create_scene.py --create --workspace UUID` writes new private resources.** It does not update the existing scene, start compute or connect hardware. We validated request construction for this portable provisioning tool offline. We did not create an extra online copy to test it. If creation stops midway, inspect the workspace for partial resources before retrying.

[Cyberwave simulation and export documentation](https://docs.cyberwave.com/overview/features/simulation) · [Unit and integration tests](../tests/)
