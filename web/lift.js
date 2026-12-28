import { Vector3 } from "three"
import { makeViewports } from "./parcels-scene.js"
import { chart, fillRange, inspect } from "./lift-report.js"

const $ = (id) => document.getElementById(id)
const text = (name, value) => {
  const element = typeof name === "string" ? $(name) : name
  if (element.textContent !== value) element.textContent = value
}
const symbol = (id, name) =>
  $(id)
    .querySelector("use")
    .setAttribute("href", "#" + name + "Icon")
const label = (id, value) => text($(id).querySelector("span"), value)
const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(x, high))
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
const scenes = Array.from(document.querySelectorAll(".scene"))
const gauges = Array.from(document.querySelectorAll(".stage"), (stage) => ({
  state: stage.querySelector(".state"),
  force: stage.querySelector(".force"),
  bar: stage.querySelector(".meter div"),
  push: Array.from(stage.querySelectorAll(".push")),
}))
const params = new URLSearchParams(location.search)
const direct = Number(params.get("grams"))
const initial = Number.isInteger(direct) && direct >= 80 && direct <= 180 ? direct : 100
const worker = new Worker(new URL("../assets/lift.worker.js?v=1", document.baseURI), { type: "module" })
let render,
  settings,
  frame,
  records = [],
  target = initial,
  deliver = params.get("deliver") === "1"
let stopped = false,
  paused = false,
  wide = false,
  mesh = false,
  ready = false,
  failed = false,
  resetting = false,
  command = 0,
  sent = false,
  lastTime = 0,
  acc = 0,
  drawId = 0
let auto = deliver
const popup = () => document.querySelector("dialog[open]")
const playing = () => ready && !failed && !stopped && !paused && !document.hidden && !popup()
function error(e) {
  failed = true
  for (const item of pending.values()) item.reject(e)
  pending.clear()
  $("loader").hidden = true
  $("error").hidden = false
  text(
    $("error").querySelector("span"),
    (e.message || "The simulation stopped.") + " Reload in a browser with WebGL 2 and WebAssembly enabled.",
  )
  for (const name of ["grams", "fill", "place", "pause", "reset", "inspect"]) $(name).disabled = true
  console.error(e)
}

function arrows(i, clip, cam) {
  const coords = clip.pads.map((p) => new Vector3(...p).project(cam)).sort((a, b) => a.x - b.x)
  const amount = clamp(clip.load[0] / 4)
  gauges[i].push.forEach((arrow, j) => {
    const point = coords[j]
    arrow.hidden = wide || amount < 0.04 || point.x < -0.96 || point.x > 0.96 || Math.abs(point.y) > 0.96
    arrow.style.left = 50 + 50 * point.x + (j ? 1 : -1) * 3.2 + "%"
    arrow.style.top = 50 - 50 * point.y + "%"
    arrow.style.setProperty("--bar", amount)
  })
}
function draw() {
  if (!frame || !records.length) return
  const row = records.at(-1)
  const change = clamp(row.finish / 65)
  const blend = change * change * (3 - 2 * change)
  const height = clamp((row.k + 128) / 385)
  const tight = [-10, -77, 119 + height * 14, 9, 10, 208]
  const both = [-10, 0, 131, 10, 18, 291]
  const shot = wide ? [-52, 0, 170, -32, 23, 620] : tight.map((v, i) => v + blend * (both[i] - v))
  frame.view.forEach((clip, i) => {
    clip.overlay = (cam) => arrows(i, clip, cam)
    render(i, 0, clip, 0, shot, mesh)
  })
}
function updateButtons() {
  const done = !!frame?.done,
    locked = !!frame?.locked
  const active = ready && !failed
  const changed = target !== 100 || (frame?.ready && records.at(-1)?.k >= settings.weigh)
  $("grams").disabled = !active || locked
  $("fill").disabled = !active || (locked && !done)
  $("place").disabled = !active || (locked && !done) || (deliver && !done)
  $("reset").disabled = !active
  $("inspect").disabled = !active || !records.some((r) => r.decision && r.signal)
  $("pause").disabled = !active || stopped || done
  symbol("pause", paused ? "start" : "pause")
  label("pause", paused ? "Resume" : "Pause")
  const goBack = target === 180
  symbol("fill", done ? "reset" : goBack ? "minus" : "add")
  label("fill", done ? "New lift" : goBack ? "Back to 100 g" : target === 100 ? "Add 80 g" : "Fill to 180 g")
  label("place", done ? "Replay changes" : locked ? "Placing…" : deliver ? "Queued…" : "Place on green")
  $("fill").classList.toggle("main", done || !changed)
  $("place").classList.toggle("main", !done && !!changed)
  $("grams").setAttribute("aria-valuetext", target + " grams")
  fillRange($("grams"))
}

function describe(data, row) {
  const done = data.done,
    lost = row.arms[0].lost
  if (done) {
    const [left, right] = row.results
    if (right !== "Delivered")
      return "The adaptive arm missed this delivery. Inspect its predictions or try another weight."
    const peak = row.arms[1].peak.toFixed(2)
    if (left === "Delivered")
      return "Both cartons arrived intact. The adaptive grip peaked at " + peak + " N."
    return (
      "The fixed grip " +
      (lost ? "dropped the carton" : "missed the landing") +
      ". The adaptive arm delivered it intact, peaking at " +
      peak +
      " N."
    )
  }
  if (paused)
    return data.locked
      ? "Paused during delivery. Resume to see where each carton lands."
      : "Paused. Move the slider to change the weight or resume the lift."
  if (data.locked) return "The grip is set for the crossing. Watch what lands on green."
  if (!data.ready)
    return target === 100
      ? "Both arms are lifting. Pick a weight or wait for the test lift."
      : "Both arms start at 100 g. The weight will change to " + target + " g in midair."
  if (row.grams !== target)
    return (
      (row.grams < target ? "Adding" : "Removing") +
      " weight at up to 55 g/s. The right arm senses the load through its elbow."
    )
  if (deliver) return "The arms will move to green once the load settles."
  if (row.arms[1].lost) return "The adaptive grip lost the carton. Reset to test another weight."
  if (lost && row.grams <= 100)
    return "The right arm eased its grip as the load fell. Add weight again or place the carton on green."
  if (lost) return "The left arm dropped its carton. Take weight out or place the other carton on green."
  if (row.k < settings.weigh) return "Drag the slider or add 80 g while both cartons are in the air."
  if (row.decision?.goal < row.fixed - 0.1)
    return "The right grip tightened. Adjust the weight again or place both cartons on green."
  if (row.decision?.goal > row.fixed + 0.1)
    return "The right grip eased. Adjust the weight again or place both cartons on green."
  return "Both arms are holding. Try 180 g to see how they react."
}

function display(data) {
  const row = records.at(-1)
  frame = data
  $("loader").hidden = true
  const complete = data.done
  $("lab").dataset.phase = complete
    ? "done"
    : data.locked
      ? "placing"
      : paused
        ? "paused"
        : data.idle
          ? "waiting"
          : data.ready
            ? "adjusting"
            : "lifting"
  for (const [i, pane] of gauges.entries()) {
    const a = row.arms[i]
    const force = complete ? a.peak : a.pinch
    const action = data.locked
      ? "Crossing"
      : i === 1 && row.decision?.goal < row.fixed - 0.1
        ? "Tighter"
        : i === 1 && row.decision?.goal > row.fixed + 0.1
          ? "Gentler"
          : "Holding"
    const status = complete
      ? row.results[i]
      : a.lost
        ? "Dropped"
        : a.landed
          ? "On green"
          : !data.ready
            ? "Lifting"
            : action
    text(pane.state, status)
    pane.state.dataset.mood = a.lost || (complete && status !== "Delivered") ? "bad" : a.landed ? "ok" : ""
    text(pane.force, (complete ? "Peak " : "") + force.toFixed(2) + " N")
    pane.bar.style.transform = "scaleX(" + clamp(force / 4) + ")"
  }
  text("mass", Math.round(row.grams) + " g")
  text("requested", row.grams === target ? "" : "Target " + target + " g")
  text("hint", describe(data, row))
  updateButtons()
  draw()
  chart(records, settings.weigh)
}

function schedule() {
  if (playing() && !sent && !drawId) drawId = requestAnimationFrame(loop)
}
let replay = null,
  events = [],
  interventions = [],
  testId = 0
const pending = new Map()
function measure(k, angle) {
  const id = ++testId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    worker.postMessage({ type: "compare", k, angle, id })
  })
}
// Share timed inputs only. The receiver reruns both arms in their own browser.
function sequence(raw) {
  if (!raw?.startsWith("#run=")) return null
  let previous = -1,
    until = settings.weigh,
    prior = 100,
    queued = false
  const out = []
  for (const item of raw.slice(5).split(",")) {
    const parts = /^(\d{1,7})\.(\d{2,3})(p?)$/.exec(item)
    if (!parts) return null
    const elapsed = Number(parts[1]),
      k = settings.start + elapsed,
      grams = Number(parts[2]),
      place = !!parts[3]
    if (
      grams < settings.low ||
      grams > settings.high ||
      elapsed <= previous ||
      k > until ||
      (!out.length && elapsed !== 0)
    )
      return null
    if (grams !== prior || (place && !queued && until === settings.weigh))
      until = Math.max(settings.weigh + settings.rise + 100, k + 360)
    prior = grams
    previous = elapsed
    queued = place
    out.push({ k, grams, deliver: place })
  }
  return out
}
function loop(now) {
  drawId = 0
  if (!playing() || sent) return
  const k = records.length ? records.at(-1).k + 1 : settings.start
  const speed = k < 0 ? 2 : frame?.locked ? 1.65 : 1
  acc += Math.min(135, lastTime ? now - lastTime : 20) * speed * 0.1
  lastTime = now
  let steps = Math.min(15, Math.floor(acc))
  if (steps <= 0) {
    schedule()
    return
  }
  if (replay) {
    while (replay.length && k >= replay[0].k) {
      const e = replay.shift()
      target = e.grams
      deliver = e.deliver
      $("grams").value = target
    }
    if (replay.length) steps = Math.min(steps, replay[0].k - k)
  }
  if (!events.length || events.at(-1).grams !== target || events.at(-1).deliver !== deliver)
    events.push({ k, grams: target, deliver })
  acc = Math.min(2, acc - steps)
  sent = true
  worker.postMessage({ type: resetting ? "reset" : "advance", id: command, steps, target, deliver })
  resetting = false
}
function resume() {
  stopped = false
  paused = false
  lastTime = 0
  schedule()
}
function reset(trace = null) {
  command++
  resetting = true
  replay = trace
  events = []
  interventions = []
  auto = false
  target = 100
  deliver = false
  frame = null
  records = []
  $("grams").value = target
  acc = 0
  updateButtons()
  resume()
}

function change(value) {
  if (frame?.locked) return
  target = value
  auto = false
  replay = null
  deliver = false
  $("grams").value = value
  text("requested", "Target " + target + " g")
  updateButtons()
  resume()
}
$("grams").addEventListener("input", (e) => change(Number(e.target.value)))
$("controls").onsubmit = (e) => e.preventDefault()
$("fill").onclick = () => (frame?.done ? reset() : change(target === 180 ? 100 : 180))
$("place").onclick = () => {
  if (frame?.done) {
    reset(events.slice())
    return
  }
  deliver = true
  replay = null
  updateButtons()
  resume()
}
$("pause").onclick = () => {
  paused = !paused
  if (!paused) resume()
  if (frame) display(frame)
}
$("reset").onclick = () => reset()
for (const name of ["mesh", "wide"]) {
  $(name).onclick = () => {
    if (name === "mesh") mesh = !mesh
    else wide = !wide
    $(name).setAttribute("aria-pressed", String(name === "mesh" ? mesh : wide))
    text(
      name,
      name === "mesh" ? (mesh ? "Show carton" : "Show physics") : wide ? "Close up" : "Show full arm",
    )
    draw()
  }
}
$("about").onclick = () => $("details").showModal()
$("inspect").onclick = () => inspect(records, settings, measure, interventions)
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("close", () => {
    lastTime = 0
    schedule()
  })
  dialog.addEventListener("click", (event) => {
    const box = dialog.getBoundingClientRect()
    if (
      event.target === dialog &&
      (event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom)
    )
      dialog.close()
  })
}
$("share").onclick = async () => {
  const url = new URL("./", location.href)
  const schedule = [...events, ...(replay || [])]
  if (schedule.length)
    url.hash =
      "run=" + schedule.map((e) => e.k - settings.start + "." + e.grams + (e.deliver ? "p" : "")).join(",")
  else {
    if (target !== 100 || deliver) url.searchParams.set("grams", target)
    if (deliver) url.searchParams.set("deliver", 1)
  }
  try {
    await navigator.clipboard.writeText(url.href)
    label("share", "Link copied")
    setTimeout(() => label("share", "Copy run link"), 1600)
  } catch {
    window.prompt("Copy this link to share the selected weight", url.href)
  }
}
document.addEventListener("visibilitychange", () => {
  lastTime = 0
  schedule()
})
new ResizeObserver(() => {
  if (records.length) chart(records, settings.weigh)
}).observe($("chart"))
const init = new Promise((resolve, reject) => {
  worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data))
  worker.onerror = reject
  worker.postMessage({ type: "init", id: -1 })
})
Promise.all([init, makeViewports(scenes, true)])
  .then(([info, view]) => {
    settings = info.settings
    replay = sequence(location.hash)
    if (replay) auto = true
    render = view
    $("grams").value = target
    $("share").disabled = false
    ready = true
    worker.onerror = error
    worker.onmessage = ({ data }) => {
      if (data.comparison || data.comparisonError) {
        const request = pending.get(data.id)
        pending.delete(data.id)
        if (data.comparison) request?.resolve(data.comparison)
        else request?.reject(Error(data.comparisonError))
        return
      }
      sent = false
      if (data.error) {
        error(Error(data.error))
        return
      }
      if (data.id === command) {
        records.push(...data.rows)
        if (!records.length) {
          error(Error("No simulation frames"))
          return
        }
        const row = records.at(-1)
        stopped = data.done || (data.idle && row.target === target && !deliver)
        if (data.idle && replay?.length && replay[0].k === row.k + 1) stopped = false
        if (reduced && records.length === data.rows.length && !auto && !replay) paused = true
        display(data)
      }
      schedule()
    }
    schedule()
  })
  .catch(error)
