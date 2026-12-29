// Run the actual three live arms with and without the motor slip response.
// At each warning, replay the previous grip from the identical physical state.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { gunzipSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import load from "@mujoco/mujoco"
import { Experiment } from "./adapt-engine.mjs"
import { challenge, play } from "./adapt-script.mjs"
import { Motor, motorPlan } from "./motor-engine.mjs"
import { motorModels, motorPolicy } from "./motor-policy.mjs"
import { slipRisk, dentRisk } from "./grip-model.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const output = root + "runs/motor/"
mkdirSync(output, { recursive: true })
const get = (name) => JSON.parse(gunzipSync(readFileSync(root + "docs/assets/" + name + ".pack")))
const weights = get("motor"),
  plan = motorPlan(get("motor-scene"), weights),
  model = motorModels(weights)
assert.deepEqual(Object.keys(weights).sort(), ["empty", "observer", "response", "settings", "validation"])
assert.deepEqual(Object.keys(weights.settings).sort(), [
  "actions",
  "cycle",
  "initial",
  "max_slew",
  "stop_count",
])
const source = readFileSync(new URL("./motor-policy.mjs", import.meta.url), "utf8")
assert.deepEqual(
  [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]),
  ["./grip-model.mjs"],
)
assert(
  !/\.marker|\.gap|\.qpos|\.qvel|\.actuator_force|\.physical|\.strength|\.wall\b(?!,)|\.k\b|\.pinch|\.contact|\.lost/.test(
    source,
  ),
)
assert(!("tracker_mm" in plan.settings))
assert.deepEqual(Object.keys(model).sort(), ["empty", "observer", "response", "settings"])
assert.deepEqual(Object.keys(model.settings).sort(), ["actions", "initial"])
let disableSlip = false
const t = new Experiment(await load(), get("station"), get("sleeve"), plan, null, {
  Arm: Motor,
  saveDecisions: true,
  policy: () => motorPolicy(model, { disableSlip }),
})
const round = (n) => +n.toFixed(5)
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
function rollout(disabled) {
  disableSlip = disabled
  t.reset()
  const events = challenge.slice(),
    trace = [],
    estimates = [],
    readings = []
  let goal = plan.settings.initial
  while (!t.done) {
    play(t, events)
    const r = t.tick(),
      k = r.k
    const { position, target, current, request } = r.reading
    assert.deepEqual(Object.keys(r.reading).sort(), ["current", "position", "request", "target"])
    assert.equal(r.requests[1], goal)
    for (const a of t.arms) {
      assert(!("marker" in a.row))
      for (const u of a.data.ctrl)
        assert(Math.abs((u * 2048) / Math.PI - Math.round((u * 2048) / Math.PI)) < 1e-8)
    }
    for (const [array, n] of [
      [position, 6],
      [target, 6],
      [current, 2],
    ]) {
      assert(array.length === n && array.every(Number.isSafeInteger))
    }
    assert(request >= 0.8 && request <= 3.4)
    if (k < 0) assert.deepEqual(r.arms[0], r.arms[1])
    else if (r.finish < 0) readings.push(r.reading)
    if (r.update) {
      const d = r.decision
      assert.equal(k, d.k)
      assert.equal(d.curve.length, 27)
      if (d.low !== null)
        assert(!slipRisk(d.choice) && !dentRisk(d.choice) && d.goal >= d.low && d.goal <= d.high)
      estimates.push(d)
      goal = d.goal
    }
    trace.push({
      k,
      finish: r.finish,
      physical: r.physical,
      requests: r.requests,
      reading: r.reading,
      measured: r.arms.map((a) => [a.command, a.gap, a.pinch, a.wall, a.bottom, a.y, a.stepPeak]),
    })
  }
  assert(!events.length)
  const results = t.arms.map(summary)
  // Cold replay in another process with no connection to the worker or
  // world state. Compare every prediction as well as every chosen force.
  const log = { disableSlip, initialJaw: trace[-1 - plan.settings.start].reading.position[5], readings }
  const out = spawnSync(process.execPath, [root + "web/replay-motors.mjs"], {
    input: JSON.stringify(log),
    encoding: "utf8",
    maxBuffer: 8 << 20,
  })
  assert.equal(out.status, 0, out.stderr)
  const replay = JSON.parse(out.stdout)
  const core = estimates.map(({ alternatives, ...d }) => d)
  assert.deepEqual(replay, core)
  if (!disabled) {
    for (const [field, pattern] of [
      ["positionHint", "Unexpected motor log fields"],
      ["target", "Wrong jaw command"],
      ["request", "Wrong force request"],
    ]) {
      const altered = structuredClone(log)
      if (field === "target") altered.readings[60].target[5]++
      else altered.readings[60][field] = 7
      const bad = spawnSync(process.execPath, [root + "web/replay-motors.mjs"], {
        input: JSON.stringify(altered),
        encoding: "utf8",
      })
      assert.notEqual(bad.status, 0)
      assert(bad.stderr.includes(pattern))
    }
  }
  const name = disabled ? "disabled" : "trace"
  writeFileSync(output + name + "-motors.json", JSON.stringify(log))
  const alarm = estimates.find((d) => d.slipping)
  assert(alarm)
  const grip = (k) => trace[k - plan.settings.start].measured[1][1]
  const atRisk = estimates.filter((d) => d.low !== null && t.saved.has(d.k))
  const soft = atRisk.reduce((s, d) => (s.high <= d.high ? s : d))
  const slippery = atRisk.reduce((s, d) => (s.low >= d.low ? s : d))
  const requests = trace[alarm.k - plan.settings.start].requests
  const prior = requests[1]
  const sample = (d) => ({
    k: d.k,
    estimate: [d.grams, d.mu, d.limit],
    low: d.low,
    high: d.high,
    goal: d.goal,
    score: d.score,
  })
  const pulse = (k) => {
    const i = k - plan.settings.start
    return {
      k,
      jaw_count: trace[i].reading.position[5],
      closing_mA: trace.slice(i - 4, i + 1).reduce((sum, r) => sum + 2 * r.reading.current[1], 0),
      elbow_mA: trace.slice(i - 9, i + 1).reduce((sum, r) => sum + r.reading.current[0], 0),
      score: estimates.find((d) => d.k === k).score,
    }
  }
  const signal = {
    readings: [pulse(alarm.k - 40), pulse(alarm.k)],
    onset: trace.find((r) => r.k >= 10 && grip(r.k) - grip(r.k - 10) > 0.25)?.k,
    first_decision_after_onset: estimates.find((d) => grip(d.k) - grip(d.k - 10) > 0.25)?.k,
    first: sample(alarm),
    slip_since_change_mm: grip(alarm.k) - grip(challenge[2].k - 1),
    slip_last_100_ms: grip(alarm.k) - grip(alarm.k - 10),
    prior,
    response_tick: trace.find((r) => r.k > alarm.k && r.requests[1] !== prior)?.k ?? null,
    final: sample(estimates.at(-1)),
  }
  const comparisons = []
  if (!disabled) {
    const held = t.arms[1].snapshotState()
    for (const [k, f] of [
      [soft.k, 1.4],
      [slippery.k, 1.4],
      [alarm.k, prior],
    ]) {
      const test = t.compare(k, f)
      comparisons.push(test)
      assert.deepEqual(test, t.compare(k, f))
    }
    const { clips, ...replay } = t.compare(alarm.k, prior, true)
    assert.deepEqual(replay, comparisons[2])
    assert.deepEqual(clips[0][0], clips[1][0])
    for (const [i, clip] of clips.entries()) {
      assert.equal(clip.length, 121)
      assert.equal(clip.at(-1).held, replay.trials[i].actual.held)
      assert.equal(clip.at(-1).slip, replay.trials[i].actual.slip)
    }
    assert.deepEqual(t.arms[1].snapshotState(), held)
    assert(soft.high < slippery.low)
    assert(t.arms[1].worst < 1e-8)
    assert(comparisons[0].trials[2].actual.set > 0.5)
    assert.equal(comparisons[1].trials[0].actual.held, false)
    for (const test of comparisons) assert(test.trials[1].actual.held && test.trials[1].actual.set < 1e-8)
  }
  writeFileSync(
    output + name + ".json",
    JSON.stringify({ protocol: "motor-v1", disableSlip, trace, estimates, results, comparisons }),
  )
  const report = {
    results,
    decisions: estimates.length,
    replayed: replay.length,
    jaw_commands: readings.length,
    signal,
    bands: [sample(soft), sample(slippery)],
    comparisons,
  }
  console.log(name, JSON.stringify({ ...report, comparisons: undefined }))
  return { trace, report }
}
const on = rollout(false),
  off = rollout(true)
assert.deepEqual(
  on.report.results.map((v) => v.outcome),
  ["Dropped", "Delivered", "Crushed"],
)
assert.deepEqual(
  off.report.results.map((v) => v.outcome),
  ["Dropped", "Dropped", "Crushed"],
)
const alarm = on.report.signal.first.k
assert.equal(alarm, off.report.signal.first.k)
assert.equal(on.report.signal.response_tick, alarm + 1)
assert(on.report.signal.slip_last_100_ms > 0.25)
assert(off.report.results[1].loss_tick > alarm)
const n = alarm - plan.settings.start + 1
assert.deepEqual(on.trace.slice(0, n), off.trace.slice(0, n))
assert.notEqual(on.trace[n].requests[1], off.trace[n].requests[1])
for (const k of [0, 2])
  assert.deepEqual(
    on.trace.map((x) => x.measured[k]),
    off.trace.map((x) => x.measured[k]),
  )
t.dispose()

// Compare the inference code on the same recorded inputs. The delayed
// observer is allowed to see current n only on tick n+1. The entire
// resulting forecast must match, even though its arrival is later.
const fresh = motorPolicy(model)
const aligned = motorPolicy(model, { alignCurrent: true })
let prior = null
for (const row of on.trace) {
  if (row.k < 0 || row.finish >= 0) continue
  const { reading } = row
  aligned.observe({ ...reading, current: prior?.current ?? [0, 0] })
  assert.deepEqual(aligned.decision, fresh.decision)
  assert.equal(aligned.goal, fresh.goal)
  fresh.observe(reading)
  prior = reading
}
const doc = {
  events: challenge,
  full: on.report,
  disabled: off.report,
  identical_ticks: n,
  unloaded: plan.empty.validation,
  detection: plan.observer.full.calibration_check,
  encoders: plan.observer.encoder.calibration_check,
  world: plan.validation,
}
writeFileSync(
  output + "summary.json",
  JSON.stringify(doc, (k, v) => (typeof v === "number" ? round(v) : v), 2) + "\n",
)
