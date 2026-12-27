import { makeViewports, shot, timeAt, timings } from "./parcels-scene.js"
import { interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const text = (node, str) => {
  const x = typeof node === "string" ? $(node) : node
  if (x.textContent !== str) x.textContent = str
}
const pressed = (id, value) => $(id).setAttribute("aria-pressed", String(value))
const names = ["Apple carton", "Air parcel"]
const colors = ["apple", "blue"]
const grips = ["Gentler grip", "Firmer grip"]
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
const decisions = [$("guessRed"), $("guessBlue"), $("skip")]
const reduced = matchMedia("(prefers-reduced-motion: reduce)")
const worker = new Worker("../assets/parcels.worker.js", { type: "module" })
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
    if (guess === null) text("load", "Loading simulation · " + data.progress + "/4")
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
  guess = null,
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
const comparison = () => ["red", "blue", "custom"].includes(mode)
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
  $("fork").hidden = !comparison()
  $("back").hidden = !comparison()
  text("back", mode === "custom" ? "Back to grips" : "Back to swap")
  $("custom").hidden = mode !== "custom"
  $("playback").hidden = !view
  for (const id of ["startOver", "action", "back", "compareRed", "compareBlue", "jaw"]) $(id).disabled = busy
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
function readout(i, title, body, hue) {
  const p = stages[i]
  if (p.dataset.hue !== hue) p.dataset.hue = hue
  text(p.querySelector(".name"), title)
  text(p.querySelector(".detail"), body)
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
function draw() {
  const t = timeAt(view.key, elapsed)
  const finished = elapsed >= duration()
  if (view.before && view.after && view.mode === mode && finished !== view.ended) {
    describe(...(finished ? view.after : view.before))
  }
  view.ended = finished
  $("time").value = elapsed / duration()
  $("time").setAttribute("aria-valuetext", Math.round((elapsed / duration()) * 100) + " percent")
  view.runs.forEach((r, j) => {
    const i = view.indices[j]
    const clip = r.clip
    const clock = t - (view.mode === "probe" ? 0 : probes[i].clip.t.at(-1))
    const k = Math.max(0, Math.min(clip.t.length - 1, Math.round(clock / clip.t[0]) - 1))
    const lift = Math.max(0, clip.bottom[k]),
      wall = clip.peak[k]
    const frame = shot(view.key, t, clip, k, wide)
    display(j, i, clip, k, frame)
    if (view.mode === "probe") {
      const reading = (finished ? r.first.highest_mm : lift).toFixed(1)
      const result = r.plan.predicted_N.toFixed(2) + " N per finger"
      return readout(
        j,
        finished ? grips[i] : names[i],
        finished ? result : reading + " mm above pad",
        colors[i],
      )
    }
    const compare = ["red", "blue", "custom"].includes(view.mode),
      original = view.mode === "chosen" || (compare && j === 0)
    const who = original ? "Robot’s grip" : view.mode === "custom" ? "Your grip" : "Swapped grip"
    const badge = compare ? who : grips[original ? i : 1 - i]
    let detail = i === 0 ? wall.toFixed(2) + " mm peak compression" : lift.toFixed(1) + " mm above pad"
    const hue = colors[i]
    if (finished) {
      let result = labels[r.outcome] || r.outcome
      if (view.mode === "blue" && r.outcome === "intact") result = "Held"
      if (i === 1 && r.outcome === "slipped" && clip.airborne > 0)
        detail = "Fell " + clip.airborne.toFixed(1) + " mm"
      else if (i === 1 && view.mode !== "blue") detail = wall.toFixed(2) + " mm peak compression"
      else if (i === 1) detail = "Still in the gripper"
      if (view.mode === "custom")
        detail =
          r.f.toFixed(2) +
          " mrad · " +
          (r.outcome === "intact"
            ? r.held_N.toFixed(2) + " N"
            : r.outcome === "dented"
              ? wall.toFixed(2) + " mm"
              : "No delivery")
      return readout(
        j,
        compare ? (j ? (view.mode === "custom" ? "Yours" : "Swap") : "Robot") + " · " + result : result,
        detail,
        r.outcome === "intact" ? "ok" : "bad",
      )
    }
    readout(j, badge, detail, hue)
  })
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
    canvas.setAttribute(
      "aria-label",
      names[i] +
        ", " +
        (mode === "probe"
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

function finish() {
  if (mode === "probe") {
    const firmer = Number(probes[1].plan.closure_mrad > probes[0].plan.closure_mrad)
    const prefix = guess === -1 ? "" : guess === firmer ? "You called it. " : "You picked the carton. "
    describe(
      "The lighter parcel gets the firmer grip.",
      prefix + "Can the robot get both packages across intact?",
      "Predicted holding force per finger. The model only saw the joint angles and pickup side.",
    )
    button("Run both pickups", () => pickup(false))
  } else if (mode === "chosen") {
    const ok = chosen.every((r) => r.outcome === "intact")
    describe(
      ok ? "Both land intact." : "The pickups are complete.",
      "Now restart from the same releases and exchange just the grip commands.",
      "Peak compression is the farthest the wall moved inward. At 1 mm, the simulator counts a dent.",
    )
    button("Swap the grips", () => pickup(true), "swap")
  } else if (mode === "swap") {
    const dent = swapped[0].outcome === "dented" && swapped[1].outcome === "slipped"
    describe(
      dent ? "The carton dents. The parcel falls." : "The swapped grips are in.",
      "The lighter parcel has half the friction coefficient and stronger walls.",
      "The crease illustrates the measured compression. These selected examples vary in more than one way.",
    )
    button("Compare the grips", () => compare(0))
  } else if (mode === "custom") {
    const mine = view.runs[1]
    const outcome = labels[mine.outcome] || mine.outcome
    describe(
      mine.outcome === "intact" ? "Your grip worked." : "Your result · " + outcome,
      names[selection] + " at " + mine.f.toFixed(2) + " mrad. Move the slider to test another jaw position.",
      "The left side uses the robot’s original choice. Both runs begin at the same release. The crease illustrates compression.",
    )
    button("Test my grip", testMine)
  } else {
    const apple = selection === 0
    describe(
      apple ? "Watch the apple buckle." : "Watch the gap under the fingers.",
      apple
        ? "Same carton. The tighter grip pushes the wall past 1 mm as it lands."
        : "Same parcel. With the gentler grip it falls about its own height.",
      apple
        ? "The crease illustrates the sliding wall. Both cameras use the same clock."
        : "Slow motion. Both cameras use the same clock and show the lift only.",
    )
    button("Choose my own grip", customize)
  }
}

async function choose(i) {
  guess = i
  for (const [k, b] of decisions.entries()) {
    if (k < 2) pressed(b.id, i === k)
    b.disabled = true
  }
  text("load", "Running both test lifts…")
  await ready
  if (failed) return
  probes = await ask("probe")
  $("choose").hidden = true
  $("show").hidden = false
  $("headline").focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: "instant" })
  mode = "probe"
  describe(
    "One tiny lift each.",
    "Watch the gap under each package. The robot sets both back down.",
    "The controller reads six joint angles at 100 Hz and knows the pickup side. The print and weight labels are for you.",
  )
  start("probe", probes)
}
async function pickup(swap) {
  const values = await ask(swap ? "swap" : "chosen")
  if (swap) swapped = values
  else chosen = values
  mode = swap ? "swap" : "chosen"
  describe(
    swap ? "What if we swap the grips?" : "Can both clear the divider?",
    swap
      ? "Watch the blue parcel lift, then look at the red carton as it lands."
      : "The arm must release each package upright on the green pad.",
    swap
      ? "The fall and landing play in slow motion. The crease illustrates compression."
      : "The controller chose both jaw commands before either pickup.",
  )
  start(mode, values)
}
function compare(index) {
  selection = index
  pressed("compareRed", !index)
  pressed("compareBlue", !!index)
  mode = index ? "blue" : "red"
  describe(
    index ? "One parcel, two grips." : "One carton, two grips.",
    index ? "Compare the grip through the lift." : "Compare the two landings.",
    "Each side starts at the same release. The simulated contacts change with the grip.",
  )
  start(mode, [chosen[index], swapped[index]], [index, index])
}
function updateEstimate() {
  const v = Number($("jaw").value)
  const prediction = interpolate(probes[selection].plan.response, v)
  text("angle", v.toFixed(2) + " mrad")
  const summary = !prediction
    ? "Outside the model’s forecast range. You can still run the physics."
    : "Forecast per finger " +
      Math.max(0, prediction[1]).toFixed(2) +
      " N · Peak wall travel " +
      Math.max(0, prediction[2]).toFixed(2) +
      " mm"
  text("estimate", summary)
}
function customize() {
  stop()
  mode = "custom"
  $("jaw").value = selection ? 24 : 26
  updateEstimate()
  describe(
    "How hard would you squeeze?",
    names[selection] + ". Slide right to close the jaws further. Try to beat the swapped grip.",
    "The previous runs stay on screen until you test your grip. The control sets a jaw position in milliradians.",
  )
  button("Test my grip", testMine)
  controls()
  $("jaw").focus({ preventScroll: true })
}
async function testMine() {
  const angle = Number($("jaw").value)
  const mine = await ask("custom", { index: selection, angle })
  describe(
    "Your grip against the robot’s.",
    names[selection] + ". Both pick up from the same release.",
    "The film’s 1 mm dent limit applies here too. The crease illustrates compression.",
  )
  start("swap", [chosen[selection], mine], [selection, selection])
}
$("action").onclick = () => run(next)
$("startOver").onclick = () => {
  stop()
  view = null
  mode = "question"
  guess = null
  probes = chosen = swapped = null
  rate = 1
  text("speed", "1×")
  for (const b of decisions) {
    b.disabled = false
    pressed(b.id, false)
  }
  text("load", "Simulation ready")
  $("show").hidden = true
  $("choose").hidden = false
  $("guessRed").focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: "instant" })
}
$("back").onclick = () => {
  stop()
  if (mode === "custom") compare(selection)
  else {
    mode = "swap"
    describe(
      "What if we swap the grips?",
      "Watch the blue parcel lift, then look at the red carton as it lands.",
      "The fall and landing play in slow motion. The crease illustrates compression.",
    )
    start("swap", swapped, [0, 1], true)
  }
}
$("compareRed").onclick = () => compare(0)
$("compareBlue").onclick = () => compare(1)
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
decisions.forEach((b, i) => (b.onclick = () => run(() => choose(i > 1 ? -1 : i))))
const ready = Promise.all([ask("init"), makeViewports(stages.map((x) => x.querySelector(".viewport")))])
  .then(([cases, show]) => {
    display = show
    settings = cases
    if (settings[0].grams !== 150 || settings[1].grams !== 75) throw Error("Check the two package labels.")
    if (guess === null) text("load", "Simulation ready")
    $("load").classList.add("ready")
  })
  .catch(fail)
