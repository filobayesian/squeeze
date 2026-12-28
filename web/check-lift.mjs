// Run the actual website controller in MuJoCo/WASM. --sweep repeats all
// 101 slider stops. Every run starts with the same undamaged, airborne state.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { gunzipSync } from "node:zlib"
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads"
import load from "@mujoco/mujoco"
import { MassExperiment } from "./lift-engine.mjs"
import { feedback, interpolate } from "./lift-policy.mjs"

const asset = (name) => readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))
const get = (name) => JSON.parse(gunzipSync(asset(name)))
const round = (x) => Number(x.toFixed(5))
const mean = (values) => values.reduce((a, b) => a + b) / values.length
const controls = [
  [
    [80, 180],
    [340, 100],
  ],
  [
    [80, 180],
    [290, 80],
    [491, 180],
  ],
  [
    [120, 80],
    [190, 180],
  ],
  [
    [80, 80],
    [180, 180],
    [400, 80],
  ],
  [[490, 180]],
  [
    [80, 180],
    [790, 179],
  ],
  [
    [80, 80],
    [150, 180],
    [350, 80],
    [700, 180],
  ],
  [
    [250, 170],
    [410, 110],
    [590, 145],
  ],
  [
    [80, 140],
    [170, 100],
    [320, 180],
  ],
  [
    [80, 145],
    [310, 180],
  ],
  [
    [80, 80],
    [400, 180],
    [610, 160],
  ],
  [
    [130, 105],
    [250, 92],
    [350, 125],
    [600, 160],
    [675, 140],
  ],
]
// First reverse the full range in both directions. Then mix fast and slow
// reversals, including changes while a previous fill is still underway.
const stressSeed = 932586
function stressSchedules() {
  let seed = stressSeed
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  return Array.from({ length: 120 }, (_, i) => {
    const seq = [[80, i < 30 ? 80 : i < 60 ? 180 : 80 + Math.floor(random() * 101)]]
    const count = i < 60 ? 2 : 2 + Math.floor(random() * 8)
    for (let j = 1; j < count; j++) {
      const t = seq.at(-1)[0] + 1 + Math.floor(350 * random())
      let val =
        i < 30 ? 180 : i < 60 ? 80 : j === count - 1 && i % 2 === 0 ? 180 : 80 + Math.floor(101 * random())
      if (val === seq.at(-1)[1]) val = val === 180 ? 80 : 180
      seq.push([t, val])
    }
    return seq
  })
}
async function init() {
  const engine = new MassExperiment(await load(), get("station"), get("sleeve"), get("lift"), {
    saveDecisions: isMainThread,
  })
  // A mass edit must leave positions, velocities, time and set untouched.
  const a = engine.arms[1],
    before = a.snapshotState(),
    rest = a.model.flexedge_length0.slice()
  a.setMass(180)
  assert.deepEqual(a.snapshotState(), before)
  assert.deepEqual(a.model.flexedge_length0, rest)
  const sum = Array.from(a.model.flex_vertbodyid).reduce((s, n) => s + a.model.body_mass[n], 0)
  assert(Math.abs(sum - 0.18) < 1e-12)
  a.setMass(100)
  assert.deepEqual(a.snapshotState(), before)
  return engine
}

function run(engine, events, { record = false, motors = null } = {}) {
  engine.reset()
  const send = new Map(events)
  const end = Math.max(500, events.at(-1)[0] + 360)
  const log = [],
    packets = []
  // Negative control. Pass the original no-change joint observations to
  // the decision model but still load the physical objects to 180 g.
  if (motors) {
    const reader = feedback(engine.plan)
    const observe = reader.observe.bind(reader)
    reader.observe = () => observe(motors[engine.k])
    engine.controller = reader
  }
  let changed = null,
    reacted = null,
    fell = null
  while (!engine.done) {
    const k = engine.k
    if (send.has(k)) engine.setWeight(send.get(k))
    if (k === end) engine.place()
    const row = engine.tick()
    const [left, right] = row.arms
    assert(Math.abs(row.grams - (log.at(-1)?.grams ?? 100)) <= engine.c.rate + 1e-8)
    if (k >= 0 && row.finish < 0) packets[k] = { packet: row.packet, jaw: right.jaw }
    if (row.grams !== 100) changed ??= k
    if (row.fixed !== right.goal) reacted ??= k
    if (left.lost) fell ??= k
    if (reacted === null) assert.deepEqual(left, right)
    assert.equal(left.goal, engine.c.initial)
    assert(left.peak >= left.pinch && right.peak >= right.pinch)
    log.push(row)
  }
  const done = log.at(-1)
  if (!motors) {
    assert.equal(done.results[1], "Delivered", JSON.stringify(events))
    assert(done.arms[1].peak < engine.c.yield_N)
    assert(done.arms[1].wall < 1e-7)
  } else {
    assert.equal(reacted, null)
    assert.deepEqual(done.results, ["Dropped", "Dropped"])
  }
  const flight = log.filter((r) => r.finish < 0).slice(-40)
  const grip = flight.at(-1).decision
  const info = {
    schedule: events,
    result: done.results,
    firstChange: changed,
    firstCorrection: reacted,
    fixedLost: fell,
    finalGrip_mrad: round(grip.goal),
    meanGrip_N: round(mean(flight.map((r) => r.arms[1].pinch))),
    peak_N: done.arms.map((a) => round(a.peak)),
    maxSet_mm: done.arms.map((a) => round(a.wall)),
    elbowLoad_mNm: round(mean(flight.map((r) => r.signal.load))),
    minClearance_mm: round(engine.arms[1].clearance),
  }
  if (record) {
    info.snapshot = log
      .filter((r) => r.finish < 0 && [79, 149, 199, 249, 299, 499].includes(r.k))
      .map((r) => ({
        k: r.k,
        grams: round(r.grams),
        elbowLoad: round(r.signal.load),
        pinch: r.arms.map((a) => round(a.pinch)),
        goal: round(r.decision.goal),
        originalForecast: interpolate(r.decision.curve, r.fixed).slice(1).map(round),
        chosenForecast: interpolate(r.decision.curve, r.decision.goal).slice(1).map(round),
      }))
  }
  return { info, packets, log }
}

// Additional checks never feed a known mass into the deployed controller.
// Use the adaptive heavy-load setpoint as a deliberately strong fixed baseline.
function otherControls(sim, grams, shock = false) {
  sim.reset()
  const rate = sim.c.rate
  if (shock) sim.c.rate = 80
  let sum = 0,
    count = 0
  while (!sim.done) {
    if (sim.k === 80) {
      sim.setWeight(grams)
      if (!shock) sim.controller = { goal: 13.55, observe() {} }
    }
    if (sim.k === 500) sim.place()
    const { arms, k } = sim.tick()
    if (k >= 460 && k < 500) {
      sum += arms[1].pinch
      count++
    }
  }
  sim.c.rate = rate
  const arm = sim.last.arms[1]
  return {
    grams,
    result: sim.last.results[1],
    meanGrip_N: round(sum / count),
    peak_N: round(arm.peak),
    maxSet_mm: round(arm.wall),
  }
}
if (!isMainThread) {
  const sim = await init()
  try {
    for (const [index, events] of workerData) {
      const info = typeof events === "number" ? otherControls(sim, events) : run(sim, events).info
      parentPort.postMessage([index, info])
    }
  } finally {
    sim.dispose()
  }
} else {
  const args = process.argv.slice(2)
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
  const sim = await init()
  const regular = run(sim, [[80, 100]])
  const loaded = run(sim, [[80, 180]], { record: true })
  const before = sim.arms.map((a) => [a.snapshotState(), a.model.flexedge_length0.slice()])
  const interventions = [79, 199, 249, 499].map((k) => sim.compare(k, 9))
  const [original, chosen, tight] = interventions.at(-1).trials
  assert(!original.held && original.slip_mm > 40)
  assert(chosen.held && chosen.slip_mm < 0.16 && chosen.peak_N < 4 && chosen.wall_mm < 1e-6)
  assert(tight.held && tight.peak_N > 4 && tight.wall_mm > 0.01)
  assert.deepEqual(sim.compare(499, 9), interventions.at(-1))
  assert.deepEqual(interventions[0].trials[0], interventions[0].trials[1])
  assert.deepEqual(
    sim.arms.map((a) => [a.snapshotState(), a.model.flexedge_length0.slice()]),
    before,
  )
  assert.throws(() => sim.compare(499, Infinity))
  const restored = run(sim, [[80, 180]], { motors: regular.packets })
  assert.throws(() => sim.compare(1500, 12))
  assert.deepEqual(regular.info.result, ["Delivered", "Delivered"])
  assert.deepEqual(loaded.info.result, ["Dropped", "Delivered"])
  assert.equal(regular.info.firstCorrection, null)
  const a = loaded.info
  assert(a.firstChange < a.firstCorrection && a.firstCorrection < a.fixedLost)
  assert(a.meanGrip_N > regular.info.meanGrip_N + 1)
  assert(a.elbowLoad_mNm > regular.info.elbowLoad_mNm + 90)
  console.log(
    "Unchanged, loaded and masked motor histories:",
    regular.info.result,
    a.result,
    restored.info.result,
  )
  console.log(
    "First mass update, motor response and fixed drop ticks",
    a.firstChange,
    a.firstCorrection,
    a.fixedLost,
  )
  if (value("--trace"))
    writeFileSync(
      value("--trace"),
      JSON.stringify({
        interventions,
        frames: loaded.log.map((r) => {
          const { decision, ...rest } = r
          return rest
        }),
      }),
    )
  if (value("--branches")) {
    const report = {
      order: ["original", "chosen", "user"],
      duration_s: 1.4,
      forecastFields: ["target_mrad", "slip_mm", "wall_mm", "peak_N", "meanEnd_N", "lostFraction"],
      checks: interventions.map(({ k, grams, trials }) => {
        const { curve } = loaded.log.find((r) => r.k === k).decision
        return {
          k,
          grams: round(grams),
          forecasts: trials.map((t) => interpolate(curve, t.target_mrad).map(round)),
          trials,
        }
      }),
    }
    writeFileSync(value("--branches"), JSON.stringify(report, null, 2) + "\n")
  }
  if (!args.includes("--sweep")) {
    const release = run(sim, controls[0])
    assert(release.info.meanGrip_N < 2.2)
    assert.equal(release.info.finalGrip_mrad, 17)
    console.log("Loaded, then unloaded", release.info.result, release.info.meanGrip_N, "N")
  }
  const extra = args.includes("--firm"),
    stress = args.includes("--stress")
  if ([extra, stress, args.includes("--sweep")].filter(Boolean).length > 1)
    throw Error("Run one of --firm, --stress and --sweep at a time")
  const shock = extra ? otherControls(sim, 180, true) : null
  sim.dispose()
  if (args.includes("--sweep") || extra || stress) {
    const jobs = Number(value("--jobs") || 4)
    if (!Number.isInteger(jobs) || jobs < 1 || jobs > 12) throw Error("Use 1–12 workers")
    const tasks = stress
      ? stressSchedules()
      : extra
        ? Array.from({ length: 101 }, (_, i) => 80 + i)
        : [...Array.from({ length: 101 }, (_, i) => [[80, 80 + i]]), ...controls]
    const results = []
    let count = 0
    await Promise.all(
      Array.from(
        { length: jobs },
        (_, i) =>
          new Promise((resolve, reject) => {
            const queue = tasks.map((v, j) => [j, v]).filter(([j]) => j % jobs === i)
            const worker = new Worker(new URL(import.meta.url), { workerData: queue })
            worker.on("message", ([j, info]) => {
              results[j] = info
              if (++count % 10 === 0) console.log(count, "of", tasks.length)
            })
            worker.on("error", reject)
            worker.on("exit", (code) => (code === 0 ? resolve() : reject(Error("Trial worker failed"))))
          }),
      ),
    )
    assert.equal(count, tasks.length)
    if (stress) {
      const report = {
        seed: stressSeed,
        model_sha256: createHash("sha256").update(asset("lift")).digest("hex"),
        adaptive: results.filter((x) => x.result[1] === "Delivered").length,
        max_N: Math.max(...results.map((x) => x.peak_N[1])),
        runs: results.map((r) => ({
          schedule: r.schedule,
          result: r.result[1],
          peak_N: r.peak_N[1],
          maxSet_mm: r.maxSet_mm[1],
        })),
      }
      console.log("Stress schedules", report.adaptive, "of", count, "peak", report.max_N)
      if (value("--out")) writeFileSync(value("--out"), JSON.stringify(report, null, 2) + "\n")
    } else if (extra) {
      const report = {
        goal_mrad: 13.55,
        selectedUsing: "The previous 180 g adaptive result",
        delivered: results.filter((x) => x.result === "Delivered").length,
        shock: {
          note: "Additional off-interface test, 100 g to 180 g in one tick on the adaptive arm",
          ...shock,
        },
        targets: results,
      }
      console.log("Firm fixed comparison", report.delivered, "of", count, "one-tick stress check", shock)
      if (value("--out")) writeFileSync(value("--out"), JSON.stringify(report, null, 2) + "\n")
    } else {
      const single = results.slice(0, 101)
      const fixed = single.filter((r) => r.result[0] === "Delivered").length
      const adaptive = single.filter((r) => r.result[1] === "Delivered").length
      const report = {
        scope:
          "One 4 N simulated carton, friction 0.70. Every run begins at 100 g. Additional schedules are separate.",
        model_sha256: createHash("sha256").update(asset("lift")).digest("hex"),
        tick_s: 0.01,
        firstTick: -325,
        changeTick: 80,
        transferTick: 500,
        order: ["fixed", "adaptive"],
        scheduleFields: ["tick", "target_g"],
        forecastFields: ["slip_mm", "set_mm", "peak_N", "meanEnd_N", "lostFraction"],
        fixed,
        adaptive,
        example: loaded.info,
        masked: restored.info,
        targets: single,
        changes: results.slice(101),
      }
      console.log("Delivered out of 101", fixed, adaptive, "and", report.changes.length, "extra schedules")
      if (value("--out")) writeFileSync(value("--out"), JSON.stringify(report, null, 2) + "\n")
    }
  }
}
