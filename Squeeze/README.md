# Squeeze

**Can one test lift tell an inexpensive arm how hard to grip an unfamiliar carton?**

[Watch the 60-second film](squeeze.mp4) · [Read the simulation brief](Squeeze.pdf) · [See the proposed hardware follow-up](Hardware-test.md)

At **0:30** we swap just the two grip commands. The 75 g parcel falls about 34 mm and the 150 g apple carton dents as it lands. Both originally arrived intact. We chose the examples after testing. The red and blue packages vary in length and height. Both span 22 mm at the fingers. The paper crease illustrates the measured compression.

Our simulated SO-101 briefly lifts, sets down and releases each carton. A model reads the six joint histories and pickup side, then forecasts the load, wall motion and lift under different jaw positions. It selects a position or declines the pickup. All measurements here come from **local MuJoCo using a Cyberwave scene export**. We have yet to test the physical arm.

## Try the live experiments

[Run the two packages](https://filobayesian.github.io/squeeze/parcels/) · [Probe a new carton](https://filobayesian.github.io/squeeze/live/) · [Swap matched grips](https://filobayesian.github.io/squeeze/twins/) · [Get the full code and training data](https://github.com/filobayesian/squeeze)

## Check the evidence

Use Python 3.11 and NumPy. We verified this kit with NumPy 2.4.6. Run from this folder. The scripts work offline once NumPy is installed.

```sh
python3 -B source/what_if.py data/package-tall.csv
python3 -B source/what_if.py data/package-short.csv
python3 -B source/target_force.py data/squeeze-B-lane-0.csv --target 1.35 2.27
python3 -B verify.py
python3 -B replay_rate.py --all
```

The first two commands run the frozen model on the two film packets. The third uses the original fixed-size reference pair. The verifier checks both sets of choices, counts the archived deliveries, then recomputes 1,024 autonomous commands, 2,048 alternative force forecasts and 2,048 force requests on the separate full-range set. It scores against recorded physics. This small kit omits the training pipeline, physics engine and hardware control.

## The film’s friction test

In a separate experiment, only friction changed within each pair. The model chose both grips and completed safe probes on 373 of 512 pairs. On those 746 pickups, 737 arrived intact with their own grips versus 418 after swapping. On all 1,024 cartons, including declines, the scores were 810 and 419. The [full benchmark](https://github.com/filobayesian/squeeze/tree/main/benchmark) includes all branches, scoring and matched controls.

## The two material tests

Mass, friction and wall resistance vary independently. Shape stays fixed. The arm is given no material properties, force sensor or object label. A simulated dent means at least 1 mm of inward wall travel, a proxy for damage. An invisible breaking threshold can give no warning at all.

| Test | Intact | Declined | Failed | Dents within failures | Intact with eight positions |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1,024 cartons from material ranges excluded during training | 668 | 335 | 21 | 11 | 647 |
| 1,024 new cartons drawn across the full range, including training intervals | 796 | 216 | 12 | 4 | 791 |

On the full-range test, exchanging commands where possible among cartons with identical first motor commands and the same pickup side reduced intact transfers from 796 to 681. The eight-position control shares the planner’s decisions to attempt or decline. The small delivery gap leaves open how much continuous control helps ordinary pickups.

**A more revealing test.** On each full-range carton we requested two different mean forces per finger, independent of the object. Each attempt starts at the same simulated release state. Two intact deliveries, each within ±0.10 N of its target, earn a point. Every method tried both on the same 312 cartons. Unattempted or impossible requests count as misses.

| Method | Both targets met out of 1,024 |
| --- | ---: |
| Continuous jaw command | 182 |
| Same model, final position rounded to an encoder count | 129 |
| Eight offsets relative to the probe position | 107 |
| Eight fixed positions | 77 |

A separate continuous network trained to go directly from probe plus target to a grip also scored 182. On 1,024 new cartons it scored 186 versus 182 for the planner. We saw a clear advantage over the eight stops. Neither continuous approach consistently beat the other. See the [direct comparison](https://github.com/filobayesian/squeeze/blob/main/benchmark/results/inverse.json).

This measures precision under a simulation tolerance. The controller sends a position and leaves it fixed during the carry. The separate mean absolute error of **0.055 N** is for predicting the *change* in force between two alternative positions.

## Replaying a slower stream

The [Cyberwave SO-101 driver](https://github.com/cyberwave-os/cyberwave-edge-so101) documents roughly 33 Hz for teleoperation and remote-operation updates. The local rate available on the physical arm still needs measurement. The simulation supplies 100 Hz.

We kept the initial sample and every third observation (33⅓ Hz), using each possible starting offset. We then rebuilt the 100 Hz log and compared each attempt decision with its original decision on the same 1,024 recordings. The recorded trajectory stays fixed, even when a different reading would have changed the initial probe in a live loop. Each column reuses the same 1,024 logs.

| Reconstruction | Offset 0 | Offset 1 | Offset 2 |
| --- | ---: | ---: | ---: |
| Hold latest reading | 718 changed | 682 changed | 764 changed |
| Linear interpolation after recording | 496 changed | 606 changed | 542 changed |

These are changes in software decisions. No changed command was executed. This replay cannot estimate real pickup success. In a separate [closed-loop simulation](https://github.com/filobayesian/squeeze/tree/main/benchmark#what-if-the-encoders-report-less-often) we reran the physics under three sampling phases. A learned reconstruction recovered 361 to 363 intact deliveries out of 512, compared with 399 at 100 Hz. No physical arm was tested.

## Provenance

The film uses the SO-101 scene exported from Cyberwave and local MuJoCo runs. The two selected packages are separate from all scored datasets. The [archived measurements](data/package-results.json) list the physical settings, model choices and four integration steps. The original, fixed-size A and B files use withheld trials 804 and 245. The matched study was scored in the WebAssembly build. The full-range CSV uses zero-based indices. The sensor logs and external targets share a permutation with seed 30861815. The verifier restores that order for scoring. Force request slots 0 and 1 are external. Slots 2 and 3 use the model’s own range and are excluded.

[FACTR 2](https://arxiv.org/abs/2606.12406) motivates using motor signals to sense contact. Squeeze asks how a different future grip would change the outcome. It uses its own simulated probe data and model.
