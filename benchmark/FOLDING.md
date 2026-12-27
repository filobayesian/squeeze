# What crushes the carton?

[Live experiment](https://filobayesian.github.io/squeeze/parcels/?demo=fragility) · [24-second film](https://filobayesian.github.io/squeeze/fragility.mp4) · [Native measurements](results/crush.json) · [All 52 settings](results/sleeve_sweep.json)

Choose **Open early**. The gripper starts closing at the same instant in both views. After 1.2 seconds the right one starts to open. Watch the force and the remaining width. Choose **Show physics** to see the mesh underneath the print.

## The same carton, four interventions

The arm, table, divider and pads come from a Cyberwave export. [The local model](sim/folding.py) substitutes a free 24 × 22 × 45 mm carton, 100 g, with contact friction 0.70. This is a separate fixture from the 150 g carton in the two-package study.

The original 6.0 N carton takes a 289 mN·m closing torque limit, reaches 5.07 N peak squeeze and arrives intact. We change one material parameter to 2.4 N. Lowering it both reduces the load needed for permanent deformation and makes the carton softer during the probe. The material parameter is hidden from the predictor. Each replay below restores the exact state and edge rest lengths after the changed carton's test lift.

| Command on the 2.4 N carton | Peak squeeze | Final width | Result |
| --- | ---: | ---: | --- |
| Open as closing begins | 0.00 N | 21.95 mm | Stays on white |
| Reuse 289 mN·m, open after 1.2 s | 2.76 N | 17.00 mm | Dented on white |
| Reuse 289 mN·m, keep closing | 2.93 N | 9.16 mm | Crushed on white |
| Choose again, 157 mN·m | 2.15 N | 21.96 mm | Intact on green |

At 1 ms resolution the first lasting compression occurs 2.598 s into the old-grip replay. Both fingers still press on the carton when the width crosses 11 mm at 4.640 s. The encoder guard commands opening at 4.900 s. The last lasting compression occurs at 4.931 s as the load comes off. The lift command starts at 6.420 s. All 2,081 intervals with a measurable change in the six retained widths occurred on the white pad with both fingers above threshold. At peak squeeze the individual pad forces were 2.93 N and 3.05 N. The carton tips after the squeeze.

![The release at 1.20 seconds stops permanent compression earlier than the release at 2.58 seconds.](results/release.png)

The plot shows the smaller finger force and measured width every millisecond. Times in this plot start at the closing command. The dashed lines mark the commands to open. The fingers take time to unload after the command. The first release stops permanent compression while the carton is still upright.

One additional control turns off permanent deformation and replays the same motor commands as the crushing run. The mesh pushes back harder and finishes 21.86 mm wide. The original and early-release runs are identical in all vertex positions, joint positions, contact forces and rest spans up to the opening command.

## What MuJoCo supplies

MuJoCo 3.17 supports [deformable objects](https://mujoco.readthedocs.io/en/3.17.0/modeling.html#deformable-objects) and ships a [soft box example](https://github.com/google-deepmind/mujoco/blob/3.17.0/model/flex/softbox.xml). We use its native `flexcomp` grid with full degrees of freedom. Our coarser 2 × 2 × 3 grid has 12 moving nodes, 12 tetrahedra, 33 edges and a 1.5 mm contact radius. Edge constraints supply elastic resistance. MuJoCo integrates the nodes, calculates contacts and moves the carton as it is squeezed, lifted or released. The scene has six actuators, all on the SO-101. The carton has no motors, programmed motion, latches or vertical slides.

The printed panels follow the simulated surface triangles by [barycentric interpolation](../film/sleeve.py). The surface includes padding for the contact radius. The live mesh view shows the actual vertices and edges. The Blender film checks each rendered mesh against the logged configuration. Width is the shortest of six crosswise edge lengths plus the two contact radii. It is local to the carton, so rotating or tipping the carton alone cannot shrink it.

## What we added

**Permanent deformation is an explicit modeling assumption.** At each solver interval we use `mj_contactForce` to sum the normal loads between the flex and each finger separately. The squeeze F is the smaller sum. If one finger lets go, F is zero. No table contact, clock, predicted outcome or pose can trigger damage by itself.

For each edge that spans the width, let L be its rest length, l its current measured length and Y the carton’s force limit. After the solver sample, if F > Y and l < L, the model updates L.

```text
fraction = (1 - Y/F) × (1 - exp(-dt / 0.003 s))
next L   = max(edge floor, L + fraction × (l - L))
```

An update stays between the old length and the compression already achieved. The floor retains 28% of the original transverse component to prevent inversion. Edges parallel to the side panels keep their original rest lengths. When either load falls to the threshold or below, permanent shortening stops immediately. Elastic recovery, inertia and gravity can still move the mesh. The interval is 1 ms. The equality constraint time constant is 9 ms × √(3 N / Y), so this experiment assumes that softer material also yields earlier. [Python](sim/folding.py) and [browser](../web/sleeve-physics.mjs) implement the same rule.

A dent means at least 0.5 mm of permanent compression. A crush requires a retained span of at most 11 mm and a measured width of at most 11 mm in the same interval. These labels score the trace after simulation. They have no effect on motion. An intact delivery requires a continuous hold in flight, clearance over the divider, a release on green and a stable upright landing. The gripper has an independent encoder guard at −0.152 rad during closure. It opens when the jaws get too close together.

## What the robot learns

A fixed test lift supplies 280 samples of six quantized joint angles at 100 Hz. [The reader](sleeve_reader.py) sums groups of five samples, then uses Gaussian kernel regression on the changing features to estimate the full response curve. There is no material index, object pose or force input. The test safety check is separate from the predictor.

[Training](collect_sleeve.py) uses 72 intermediate material values and 27 motor limits from 120 to 380 mN·m, yielding 1,944 simulated pickups. None of the 52 slider values occurs in that grid. The reader interpolates at 1 mN·m increments. Each of the 261 candidate settings gets estimates of average holding force, peak squeeze, permanent compression, crossing height, minimum width and intact delivery fraction.

The predicted intact fraction must be at least 0.88, minimum width at least 21 mm, predicted permanent compression at most 0.08 mm, and crossing height above 28 mm. The controller takes the widest passing interval that spans at least 10 mN·m. It leaves 5 mN·m below the high end, half a training grid step. The torque limit applies to closing, beginning 2.32 s after the stored release. The common free-space approach and opening torques are separate. The robot can decline a pickup. The original grip can still be tested in **Open early** after a safe probe even when the new policy declines.

## Checks and limits

We selected this comparison after inspecting simulations and tuned the controller on this fixture. Across all 52 settings, 37 chosen deliveries finished intact and 15 settings from 0.9 to 2.3 N yielded no recommendation. A refusal does not establish that the object is impossible to lift. A weak probe can cause some compression below our 0.5 mm dent cutoff. These are engineering checks on one family of cartons. They do not measure generalization to arbitrary packaging and are excluded from the main benchmark.

The three main deliveries replay the same recorded arm targets at 1, 0.5, 0.25 and 0.125 ms. The old grip on the fragile carton finishes at 9.16, 9.59, 9.66 and 9.69 mm respectively. The three outcomes and contact locations agree at all four rates. The smaller steps start at the stored 1 ms probe state. This is a sensitivity check on the pickup dynamics. The response has not been calibrated to a real carton or gripper. This coarse solid approximates a compliant package. It omits self-contact, torn fibers, hollow panels and any liquid inside.

## Reproduce from the repository root

Install the [benchmark dependencies](README.md) and [web dependencies](../web/README.md#checks). The packaged predictor is ready to use.

```sh
python benchmark/crush.py --out runs/crush --sweep
python -m unittest discover -s tests -p test_folding.py -v
node web/check-parcels.mjs --sleeve-sweep

# Optional rebuild of the predictor
python benchmark/collect_sleeve.py --jobs 4
python benchmark/sleeve_reader.py
```

The native NPZ files include `q`, 100 Hz command targets `u`, `vertices`, `widths`, `rest`, `normal`, `contact`, `depth`, `torque`, `dt` and the opening tick. Positions and measured loads correspond to the start of each interval. Rest lengths include the update for that interval. Widths and vertices use millimetres. Forces use newtons. Signed actuator torque uses N·m. The downloadable browser trace includes both finger loads, their minimum, motor torque, measured width, maximum retained compression and contact flags every millisecond. [Film instructions](../film/README.md#rebuild-the-folding-carton-film) explain how the same logs drive both videos.
