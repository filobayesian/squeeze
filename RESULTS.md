# What can one probe tell a robot?

The most informative test gives the robot **the same carton under two grips**. The first is chosen from the carton’s own probe. The second comes from a carton identical in every controlled respect except one material property. The receiving carton and its post-probe release state are the same in both runs. A gain on this test supports adapting the action to the interaction.

All results are simulated. The material tests use one carton geometry and one robot path. One probe provides 280 samples of six quantized joint positions and the pickup side. A separate evaluator sees privileged physics to measure outcomes. It never picks the jaw command. [Inspect the protocol](benchmark/README.md).

## Can the robot catch a slip using motor feedback alone?

The [current demo](benchmark/MOTOR.md) estimates slip from gripper pulses, elbow and gripper current, encoder counts and the arm’s own commands. The tests below use one simulated robot and one deformable carton geometry. Current comes from quantized actuator effort. Each successful delivery requires lasting contact until landing, release on green and less than 0.5 mm of permanent compression.

| Independent rollouts of the same scenarios | Full model | Slip response off | Encoders and commands only |
| --- | ---: | ---: | ---: |
| 40 new lifts with softening walls and then falling friction | 37 | 5 | 4 |
| 60 new lifts with falling friction | 52 | 10 | 10 |
| 60 matching controls with friction held high | 60 | 60 | 60 |
| 30 combinations of mass and friction | 19 | 10 | 10 |
| Featured lift with soft walls followed by falling friction | 1 | 0 | 0 |

On [the 40 combined lifts](benchmark/results/motor_combined.json), 34 crossed the slip threshold before the transfer. The full model warned on all 34, with no warnings on the 40 paired controls. Two cartons slipped away despite a warning. A third slipped away during transfer with the grip locked. In the separate 60 lifts with falling friction, the full model warned on 47 of 49 with measured sliding before contact loss. It stayed quiet on all 60 matching controls. On the featured lift, removing only the change in gripper current from the motor log suppressed the warning. For short holds on 90 already supported grasps, the chosen grip passed 79 times and the best fixed force in hindsight passed 78. The larger gain appears during changing contact.

For a [separate check of the same 40 schedules](benchmark/MOTOR.md#try-the-swap-on-40-pairs), we replayed identical joint targets in a second simulation with friction held high. [Exchanging gripper current](https://filobayesian.github.io/squeeze/signal.html) between the two recorded histories cleared all 34 original alerts and moved 33 to the other recording. Exchanging elbow current moved none. The 89,052 gripper encoder readings matched throughout. This check tests sensor dependence. Only the closed-loop trials measure delivery.

The live demo takes a 1 ms physics step. [Repeating the 40 lifts](benchmark/MOTOR.md#does-the-physics-step-change-the-result) at 0.5 and 0.25 ms gave 36 deliveries at each step with the response enabled, against 5 and 6 with it disabled. Five of the 40 outcomes for the full model changed across the three step sizes.

In the separate [timing experiment](benchmark/MOTOR.md#what-if-current-is-one-sample-late), the current sensor used the STS register format. The full model delivered 36/40 with synchronized readings, 6/40 with a 10 ms delay in current alone, and 37/40 when it estimated that delay from its own motor signals and paired readings accordingly. It raised 0, 39 and 0 false alerts, respectively, on 40 matched controls. The simulated delay was constant. The policy received no delay value. The actual motor timing remains unmeasured.

[Sensor intervention](benchmark/results/motor_channels.json) · [Closed-loop trials](benchmark/results/motor_stress.json) · [Slow current updates](benchmark/results/motor_rates.json) · [One-step forecasts](benchmark/results/motor_fresh.json) · [Limits and hardware assumptions](benchmark/MOTOR.md#what-a-real-so-101-would-need)

## Earlier test with an optical tracker

The [mid-lift grip challenge](benchmark/ADAPT.md) is a separate experiment on the same station. It uses a deformable carton and an elbow model, jaw readings and an idealized optical tracker. On a selected 100 g sequence, the adaptive arm delivered with zero permanent compression. None of the tested 53 fixed force targets or 86 fixed jaw targets delivered intact. The earlier weight-only comparison admits a single fixed solution.

In a separate 30-pair load and friction grid the model landed intact in 24 cases, falling to 20 with recorded unchanged elbow packets. [Inspect the controls](benchmark/results/adapt.json) · [All fixed settings](benchmark/results/adapt_sweep.json) · [All load pairs](benchmark/results/adapt_loads.json)

## What happens to the two packages in the film?

These are [two examples selected after testing](benchmark/results/showcase.json). Both differ in shape, mass, friction and wall resistance. They share the original path and gripper. Neither is included in the estimates below. [Run both pickups](https://filobayesian.github.io/squeeze/parcels/) or [inspect the code](benchmark/showcase.py).

| Native MuJoCo, 2 ms | Red apple carton | Blue air parcel |
| --- | ---: | ---: |
| Length × width × height | 24 × 22 × 51 mm | 44 × 22 × 34 mm |
| Mass | 150 g | 75 g |
| Friction coefficient | 0.60 | 0.30 |
| Wall resistance | 1.8 N | 4.5 N |
| Test lift | 1.96 mm | 3.97 mm |
| Chosen jaw closure | 20.58 mrad | 29.25 mrad |
| Predicted / measured force per finger | 1.30 / 1.31 N | 2.05 / 1.85 N |
| Chosen grip | Intact | Intact |
| Borrowed grip | Dented on landing | Slipped at lift |

The red wall moved 0.82 mm with its own grip and 1.19 mm with the borrowed one. The dent threshold is 1 mm. The rendered crease illustrates wall travel. In the other swap, the blue package fell 34.38 mm without support. Both borrowed commands fall outside the recipient model’s forecast interval. The swap reports measured outcomes from new physics branches. We have no calibrated point prediction for those two borrowed commands.

We restored the original probe state and replayed the same motor commands at 2, 1, 0.5 and 0.25 ms. All four delivery outcomes held across those steps. The red dent peaked at 1.165–1.187 mm and blue fell 34.24–34.39 mm without support. Contact timing varied slightly. At the two finest steps the first threshold crossing no longer coincided with simultaneous pad and finger contact. The browser independently computes each command. A change of roughly 0.00001 mrad moved the release of the blue parcel by two steps in the browser, giving a fall of 34.69 mm. Reusing the exact native command restored the browser fall to 34.38 mm.

Size, weight, friction and wall resistance all change here. To attribute an effect to friction we use the matched study below.

## 1. Does changing friction change the right grip?

We drew 128 independent blocks. Each block contains eight cartons, using two independently drawn levels each of mass, friction and wall yield in a full factorial design. Position, yaw and lane stay fixed within each block. This gives 512 distinct matched pairs per property. The same 1,024 recipients enter all three tests.

[Run a pair](https://filobayesian.github.io/squeeze/twins/) · [All 4,096 branches](benchmark/results/twins.csv) · [Scoring and intervals](benchmark/results/twins.json)

| Property changed | Pairs where both chose a grip and passed the probe | Own grip intact | Swapped grip intact | Paired improvement in percentage points, 95% interval |
| --- | ---: | ---: | ---: | ---: |
| Friction | 373 | 737 / 746 | 418 / 746 | +42.76 [39.95, 45.30] |
| Mass | 358 | 711 / 716 | 638 / 716 | +10.20 [8.26, 12.19] |
| Wall yield | 314 | 623 / 628 | 577 / 628 | +7.32 [5.59, 9.14] |

The filter uses probe validity and pre-execution commands only. Including **every** carton, the score was 810 / 1,024 with its own grip. Transferring the other member’s command, including a refusal, gave 419 for friction, 643 for mass and 586 for wall yield.

On the friction comparison, swapping turned 321 successes into misses and two misses into successes. Slips went from 2 to 220. The model chose less jaw closure on the higher-friction carton in 371 of 373 pairs. The median change was −5.45 mrad. This is evidence that the effect of friction on the probe changes the chosen action. We did not test recovery of the numerical friction coefficient.

**A revealing limitation.** For wall yield, 222 of the 314 pairs received the same command. A stiff wall can reveal very little during a gentle probe. The test only covers compliant walls whose response can change before the failure threshold.

The matched study uses the WebAssembly engine used by the demo. Intervals use 20,000 percentile bootstrap draws of whole eight-carton blocks so the repeated pairs in a block stay together. The two directions of each swap are dependent.

### Does it depend on the simulation step?

We fixed the 1,492 browser-selected actions for the 746 eligible recipients. We regenerated each recipient’s probe with native MuJoCo, then replayed exactly the same post-release motor targets at two integration steps, keeping the duration and scoring windows fixed. The native 2 ms run yielded **738 vs 418** intact deliveries. At 1 ms the result was **740 vs 420**. Four actions changed intact status between the two native runs, but the paired difference stayed at 320 deliveries. One action changed intact status between browser and native at 2 ms. Only the second pickup used a different step size. This checks sensitivity to the integration step within MuJoCo. It cannot establish physical transfer.

[Step-size scores](benchmark/results/friction_steps.json) · [2,984 native replays](benchmark/results/friction_steps.csv) · [Reproduction script](benchmark/friction_steps.py)

## 2. Could eight preset grips do just as well?

| Single pickup, 1,024 cartons per row | Continuous | Declined | Failed | Dents within failures | Eight preset positions | Continuous minus eight in percentage points, 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Material intervals held out on all three axes | 668 | 335 | 21 | 11 | 647 | +2.05 [1.07, 3.13] |
| New draws across the full range | 796 | 216 | 12 | 4 | 791 | +0.49 [−0.10, 1.07] |

The full-range test includes parts of the training distribution. The held-out intervals test interpolation into deliberate gaps. Neither tests new shapes or extrapolating beyond the overall ranges. [See the splits](benchmark/cases.py).

The eight positions were fitted on calibration data. The comparison shares the planner’s decision to attempt or decline. Among full-range cartons only seven succeeded exclusively with continuous control, and two exclusively with the presets. The interval includes zero. We would hesitate to argue for continuous control on this result alone.

Rounding just the final continuous choice to one encoder tick gave 795 intact deliveries. A separate intervention rounded motor commands throughout the probe and transfer, with a much larger effect. [See sampling and quantization](benchmark/README.md#what-if-the-encoders-report-less-often).

[Paired comparisons](benchmark/results/delivery.json) · [Withheld rows](Squeeze/data/withheld.csv) · [Full-range rows](Squeeze/data/continuous-test.csv)

## 3. What if the carton has to arrive at two different forces?

We gave each recipient two external requests. The first was uniform from 0.60 to 2.50 N. The second added an independent 0.30 to 0.70 N. The requests were independent of the carton and the model. Both transfers start from the same release. A point requires **two intact deliveries**, each within ±0.10 N per finger of the requested mean during the fixed carry window.

| Grip selection | Original full range, out of 1,024 | Fresh test, out of 1,024 |
| --- | ---: | ---: |
| Search the learned response curve | 182 | 182 |
| Direct network, probe and force request to grip | 182 | 186 |
| Direct network, additionally clipped to the planner’s working range | 182 | 186 |
| Round the planner’s command to an encoder tick | 129 | — |
| Eight offsets relative to the probe grip | 107 | — |
| Eight fixed positions | 77 | 79 |

The planner attempted both requests on 312 cartons in the first test and 309 in the second. Every comparator receives those same attempt decisions. Infeasible and declined pairs score zero. This compares **grip selection conditional on a common decision rule**. It does not evaluate whether an independently trained controller would have a better refusal policy. Dashes mean the control was not run on the fresh test.

The planner’s paired advantage over eight positions was 10.25 percentage points [8.20, 12.40] on the first test. The direct network tied it with 44 wins unique to each approach. On the fresh test the planner trailed the direct network by 0.39 points [−2.15, 1.37]. Both approaches train on simulated alternative actions. These comparisons do not establish that an explicit forward model is necessary.

[Trial 197](https://filobayesian.github.io/squeeze/lab/#goals=197) · [Trial 165, where presets win](https://filobayesian.github.io/squeeze/lab/#goals=165) · [Direct comparison and seeds](benchmark/results/inverse.json) · [Recorded force tests](Squeeze/data/load-test.csv)

## 4. Does learning from alternatives improve the predictions?

For each of 1,024 new probes we asked about two preselected offsets from the probe grip and scored the predicted change in mean per-finger load against the simulated change. We drew the lower offset between 0 and 5 mrad, then added 0.25 to 3.75 mrad to get the second. A low error on a *change* can coexist with a biased prediction of the absolute force.

| Training allocation | Observed grip outcomes | Absolute load MAE | Load change MAE |
| --- | ---: | ---: | ---: |
| 2,100 cartons × 1 grip | 2,100 | 0.1399 N | 0.0603 N |
| 1,050 cartons × 2 grips | 2,100 | 0.1422 N | 0.0628 N |
| 210 cartons × 10 grips | 2,100 | 0.1910 N | 0.0648 N |
| 2,100 cartons × 10 grips | 21,000 | 0.1230 N | 0.0557 N |
| Same data, additional paired change loss | 21,000 | 0.1239 N | 0.0550 N |

At a fixed budget of 2,100 unique grip outcomes, seeing more cartons helped more than heavily sampling a small set. With all 21,000 labels, paired supervision reduced change error by only 0.000695 N [0.000038, 0.001376] and slightly worsened level error. We held the validation split and training update count fixed. The budget counts pickup labels for this predictor. All conditions share a pretrained observer, dense validation set and the simulated probe pipeline. This comparison excludes the extra boundary labels used for action selection.

[Training allocations](training/fit_ablations.py) · [Scored response errors](benchmark/results/effects.json) · [All per-carton forecasts](benchmark/results/effects.csv)

## 5. Where does it break?

### An accurate force prediction can miss a fall

[Watch the 15-second failure](https://filobayesian.github.io/squeeze/film/#failure). On the default carton, 19.83 mrad falls outside the planner’s recommended interval. We deliberately tried it. The model predicted 1.028 N per finger during transport and the simulator recorded 1.035 N. But a tip followed by finger contact on the landing pad drove the wall far past the predicted 0.815 mm. The selected grip of 22.44 mrad delivered intact.

| Integration step after release | Peak wall motion at 19.83 mrad | At 22.32 mrad |
| --- | ---: | ---: |
| 2 ms | 6.30 mm | 0.81 mm |
| 1 ms | 0.53 mm | 0.83 mm |
| 0.5 ms | 3.04 mm | 0.85 mm |
| 0.25 ms | 2.88 mm | 0.84 mm |

The looser grip tipped in all four runs and crossed the dent threshold in three. The simulated peak force spiked, and the estimated damage depends on the integration step. The two commands come from the 15-grip sweep. The firmer one is close to the planner’s selected grip. [All 60 runs](benchmark/results/resolution.json) · [Annotated 15-grip chart](docs/assets/grip-curve.png) · [Rebuild the figure](film/curve.py)

### Sensor rate and numerical portability

With a fixed 100 Hz command clock and one observation every three ticks, holding the last observation produced no successful deliveries on 512 new cartons at any sampling phase. A trained reconstruction recovered 361 to 363, versus 399 with all readings. [Read the closed-loop study](benchmark/README.md#what-if-the-encoders-report-less-often).

On this machine, the native verification reproduced all 15,360 archived decisions it checked, including 6,050 declines. The WebAssembly implementation agreed on all 1,024 ordinary full-range outcomes. The force-pair score changed from 182 to 181, with three cases changing hit status. The website distinguishes the native reference results from browser runs. [Native audit](benchmark/results/native.json) · [WebAssembly audit](benchmark/results/browser.json)

### Reading the evidence

All intervals outside the matched study resample whole cartons in pairs, using 20,000 bootstrap draws. They quantify variation across test cases for the fitted models. They exclude training-seed uncertainty, model selection, simulator bias and physical transfer. The two opening cartons and the demo pairs were selected after testing. Two of 331 tested positions worked on both opening cartons. The aggregate tests above are more informative than that example alone.
