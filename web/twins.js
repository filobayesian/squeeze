import { viewer } from "./live-view.js"
import { unpack, watchStartup } from "./load.mjs"
import { interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const show = (id, on = true) => {
  $(id).hidden = !on
}
const text = (id, val) => {
  $(id).textContent = val
}
const worker = new Worker("../assets/live.worker.js", { type: "module" })
const waiting = new Map()
const fields = ["grams", "mu", "strength"]
const name = { grams: "mass", mu: "friction", strength: "wall resistance" }
const exemplars = { mu: 5, grams: 31, strength: 75 }
const labels = {
  intact: "Delivered intact",
  returned: "Declined",
  slipped: "Slipped",
  dented: "Dented",
  divider: "Hit divider",
  "lost contact": "Grip lost",
  "other contact": "Unexpected contact",
  "still held": "Still held",
  "no lift": "No lift",
  "off target": "Missed the pad",
  "bad probe": "Unsafe test lift",
  "contact spike": "Contact spike",
  "early opening": "Released early",
  clearance: "Too low",
}
const format = (key, x) =>
  key === "grams" ? x.toFixed(1) + " g" : key === "mu" ? x.toFixed(3) : x.toFixed(2) + " N"
const label = (i) => "Carton " + "AB"[i]
const predict = (p, f) => (f ? interpolate(p.plan.response, f) : null)
const params = new URLSearchParams(location.search)
let key = fields.includes(params.get("axis")) ? params.get("axis") : "mu"
let number = Number(params.get("pair"))
if (!Number.isInteger(number) || number < 1 || number > 512) number = exemplars[key]
let serial = 0,
  display,
  fixtures,
  settings,
  trial,
  swapped = false,
  runs = {},
  phase = "loading",
  latest = null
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
function fail(err) {
  text("load", "Engine unavailable")
  text("reason", err.message)
  show("fault")
  $("probe").disabled = true
  $("fault").scrollIntoView({ block: "center" })
}
worker.onerror = (e) => {
  const err = Error(e.message || "Unable to load the simulation.")
  waiting.forEach((job) => job.reject(err))
  waiting.clear()
  fail(err)
}
function mode(next) {
  phase = next
  for (const id of ["pairSettings", "busy", "runPanel"]) show(id, id === phase)
  show("edit", phase === "runPanel")
}
function heading(h, s) {
  text("headline", h)
  text("subtitle", s)
}
function busy(title, summary) {
  mode("busy")
  text("busyTitle", title)
  text("busyInfo", summary)
}
function pair() {
  const group = Math.floor((number - 1) / 4)
  const corner = (number - 1) % 4
  const indices = fields.filter((k) => k !== key)
  const [lo, hi] = fixtures[group]
  const member = { ...lo }
  for (const [d, field] of indices.entries()) if (corner & (1 << d)) member[field] = hi[field]
  return [member, { ...member, [key]: hi[key] }]
}
function setup() {
  if (!fixtures) return
  display?.stop()
  trial = null
  latest = null
  swapped = false
  runs = {}
  mode("pairSettings")
  show("save", false)
  $("pair").value = number
  settings = pair()
  for (const b of $("axes").children) b.setAttribute("aria-pressed", b.dataset.key === key)
  heading(
    "Change only " + name[key],
    "Two cartons look identical. Can the same robot tell how firmly to grip each one?",
  )
  const same = fields.filter((k) => k !== key).map((k) => name[k] + " " + format(k, settings[0][k]))
  text("held", "Held fixed across the pair — " + same.join(", ") + ", shape and starting pose.")
  text("parameters", "Pair " + number + " of 512 · " + name[key] + " changes. Each carton gets one probe.")
  for (const i of [0, 1]) text("value" + "AB"[i], format(key, settings[i][key]))
  const url = new URL(location.href)
  url.search = new URLSearchParams({ axis: key, pair: number })
  history.replaceState(null, "", url)
}
function choose(b) {
  if (phase !== "pairSettings") return
  key = b.dataset.key
  number = exemplars[key]
  setup()
}
for (const button of $("axes").children) button.onclick = () => choose(button)
$("pair").onchange = () => {
  const n = +$("pair").value
  if (Number.isInteger(n) && n >= 1 && n <= 512) number = n
  setup()
}
$("prev").onclick = () => {
  number = ((number + 510) % 512) + 1
  setup()
}
$("next").onclick = () => {
  number = (number % 512) + 1
  setup()
}
$("random").onclick = () => {
  number = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 512)
  setup()
}
$("edit").onclick = setup
$("retry").onclick = () => location.reload()
const details = (i) => label(i) + " · " + format(key, settings[i][key])
const selected = (i, flip = swapped) => trial.probes[flip ? 1 - i : i].plan.closure_mrad
function describe() {
  if (!trial) return
  mode("runPanel")
  text("stepTitle", swapped ? "Exchanged grips" : "The model’s grips")
  $("match").setAttribute("aria-pressed", !swapped)
  $("swap").setAttribute("aria-pressed", swapped)
  for (const [i, p] of trial.probes.entries()) {
    const el = $(i ? "rightForecast" : "leftForecast")
    const item = document.createElement("b"),
      angle = document.createElement("strong"),
      note = document.createElement("span")
    item.textContent = details(i)
    const f = selected(i),
      pred = predict(p, f)
    angle.textContent = f ? f.toFixed(2) + " mrad" : "Decline"
    note.textContent = !f
      ? "Leave the carton on its pad."
      : pred
        ? "Forecast " + pred[1].toFixed(2) + " N per finger · " + pred[2].toFixed(3) + " mm wall travel"
        : "This command is outside the forecast range."
    el.replaceChildren(item, angle, note)
  }
  text(
    "proposal",
    swapped
      ? "Give A the command chosen for B, and B the command for A. Each carton starts from its own release."
      : "Each carton gets the grip chosen from its own joint readings. A larger angle means a tighter grip.",
  )
  const current = swapped ? "swap" : "own"
  $("execute").querySelector("span").textContent = runs[current]
    ? "Replay pickups"
    : swapped
      ? "Test swapped grips"
      : "Test own grips"
  const found = !!runs.own && !!runs.swap
  if (found) {
    const n = (rows) => rows.filter((r) => r?.outcome === "intact").length
    text(
      "counter",
      "Intact deliveries with own grips " + n(runs.own) + "/2 · with swapped grips " + n(runs.swap) + "/2.",
    )
  } else if (runs.own || runs.swap) {
    const button = document.createElement("button")
    button.textContent = runs.own ? "Try the swap" : "Try the original grips"
    button.onclick = () => {
      toggle(!!runs.own)
      test()
    }
    $("counter").replaceChildren(button, " from the same two releases.")
  } else text("counter", "Both proposals are fixed before either pickup.")
}
function toggle(value) {
  if (phase !== "runPanel" || swapped === value) return
  swapped = value
  if (latest !== null && latest !== value) {
    show("findings", false)
    heading(
      "Compare the commands",
      "The preview shows the previous run. Test the new grips to see what changes.",
    )
  } else if (latest !== null) {
    show("findings")
    titleForRun()
  }
  describe()
}
$("match").onclick = () => toggle(false)
$("swap").onclick = () => toggle(true)
function watchProbes() {
  latest = null
  show("findings", false)
  heading(
    "One probe per carton",
    "The model gets six joint readings at 100 Hz and the pickup side. It never sees the material settings.",
  )
  busy("Reading the joints…", "The arm opens completely before it tries either pickup.")
  display.show(
    trial.probes.map((p, i) => ({ clip: p.clip, label: label(i), detail: format(key, settings[i][key]) })),
    true,
    () => {
      heading(
        "Would you swap the grips?",
        "Both commands were chosen independently. Try either assignment, then switch to the other.",
      )
      describe()
    },
  )
}
$("review").onclick = watchProbes
$("pairSettings").onsubmit = async (e) => {
  e.preventDefault()
  if (phase !== "pairSettings" || !display) return
  const n = +$("pair").value
  if (!Number.isInteger(n) || n < 1 || n > 512) return
  if (n !== number) {
    number = n
    setup()
  }
  busy("Probing both cartons…", "MuJoCo is simulating the two test lifts on your device.")
  $("world").scrollIntoView({ block: "nearest" })
  try {
    trial = await request("pairProbe", settings)
    watchProbes()
  } catch (e) {
    fail(e)
  }
}
function titleForRun() {
  heading(
    swapped ? "Each carton gets the other grip" : "Each carton gets its own grip",
    "Only " + name[key] + " changes. Watch the carton below each gripper as the arm lifts.",
  )
}
function outcome(rows) {
  latest = swapped
  for (const [i, r] of rows.entries()) {
    const div = $(i ? "resultB" : "resultA")
    const title = document.createElement("strong"),
      val = document.createElement("span"),
      wall = document.createElement("span")
    const k = r?.outcome ?? (trial.probes[i].first.safe ? "returned" : "bad probe")
    title.textContent = labels[k] || k
    div.className = k === "intact" ? "" : k === "returned" ? "miss" : "bad"
    val.textContent = r ? r.held_N.toFixed(2) + " N per finger" : "No carry attempted"
    wall.textContent = (r?.wall_mm ?? trial.probes[i].first.wall_mm).toFixed(3) + " mm wall travel"
    div.replaceChildren(title, val, wall)
  }
  show("findings")
  show("save")
  describe()
}
async function test() {
  if (phase !== "runPanel" || !trial) return
  const id = swapped ? "swap" : "own"
  display.pause()
  show("findings", false)
  busy("Comparing the pickups…", "An identical release state is checked before each branch.")
  titleForRun()
  $("world").scrollIntoView({ block: "nearest" })
  try {
    if (!runs[id]) runs[id] = await request("pairPick", { episode: trial.episode, swapped })
    const rows = runs[id]
    busy("Watch the carry", "Force per finger and maximum wall motion appear under each gripper.")
    const paths = rows.map((r, i) => ({
      f: selected(i),
      clip: r?.clip ?? trial.probes[i].clip,
      label: details(i),
    }))
    display.show(paths, false, () => outcome(rows))
  } catch (e) {
    fail(e)
  }
}
$("execute").onclick = test
$("save").onclick = () => {
  if (!trial) return
  const observations = trial.probes.map(({ packet, digest, first, plan }) => ({
    packet,
    release_sha256: digest,
    first,
    plan,
  }))
  const results = {}
  for (const [k, rows] of Object.entries(runs))
    results[k] = rows.map((r, i) => {
      if (!r) return { outcome: observations[i].first.safe ? "returned" : "bad probe", f: 0 }
      const { clip, ...stats } = r
      return {
        ...stats,
        forecast: predict(trial.probes[i], r.f),
        t_s: clip.t,
        instant_N: clip.normal,
        peak_wall_mm: clip.peak,
      }
    })
  const data = {
    simulation: "MuJoCo 3.17.0, WebAssembly",
    axis: key,
    pair: number,
    settings,
    response_columns: ["mrad", "force_N", "wall_mm", "bridge_mm", "margin"],
    observations,
    results,
  }
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }))
  a.download = "squeeze-" + key + "-pair-" + number + ".json"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
$("share").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href)
    const msg = $("share").querySelector("span")
    msg.textContent = "Link copied"
    setTimeout(() => (msg.textContent = "Copy pair link"), 2200)
  } catch {
    window.prompt("Copy the pair link", location.href)
  }
}
$("info").onclick = () => $("explain").showModal()
$("close").onclick = () => $("explain").close()
const stopStartup = watchStartup(worker)
try {
  // The small list of matched pairs can be explored while the engine downloads.
  const [, geo] = await Promise.all([
    request("init"),
    unpack("../lab/geometry.pack"),
    unpack("cases.pack").then((data) => {
      fixtures = data
      setup()
    }),
  ])
  display = viewer(geo)
  display.stop()
  text("load", "Simulation ready")
  $("ready").className = "loaded"
  $("probe").disabled = false
} catch (e) {
  fail(e)
} finally {
  stopStartup()
}
