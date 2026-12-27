import { makeViewports, shot, timeAt, timings } from "./parcels-scene.js"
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

const labels = {
  intact: "Intact",
  dented: "Dented",
  slipped: "Slipped",
  "no lift": "No lift",
  "off target": "Missed pad",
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
const worker = new Worker("../assets/parcels.worker.js?v=2", { type: "module" })
const waiting = new Map()
let serial = 0,
  failed = false
function ask(type, params = {}) {
  if (failed) return Promise.reject(Error("Please reload the experiment."))
  const id = ++serial
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    worker.postMessage({ id, type, ...params })
  })
}
worker.onmessage = ({ data }) => {
  if (data.progress) {
    text("load", "Loading simulation · " + data.progress + "/4")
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
  for (const task of waiting.values()) task.reject(err)
  waiting.clear()
  $("error").hidden = false
  $("show").hidden = $("choose").hidden = true
  text("reason", err.message || "Check WebGL 2 and WebAssembly support.")
}
worker.onerror = () => fail(Error("The simulation worker couldn’t load. Please try again."))

let display,
  settings,
  guess = -1,
  previous,
  prior,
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
  completed = false,
  busy = false,
  selection = 0,
  mode = "question",
  next
const comparison = (phase = mode) => ["compare", "custom", "prior"].includes(phase)
const duration = () => timings[view.key].at(-1)[0]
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
function controls() {
  $("fork").hidden = mode === "prior" ? prior.filter(Boolean).length < 2 : !comparison() || !swapped
  $("prior").hidden = mode !== "chosen" || !completed || !alternatives().length
  $("back").hidden = !comparison() || mode === "prior"
  text("back", mode === "custom" ? (swapped ? "Back to grips" : "Back to pickup") : "Back to swap")
  $("custom").hidden = mode !== "custom"
  $("playback").hidden = !view
  for (const id of ["time", "playButton", "speed", "camera", "download"]) $(id).disabled = busy
  for (const id of ["startOver", "action", "prior", "back", "compareRed", "compareBlue", "jaw"])
    $(id).disabled = busy
  $("action").setAttribute("aria-busy", String(busy))
  text("status", busy ? "Solving the contacts in MuJoCo…" : "")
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
  const dent = p.first.wall_mm >= 1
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
    colors[i],
    gripLabel(i),
    fixed(n) + " N predicted",
    fixed(f) + " mrad" + difference,
    n,
    last?.force ?? null,
  )
}
function resultNote(r) {
  if (r.contact_spike) return "Unstable contact"
  if (r.outcome === "slipped" && r.clip.airborne > 0.1) return "Fell " + r.clip.airborne.toFixed(1) + " mm"
  if (r.outcome === "no lift") return "Stayed on the pad"
  return fixed(r.wall_mm) + " mm peak compression"
}
function drawStage(r, j, t, finished) {
  const { key, mode: phase } = view
  const i = view.indices[j],
    p = probes[i],
    test = phase === "probe"
  const clip = r?.clip ?? p.clip
  const clock = t - (test ? 0 : p.clip.t.at(-1))
  const k = r
    ? Math.max(0, Math.min(clip.t.length - 1, Math.round(clock / clip.t[0]) - 1))
    : clip.t.length - 1
  // A declined or vetoed side stays exactly where its own test lift ended.
  display(j, i, clip, k, shot(r ? key : "probe", t, clip, k, wide))
  if (!r) return stopped(j, i)
  if (test && finished) return showPlan(j, i)
  const compare = comparison(phase)
  const original = phase === "chosen" || (compare && j === 0)
  const expected = original ? p.plan.predicted_N : null
  if (!finished) {
    const who =
      phase === "prior"
        ? j
          ? "Old grip"
          : "New grip"
        : original
          ? "Robot’s grip"
          : phase === "custom"
            ? "Your grip"
            : "Swapped grip"
    const badge = test ? names[i] : compare ? who : gripLabel(original ? i : 1 - i)
    const lift = Math.max(0, clip.bottom[k]).toFixed(1)
    const wall = clip.peak[k]
    const note =
      test || key === "lift" || (lift > 5 && wall < 1)
        ? lift + " mm above pad"
        : fixed(wall) + " mm peak compression"
    return report(
      j,
      colors[i],
      badge,
      fixed(clip.normal[k]) + " N per finger",
      note,
      clip.normal[k],
      expected,
    )
  }
  const ok = r.outcome === "intact"
  const label = key === "lift" && ok ? "Held" : labels[r.outcome] || r.outcome
  const title =
    phase === "prior"
      ? (j ? "Old" : "New") + " · " + label
      : compare
        ? (j ? (phase === "custom" ? "Yours" : "Swap") : "Robot") + " · " + label
        : label
  const carried = ok || (r.outcome === "dented" && r.dock_at_limit)
  const value = carried ? fixed(r.held_N) + " N measured" : fixed(r.f) + " mrad"
  const note = key === "lift" && ok ? "Still in the gripper" : resultNote(r)
  report(
    j,
    ok ? "ok" : "bad",
    title,
    key === "lift" && ok ? fixed(r.f) + " mrad" : value,
    phase === "chosen" && carried
      ? fixed(expected) + " N forecast · " + fixed(r.wall_mm) + " mm peak"
      : phase === "custom" && ok
        ? fixed(r.f) + " mrad"
        : note,
    carried && key !== "lift" ? r.held_N : null,
    expected,
  )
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
  const t = timeAt(view.key, elapsed)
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
function start(key, runs, indices = [0, 1], finalOnly = false) {
  stop()
  view = { key, runs, indices, mode, before: story() }
  wide = false
  camera()
  completed = false
  elapsed = reduced.matches || finalOnly ? duration() : 0
  for (const [j, i] of indices.entries()) {
    const canvas = stages[j].querySelector("canvas")
    const { grams, mu, strength } = settings[i]
    const tag = stages[j].querySelector(".recipe")
    const label = document.createElement("span")
    label.textContent = names[i]
    stages[j].dataset.package = colors[i]
    tag.replaceChildren(
      label,
      document.createTextNode(
        grams + " g · μ " + formatValue("mu", mu) + " · " + formatValue("strength", strength) + " N wall",
      ),
    )
    canvas.setAttribute(
      "aria-label",
      names[i] +
        ", " +
        (!runs[j]
          ? "pickup skipped"
          : mode === "prior"
            ? j
              ? "old grip"
              : "new grip"
            : mode === "probe"
              ? "test lift"
              : mode === "chosen" || (comparison() && j === 0)
                ? "robot’s grip"
                : mode === "custom"
                  ? "your grip"
                  : "swapped grip"),
    )
  }
  $("action").hidden = true
  controls()
  draw()
  if (!completed) play()
}

function finishProbe() {
  const valid = approved()
  lastChoice = probes.map((p, i) => ({
    settings: settings[i],
    command: command(p),
    force: command(p) === null ? null : p.plan.predicted_N,
  }))
  showForecast(probes)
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
    $("startOver").hidden = true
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
    button("Run one pickup", () => pickup(false))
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
  button("Run both pickups", () => pickup(false))
}
function finishPickup() {
  const alt = alternatives()
  $("prior").hidden = !alt.length
  text("prior", alt.length === 1 ? "Try previous grip" : "Try previous grips")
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
    button("Swap the grips", () => pickup(true), "swap")
  } else {
    selection = approved()[0]
    describe(
      title,
      both
        ? "The robot chose identical positions. Try a different grip."
        : "The other package stayed on its pad. Try another grip on the " + nouns[selection] + ".",
      note,
    )
    button("Choose my own grip", customize)
  }
}
function focus(index, other = swapped[index]) {
  const ours = chosen[index]
  if (ours.outcome !== "intact") return "chosen"
  if (other.outcome === "dented" && other.dock_at_limit && other.wall_limit_s >= 8.2) return "landing"
  if (other.outcome === "slipped") {
    const c = other.clip
    const fall = c.contact.findIndex((v, j) => v === 0 && c.bottom[j] > 1)
    if (fall !== -1 && c.t[fall] > 5.53 && c.t[fall] < 6.73) return "lift"
  }
  return "chosen"
}
// Compare the previous command on the current object. Each alternative restores the
// new release state; only the old jaw angle is reused, never an old trajectory.
function alternatives() {
  return approved().filter((i) => previous?.[i].command != null && previous[i].command !== command(probes[i]))
}
async function tryPrevious() {
  const indices = alternatives()
  if (!prior) {
    const comparisons = [null, null]
    for (const index of indices) {
      comparisons[index] = await ask("custom", { index, angle: previous[index].command })
    }
    prior = comparisons
  }
  for (const [i, id] of ["compareRed", "compareBlue"].entries()) text(id, names[i])
  showPrevious(indices.find((i) => chosen[i].outcome !== prior[i].outcome) ?? indices[0])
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
function showPrevious(index) {
  selection = index
  pressed("compareRed", !index)
  pressed("compareBlue", !!index)
  mode = "prior"
  describe(
    "Would the old grip still work?",
    difference(index),
    "Both sides start from the new test lift. Only the grip changes.",
  )
  start(focus(index, prior[index]), [chosen[index], prior[index]], [index, index])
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
    "Same " +
      nouns[selection] +
      ", same new release. New grip " +
      fixed(a.f) +
      " mrad. Old grip " +
      fixed(b.f) +
      " mrad." +
      (view.key === "lift" ? " Slow motion shows the lift only." : ""),
  )
  button("Back to pickups", () => startPickup(false, true))
}
function finishSwap() {
  const [a, b] = swapped.map((r) => r.outcome)
  const count = swapped.filter((r) => r.outcome === "intact").length
  const title =
    a === "dented" && b === "slipped"
      ? "The carton dents. The parcel falls."
      : a === "slipped" && b === "dented"
        ? "The carton falls. The parcel dents."
        : ["Neither swap succeeds.", "One swap succeeds.", "Both swaps work."][count]
  describe(
    title,
    "Compare each package under its own grip and the other package’s grip.",
    "The swap changes only the jaw command. The crease illustrates compression. At 1 mm the simulator counts a dent.",
  )
  for (const [i, id] of ["compareRed", "compareBlue"].entries()) {
    const moment = focus(i)
    text(id, moment === "chosen" ? names[i] : (i ? "Parcel " : "Carton ") + moment)
  }
  const changed = swapped.findIndex((r, i) => r.outcome !== chosen[i].outcome)
  button("Compare the grips", () => compare(Math.max(0, changed)))
}
function finish() {
  if (mode === "probe") return finishProbe()
  if (mode === "chosen") return finishPickup()
  if (mode === "swap") return finishSwap()
  if (mode === "prior") return finishPrevious()
  if (mode === "custom") {
    const mine = view.runs[1]
    describe(
      mine.outcome === "intact"
        ? "Your grip worked."
        : "Your result · " + (labels[mine.outcome] || mine.outcome),
      names[selection] + " at " + fixed(mine.f) + " mrad. Move the slider to test another jaw position.",
      "The left side uses the robot’s choice. Both runs begin at the same release. The crease illustrates compression.",
    )
    button("Test my grip", testMine)
    return
  }
  const item = nouns[selection],
    [a, b] = view.runs,
    why = view.key
  const cap =
    why === "landing"
      ? selection
        ? "Watch the parcel buckle."
        : "Watch the apple buckle."
      : why === "lift"
        ? "Watch the gap under the fingers."
        : "One " + item + ", two grips."
  const line =
    why === "landing"
      ? "The swapped grip pushes the wall past 1 mm as the " + item + " lands."
      : why === "lift"
        ? "The swapped grip loses contact " + b.clip.airborne.toFixed(1) + " mm above the pad."
        : "The same " + item + " starts from the same release in both runs."
  describe(
    cap,
    line,
    "Robot’s grip " +
      fixed(a.f) +
      " mrad. Swapped grip " +
      fixed(b.f) +
      " mrad. " +
      (why === "lift"
        ? "Slow motion shows the lift only."
        : "The crease illustrates the measured compression."),
  )
  button("Choose my own grip", customize)
}

async function choose(i, values) {
  guess = i
  settings = values
  previous = lastChoice
  trials = []
  probes = await ask("probe", { values })
  $("choose").hidden = true
  $("show").hidden = false
  $("headline").focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: "instant" })
  mode = "probe"
  describe(
    "One test lift each.",
    "Watch the fingers close, lift and let go.",
    "The model gets six joint angles at 100 Hz and the pickup side. Only you see the settings and measured force.",
  )
  start("probe", probes)
}

function startPickup(swap, finalOnly = false) {
  mode = swap ? "swap" : "chosen"
  const one = approved().length === 1
  describe(
    swap ? "What if we swap the grips?" : one ? "Can it deliver one package?" : "Can both clear the divider?",
    swap
      ? "Each package now gets the other’s jaw position."
      : "The arm must release each package upright on the green pad.",
    swap
      ? "Watch the lift and landing in slow motion. The crease illustrates compression."
      : "The bar shows the current force per finger. The mark shows the predicted force during the carry.",
  )
  start(mode, swap ? swapped : chosen, [0, 1], finalOnly)
}

async function pickup(swap) {
  const values = await ask(swap ? "swap" : "chosen")
  if (swap) swapped = values
  else chosen = values
  startPickup(swap)
}
function compare(index) {
  selection = index
  pressed("compareRed", !index)
  pressed("compareBlue", !!index)
  mode = "compare"
  const key = focus(index)
  describe(
    "One " + nouns[index] + ", two grips.",
    key === "landing"
      ? "Compare the two landings."
      : key === "lift"
        ? "Compare the grips through the lift."
        : "Compare the two deliveries.",
    "Both cameras follow the same clock. Only the jaw command changes.",
  )
  start(key, [chosen[index], swapped[index]], [index, index])
}
function updateEstimate() {
  const v = Number($("jaw").value)
  text("angle", fixed(v) + " mrad")
  text("estimate", forecast(probes[selection], v))
}
function customize() {
  stop()
  mode = "custom"
  const curve = probes[selection].plan.response
  $("jaw").min = Math.max(5, Math.min(14, Math.floor(curve[0][0])))
  $("jaw").max = Math.min(56, Math.max(40, Math.ceil(curve.at(-1)[0])))
  $("jaw").value = Math.min(
    Number($("jaw").max),
    Math.max(Number($("jaw").min), command(probes[selection]) + (command(probes[selection]) < 25 ? 5 : -5)),
  )
  updateEstimate()
  describe(
    "How hard would you squeeze?",
    names[selection] + ". Slide right to close the jaws further.",
    "The previous runs stay on screen until you test your grip. The control sets a jaw position in milliradians.",
  )
  button("Test my grip", testMine)
  controls()
  $("jaw").focus({ preventScroll: true })
}
async function testMine() {
  const angle = Number($("jaw").value)
  const mine = await ask("custom", { index: selection, angle })
  trials.push(recordTrial(selection, mine))
  describe(
    "Your grip against the robot’s.",
    names[selection] + ". Both pick up from the same release.",
    "At 1 mm of compression, the wall dents. The crease illustrates compression.",
  )
  start("swap", [chosen[selection], mine], [selection, selection])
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
$("startOver").onclick = edit
$("back").onclick = () => {
  stop()
  if (mode === "custom" && swapped) compare(selection)
  else startPickup(!!swapped, true)
}
$("prior").onclick = () => run(tryPrevious)
for (const [i, id] of ["compareRed", "compareBlue"].entries()) {
  $(id).onclick = () => (mode === "prior" ? showPrevious(i) : compare(i))
}
$("download").onclick = () => saveRun({ settings, probes, chosen, swapped, previous, prior, trials })

$("jaw").oninput = updateEstimate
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
const editor = makeEditor((guess, values) => run(() => choose(guess, values)))
Promise.all([ask("init"), makeViewports(stages.map((x) => x.querySelector(".viewport")))])
  .then(([cases, show]) => {
    display = show
    editor.ready(cases)
  })
  .catch(fail)
