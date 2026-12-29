# From MuJoCo to the Squeeze films

[60-second demo](https://filobayesian.github.io/squeeze/squeeze.mp4) · [26-second vertical cut](https://filobayesian.github.io/squeeze/short.mp4) · [24-second wall test](https://filobayesian.github.io/squeeze/fragility.mp4) · [Try the two grips](https://filobayesian.github.io/squeeze/parcels/) · [Transcript](https://filobayesian.github.io/squeeze/film/) · [One-page brief](https://filobayesian.github.io/squeeze/Squeeze.pdf)

The arm, fingers and both packages follow native MuJoCo samples from a Cyberwave scene export. The films are silent, with on-screen explanations. The approach plays faster and the fall and landing play in slow motion. Both views of a given object in a comparison share one clock and one camera path.

## Motor feedback and slip recovery

[Watch 33 seconds](https://filobayesian.github.io/squeeze/motor-grip.mp4) · [Run the same sequence](https://filobayesian.github.io/squeeze/adapt/?demo=1) · [Inspect the controls](../benchmark/MOTOR.md) · [Read the transcript](https://filobayesian.github.io/squeeze/film/#challenge)

Install [the browser test dependencies](../web/README.md#checks) and FFmpeg with libx264. Run `node film/adapt.mjs --motors` from the repository root. This captures the actual browser simulation, verifies the motor log without the scene and runs two new simulations from the same first warning. It writes `runs/motor/motor-grip.mp4` and the still images. The 825-frame film is silent H.264, 1920 × 1080 at 25 fps. The last comparison uses 121 recorded states per grip, including the initial grasp. Display speed changes without altering the control rate.

## Earlier optical tracker with the live forecast

[Watch 25 seconds](https://filobayesian.github.io/squeeze/grip-challenge.mp4) · [Run the same sequence](https://filobayesian.github.io/squeeze/adapt/?tracker=1&demo=1) · [Read the evidence](../benchmark/ADAPT.md)

The [recording script](adapt.mjs) opens the browser lab, waits for all three arms to lift and clicks **Run challenge**. It advances the display clock, slows the falls and hides secondary navigation. The page computes the motor observations, policy decisions, carton deformation, green band and graph. The simulation runs 3,382 control steps at 10 ms each. The 25-second video contains 625 displayed frames, including a pause on the final comparison.

After installing [the browser test dependencies](../web/README.md#checks) and FFmpeg with libx264, run `node film/adapt.mjs` from the repository root. The MP4, poster and final frame are written under `runs/adapt/`. The published video is silent H.264, 1920 × 1080 at 25 fps.

## Mid-lift screen recording

[Watch the 24-second lift](https://filobayesian.github.io/squeeze/mid-lift.mp4) or [run the inputs](https://filobayesian.github.io/squeeze/lift/#run=0.100,405.180,825.100,1185.180,1545.180p) on your own machine. The browser starts with a 100 g carton, fills it to 180 g, removes 80 g and fills it a second time before placement. The camera, contact arrows and graph come from the live simulation.

After installing [the browser test dependencies](../web/README.md#checks) and FFmpeg with libx264, run `node film/lift.mjs` from the repository root. The script captures the site with a controlled display clock, marks the clicks and slows the fall on the left. It writes 610 frames at 25 fps to `runs/lift/mid-lift.mp4`. The control interval remains 10 ms throughout.

## What is measured

The red apple carton is 24 × 22 × 51 mm and weighs 150 g. The blue parcel is 44 × 22 × 34 mm and weighs 75 g. The width between the fingers stays at 22 mm. The simulation changes the lengths, heights, inertias and starting heights. These examples were selected after testing for visible outcomes. They are separate from the benchmark.

The measured slider displacement sets the width of the package. At 1 mm of inward travel the evaluator records a dent. [cartons.py](cartons.py) builds the printed paper sleeves. The fold grows with peak displacement between 0.90 and 1.17 mm. It makes the small change visible across the apple logo. This is an illustration of the wall reading. Neither a paper fracture simulation nor liquid dynamics is involved. No artwork or size is passed to the controller.

[takes.py](takes.py) reconstructs the exported mesh transforms at the selected time steps. [studio.py](studio.py) frames the active lane, omitting the stationary spare package and spare pads from view. They remain in the physics. Product close-ups between the pickups show the two rest shapes at the same scale.

| Main film | Source |
| --- | --- |
| 0:00–0:05 | Replays of the grip swap, first the fall and then the dent |
| 0:05–0:18 | Package comparison and the two independent test lifts |
| 0:18–0:30 | Predicted forces at the two chosen commands, then both original pickups |
| 0:30–0:43 | Exchange commands, reveal both pads after the fall at 0:33 and mark the 1 mm wall limit during the landing at 0:38 |
| 0:43–0:48 | Reveal the hidden properties of [the selected pair](../benchmark/results/showcase.json) |
| 0:48–0:55 | [Separate matched friction study](../benchmark/results/twins.json) with fixed dimensions |
| 0:55–1:00 | QR link to [the browser experiment](https://filobayesian.github.io/squeeze/parcels/) |

## Recreate the demo

Use Python 3.11, Blender 5.1 and FFmpeg with libx264. Run from the repository root in an activated virtual environment. Install Blender and FFmpeg separately. The scripts use the bundled DM Sans font. Keep a few GB available for the render cache.

```sh
python -m pip install -r film/requirements.txt
python film/takes.py runs/packages
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/packages --packages --dir renders --samples 30 --cpu 5
python film/check_frames.py runs/packages
python film/cut.py runs/packages --crf 18
python film/brief.py runs/packages
```

The first command after installation runs both probes, the four branches and the integration-step check, then writes the sampled poses. A new run can reuse the same saved logs in `runs/packages/runs/`. Use a fresh folder when changing the physics. The package meshes and print textures for the browser are exported into `docs/assets/`. The compositor writes the two films and stills into `docs/`. Use `--out runs/preview` on cut.py for another destination. Copy the finished main film and PDF into `Squeeze/` to update the small reviewer kit.

On supported Macs add `--metal` to the Blender script arguments. We used Blender 5.1.2 with Metal and 30 samples, then rendered 28 unlit frames of the parcel drop again on the CPU. The renderer skips existing PNGs. Move any rejected frames out of the render folder before retrying. For a camera check, add `--shots redDent --frames 2 58 117 --dir preview` to the Blender command. The compositor supports `--preview 1 4 22 37 42.8 58`.

Both edits are H.264 at 24 fps with the MP4 index at the beginning for streaming. The main film is 1,600 × 900. The short is 900 × 1,600. The latter stacks the two failure moments from independent runs.

## Rebuild the folding carton film

[Watch 24 seconds](https://filobayesian.github.io/squeeze/fragility.mp4). The opening shows the two grips squeezing the same carton, then we revisit the successful original grip and the two probes. The old and new grips run from one saved release of the weaker carton. The close-up shows the smaller finger load alongside measured width. Both route cameras stay fixed on the white and green pads, even when the arm travels empty.

```sh
python benchmark/crush.py --out runs/folding-film/runs
python film/crush_takes.py runs/folding-film
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/folding-film --packages --dir renders --samples 30 --cpu 5
python film/crush_cut.py runs/folding-film --crf 17 --intervention docs/open-early.mp4 --trace benchmark/results/release.png
```

These commands use a separate render folder. Use a fresh folder after changing physics or artwork. The takes verify the three outcomes at four integration rates and sample the contact and position logs. [The print](sleeve.py) attaches to the 12 measured vertices of the MuJoCo flex. The live renderer and Blender read the same triangle weights. The 9-second release control pauses before the two actions diverge, then contrasts continuing to squeeze with opening early. See the [experiment notes](../benchmark/FOLDING.md) for what is simulated. The edit writes `docs/fragility.mp4`, `docs/assets/crush.jpg` and the optional `docs/open-early.mp4`.

## Rebuild the earlier single-wall dent clip

This separate film writes `docs/dent.mp4`.

The wall experiment uses the same 150 g carton and the same contact friction of 0.70 in both test lifts. Each decision uses the firm position 82% through that lift’s predicted grip range. The original grip is applied once to the stiff wall, then to the newly probed fragile wall. The new command starts from that same fragile release. Only the original command on the fragile wall causes a dent.

```sh
python film/takes.py runs/packages --walls
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/packages --packages --dir renders --samples 30 --cpu 5 --shots wallOldDent wallNewDent wallOldTrip wallNewTrip wallBeforeMove wallStrongTest wallWeakTest
python film/check_frames.py runs/packages --walls
python film/fragility.py runs/packages --crf 18
```

This reuses the main film folder above. The first command runs [the independent check](../benchmark/walls.py) including replay at four simulation steps. The extra 768 images contain the original delivery, two test lifts, two transfers and two synchronized landings. The new camera holds both pads in frame during the crossing. On landing the replay slows around the first measured 1 mm crossing. The clip is silent and uses two-place rounding. Small contact differences between the native and WebAssembly engines can change the last digit.

## Separate missed landing

[Watch the 15-second failure](https://filobayesian.github.io/squeeze/film/#failure). This is a different fixed-size carton, with its own first contact.

```sh
python film/motion.py --failure --out runs/frames
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/frames --samples 18 --cpu 5 --shots tipA tipB
python film/failure.py runs/frames
python film/curve.py runs/frames
```

The [response chart](../docs/assets/grip-curve.png) uses two frames of that failed landing. The chart script probes the carton, forecasts all 15 commands, repeats the pickups and checks each outcome against the resolution study before drawing.

The original fixed-size pair from withheld trials 804 and 245 remains available through `benchmark/simulate.py --film`. The legacy scripts motion.py and compose.py retain that separate edit. Use an alternate output and cover path when exploring it.

The failure film uses the centred custom carton at 150 g, friction 0.60 and wall yield 1.80 N. Its two positions, 19.83 and 22.32 mrad, belong to the interactive 15-grip sweep. The final card checks the [integration-step audit](../benchmark/results/resolution.json). A contact spike makes the numerical damage estimate unreliable. The firmer command stays below the wall threshold at all four tested step sizes.
