// Evaluate a fixed command throughout the changing conditions, including
// the previous demo's stronger, fixed jaw position. No early stopping.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads"
import load from "@mujoco/mujoco"
import { Grip, nextConditions, start } from "./adapt-engine.mjs"
import { challenge } from "./adapt-script.mjs"
import { Flight } from "./lift-engine.mjs"

const range = (min, step, n) => Array.from({ length: n }, (_, i) => +(min + i * step).toFixed(2))
const candidates = [
  ...range(0.8, 0.05, 53).map((force_N) => ({ force_N })),
  ...[...range(0, 0.25, 85), 13.55].sort((a, b) => a - b).map((jaw_mrad) => ({ jaw_mrad })),
]
const round = (n) => +n.toFixed(5)
class Position extends Grip {
  restart() {
    super.restart()
    this.angle = 13.9
  }
  gripperCommand(k, angle) {
    // Use the same position law and 0.16 mrad/step slew as in /lift/.
    const force = this.goal
    this.goal = this.angle += Math.max(-0.16, Math.min(0.16, this.fixed - this.angle))
    const result = Flight.prototype.gripperCommand.call(this, k, angle)
    this.goal = force
    return result
  }
}
function test(a, setting) {
  a.restart()
  const { c } = a
  a.fixed = setting.jaw_mrad
  const delivery = challenge.at(-1).k
  let target = start,
    p = start,
    events = challenge.slice()
  for (let k = c.start; k < delivery + a.carry.length - c.split + c.fade; k++) {
    if (k === events[0]?.k && events[0].target) target = events.shift().target
    p = nextConditions(p, target, c)
    a.drive(k, k < 0 ? c.initial : (setting.force_N ?? c.initial), p, Math.max(-1, k - delivery))
  }
  return {
    ...setting,
    outcome: a.outcome(),
    loss_tick: a.firstLoss,
    dent_tick: a.firstDent,
    crush_tick: a.firstCrush,
    permanent_mm: round(a.worst),
    peak_N: round(a.peak),
  }
}
if (isMainThread) {
  const n = Number(process.argv[2] || 4)
  assert(Number.isInteger(n) && n >= 1 && n <= 16)
  const rows = []
  await Promise.all(
    Array.from(
      { length: n },
      (_, i) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), {
            workerData: candidates.filter((_, k) => k % n === i),
          })
          worker.on("message", (row) => {
            rows.push(row)
            if (rows.length % 10 === 0) console.log(rows.length, "of", candidates.length)
          })
          worker.on("error", reject)
          worker.on("exit", (code) => (code === 0 ? resolve() : reject(Error("Worker failed"))))
        }),
    ),
  )
  assert.equal(rows.length, candidates.length)
  const groups = {}
  for (const key of ["force_N", "jaw_mrad"]) {
    const data = rows.filter((v) => key in v).sort((a, b) => a[key] - b[key])
    const results = {}
    for (const { outcome } of data) results[outcome] = (results[outcome] || 0) + 1
    console.log(key, data.length, results)
    groups[key] = { results, data }
  }
  const doc = { challenge, controls: groups }
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(doc, null, 2) + "\n")
  assert.equal(rows.filter((r) => r.outcome === "Delivered").length, 0, "Found a fixed solution. Report it.")
} else {
  const get = (name) =>
    JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
  const inputs = [await load(), get("station"), get("sleeve"), get("adapt")]
  const force = new Grip(...inputs),
    position = new Position(...inputs)
  for (const setting of workerData)
    parentPort.postMessage(test("force_N" in setting ? force : position, setting))
  force.dispose()
  position.dispose()
}
