# What crushes the carton?

[Live comparison](https://filobayesian.github.io/squeeze/parcels/?demo=fragility) · [24-second film](https://filobayesian.github.io/squeeze/fragility.mp4) · [Native measurements](results/crush.json) · [All 52 slider settings](results/sleeve_sweep.json)

The experiment asks whether an SO-101 can change its grip after a small test lift when only the carton’s resistance to compression changes. This is a selected simulation demonstration. It uses a different carton and forward model from the two-package study. The benchmark scores are unchanged.

## Three pickups

The Cyberwave export supplies the SO-101, table, divider and pads. [The local model](sim/folding.py) replaces the target carton with a folding sleeve. The initial dimensions are 24 × 23 × 51 mm at the widest point. Both versions weigh 150 g, have contact friction 0.70 and start at the same pose.

| Carton | Wall resistance | Jaw closure | Peak wall travel | Final height | Outcome |
| --- | ---: | ---: | ---: | ---: | --- |
| Original | 4.5 N | 24.4 mrad | 0.82 mm | 50.77 mm | Intact on green |
| Weaker, reuse old grip | 1.8 N | 24.4 mrad | 1.74 mm | 11.99 mm | Crushed on white |
| Weaker, choose again | 1.8 N | 19.0 mrad | 0.56 mm | 50.94 mm | Intact on green |

Both attempts on the weaker carton restore the same MuJoCo integration state from the end of its probe, including solver warm start, and reinstate the same material history. We change one motor target, the commanded finger closure, and repeat the same planned arm movement. The previous pickup cannot alter the next one. Repeating the old branch after the new branch gives identical arrays.

Jaw position is measured in milliradians. Wall resistance is a friction loss in a joint. Neither number is the force the fingers actually exert. The peak mean normal force during the pinch of the weak carton is 1.80 N with the old command and 1.75 N with the new one. The instantaneous force drops as the carton yields. The new grip carries it with a mean 1.80 N per finger over the carry window. The old grip is empty during that interval.

## Which parts are physical?

Use **Show physics** to see the four contact bodies, then **Replay crush** to step through the failure. The dark lower blocks form a 10 mm grip band. One moves inward by up to 3.5 mm. A middle rib and a lid each have an unpowered vertical slide with 19.5 mm of travel. The base carries 74% of the mass, the rib and lid 13% each. The two upper plates are 24 × 18 × 0.3 mm. The slides have damping, friction loss and soft joint limits. The folded stack is nominally 12 mm tall. Its instantaneous height can briefly undershoot that by a fraction of a millimetre as the solver resolves the stops.

At each 2 ms step the material keeps the largest lateral wall displacement so far. Define damage as `clip((peak_mm - 0.85) / 0.15, 0, 1)`. The band’s resistance falls to 8% of its initial value, and each vertical support goes from 2.0 N to 0.02 N as damage goes from zero to one. The same rule applies during the probe and every pickup. It only reduces passive losses. Gravity, inertia and contacts determine the motion. There is no drive on either slide, no scripted position, no weld and no external push.

- Measured height is `51 − lower slide − upper slide` in mm, independent of global position or tilt.
- A wall displacement of at least 1 mm counts as a dent. A measured height of 25.5 mm or less counts as a crush, even if the package later reaches the dock.
- Intact delivery requires continuous grasp during transport, divider clearance, an upright stable release onto the green pad and no damage or contact spike.
- The printed mesh follows the three measured displacements. The shape of individual paper folds between rigid parts is an illustration. The dashed lines in the physics view are slide guides.

The scoring rule does not command the carton. With the old command on the weaker carton, both fingers and the white pad are touching when the wall crosses 1 mm, 3.520 s after release. Gravity then pulls the rib and lid down. The height falls below half at 3.650 s and reaches 12.1 mm at 3.708 s. The planned arm rise starts at 3.920 s. The carton stays on white. One finger can lose contact during the collapse.

## Checks and limitations

After the same saved probe we replayed identical 100 Hz motor targets at integration steps of 2, 1, 0.5 and 0.25 ms. All four rates give the three outcomes above. The old grip bottoms out at 3.708–3.7093 s. A control on the weak carton keeps the resistance coefficients fixed instead of letting the wall soften. The same old commands then deliver it at 50.90 mm. This isolates the contribution of the material rule. It does not validate the constants against real packaging.

This is a low-dimensional model of a scored sleeve. The printed paper between the collision bodies has no independent contact surface. It does not simulate tearing, liquid, a sealed package or a continuum of paper fibers. The support loss, moving masses and geometry are design assumptions. The browser computes contact and motion locally. No real arm, real packaging or remote Cyberwave physics engine was tested in this experiment.

## How the robot chooses

The same recurrent observer that controls the original test lift collects 280 frames of six encoder ticks at 100 Hz. [The reader](sleeve_reader.py) receives only those ticks. The controller cannot see the resistance, actual contact force, slide positions, appearance or outcome. A separate safety check can prevent a second attempt after an unsafe test.

We simulated 72 intermediate wall resistances, excluding all selectable slider marks. Six failed the test lift. Each of the remaining 66 release states was tried at 32 jaw commands from 9 to 40 mrad, giving 2,112 simulated pickups. The model uses Gaussian kernel regression on five-frame sums of encoder ticks to predict the response curve. It linearly interpolates between the integer jaw positions and evaluates 311 candidates in 0.1 mrad increments. The browser data includes the training features and responses without strength labels.

The reader looks for a continuous interval at least 1 mrad wide with a predicted intact fraction of at least 0.90, minimum height at least 49 mm, maximum compression at most 0.85 mm and crossing height above 28 mm. Among the candidates in the widest interval it favors the highest predicted carrying force per finger. It can decline if the checks fail. Estimated intact fractions are local averages, with no claim of calibrated probabilities.

On the [slider sweep](results/sleeve_sweep.json) there are 42 intact deliveries, one crush during a selected pickup, six declined pickups and three blocked by the test lift. These 52 configurations vary just one scalar. They are a diagnostic of this fixture and do not estimate generalization to real objects.

- At [0.9 N](https://filobayesian.github.io/squeeze/parcels/?demo=fragility&strength=0.9) even the probe crushes the carton.
- At [1.6 N](https://filobayesian.github.io/squeeze/parcels/?demo=fragility&strength=1.6) the probe is safe and the model declines.
- At [1.8 N](https://filobayesian.github.io/squeeze/parcels/?demo=fragility) the model makes its first successful delivery as resistance increases.
- At [2.5 N](https://filobayesian.github.io/squeeze/parcels/?demo=fragility&strength=2.5) the encoder packet is identical to 4.5 N. Choose **Before & after**. At the same chosen command the weaker carton collapses on landing. A single probe cannot always reveal the difference.

## Reproduce from the repository root

Install the [benchmark dependencies](README.md). Run the saved model and optionally regenerate the training data.

```sh
python benchmark/crush.py --out runs/crush --sweep
python -m unittest discover -s tests -p test_folding.py -v

# Optional rebuild of the packaged forward model
python benchmark/collect_sleeve.py --jobs 4
python benchmark/sleeve_reader.py
```

The first command writes a summary, the slider sweep, encoder packets, probes and pickups. In each NPZ, `q[:,13:16]` gives lateral, lower and upper slide positions in metres. `u` contains motor targets, `normal` has the two pad loads, `contact` encodes contacts and `depth` records deepest finger penetration in mm. The browser’s JSON includes times, units, contact masks and matching per-step samples. [Web checks](../web/README.md#checks) compare native and WebAssembly trajectories and outcomes. From a checkout with the web dependencies installed, run `node web/check-parcels.mjs --sleeve-sweep` to check every slider mark against the saved native sweep. [Film instructions](../film/README.md#rebuild-the-folding-carton-film) explain how the same logs drive the split-screen video.
