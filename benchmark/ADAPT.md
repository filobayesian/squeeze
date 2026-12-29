# Can a single grip handle both changes?

This page documents the earlier optical tracker experiment. The [current motor-only demo](MOTOR.md) has its own servo, models and results.

[Run the challenge](https://filobayesian.github.io/squeeze/adapt/?tracker=1&demo=1) · [Change the carton yourself](https://filobayesian.github.io/squeeze/adapt/?tracker=1) · [Watch 25 seconds](https://filobayesian.github.io/squeeze/grip-challenge.mp4) · [Read the film transcript](https://filobayesian.github.io/squeeze/film/#tracker)

In the [weight-only test](LIFT.md), a firm 13.55 mrad jaw target delivered all 101 tested weights. That experiment shows a response to load. It leaves open whether the response matters for success.

Here the carton stays at **100 g**. First the walls soften. Then their stiffness and strength return, with every crease retained. Finally the surface gets slippery. Three simulated SO-101 arms follow the same lift from the same pickup. The 1.40 N target drops the carton. The 3.20 N target crushes it. The adaptive arm reaches green with **zero permanent compression**.

[![The two fixed grips have failed. The centre arm tightens its grip and the predicted band rises above the lower fixed target.](../docs/assets/grip-challenge.jpg)](https://filobayesian.github.io/squeeze/adapt/?tracker=1&demo=1)

## What would have worked?

The **green band** shows which targets the model expects to work for the next 1.2 seconds from the middle grasp. The **blue line** is the model’s chosen force target. **Dashed lines** show the fixed requests. Only the centre arm receives new high-level commands. The separate measured-force bars use simulated pad contacts. A yielding carton can reduce the measured force even when the motor keeps trying to squeeze.

During the soft phase the predicted ceiling reaches **1.4 N**. Later the predicted minimum rises to **2.7 N**. Those predictions have no common target. We tested the actual dynamics as well.

| Same changing carton, one trajectory | Intact on green | Other outcomes |
| --- | ---: | --- |
| Constant force, 0.80–3.40 N in 0.05 N steps | 0 / 53 | 18 drops, 23 dents, 12 crushes |
| Constant jaw position, 0–21 mrad in 0.25 mrad steps, plus 13.55 | 0 / 86 | 65 drops and 21 dents |
| Adaptive force, one deterministic run | 1 / 1 | Peak measured squeeze of 3.13 N, no permanent set |

[All 139 fixed tests](results/adapt_sweep.json) · [Adaptive results and altered sensor inputs](results/adapt.json) · [Native replay](results/adapt_replay.json)

We selected this order after testing. In an earlier slippery-first version some fixed jaw positions held on with a small permanent crease below the 0.5 mm dent threshold. Here the soft phase comes first, so that damage matters for the later slippery hold. We kept the original dent threshold. The sweep covers a finite grid on one trajectory. A controller given this exact schedule could time its actions in advance. The live controller receives neither the schedule nor the sliders. You can take over at any time before the crossing.

## Test a prediction

After **Run challenge**, choose **Test a prediction**. Select **Soft walls** or **Slippery surface**, then **Simulate three grips**. These buttons find the lowest predicted ceiling and highest predicted floor in the recorded history. Each comparison restores the centre arm’s state, including the flex rest lengths, actuator state, previous target and servo memory. The physical parameters remain fixed over the fork. The other arms’ earlier successes or failures have no effect on these tests.

| Saved moment | Requested grip | Model prediction | New simulation from the same grasp |
| --- | ---: | --- | --- |
| Soft walls, tick 671 | 3.20 N | 1.61 mm permanent set | 1.71 mm permanent set |
| Soft walls, tick 671 | 1.10 N chosen | Less than 0.01 mm set | Zero permanent set |
| Slippery surface, tick 2351 | 1.40 N | 73.70 mm of slip | 70.80 mm including the fall |
| Slippery surface, tick 2351 | 3.00 N chosen | 1.23 mm of slip | 1.08 mm, both fingers in contact |

At the end of the hold the adaptive request is 2.90 N. Its value changes as new measurements arrive. [Browser comparison data](results/adapt_screen.json) · [Four other moments tested from Node](results/adapt.json)

**Save run data** downloads the slider events, requests, simulated contacts, sensor readings, estimates, action curves and any comparisons you ran. **Copy run link** replays the interventions at the same control ticks. The weight, friction and fragility inputs are independent. Changing a slider interrupts the preset and applies the new settings to all three arms. Use the number above the left arm to choose a different fixed request before a fresh trial.

## How the controller works

1. **Estimate extra effort.** We reused our simulated adaptation of the NEXT estimator in [FACTR 2](https://arxiv.org/html/2606.12406v2#S4). A 24-unit LSTM trained on ten minutes of free motion estimates unloaded elbow effort from joint motion. Measured effort is compared with that estimate. The residual helps estimate payload. [Elbow model and tests](LIFT.md)
2. **Sense compliance and motion.** The observer receives the 100 Hz arm packet, jaw position, speed, motor effort, the servo’s own pressure request and a marker’s vertical offset relative to the fingers. A 24-sample window feeds a learned wall and grip estimator. The tracker samples at 50 Hz and rounds to 0.02 mm. This is an idealized optical measurement synthesized from simulated geometry. There is no image detector. The controller never receives material values, contact forces, permanent set, grading flags or intervention times.
3. **Update friction when motion is observable.** The controller starts with a friction prior of 0.60. It updates that estimate from learned responses when the tracked carton drifts down by more than 0.046 mm across 0.18 seconds. After a quiet interval it cautiously relaxes toward the prior. Static friction is ambiguous while the carton sticks. An abrupt change can cause a fall before the estimate catches up.
4. **Predict alternatives.** Every 60 ms an action model evaluates 27 candidate forces between 0.80 and 3.40 N. Its features include estimated load divided by twice the estimated friction coefficient, estimated wall strength, the previous target and the candidate. A neural network predicts maximum relative slip, permanent compression, peak force, a contact-loss score and mean late force. It assumes conditions stay fixed for the next 1.2 seconds. It never simulates future slider changes to choose a grip.
5. **Command the servo.** A candidate passes when predicted slip is at most 1.8 mm, permanent set at most 0.015 mm and contact-loss score below 0.18. We use the widest contiguous passing range and aim 40% of the way from its lower edge, with a small deadband and 0.05 N rounding. The rounded request is scored again. With no passing range the arm takes the strongest candidate within the compression budget, or the minimum if none qualify. The display says **No safe grip**. This fallback can fail.

The limits used for prediction are conservative relative to physical grading. The low-level motor loop is shared by all three visible arms. It limits target slew to 0.04 N per 10 ms, caps closing torque at 0.32 N·m and applies the same alternating motor bias, velocity feedback and feed-forward compensation. An encoder guard opens the fingers at −0.152 rad. This protects the gripper after excessive travel. The guard has no access to the damage score. A fixed target does not clamp the actual contact force.

[Policy and inputs](../web/adapt-policy.mjs) · [World and servo](../web/adapt-engine.mjs) · [Intervention schedule](../web/adapt-script.mjs) · [Native implementation](adapt.py)

## What the simulator changes

The common 150 mN·m pickup comes from the earlier test-lift model. The lab starts about 1 mm off the white pad. The stationary gripper target is compared with the adaptive policy beginning at control tick 0, after 325 common lead-in ticks. The script starts reducing the limit at tick 110, restores it at 1720, changes friction at 2035 and starts the transfer at 2430. The grip target locks for the transfer, followed by a normal release. Playback speed varies during the film. The controller always runs at 100 Hz with ten 1 ms integration steps per tick.

| Intervention | Live range | What changes in MuJoCo |
| --- | --- | --- |
| Weight | 80–180 g | Mass and inertia of four bottom nodes change at up to 55 g/s. There is no slosh or incoming momentum model. |
| Friction | 0.22–0.95 | The flex’s sliding friction coefficient changes at up to 0.20 per second. It has priority at finger contact. |
| Fragility | 4.50 N sturdy to 1.50 N fragile | The yield limit changes by at most 0.90 N/s. Weaker walls are also more compliant, making a change observable before damage. |

The free 24 × 22 × 45 mm carton uses the [twelve-node flex and irreversible compression rule](FOLDING.md). The measured edge must shorten and **both fingers** must exceed the current wall limit before the edge can retain a crease. Increasing the limit never repairs an edge. Contact uses the [elliptic friction cone](https://mujoco.readthedocs.io/en/3.3.5/modeling.html#friction) with an impedance ratio of 5 for every arm. Changing a parameter preserves joint positions, velocities, simulation time and previous compression. There is no scripted collapse, attachment or added lifting force.

The grader counts 0.5 mm of permanent compression as a dent and 11 mm as crushed. Damage takes precedence if a carton is also dropped. An intact delivery requires maintained contact through landing, positive divider clearance, no stray contact, release onto green and 0.4 seconds of stable upright support within 15 mm of the target. Replaying all three logged commands at 1, 0.5 and 0.25 ms preserved the three outcomes. Final compression on the strong arm was 12.00, 11.92 and 11.88 mm respectively.

These are simulations using the Cyberwave station export. The material model has no calibration to a real paper carton. Fragility that changes without any change in stiffness or other detectable cue could be unknowable before the first dent. The simulated tracker is much more precise than an uncalibrated wrist camera. No physical robot was commanded.

## Out-of-sample checks

We froze the deployed weights and then generated **90 new supported grasps**. Thirty come from a lower-friction distribution, 30 from a weaker-wall distribution and 30 from mixed conditions. We interleave the three groups by seed and reject starting states that have already lost contact or creased. Some cases extend slightly beyond the UI ranges. Each example provides a recorded sensor history. The deployed JavaScript policy sees only those observations and the collection servo’s requests. We then restore the grasp and simulate each alternative with the properties held still.

| Short hold, 1.2 seconds | Within both forecast limits and still in contact |
| --- | ---: |
| Best one fixed force in hindsight across the 53 settings | 64 / 90 |
| Chosen from the sensor history, including fallbacks | 85 / 90 |
| Continue each example’s collection force, chosen with true material values | 88 / 90 |

The best fixed results tie at 1.85, 1.90 and 2.00 N. **All 83 selections made inside a predicted band passed.** Seven grasps had no predicted band. Two fallback choices passed. Four left small permanent creases and one slipped 2.56 mm. All 90 retained contact for this short window. These trials test a one-time choice from a supported grasp. They do not measure delivery success. Continuing the collection force is a useful reference because those starting grasps were selected with knowledge of the actual object.

Across the **2,430** predictions on the 27-point action grid, 2,196 were correct. Of 1,345 predicted to be within limits, 84 exceeded them. Another 150 were rejected even though they passed. Each group of 27 alternatives shares a starting state. Treating them as independent robot trials would overstate the evidence. [Every prediction and fixed-force result](results/adapt_fresh.json) · [Native assessment](evaluate_adapt.py) · [Sensor interface](../web/evaluate-adapt.mjs)

### Does the feedback matter?

- With sensor readings replayed from an unchanged carton, the adaptive controller dented the carton and later dropped it. With only marker readings replaced it dropped the carton. With unchanged gripper readings in the soft-only test it dented the carton. These controls replace high-level observations. The same low-level servo still operates on each simulated gripper.
- Changing weight alone to 180 g was easy enough to pass with unchanged elbow readings. For a harder test we varied weight at tick 110 and friction at 410, then began placement at 920. Across [30 combinations](results/adapt_loads.json), the full controller delivered 24. With unchanged elbow packets it delivered 20. The four gains were 120 g at 0.22, 140 g at 0.26, 160 g at 0.30 and 180 g at 0.34. Both variants failed six combinations.
- The [additional schedules](results/adapt.json) include a reversed order, loading and unloading, and changing all three settings at staggered times. The adaptive controller delivered all six selected feasible examples. At 180 g, friction 0.22 and a 1.5 N wall limit together, it damaged and lost the carton.

## What was trained?

[Collection](../training/collect_adapt.py) restored **432 airborne states** for 27 actions each, yielding 11,664 simulated interventions. We fit a two-hidden-layer response network to 9,720 branches, using true material labels during training. At deployment its material inputs are estimates. We collected [324 further episodes](../training/sense_adapt.py) for the observation models. All learning takes place offline. The online policy updates estimates and selects actions without changing weights.

The original internal split held out every sixth trajectory or origin. Because the origin generator cycles through three distributions, all 72 held-out response origins in that split came from the lower-friction, stronger-wall group. With known materials, the response model correctly classified 1,922 of those 1,944 branches, with 13 false-safe and 9 false-unsafe calls. This narrow diagnostic excludes sensor error. Use the independent, balanced **90-grasp** test above for the complete prediction pipeline.

On the calibration split, average absolute errors were 3.00 g for weight, 0.153 N for wall yield and 0.039 N for grip. The friction error was 0.0147 on 995 windows with detectable drift. There is no comparable measurement of absolute static friction during a quiet hold. [Fit and splits](../training/fit_adapt.py) · [Deployed weights](../docs/assets/adapt.pack) · [Retraining instructions](../training/README.md#earlier-changing-carton-experiment-with-an-optical-tracker)

## Reproduce the tests

Use Python 3.11, Node with ES modules and a clean environment. Run from the repository root. The frozen model checks need NumPy and MuJoCo, with no PyTorch requirement.

```sh
python -m pip install -r benchmark/requirements.txt
npm ci --prefix web --no-audit --no-fund
node web/check-adapt.mjs --trace
python benchmark/audit_adapt.py runs/adapt/trace.json --refine
node web/sweep-adapt.mjs 6 runs/adapt/fixed.json
node web/stress-adapt.mjs runs/adapt/loads.json
python benchmark/evaluate_adapt.py --jobs 4 --out runs/adapt/fresh.json
python -m unittest discover -s tests -p test_adapt.py -v
python web/rehearse.py
```

Pass a JSON download from **Save run data** to `python benchmark/audit_adapt.py` to replay the actual browser commands and any saved comparisons. The native audit checks the physics resulting from a supplied command trace. [Browser checks](../web/README.md#checks) also verify that custom changes survive a shared-link replay, the forecast is visible on mobile and unsupported settings can fail. The [video capture](../film/adapt.mjs) records the live site.
