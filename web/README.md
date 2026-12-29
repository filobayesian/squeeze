# Browser lab

[Live site](https://filobayesian.github.io/squeeze/) · [Grip challenge](https://filobayesian.github.io/squeeze/adapt/) · [Weight only](https://filobayesian.github.io/squeeze/lift/) · [Two packages](https://filobayesian.github.io/squeeze/parcels/) · [Matched pairs](https://filobayesian.github.io/squeeze/twins/) · [Custom cartons](https://filobayesian.github.io/squeeze/live/) · [Trial explorer](https://filobayesian.github.io/squeeze/lab/)

## Rehearse offline

The entire [site](../docs/) is ready to run. From the repository root use Python 3.9 or later.

```sh
python3 web/rehearse.py
```

This opens the three-arm grip challenge in your default browser. The terminal prints local links for the other experiments. Pass `--no-browser` to print the links without opening a tab. Press Control-C to stop the server. It serves only the static demo on this computer and supports seeking in the films.

To take a portable copy to a presentation, run `python3 web/rehearse.py --bundle runs/Squeeze-live.zip` with a new output name. Extract the entire folder on the presentation machine. On macOS, double-click **Start Squeeze.command**. The same Python command works from the extracted directory on other platforms. [Walkthrough](rehearsal.txt).

The simulation and films work without an internet connection or a Cyberwave account. QR codes and external links use the public project. Links copied from a rehearsal session only work on that computer while it is running. Use the [public demo](https://filobayesian.github.io/squeeze/) when sharing.

Use localhost or HTTPS for the physics lab. Loading its HTML directly from a file URL prevents worker imports and secure browser features. The lab uses WebGL 2, WebAssembly, ES modules, Web Crypto and gzip decompression. On devices without these features, open `docs/squeeze.mp4` or read the [transcript](https://filobayesian.github.io/squeeze/film/).

## Swap motor signals offline

[Open the current test](https://filobayesian.github.io/squeeze/signal.html) or open `docs/signal.html` directly. This replay runs as a single file with no external requests. The page carries only the needed weights and motor recordings. The main simulation also links to it from **Slip signal**. Try **Swap gripper current**, compare **Swap elbow current**, and use the selector for other recordings. The last section reruns the comparison across all 40 test pairs. [Methods and paired results](../benchmark/MOTOR.md#try-the-swap-on-40-pairs).

With the dependencies installed, regenerate the paired data and standalone page from the repository root. The optional number after the collector selects the number of MuJoCo processes.

```sh
node web/signal/collect.mjs 3
node web/signal/build.mjs
node tests/browser/signal.mjs
```

The collector checks the original alert and motion times against the combined study. It writes the motor recordings to `runs/motor/signal.pack` and the separate evaluation to `runs/motor/substitutions.json`. The latter should match [the published report](../benchmark/results/motor_substitutions.json). Each recording row consists of six shared targets, the shared request, then the six encoder readings and two currents from A followed by those from B. Each pair ends at A’s first alert or just before transfer. The app uses the last complete decision. It never needs the evaluation file. The browser test requires the Playwright setup below.

## Change the carton mid-lift

Open the [grip challenge](https://filobayesian.github.io/squeeze/adapt/) and select **Run challenge**. The first fixed grip drops the carton when friction falls. The second fixed grip crushes it while the walls are weak. The middle arm uses its own commands, position counts and simulated elbow and gripper current. The chart shows a rolling 1.2-second forecast. [Methods, controls and hardware assumptions](../benchmark/MOTOR.md)

Open **Slip signal** to inspect the first motor warning. A separate worker replays the jaw commands and forecasts from motor data alone. **Save motor log** exports the input to [that replay](../benchmark/MOTOR.md#replay-a-motor-log). **Test the old grip** replays two new physical simulations side by side at quarter speed. Pause or drag the timeline to compare the same instant. **Replay without slip response** repeats the full sequence with the warning disabled. [Run with feedback](https://filobayesian.github.io/squeeze/adapt/?demo=1) · [Ignore alerts](https://filobayesian.github.io/squeeze/adapt/?demo=1&response=off) · [Earlier optical baseline](https://filobayesian.github.io/squeeze/adapt/?tracker=1&demo=1)

**Slip signal → Test a 10 ms current delay** opens an additional [timing experiment](../benchmark/MOTOR.md#what-if-current-is-one-sample-late). Compare [synchronous samples](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=fresh), [late current](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=lag) and [time-aligned readings](https://filobayesian.github.io/squeeze/adapt/?demo=1&current=aligned). The first and third runs use the same estimator to infer the delay from the first five gripper pulses. The third run keeps the delay and pairs each arriving current with the preceding command, request and encoder positions. The check after the lift reports when motion began relative to the warning. Only the evaluator can inspect this motion.

Click the number above the left arm to choose a fixed target from 0.80 to 3.40 N. Dragging a weight, friction or fragility slider takes over the running scenario for all arms. **Place on green** waits for changes to settle. **Copy run link** replays the interventions at the original control ticks. **Test a prediction** holds the selected force for 1.2 seconds from the saved middle grasp. **Save run data** exports sensor samples, interventions, estimates, action curves and comparisons for the [native replay](../benchmark/audit_adapt.py).

Under **Fixed grip results**, choose **Replay a missed catch** for a 123 g case where the grip reaches its maximum and the carton slips away. The model was frozen before those additional lifts. The [small independent replay](https://filobayesian.github.io/squeeze/motor-replay.zip) includes the command-line controller, a sample log and the policy weights. Rebuild the ZIP with `python web/motor_kit.py` when the controller, weights or sample log change.

## Adjust weight in midair

At [Weight only](https://filobayesian.github.io/squeeze/lift/), wait for both cartons to rise. Set any integer weight from 80 to 180 g. The lab waits for more changes after the load settles. **Place on green** ends the weighing phase and locks the grip for transfer. **Copy run link** shares a schedule of inputs in 10 ms ticks. It contains no motion samples. **Replay changes** reruns the same commands in both worlds. The [automatic example](https://filobayesian.github.io/squeeze/lift/?grams=180&deliver=1) fills and delivers without a click.

Use **See predictions** and scrub the history. **Test all 3 grips** compares the forecast with three new simulations at the selected weight. **Download this run** includes motor packets, jaw targets, physical measurements, forecasts and any extra tests. [Reproduce the checks](../benchmark/LIFT.md#reproduce-the-experiment) with Node or replay a download with native MuJoCo.

## Change one property

Open [Fragility only](https://filobayesian.github.io/squeeze/parcels/?demo=fragility) for the deformable apple carton or [Friction only](https://filobayesian.github.io/squeeze/parcels/?demo=friction) for the parcel. **Old vs new** compares two jaw commands on the same changed object. **Test lifts** shows how the model decided. **Before & after** compares the original and changed objects with their own grips. Both cameras share a clock.

For the carton, **Replay crush** isolates the squeeze before lift. **Show physics** exposes the 12 nodes of the MuJoCo mesh, the six spans used to measure width and the individual finger forces. The bar shows the smaller of the two forces. A red bar means both exceed the limit. The final bar shows peak squeeze. **Open early** applies the same old grip twice and starts opening the right gripper after 1.2 seconds. **Your grip** lets you try any torque limit from 120 to 380 mN·m. The blue parcel’s **Key moment** shows where it falls. **Full pickup** restores the approach and transfer.

Move the slider and select **Test change** to probe the changed object. Start at [two identical walls](https://filobayesian.github.io/squeeze/parcels/?demo=fragility&strength=6.0). The fixed reference carton keeps its original probe. A second worker can replay the previous grip from a copy of the exact integration state and edge rest lengths while the first worker tries the new one. On smaller devices both runs use a single worker. Reset restores the example. If the robot chooses the same grip twice or declines, **Old vs new** is unavailable. The release intervention remains available after a safe test lift.

The [deformable carton](../benchmark/FOLDING.md) has its own encoder-conditioned predictor. The browser loads `sleeve.pack` with the physics and regression data and `sleeve-mesh.pack` with the printed surface. [The material law](sleeve-physics.mjs) updates compressed rest lengths only under a two-finger overload. **Download this run** includes both finger forces, motor torque, measured width, maximum retained compression and contacts at 1 ms intervals.

The [earlier single-wall test](https://filobayesian.github.io/squeeze/parcels/?demo=dent) uses the firm position 82% along the original model’s estimated range. Its standard choice is preserved as `steady_mrad` in the download. See [the native reproduction](../benchmark/walls.py). The surface test uses the standard controller. The guided examples are separate from the benchmark.

## Change the packages

Each object has its own mass (55–180 g), contact friction coefficient (0.155–0.850) and wall resistance (0.9–6 N). Moving the fragility slider right lowers resistance. A dent still means 1 mm of inward movement. The two shapes and their 22 mm span across the fingers stay fixed.

[Match friction](https://filobayesian.github.io/squeeze/parcels/?carton=150,0.6,1.8&parcel=75,0.6,4.5) gives both objects a coefficient of 0.60. Run **Test both packages** and **Run both pickups**. In **Setup**, change the parcel to 0.30 and repeat. **Previous grip** restores the latest release and reuses only the earlier jaw position for each changed decision. **Swap the grips** trades commands between the two objects from the current test. **Film settings** restores the original pair. The step menu runs prerequisites automatically. **Compare** selects a single package under both commands, and **Your grip** tests a custom closure against the robot’s choice. A slider move never changes an existing replay.

**Copy link** saves the two sets of inputs in the URL, ordered by grams, friction coefficient and wall resistance. Previous commands are kept in the current tab until a fresh test or reload. Each probe rebuilds the material parameters in MuJoCo. Only the six encoder readings at 100 Hz and pickup side enter the frozen controller. An unsafe test lift blocks the pickup independently of the model. A different setting can produce a similar sensor history and the same grip.

**How did it choose?** shows the local forecast curves and offers a JSON download of the settings, 280 encoder frames per package, forecasts and attempted pickups. The selected point can lie between the 141 sampled positions. The green interval is a model estimate. The simulator scores what actually happened.

## Rebuild

We used Node 25 and the exact versions in `package-lock.json`. Run from the repository root. Rendering the films and training the models are independent steps.

```sh
cd web
npm ci --ignore-scripts --no-fund --no-audit
npm run build
cd ..
```

[build.mjs](build.mjs) bundles the JavaScript and copies the single-thread MuJoCo distribution. The HTML, CSS and small site navigation script live directly under `docs/`. The files `docs/parcels/parcels.js`, `docs/mini.js`, `docs/lab/lab.js`, `docs/live/live.js`, `docs/twins/twins.js` and the worker bundles are generated.

`python benchmark/export_web.py` rebuilds the portable station, reference model payload and matched carton fixtures from the native files. Install [benchmark requirements](../benchmark/requirements.txt) for this step. The [archived trial packs](../docs/lab/) are included as recorded data. Rebuilding the browser code does not rerun or overwrite those recordings.

The browser downloads a 4.27 MB station pack. The exporter stores each distinct STL vertex once and groups bytes of equal significance before gzip compression. [The decoder](stl.mjs) restores the original STL files, including face order and normals, before MuJoCo reads them. Run `node web/check-meshes.mjs` at the repository root to compare all 13 files and the scene XML byte for byte with the exported scene.

To rebuild the two resized scenes, run `python benchmark/showcase.py --export docs/assets/parcels.pack`. [The film pipeline](../film/) produces the printed meshes and textures, stills, cover and both edits.

## Which pages run new physics?

| Page | Runtime |
| --- | --- |
| [Home](../docs/index.html) | [mini.js](mini.js) calls the model worker, then looks up a recorded trial for a selected command. |
| [Grip challenge](../docs/adapt/) | [The worker](adapt.worker.js) advances three copies of the physical scene. [The motor policy](motor-policy.mjs) selects the centre target. [The verifier](motor-check.worker.js) receives only the motor log. [The comparison](catch.js) displays the two synchronized simulations. The [earlier tracker](adapt-policy.mjs) is available with `?tracker=1`. |
| [Weight only](../docs/lift/) | [The worker](lift.worker.js) advances two arms and holds a separate world for grip tests. [The controller](lift-policy.mjs) receives only arm signals. [The simulator](lift-engine.mjs) changes flex-node mass and inertia and measures the outcome. |
| [Two packages](../docs/parcels/) | [parcels-engine.mjs](parcels-engine.mjs) creates two MuJoCo worlds and saves a release state per package. A separate [3D viewer](parcels-scene.js) replays 2 ms pose samples and illustrates sliding-wall damage. |
| [Custom carton](../docs/live/) | [live.js](live.js) takes arbitrary in-range fixture values or a hidden draw. [sweep.js](sweep.js) fixes 15 forecasts and requests 15 new simulated branches from one release. |
| [Matched cartons](../docs/twins/) | [twins.js](twins.js) loads only the factorial fixtures, runs both probes, then asks each simulated arm to try its own or its partner’s action. The same receipt is checked for each recipient across actions. |
| [Trial explorer](../docs/lab/) | [window-lab.js](window-lab.js) uses recorded trajectories and results along with the model worker. Links such as `#goals=197` are one-based. |

The custom and matched experiments run in [live.worker.js](live.worker.js). It loads the MuJoCo JavaScript bindings and WASM, [forecast code](sense.mjs), [simulation loop](live-engine.mjs) and [physical grader](score.mjs). [live-view.js](live-view.js) animates measured poses. The camera and playback speed have no effect on the physics. A worker replays the release state for each action. No outcome is fed back into a grip forecast. The sweep CSV includes release identity, all three forecasts and measurements, tilt, contact flags and event times.

In the custom lab, the copy button shares the physical setup. To keep the effects of individual interventions, download the run or sweep data as well. Files are created in the browser.

## Checks

From the repository root after installing the Node and Python dependencies, use `python -m unittest discover -s tests -v`. For a 1,024-case cross-check, run [the browser audit](../benchmark/README.md#reproduce-the-studies). Node loads the same WASM build in this test. The browser and native engines can differ at contact thresholds.

Optional UI tests use an isolated headless Chromium session. They start a loopback-only server, exercise desktop and phone layouts, run the live experiments, swap commands, inspect the trial explorer and check downloads. Screenshots go to `runs/browser-tests/`.

```sh
cd tests/browser
npm ci --ignore-scripts --no-fund --no-audit
npx playwright install chromium --only-shell
npm test
```

For the deployed version, pass its base URL with a trailing slash as the first argument to `node check.mjs`, `node sweep.mjs`, `node parcels.mjs`, `node adjustable.mjs`, `node guides.mjs`, `node crush.mjs`, `node lift.mjs`, `node adapt.mjs`, `node timing.mjs` and `node signal.mjs`. The site uses relative asset paths and can live below a project subdirectory. [Third-party notices](../THIRD_PARTY.md) are shipped with the static files.
