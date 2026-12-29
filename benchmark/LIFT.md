# Can the SO-101 feel a carton getting heavier?

[Try the live lift](https://filobayesian.github.io/squeeze/lift/) · [Watch the 24-second recording](https://filobayesian.github.io/squeeze/mid-lift.mp4) · [Run the same sequence](https://filobayesian.github.io/squeeze/lift/#run=0.100,405.180,825.100,1185.180,1545.180p)

One fixed jaw setting passes the weight-only task. The [motor-only grip challenge](MOTOR.md) changes wall strength and friction during one lift and tests 181 fixed settings. [Run that challenge](https://filobayesian.github.io/squeeze/adapt/?demo=1).

Wait for the two 100 g cartons to rise. Press **Add 80 g**. Both simulated arms receive the same load. The left arm keeps its jaw target. The right arm adjusts it from its motor readings. The graph shows the squeeze, measured at the fingers. Try **Back to 100 g** before choosing **Place on green**.

The slider changes the physical mass of the carton. The controller never receives the requested weight, the actual weight, a weight-change event, finger forces, slip, object pose or a damage reading. It receives arm motion, measured elbow effort and jaw angle. The simulator scores each outcome independently.

## Try three futures from one grasp

At 180 g choose **See predictions** and **Test all 3 grips**. Use the end of the time slider after the first fill. The default trial is the tightest setting. The browser restores the right arm, its current grip and the deformable carton into a separate MuJoCo world before each test. Each grip runs for 1.4 seconds with the current mass held constant. The original run stays paused.

| Grip | Predicted slip | Measured slip | Measured peak | Permanent compression | Contact |
| --- | ---: | ---: | ---: | ---: | --- |
| Original · 17.00 mrad | 65.47 mm | 70.29 mm | 3.26 N | 0 mm | Lost |
| Chosen · 13.55 mrad | 0.05 mm | 0.04 mm | 3.33 N | 0 mm | Held |
| Tightest · 9.00 mrad | 0.04 mm | 0.04 mm | 4.33 N | 0.20 mm | Held |

[See all 12 measured branches and their forecasts](results/lift_branches.json). A smaller angle closes the jaws. Slip measures how far the carton moves down relative to the finger pads, including travel after it falls. The original command in this table starts from the adaptive arm's saved grasp. In the main view the fixed arm has already dropped its carton by this point. A branch peak only covers its 1.4 second window. The delivery peak includes the full crossing and release.

## What the tests show

In the [single fill](https://filobayesian.github.io/squeeze/lift/?grams=180&deliver=1) the mass starts changing at 4.05 s. The first changed jaw command reaches the servo 0.25 s later. The fixed arm loses contact 1.85 s after filling begins. The adaptive arm delivers the carton with a peak of **3.67 N** and no permanent compression. When we feed it the unchanging 100 g arm readings during the same 180 g trial, both arms drop the carton. This checks that the controller responds to the sensors.

| Control at the start of filling | Delivered across 80–180 g | Mean squeeze at 100 g |
| --- | ---: | ---: |
| Keep the 17 mrad pickup target | 56 / 101 | 1.96 N |
| Keep a firmer 13.55 mrad target | 101 / 101 | 3.00 N |
| Adjust using motor feedback and grip forecasts | 101 / 101 | 1.96 N |

We selected the firmer comparison using the adaptive arm's final 180 g target. It works across this range. The benefit here is reducing squeeze at low load while retaining enough grip when the weight rises. At 100 g the adaptive arm uses about 35% less force than this firmer setting. Each mean covers the last 0.4 seconds before transfer. At 180 g the adaptive mean is 3.13 N. Removing the added weight reduces it to 2.09 N in the first reversal test.

- [Individual weight tests, the sensor control and 12 extra schedules](results/lift.json) cover every integer slider stop. Each single change starts at control tick 80. The first fixed failure is 136 g. All 12 additional schedules delivered with the adaptive grip.
- [120 additional schedules](results/lift_stress.json) include full reversals with varied timing, changes during filling and sequences with up to nine requests. All delivered with the adaptive grip. The maximum measured squeeze was 3.78 N.
- [Firmer fixed grip and shock test](results/lift_firm.json) include a deliberately abrupt 80 g step in one 10 ms control tick outside the interface. The adaptive arm held, but the peak reached 4.20 N and left 0.054 mm of permanent compression. The live slider models filling or emptying at up to 55 g/s. An impact is a different task.
- [Native replay](results/lift_replay.json) checks both logged command sequences in Python and cross-checks 12 additional grip tests. At the original 1 ms integration step, the worst branch slip difference was under 0.000001 mm. Replaying the same targets at 0.5 and 0.25 ms preserved the fixed drop and adaptive delivery. This is a timestep check on logged commands.

These are deterministic development checks on one simulated 24 × 22 × 45 mm carton, at friction 0.70 and a 4 N yield threshold. They quantify behavior for this motion and model. They do not measure performance on new materials, noisy physical servos or a real SO-101. The [original material experiment](../RESULTS.md) and [fragility comparison](FOLDING.md) address different questions.

## What is learned

**1. Estimate elbow load.** We adapted the NEXT component of [FACTR 2](https://arxiv.org/html/2606.12406v2#S4) to a single simulated elbow. The paper learns free-space motor effort and uses the discrepancy at contact to estimate external torque. We trained our own 24-unit LSTM on 10 minutes of simulated empty-arm motion with joint friction. Each input covers 10 samples at 100 Hz. Shoulder, elbow and wrist pitch angle, velocity, velocity change and two elbow velocity features predict average elbow actuator torque over the most recent control interval. We omit tracking error because the ideal servo law could reveal the answer. The measured effort is withheld from the network and used only to compute the residual.

The free-motion validation set consists of 25 different four-second trajectories. Mean absolute torque error was **3.46 mN·m**, or **2.45 mN·m** after a 200 ms moving average. These are unloaded prediction errors. The model was trained locally in PyTorch. The paper's FIRST imitation-learning stage is outside this experiment. [Training script](../training/free_elbow.py) · [Frozen weights and response data](../docs/assets/lift.pack)

**2. Predict outcomes of alternative grips.** We extended the response-curve approach from the [carton reader](sleeve_reader.py) with new data collected in midair. From 132 airborne states we restored the full integration state and tried 25 jaw targets from 9.0 to 21.0 mrad. These 3,300 simulated futures measure slip, permanent compression, peak squeeze, final holding force and contact loss. A scripted grip keeps the carton airborne during data collection. Starting masses use half-gram offsets. All 25 branches from a given state have the same starting load and motion.

The estimator uses Gaussian weights over filtered load, jaw encoder and elbow angle. It interpolates between the 25 action samples. No future load change is assumed in a forecast. A new sensor reading can change the next forecast. [Data collection](../training/lift_response.py) · [Browser controller](../web/lift-policy.mjs)

**3. Select a command.** The arm makes a small elbow motion of 0.006 rad at 2.5 Hz to reduce the masking effect of static friction. In this lift direction the resisting load is the median of predicted empty effort minus measured effort over the last 200 ms, excluding slow samples and reversals. The arm replans every 50 ms during the weighing phase.

The planner checks 121 candidate angles at 0.1 mrad spacing. It looks for predicted slip at most 0.16 mm, permanent set below 0.025 mm and a weighted contact-loss fraction at most 0.01. It allows up to 1.25 mrad of extra closure from the gentlest qualifying angle to cover response delay. Small load and angle changes are filtered to avoid jitter. Near the initial measured load it returns to the original target. The servo limits jaw target changes to 0.16 mrad per 10 ms. The force readouts come from simulated contacts, independently of the selected angle.

## How the physical comparison works

- The [native setup](lift.py) runs the existing probe and sleeve reader once. It picks a common 150 mN·m pickup cap on the original 10 mN·m grid with at least 5 mN·m above the predicted lower bound. The browser starts from the saved pickup about 1 mm off the pad. Both arms then run live in separate MuJoCo instances. They settle at a common 17 mrad starting jaw target.
- Each change updates the mass and inertia of four bottom nodes on the same twelve-node flex. We recompute model constants with scratch data and preserve all joint positions, velocities, simulation time and compressed rest lengths. This represents a changing payload. It has no liquid flow, slosh or incoming momentum model. See [the simulation code](../web/lift-engine.mjs) and [MuJoCo's runtime model guidance](https://mujoco.readthedocs.io/en/3.17.0/programming/simulation.html).
- Both arms follow the same lift and transfer motion. The lab pauses in midair while waiting for input, resumes during a change and waits for the load to settle before placement. Once the transfer starts, both targets lock until the normal release. A dropped carton stays on the source side.
- The displayed squeeze is the smaller simultaneous pad force. [The material model](sim/folding.py) can retain compression only when both pads exceed 4 N and the flex actually shortens. The delivery grader counts 0.5 mm of permanent set as a dent. Reported compression includes smaller changes. The test scripts also require every normal adaptive lift to stay below 4 N with no permanent set.
- Delivery requires continuous grip up to the landing, positive clearance above the divider, no unintended contact, release onto green and 0.4 s of stable upright support within 15 mm of the target. The web simulation uses the exported Cyberwave workstation and MuJoCo 3.17.0 in WebAssembly. No hardware commands or remote compute are involved.

## Reproduce the experiment

From the repository root with Python 3.11 and Node installed, use the frozen model first.

```sh
python -m pip install -r benchmark/requirements.txt
(cd web && npm ci && npm run build)
mkdir -p runs/lift
node web/check-lift.mjs --trace runs/lift/trace.json --branches runs/lift/branches.json
node web/check-lift.mjs --sweep --jobs 4 --out runs/lift/weights.json
node web/check-lift.mjs --firm --jobs 4 --out runs/lift/firm.json
node web/check-lift.mjs --stress --jobs 4 --out runs/lift/stress.json
python benchmark/audit_lift.py runs/lift/trace.json --refine --out runs/lift/replay.json
python -m unittest discover -s tests -p test_lift.py -v
python web/rehearse.py
```

A JSON download from **See predictions** also works as the input to `benchmark/audit_lift.py`. The download includes any extra comparisons you ran. Its frame indices start at −325 and increment every 10 ms. For a shared link, `#run=0.100,405.180,825.100,1185.100p` uses elapsed ticks from the start, a dot and the requested grams. The final `p` requests placement. Use **Copy run link** to create a schedule.

[Retrain both stages](../training/README.md#learn-the-unloaded-elbow-and-in-flight-grip-response) · [Run the browser checks](../web/README.md#checks) · [Rebuild the film](../film/README.md#mid-lift-screen-recording)
