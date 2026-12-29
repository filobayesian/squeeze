# Can an SO-101 feel a slip through its motors?

[Watch 33 seconds](https://filobayesian.github.io/squeeze/motor-grip.mp4) · [Run the experiment](https://filobayesian.github.io/squeeze/adapt/?demo=1) · [Ignore slip alerts](https://filobayesian.github.io/squeeze/adapt/?demo=1&response=off) · [Try your own changes](https://filobayesian.github.io/squeeze/adapt/) · [Transcript](https://filobayesian.github.io/squeeze/film/#challenge)

**In this simulation, yes.** The motor-only arm catches the carton after it starts moving. It cannot reliably identify a change in friction while the carton is still. The earlier [optical tracker](ADAPT.md) supplied the vertical offset of the carton between the fingers. The current controller has no access to that measurement.

[![Two branches from the same warning. With the old grip the carton falls. With the new grip the fingers keep holding it.](../docs/assets/motor-fork.jpg)](https://filobayesian.github.io/squeeze/adapt/?demo=1)

## What changes the decision?

During the featured lift the carton weighs **100 g** throughout. The walls soften, so the adaptive grip backs off. They then stiffen again. Any previous creases remain. Finally friction drops from 0.70 to 0.22. The gripper makes tiny changes to its position target throughout the experiment. The motor responds differently when the carton starts sliding.

Choose **Slip signal** to see two 100 ms pulses, recorded 400 ms apart. The detector sees a longer, six-pulse history. The numbers below are simulated. Closing current averages five integer readings, so the mean can resolve changes smaller than one 10 mA bin.

| At the end of the pulse | 25.65 s | 26.05 s |
| --- | ---: | ---: |
| Incoming force request per finger | 2.10 N | 2.10 N |
| Jaw encoder, relative to joint zero | 8 counts | 8 counts |
| Mean gripper current during closing | 260 mA | 268 mA |
| Mean elbow current | 465 mA | 465 mA |
| Slip score, alert at 0.55 | 0.007 | **0.699** |
| Next force request per finger | 2.10 N | **3.40 N** |

The first warning comes **130 ms after** the carton first moves down by more than 0.25 mm in a rolling 100 ms window. By the warning it has slipped 1.86 mm since the friction change began, including 1.26 mm in the last 100 ms. That movement is measured by the evaluator. The controller only receives a motor packet. Its first changed request takes effect on the following tick.

### Does the current actually matter?

We reran the same force schedule through the first alert with the surface still at 0.70. Every joint target and every jaw position matched the original recording. In the last 60 packets, 17 gripper current samples, nine elbow current samples and one elbow position sample differed. We changed one current channel at a time and scored the resulting histories.

| Motor history through the warning | Score | Requested force |
| --- | ---: | ---: |
| Sliding carton | 0.699 | 3.40 N |
| Replace just its gripper current with the quiet recording | 0.035 | 2.10 N |
| Replace just its elbow current with the quiet recording | 0.679 | 3.40 N |
| High-friction control | 0.035 | 2.10 N |
| Give the control just the sliding carton’s gripper current | 0.679 | 3.40 N |

This test isolates what changed the detector’s decision in these recordings. The mixed readings are an offline intervention. All delivery outcomes below come from separate physical simulations. [Channel swaps](results/motor_channels.json) · [Test code](../web/motor-channels.mjs)

#### Try the swap on 40 pairs

[Open the current test](https://filobayesian.github.io/squeeze/signal.html). Choose **Swap gripper current**. The wires cross and the model evaluates the same history with just that channel exchanged. Choose **Swap elbow current** for the control. This single file works offline. It contains the trained weights and 41 pairs of simulated motor recordings, including the featured pair. It contains no scene, object positions, intervention schedule or cached predictions.

We repeated the [40 combined scenarios](results/motor_combined.json) with a new comparison. The first simulation runs the frozen controller. A second simulation repeats all six motor targets and the grip request, with friction held at 0.70. In each pair we stop at the first warning in the first simulation, or before transfer if it stays quiet. We checked that the high-friction carton stayed in contact without a dent or measurable slip. **All 89,052 gripper position readings matched** across pairs of histories. Some elbow readings differed.

| At the last decision in each of 40 pairs | Alerts in A, falling friction | Alerts in B, steady friction | Alerts that moved from A to B |
| --- | ---: | ---: | ---: |
| Original readings | 34 | 0 | — |
| Exchange only gripper current | 0 | 33 | 33 |
| Exchange only elbow current | 33 | 0 | 0 |

In [pair 6](https://filobayesian.github.io/squeeze/signal.html?pair=6), the original alert scored 0.557 against a 0.550 threshold. Giving the steady recording the gripper current from A produced only 0.508. The other motor readings also affected this decision. The six cases with no measurable slip before transfer stayed quiet under all three tests.

These are repeated views of the same 40 lifts. The comparison point is selected using A’s original alert. We hold past actions fixed when replaying mixed signals. This tests which sensor affected the decision. It cannot establish the outcome of an alternative action or the accuracy of a new slip detector. **Save both input histories** downloads the two streams that the page actually used, including the swap if selected. This paired file is separate from the single-controller jaw replay below.

[All paired results](results/motor_substitutions.json) · [Collection](../web/signal/collect.mjs) · [Offline replay](../web/signal/run.mjs) · [Rebuild the file](../web/README.md#swap-motor-signals-offline)

### Would the old grip have worked?

Select **Test the old grip**. This restores the same grasp twice at the warning, including arm and carton motion, previous squeeze, gripper memory, contact state and any permanent deformation. Both branches keep the current materials and hold one request for **1.2 s**. The forecast comes from the model before either simulation runs.

| Force per finger | Forecast travel | Measured travel | Outcome |
| --- | ---: | ---: | --- |
| 2.10 N, previous target | 75.51 mm | 69.40 mm | Lost contact after 0.53 s |
| 3.40 N, chosen target | 2.34 mm | 2.18 mm | Held, zero permanent compression |
| 3.20 N, other strong grip | 2.76 mm | 2.19 mm | Held at this point too |

Travel includes the fall after contact loss. **3.20 N works at this moment.** Earlier, at the fragile grasp, it left a 1.37 mm permanent crease in 1.2 s. The same strong grip applied through the whole lift crushed the carton. At the warning, even the best forecast exceeded our 1.8 mm slip tolerance. With no predicted safe range the controller picked the highest grip predicted to avoid damage. Recovering a moving carton can involve some additional slip.

The separate **Replay without slip response** button repeats the full sequence. It preserves the model, weight estimation, wall response, initial grasp and servo. The policy still computes the warning but ignores it when selecting an action. Both runs match exactly for **2,605 ticks** through that warning. The unresponsive arm loses contact 53 ticks later. The responsive arm ultimately requests 3.30 N, clears the divider and releases on green with zero permanent compression. [Full trial and three checks](results/motor.json)

## How the controller works

1. **Read only motors.** Every 10 ms the [simulated interface](../web/motor-engine.mjs) returns six measured positions, six position targets, two unsigned currents and the controller’s own current force request. Positions and targets are rounded to 4,096 counts per turn. The two current proxies use the last actuator effort magnitude at the elbow and jaw, an assumed 1 N·m/A and a 10 mA bin. This is a transducer assumption. No motor electronics have been measured.
2. **Estimate unloaded effort.** A 24-unit LSTM trained on ten minutes of motion without a carton uses a 36-step command history plus lagged differences. It predicts 100 ms averages of elbow current magnitude and position error. On 100 seconds of held-out unloaded motion the mean absolute errors were 1.92 mA and 0.127 encoder counts. Calibrated residuals estimate payload. The current estimate gets 80% weight with a bounded correction to the position estimate.
3. **Probe the grasp.** All three visible arms use the [same position servo](../web/motor-servo.mjs). It uses the last integer jaw reading and its own memory, with a bias alternating every 50 ms by up to 2.4 counts in either direction. A rounding remainder carries between commands. The squeeze request changes at most 0.09 N per tick and simulated closing torque is capped at 0.32 N·m after pickup. Excessive closing travel triggers an encoder guard. A requested force differs from actual contact pressure.
4. **Detect motion.** Every 100 ms the [observer](../web/motor-policy.mjs) uses six pulses of jaw readings, commands and current, together with the payload estimate. Separate networks estimate compliance, slip and sliding friction. The warning score combines 65% of the latest clipped estimate and 35% of the preceding one. We have not calibrated the score as a probability. Sliding is supervised using relative motion during training. At runtime the detector first checks the motor history after 60 samples.
5. **Predict new grips.** The [action model](../web/grip-model.mjs) forecasts slip, irreversible compression, peak and mean squeeze and loss of contact for 27 actions spaced by 0.10 N. It uses estimated mass, friction, wall strength, the current request, a candidate and the detected sliding state. A warning lowers the friction estimate from a prior of 0.60 if supported by the learned traction estimate. The controller favors a firmer grip for 3.5 s after a warning and then slowly relaxes its friction estimate. A quiet grasp does not reveal the true friction coefficient.
6. **Choose and repeat.** The green band is the widest contiguous set with predicted travel at most 1.8 mm, permanent set at most 0.015 mm and contact-loss score below 0.18. We use a hand-designed rule inside the band, biased toward gentler forces on soft walls. The selected request can be interpolated at 0.05 N resolution and is checked again. If no target qualifies, the fallback prioritizes avoiding a crease. During transfer, the last target locks until the programmed release.

[FACTR 2](https://arxiv.org/abs/2606.12406) introduced NEXT, which [learns unloaded joint effort](https://arxiv.org/html/2606.12406v2#S4) and compares it with measured effort to estimate external torque. We borrowed the residual idea for the elbow. Our command-only unloaded model, active jaw sensing, supervised slip detector and grip forecasts are separate work. The paper does not establish SO-101 slip detection.

### What the simulation knows

The lab runs MuJoCo on the Cyberwave station export. A common airborne checkpoint is followed by 325 shared ticks. The three controllers begin at tick 0. The challenge softens the walls at tick 110, restores them at 1,720, lowers friction at 2,035 and starts transfer at 2,430. The model receives no schedule, intervention flag, clock, slider setting, carton pose, optical reading, true contact force, unrounded velocity or damage flag. The viewer, training collector and evaluator can inspect those quantities. The physical scene is stored separately from the policy.

The [12-node carton](FOLDING.md) is free to fall. A crease requires actual shortening and force from both fingers above the wall limit. Lowering the limit also increases compliance. A brittle object whose strength changes without any detectable cue may break before the robot can react. The [material rates and scoring rules](ADAPT.md#what-the-simulator-changes) are shared with the earlier experiment. A dent starts at 0.5 mm permanent set and a crush at 11 mm. Damage takes precedence over a later drop. Delivery requires maintained contact through landing, clearance, no stray collision, release and stable upright support on the target.

## When does it work?

### Closed-loop controls

We selected the featured sequence during development. A timed controller could memorize it. For the other comparisons we froze the model and used new schedules, new simulated trajectories and independent physics for each controller. One randomized group draws weights from 90–123 g, wall limits from 3.80–4.50 N and final friction from 0.22–0.27. A paired control uses the same timing, mass and walls with friction held at 0.70. These trials test a friction change on relatively sturdy walls. They are easier than the combined demonstration.

| Simulated deliveries | Full policy | Ignore warnings | Separately trained without current |
| --- | ---: | ---: | ---: |
| 40 new lifts with softening walls and then falling friction | **37** | 5 | 4 |
| 60 new lifts with falling friction | **52** | 10 | 10 |
| 60 paired high-friction controls | 60 | 60 | 60 |
| 30 mass and friction combinations, 100–180 g | **19** | 10 | 10 |
| Reversed order of changes | 1 | 0 | 0 |
| 180 g, friction 0.22 and 1.50 N wall limit together | 0 | 0 | 0 |

- The [40 combined trials](results/motor_combined.json) vary the mass (90–123 g), softened wall limit (1.50–1.80 N), restored limit (3.80–4.50 N), friction (0.22–0.27) and timing of all four interventions. The order and geometry stay fixed. All 34 lifts with measured movement before transfer produced an alert after or at onset. Responding saved 32 cartons that would otherwise have fallen. None of the 40 high-friction controls raised a warning and all were delivered. The fixed requests of 1.40, 2.10 and 3.20 N each failed all 40 changing-friction trials. This additional test was run after the models were frozen.
- Across the 34 combined lifts with a warning, the median time from first measurable slip to the alert was **160 ms** (range 80–1,300 ms). In the 34 paired runs that ignored the warning, the median time from alert to contact loss was **595 ms** (range 370–1,060 ms). The first number measures detection delay. The second measures the time available to act in those simulations.
- The combined test had **three misses**. At 123 g and friction 0.23 the arm twice detected slip, tightened to 3.40 N and lost contact anyway. At 95 g one carton slipped away during transfer after decisions stopped. [Replay the first missed catch](https://filobayesian.github.io/squeeze/adapt/?case=miss#run=464.123.70.180.0,1815.123.70.440.0,2327.123.23.440.0,2825.123.23.440.1) · [Replay the transfer failure](https://filobayesian.github.io/squeeze/adapt/?case=transfer#run=460.95.70.168.0,1641.95.70.389.0,1991.95.25.389.0,2438.95.25.389.1)
- Of the 60 falling-friction lifts, 49 crossed the movement threshold while still held. The full model warned in 47, with no warning preceding the threshold. **42 of those 47** were delivered. Four slipped away despite a warning and one was dented. Two threshold crossings went undetected. A further carton lost contact without crossing the threshold while held. The 10 cases that needed no warning also succeeded with the response off. All 60 paired controls were quiet.
- Of the 52 successful deliveries, 51 had effectively zero permanent compression. Reversing the sequence left a small crease below the 0.5 mm dent threshold. The controller handles neither arbitrarily fast slips nor simultaneous overload and fragility reliably.
- On the selected sequence, **0/53** fixed requests at 0.05 N spacing across 0.80–3.40 N delivered intact. There were 21 drops, 23 dents and 9 crushes. **0/128** fixed jaw targets from −110 to +17 counts delivered intact. There were 17 drops, 90 dents and 21 crushes. The fixed-force controls use the common pulsed regulator. Fixed positions bypass it until release. This is a finite sweep in one scene.
- For the featured lift, rerunning the feedback loop in a separate process at 1, 0.5 and 0.25 ms physics steps preserved the outcome each time. The enabled arm delivered without a crease. With warnings ignored the arm dropped the carton. The sensor rate was always 100 Hz.

[All 602 rollouts](results/motor_stress.json) · [Every fixed trial](results/motor_sweep.json) · [Independent closed loop](results/motor_loop.json) · [Native replay](results/motor_replay.json) · [Warnings ignored](results/motor_disabled.json)

### Does the physics step change the result?

We repeated the same 40 lifts and paired controls with smaller MuJoCo integration steps. The motor loop stayed at 100 Hz, the grip decision at 10 Hz and the weights stayed frozen. These are repeated measurements of the same scenarios. They do not enlarge the test set.

| Physics step | Delivered with response | Delivered ignoring warnings | Warned after slip began | False warnings on matched controls |
| --- | ---: | ---: | ---: | ---: |
| 1 ms, live demo | 37/40 | 5/40 | 34/34 | 0/40 |
| 0.5 ms | 36/40 | 5/40 | 34/34 | 0/40 |
| 0.25 ms | 36/40 | 6/40 | 33/34 | 0/40 |

**34 of the 40 cartons were delivered at all three step sizes.** Five changed outcome at least once. For example, the linked 123 g miss (trial 203) succeeded only at 0.5 ms. Trial 224 fell at every step size. The featured lift always produced its first warning at 26.05 s and delivered intact. When warnings were ignored it lost contact 0.53–0.58 s after the warning.

The [244 additional simulations](results/motor_refined.json) include both versions of the featured lift at each finer step. In a separate check, [native MuJoCo](results/motor_native_misses.json) ran the original three misses at all three steps with the response on and off. A second process calculated the grip solely from motor packets. All 18 runs agreed with the browser engine on first measurable slip, first warning and any loss before transfer. Small differences in contact dynamics can change whether a marginal catch succeeds.

### Detection and forecasting are different tests

On **26,231 held-out 100 ms decisions** the detector fired on 645 of 1,064 moving windows and 9 of 25,167 other windows. The position-only detector fired on 126 moving windows and 80 others. Each window uses 600 ms of history, so adjacent observations overlap. A single timely warning can be enough for a whole lift. The per-window recall of 61% is an important limitation.

For action learning we saved 510 supported and 150 moving grasps. Each was restored for 27 interventions. All branches from a given origin stayed together when splitting the **17,820 outcomes** into training and validation. With true material inputs and the collection group’s sliding label, the action model correctly classified 2,435 of 2,565 held-out actions, with 54 false-safe and 76 false-unsafe calls. This isolates prediction quality under favorable inputs.

With estimated materials on **90 fresh supported grasps**, the end-to-end forecast correctly classified 2,026 of 2,430 actions, with 273 false-safe and 131 false-unsafe calls. Its chosen action stayed in contact in 87 and met both limits in 79. The best single fixed force selected in hindsight passed 78. Continuing the collection force passed 85. That last reference benefits from privileged material information used to establish a viable initial grip. These are one-time 1.2 s holds under constant conditions. The adaptive advantage here is small. [One-step results](results/motor_fresh.json) · [Training and splits](../training/README.md#train-the-motor-only-controller)

### What if current is one sample late?

[Read together](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=fresh) · [Delay just current by 10 ms](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=lag) · [Keep the delay and estimate it from the motors](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=aligned)

The [FEETECH STS memory table](https://github.com/ftservo/ftservo-wiki/blob/main/docs/en/reference/parameter/memory-sts.md#reg-69) specifies motor phase current in steps of **6.5 mA** with a direction bit. The standard demo uses **10 mA** as the model's input unit. In this additional test we take the simulated effort before any rounding, apply the same assumed 1 N·m/A, quantize to 6.5 mA, set the direction bit, then convert the magnitude back to the model's units. These are simulated sensor words. We kept the model, Cartesian path, servo and 40 test schedules unchanged.

| Simulated current at 100 Hz | Delivered | Ignored warnings | Warnings on 40 quiet controls |
| --- | ---: | ---: | ---: |
| In sync with position | 36/40 | 5/40 | 0/40 |
| One sample late | 6/40 | 0/40 | 39/40 |
| One sample late, paired with the matching command and position | 37/40 | 5/40 | 0/40 |
| Mean of the current and previous magnitudes | 17/40 | 0/40 | 32/40 |

The one-delivery difference between synchronized and corrected feedback is too small to treat as an advantage. The useful comparison is 6 versus 37 with the same injected lag. In the corrected runs, 34 of 35 measured slides before transfer were detected. The median time to detection was 170 ms. There were no early warnings on these 40 trials.

**On the featured lift**, the delayed reading made the detector warn 1.99 seconds **before** measurable slip. It later dropped the carton. Keeping the same delay and matching each reading to the previous position and command gave an alert **140 ms after** the first measurable slip. The arm raised the grip from 2.10 to 3.40 N and delivered intact. Open **Slip signal** to check the timing after landing. Only the evaluator can measure carton motion.

**The controller receives no delay value.** The synchronous and corrected trials use the same timing estimator. The other two rows disable it to measure the effect of uncorrected timing and smoothing. In the first five gripper pulses it compares the magnitude of the jaw encoder error to gripper current at offsets of 0, 10, 20, 30 and 40 ms. It keeps the offset with the highest correlation if it reaches 0.70 and exceeds the next best by 0.15. An inconclusive result leaves the stream unchanged. It assumes one fixed delay for both currents throughout the lift.

On the delayed lift, the highest correlation was 0.936 at 10 ms. At tick *k* the observer therefore pairs the arriving current with the position, command and force request from tick *k–1*. It cannot act on the decision until *k+1*. The gripper servo still uses the latest encoder reading. The injected delay repeats the first current sample once at startup. The detector waits one extra tick for each corresponding current, giving 237 decisions in 2,430 ticks instead of 238. The model weights, slip threshold and physical trajectory commands stay the same.

The 40 schedules share an initial grasp. We separately [tested timing recognition](results/motor_timing.json) on 347 different held-out simulated motor recordings. We chose one 50-sample window per recording and injected all five delays into each. The estimator recovered the right offset on 1,735 of 1,735 clean windows. Adding uniform integer noise up to one bin gave 1,733 correct and two inconclusive estimates. With a held 50 Hz reading, 639 were correct, 311 wrong and 785 inconclusive. The windows are repeated views of 347 episodes. These counts measure timing estimation alone, separate from slip detection or successful delivery.

These tests do not establish the timing, filtering or torque constant of a real motor. Even a small time offset can make a change in the arm's own command look like motion of the object. Independent measurements of sensor timing matter as much as the register format here. The fourth row is a sensitivity test with a simple two-sample average. It makes no claim about the actual servo's internal filter.

[All 488 simulations](results/motor_register.json) · [Independent check at three physics steps](results/motor_native_register.json) · [Passive recording guide](../hardware/README.md)

## What a real SO-101 would need

The [SO-101](https://huggingface.co/docs/lerobot/so101) [follower implementation](https://github.com/huggingface/lerobot/blob/main/src/lerobot/robots/so_follower/so_follower.py#L69-L74) uses six STS3215 motors. The [LeRobot register map](https://github.com/huggingface/lerobot/blob/v0.4.4/src/lerobot/motors/feetech/tables.py#L74-L86) lists `Goal_Position` (42), `Present_Position` (56) and `Present_Current` (69). The [model mapping and resolution](https://github.com/huggingface/lerobot/blob/v0.4.4/src/lerobot/motors/feetech/tables.py#L169-L182) specify 4,096 counts per turn. The [default observation loop](https://github.com/huggingface/lerobot/blob/main/src/lerobot/robots/so_follower/so_follower.py#L151-L155) reads motor positions. Getting current requires an additional [bus read](https://github.com/huggingface/lerobot/blob/main/src/lerobot/motors/motors_bus.py#L1067-L1099).

**We still need to measure the register’s actual refresh rate, noise, scaling and sensitivity to slip.** The simulation assumes a fresh measurement at 100 Hz. The [STS table](https://github.com/ftservo/ftservo-wiki/blob/main/docs/en/reference/parameter/memory-sts.md#reg-26) lists positive and negative deadbands. Deadband, stiction, backlash or filtering may absorb the small pulses in the actual gripper. MuJoCo’s actuator effort is an imperfect proxy for motor current. The pulses, pressure calibration and simulated torque cap have not been tested on hardware.

We held the previous current value between updates while retaining 100 Hz positions and commands. The default observer failed the combined challenge in **all 21 sampling phases** across 50, 25, 20 and 10 Hz. We separately refit the observer for two rates, keeping the action model, empty-arm LSTM and controller unchanged. The refits are available under [benchmark/weights](weights/).

| Current refresh | Combined challenge, default | Combined challenge, refit | New friction trials, refit | Same trials, response off | False warnings on matched controls, refit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 50 Hz | 0/2 | 2/2 | 22/24 | 4/24 | 0/24 |
| 25 Hz | 0/4 | 0/4 | 22/24 | 4/24 | 0/24 |

These are all phases of a regular sampling clock on the same challenge, plus 24 simpler randomized conditions per rate. There is no network jitter or real electronic filtering. The two 50 Hz successes retained small creases below 0.04 mm. For the default 100 Hz model, independent integer noise up to ±1 bin gave 24/24 deliveries and no warnings in 24 quiet controls. At ±2 bins the challenge still passed 24/24, with three early warnings and three false alarms in the matching controls. Only five of eight delayed-feedback trials passed. [All 258 follow-up runs](results/motor_rates.json) · [Perturbations](results/motor_stress.json)

The next hardware check is a passive recording from an already managed arm. The [recording guide](../hardware/README.md) shows how to check the timing. [telemetry.py](../hardware/telemetry.py) calls only raw register reads on a bus supplied by its owner. It neither opens a serial port nor commands motion. We tested the helper against a fake bus. Log the separate host timestamps, determine actual refresh and calibrate encoder direction and current against free motion before interpreting any values. The host can poll faster than the motor updates. Raw hardware logs cannot be passed directly to the simulator’s policy.

For a real validation, label starts of slip independently, for example by reviewing synchronized video offline. Keep that measurement out of the controller. Hold out entire cartons, payloads and recordings. Report lead time to loss, missed slips, false warnings on stable grasps and damage alongside delivery. Start by scoring recordings offline. The model weights here are for simulation only.

## Replay a motor log

In **Slip signal**, use **Save motor log**. A separate [verification worker](../web/motor-check.worker.js) already does the check in the browser. The standard log contains only an initial jaw count, a response switch and the ordered readings from tick 0 until the grip locks. Both the synchronized and delay-corrected STS tests set `alignCurrent` to true. This enables timing estimation. The log does not include the injected delay or timing profile. The `request` field is the previous decision after the servo’s rate limiter. The replay reconstructs it and each jaw target from prior readings and controller memory. Altering either field or adding a marker fails the check. Joint commands for the rest of the arm are given. This test verifies grip decisions. It takes the arm trajectory as given.

[Download the standalone replay ZIP](https://filobayesian.github.io/squeeze/motor-replay.zip) and extract it. With Node installed, run from the extracted `Squeeze-motors` folder or the project root. No MuJoCo, Python, npm installation or external service is needed to reproduce the decisions. The first command summarizes the warning. The second saves all predictions.

```sh
node web/replay-motors.mjs --summary benchmark/results/motor_log.json
node web/replay-motors.mjs benchmark/results/motor_log.json > decisions.json
```

For the [included log](results/motor_log.json), the summary shows 238 decisions, first warning tick 2279, score 0.6989476… and force request 3.4. Replace the log path with your download for a custom run. **Save run data** in the prediction panel is a separate, richer download for physics checks. It contains privileged measurements for analysis. Never feed that file to the policy.

## Reproduce the tests

Use [the Python environment](README.md) and Node with the locked dependencies. The first command installs the browser simulator. The next one produces the full trace used by the channel and native checks.

```sh
npm ci --prefix web --ignore-scripts --no-fund --no-audit
node web/check-motor.mjs
node web/motor-channels.mjs
python benchmark/audit_adapt.py runs/motor/trace.json --refine --out runs/motor/audit.json
python benchmark/audit_adapt.py runs/motor/disabled.json --out runs/motor/ablated.json
python benchmark/motor_loop.py --out runs/motor/loop.json
python benchmark/motor_loop.py --register aligned --out runs/motor/word-aligned.json
node web/sweep-motor.mjs 4 runs/motor/sweep.json
node web/stress-motor.mjs 4 runs/motor/stress.json
node web/stress-motor.mjs 4 runs/motor/rates.json --slower
node web/stress-motor.mjs 4 runs/motor/combined.json --combined
node web/stress-motor.mjs 4 runs/motor/refined.json --refine
node web/stress-motor.mjs 4 runs/motor/register.json --register
python benchmark/motor_loop.py --events runs/motor/combined.json --trial 203 --out runs/motor/miss-203.json
python benchmark/evaluate_adapt.py --motor --jobs 4 --out runs/motor/fresh.json
python -m unittest discover -s tests -v
```

To repeat the other timing checks, replace `aligned` with `fresh`, `lag` or `mean` and choose a new output file. The additional native checks use indices 203, 224 and 273 from the combined report. Replace the trial number and output file in the command above to inspect each case. The replay accepts a final partial pulse when the trajectory crosses between two model decisions.

Run `python training/check_timing.py --out runs/motor/timing.json` on the saved observation, transition and pulse datasets to check the timing estimates. The [independent Python cross-check](../training/check_motor.py) also needs the training dependencies. Across all 238 decisions, all 77 pulse features agreed within 1.1 × 10⁻¹⁴ and the full model’s maximum slip-score difference was below 3 × 10⁻⁸. [Reproduction errors](results/motor_parity.json) · [Rebuild the models](../training/README.md#train-the-motor-only-controller) · [Record the film](../film/README.md#motor-feedback-and-slip-recovery)
