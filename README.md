# Squeeze

**Can an SO-101 feel a carton slipping through its fingers?**

[Run the motor-only demo](https://filobayesian.github.io/squeeze/adapt/?demo=1) · [Watch 33 seconds](https://filobayesian.github.io/squeeze/motor-grip.mp4) · [Ignore slip alerts](https://filobayesian.github.io/squeeze/adapt/?demo=1&response=off) · [Change the carton yourself](https://filobayesian.github.io/squeeze/adapt/)

[![Two simulations begin at the same slip warning. Keeping the old grip drops the carton. Increasing the grip catches it.](docs/assets/motor-fork.jpg)](https://filobayesian.github.io/squeeze/adapt/?demo=1)

A **100 g** carton softens, stiffens again and then gets slippery. The 3.20 N grip crushes it while the walls are weak. The 1.40 N grip loses it when friction falls. The middle arm relaxes, feels the start of a slide and tightens in time to land on green with no permanent crease.

Open **Slip signal → Test the old grip**. Both simulations start at the moment of the warning. Keeping the **2.10 N** request loses contact in **0.53 s**. Raising it to **3.40 N** catches the carton after another **2.18 mm** of travel. The gripper encoder reported the same count as it did 400 ms earlier. The pattern of motor current had changed.

The controller only receives motor positions, its commands and simulated elbow and gripper current. A network trained on empty-arm motion estimates how much effort the elbow would need without the carton. We borrowed this idea from [FACTR 2](https://arxiv.org/html/2606.12406v2#S4). Our separate slip detector reads the response to small pulses of the gripper. A learned model forecasts what each of 27 grips would do over the next 1.2 seconds.

In [40 new simulated lifts](benchmark/results/motor_combined.json) with changing walls and friction, the full model delivered **37** cartons. The same controller ignoring slip warnings delivered **5**. A separate model trained on positions and commands alone delivered **4**. There were no alerts in the 40 matching controls that kept friction high. Repeating those same 40 lifts at each of [two finer physics steps](benchmark/MOTOR.md#does-the-physics-step-change-the-result) gave 36 deliveries each time with the response enabled. We also tested [181 fixed settings](benchmark/results/motor_sweep.json) on the featured sequence. None delivered intact.

[Replay a missed catch](https://filobayesian.github.io/squeeze/adapt/?case=miss#run=464.123.70.180.0,1815.123.70.440.0,2327.123.23.440.0,2825.123.23.440.1) · [Download the standalone replay](https://filobayesian.github.io/squeeze/motor-replay.zip) · [Check the motor readings](benchmark/MOTOR.md#does-the-current-actually-matter)

**Which reading triggered the warning?** [Swap gripper current between two recordings](https://filobayesian.github.io/squeeze/signal.html). The same model runs again from just the motor data. When we repeated those 40 schedules with identical commands, all 89,052 jaw readings matched. Swapping the gripper current cleared all 34 original alerts and moved 33 to the other recording. Swapping elbow current moved none. [See the exception](https://filobayesian.github.io/squeeze/signal.html?pair=6) and try the gripper swap there too. This tests the detector on mixed inputs. The physical delivery test is separate.

**Can a 10 ms delay cost a catch?** Try [late current](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=lag), then [let the arm estimate the delay](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=aligned). Both simulate the same delay using the STS current format. Using five gripper pulses to estimate the delay and pair each reading with its corresponding command raised deliveries from 6 to 37 in [40 paired tests](benchmark/MOTOR.md#what-if-current-is-one-sample-late).

**This is a simulation result.** The current signal is a quantized estimate from MuJoCo actuator effort. The real motor electronics, delays and gearbox still need measurement. At slower refresh rates the same detector can fail. The [experiment notes](benchmark/MOTOR.md) include all trials, misses, assumptions, the [motor log you can replay without a simulator](benchmark/MOTOR.md#replay-a-motor-log) and the [earlier optical baseline](benchmark/ADAPT.md).

## The original two-package test

[Change the weight mid-lift](https://filobayesian.github.io/squeeze/lift/) · [Set up both packages](https://filobayesian.github.io/squeeze/parcels/) · [Watch 60 seconds](https://filobayesian.github.io/squeeze/squeeze.mp4) · [Watch 26 seconds on a phone](https://filobayesian.github.io/squeeze/short.mp4) · [Read the one-page brief](https://filobayesian.github.io/squeeze/Squeeze.pdf) · [Inspect the results](RESULTS.md)

Which would you squeeze harder, the **150 g apple carton** or the **75 g parcel**? The robot picks the lighter parcel. Both cross the divider intact. At **0:30** we swap the two jaw commands. The parcel falls its own height. Watch the printed apple crease as the carton lands.

[The filmed pair](benchmark/results/showcase.json) uses two selected sizes. The crease illustrates measured wall compression. In the separate [matched experiment](https://filobayesian.github.io/squeeze/twins/), only one material property changes at a time.

We built Squeeze to test a specific idea about world models. After one small interaction, can an arm predict how the same object will respond to an action it hasn’t tried? Here the action is a jaw position. The predictions include finger load, wall movement and lift height. We can test each one by restoring the same simulated world and trying a different grip.

In the original benchmark, a simulated **SO-101** probes the carton, puts it down and withdraws. The model sees six joint angle histories and the pickup side. It chooses one continuous grip or declines. The arm must pick the carton up again, clear the divider and leave it upright on the far pad. A wall moving inward by 1 mm counts as a dent.

Filippo Gombac and Vittorio Garavelli · Cyberwave Builders, Cohort 3 · Simulation track

## Change the weight in midair

[Try the live lift](https://filobayesian.github.io/squeeze/lift/) · [Replay the changes](https://filobayesian.github.io/squeeze/lift/#run=0.100,405.180,825.100,1185.180,1545.180p) · [Watch 24 seconds](https://filobayesian.github.io/squeeze/mid-lift.mp4) · [Model and tests](benchmark/LIFT.md)

Choose **Add 80 g** while both arms hold the same 100 g carton. On the left, the original grip slips. On the right, a neural network estimates how much effort the elbow would need with an empty hand. The difference from the actual motor reading tells a second model when to reconsider the grip. The slider changes the simulated mass. Only arm readings reach the controller.

Open **See predictions** and click **Test all 3 grips**. At 180 g the original jaw setting slips 70.29 mm in the next 1.4 seconds. The robot’s choice slips 0.04 mm. The tightest setting leaves a permanent 0.20 mm dent. Each test starts from the same saved grasp on the right. Try **Back to 100 g** to see it ease off, then **Place on green**.

The demo changes mass at up to 55 g/s, like filling a carton. Friction stays at 0.70 and permanent compression begins above 4 N. A firmer fixed grip also delivers every tested weight. On a 100 g hold it uses 3.00 N where the adaptive grip uses 1.96 N. [Read the controls and limitations](benchmark/LIFT.md#what-the-tests-show).

## Try to break it

[Set up both packages](https://filobayesian.github.io/squeeze/parcels/). Drag the sliders or type a weight, friction coefficient and wall resistance for each object. **Test both packages** runs two fresh test lifts. Open **How did it choose?** to explore 141 forecast positions per object and download the joint readings. **Run both pickups** compares predicted and measured force per finger. The robot can also skip either object.

**[Change only fragility](https://filobayesian.github.io/squeeze/parcels/?demo=fragility)** · **[Watch 24 seconds](https://filobayesian.github.io/squeeze/fragility.mp4)**

A 100 g carton starts 22 mm wide, with friction 0.70. On the stronger carton the arm can squeeze up to a 6 N limit before the walls start to give. Lower the limit to 2.4 N. The robot tests it, releases it and chooses a gentler grip. Both replays start from that exact same state.

| Closing torque limit | Peak squeeze | Final width | Result |
| --- | ---: | ---: | --- |
| Old grip · 289 mN·m | 2.93 N | 9.2 mm | Crushed before takeoff |
| Same old grip, open early | 2.76 N | 17.0 mm | Dented on white |
| New grip · 157 mN·m | 2.15 N | 22.0 mm | Intact on green |

[Open early](https://filobayesian.github.io/squeeze/parcels/?demo=fragility#release) to interrupt the old grip. [Watch the nine-second comparison](https://filobayesian.github.io/squeeze/open-early.mp4). The force drops to zero and the dent stops growing. Choose **Show physics** to see the mesh and both finger forces, or **Your grip** to choose a torque limit.

MuJoCo simulates a free deformable mesh. [Our material rule](benchmark/FOLDING.md) lets a compressed edge stay shorter only while both finger forces exceed the limit. The limit also controls stiffness. We selected this simulation example after testing. It uses a separate encoder model and has no real carton calibration. [Try the weakest carton](https://filobayesian.github.io/squeeze/parcels/?demo=fragility&strength=0.9) to see the robot decline a pickup. The [single-wall dent test](https://filobayesian.github.io/squeeze/parcels/?demo=dent) is still available.

**[Change only friction](https://filobayesian.github.io/squeeze/parcels/?demo=friction)**

Lower the 75 g parcel’s friction from 0.60 to 0.30. At 29.25 mrad it arrives intact. The earlier 20.04 mrad grip drops it back on the white pad. Both guided experiments have one slider. Use **Before & after** to check the original delivery, then **Old vs new** to compare commands on the changed object. The [parcel checks](tests/test_parcels.py) and [folding checks](tests/test_folding.py) replay these interventions at four time steps.

**Two packages** gives you the six independent controls. Choose **Setup** to edit the settings and **Previous grip** to try an earlier choice after a new test. **Robot grips** shows the two original attempts. **Swap grips** trades the commands. **Compare** plays both attempts for the selected package. **Your grip** lets you try a jaw position from the same release. You can jump to any available step, including straight from setup.

1. **[Change just friction](https://filobayesian.github.io/squeeze/twins/?axis=mu&pair=5).** Probe both cartons. Try their own grips, then swap. The same slippery carton that crossed the divider now slips. Change the pair number or isolate mass or wall resistance instead.
2. **[Choose a carton](https://filobayesian.github.io/squeeze/live/).** Set all three properties or take a blind draw. Make your own prediction. Try another jaw position or request a force per finger. Each pickup runs locally in WebAssembly.
3. **[Find the model’s worst miss](https://filobayesian.github.io/squeeze/film/#failure).** On the default carton choose **Probe carton → Test 15 grips → Wall travel**. Replay grip 7. The carrying force prediction was within 0.01 N, then the carton tipped over.
4. **[Ask for two forces](https://filobayesian.github.io/squeeze/lab/#goals=197).** Compare the continuous controller with eight preset positions on the same recorded test. Try trial 165 for a case the presets won.

The two packages, live lab and matched pairs run new MuJoCo simulations. The [landing page slider](https://filobayesian.github.io/squeeze/#experiment) and [trial explorer](https://filobayesian.github.io/squeeze/lab/) use recorded outcomes. The public demo needs no account. A recent browser with WebGL 2 and WebAssembly is recommended.

## What we learned

| Question | Comparison | Intact deliveries or successful cartons |
| --- | --- | ---: |
| Does the grip depend on friction? | Own grip vs grip from a carton differing only in friction | **737 vs 418** of 746 deliveries |
| Does precision help an ordinary pickup? | Continuous vs eight fitted jaw positions | **796 vs 791** of 1,024 |
| What if both force requests must be met? | Continuous vs eight positions | **182 vs 77** of 1,024 |
| Can a direct network match the planner? | Forecast and search vs direct grip regression | **182 vs 182** of 1,024 |

The first row includes the 373 of 512 matched pairs where both probes passed and both grips were chosen. Counting all 1,024 recipients, including declines, gives 810 vs 419. The other rows use a separate sample. Both force requests must end in intact deliveries within ±0.10 N per finger. All methods share the planner’s attempt decisions. Only 312 cartons got two attempts. Declines and infeasible requests count as misses.

The clearest result is that exchanging grips between otherwise matched cartons causes many failures. Continuous control also helps with precise requests. **We found no advantage over direct regression on that task.** What the forward model gives us is a prediction we can inspect at any candidate grip, including grips it would never choose. [See the controls, uncertainty and failures](RESULTS.md).

## Run it locally

**To run the interactive demo offline**, run `python3 web/rehearse.py` from the repository root. It opens the two-package experiment in your browser. The prebuilt site needs only Python’s standard library and a modern browser. [Make a portable demo ZIP](web/#rehearse-offline).

**To rerun the native experiments**, use the frozen model and portable Cyberwave scene in this repository. Use Python 3.11 in a fresh environment. No training, GPU, robot, credentials or cloud compute are needed.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r benchmark/requirements.txt
python benchmark/showcase.py --audit --out runs/packages
python benchmark/crush.py --out runs/folding
python benchmark/simulate.py --trial 197 --controls --out runs/force
python benchmark/verify_physics.py
```

Open `runs/packages/tall/report.json` and `runs/packages/short/report.json`. Each includes the forecast, release fingerprint and outcomes for both actions. Output directories must be new. For your own carton, choose a mass in grams, friction coefficient and wall yield force in newtons.

```sh
python benchmark/simulate.py --carton 150 0.60 1.80 --at 19.83 22.32 --goals 1.50 5.00 --out runs/custom
python -m unittest discover -s tests -v
```

| Where to go | What you can do |
| --- | --- |
| [Benchmark](benchmark/) | Inspect joint and contact logs, restore a release, score policies and recreate the Cyberwave scene |
| [Training](training/) | Refit the networks or regenerate probes and counterfactual branches from physics |
| [Offline reviewer kit](Squeeze/) | Verify frozen predictions and scores with NumPy alone |
| [Browser implementation](web/) | Build the WebAssembly lab and serve the static site |
| [Film](film/) | Rebuild the main film, phone edit, fragility test and missed landing from simulated poses |

We also [regenerated the training measurements and refitted the models from the exported scene](training/#what-we-reproduced). All 48 model arrays and the three fitted grip menus matched our reference run.

## Enter your own policy

We included [16 example probes](benchmark/example/probes.jsonl). Your policy only needs to return three jaw positions per carton, one ordinary pickup and two force requests. Replace `choose` in [policy.py](benchmark/policy.py) or generate the same JSON lines in any language. The grader runs the submitted actions in MuJoCo without importing participant code.

```sh
mkdir -p runs
python benchmark/policy.py < benchmark/example/probes.jsonl > runs/entries.jsonl
python benchmark/challenge.py grade benchmark/example runs/entries.jsonl
```

For a fresh blind evaluation, [generate a new set of probes](benchmark/#compare-your-own-policy).

## What this experiment covers

We exported the SO-101 and workstation from Cyberwave and ran **local MuJoCo simulations** in Python and the browser. The [scene receipt](benchmark/results/cyberwave.json) records our comparison with a fresh private export. The [portable scene](benchmark/scene/) omits private labels. No physical arm was tested.

The main material benchmarks hold geometry fixed. The two packages in the film vary in height and length while keeping the same 22 mm span between the fingers. Mass, friction, wall resistance and small placement errors vary. A passive wall gives before it crosses the dent threshold. A brittle object could break without giving any detectable warning. The actuator model supports finer commands than a whole encoder count. Feedback rate matters. [See the simulated transfer tests](benchmark/#what-if-the-encoders-report-less-often).

## Ideas we built on

- [FACTR 2: Learning External Force Sensing for Commodity Robot Arms Improves Policy Learning](https://arxiv.org/abs/2606.12406) inspired our [elbow torque estimator](training/free_elbow.py). We trained it on simulated empty-arm motion and coupled it to our own counterfactual grip model for the mid-lift experiment.
- [More Than a Feeling: Learning to Grasp and Regrasp using Vision and Touch](https://arxiv.org/abs/1805.11085) motivated predicting how a grasp adjustment changes an outcome. Our test uses encoder histories, with an explicit release before regrasping.

Original code is available under the [MIT License](LICENSE). See [third-party credits and licences](THIRD_PARTY.md) for the arm, engine, renderer and typeface.
