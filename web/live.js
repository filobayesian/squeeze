import { responseTest } from "./sweep.js"
import { viewer, graph, rangeFill } from "./live-view.js"
import { unpack, watchStartup } from "./load.mjs"
import { requestAngle, forceLimits, interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const text = (id, value) => {
  $(id).textContent = value
}
const hide = (id, yes = true) => {
  $(id).hidden = yes
}
const fields = ["grams", "mu", "strength"]
const places = [1, 3, 2]
const units = [" g", "", " N"]
const defaults = [150, 0.6, 1.8]
const worker = new Worker("../assets/live.worker.js", { type: "module" })
const waiting = new Map()
let serial = 0,
  display,
  trial = null,
  specimen = null,
  blind = false,
  choice = "jaw",
  commands,
  report,
  mode = "design",
  lastResult
const diagnosis = {
  intact: "Delivered intact",
  dented: "Dented",
  slipped: "Slipped",
  "bad probe": "Unsafe test lift",
  "off target": "Missed the pad",
  "lost contact": "Grip lost",
  "no lift": "No lift",
  divider: "Hit divider",
  clearance: "Too low",
  "contact spike": "Force spike",
  "other contact": "Unexpected contact",
  "early opening": "Released early",
  "still held": "Still held",
}
const brief = "The carton dents if its wall moves inward by 1 mm."
const intro = $("headline").textContent,
  subtitle = $("subtitle").textContent
const reveal = (c) =>
  c.grams.toFixed(1) +
  " g  ·  Friction " +
  c.mu.toFixed(3) +
  "  ·  Wall yield " +
  c.strength.toFixed(2) +
  " N"
const unit = (x, u, digits = 2) => Number(x).toFixed(digits) + " " + u
const rowDescription = (p) => unit(p[1], "N") + " per finger and " + unit(p[2], "mm", 3) + " of wall travel."
const getSettings = () => Object.fromEntries(fields.map((k) => [k, +$(k).value]))
const limits = (k) => [+$(k).min, +$(k).max]
const setupLabel = () => (blind ? "Settings hidden until the pickup finishes." : reveal(specimen))
function request(type, params = null) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    waiting.set(id, { resolve, reject })
    worker.postMessage({ id, type, params })
  })
}
worker.onmessage = ({ data }) => {
  const task = waiting.get(data.id)
  if (!task) return
  waiting.delete(data.id)
  if (data.error) task.reject(Error(data.error))
  else task.resolve(data.result)
}
worker.onerror = (event) => {
  const e = Error(event.message || "Your browser could not load the simulation.")
  waiting.forEach((job) => job.reject(e))
  waiting.clear()
  fail(e)
}
function fail(error) {
  console.error(error)
  hide("fault", false)
  text("reason", error.message)
  text("load", "Engine unavailable")
  $("probe").disabled = $("blind").disabled = true
  $("fault").scrollIntoView({ block: "center" })
}
$("retry").onclick = () => location.reload()
function heading(h, p) {
  text("headline", h)
  text("subtitle", p)
}
function state(next) {
  mode = next
  for (const name of ["busy", "design", "choose"]) hide(name, next !== name)
  hide("edit", next !== "choose")
  $("replayGrip").disabled = next !== "choose" || !mapping.selected()
}
function busy(title, description) {
  text("busyTitle", title)
  text("busyInfo", description)
  state("busy")
}
function setValue(input, value) {
  input.value = value
  rangeFill(input)
}
function materials(values) {
  fields.forEach((key, i) => {
    const input = $(key),
      [lo, hi] = limits(key)
    const v = values?.[i] ?? +input.value
    setValue(input, Number.isFinite(v) && v >= lo && v <= hi ? v : defaults[i])
    const label = Number(input.value).toFixed(places[i]).replace(/\.0$/, "") + units[i]
    text(key + "Out", label)
    input.setAttribute("aria-valuetext", label)
  })
}
function randomSettings() {
  const raw = crypto.getRandomValues(new Uint32Array(3))
  return fields.map((key, i) => {
    const [lo, hi] = limits(key)
    return lo + ((hi - lo) * raw[i]) / 4294967296
  })
}
function reset() {
  mapping.reset()
  if (specimen) materials(fields.map((k) => specimen[k]))
  specimen = trial = report = lastResult = null
  blind = false
  display.stop()
  hide("save")
  hide("share", false)
  hide("findings")
  heading(intro, subtitle)
  state("design")
  text("parameters", brief)
}
$("edit").onclick = reset
$("reset").onclick = () => materials(defaults)
for (const key of fields) $(key).oninput = () => materials()
async function probe(isBlind) {
  if (mode !== "design" || !display) return
  blind = isBlind
  if (blind) materials(randomSettings())
  specimen = { ...getSettings(), lane: 0, dx: 0, dy: 0, yaw: 0 }
  hide("share", blind)
  text("parameters", setupLabel())
  busy(
    "Running MuJoCo…",
    "The arm approaches the carton. Its first grasp is controlled from joint angles alone.",
  )
  heading("One test lift", "The arm releases the carton completely before it chooses a grip.")
  $("world").scrollIntoView({ block: "nearest" })
  try {
    trial = await request("probe", specimen)
    busy(
      "Reading the joints…",
      "The model uses six encoder traces to forecast how the carton would respond to different jaw positions.",
    )
    display.show([{ clip: trial.clip }], true, planControls)
  } catch (e) {
    fail(e)
  }
}
$("design").onsubmit = (e) => {
  e.preventDefault()
  probe(false)
}
$("blind").onclick = () => probe(true)
function intervention(name) {
  choice = name
  for (const b of $("question").children) b.setAttribute("aria-pressed", b.dataset.choice === name)
  hide("gripControl", name !== "jaw")
  hide("forceControl", name !== "target")
  forecast()
}
function planControls() {
  state("choose")
  const p = trial.plan
  const lo = p.response[0][0],
    hi = p.response.at(-1)[0]
  $("jaw").min = (Math.ceil(lo * 100) / 100).toFixed(2)
  $("jaw").max = (Math.floor(hi * 100) / 100).toFixed(2)
  const own = p.closure_mrad
  const f = own ? (own + 6 <= hi ? own + 6 : own - 6) : (lo + hi) / 2
  setValue($("jaw"), f.toFixed(2))
  const allowed = forceLimits({ closure: own, lo: p.low_mrad, hi: p.high_mrad, curve: p.response })
  let target = allowed ? allowed[0] + 0.72 * (allowed[1] - allowed[0]) : 1.5
  setValue($("target"), target.toFixed(2))
  heading(
    "What if it squeezed differently?",
    "Change just the grip. Both pickups will begin at the same release point.",
  )
  text("own", own ? unit(own, "mrad") : "Decline")
  text(
    "decision",
    own
      ? "The model predicts " +
          unit(p.predicted_N, "N") +
          " per finger. It expects a working grip between " +
          p.low_mrad.toFixed(2) +
          " and " +
          p.high_mrad.toFixed(2) +
          " mrad."
      : "The model found no reliable grip. You can try your own position and check whether it was right to decline.",
  )
  intervention("jaw")
  mapping.start(trial)
}
function forecast() {
  if (mode !== "choose") return
  const p = trial.plan
  const goal = choice === "target" ? +$("target").value : null
  const position = goal
    ? requestAngle({ lo: p.low_mrad, hi: p.high_mrad, closure: p.closure_mrad, curve: p.response }, goal)
    : +$("jaw").value
  for (const [key, unitName] of [
    ["jaw", "mrad"],
    ["target", "N"],
  ]) {
    rangeFill($(key))
    text(key + "Out", unit($(key).value, unitName))
    $(key).setAttribute("aria-valuetext", unit($(key).value, unitName))
  }
  commands = [p.closure_mrad, position]
  graph(p, position)
  const values = position ? interpolate(p.response, position) : null
  text(
    "prediction",
    !values
      ? "No grip in the predicted working range reaches this target. Try another force or set the jaw directly."
      : (goal
          ? "At " + unit(position, "mrad") + ", the model predicts "
          : "For your grip, the model predicts ") + rowDescription(values),
  )
  $("execute").disabled = !position
  $("execute").querySelector("span").textContent = position
    ? p.closure_mrad
      ? "Test both grips"
      : "Test your grip"
    : "Target declined"
  if (lastResult) {
    const same = lastResult.value === position && lastResult.goal === goal
    if (!same) {
      hide("findings")
      heading(
        "Try another grip",
        "The preview shows the previous pickup. Your next test starts from the original release.",
      )
      if (!position) $("execute").querySelector("span").textContent = "Target declined"
    } else if (report) {
      hide("findings", false)
      resultsHeader()
    }
  }
}
$("target").oninput = $("jaw").oninput = forecast
for (const button of $("question").children) button.onclick = () => intervention(button.dataset.choice)
$("graph").onclick = (e) => {
  if (!trial || mode !== "choose") return
  const b = $("graph").getBoundingClientRect()
  const fraction = Math.min(1, Math.max(0, (((e.clientX - b.left) / b.width) * 355 - 27) / 319))
  const [lo, hi] = limits("jaw")
  setValue($("jaw"), lo + fraction * (hi - lo))
  intervention("jaw")
}
function resultsHeader() {
  heading(
    "Same carton, two futures",
    "The wall dents at 1 mm. Load is the mean force per finger during the carry.",
  )
}
function resultCard(id, run, goal, estimate) {
  const node = $(id)
  const title = document.createElement("strong")
  const measured = document.createElement("span")
  const delta = document.createElement("span")
  node.className = ""
  if (!run) {
    title.textContent = "Declined"
    measured.textContent = "The model left the carton on its pad."
    node.className = "miss"
  } else {
    title.textContent = diagnosis[run.outcome] || run.outcome
    measured.textContent = unit(run.held_N, "N") + "  ·  " + unit(run.wall_mm, "mm", 3) + " wall travel"
    if (run.outcome !== "intact") node.className = "bad"
    if (goal) {
      const diff = run.held_N - goal
      const hit = Math.abs(diff) <= 0.1 && run.outcome === "intact"
      delta.textContent = (hit ? "Target met" : "Target missed") + " (" + unit(goal, "N") + ")"
      if (!hit && node.className === "") node.className = "miss"
    } else {
      delta.textContent = "Forecast " + unit(estimate[1], "N") + "  ·  " + unit(estimate[2], "mm", 3)
    }
  }
  node.replaceChildren(title, measured, delta)
  if (run?.contact_spike) {
    const alert = document.createElement("span")
    alert.textContent =
      run.tip_s != null ? "The carton tipped. Simulated contact spiked." : "Simulated contact spiked."
    node.append(alert)
  }
}
function summarize(results, goal) {
  const { plan, first, digest, packet } = trial
  const runs = results.map((r, i) => {
    if (!r) return { outcome: "declined", f: 0 }
    const { clip, ...stats } = r
    return {
      ...stats,
      goal_N: i ? goal : null,
      prediction: interpolate(plan.response, r.f),
      t_s: clip.t,
      instant_N: clip.normal,
      peak_wall_mm: clip.peak,
    }
  })
  report = {
    simulation: "MuJoCo 3.17.0, WebAssembly",
    model: "Squeeze",
    physical_settings: specimen,
    input: packet,
    probe: first,
    release_sha256: digest,
    response_columns: ["mrad", "force_N", "wall_mm", "bridge_mm", "margin"],
    plan,
    runs,
  }
  lastResult = { value: commands[1], goal }
  resultsHeader()
  resultCard("resultA", results[0], null, runs[0].prediction)
  resultCard("resultB", results[1], goal, runs[1].prediction)
  blind = false
  hide("save", false)
  hide("share", false)
  text("parameters", setupLabel())
  hide("findings", false)
  state("choose")
  $("execute").querySelector("span").textContent = "Run again"
}
$("execute").onclick = async () => {
  if (!trial || mode !== "choose" || !commands[1]) return
  const goal = choice === "target" ? +$("target").value : null
  display.pause()
  hide("findings")
  hide("save")
  busy(
    "Simulating the pickups…",
    "MuJoCo restores the same post-probe state before each grip, including all velocities and contact history.",
  )
  heading(
    "Test the two futures",
    "Each grip sets a single jaw position for the carry. The arm cannot tighten in flight.",
  )
  $("world").scrollIntoView({ block: "nearest" })
  try {
    const results = await request("pick", { episode: trial.episode, commands })
    const playback = results.map((r, k) => (r ? { ...r, goal: k ? goal : null } : { f: 0, clip: trial.clip }))
    busy(
      "Watch the carry",
      "The readings below each arm show the current force per finger and the maximum inward wall travel so far.",
    )
    display.show(playback, false, () => summarize(results, goal))
  } catch (e) {
    fail(e)
  }
}
$("save").onclick = () => {
  if (!report) return
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: "application/json" }))
  a.download = "squeeze-" + report.release_sha256.slice(0, 12) + ".json"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
$("share").onclick = async () => {
  if (blind) return
  const url = new URL(location.href)
  url.search = new URLSearchParams(getSettings())
  const message = $("share").querySelector("span")
  try {
    await navigator.clipboard.writeText(url.href)
    message.textContent = "Setup link copied"
  } catch {
    history.replaceState(null, "", url)
    message.textContent = "Link in address bar"
  }
  setTimeout(() => (message.textContent = "Copy setup link"), 3000)
}
$("info").onclick = () => $("explain").showModal()
$("close").onclick = () => $("explain").close()
$("explain").onclick = (e) => {
  if (e.target === $("explain") && e.clientX < $("explain").getBoundingClientRect().left) $("explain").close()
}
const mapping = responseTest({
  request,
  diagnosis,
  rangeFill,
  inspectable: () => mode === "choose",
  reveal: () => {
    blind = false
    hide("share", false)
    text("parameters", setupLabel())
  },
  replay: (f) => {
    if (mode !== "choose") return
    setValue($("jaw"), f.toFixed(2))
    intervention("jaw")
    $("execute").click()
  },
})
const params = new URLSearchParams(location.search)
materials(fields.map((k, i) => (params.has(k) ? Number(params.get(k)) : defaults[i])))
const stopStartup = watchStartup(worker)
try {
  const [, geo] = await Promise.all([request("init"), unpack("../lab/geometry.pack")])
  display = viewer(geo)
  $("ready").className = "loaded"
  text("load", "Simulation ready")
  $("probe").disabled = $("blind").disabled = false
} catch (e) {
  fail(e)
} finally {
  stopStartup()
}
