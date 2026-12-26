# From MuJoCo to the film

[Main film, 60 s](https://filobayesian.github.io/squeeze/squeeze.mp4) · [Failure analysis, 15 s](https://filobayesian.github.io/squeeze/failure.mp4) · [Text description](https://filobayesian.github.io/squeeze/film/) · [One-page brief](https://filobayesian.github.io/squeeze/Squeeze.pdf)

Both films are silent, with on-screen explanations. The arm and cartons are rendered 3D geometry. [motion.py](motion.py) runs the native SO-101 experiment, selects actual simulation samples and reconstructs the transforms of the exported meshes and passive carton wall. [render.py](render.py) uses Blender Cycles to render those poses. No generated video, hardware recording or hand-animated pickup is used.

The films compress the approach and slow down contact events. The running wall measurement includes the first probe. A one-millimetre inward movement counts as a simulated dent. The films illustrate specific examples. The [full scores](../RESULTS.md) use the original simulation clock.

## Recreate the media

Use Python 3.11, Blender 5.1 and FFmpeg with libx264. Run from the repository root in an activated virtual environment. Install Blender and FFmpeg separately. The scripts use the bundled DM Sans font. Keep a few GB available for the render cache.

```sh
python -m pip install -r film/requirements.txt
python film/motion.py --out runs/frames
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/frames --samples 18 --cpu 5
python film/compose.py runs/frames
python film/brief.py runs/frames
```

The second film uses the same scene, with separately generated branches.

```sh
python film/motion.py --failure --out runs/frames
blender --background --factory-startup --threads 5 --python-exit-code 1 --python film/render.py -- runs/frames --samples 18 --cpu 5 --shots tipA tipB
python film/failure.py runs/frames
python film/curve.py runs/frames
```

The [response chart](../docs/assets/grip-curve.png) uses two frames of that failed landing. The chart script probes the carton, forecasts all 15 commands, repeats the pickups and checks each outcome against the resolution study before drawing.

On supported Macs add `--metal` after the Blender script’s arguments. We used Blender 5.1.2 with Metal and 18 samples. Without it Blender uses CPU rendering. The renderer skips existing PNGs. Choose a new folder for a new simulation. To reuse existing logs pass `--logs runs/frames/runs` to the appropriate motion command. For a camera check, use `--shots ownA --frames 60 --dir preview` on the Blender command.

The compositors generate 1,600 × 900 H.264 at 24 fps with the MP4 index at the beginning for streaming. They write into `docs/` by default. Override `--out` to keep separate versions. The main compositor also writes the cover image. Sync `docs/squeeze.mp4` and `docs/Squeeze.pdf` into `Squeeze/` when updating the offline reviewer kit. The optional landing still is frame 129 of the failure film. Use `python film/failure.py runs/frames --preview 129` to write the PNG.

## Follow the evidence

| Time | Branch or source |
| --- | --- |
| 0:00–0:32 | Withheld cartons 804 and 245, [fixture values](../benchmark/film.json) and [contact traces](../benchmark/contact/) |
| 0:32–0:39 | Lower-friction recipient of matched pair 5, own and donor commands restored from the same probe |
| 0:39–0:44 | [Matched WebAssembly study](../benchmark/results/twins.json) |
| 0:44–0:50 | [Full-range trial 197](https://filobayesian.github.io/squeeze/lab/#goals=197), both external force requests |
| 0:50–1:00 | [Native transfer scores](../benchmark/results/native.json), [force test](../benchmark/results/inverse.json) and link to [the matched lab](https://filobayesian.github.io/squeeze/twins/) |

The failure film uses the centred custom carton at 150 g, friction 0.60 and wall yield 1.80 N. Its two positions, 19.83 and 22.32 mrad, belong to the interactive 15-grip sweep. The final card checks the [integration-step audit](../benchmark/results/resolution.json). A contact spike makes the numerical damage estimate unreliable. The firmer command stays below the wall threshold at all four tested step sizes.
