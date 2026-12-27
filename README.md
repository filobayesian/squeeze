# Squeeze

**How hard should a robot squeeze an object it has never picked up?**

[Set up both packages](https://filobayesian.github.io/squeeze/parcels/) · [Watch 60 seconds](https://filobayesian.github.io/squeeze/squeeze.mp4) · [Watch 26 seconds on a phone](https://filobayesian.github.io/squeeze/short.mp4) · [Read the one-page brief](https://filobayesian.github.io/squeeze/Squeeze.pdf) · [Inspect the results](RESULTS.md)

[![Which needs the tighter grip? The simulated SO-101 probes a tall 150 g apple carton and a short 75 g parcel.](docs/assets/cover.jpg)](https://filobayesian.github.io/squeeze/parcels/)

Which would you squeeze harder, the **150 g apple carton** or the **75 g parcel**? The robot picks the lighter parcel. Both cross the divider intact. At **0:30** we swap the two jaw commands. The parcel falls its own height. Watch the printed apple crease as the carton lands.

[The filmed pair](benchmark/results/showcase.json) uses two selected sizes. The crease illustrates measured wall compression. In the separate [matched experiment](https://filobayesian.github.io/squeeze/twins/), only one material property changes at a time.

We built Squeeze to test a specific idea about world models. After one small interaction, can an arm predict how the same object will respond to an action it hasn’t tried? Here the action is a jaw position. The predictions include finger load, wall movement and lift height. We can test each one by restoring the same simulated world and trying a different grip.

A simulated **SO-101** probes the carton, puts it down and withdraws. The model sees six joint angle histories and the pickup side. It chooses one continuous grip or declines. The arm must pick the carton up again, clear the divider and leave it upright on the far pad. A wall moving inward by 1 mm counts as a dent.

Filippo Gombac and Vittorio Garavelli · Cyberwave Builders, Cohort 3 · Simulation track

## Try to break it

[Set up both packages](https://filobayesian.github.io/squeeze/parcels/). Drag the sliders or type a weight, friction coefficient and wall resistance for each object. **Test both packages** runs two fresh test lifts. Open **How did it choose?** to explore 141 forecast positions per object and download the joint readings. **Run both pickups** compares predicted and measured force per finger. The robot can also skip either object.

**[Change only fragility](https://filobayesian.github.io/squeeze/parcels/?demo=fragility)** · **[Watch 24 seconds](https://filobayesian.github.io/squeeze/fragility.mp4)**

Keep the apple carton at 150 g and friction 0.70. Lower wall resistance from 4.5 N to 1.6 N. The original grip worked on the sturdy carton. Reuse it on the softer one and the sliding wall travels 1.18 mm as the carton touches down, past the 1 mm limit. The new grip delivers it intact at 0.95 mm. The rendered crease illustrates the measured displacement.

This selected stress test uses the same firm option on **both** test lifts. It picks a jaw closure 82% along the model’s preferred range. The range changes from 15.14–27.66 mrad to 18.55–23.78 mrad. The old 25.41 mrad choice now falls outside it. Both pickups of the changed carton start from its exact post-test state. [Reproduce the check](benchmark/walls.py) or inspect the two forecasts in **How did it choose?** The standard setting stays in use for the other demos and the benchmark scores are unchanged.

**[Change only friction](https://filobayesian.github.io/squeeze/parcels/?demo=friction)**

Lower the 75 g parcel’s friction from 0.60 to 0.30. At 29.25 mrad it arrives intact. The earlier 20.04 mrad grip drops it back on the white pad. Both guided experiments have one slider. Use **Before & after** to check the original delivery, then **Old vs new** to compare commands on the changed object. [The native checks](tests/test_parcels.py) replay both interventions at four time steps.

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

- [FACTR 2: Learning External Force Sensing for Commodity Robot Arms Improves Policy Learning](https://arxiv.org/abs/2606.12406) motivated our interest in what commodity arm signals reveal about contact. Squeeze uses its own simulated probe and action-conditioned model.
- [More Than a Feeling: Learning to Grasp and Regrasp using Vision and Touch](https://arxiv.org/abs/1805.11085) motivated predicting how a grasp adjustment changes an outcome. Our test uses encoder histories, with an explicit release before regrasping.

Original code is available under the [MIT License](LICENSE). See [third-party credits and licences](THIRD_PARTY.md) for the arm, engine, renderer and typeface.
