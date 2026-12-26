import { buildScene, bodies, planView } from "./scene.js"
import { startTest } from "./window-challenge.js"
import { forceLimits, requestAngle } from "./direct.mjs"
import {
  verifyPositions,
  printTargets,
  scoreTargets,
  readGoals,
  suggestedGoals,
  loadButtons,
} from "./force-pair.js"
import { showInformation, showReport, showProbes, showCurves, atStop, editPair } from "./window-info.js"
const $ = (id) => document.getElementById(id)
const text = (id, v) => ($(id).textContent = v)
const all = (q) => Array.from(document.querySelectorAll(q))
const pkg = window.SQUEEZE,
  demo = window.PAIR_RECORDINGS
const live = !!pkg.live,
  broad = !!pkg.broad
if (broad) {
  text("product", "3D lab")
  $("otherStudy").href = "../live/"
  text("otherStudy", "Live lab")
  text("subtitle", "One test lift each. Can the SO-101 find the right grip for both cartons?")
}
const status = {
  intact: "Delivered intact",
  returned: "Left on pad",
  dented: "Dented",
  slipped: "Slipped",
  "no lift": "No lift",
  "lost contact": "Lost contact",
  "off target": "Missed landing",
  divider: "Hit divider",
  "early opening": "Released early",
  "contact spike": "Force spike",
  "bad probe": "Unsafe probe",
  "other contact": "Unexpected contact",
}
const outcome = (r) => status[r.outcome] || r.outcome
const fmt = (x, n = 2) => Number(x).toFixed(n)
const clamp = (v, l, h) => Math.max(l, Math.min(v, h))
const metric = (x, u, n = 2) => (x == null ? "—" : fmt(x, n) + " <small>" + u + "</small>")
const slow = matchMedia("(prefers-reduced-motion: reduce)")
const views = all("[data-view]"),
  choices = all("[data-choice]")
const grid = pkg.grid
if (broad) {
  $("stop").min = live ? "11" : "0"
  $("stop").max = live ? "44" : String(grid.length - 1)
  $("stop").step = live ? ".01" : "1"
}
let stops = grid
const commonValue = () => (broad && !live ? stops[Number($("stop").value)] : Number($("stop").value))
let pairData = null,
  borrowed = true,
  proposal = null
let demands = null,
  method = "inverse",
  editingGoal = false
const forceCases = pkg.report?.force_cases || []
const title = document.querySelector("h1"),
  initialTitle = title.textContent,
  initialSub = $("subtitle").textContent
const branchIndex = () => Number($("branchCarton").value)
const alternate = () =>
  proposal
    ? proposal.closure_mrad
    : borrowed
      ? pairData[1 - branchIndex()].plan.closure_mrad
      : live
        ? Number($("branchStop").value)
        : stops[Number($("branchStop").value)]
const jawOf = (plan) => ({
  lo: plan.low_mrad,
  hi: plan.high_mrad,
  closure: plan.closure_mrad,
  curve: plan.response,
})
const signed = (x, d = 3) => (x > 0 ? "+" : "") + fmt(x, d)
function forkReadout(measured = false) {
  if (option !== "fork") return
  const a = action(0),
    b = action(1)
  $("borrow").textContent = "Use " + (branchIndex() ? "A" : "B") + "’s grip"
  $("borrow").setAttribute("aria-pressed", borrowed)
  text("branchValue", b ? fmt(b, 3) + " mrad" : "Decline")
  const sentence = "Same carton, same release. "
  const p = a ? atStop(trial[0].plan, a) : null,
    q = b ? atStop(trial[1].plan, b) : null
  let note =
    !a || !b
      ? "One side can decline the pickup."
      : p && q
        ? "Forecast change per finger " + signed(q.force - p.force) + " N."
        : "One grip is outside the forecast range."
  if (!a && !b) note = "Both choices decline. Move the slider to test a grip."
  if (proposal) {
    note =
      "Target " +
      fmt(proposal.goal, 3) +
      " N. " +
      (b
        ? "Predicted " + fmt(proposal.predicted_N, 3) + " N."
        : "The model found no grip in its predicted range and declined.")
  }
  if (measured) {
    const [x, y] = trial.map((t) => t.result)
    if (proposal && b && y.outcome === "intact") {
      const error = y.held_N - proposal.goal
      note += " Delivered at " + fmt(y.held_N, 3) + " N. Error " + signed(error) + " N."
    } else if (x.outcome === "intact" && y.outcome === "intact")
      note += " Measured change " + signed(y.held_N - x.held_N) + " N."
    else note += " Robot’s choice · " + outcome(x) + ". Your choice · " + outcome(y) + "."
  }
  if (measured && trial.some((t) => Math.abs(t.result.wall_mm - 1) < 0.01))
    note += " Within 0.01 mm of the dent threshold."
  text("effect", sentence + note)
}
function forkSetup() {
  const fork = option === "fork"
  $("forkControls").hidden = !fork
  if (!fork) {
    trial = pairData
    proposal = null
    return
  }
  const chosen = pairData[branchIndex()]
  trial = [chosen, { ...chosen }]
  const alt = $("branchStop")
  alt.min = live ? (broad ? 11 : 18) : 0
  alt.max = live ? (broad ? 44 : 30) : stops.length - 1
  alt.step = live ? ".001" : "1"
  $("forceForm").hidden = !(live && broad)
  if (live && broad) {
    const z = forceLimits(jawOf(chosen.plan))
    text(
      "forceRange",
      z
        ? "Predicted range " +
            fmt(Math.ceil(z[0] * 1000) / 1000, 3) +
            "–" +
            fmt(Math.floor(z[1] * 1000) / 1000, 3) +
            " N"
        : "No working range predicted",
    )
    if (borrowed && z) {
      $("forceGoal").value = z[0] < 1.5 && z[1] > 1.5 ? "1.50" : fmt((z[0] + z[1]) / 2, 3)
    }
  }
  if (borrowed || proposal) {
    const at = alternate() || pkg.constant
    alt.value = live ? at : stops.reduce((i, x, j) => (Math.abs(at - x) < Math.abs(at - stops[i]) ? j : i), 0)
  }
}
const foot = () =>
  (live ? "Local MuJoCo simulation" : "Recorded MuJoCo trajectories") +
  " · SO-101 · Mean force per finger · Damage at 1.00 mm"
let trial = null,
  active = 0,
  option = "own",
  busy = false,
  fresh = false,
  stamp = 0,
  frame = 0,
  last = 0,
  ended = true
let preview = 0,
  duration = 0,
  movement = 0,
  sawResult = false
const cards = ["A", "B"].map((letter, i) => {
  const body = $("card").content.firstElementChild.cloneNode(true)
  $("cards").append(body)
  body.id = "side" + letter
  const get = (key) => body.querySelector("." + key)
  get("letter").textContent = letter
  const viewport = get("viewport"),
    canvas = get("viewport").querySelector("canvas")
  let scene
  try {
    scene = buildScene(canvas, viewport, pkg.geo)
  } catch {
    const alt = document.createElement("canvas")
    canvas.replaceWith(alt)
    scene = planView(alt, viewport)
    document.querySelector(".views").hidden = true
  }
  return { get, scene, letter, i }
})
function modal(title, html) {
  text("modalName", title)
  $("modalContent").innerHTML = html
  if (!$("modal").open) $("modal").showModal()
  $("modal").scrollTop = 0
}
$("dismiss").onclick = () => $("modal").close()
$("modal").addEventListener("close", () => {
  if (!live && /^#(blind|range)=/.test(location.hash))
    history.replaceState(null, "", demands ? "#goals=" + demands.id : "#pair=" + (Number(active) + 1))
})
$("modal").addEventListener("click", (event) => {
  if (event.target !== $("modal")) return
  const a = $("modal").getBoundingClientRect()
  if (event.clientX < a.left || event.clientX > a.right || event.clientY < a.top || event.clientY > a.bottom)
    $("modal").close()
})
$("help").onclick = () => showInformation(modal, pkg)
$("help").setAttribute("aria-label", "How it works")
$("evidence").onclick = () => showReport(modal, pkg.report, broad)
$("evidence").disabled = !pkg.report?.n
if (pkg.report?.pending) {
  $("evidence").hidden = true
  text("subtitle", "Two unseen cartons and one test lift each. The full evaluation is running.")
}
$("inputs").onclick = () => showProbes(modal, trial, broad)
$("curve").onclick = () => showCurves(modal, trial, { ...pkg, grid: stops, live: live || !!demands }, action)
$("edit").onclick = () => editPair(modal, pairData, (requests) => load("adjust", null, requests), broad)
if (live) {
  text("mode", "Live simulation")
  $("mode").classList.add("live")
  $("fresh").hidden = false
  $("stop").step = ".01"
}
for (const [i, pair] of pkg.pairs.entries()) $("pair").add(new Option(pair.label, String(i)))
if (broad && forceCases.length) {
  $("twoLoads").hidden = false
  const opt = document.createElement("optgroup")
  opt.label = "One carton, two force targets"
  for (const t of forceCases) opt.append(new Option(t.id + " · " + t.label, "targets" + t.id))
  if (live) opt.append(new Option("New force test", "targetsfresh"))
  $("pair").append(opt)
}
if (live) {
  $("pair").add(new Option("New held-out pair", "fresh"))
  if (broad) $("pair").add(new Option("Full continuous range", "uniform"))
  $("pair").add(new Option("Choose trial numbers…", "custom"))
  if (broad && pkg.report.continuous) $("pair").add(new Option("Full range by number…", "range"))
}
const workerLink = "../assets/model.worker.js"
const evaluator = new Worker(workerLink)

let queue = Promise.resolve()
function read(packet) {
  const task = queue.then(() => infer(packet))
  queue = task.catch(() => {})
  return task
}
function infer(packet) {
  // The evaluator receives only the raw six-channel log and the pickup side.
  // Episode identifiers, hashes, positions, meshes, scores and truth never enter.
  if (Object.keys(packet).sort().join() !== "lane,ticks" || !(broad ? [0, 1] : [0]).includes(packet.lane))
    throw Error("Invalid observation fields")
  return new Promise((resolve, reject) => {
    evaluator.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.result))
    evaluator.onerror = (e) => reject(Error(e.message || "Unable to load the grip model"))
    evaluator.postMessage(packet)
  })
}
async function post() {
  throw Error("This public viewer replays archived physics.")
}
function trouble(error) {
  $("issue").hidden = false
  text("issue", error.message || "Could not load a recording")
}
function locked(flag) {
  busy = flag
  for (const el of [$("pair"), $("fresh")]) el.disabled = flag
  for (const el of [...loadButtons(), $("loadA"), $("loadB"), $("applyLoads"), $("twoLoads")])
    el.disabled = flag
  for (const el of all("[data-close]")) el.disabled = flag
  for (const el of [
    ...choices,
    $("inputs"),
    $("edit"),
    $("curve"),
    $("run"),
    $("play"),
    $("time"),
    $("stop"),
    $("branchStop"),
    $("branchCarton"),
    $("borrow"),
    $("forceGoal"),
    $("setGoal"),
  ])
    el.disabled = flag || !trial
}
function action(i) {
  if (demands) return demands.solutions[method][i][0]
  if (option === "fork" && i === 1) return alternate()
  if (option === "common") return commonValue()
  return trial[option === "swap" ? 1 - i : i].plan.closure_mrad
}
function changed() {
  if (!trial) return
  printTargets(demands, method, cards, live)
  const select = option === "common",
    fork = option === "fork"
  $("manual").hidden = !select
  $("near").hidden = !(broad && active === 0 && select)
  for (const el of all("[data-close]"))
    el.setAttribute("aria-pressed", Number(el.dataset.close) === commonValue())
  text("position", fmt(commonValue(), broad ? 3 : 2) + " mrad")
  for (const b of choices) b.setAttribute("aria-pressed", b.dataset.choice === option)
  for (const { get, i } of cards) {
    const row = trial[i],
      model = row.plan,
      u = action(i)
    const limit = model.low_mrad,
      high = model.high_mrad
    const solved = demands?.solutions[method][i]
    const guess = solved
      ? solved[1] === null
        ? null
        : { force: solved[1], wall: solved[2] }
      : u
        ? fork && i && proposal
          ? { force: proposal.predicted_N, wall: proposal.wall_mm }
          : atStop(model, u)
        : null
    get("actionLabel").textContent = demands
      ? "Jaw closure"
      : fork
        ? i
          ? "Your grip"
          : "Robot’s grip"
        : select
          ? "Shared grip"
          : option === "own"
            ? "Jaw closure"
            : i
              ? "A’s grip"
              : "B’s grip"
    get("action").innerHTML = u ? metric(u, "mrad") : "Decline"
    get("forecast").innerHTML = metric(guess?.force, "N", demands ? 3 : 2)
    get("wallForecast").textContent = guess
      ? "Predicted wall " + fmt(guess.wall, 3) + " mm"
      : u
        ? "Outside forecast range"
        : "No carry requested"
    get("wallForecast").classList.toggle("bad", guess?.wall >= 1)
    get("windowLabel").textContent =
      high > limit ? "Estimated range " + fmt(limit) + "–" + fmt(high) + " mrad" : "No overlap predicted"
    const percent = (x) => 100 * clamp(broad ? (x - 11) / 33 : (x - 17) / 15, 0, 1)
    get("rail").innerHTML =
      (high > limit
        ? '<span class="range" style="left:' +
          percent(limit) +
          "%;width:" +
          (percent(high) - percent(limit)) +
          '%"></span>'
        : "") + (u ? '<span class="mark" style="left:' + percent(u) + '%"></span>' : "")
    const mark = u
      ? high <= limit
        ? "No range"
        : u < limit
          ? "Below range"
          : u > high
            ? "Above range"
            : "Inside range"
      : "Robot declines"
    get("positionLabel").textContent = mark
    get("positionLabel").style.color = u
      ? high > limit && u >= limit && u <= high
        ? "var(--blue)"
        : "var(--rust)"
      : "var(--muted)"
  }
  forkReadout()
}
function outcomeStyle(k) {
  return k === "intact" ? "good" : k === "returned" ? "" : k === "dented" ? "bad" : "lost"
}
function resetDisplay() {
  sawResult = false
  ended = true
  if (demands) printTargets(demands, method, cards, live)
  for (const { get, i } of cards) {
    const entry = trial[i]
    entry.result = null
    get("trial").textContent =
      option === "fork"
        ? (i ? "Your grip" : "Robot’s grip") + (entry.id ? " · " + entry.id : "")
        : entry.id
          ? "Carton " + entry.id
          : active === "adjust"
            ? "Custom carton"
            : "Unseen carton"
    get("actual").textContent = "—"
    get("peak").textContent = "—"
    get("peak").classList.remove("bad")
    get("status").className = "status"
    get("status").textContent = action(i) ? "Probe read" : "Declines"
    get("telemetry").hidden = true
    get("revealed").innerHTML = entry.revealed || ""
  }
  $("run").querySelector("span").textContent = demands
    ? "Test both loads"
    : option === "fork"
      ? "Run both futures"
      : option === "own"
        ? "Run both grips"
        : option === "swap"
          ? "Run swap"
          : "Try this grip"
}
function guidance() {
  if (demands)
    text(
      "hint",
      "The two targets are external requests. Switch controllers to test different ways of reaching them.",
    )
  else if (option === "fork")
    text(
      "hint",
      proposal
        ? "Run both futures to test the request against the robot’s original choice."
        : "The left side uses the robot’s choice. " +
            (live && broad
              ? "Set a jaw position or enter a force and choose Find grip."
              : "Move the slider to test another grip on the same carton."),
    )
  else if (option === "swap")
    text("hint", "Each carton gets the other’s jaw command. Both trials resume from their own release.")
  else if (option === "common")
    text("hint", "Move the slider to test one jaw position on both cartons. The marker shows your choice.")
  else
    text(
      "hint",
      "The teal bands are the robot’s estimates. Run its choices first, then swap the two commands.",
    )
}
function select(mode) {
  if (!trial || busy) return
  pause()
  editingGoal = false
  if (mode === "fork" && option !== "fork") borrowed = true
  option = mode
  forkSetup()
  changed()
  resetDisplay()
  guidance()
  clock()
  render(movement)
}
for (const b of choices) b.onclick = () => select(b.dataset.choice)
$("branchCarton").onchange = $("borrow").onclick = () => {
  borrowed = true
  proposal = null
  select("fork")
}
$("branchStop").oninput = () => {
  borrowed = false
  proposal = null
  select("fork")
}
$("forceGoal").oninput = () => {
  editingGoal = true
}
$("forceForm").onsubmit = (e) => {
  e.preventDefault()
  solveGoal()
}
async function solveGoal() {
  if (!trial || busy || option !== "fork" || !live || !broad) return
  if (!$("forceForm").reportValidity()) return false
  const goal = $("forceGoal").valueAsNumber
  const reading = trial[0],
    u = requestAngle(jawOf(reading.plan), goal)
  pause()
  locked(true)
  $("issue").hidden = true
  try {
    const answer = await post("request-steady", { goal, packet: reading.probe.packet })
    if (
      answer.goal !== goal ||
      !Number.isFinite(answer.closure_mrad) ||
      !!u !== !!answer.closure_mrad ||
      Math.abs(u - answer.closure_mrad) > 0.001
    )
      throw Error("The two numerical readers disagree. Try a target farther from the estimated limits.")
    proposal = answer
    borrowed = false
  } catch (error) {
    trouble(error)
    return
  } finally {
    locked(false)
  }
  select("fork")
  return true
}
$("stop").oninput = () => select("common")
for (const el of all("[data-close]"))
  el.onclick = () => {
    const u = Number(el.dataset.close)
    $("stop").value = live ? u : stops.indexOf(u)
    select("common")
  }
function setTargetMode(test) {
  demands = test
  editingGoal = false
  title.textContent = test ? "One carton, two force targets" : initialTitle
  text("subtitle", test ? "Can the same joint readings guide the SO-101 to two different loads?" : initialSub)
  $("edit").hidden = true
}
async function loadGoals(n) {
  if (busy || !broad) return
  const study = forceCases.find((c) => c.id === n)
  if (!study && !(live && n === "fresh")) return
  pause()
  locked(true)
  $("issue").hidden = true
  $("pair").querySelector('[value="adjust"]')?.remove()
  $("pair").value = "targets" + n
  $("run").querySelector("span").textContent = "Reading probe…"
  text("hint", "Solving both loads from a single joint record…")
  try {
    const archive = live ? null : window.SAVED_TEST.loads[n]
    const goals = study ? study.goals : suggestedGoals()
    const probe = live
      ? await post("probe", study ? { uniform_id: n - 1 } : { uniform: true })
      : archive.probe
    const plan = await read(probe.packet)
    const solutions = live ? await post("force-pair", { packet: probe.packet, goals }) : archive.solutions
    verifyPositions(plan, goals, solutions)
    const object = {
      probe,
      plan,
      id: study?.id || null,
      recording: null,
      history: [],
      revealed: "",
      result: null,
    }
    pairData = trial = [object, { ...object }]
    option = "targets"
    active = "targets" + n
    method = "inverse"
    proposal = null
    setTargetMode({ id: n, goals, plan, solutions, archive })
    text(
      "provenance",
      foot() +
        " · " +
        (study
          ? "Full-range trial " + n + " · Example selected after scoring · Targets shown to three decimals"
          : "Fresh uniform draw · External targets drawn separately"),
    )
    forkSetup()
    changed()
    resetDisplay()
    clock()
    guidance()
    render(movement)
    history.replaceState(null, "", "#goals=" + n)
  } catch (e) {
    trial = null
    trouble(e)
  } finally {
    locked(false)
  }
}
$("twoLoads").onclick = () => (demands ? load(0) : loadGoals(forceCases[0].id))
const editedPair = () => live && demands && readGoals(demands).some((g, i) => g !== demands.goals[i])
for (const el of loadButtons())
  el.onclick = async () => {
    if (!demands || busy) return
    if (editedPair() && !(await updateGoals())) return
    pause()
    method = el.dataset.load
    changed()
    resetDisplay()
    guidance()
    clock()
    render(movement)
  }
$("pairGoals").onsubmit = (e) => {
  e.preventDefault()
  updateGoals()
}
async function updateGoals() {
  if (!demands || !trial || !live || busy) return
  if (!$("pairGoals").reportValidity()) return false
  pause()
  locked(true)
  $("issue").hidden = true
  try {
    const goals = readGoals(demands)
    const solutions = await post("force-pair", { packet: trial[0].probe.packet, goals })
    verifyPositions(demands.plan, goals, solutions)
    demands = { ...demands, goals, solutions }
    text("provenance", foot() + " · Custom loads on the same release · Outside the reported test")
    changed()
    resetDisplay()
    guidance()
    clock()
    render(movement)
    return true
  } catch (e) {
    trouble(e)
  } finally {
    locked(false)
  }
}

$("fresh").onclick = () => (demands ? loadGoals("fresh") : load(active === "uniform" ? "uniform" : "fresh"))
$("pair").onchange = () => {
  const v = $("pair").value
  if (v.startsWith("targets")) return loadGoals(v === "targetsfresh" ? "fresh" : Number(v.slice(7)))
  if (v !== "custom" && v !== "range") return load(v)
  const a = pairData[0].id || 1,
    b = pairData[1].id || 2
  $("pair").value = String(active)
  const max = v === "range" ? pkg.report.continuous.n : pkg.report.n
  modal(
    v === "range" ? "Full range by number" : "Choose two held-out trials",
    "<p>Choose two of the " +
      max.toLocaleString("en-US") +
      (v === "range" ? " independent draws across the full material range." : " held-out cartons.") +
      ' Each pickup runs in the local simulator.</p><form class="buttons" id="customForm"><label>A <input required type="number" id="aNum" min="1" max="' +
      max +
      '" value="' +
      a +
      '"></label><label>B <input required type="number" id="bNum" min="1" max="' +
      max +
      '" value="' +
      b +
      '"></label><button>Load pair</button></form>',
  )
  $("customForm").onsubmit = (e) => {
    e.preventDefault()
    const ids = [Number($("aNum").value), Number($("bNum").value)]
    $("modal").close()
    load(v, ids)
  }
}
async function load(id, ids, custom) {
  pause()
  locked(true)
  if (/^\d+$/.test(id)) id = Number(id)
  active = id
  fresh = id === "fresh" || id === "uniform"
  $("pair").querySelector('[value="adjust"]')?.remove()
  if (custom) $("pair").add(new Option("Custom materials", "adjust"))
  $("pair").value = String(id)
  $("edit").hidden = true
  $("issue").hidden = true
  $("run").querySelector("span").textContent = "Reading probes…"
  text("hint", "Reconstructing both grips from joint readings…")
  const group = pkg.pairs[Number(id)]
  const numbers = ids || group?.trials || [null, null]
  text(
    "provenance",
    foot() +
      " · " +
      (group?.selection ||
        (id === "range"
          ? "Numbered draws across the full material range"
          : id === "uniform"
            ? "Uniform draws across the whole domain, including calibration ranges"
            : fresh
              ? "New independent draws from withheld ranges"
              : custom
                ? "Custom materials outside the scored study"
                : "User-selected pair")),
  )
  try {
    const result = []
    for (let i = 0; i < 2; i++) {
      const n = numbers[i]
      if (!live && !demo[id]) demo[id] = await window.getPair(id)
      const recording = live ? null : demo[id][i]
      const request = broad
        ? id === "uniform"
          ? { uniform: true }
          : id === "range"
            ? { uniform_id: n - 1 }
            : fresh
              ? { fresh: true }
              : { steady: n - 1 }
        : fresh
          ? { fragile: true }
          : { window_id: n - 1 }
      const probe = live ? await post("probe", custom ? custom[i] : request) : recording.probe
      const plan = await read(probe.packet)
      // Use exactly the reference float for contact. The two independent
      // implementations can differ slightly even with the same observations.
      const precise = live
        ? (await post(broad ? "read-steady" : "read-window", probe.packet)).closure_mrad
        : recording.paths.own.f
      if (Math.abs(plan.closure_mrad - precise) > 0.001 || !!plan.closure_mrad !== !!precise)
        throw Error("The two sensor readers disagree.")
      plan.closure_mrad = precise
      result.push({ probe, plan, id: n, recording, history: [], revealed: "", result: null })
    }
    pairData = trial = result
    setTargetMode(null)
    option = "own"
    $("branchCarton").value = "0"
    forkSetup()
    stops = broad && !live ? trial[0].recording.stops.map((r) => r.f) : grid
    if (broad && !live) $("stop").max = String(stops.length - 1)
    $("stop").value = broad && !live ? stops.indexOf(pkg.constant) : pkg.constant
    changed()
    resetDisplay()
    clock()
    guidance()
    render(movement)
    if (live)
      history.replaceState(
        null,
        "",
        "#" +
          (id === "uniform"
            ? "uniform"
            : fresh || custom
              ? "fresh"
              : (id === "range" ? "range=" : "") + numbers.join(",")),
      )
    else if (!$("exercise") && !$("rangeTest"))
      history.replaceState(null, "", "#pair=" + (Number(active) + 1))
  } catch (e) {
    trial = null
    trouble(e)
  } finally {
    locked(false)
  }
}
function clock() {
  preview = Math.max(...trial.map((x) => x.probe.clip.t.at(-1)))
  duration = preview + Math.max(...trial.map((x) => x.result?.arm?.t.at(-1) || 0))
  movement = Math.min(preview, trial[0].probe.entry_s + 1.28)
  $("time").max = duration
}
function render(value) {
  if (!trial) return
  stamp = clamp(value, 0, duration)
  const before = stamp <= preview
  for (const { get, i, scene } of cards) {
    const row = trial[i],
      arm = row.result?.arm
    const src = before || !arm ? row.probe.clip : arm
    const t = before || !arm ? Math.min(stamp, preview) : stamp - preview
    scene.update(bodies(src, t))
    const display = !before && !!arm && t >= arm.rise_s
    get("telemetry").hidden = !display
    if (display) {
      const k = clamp(
        src.t.findIndex((v) => v >= t),
        0,
        src.t.length - 1,
      )
      const j = t >= src.t.at(-1) ? src.t.length - 1 : k
      get("instant").textContent = "Now " + fmt(src.normal[j]) + " N"
      get("wall").textContent = "Wall so far " + fmt(src.peak[j], 3) + " mm"
      get("wall").style.color = src.peak[j] >= 1 ? "#ffbb90" : "white"
    }
  }
  $("time").value = stamp
  $("time").setAttribute("aria-valuetext", fmt(stamp, 1) + " of " + fmt(duration, 1) + " seconds")
  text("seconds", fmt(stamp, 1) + " / " + fmt(duration, 1) + " s")
  const local = stamp - preview,
    arm = trial.find((x) => x.result?.arm)?.result?.arm
  const p = trial[0].probe.entry_s
  const phase = before
    ? stamp < p
      ? "Approach"
      : stamp < p + 1.23
        ? "Test squeeze"
        : stamp < p + 2.1
          ? "Test lift"
          : "Release"
    : !arm
      ? "Done"
      : local < arm.rise_s
        ? "Approach"
        : local < arm.rise_s + 1.3
          ? "Close jaws"
          : local < arm.cross_s - 0.4
            ? "Lift"
            : local < arm.cross_s + 0.45
              ? "Carry"
              : local < arm.open_s
                ? "Lower"
                : "Release"
  text("phase", stamp === duration ? (arm ? "Finished" : "Probe done") : phase)
}
function pause() {
  cancelAnimationFrame(frame)
  frame = 0
  $("play").querySelector("use").setAttribute("href", "#playIcon")
  $("play").setAttribute("aria-label", "Play")
}
function advance(t) {
  if (last) render(stamp + Math.min(0.125, (t - last) / 1000) * 1.85)
  last = t
  if (stamp >= duration) {
    pause()
    if (!ended) reveal()
  } else frame = requestAnimationFrame(advance)
}
function play() {
  if (!trial) return
  if (frame) {
    pause()
    return
  }
  if (stamp >= duration - 0.005) render(0)
  $("play").querySelector("use").setAttribute("href", "#pauseIcon")
  $("play").setAttribute("aria-label", "Pause")
  last = 0
  frame = requestAnimationFrame(advance)
}
$("play").onclick = play
$("time").oninput = () => {
  pause()
  render(Number($("time").value))
  if (stamp >= duration - 0.005 && !ended) reveal()
}
for (const button of views)
  button.onclick = () => {
    for (const b of views) b.setAttribute("aria-pressed", b === button)
    for (const { scene } of cards) scene.preset(button.dataset.view)
  }
async function checkHash(row, result) {
  if (!globalThis.crypto?.subtle) {
    if (live) throw Error("The browser cannot verify this probe.")
    return false
  }
  const bytes = new TextEncoder().encode(result.reveal)
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  if (Array.from(sum, (x) => x.toString(16).padStart(2, "0")).join("") !== row.probe.commitment)
    throw Error("The physical settings changed since the probe.")
  return true
}
function reveal() {
  if (!trial || trial.some((x) => !x.result)) return
  ended = true
  sawResult = true
  $("edit").hidden = !live || !pairData.every((row) => row.history.length)
  let ok = 0
  for (const { get, i } of cards) {
    const row = trial[i],
      r = row.result,
      p = JSON.parse(r.reveal).case
    get("status").className = "status " + outcomeStyle(r.outcome)
    get("status").textContent = outcome(r)
    get("actual").innerHTML = metric(r.held_N, "N", demands ? 3 : 2)
    get("peak").innerHTML = metric(r.wall_mm, "mm", 3)
    get("peak").classList.toggle("bad", r.wall_mm >= 1)
    row.revealed =
      "<span>Mass <b>" +
      fmt(p.grams, 1) +
      " g</b></span><span>Friction <b>" +
      fmt(p.mu, 3) +
      "</b></span><span>Wall yield <b>" +
      fmt(p.strength, 3) +
      " N</b></span>"
    get("revealed").innerHTML = row.revealed
    if (!row.history.some((v) => v.f === r.f)) row.history.push(r)
    if (r.outcome === "intact") ok++
  }
  if (demands) {
    $("edit").hidden = true
    scoreTargets(demands, trial, cards)
    text("hint", "Switch controllers to retry these two targets with the same carton and the same release.")
    $("run").querySelector("span").textContent = "Run again"
    return
  }
  if (option === "fork") {
    forkReadout(true)
    text(
      "hint",
      "Only the jaw command can change here. Try another position or switch cartons to repeat the test.",
    )
    $("run").querySelector("span").textContent = "Run again"
    return
  }
  $("edit").hidden = !live
  const borderline = trial.some((t) => Math.abs(t.result.wall_mm - 1) < 0.01)
  const count = ok === 2 ? "Both arrived intact. " : ok ? "One arrived intact. " : "Neither arrived intact. "
  const same = trial[0].result.motion === trial[1].result.motion
  const next =
    option === "own"
      ? (same ? "First motor commands matched. " : "") + "Try swapping the jaw commands."
      : option === "swap"
        ? "Only the second grip changed on each carton. Compare the force curves."
        : "This run used one jaw position. Try another or switch back to the robot’s grips."
  text("hint", count + (borderline ? "A peak is within 0.01 mm of the dent threshold. " : "") + next)
  $("run").querySelector("span").textContent = "Run again"
}
async function run() {
  if (!trial || busy) return
  if (editedPair() && !(await updateGoals())) return
  if (editingGoal && !(await solveGoal())) return
  pause()
  locked(true)
  $("issue").hidden = true
  resetDisplay()
  $("run").querySelector("span").textContent = live ? "Simulating…" : "Loading…"
  text(
    "hint",
    live
      ? "Running the two picks from the original release states…"
      : "Checking the recorded jaw trajectories…",
  )
  try {
    const responses = []
    for (let i = 0; i < 2; i++) {
      const row = trial[i],
        u = action(i)
      const replay = row.recording
      const path = option === "fork" ? (i === 0 ? "own" : borrowed ? "swap" : "scan") : option
      const r = live
        ? await post("grip", { token: row.probe.token, closure: u })
        : demands
          ? demands.archive.recordings[demands.archive.indices[method][i]]
          : path === "common" || path === "scan"
            ? replay.stops[stops.indexOf(u)]
            : replay.paths[path]
      if (!r || Math.abs(r.f - u) > 0.001 || r.units !== "mrad")
        throw Error("This replay has no matching command.")
      row.verified = await checkHash(row, r)
      responses.push(r)
    }
    if (
      (option === "fork" || demands) &&
      (responses[0].reveal !== responses[1].reveal || responses[0].motion !== responses[1].motion)
    )
      throw Error("The two grasps did not start from the same probe.")
    for (const { get, i } of cards) {
      trial[i].result = responses[i]
      get("status").textContent = responses[i].f ? "Picking up" : "Declined"
    }
    clock()
    ended = false
    const crossing = trial.find((x) => x.result.arm)?.result.arm?.cross_s
    if (slow.matches || !crossing) {
      render(crossing ? preview + crossing : duration)
      reveal()
    } else {
      text("hint", "Watch the wall travel. A dent counts as a failure even if the arm delivers the carton.")
      render(Math.max(0, preview - 0.26))
      play()
    }
  } catch (e) {
    trouble(e)
  } finally {
    if (!sawResult) $("run").querySelector("span").textContent = "Run again"
    locked(false)
  }
}
$("run").onclick = run
// Shareable trial links should work when pasted into an already open tab too.
window.addEventListener("hashchange", () => location.reload())
const numbered = location.hash.match(/^#([1-9]\d{0,3}),([1-9]\d{0,3})$/)
const idx = Number(location.hash.match(/^#pair=(\d+)$/)?.[1]) - 1
const blindId = Number(location.hash.match(/^#blind=(\d+)$/)?.[1]) - 1
const full = location.hash.match(/^#range=([1-9]\d{0,3})(?:,([1-9]\d{0,3}))?$/)
const loads = location.hash.match(/^#goals=([1-9]\d{0,3}|fresh)$/)?.[1]
if (!live && window.SAVED_TEST) {
  const exercise = startTest(window.SAVED_TEST, grid, modal, read)
  $("blind").hidden = false
  $("blind").onclick = () => exercise()
  if (Number.isInteger(blindId)) exercise(blindId)
  else if (broad && full && window.SAVED_TEST.full) exercise(Number(full[1]) - 1, true)
}
if (broad && loads && (forceCases.some((c) => c.id === Number(loads)) || (live && loads === "fresh")))
  loadGoals(loads === "fresh" ? "fresh" : Number(loads))
else if (live && broad && location.hash === "#uniform") load("uniform")
else if (
  live &&
  broad &&
  full &&
  Number(full[1]) <= pkg.report.continuous?.n &&
  Number(full[2] || 1) <= pkg.report.continuous.n
) {
  const i = Number(full[1])
  load("range", [i, Number(full[2] || (i % pkg.report.continuous.n) + 1)])
} else if (live && location.hash === "#fresh") load("fresh")
else if (live && numbered && numbered.slice(1).every((q) => Number(q) <= pkg.report.n)) {
  const ids = numbered.slice(1).map(Number)
  const sample = pkg.pairs.findIndex((p) => p.trials.join() === ids.join())
  if (sample < 0) load("custom", ids)
  else load(sample)
} else load(pkg.pairs[idx] ? idx : 0)
