// Fresh closed-loop trials of the deployed policy. Every baseline drives
// a separate simulation. The measurement transformations live here alone.
import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { child, receive, report, runBatches } from "./motor-batch.mjs"
import load from "@mujoco/mujoco"
import { nextConditions, start } from "./adapt-engine.mjs"
import { challenge } from "./adapt-script.mjs"
import { Motor, motorPlan, registerArm } from "./motor-engine.mjs"
import { motorModels, motorPolicy } from "./motor-policy.mjs"
const at = (k, ...target) => ({ k, target })
const place = (k) => ({ k, place: true })
const schedule = []
function add(name, events, modes) {
  for (const mode of modes)
    schedule.push({ name, events, ...(typeof mode === "string" ? { mode } : mode), index: schedule.length })
}
const variants = ["full", "disabled", "encoders"]
add("challenge", challenge, variants)
add("steady", [place(950)], variants)
add("walls only", [at(110, 100, 0.7, 1.5), place(1150)], variants)
add("weight only", [at(110, 180, 0.7, 4), place(710)], variants)
add("friction only", [at(110, 100, 0.22, 4), place(690)], variants)
add(
  "reverse order",
  [at(110, 100, 0.24, 4), at(475, 100, 0.7, 4), at(720, 100, 0.7, 1.5), place(1310)],
  variants,
)
add("overload", [at(110, 180, 0.22, 1.5), place(800)], variants)
for (const grams of [100, 120, 140, 160, 180]) {
  for (const mu of [0.22, 0.26, 0.3, 0.34, 0.38, 0.42])
    add("grid", [at(110, grams, 0.7, 4), at(410, grams, mu, 4), place(920)], variants)
}
// Randomize timing, load and stiffness. Include an almost identical
// negative example for each slide. The observations carry no event flags.
function random(seed) {
  let x = seed
  return () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296
}
const randomSeed = 721730
const rng = random(randomSeed)
for (let i = 0; i < 60; i++) {
  const t = 110 + Math.floor(rng() * 162)
  const g = 90 + Math.floor(rng() * 34)
  const b = +(3.8 + 0.7 * rng()).toFixed(2)
  const mu = +(0.22 + 0.05 * rng()).toFixed(2)
  const f = t + 140 + Math.floor(rng() * 250)
  const stop = f + 520
  for (const surface of [mu, 0.7])
    add(
      surface === mu ? "lower friction" : "matched control",
      [at(t, g, 0.7, b), at(f, g, surface, b), place(stop)],
      variants,
    )
}
// Perturbations act on the planner's motor packets. They do not model
// friction in the gearbox, backlash or faults in the inner servo loop.
for (const delay of [2, 5, 10, 20, 30, 50, 80, 100]) add("latency", challenge, [{ mode: "delay", delay }])
for (const gain of [0.8, 0.9, 0.95, 1.05, 1.1, 1.2]) add("gain", challenge, [{ mode: "scale", gain }])
for (const noise of [1, 2])
  for (let i = 0; i < 24; i++) {
    const mode = { mode: "noise", noise, seed: 95421 + 100 * noise + i }
    add("noise", challenge, [mode])
    add("quiet noise", [at(110, 100, 0.7, 1.5), at(1720, 100, 0.7, 4), place(2430)], [mode])
  }
// Hold both current readings until their next update. Keep the 100 Hz
// position feedback and vary every sampling phase at each rate.
for (const period of [2, 4, 5, 10])
  for (let phase = 0; phase < period; phase++) add("refresh", challenge, [{ mode: "hold", period, phase }])

// Follow-up for slower current sensors. Use the same plant, 100 Hz
// encoders/servo and command planner. Only the current refresh and the
// calibration of the observation nets change. No look-ahead interpolation.
const rateSeed = 864223
function slowerSchedules() {
  schedule.length = 0
  for (const period of [2, 4]) {
    const hz = 100 / period
    const variants = (phase) => ["unmatched", "refit", "ignored"].map((mode) => ({ mode, period, phase }))
    for (let phase = 0; phase < period; phase++) add(hz + " Hz challenge", challenge, variants(phase))
    const rand = random(rateSeed)
    for (let i = 0; i < 24; i++) {
      const g = 90 + Math.floor(rand() * 34)
      const b = +(3.8 + 0.7 * rand()).toFixed(2)
      const mu = +(0.22 + 0.05 * rand()).toFixed(2)
      const t = 110 + Math.floor(rand() * 162)
      const f = t + 140 + Math.floor(rand() * 250)
      const events = (surface) => [at(t, g, 0.7, b), at(f, g, surface, b), place(f + 520)]
      const modes = variants(i % period)
      add(hz + " Hz friction", events(mu), modes)
      add(hz + " Hz control", events(0.7), modes.slice(0, 2))
    }
  }
}

// The selected display sequence is a development example. Keep the
// controller frozen and vary both stages, the mass and the timing here.
const combinedSeed = 526108
function combinedSchedules() {
  schedule.length = 0
  const rand = random(combinedSeed)
  const integer = (low, n) => low + Math.floor(n * rand())
  for (let i = 0; i < 40; i++) {
    const grams = integer(90, 34)
    const weak = integer(150, 31) / 100
    const strong = integer(380, 71) / 100
    const slippery = integer(22, 6) / 100
    const soften = integer(110, 162)
    const stiffen = soften + integer(940, 720)
    const change = stiffen + integer(350, 210)
    const stop = change + integer(410, 180)
    const events = (mu) => [
      at(soften, grams, 0.7, weak),
      at(stiffen, grams, 0.7, strong),
      at(change, grams, mu, strong),
      place(stop),
    ]
    const fixed = [1.4, 2.1, 3.2].map((force) => ({ mode: "fixed " + force.toFixed(2), force }))
    add("combined", events(slippery), [...variants, ...fixed])
    add("combined control", events(0.7), ["full"])
  }
}

function refineSchedules() {
  combinedSchedules()
  const original = schedule.splice(0)
  for (const ms of [0.5, 0.25]) {
    const tag = ms + " ms "
    add(tag + "challenge", challenge, [
      { mode: "full", ms },
      { mode: "disabled", ms },
    ])
    for (const trial of original) {
      if (!["full", "disabled"].includes(trial.mode)) continue
      add(tag + trial.name, trial.events, [{ mode: trial.mode, ms, original: trial.index }])
    }
  }
}

// The same frozen policy and schedules with the format from FEETECH's
// STS memory table. Optional timing changes affect current alone.
function registerSchedules() {
  combinedSchedules()
  const original = schedule.splice(0)
  for (const register of ["fresh", "lag", "mean", "aligned"]) {
    add(register + " challenge", challenge, [
      { mode: "full", register },
      { mode: "disabled", register },
    ])
    for (const trial of original) {
      if (!["full", "disabled"].includes(trial.mode)) continue
      add(register + " " + trial.name, trial.events, [{ mode: trial.mode, register, original: trial.index }])
    }
  }
}

const rounded = (x) => +x.toFixed(5)

if (!child) {
  const workers = Number(process.argv[2] || 4)
  const chosen = process.argv.slice(4)
  const slow = chosen.includes("--slower")
  const refine = chosen.includes("--refine")
  const register = chosen.includes("--register")
  const combined = chosen.includes("--combined") || refine || register
  if (chosen.filter((flag) => flag.startsWith("--")).length > 1) throw Error("Run one protocol at a time.")
  if (slow) slowerSchedules()
  if (register) registerSchedules()
  else if (refine) refineSchedules()
  else if (combined) combinedSchedules()
  const tests = schedule.filter((s) => slow || combined || !chosen.length || chosen.includes(s.name))
  const out = await runBatches(import.meta.url, workers, tests)
  out.sort((a, b) => a.index - b.index)
  const summary = {}
  for (const t of out) {
    const tag = t.name + " " + t.mode + (slow ? "" : (t.noise ?? t.period ?? ""))
    const row = (summary[tag] ??= { n: 0, delivered: 0, pristine: 0, slides: 0, alarmed: 0, early: 0 })
    row.n++
    if (t.outcome === "Delivered") {
      row.delivered++
      if (t.set_mm < 1e-7) row.pristine++
    }
    if (t.onset != null) row.slides++
    if (t.alarm != null) {
      row.alarmed++
      if (t.onset == null || t.alarm < t.onset) row.early++
    }
  }
  console.table(summary)
  if (process.argv[3])
    writeFileSync(
      process.argv[3],
      JSON.stringify(
        { randomSeed: combined ? combinedSeed : slow ? rateSeed : randomSeed, summary, trials: out },
        null,
        2,
      ) + "\n",
    )
} else {
  const workerData = await receive()
  const get = (name) =>
    JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
  const plan = motorPlan(get("motor-scene"), get("motor")),
    c = plan.settings
  const mj = await load()
  let arm, profile
  const models = motorModels(plan)
  const replacements = {}
  for (const trial of workerData) {
    const { events, mode, seed, delay, noise, gain, period, phase } = trial
    if (!arm || trial.register !== profile) {
      arm?.dispose()
      profile = trial.register
      const Arm = profile ? registerArm(profile) : Motor
      arm = new Arm(mj, get("station"), get("sleeve"), plan)
    }
    const randomNumber = random(seed || 1)
    let weights = models
    if (mode === "refit" || mode === "ignored") {
      const file = new URL("../benchmark/weights/motor-" + 100 / period + ".pack", import.meta.url)
      replacements[period] ??= motorModels(JSON.parse(gunzipSync(readFileSync(file))))
      weights = replacements[period]
    }
    const policy = motorPolicy(weights, {
      disableSlip: mode === "disabled" || mode === "ignored",
      positionsOnly: mode === "encoders",
      alignCurrent: ["fresh", "aligned"].includes(trial.register),
    })
    if (trial.ms) {
      const step = trial.ms / 1000
      arm.model.opt.timestep = step
      arm.s.law.dt = step
      if (arm.model.opt.timestep !== step) throw Error("Cannot change integration step.")
    }
    arm.restart()
    let p = start,
      target = start,
      i = 0,
      onset = null,
      alarm = null,
      slipAtAlert = null,
      high = 0,
      low = 5,
      maxScore = 0
    const stop = events.at(-1).k
    const queue = [],
      gap = []
    let lastCurrent = null
    const samples = { tp: 0, fp: 0, tn: 0, fn: 0 }
    for (let k = c.start; k < stop + arm.carry.length - c.split + c.fade; k++) {
      if (k === events[i]?.k && events[i].target) target = events[i++].target
      p = nextConditions(p, target, c)
      const goal = k < 0 ? c.initial : (trial.force ?? policy.goal)
      const sensor = arm.drive(k, goal, p, Math.max(-1, k - stop))
      if (k < 0 || k >= stop) continue
      if (period) {
        if (!lastCurrent || k % period === phase) lastCurrent = sensor.current
        sensor.current = lastCurrent
      }
      if (noise)
        sensor.current = sensor.current.map((v) =>
          Math.max(0, v + Math.floor(randomNumber() * (2 * noise + 1)) - noise),
        )
      if (gain) sensor.current = sensor.current.map((v) => Math.round(gain * v))
      queue.push(sensor)
      gap.push(arm.row.gap)
      const recent = gap[k] - gap[k - 10]
      if (k >= 10 && recent > 0.25 && !arm.lost) onset ??= k
      if (trial.force != null) {
        high = low = trial.force
        continue
      }
      if (queue.length <= (delay || 0)) continue
      const prior = policy.decision
      policy.observe(queue.shift())
      const d = policy.decision
      if (prior === d || arm.lost || arm.firstDent !== null) continue
      if (d.slipping && alarm === null) {
        alarm = k
        slipAtAlert = rounded(recent)
      }
      samples[d.slipping ? (recent > 0.25 ? "tp" : "fp") : recent > 0.25 ? "fn" : "tn"]++
      high = Math.max(high, d.goal)
      low = Math.min(low, d.goal)
      maxScore = Math.max(maxScore, d.score)
    }
    report({
      ...trial,
      outcome: arm.outcome(),
      loss: arm.firstLoss,
      set_mm: rounded(arm.worst),
      peak_N: rounded(arm.peak),
      onset,
      alarm,
      slipAtAlert,
      maxScore: rounded(maxScore),
      min_N: low,
      max_N: high,
      samples,
    })
  }
  arm.dispose()
  process.disconnect()
}
