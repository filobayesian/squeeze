// Run the actual website policy against the compiled MuJoCo dynamics.
// The optional trace gives the native replayer every intervention and request.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import load from "@mujoco/mujoco"
import { Experiment, Grip, start, valid, nextConditions } from "./adapt-engine.mjs"
import { adaptivePolicy, dentRisk, slipRisk } from "./adapt-policy.mjs"
import { challenge, play } from "./adapt-script.mjs"

const get = (name) =>
  JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
const [station, sleeve, plan, elbow] = [get("station"), get("sleeve"), get("adapt"), get("lift").elbow]
const c = plan.settings,
  mj = await load(),
  pack = [mj, station, sleeve, plan]
const base = fileURLToPath(new URL("../runs/adapt/", import.meta.url))
const round = (x) => +x.toFixed(5)
const summary = (a) => ({
  outcome: a.outcome(),
  loss_tick: a.firstLoss,
  dent_tick: a.firstDent,
  crush_tick: a.firstCrush,
  peak_N: round(a.peak),
  min_room_N: round(a.minRoom),
  permanent_mm: round(a.worst),
  landing_y_mm: round(a.row.y),
})
const source = readFileSync(new URL("adapt-policy.mjs", import.meta.url), "utf8")
assert.deepEqual(
  [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]),
  ["./lift-policy.mjs", "./grip-model.mjs"],
)
const t = new Experiment(...pack, elbow, { saveDecisions: true })
for (const x of [[100, 0.22, 1], [190, 0.44, 2], [80, 1, 2], null, {}, [], [NaN, 0.7, 1.9]]) {
  assert(!valid(x, c))
  assert.throws(() => t.setConditions(x))
}
assert.throws(() => t.place())
assert.throws(() => t.reset(3.41))
assert.throws(() => t.compare(0, 2.1))
t.reset()
const events = challenge.slice(),
  trace = [],
  replay = process.argv.includes("--trace")
let d = null,
  n = 0,
  allGood = true
const samples = []
while (!t.done) {
  play(t, events)
  const r = t.tick(),
    k = r.k
  assert.deepEqual(Object.keys(r.reading).sort(), ["jaw", "marker", "motor", "packet", "request", "speed"])
  assert.equal(r.reading.packet.length, 10)
  assert.equal(r.requests[1], d?.goal ?? c.initial)
  if (k < 0) assert.deepEqual(r.arms[0], r.arms[1])
  if (k >= 0) {
    assert.equal(r.requests[0], 1.4)
    assert.equal(r.requests[2], 3.2)
  }
  for (const a of r.arms) assert(Number.isFinite(a.gap + a.motor + a.jaw + a.pinch + a.wall))
  if (r.update) {
    n++
    d = r.decision
    assert.equal(d.k, k)
    assert.equal(d.curve.length, 27)
    if (d.low !== null)
      assert(d.goal >= d.low && d.goal <= d.high && !dentRisk(d.choice) && !slipRisk(d.choice))
    if ([107, 803, 2021, 2405].includes(k)) {
      samples.push({
        k,
        physical: r.physical,
        estimate: [d.grams, d.mu, d.limit].map(round),
        range: [d.low, d.high],
        choice: d.goal,
      })
    }
  }
  if (replay)
    trace.push({
      k,
      finish: r.finish,
      physical: r.physical,
      requests: r.requests,
      measured: r.arms.map((a) => [a.command, a.gap, a.pinch, a.wall, a.bottom, a.y, a.stepPeak]),
    })
  if (r.finish < 0 && r.arms[1].wall > 1e-8) allGood = false
}
assert(allGood)
assert(!events.length)
assert.deepEqual(t.last.results, ["Dropped", "Delivered", "Crushed"])
assert.throws(() => t.tick())
assert.throws(() => t.setConditions(start))
assert(t.arms[1].minRoom > 0)
const results = t.arms.map(summary)
console.log("Challenge", t.last.results, n, "decisions")
const saved = t.arms[1].snapshotState()
const comparisons = samples.map(({ k }) => t.compare(k, 1.4))
assert.deepEqual(t.arms[1].snapshotState(), saved)
assert.deepEqual(t.compare(803, 1.4), comparisons[1])
assert(comparisons[1].trials[2].actual.set > 0.5)
assert(!comparisons.at(-1).trials[0].actual.held)
for (const trial of comparisons) {
  const target = trial.trials[1]
  assert(target.actual.held && target.actual.set < 1e-7 && target.actual.slip <= 1.8)
}
if (replay) {
  mkdirSync(base, { recursive: true })
  writeFileSync(base + "trace.json", JSON.stringify({ trace, comparisons, results }))
}
t.dispose()

// Sensor controls. Measurements from an unchanging carton are substituted
// at identical ticks. The physical changes still reach the real plant.
const a = new Grip(...pack),
  clean = []
function rollout(schedule, mask = "") {
  const policy = adaptivePolicy(plan, elbow)
  const queue = schedule.slice()
  let target = start,
    p = start
  const stop = queue.at(-1).k
  a.restart()
  let min = Infinity,
    max = 0
  for (let k = c.start; k < stop + a.carry.length - c.split + c.fade; k++) {
    if (queue[0]?.k === k && queue[0].target) target = queue.shift().target
    p = nextConditions(p, target, c)
    const reading = a.drive(k, policy.goal, p, Math.max(-1, k - stop))
    if (k >= 0 && k < stop) {
      if (mask === "record") clean.push(reading)
      if (mask === "static") Object.assign(reading, clean[k])
      if (mask === "marker") reading.marker = clean[k].marker
      if (mask === "elbow") reading.packet = clean[k].packet
      if (mask === "jaw") for (const key of ["jaw", "speed", "motor", "request"]) reading[key] = clean[k][key]
      policy.observe(reading)
      min = Math.min(min, policy.goal)
      max = Math.max(max, policy.goal)
    }
  }
  return { ...summary(a), min_N: min, max_N: max }
}
const place = (k) => ({ k, place: true })
const at = (k, g, m, b) => ({ k, target: [g, m, b] })
const unchanged = rollout([place(challenge.at(-1).k)], "record")
assert.equal(unchanged.outcome, "Delivered")
const changes = [
  ["soft only", [at(110, 100, 0.7, 1.5), place(1150)]],
  ["friction only", [at(110, 100, 0.22, 4), place(560)]],
  ["mass only", [at(110, 180, 0.7, 4), place(710)]],
  ["friction first", [at(110, 100, 0.24, 4), at(475, 100, 0.7, 4), at(720, 100, 0.7, 1.5), place(1310)]],
  ["unload and refill", [at(110, 180, 0.7, 4), at(400, 80, 0.7, 4), at(845, 158, 0.7, 4), place(1230)]],
  [
    "staggered",
    [
      at(195, 88, 0.7, 4),
      at(362, 88, 0.7, 1.55),
      at(852, 88, 0.7, 4),
      at(1180, 104, 0.7, 4),
      at(1411, 104, 0.24, 4),
      place(1890),
    ],
  ],
  ["outside grip range", [at(110, 180, 0.22, 1.5), place(800)]],
]
const tests = {}
for (const [name, events] of changes) {
  const result = rollout(events)
  console.log(name, result.outcome, result.permanent_mm)
  tests[name] = { events, result }
}
const ablations = {}
for (const [name, which, events] of [
  ["unchanged readings", "static", challenge],
  ["no marker drift", "marker", challenge],
  ["unchanged gripper", "jaw", changes[0][1]],
  ["unchanged elbow", "elbow", changes[2][1]],
]) {
  const result = rollout(events, which)
  ablations[name] = { events, result }
  console.log(name, result.outcome, result.permanent_mm)
}
a.dispose()
if (process.argv.includes("--write")) {
  const doc = {
    challenge,
    results,
    samples,
    decisions: n,
    comparisons,
    unchanged,
    tests,
    ablations,
    world_model: plan.validation,
  }
  writeFileSync(
    new URL("../benchmark/results/adapt.json", import.meta.url),
    JSON.stringify(doc, (k, v) => (typeof v === "number" ? round(v) : v), 2) + "\n",
  )
}
for (const [name] of changes.slice(0, -1)) assert.equal(tests[name].result.outcome, "Delivered", name)
assert.notEqual(tests["outside grip range"].result.outcome, "Delivered")
for (const name of ["unchanged readings", "no marker drift", "unchanged gripper"])
  assert.notEqual(ablations[name].result.outcome, "Delivered", name)
