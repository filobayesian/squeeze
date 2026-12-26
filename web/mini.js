import { buildScene, bodies, planView } from "./scene.js"
import { interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const text = (id, value) => {
  $(id).textContent = value
}
const number = (v, unit) => (v == null ? "—" : v.toFixed(2) + " " + unit)
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)")
const endState = {
  intact: "Delivered intact",
  slipped: "Slipped",
  dented: "Dented",
  "no lift": "No lift",
  "off target": "Missed the pad",
  "lost contact": "Lost contact",
  "early opening": "Released early",
  divider: "Hit the divider",
}
async function load(path) {
  const request = await fetch(path)
  if (!request.ok) throw Error(path + " returned " + request.status)
  return new Response(request.body.pipeThrough(new DecompressionStream("gzip"))).json()
}
function runModel(pair) {
  const worker = new Worker("assets/model.worker.js")
  // The prediction function is isolated from all outcome records and hidden parameters.
  const read = ({ lane, ticks }) =>
    new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(Error(event.message))
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.result))
      worker.postMessage({ lane, ticks })
    })
  return (async () => {
    try {
      const estimates = []
      for (const carton of pair) estimates.push(await read(carton.probe.packet))
      return estimates
    } finally {
      worker.terminate()
    }
  })()
}
function progress(el, value) {
  el.value = value
  el.style.setProperty("--pct", (100 * value) / +el.max + "%")
}
function setButtons(group, name, key) {
  for (const b of $(group).children) {
    b.disabled = false
    b.setAttribute("aria-pressed", b.dataset[name] === String(key))
  }
}

export async function start() {
  const [geo, pair] = await Promise.all([load("lab/geometry.pack"), load("lab/pair-1.pack")])
  const inference = runModel(pair)
  const viewport = $("viewport")
  let scene,
    canvas = $("armView")
  try {
    scene = buildScene(canvas, viewport, geo)
    $("cameras").hidden = false
  } catch {
    const flat = document.createElement("canvas")
    flat.setAttribute("aria-label", "Plan view of the simulated arm and carton")
    canvas.replaceWith(flat)
    canvas = flat
    scene = planView(canvas, viewport)
  }
  scene.update(bodies(pair[1].probe.clip, pair[1].probe.entry_s + 1.7))
  scene.preset("detail")
  canvas.hidden = false
  viewport.querySelector(".still").hidden = true
  const plans = await inference
  const grip = $("grip"),
    time = $("clock"),
    run = $("run"),
    verdict = $("verdict")
  let side,
    branch,
    steps,
    frame,
    lastTime,
    playing = false,
    measured = false,
    t = 0
  let preset = "own"
  const title = (value) => {
    run.querySelector("span").textContent = value
  }
  const letter = (i) => "AB"[i]
  const current = () => pair[side]
  const stop = () => {
    cancelAnimationFrame(frame)
    playing = false
    run.querySelector("use").setAttribute("href", "#play")
  }
  function settle() {
    stop()
    title("Run again")
    const row = branch
    text("meas", number(row.held_N, "N"))
    const bold = document.createElement("b")
    bold.textContent = (endState[row.outcome] || row.outcome) + ". "
    const info =
      row.outcome === "slipped"
        ? "The grip was too loose to carry the carton across."
        : row.outcome === "no lift"
          ? "The carton stayed on its pad."
          : row.outcome === "off target"
            ? "The carton missed the landing tolerance."
            : "The wall moved " +
              row.wall_mm.toFixed(3) +
              " mm, " +
              (row.wall_mm >= 1 ? "past" : "below") +
              " the 1 mm limit."
    verdict.replaceChildren(bold, info)
    verdict.dataset.success = row.outcome === "intact"
    measured = true
  }
  function show(next) {
    const arm = branch.arm
    t = Math.min(next, arm.t.at(-1))
    progress(time, t)
    time.setAttribute("aria-valuetext", t.toFixed(1) + " seconds")
    scene.update(bodies(arm, t))
    const stage =
      t < arm.rise_s
        ? "Approach"
        : t < arm.rise_s + 1.3
          ? "Closing"
          : t < arm.cross_s - 0.4
            ? "Lifting"
            : t < arm.cross_s + 0.5
              ? "Carrying"
              : t < arm.open_s
                ? "Lowering"
                : t < arm.t.at(-1)
                  ? "Release"
                  : "Finished"
    text("stage", stage)
    if (t >= arm.t.at(-1)) settle()
  }
  function playFrame(now) {
    const step = Math.min(140, now - lastTime)
    lastTime = now
    show(t + step * 0.0024)
    if (playing) frame = requestAnimationFrame(playFrame)
  }
  function play(restart = false) {
    if (playing && !restart) {
      stop()
      title("Resume")
      return
    }
    $("timeline").hidden = false
    if (restart || measured || !t) {
      measured = false
      text("meas", "—")
      show(1.38)
    }
    title("Pause")
    run.querySelector("use").setAttribute("href", "#pause")
    verdict.textContent = "Replaying the pickup from the same release point…"
    if (reducedMotion.matches) return show(branch.arm.t.at(-1))
    playing = true
    lastTime = performance.now()
    frame = requestAnimationFrame(playFrame)
  }
  function select(index) {
    stop()
    t = 0
    branch = steps[index]
    measured = false
    const carton = current(),
      forecast = interpolate(plans[side].response, branch.f)
    preset = branch === carton.paths.own ? "own" : branch === carton.paths.swap ? "other" : "slider"
    setButtons("shortcuts", "preset", preset)
    progress(grip, index)
    text("angle", number(branch.f, "mrad"))
    grip.setAttribute("aria-valuetext", branch.f.toFixed(2) + " milliradians")
    text("pred", number(forecast?.[1], "N"))
    text("meas", "—")
    $("timeline").hidden = true
    time.max = branch.arm.t.at(-1)
    progress(time, 0)
    scene.update(bodies(carton.probe.clip, carton.probe.entry_s + 1.7))
    text("stage", "Test lift")
    title("Run pickup")
    const cross = "Try " + letter(1 - side) + "’s grip to see what changes."
    verdict.textContent =
      preset === "own"
        ? "The model chose this grip. " + cross
        : preset === "other"
          ? "Same test lift, now using the other carton’s grip."
          : "Your grip is " +
            Math.abs(branch.f - carton.paths.own.f).toFixed(2) +
            " mrad " +
            (branch.f > carton.paths.own.f ? "tighter" : "looser") +
            " than the model’s."
    run.disabled = false
  }
  function carton(i) {
    side = i
    const data = current()
    setButtons("cartons", "carton", side)
    text("sLabel", "Carton " + letter(side))
    $("shortcuts").lastElementChild.textContent = "Use " + letter(1 - i) + "’s grip"
    if (Math.abs(plans[i].closure_mrad - data.paths.own.f) > 0.001) throw Error("Model and archive disagree")
    // Only offer physical branches with a forecast. Never interpolate a simulated result.
    steps = [...data.stops, data.paths.own, data.paths.swap]
      .filter((x) => interpolate(plans[i].response, x.f))
      .sort((a, b) => a.f - b.f)
    grip.max = steps.length - 1
    grip.disabled = false
    select(steps.indexOf(data.paths.own))
  }
  for (const button of $("cartons").children) button.onclick = () => carton(Number(button.dataset.carton))
  for (const button of $("shortcuts").children)
    button.onclick = () =>
      select(steps.indexOf(current().paths[button.dataset.preset === "own" ? "own" : "swap"]))
  for (const button of $("cameras").children)
    button.onclick = () => {
      setButtons("cameras", "camera", button.dataset.camera)
      scene.preset(button.dataset.camera)
    }
  grip.oninput = () => select(+grip.value)
  time.oninput = () => {
    stop()
    measured = false
    text("meas", "—")
    verdict.textContent = "Paused. Move the timeline to the end to see the result."
    title("Resume")
    show(+time.value)
  }
  run.onclick = () => play()
  $("restart").onclick = () => play(true)
  document.addEventListener("visibilitychange", () => {
    if (playing && document.hidden) play()
  })
  carton(1)
}
