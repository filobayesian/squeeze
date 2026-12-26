# Browser lab

[Live site](https://filobayesian.github.io/squeeze/) · [Matched pairs](https://filobayesian.github.io/squeeze/twins/) · [Custom cartons](https://filobayesian.github.io/squeeze/live/) · [Trial explorer](https://filobayesian.github.io/squeeze/lab/)

The static site in [docs](../docs/) is built and ready to serve. For a local preview run the following command at the repository root and visit [localhost on port 8080](http://127.0.0.1:8080/).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory docs
```

Use localhost or HTTPS. Loading the HTML directly from a file URL prevents worker imports and secure browser features. The lab uses WebGL 2, WebAssembly, ES modules, Web Crypto and gzip decompression. It makes no requests to a model server and requires no API key. Live pages fetch the engine, exported scene and model on first use. These are larger than the landing page. Use the [film and transcript](https://filobayesian.github.io/squeeze/film/) on devices without the required features.

## Rebuild

We used Node 25 and the exact versions in `package-lock.json`. Run from the repository root. Rendering the films and training the models are independent steps.

```sh
cd web
npm ci --ignore-scripts --no-fund --no-audit
npm run build
cd ..
```

[build.mjs](build.mjs) bundles the JavaScript and copies the single-thread MuJoCo distribution. The HTML, CSS and small site navigation script live directly under `docs/`. The files `docs/mini.js`, `docs/lab/lab.js`, `docs/live/live.js`, `docs/twins/twins.js` and the worker bundles are generated.

`python benchmark/export_web.py` rebuilds the portable station, reference model payload and matched carton fixtures from the native files. Install [benchmark requirements](../benchmark/requirements.txt) for this step. The [archived trial packs](../docs/lab/) are included as recorded data. Rebuilding the browser code does not rerun or overwrite those recordings.

## Which pages run new physics?

| Page | Runtime |
| --- | --- |
| [Home](../docs/index.html) | [mini.js](mini.js) calls the model worker, then looks up a recorded trial for a selected command. |
| [Custom carton](../docs/live/) | [live.js](live.js) takes arbitrary in-range fixture values or a hidden draw. [sweep.js](sweep.js) fixes 15 forecasts and requests 15 new simulated branches from one release. |
| [Matched cartons](../docs/twins/) | [twins.js](twins.js) loads only the factorial fixtures, runs both probes, then asks each simulated arm to try its own or its partner’s action. The same receipt is checked for each recipient across actions. |
| [Trial explorer](../docs/lab/) | [window-lab.js](window-lab.js) uses recorded trajectories and results along with the model worker. Links such as `#goals=197` are one-based. |

The live controller runs in [live.worker.js](live.worker.js). It loads the MuJoCo JavaScript bindings and WASM, [forecast code](sense.mjs), [simulation loop](live-engine.mjs) and [physical grader](score.mjs). [live-view.js](live-view.js) animates measured poses. The camera and playback speed have no effect on the physics. A worker replays the release state for each action. No outcome is fed back into a grip forecast. The sweep CSV includes release identity, all three forecasts and measurements, tilt, contact flags and event times.

In the custom lab, the copy button shares the physical setup. To keep the effects of individual interventions, download the run or sweep data as well. Files are created in the browser.

## Checks

From the repository root after installing the Node and Python dependencies, use `python -m unittest discover -s tests -v`. For a 1,024-case cross-check, run [the browser audit](../benchmark/README.md#reproduce-the-studies). Node loads the same WASM build in this test. The browser and native engines can differ at contact thresholds.

Optional UI tests use an isolated headless Chromium session. They start a loopback-only server, exercise desktop and phone layouts, run both live experiments, swap commands, inspect the trial explorer and check downloads. Screenshots go to `runs/browser-tests/`.

```sh
cd tests/browser
npm ci --ignore-scripts --no-fund --no-audit
npx playwright install chromium --only-shell
npm test
```

For the deployed version, pass its base URL with a trailing slash as the first argument to `node check.mjs` and `node sweep.mjs`. The site uses relative asset paths and can live below a project subdirectory. [Third-party notices](../THIRD_PARTY.md) are shipped with the static files.
