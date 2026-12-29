import { Vector3 } from "three"
import { makeViewports } from "./parcels-scene.js"
import { challenge, controls, same } from "./adapt-script.mjs"
import { $, text, force, range, forecast, inspect, chart } from "./adapt-report.js"
import { signal, inspectMotors } from "./motor-report.js"
import { replayCatch } from "./catch.js"

const initial = [100, 0.7, 4]
const scenes = Array.from(document.querySelectorAll(".scene"))
const arms = Array.from(document.querySelectorAll(".arm"), (node) => ({
  node,
  request: node.querySelector(".request"),
  state: node.querySelector(".state"),
  measured: node.querySelector(".measured"),
  meter: node.querySelector(".meter i"),
  arrows: Array.from(node.querySelectorAll(".push")),
}))
const inputs = ["grams", "friction", "fragility"].map($)
const params = new URLSearchParams(location.search)
const optical = params.get("tracker") === "1"
const requested = params.get("current")
const profile = !optical && ["fresh", "lag", "aligned"].includes(requested) ? requested : null
const timing = {
  fresh: "Simulated STS readings. Position and current arrive together.",
  lag: "Simulated STS readings. Current arrives 10 ms late.",
  aligned: "Current still arrives 10 ms late. The arm estimates the delay from its own pulses.",
}
if (profile) {
  $("lab").dataset.current = profile
  document.querySelector('[data-profile="' + profile + '"]').setAttribute("aria-current", "true")
  text("timingMenu", profile === "lag" ? "Let the arm estimate the delay →" : "Compare motor timing →")
}
let disabled = !optical && params.get("response") === "off"
document.body.classList.toggle("motors", !optical)
for (const el of document.querySelectorAll("[data-motors]")) el.hidden = optical
for (const el of document.querySelectorAll("[data-optical]")) el.hidden = !optical
if (optical) {
  text("question", "Can one grip handle both?")
  text("method", "Earlier experiment with motor signals and a simulated optical tracker.")
  text("cadence", "Every 60 ms")
  text("positionGrid", "0 to 21 mrad plus the earlier 13.55 mrad setting")
  text("positionWins", "0 / 86")
  $("fixedData").href = $("fixedData").href.replace("motor_sweep", "adapt_sweep")
}
const worker = new Worker(new URL("../assets/adapt.worker.js?v=3", document.baseURI), { type: "module" })
const symbol = (name, s) =>
  $(name)
    .querySelector("use")
    .setAttribute("href", "#" + s + "Icon")
const label = (name, s) => text($(name).querySelector("span"), s)
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(x, b))
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
const popup = () => document.querySelector("dialog[open]")
let settings,
  render,
  frame,
  first = controls[0],
  target = initial,
  replay = [],
  events = [],
  records = [],
  series = [],
  comparisons = []
let id = 0,
  timer = 0,
  previous = 0,
  credit = 0,
  hold = false,
  paused = false,
  ready = false,
  resetting = true,
  sent = false,
  failed = false
let deliver = false,
  mode = "manual",
  wide = false,
  mesh = false
let forecastStop = "",
  latestPointer = 0
const waiting = new Map()
const next = () => (records.length ? records.at(-1).k + 1 : settings.start)
const playing = () => ready && !hold && !paused && !document.hidden && !popup() && !failed
function error(e) {
  failed = true
  for (const pending of waiting.values()) pending.reject(e)
  waiting.clear()
  $("loader").hidden = true
  $("lab").dataset.phase = "error"
  $("error").hidden = false
  text(
    "error",
    (e.message || "Simulation interrupted.") +
      " Reload with WebGL 2 and WebAssembly enabled, or watch the video below.",
  )
  for (const control of document.querySelectorAll("#actions button,#lab button,#lab input,.tools button"))
    control.disabled = true
  console.error(e)
}

function arrows(i, clip, cam) {
  const points = clip.pads.map((p) => new Vector3(...p).project(cam)).sort((a, b) => a.x - b.x)
  const size = clamp(clip.load[0] / 3.4)
  for (const [j, arrow] of arms[i].arrows.entries()) {
    const p = points[j]
    arrow.hidden = wide || size < 0.03 || Math.abs(p.x) > 0.95 || Math.abs(p.y) > 0.96
    arrow.style.left = 50 + 50 * p.x + (j ? 1 : -1) * 3.3 + "%"
    arrow.style.top = 50 - 50 * p.y + "%"
    arrow.style.setProperty("--bar", size)
  }
}
function draw() {
  if (!frame || !records.length) return
  const r = records.at(-1)
  const change = clamp(r.finish / 77)
  const blend = change * change * (3 - 2 * change)
  const height = clamp((r.k + 106) / 391)
  const tight = [-10, -77, 121 + height * 14, 7, 9, 199]
  const both = [-10, 0, 131, 10, 18, 291]
  const shot = wide ? [-52, 0, 170, -32, 23, 620] : tight.map((v, i) => v + blend * (both[i] - v))
  frame.view.forEach((clip, i) => {
    clip.overlay = (cam) => arrows(i, clip, cam)
    render(i, 0, clip, 0, shot, mesh)
  })
}

function knobs(values, actual = values) {
  const [g, m, b] = values
  const positions = [g, 100 * m, 450 - 100 * b]
  const outputs = [Math.round(g) + " g", m.toFixed(2), b.toFixed(2) + " N limit"]
  for (const [i, input] of inputs.entries()) {
    input.value = positions[i]
    range(input)
    input.setAttribute("aria-valuetext", outputs[i])
    text(["g", "m", "b"][i], outputs[i])
    input.parentElement.classList.toggle("moving", Math.abs(actual[i] - target[i]) > 1e-6)
  }
}
function buttons() {
  const done = !!frame?.done,
    locked = !!frame?.locked,
    auto = mode !== "manual" && !done
  const on = ready && !failed
  $("run").disabled = !on || auto
  label(
    "run",
    auto ? (mode === "challenge" ? "Running…" : "Replaying…") : done ? "Run again" : "Run challenge",
  )
  symbol("run", done ? "reset" : "play")
  $("pause").disabled = !on || hold || done
  label("pause", paused ? "Resume" : "Pause")
  symbol("pause", paused ? "play" : "pause")
  for (const name of ["reset", "custom", "mesh", "wide", "share", "tryFixed"]) $(name).disabled = !on
  for (const input of inputs) input.disabled = !on || locked || deliver
  $("place").disabled = !on || (!done && (locked || deliver))
  $("place").classList.toggle("key", mode === "manual" && !!events.length && !done && !deliver)
  label(
    "place",
    done
      ? !optical
        ? disabled
          ? "Replay with slip response"
          : "Replay without slip response"
        : mode === "challenge"
          ? "Try a fixed grip"
          : "Replay changes"
      : locked
        ? "Placing…"
        : deliver
          ? "Queued…"
          : "Place on green",
  )
  $("inspect").disabled = !on || !series.length
}
function message(r) {
  const d = series.at(-1),
    a = r.arms[1],
    b = r.arms[2]
  if (frame.done) {
    const count = r.results.filter((result) => result === "Delivered").length
    if (disabled && r.results[1] === "Dropped" && series.some((s) => s.slipping))
      return ["Dropped", "The middle arm ignored the slip warning. Replay with the response on to compare."]
    if (profile === "lag" && mode === "challenge" && r.results[1] === "Dropped" && !disabled)
      return ["Dropped", "Current and position were out of step. Open Slip signal to test automatic timing."]
    if (count === 3)
      return ["Delivered", "All three grips worked. Try lowering friction or making the walls more fragile."]
    if (count === 1 && r.results[1] === "Delivered" && mode === "challenge")
      return [
        "Delivered",
        optical
          ? "Only the adaptive arm delivered intact. All 139 fixed settings tested failed this challenge."
          : "Only the middle arm delivered intact. Open Slip signal to test the old grip.",
      ]
    if (count === 1 && r.results[1] === "Delivered")
      return ["Delivered", "Only the adaptive arm landed on green with the carton intact."]
    if (r.results[1] !== "Delivered")
      return [
        "Finished",
        "The adaptive grip failed this run. Try lighter contents, more friction or stronger walls.",
      ]
    return ["Delivered", "Two grips worked. Try the challenge or change the left arm’s fixed grip."]
  }
  if (paused) return ["Paused", "Resume the lift or move a slider to take over."]
  if (frame.locked)
    return ["Placing", "The arms keep their final grip for the crossing. Watch what reaches green."]
  if (deliver) return ["Settling", "The arms will cross once the carton properties settle."]
  if (!frame.ready) return ["Lifting", "Three copies of the same carton start at 100 g."]
  if (disabled && a.lost && series.some((s) => s.slipping))
    return ["Dropped", "The middle arm ignored the alert. Watch where the carton lands."]
  if (a.lost || a.wall >= 0.5)
    return [
      "Grip failed",
      "The adaptive grasp failed. Reset for a fresh carton or inspect an earlier prediction.",
    ]
  const alarm = series.findLast((s) => s.slipping)
  if (!optical && alarm && r.k - alarm.k < 120) {
    const from = records[alarm.k - settings.start].reading.request
    return disabled
      ? ["Ignored", "The model flagged a slip. Its warning cannot change the grip in this replay."]
      : alarm.goal > from
        ? [
            "Slip alert",
            "Motor feedback raised the grip request from " + force(from) + " to " + force(alarm.goal) + ".",
          ]
        : ["Slip alert", "The motor pattern suggests slip. The model is checking the wall limit."]
  }
  if (mode === "challenge") {
    if (r.k < challenge[1].k) {
      if (b.wall >= 11)
        return ["Crushed", "The strong grip has crushed the carton. Its fingers reopen at the travel limit."]
      if (b.wall >= 0.5)
        return [
          "Soft walls",
          "The strong grip has left a " + b.wall.toFixed(1) + " mm dent. The middle arm backed off.",
        ]
      return ["Soft walls", "The walls are getting weaker. Watch the top of the green band fall."]
    }
    if (r.k < challenge[2].k)
      return ["Stiffer walls", "Wall strength returns. Permanent dents stay. The weight is still 100 g."]
    if (!optical && !alarm && r.arms[0].lost)
      return ["Slippery", "The left carton fell. The middle arm is still checking for slip."]
    if (!disabled && r.arms[0].lost && r.arms[0].wall < 0.5 && d?.mu < 0.44)
      return ["Slippery", "The left grip lost contact. The middle arm sensed slip and tightened."]
    if (d?.slipping) return ["Slippery", "The carton starts to slip. The middle arm raises its grip."]
    return ["Slippery", "Friction is falling. The arm needs to feel movement before it can react."]
  }
  if (mode === "replay") return ["Replay", "The same changes are running again from the original grasp."]
  if (!events.length)
    return ["Your turn", "Run the challenge or drag any slider to change all three cartons mid-lift."]
  const diff = r.physical.map((v, i) => Math.abs(v - target[i]) > 1e-6)
  if (diff.some(Boolean))
    return [
      "Changing",
      diff[0]
        ? "The elbow senses the changing load."
        : diff[1]
          ? "Friction changes how much grip it takes to hold the carton."
          : "A lower wall limit makes the carton easier to crush.",
    ]
  if (hold) return ["Holding", "Change another property or place the cartons on green."]
  return [
    "Testing",
    "The model updates its forecast as the fingers feel the carton. You can change any slider again.",
  ]
}

function display(data) {
  frame = data
  const r = records.at(-1)
  $("loader").hidden = true
  $("lab").dataset.phase = data.done
    ? "done"
    : paused
      ? "paused"
      : data.locked
        ? "placing"
        : hold
          ? "waiting"
          : data.ready
            ? "adjusting"
            : "lifting"
  $("lab").dataset.tick = r.k
  const d = series.at(-1)
  const names = [first, d?.goal ?? settings.initial, controls[1]]
  for (const [i, pane] of arms.entries()) {
    const a = r.arms[i]
    const status = data.done
      ? r.results[i]
      : a.wall >= 11
        ? "Crushed"
        : a.wall >= 0.5
          ? "Dented"
          : a.lost
            ? "Dropped"
            : a.landed
              ? "On green"
              : data.locked
                ? "Crossing"
                : r.k < 0
                  ? "Lifting"
                  : i === 1 && !optical && series.some((v) => v.slipping && r.k - v.k < 65)
                    ? disabled
                      ? "Ignored"
                      : "Slip alert"
                    : i === 1 && d?.low === null
                      ? "At risk"
                      : i === 1 && d?.goal < 1.6
                        ? "Gentler"
                        : i === 1 && d?.goal >= (optical ? 2.1 : 2.3)
                          ? "Firmer"
                          : "Holding"
    const bad = a.wall >= 0.5 || a.lost || (data.done && status !== "Delivered")
    pane.node.dataset.grade = bad ? "bad" : data.done ? "good" : ""
    text(pane.state, status)
    text(pane.request, force(names[i]))
    const reading = data.done ? a.peak : a.display
    text(pane.measured, force(reading) + (data.done ? " peak" : " measured"))
    pane.meter.style.width = 100 * clamp(reading / 3.5) + "%"
  }
  if (!forecastStop && (data.locked || r.arms[1].lost || r.arms[1].wall >= 0.5))
    forecastStop = r.arms[1].wall >= 0.5 ? "dent" : r.arms[1].lost ? "lost" : "crossing"
  const [phase, tip] = message(r)
  text("phase", phase)
  text("tip", tip)
  knobs(mode === "manual" ? target : r.physical, r.physical)
  forecast(series, r.fixed, forecastStop, data.done, disabled)
  if (!optical) signal(series, disabled, forecastStop)
  buttons()
  draw()
}
function schedule() {
  if (!timer && !sent && playing()) timer = requestAnimationFrame(loop)
}
function resume() {
  previous = credit = 0
  hold = paused = false
  schedule()
}
function reset(plan = [], name = "manual", f = controls[0]) {
  id++
  $("lab").dataset.phase = "resetting"
  $("lab").dataset.blind = String(disabled)
  if (!optical) {
    text(
      "method",
      disabled
        ? "Slip response off. The middle arm can still adjust to weight and softer walls."
        : (timing[profile] ??
            "Only the middle arm adapts. It reads motor positions and current, with no camera."),
    )
    text(arms[1].node.querySelector("h2"), disabled ? "Alert off" : "Adaptive")
    signal([], disabled, "")
  }
  $("lab").dataset.tick = settings.start - 1
  first = f
  mode = name
  target = initial
  replay = plan.slice()
  series = []
  events = []
  comparisons = []
  records = []
  frame = null
  forecastStop = ""
  resetting = true
  deliver = false
  knobs(initial)
  text(arms[0].request, force(first))
  text(arms[1].request, "— N")
  for (const pane of arms) {
    text(pane.state, "Lifting")
    pane.node.dataset.grade = ""
    pane.meter.style.width = "0"
    text(pane.measured, "—")
  }
  forecast(series, [first, controls[1]], "")
  resume()
  buttons()
}
function speed(k) {
  if (k < 0) return 2.35
  if (frame?.locked) return 1.85
  if (mode === "challenge") {
    // Only display pacing changes. Physical time is always integrated at 1 ms.
    if (!optical && k >= 2240 && k < 2380) return 0.42
    if (k >= 2180 && k < 2335) return 0.59
    if (k >= 420 && k < 1370) return 4.65
    if (k >= 1370 && k < 1620) return 1.35
    if (k >= 1620 && k < 2180) return 2.05
    return 1.3
  }
  return frame?.rows.at(-1)?.arms.some((a) => a.wall > 0.5 && a.wall < 10) ? 3.3 : 1.55
}
function loop(now) {
  timer = 0
  if (!playing() || sent) return
  const k = next()
  credit += Math.min(135, previous ? now - previous : 20) * 0.1 * speed(k)
  previous = now
  let steps = Math.min(38, Math.floor(credit))
  if (steps <= 0) {
    schedule()
    return
  }
  while (replay.length && replay[0].k <= k) {
    const e = replay.shift()
    if (e.target) target = e.target
    deliver = !!e.place
  }
  if (replay.length) steps = Math.min(steps, replay[0].k - k)
  const prior = events.at(-1)
  if (!same(prior?.target ?? initial, target) || !!prior?.place !== deliver)
    events.push({ k, target, place: deliver })
  credit = Math.min(2, credit - steps)
  sent = true
  worker.postMessage({
    id,
    type: resetting ? "reset" : "advance",
    first,
    steps,
    place: deliver,
    target,
    continuing: replay.length > 0,
    disableSlip: disabled,
  })
  resetting = false
}
function respond({ data }) {
  if (data.comparison || data.comparisonError) {
    const item = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.comparison) item?.resolve(data.comparison)
    else item?.reject(Error(data.comparisonError))
    return
  }
  sent = false
  if (data.id === id) {
    if (data.error) {
      error(Error(data.error))
      return
    }
    for (const r of data.rows) {
      records.push(r)
      if (!forecastStop && r.decision && !r.arms[1].lost && r.arms[1].wall < 0.5) series.push(r.decision)
    }
    if (!records.length) {
      error(Error("No simulation samples"))
      return
    }
    hold = data.done || (data.idle && !deliver && same(records.at(-1).target, target) && !replay.length)
    if (hold && !data.done && mode === "replay") mode = "manual"
    if (reduced && records.length === data.rows.length && mode === "manual" && !events.length) paused = true
    display(data)
  }
  schedule()
}
function measure(k, force, playback = false) {
  const request = "test" + ++latestPointer
  return new Promise((resolve, reject) => {
    waiting.set(request, { resolve, reject })
    worker.postMessage({ id: request, type: "check", k, force, playback })
  })
}
function scriptHash(steps) {
  return steps
    .map((e) =>
      [
        e.k - settings.start,
        Math.round(e.target[0]),
        Math.round(100 * e.target[1]),
        Math.round(100 * e.target[2]),
        Number(e.place),
      ].join("."),
    )
    .join(",")
}
function readPlan() {
  if (!location.hash.startsWith("#run=")) return null
  const entries = location.hash.slice(5).split(","),
    list = []
  if (entries.length > 2000) return null
  let previous = settings.start - 1
  for (const value of entries) {
    if (!/^\d{1,6}\.\d{2,3}\.\d{2}\.\d{3}\.[01]$/.test(value)) return null
    const [offset, g, m, b, p] = value.split(".").map(Number)
    const k = offset + settings.start
    if (
      k <= previous ||
      offset > 180000 ||
      list.at(-1)?.place ||
      g < 80 ||
      g > 180 ||
      m < 22 ||
      m > 95 ||
      b < 150 ||
      b > 450
    )
      return null
    list.push({ k, target: [g, m / 100, b / 100], place: !!p })
    previous = k
  }
  return list
}
function run() {
  if (frame?.ready && next() === settings.weigh && !events.length && !deliver) {
    replay = challenge.slice()
    mode = "challenge"
    resume()
    buttons()
  } else reset(challenge, "challenge", first)
}
function takeOver() {
  mode = "manual"
  replay = []
  target = [+inputs[0].value, +inputs[1].value / 100, (450 - inputs[2].value) / 100]
  knobs(target, records.at(-1)?.physical)
  resume()
  buttons()
}
for (const input of inputs) input.oninput = takeOver
$("run").onclick = run
$("reset").onclick = () => {
  disabled = false
  reset()
}
$("pause").onclick = () => {
  paused = !paused
  previous = 0
  if (frame) display(frame)
  schedule()
}
$("place").onclick = () => {
  if (frame?.done) {
    if (!optical) {
      disabled = !disabled
      reset(mode === "challenge" ? challenge : events, mode === "challenge" ? "challenge" : "replay", first)
    } else if (mode === "challenge") pickFixed()
    else reset(events, "replay", first)
    return
  }
  mode = "manual"
  replay = []
  deliver = true
  resume()
  buttons()
}
for (const name of ["wide", "mesh"]) {
  $(name).onclick = () => {
    if (name === "mesh") mesh = !mesh
    else wide = !wide
    $(name).setAttribute("aria-pressed", String(name === "mesh" ? mesh : wide))
    label(name, name === "mesh" ? (mesh ? "Show carton" : "Physics mesh") : wide ? "Close up" : "Full arms")
    draw()
  }
}
$("about").onclick = () => $("how").showModal()
$("sweep").onclick = () => $("results").showModal()
$("inspect").onclick = () => inspect(records, series, comparisons, events, measure, disabled, profile)
$("sensing").onclick = () => inspectMotors(records, series, disabled, profile)
for (const name of ["timingHelp", "timingMenu"]) {
  $(name).onclick = () => $("timing").showModal()
}
$("retest").onclick = () => {
  const alarm = series.find((s) => s.slipping)
  if (!alarm) return
  const prior = records[alarm.k - settings.start].requests[1]
  $("motorDialog").close()
  replayCatch(measure(alarm.k, prior, true), comparisons, reduced)
}
$("allGrips").onclick = () => {
  $("catchDialog").close()
  $("inspect").click()
  $("alertTick").click()
  $("check").click()
}
$("first").oninput = () => {
  text("firstValue", force($("first").value / 100))
  range($("first"))
}
function pickFixed() {
  $("first").value = first * 100
  $("first").oninput()
  $("replayFixed").disabled = !events.length || !frame?.done
  $("fixedDialog").showModal()
}
$("custom").onclick = pickFixed
$("tryFixed").onclick = () => {
  $("results").close()
  if (ready && !failed) pickFixed()
}
for (const name of ["runFixed", "replayFixed"]) {
  $(name).onclick = () => {
    $("fixedDialog").close()
    const standard = name === "runFixed"
    reset(standard ? challenge : events, standard ? "challenge" : "replay", $("first").value / 100)
  }
}
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("close", () => {
    previous = 0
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
  if (optical) url.searchParams.set("tracker", "1")
  if (profile) url.searchParams.set("current", profile)
  if (disabled) url.searchParams.set("response", "off")
  if (first !== controls[0]) url.searchParams.set("fixed", first.toFixed(2))
  if (mode === "challenge") url.searchParams.set("demo", "1")
  else {
    const pending = [...events, ...replay]
    if (pending.length) url.hash = "run=" + scriptHash(pending)
  }
  try {
    await navigator.clipboard.writeText(url.href)
    label("share", "Link copied")
    setTimeout(() => label("share", "Copy run link"), 1700)
  } catch {
    window.prompt("Copy this run link", url.href)
  }
}
document.addEventListener("visibilitychange", () => {
  previous = 0
  schedule()
})
new ResizeObserver(() => chart(series, [first, controls[1]], !!forecastStop)).observe($("chart"))
const init = new Promise((resolve, reject) => {
  worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data))
  worker.onerror = reject
  worker.postMessage({ type: "init", id: -1, optical, profile })
})
Promise.all([init, makeViewports(scenes, true)])
  .then(([info, view]) => {
    settings = info.settings
    render = view
    const fixed = Number(params.get("fixed"))
    const chosen =
      Number.isInteger(+(fixed * 20).toFixed(7)) && fixed >= 0.8 && fixed <= 3.4 ? fixed : controls[0]
    const incoming = readPlan(),
      auto = params.get("demo") === "1"
    worker.onmessage = respond
    worker.onerror = error
    ready = true
    reset(incoming ?? (auto ? challenge : []), incoming ? "replay" : auto ? "challenge" : "manual", chosen)
  })
  .catch(error)
