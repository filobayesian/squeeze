// Evaluate a fixed command throughout the changing conditions, including
// integer jaw commands, without a pulse or pressure feedback. No early stopping.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { child, receive, report, runBatches } from "./motor-batch.mjs"
import load from "@mujoco/mujoco"
import { nextConditions, start } from "./adapt-engine.mjs"
import { challenge } from "./adapt-script.mjs"
import { Motor } from "./motor-engine.mjs"

const range = (min, step, n) => Array.from({ length: n }, (_, i) => +(min + i * step).toFixed(2))
const candidates = [
  ...range(0.8, 0.05, 53).map((force_N) => ({ force_N })),
  ...[...range(-110, 1, 128)].sort((a, b) => a - b).map((jaw_count) => ({ jaw_count })),
]
const round = (n) => +n.toFixed(5)
class Position extends Motor {
  gripperCommand() {
    return (this.fixed * Math.PI) / 2048
  }
}
function test(a, setting) {
  a.restart()
  const { c } = a
  a.fixed = setting.jaw_count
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
if (!child) {
  const n = Number(process.argv[2] || 4)
  const rows = await runBatches(import.meta.url, n, candidates)
  assert.equal(rows.length, candidates.length)
  const groups = {}
  for (const key of ["force_N", "jaw_count"]) {
    const data = rows.filter((v) => key in v).sort((a, b) => a[key] - b[key])
    const results = {}
    for (const { outcome } of data) results[outcome] = (results[outcome] || 0) + 1
    console.log(key, data.length, results)
    groups[key] = { results, data }
  }
  const doc = { challenge, controls: groups }
  if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(doc, null, 2) + "\n")
} else {
  const workerData = await receive()
  const get = (name) =>
    JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
  const inputs = [await load(), get("station"), get("sleeve"), get("motor-scene")]
  const force = new Motor(...inputs),
    position = new Position(...inputs)
  for (const setting of workerData) report(test("force_N" in setting ? force : position, setting))
  force.dispose()
  position.dispose()
  process.disconnect()
}
