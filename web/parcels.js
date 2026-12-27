import { makeViewports, shot } from "./parcels-scene.js"
import { timeAt, playbackClock, inspectMoment, mm, position, routePosition } from "./parcel-motion.mjs"
import { configureSleeve, sleeveMeter, pickupStory, squeezeReading } from "./sleeve-view.js"
import { guideFor, makeGuideEditor, description, measure } from "./parcel-guide.mjs"

import { makeEditor } from "./parcel-editor.js"
import { names, formatValue, command, decision } from "./parcel-settings.mjs"
import { forecast, showForecast, saveRun, recordTrial } from "./parcel-report.js"

const $ = (id) => document.getElementById(id)
const text = (node, str) => {
  const x = typeof node === "string" ? $(node) : node
  if (x.textContent !== str) x.textContent = str
}
const pressed = (id, value) => $(id).setAttribute("aria-pressed", String(value))
const nouns = ["carton", "parcel"]
const colors = ["apple", "blue"]

const route = new URLSearchParams(location.search).get("demo")
const experiment = ["friction", "fragility", "dent"].includes(route) ? route : null
const guide = guideFor(experiment)
const folding = guide?.policy === "sleeve"
const gripText = (f) => (folding ? f.toFixed(0) + " mN·m" : fixed(f) + " mrad")
const shape = (i) => guide?.index ?? i
const nameOf = (i) => guide?.pair[i] ?? names[i]
function sideName(phase, j, index) {
  if (phase === "early") return j ? "Open early" : "Old grip"
  if (phase === "probe") return nameOf(index)
  if (phase === "prior") return guide ? (j ? "New grip" : "Old grip") : j ? "Previous grip" : "New grip"
  if (phase === "preview" || phase === "custom") return j ? "Your grip" : "Robot’s grip"
  if (guide) return j ? "New grip" : "Original grip"
  if (phase === "compare") return j ? (index ? "Carton’s grip" : "Parcel’s grip") : "Robot’s grip"
  if (phase === "swap") return index ? "Carton’s grip" : "Parcel’s grip"
  return "Robot’s grip"
}
const labels = {
  intact: "Intact",
  dented: "Dented",
  crushed: "Crushed",
  slipped: "Slipped",
  "no lift": "No lift",
  "off target": "Off target",
  "lost contact": "Grip lost",
  divider: "Hit divider",
  "early opening": "Released early",
  "contact spike": "Unstable contact",
  "other contact": "Unexpected contact",
  "still held": "Still held",
  clearance: "Too low",
}
const stages = Array.from(document.querySelectorAll(".stage"))

const reduced = matchMedia("(prefers-reduced-motion: reduce)")
const worker = new Worker("../assets/parcels.worker.js?v=6", { type: "module" })
// The two pickups share a post-test snapshot but integrate independently.
// Single-worker fallback for low-memory devices.
const branch =
  folding && (navigator.hardwareConcurrency ?? 4) > 2 && (navigator.deviceMemory ?? 4) > 2
    ? new Worker("../assets/parcels.worker.js?v=6", { type: "module" })
    : null
let referencePickup = null
const waiting = new Map()
let serial = 0,
  failed = false
function ask(type, params = {}, target = worker) {
  if (failed) return Promise.reject(Error("Please reload the experiment."))
  const id = ++serial
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    target.postMessage({ id, type, ...params })
  })
}
worker.onmessage = ({ data }) => {
  if (data.progress) {
    text(guide ? "progress" : "load", "Loading simulation · " + data.progress + "/4")
    return
  }
  const task = waiting.get(data.id)
  if (!task) return
  waiting.delete(data.id)
  if (data.error) task.reject(Error(data.error))
  else task.resolve(data.result)
}
function fail(err) {
  failed = true
  stop()
  worker.terminate()
  branch?.terminate()
  for (const task of waiting.values()) task.reject(err)
  waiting.clear()
  $("error").hidden = false
  $("guideLoading").hidden = $("chapters").hidden = $("show").hidden = $("choose").hidden = true
  text("reason", err.message || "Check WebGL 2 and WebAssembly support.")
}
worker.onerror = () => fail(Error("The simulation worker couldn’t load. Please try again."))

if (branch) {
  branch.onmessage = worker.onmessage
  branch.onerror = worker.onerror
}

let display,
  settings,
  guess = -1,
  previous,
  prior,
  early,
  lastChoice,
  trials,
  probes,
  chosen,
  swapped,
  view,
  elapsed = 0,
  playing = false,
  anim = 0,
  last,
  rate = 1,
  wide = false,
  physicsView = false,
  completed = false,
  busy = false,
  selection = 0,
  mode = "question",
  next
const comparison = (phase = mode) => ["compare", "custom", "prior", "early"].includes(phase)
const duration = () => view.points.at(-1)[0]
const describe = (title, body, note = "") => {
  text("headline", title)
  text("subtitle", body)
  text("explain", note)
}
function button(label, fn, icon = "arrow") {
  next = fn
  $("action").hidden = false
  text($("action").querySelector("span"), label)
  $("action")
    .querySelector("use")
    .setAttribute("href", "#" + icon)
}
const steps = Array.from($("chapters").querySelectorAll("[data-step]"))
const activeStep = () => (mode === "preview" ? "custom" : mode)
const canSwap = () => !guide && approved().length === 2 && command(probes[0]) !== command(probes[1])
function controls() {
  const phase = activeStep()
  const ready = !!probes
  const allowed = ready ? approved() : []
  const preview = mode === "preview"
  const priorOptions = ready ? alternatives() : []
  const locked = ready && !canSwap()
  $("prior").hidden = !guide && !priorOptions.length
  for (const node of steps) {
    const step = node.dataset.step
    if (phase === step) node.setAttribute("aria-current", "step")
    else node.removeAttribute("aria-current")
    const needsGrip =
      ready &&
      (((step === "chosen" || step === "custom") && !allowed.length) ||
        (folding && step === "custom" && !allowed.includes(1)) ||
        (step === "early" && (!folding || !allowed.includes(0) || !probes[1].first.safe)))
    const noSwap = locked && (step === "swap" || step === "compare")
    const noPrior = step === "prior" && !priorOptions.length
    node.disabled = busy || needsGrip || noSwap || noPrior
    node.title = needsGrip
      ? "Requires a safe test lift and a chosen grip."
      : noSwap
        ? "Requires two different grips."
        : noPrior
          ? "Change the setting and test again to compare grips."
          : ""
  }
  $("fork").hidden =
    !!guide ||
    !(phase === "prior"
      ? priorOptions.length > 1
      : phase === "compare" || (phase === "custom" && allowed.length === 2))
  $("custom").hidden = phase !== "custom"
  $("playback").hidden = !view || preview
  $("physicsLegend").hidden = !physicsView || $("playback").hidden
  $("cut").hidden = !view?.moment
  if (view?.moment)
    text(
      "cut",
      view.key === view.moment.key
        ? "Full pickup"
        : view.moment.key === "crush"
          ? "Replay crush"
          : "Key moment",
    )
  for (const id of [
    "time",
    "playButton",
    "speed",
    "camera",
    "layers",
    "cut",
    "download",
    "action",
    "compareRed",
    "compareBlue",
    "jaw",
  ])
    $(id).disabled = busy
  if (guide) guideEditor.lock(busy)
  $("show").dataset.mode = phase
  $("action").setAttribute("aria-busy", String(busy))
  text("status", busy ? "Simulating contact in MuJoCo…" : "")
}

async function run(fn) {
  if (busy) return
  stop()
  busy = true
  controls()
  try {
    await fn()
  } catch (e) {
    fail(e)
  } finally {
    busy = false
    controls()
  }
}
const readings = stages.map((node) =>
  Object.fromEntries(
    ["name", "detail", "reading", "force", "force i", "force b"].map((k) => [k, node.querySelector("." + k)]),
  ),
)
const fixed = (x) => Math.max(0, x).toFixed(2)
const approved = () => probes.flatMap((p, i) => (command(p) === null ? [] : [i]))
const winner = () => {
  const [a, b] = probes.map(command)
  if (a === null || b === null || fixed(a) === fixed(b)) return null
  return a > b ? 0 : 1
}
function gripLabel(i) {
  if (approved().length === 1) return "Grip selected"
  const k = winner()
  return k === null ? "Equal grip" : i === k ? "Firmer grip" : "Gentler grip"
}
function report(j, hue, title, detail, reading, force = null, forecast = null) {
  const node = readings[j]
  if (stages[j].dataset.hue !== hue) stages[j].dataset.hue = hue
  text(node.name, title)
  text(node.detail, detail)
  text(node.reading, reading)
  const fraction = (n) => Math.min(1, Math.max(0, n / 5))
  node.force.classList.toggle("over", force > 5)
  node.force.style.visibility = force === null ? "hidden" : "visible"
  node["force i"].style.transform = "scaleX(" + fraction(force) + ")"
  node["force b"].hidden = forecast === null
  if (forecast !== null) node["force b"].style.left = 100 * fraction(forecast) + "%"
}
function stopped(j, i) {
  const p = probes[i]
  if (decision(p) === "declined")
    return report(
      j,
      "muted",
      "No grip selected",
      "No suitable range",
      Math.max(0, p.first.highest_mm).toFixed(1) + " mm test lift",
    )
  if (p.first.crush_s != null)
    return report(
      j,
      "bad",
      "Crushed in test",
      "Pickup blocked",
      p.first.final_width_mm.toFixed(1) + " mm wide",
    )
  const dent = p.first.wall_mm >= (folding ? 0.5 : 1)
  report(
    j,
    "bad",
    "Pickup blocked",
    dent ? "Dented during test" : "Unsafe test lift",
    fixed(p.first.wall_mm) + " mm peak compression",
  )
}
function showPlan(j, i) {
  const p = probes[i],
    f = command(p)
  if (f === null) return stopped(j, i)
  if (folding)
    return report(
      j,
      colors[shape(i)],
      i ? "New grip" : "Original grip",
      gripText(f),
      fixed(p.plan.pinch_N) + " N predicted peak",
    )
  const last = previous?.[i]
  const n = p.plan.predicted_N
  const difference = !last
    ? ""
    : last.command === null
      ? " · previously skipped"
      : fixed(last.force) === fixed(n)
        ? " · same forecast"
        : " · was " + fixed(last.force) + " N"
  report(
    j,
    colors[shape(i)],
    guide ? (i ? "New grip" : "Original grip") : gripLabel(i),
    fixed(n) + " N predicted",
    gripText(f) + difference,
    n,
    last?.force ?? null,
  )
}
// The grade groups several landing failures together. Use the final pose
// to distinguish a tipped package on green from a miss or a transient wobble.
const badTilt = (r) => r.outcome === "off target" && r.final_tilt_deg > 10
function resultLabel(r) {
  if (r.contact_spike) return "Unreliable"
  if (badTilt(r)) return r.final_tilt_deg >= 45 ? "Tipped" : "Tilted"
  return labels[r.outcome] || r.outcome
}
function resultNote(r) {
  if (r.contact_spike) return "Unstable contact"
  if (badTilt(r)) {
    const tilt = Math.round(r.final_tilt_deg * 10) / 10
    return (tilt > 10 ? tilt : ">10") + "° tilt · 10° limit"
  }
  if (r.outcome === "crushed")
    return r.squeezed_on_white ? "Crushed before lift" : r.final_width_mm.toFixed(1) + " mm wide"
  if (r.outcome === "off target") {
    return r.landing_error_mm > 15 ? r.landing_error_mm.toFixed(1) + " mm off center" : "Landing check failed"
  }
  if (r.outcome === "divider") return "Contact with divider"
  if (r.outcome === "slipped" && r.clip.airborne > 0.1) return "Fell " + r.clip.airborne.toFixed(1) + " mm"
  if (r.outcome === "no lift") return "Stayed on the pad"
  return fixed(r.wall_mm) + " mm peak compression"
}
function showMotion(j, r, clip, k, phase, i, finished = false) {
  const stage = stages[j]
  const move = stage.querySelector(".location")
  const [label, where] = position(clip, k)
  move.hidden = !r || !label || phase === "probe" || phase === "preview"
  if (!move.hidden) {
    text(move, label)
    move.dataset.at = where
  }
  const track = stage.querySelector(".route")
  const visible = !!r && !["probe", "preview"].includes(phase)
  track.hidden =
    !visible ||
    !(view.moment?.key === "lift" || (shape(i) === 1 && (phase === "swap" || guide?.field === "mu")))
  if (!track.hidden) {
    const progress = routePosition(clip, k)
    track.querySelector("i").style.left = progress * 100 + "%"
    track.dataset.at = where
    track.setAttribute("aria-label", "Position between pads, " + Math.round(progress * 100) + " percent")
  }
  const meter = stage.querySelector(".compression")
  if (clip.width) {
    if (!r) meter.hidden = true
    else sleeveMeter(meter, clip, k, phase, finished)
    return
  }
  meter.hidden = !visible || !track.hidden || (!guide && phase === "chosen")
  if (meter.hidden) return
  const peak = clip.peak[k]
  meter.dataset.dented = String(peak >= 1)
  meter.querySelector("i").style.transform = "scaleX(" + Math.max(0, Math.min(1, peak / 1.5)) + ")"
  text(meter.querySelector(".scaleText span"), mm(peak) + " mm peak")
}
function drawStage(r, j, t, finished) {
  const { key, mode: phase } = view
  const i = view.indices[j],
    p = probes[i]
  const test = phase === "probe"
  const clip = r?.clip ?? p.clip
  const clock = t - (test ? 0 : p.clip.t.at(-1) + (p.clip.dt ?? 0))
  const k = r
    ? Math.max(
        0,
        Math.min(
          clip.t.length - 1,
          clip.dt ? Math.round(clock / clip.dt) : Math.round(clock / clip.t[0]) - 1,
        ),
      )
    : clip.t.length - 1
  display(j, shape(i), clip, k, shot(r ? key : "probe", t, clip, k, wide, view.moment), physicsView)
  showMotion(j, r, clip, k, phase, i, finished)
  if (!r) return stopped(j, i)
  if (test && finished) return showPlan(j, i)
  const compare = comparison(phase)
  const original = phase === "chosen" || (compare && j === (guide && phase === "prior" ? 1 : 0))
  const expected = original ? p.plan.predicted_N : null
  const loads = () => fixed(clip.left[k]) + " N / " + fixed(clip.right[k]) + " N"
  if (!finished || key === "crush") {
    const lift = Math.max(0, clip.bottom[k]).toFixed(1)
    if (clip.width) {
      const [tag, width, danger] = squeezeReading(clip, k, test ? p.first : r)
      return report(
        j,
        danger ? "bad" : clip.load[k] > 0.01 ? "ok" : "neutral",
        tag,
        width,
        physicsView ? loads() : "Carton width",
      )
    }
    const note =
      test || clip.bottom[k] > 5
        ? lift + " mm above pad"
        : clip.peak[k] >= 1
          ? "Dented"
          : routePosition(clip, k) > 0.84
            ? "At the goal"
            : routePosition(clip, k) < 0.16
              ? "At the start"
              : "In transit"
    return report(
      j,
      colors[shape(i)],
      test ? nameOf(i) : sideName(phase, j, i),
      fixed(clip.normal[k]) + " N per finger",
      note,
      clip.normal[k],
      expected,
    )
  }
  const ok = r.outcome === "intact"
  const label = resultLabel(r)
  const role =
    phase === "prior"
      ? guide
        ? j
          ? "New"
          : "Old"
        : j
          ? "Old"
          : "New"
      : compare
        ? j
          ? phase === "custom"
            ? "Yours"
            : "Swap"
          : "Robot"
        : ""
  const title = role ? role + " · " + label : label
  if (clip.width && !r.contact_spike) {
    const where = ok
      ? "Intact on green"
      : r.at_source
        ? "Left on white"
        : r.on_green
          ? "On green"
          : resultNote(r)
    return report(
      j,
      ok ? "ok" : "bad",
      label,
      clip.restWidth.toFixed(0) + " → " + r.final_width_mm.toFixed(1) + " mm",
      physicsView ? loads() : where,
    )
  }
  const carried = ok || (!r.contact_spike && r.outcome === "dented" && r.dock_at_limit && r.finger_at_limit)
  const value = carried ? fixed(r.held_N) + " N measured" : gripText(r.f)
  const detail = r.contact_spike
    ? "Unstable contact"
    : phase === "chosen" && !guide && carried
      ? fixed(expected) + " N forecast · " + mm(r.wall_mm) + " mm peak"
      : view.moment?.key === "lift" && ok
        ? "Released on green"
        : r.outcome === "dented" && r.dock_at_limit
          ? r.finger_at_limit
            ? "Dented on landing"
            : "Dented at the pad"
          : ok && !stages[j].querySelector(".compression").hidden
            ? "Released on green"
            : resultNote(r)
  report(j, ok ? "ok" : "bad", title, value, detail, carried ? r.held_N : null, expected)
}

function playbackIcon() {
  const icon = playing ? "pause" : view && elapsed >= duration() ? "repeat" : "play"
  $("playButton").setAttribute("aria-label", playing ? "Pause" : icon === "repeat" ? "Replay" : "Play")
  $("playButton")
    .querySelector("use")
    .setAttribute("href", "#" + icon)
}
function stop() {
  cancelAnimationFrame(anim)
  playing = false
  playbackIcon()
}
function readProgress(t, finished) {
  const node = $("signal")
  node.hidden = view.mode !== "probe" || finished
  if (node.hidden) return
  const p = probes[0]
  const count = Math.floor((t - p.sensing.start) / p.sensing.period + 1e-8) + 1
  const total = p.packet.ticks.length
  text(
    node,
    count <= 0
      ? "Closing the fingers"
      : count < total
        ? "Joint samples collected " + count + " / " + total
        : "Model compares " + p.plan.response.length + " grips per object",
  )
}
function draw() {
  const t = timeAt(view.points, elapsed)
  const finished = elapsed >= duration()
  if (view.before && view.after && view.mode === mode && finished !== view.ended) {
    describe(...(finished ? view.after : view.before))
  }
  view.ended = finished
  readProgress(t, finished)
  $("time").value = elapsed / duration()
  $("time").setAttribute("aria-valuetext", Math.round((elapsed / duration()) * 100) + " percent")
  view.runs.forEach((r, j) => drawStage(r, j, t, finished))
  if (finished) stop()
  if (finished && !completed) {
    completed = true
    finish()
    view.after = story()
  }
}
function tick(clock) {
  if (!playing) return
  // Slow devices keep enough frames to see the drop instead of jumping to
  // the landing. The plotted time and telemetry always use the same sample.
  if (last) elapsed = Math.min(duration(), elapsed + rate * Math.min(0.1, (clock - last) * 0.001))
  last = clock
  draw()
  if (playing) anim = requestAnimationFrame(tick)
}
function play() {
  stop()
  if (elapsed >= duration()) elapsed = 0
  last = 0
  playing = true
  playbackIcon()
  anim = requestAnimationFrame(tick)
}
function camera() {
  text("camera", wide ? "Close-up" : "Full arm")
  pressed("camera", wide)
}
const story = () => ["headline", "subtitle", "explain"].map((id) => $(id).textContent)
function assign(j, i, phase, run) {
  const node = stages[j]
  const { grams, mu, strength } = settings[i]
  const tag = node.querySelector(".recipe")
  const label = document.createElement("span")
  const id = shape(i)
  label.textContent = guide ? (phase === "prior" || phase === "early" ? names[id] : guide.pair[i]) : names[id]
  node.dataset.package = colors[id]
  const recipe = guide
    ? measure(guide, settings[i][guide.field]) + (guide.field === "mu" ? " friction" : " wall")
    : grams + " g · μ " + formatValue("mu", mu) + " · " + formatValue("strength", strength) + " N wall"
  tag.replaceChildren(label, document.createTextNode(recipe))
  const who = sideName(phase, j, i)
  const assignment = node.querySelector(".assignment")
  assignment.hidden = phase === "probe"
  const origin = phase === "swap" || (phase === "compare" && j) ? 1 - id : id
  assignment.dataset.origin =
    (phase === "custom" && j) || (phase === "preview" && j) ? "user" : colors[origin]
  text(assignment.querySelector("span"), who)
  text(
    assignment.querySelector("b"),
    run?.f ? gripText(run.f) : phase === "preview" ? "Set below" : "Skipped",
  )
  node
    .querySelector("canvas")
    .setAttribute(
      "aria-label",
      label.textContent +
        ", " +
        (phase === "probe" ? "test lift" : run || phase === "preview" ? who : "pickup skipped"),
    )
}

function start(key, runs, indices = [0, 1], finalOnly = false, moment = null) {
  stop()
  const points = playbackClock(key, moment, folding, runs)
  view = { key, runs, indices, mode, before: story(), points, moment }
  wide = false
  camera()
  completed = false
  elapsed = reduced.matches || finalOnly ? duration() : 0
  for (const [j, i] of indices.entries()) assign(j, i, mode, runs[j])
  $("action").hidden = true
  controls()
  draw()
  if (!completed) play()
}
function replayComparison(runs, indices, key = "chosen") {
  const moment = inspectMoment(runs, probes[indices[0]].clip.t.at(-1) + (probes[indices[0]].clip.dt ?? 0))
  start(guide ? "chosen" : (moment?.key ?? key), runs, indices, false, moment)
}
function splitGuide() {
  return command(probes[0]) !== null && command(probes[1]) !== null
}
function guideStory(stage, done = false) {
  const summary = description(guide, settings)
  const first = command(probes[0]),
    second = command(probes[1])
  const same = first === second && first !== null
  const verb = first > second ? "loosens" : "tightens"
  const rule = folding
    ? "Both choices use the same encoder model."
    : guide.policy === "jawHigh"
      ? "Both tests use the firm option, 82% along each predicted grip range."
      : "Both tests use the standard grip rule."
  let title = stage === "probe" ? "What changed in the test lift?" : "Before and after the change."
  let note =
    stage === "probe"
      ? "Each probe gives the model 280 samples of six joint angles. " + rule
      : "Left is the original " +
        guide.noun +
        ". On the right the robot has tested the changed " +
        guide.noun +
        "."
  if (done && stage === "probe") {
    title = !splitGuide()
      ? "The new pickup is on hold."
      : same
        ? "The gripper keeps its position."
        : "The robot " + verb + " its grip."
  } else if (done && stage === "chosen") {
    const success = chosen.filter((x) => x?.outcome === "intact").length
    title = !splitGuide()
      ? "One pickup goes ahead."
      : ["Neither arrives intact.", "One arrives intact.", "Both arrive intact with their own grips."][
          success
        ]
  } else if (stage === "prior") {
    const [old, newGrip] = [prior[1], chosen[1]]
    const weak = guide.field === "strength"
    title = weak ? "Will the old grip crush the carton?" : "Will the old grip hold this parcel?"
    note = "Same changed " + guide.noun + " on both sides. Only the jaw position changes."
    if (done) {
      title =
        old.outcome === "dented" && newGrip.outcome === "intact"
          ? "Only the old grip dents the " + guide.noun + "."
          : old.outcome === "slipped" && newGrip.outcome === "intact"
            ? "Only the new grip delivers the " + guide.noun + "."
            : newGrip.outcome === "intact"
              ? old.outcome === "intact"
                ? "Both grips still work."
                : "Only the new grip works."
              : old.outcome === "intact"
                ? "The old grip did better."
                : "Neither grip delivers it intact."
      if (
        old.outcome === "dented" &&
        old.dock_at_limit &&
        old.finger_at_limit &&
        newGrip.outcome === "intact"
      )
        note =
          "Both reach green. The old grip pushes the wall past 1 mm on landing. The fold illustrates that damage."
      else if (badTilt(old) || badTilt(newGrip)) {
        const both = [old, newGrip].every((r) => position(r.clip, r.clip.t.length - 1)[1] === "goal")
        note =
          (both ? "Both reach green. " : "") + "The " + guide.noun + " must finish within 10° of upright."
        if (old.outcome === "intact" && newGrip.final_tilt_deg >= 45 && badTilt(newGrip))
          title = "The new grip leaves the " + guide.noun + " tipped over."
        if (newGrip.outcome === "intact" && old.final_tilt_deg >= 45 && badTilt(old))
          title = "The old grip leaves the " + guide.noun + " tipped over."
      } else if (old.outcome === "no lift" && newGrip.outcome === "intact")
        note =
          "The old grip can’t lift the " +
          guide.noun +
          " clear of the white pad. The new one carries it across."
      else if (old.outcome === "divider" && newGrip.outcome === "intact")
        note = "The old grip lets the " + guide.noun + " hit the divider. The new one clears it."
      else if (old.outcome === "slipped" && old.clip.airborne > 1 && newGrip.outcome === "intact")
        note =
          "The old grip loses contact " +
          old.clip.airborne.toFixed(1) +
          " mm above the pad. Only the new grip delivers to green."
    }
  }
  if (folding)
    [title, note] = pickupStory({ title, note, stage, done, settings, chosen, probes, prior, view })
  if (done && view.runs.some((r) => r?.contact_spike)) {
    title = "This pickup had unstable contact."
    note = "A contact force spike makes this run unreliable. Change the setting or reset the example."
  }
  describe(title, summary, note)
}
function finishGuide() {
  guideStory(mode, true)
  if (view.key === "crush") {
    $("action").hidden = true
    return
  }
  if (mode === "probe") {
    if (folding && !splitGuide() && probes[1].first.safe) button("Test the old grip", () => navigate("early"))
    else button(splitGuide() ? "See both pickups" : "See original pickup", () => navigate("chosen"))
  } else if (mode === "chosen" && alternatives().length) {
    button("Compare old and new", () => navigate("prior"))
  } else $("action").hidden = true
}
async function loadGuide(values, releaseFirst = false) {
  settings = values
  chosen = swapped = prior = early = previous = view = null
  trials = []
  text("progress", "Reading both test lifts…")
  const pack = folding ? await ask("flexProbe", { values }) : null
  probes = pack?.tests ?? (await ask("probe", { values }))
  showForecast(probes, guide)
  previous = [null, { settings: settings[0], command: command(probes[0]), force: probes[0].plan.predicted_N }]
  text("progress", "Comparing the deliveries…")
  const showRelease = releaseFirst && folding && probes[1].first.safe && command(probes[0]) !== null
  if (showRelease && branch) {
    text("progress", "Comparing release times…")
    const [normal, opened] = await Promise.all([ask("copy", { release: pack.release }, branch), ask("early")])
    prior = [null, normal]
    early = opened
  }
  if (!showRelease && folding && alternatives().length) {
    // The first comparison needs just the two branches on the changed
    // carton. Compute the reference delivery during playback and reuse it.
    const [newGrip, oldGrip] = await Promise.all([
      ask("custom", { index: 1, angle: command(probes[1]) }),
      branch ? ask("copy", { release: pack.release }, branch) : ask("original"),
    ])
    prior = [null, oldGrip]
    chosen = [null, newGrip]
    if (!referencePickup) {
      referencePickup = ask("custom", { index: 0, angle: command(probes[0]) })
      referencePickup.catch(fail)
    }
  }
  await navigate(showRelease ? "early" : alternatives().length ? "prior" : "probe")
  $("guideLoading").hidden = true
  $("show").hidden = false
  $("varyForm").hidden = false
  $("chapters").hidden = false
  if (view) draw()
}
function configureGuide() {
  $("both").removeAttribute("aria-current")
  $(experiment === "dent" ? "fragility" : experiment).setAttribute("aria-current", "page")
  if (experiment === "fragility" || experiment === "dent") {
    $("filmLink").href = "../film/#" + experiment
    $("filmLink").setAttribute("aria-label", "Watch the 24-second fragility film")
    text($("filmLink").querySelector("span"), "0:24")
  }
  $("choose").hidden = true
  $("guideLoading").hidden = false
  for (const id of ["startOver", "toSwap", "toCompare", "toCustom"]) $(id).hidden = true
  text("toChosen", "Before & after")
  text("prior", "Old vs new")
  $("policy").hidden = false
  text(
    "policy",
    guide.policy === "jawHigh"
      ? "This stress test uses the firm option on both cartons. The arm moves 82% of the way from the lower to the upper end of each predicted range. The standard demo uses a more conservative setting. The starting example was selected after testing."
      : "Both parcels use the standard grip rule. Only friction changes between test lifts. The starting example was selected after testing.",
  )
  if (folding) configureSleeve()
  return makeGuideEditor(guide, (values) =>
    run(async () => {
      stop()
      await loadGuide(values)
      $("headline").focus({ preventScroll: true })
      $("chapters").scrollIntoView({ block: "nearest" })
    }),
  )
}
function finishProbe() {
  const valid = approved()

  const veto = probes.some((p) => decision(p) === "blocked")
  const issue = veto
    ? "The simulator stops a pickup after an unsafe test lift."
    : "The model couldn’t find a reliable grip in its forecast range."
  if (!valid.length) {
    describe(
      "Neither pickup goes ahead.",
      probes.every((p) => decision(p) === "declined") ? issue : "The test results below explain each stop.",
      "Try increasing friction or making a wall less fragile, then test again.",
    )
    button("Edit packages", edit, "edit")
    return
  }
  if (valid.length === 1) {
    const i = valid[0]
    describe(
      "Only the " + nouns[i] + " gets a grip.",
      issue,
      "The other package stays where its test ended. The forecast is force per finger.",
    )
    button("Run one pickup", () => navigate("chosen"))
    return
  }
  const i = winner()
  const prediction =
    i === null || guess < 0 ? "" : guess === i ? "You called it. " : "You picked the " + nouns[guess] + ". "
  const lighter = i !== null && settings[i].grams < settings[1 - i].grams
  const head =
    i === null
      ? "The jaw positions match."
      : "The " + (lighter ? "lighter " : "") + nouns[i] + " gets the firmer grip."
  const tension = i !== null && probes[i].plan.predicted_N < probes[1 - i].plan.predicted_N
  describe(
    head,
    prediction +
      (tension
        ? "The jaws close further on it, but the model expects less force."
        : "The model compared " + probes[0].plan.response.length + " jaw positions for each package."),
    "Force is predicted per finger. " +
      (previous?.some((p) => p.force !== null) ? "The mark shows the previous forecast. " : "") +
      "Larger jaw closure (mrad) means a tighter grip.",
  )
  button("Run both pickups", () => navigate("chosen"))
}
function finishPickup() {
  const alt = alternatives()

  const both = approved().length === 2
  const count = chosen.filter((r) => r?.outcome === "intact").length
  const title = both
    ? ["Neither arrives intact.", "One arrives intact.", "Both land intact."][count]
    : count
      ? "One package delivered."
      : "The pickup failed."
  const note =
    "Force is measured per finger during the carry. The mark is the forecast. A peak compression of 1 mm counts as a dent."
  if (both && command(probes[0]) !== command(probes[1])) {
    describe(
      title,
      alt.length
        ? "Test the previous grip on the changed " +
            (alt.length === 1 ? nouns[alt[0]] : "packages") +
            ", or swap the new grips."
        : "Restart from the same releases and exchange just the two jaw positions.",
      note,
    )
    button("Swap the grips", () => navigate("swap"), "swap")
  } else {
    selection = approved()[0]
    describe(
      title,
      both
        ? "The robot chose identical positions. Try a different grip."
        : "The other package stayed on its pad. Try another grip on the " + nouns[selection] + ".",
      note,
    )
    $("action").hidden = true
  }
}
function difference(i) {
  const before = previous[i].settings,
    now = settings[i]
  return Object.keys(before)
    .filter((k) => now[k] !== before[k])
    .map((k) => {
      const unit = { grams: " g", mu: "", strength: " N" }[k]
      return (
        { grams: "Weight", mu: "Friction", strength: "Wall resistance" }[k] +
        " " +
        formatValue(k, before[k]) +
        unit +
        " → " +
        formatValue(k, now[k]) +
        unit
      )
    })
    .join(" · ")
}
function alternatives() {
  return approved().filter(
    (i) => previous?.[i]?.command != null && previous[i].command !== command(probes[i]),
  )
}
async function tryPrevious() {
  const indices = alternatives()
  if (!prior) {
    const comparisons = [null, null]
    for (const index of indices)
      comparisons[index] = await ask("custom", { index, angle: previous[index].command })
    prior = comparisons
  }
  showPrevious(indices.find((i) => chosen[i].outcome !== prior[i].outcome) ?? indices[0])
}
function selectPackage(index) {
  selection = index
  pressed("compareRed", !index)
  pressed("compareBlue", !!index)
  for (const [i, id] of ["compareRed", "compareBlue"].entries()) text(id, names[i])
}
function showPrevious(index) {
  selectPackage(index)
  mode = "prior"
  if (guide) {
    guideStory(mode)
    replayComparison([prior[index], chosen[index]], [index, index])
    return
  }
  describe(
    "Would the old grip still work?",
    difference(index),
    "Both sides start from the new test lift. Only the grip changes.",
  )
  replayComparison([chosen[index], prior[index]], [index, index])
}
function finishPrevious() {
  const [a, b] = view.runs
  const won = a.outcome === "intact",
    oldWon = b.outcome === "intact"
  const title =
    won && oldWon
      ? "Both grips still work."
      : won
        ? b.outcome === "slipped"
          ? "The old grip slips."
          : b.outcome === "dented"
            ? "The old grip dents the wall."
            : "Only the new grip works."
        : oldWon
          ? "The old grip did better."
          : "Neither grip delivers it intact."
  describe(
    title,
    difference(selection),
    "Both runs use the changed " +
      nouns[selection] +
      ". Only the grip changes. A 1 mm compression counts as a dent.",
  )
  $("action").hidden = true
}

function finishSwap() {
  const [a, b] = swapped.map((r) => r.outcome)
  const count = swapped.filter((r) => r.outcome === "intact").length
  const won = chosen.filter((r) => r.outcome === "intact").length
  const title =
    a === "dented" && b === "slipped"
      ? "The carton dents. The parcel falls."
      : a === "slipped" && b === "dented"
        ? "The carton falls. The parcel dents."
        : ["Neither swap succeeds.", "One swap succeeds.", "Both swaps work."][count]
  describe(
    title,
    "Intact deliveries   ·   Robot " + won + "/2   ·   Swap " + count + "/2",
    swapped.some((r) => r.contact_spike)
      ? "A contact force spike makes the flagged result unreliable."
      : "A package must reach green upright and intact. Compare each package side by side to see what changed.",
  )
  button("Compare the grips", () => navigate("compare"))
}
function finish() {
  if (guide && mode !== "custom") return finishGuide()
  if (mode === "probe") return finishProbe()
  if (mode === "chosen") return finishPickup()
  if (mode === "swap") return finishSwap()
  if (mode === "prior") return finishPrevious()
  if (mode === "custom") {
    const mine = view.runs[1]
    describe(
      mine.outcome === "intact" ? "Your grip worked." : "Your result · " + resultLabel(mine),
      names[shape(selection)] + " at " + gripText(mine.f) + ". Move the slider to test another grip.",
      folding
        ? "Both attempts use the changed carton from the same test lift. Width is measured between the sides."
        : "Both pickups start at the same release. The crease illustrates compression.",
    )
    button("Test my grip", testMine)
    return
  }
  const [a, b] = view.runs
  const item = nouns[selection]
  const why = view.moment?.key
  // Custom settings can reverse the opening example, including a failed
  // robot grip rescued by the command borrowed from the other package.
  const failed = a.outcome === "intact" ? b : a
  const loser = failed === b ? "The borrowed grip" : "The robot’s grip"
  const winner = failed === b ? "the robot’s grip" : "the borrowed grip"
  const cap =
    why === "landing"
      ? "Both reach green. Only one arrives intact."
      : why === "lift"
        ? "Only " + winner + " gets it to green."
        : "One " + item + ", two grips."
  const line =
    why === "landing"
      ? loser + " dents the " + item + " at the green pad."
      : why === "lift"
        ? loser + " loses contact " + failed.clip.airborne.toFixed(1) + " mm above the pad."
        : "Both pickups start from the same release. Only the jaw position changes."
  describe(
    cap,
    line,
    "Robot’s grip " +
      fixed(a.f) +
      " mrad. Borrowed grip " +
      fixed(b.f) +
      " mrad. " +
      (why === "lift" ? "The white pad is the start." : "The crease illustrates the measured compression."),
  )
  $("action").hidden = true
}
async function choose(i, values, step = "probe") {
  guess = i
  settings = values
  previous = lastChoice
  trials = []
  probes = await ask("probe", { values })
  lastChoice = probes.map((p, i) => ({
    settings: settings[i],
    command: command(p),
    force: command(p) === null ? null : p.plan.predicted_N,
  }))
  showForecast(probes)
  $("choose").hidden = true
  $("show").hidden = false
  $("headline").focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: "instant" })
  await navigate(step)
}
function startProbe() {
  mode = "probe"
  if (guide) guideStory(mode)
  else
    describe(
      "One test lift each.",
      "Watch the fingers close, lift and let go.",
      "The model gets six joint angles at 100 Hz and the pickup side. Only you see the settings and measured force.",
    )
  start("probe", probes)
}
function startPickup(swap) {
  mode = swap ? "swap" : "chosen"
  const one = approved().length === 1
  if (guide) guideStory(mode)
  else
    describe(
      swap
        ? "What if we swap the grips?"
        : one
          ? "Can it deliver one package?"
          : "Can both clear the divider?",
      swap
        ? "The carton gets the parcel’s grip and the parcel gets the carton’s."
        : "The goal is to release each package upright and undamaged on green.",
      swap
        ? "Check which pad each object reaches and whether its wall moves inward by 1 mm."
        : "The bar shows the force per finger. The mark shows the forecast for the carry.",
    )
  start(mode, swap ? swapped : chosen)
}
async function navigate(step) {
  if (folding && (step === "early" || location.hash === "#release")) {
    const link = new URL(location.href)
    link.hash = step === "early" ? "release" : ""
    if (link.href !== location.href) history.replaceState(null, "", link)
  }
  if (step === "question") return edit()
  if (step === "probe" || !approved().length) return startProbe()
  if (step === "early" && folding) {
    if (!probes[1].first.safe || !command(probes[0])) return startProbe()
    if (!prior?.[1]) prior = [null, await ask("original")]
    if (!early) early = await ask("early")
    mode = "early"
    guideStory(mode)
    replayComparison([prior[1], early], [1, 1])
    return
  }
  if (["swap", "compare"].includes(step) && !canSwap()) return startProbe()
  if (!chosen) chosen = await ask("chosen")
  if (step === "chosen") {
    if (folding && !chosen[0] && referencePickup) chosen[0] = await referencePickup
    return startPickup(false)
  }
  if (step === "prior") return tryPrevious()
  if (step === "custom" && folding) return approved().includes(1) ? customize(1) : startProbe()
  if (step === "custom") return customize(approved().includes(selection) ? selection : approved()[0])
  if (!swapped) swapped = await ask("swap")
  if (step === "swap") return startPickup(true)
  const changed = swapped.findIndex((r, i) => r.outcome !== chosen[i].outcome)
  compare(mode === "custom" || mode === "preview" ? selection : Math.max(0, changed))
}
function compare(index) {
  selectPackage(index)
  mode = "compare"
  const runs = [chosen[index], swapped[index]]
  const key = inspectMoment(runs, probes[index].clip.t.at(-1))?.key
  describe(
    "One " + nouns[index] + ", two grips.",
    key === "landing"
      ? "Compare the two landings. The wall dents at 1 mm."
      : key === "lift"
        ? "Watch the fingers, then see which pad the parcel ends up on."
        : "Compare the robot’s choice with the other package’s grip.",
    "Both cameras follow the same clock. Only the jaw command changes.",
  )
  replayComparison(runs, [index, index])
}
function updateEstimate() {
  const v = Number($("jaw").value)
  text("angle", gripText(v))
  text("estimate", forecast(probes[selection], v))
  if (mode === "preview") text(stages[1].querySelector(".assignment b"), gripText(v))
  if (mode === "custom" && view.runs[1].f !== v) {
    stop()
    text(
      "subtitle",
      "The replay shows your last test at " + gripText(view.runs[1].f) + ". Run the new setting below.",
    )
  }
}
function customize(index) {
  stop()
  selectPackage(index)
  mode = "preview"
  view = null
  $("signal").hidden = true
  const curve = probes[index].plan.response
  $("jaw").min = folding ? curve[0][0] : Math.max(5, Math.min(14, Math.floor(curve[0][0])))
  $("jaw").max = folding ? curve.at(-1)[0] : Math.min(56, Math.max(40, Math.ceil(curve.at(-1)[0])))
  $("jaw").value = Math.min(
    Number($("jaw").max),
    Math.max(
      Number($("jaw").min),
      folding && alternatives().length
        ? command(probes[0])
        : command(probes[index]) + (command(probes[index]) < 25 ? 5 : -5),
    ),
  )
  describe(
    "How hard would you squeeze?",
    folding
      ? "Slide right to allow more motor torque on the changed carton."
      : names[index] + ". Slide right to close the jaws further.",
    "Both views show the starting state. Test your grip to see it next to the robot’s choice.",
  )
  const clip = probes[index].clip,
    k = clip.t.length - 1
  for (const j of [0, 1]) {
    assign(j, index, mode, j ? null : chosen[index])
    display(j, shape(index), clip, k, shot("probe", clip.t[k], clip, k, false), physicsView)
    showMotion(j, null, clip, k, mode, index)
    report(
      j,
      colors[shape(index)],
      j ? "Your grip" : "Robot’s choice",
      j
        ? "Waiting for your test"
        : folding
          ? fixed(probes[index].plan.pinch_N) + " N predicted peak"
          : fixed(probes[index].plan.predicted_N) + " N predicted",
      "",
    )
  }
  updateEstimate()
  button("Test my grip", testMine)
  controls()
  $("jaw").focus({ preventScroll: true })
}
async function testMine() {
  const angle = Number($("jaw").value)
  const mine = await ask("custom", { index: selection, angle })
  trials.push(recordTrial(selection, mine))
  mode = "custom"
  describe(
    "Your grip against the robot’s.",
    (folding ? "Changed carton" : names[selection]) + ". Both attempts start from the same release.",
    folding
      ? "Watch the force against the limit and the width between the fingers."
      : "At 1 mm of compression, the wall dents. The crease illustrates compression.",
  )
  replayComparison([chosen[selection], mine], [selection, selection], "swap")
}

function edit() {
  stop()
  view = null
  $("signal").hidden = true
  mode = "question"
  probes = chosen = swapped = prior = null
  next = null
  rate = 1
  text("speed", "1×")
  $("reasoning").open = false
  $("reasoning").hidden = true
  $("charts").replaceChildren()
  $("startOver").hidden = false
  $("show").hidden = true
  $("choose").hidden = false
  editor.edit()
  $("question").focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: "instant" })
}
$("action").onclick = () => run(next)
for (const node of steps) {
  node.onclick = () => {
    const step = node.dataset.step
    if (busy) return
    if (mode === "question") {
      if (step !== "question") editor.jump(step)
      return
    }
    run(() => navigate(step))
  }
}
for (const [i, id] of ["compareRed", "compareBlue"].entries()) {
  $(id).onclick = () =>
    mode === "prior" ? showPrevious(i) : activeStep() === "custom" ? customize(i) : compare(i)
}
$("download").onclick = () =>
  run(async () => {
    if (folding && chosen && !chosen[0] && referencePickup) chosen[0] = await referencePickup
    saveRun({ settings, probes, chosen, swapped, previous, prior, early, trials, guide })
  })
$("cut").onclick = () => {
  const { moment, key, runs, indices, before } = view
  describe(...before)
  start(key === moment.key ? "chosen" : moment.key, runs, indices, false, moment)
}

$("jaw").oninput = updateEstimate
$("layers").onclick = () => {
  if (!folding || !view) return
  physicsView = !physicsView
  pressed("layers", physicsView)
  text("layers", physicsView ? "Show print" : "Show physics")
  $("physicsLegend").hidden = !physicsView
  draw()
}
$("camera").onclick = () => {
  wide = !wide
  camera()
  draw()
}
$("time").oninput = () => {
  stop()
  elapsed = Number($("time").value) * duration()
  draw()
  playbackIcon()
}
$("playButton").onclick = () => (playing ? stop() : play())
$("speed").onclick = () => {
  rate = rate === 1 ? 0.5 : rate === 0.5 ? 2 : 1
  text("speed", rate + "×")
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop()
})
$("info").onclick = () => {
  stop()
  $("method").showModal()
}
$("retry").onclick = () => location.reload()
const editor = guide ? null : makeEditor((guess, values, step) => run(() => choose(guess, values, step)))
const guideEditor = guide ? configureGuide() : null
Promise.all([
  branch
    ? Promise.all([ask("init", { experiment }), ask("init", { experiment }, branch)]).then(([cases]) => cases)
    : ask("init", { experiment }),
  makeViewports(
    stages.map((x) => x.querySelector(".viewport")),
    folding,
  ),
])
  .then(([cases, show]) => {
    display = show
    if (guide) return run(() => loadGuide(guideEditor.initial, location.hash === "#release"))
    editor.ready(cases)
    $("chapters").hidden = false
    controls()
  })
  .catch(fail)
