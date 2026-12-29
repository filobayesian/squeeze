// Input intervention, not a physical prediction. Run a second plant with
// the same force schedule up to the first warning and no friction change.
// Swap just one channel at a time between these two recorded histories.
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { Motor, motorPlan } from "./motor-engine.mjs"
import { motorModels, motorPolicy } from "./motor-policy.mjs"
const get = (key) =>
  JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + key + ".pack", import.meta.url))))
const trace = JSON.parse(readFileSync(process.argv[2] || "runs/motor/trace.json"))
const destination = process.argv[3] || "runs/motor/channels.json"
const k = trace.estimates.find((d) => d.slipping).k
const weights = get("motor"),
  model = motorModels(weights)
const plan = motorPlan(get("motor-scene"), weights)
const arm = new Motor(await load(), get("station"), get("sleeve"), plan)
const test = [],
  control = []
const mu = trace.trace[0].physical[1]
let firstChange
for (const row of trace.trace) {
  if (row.k > k) break
  const [m, friction, b] = row.physical
  if (friction !== mu) firstChange ??= row.k
  const quiet = arm.drive(row.k, row.requests[1], [m, mu, b])
  if (firstChange === undefined) assert.deepEqual(quiet, row.reading)
  if (row.k >= 0) {
    test.push(row.reading)
    control.push(quiet)
    assert.equal(quiet.request, row.reading.request)
  }
}
arm.dispose()
assert.equal(test.length, k + 1)
function replace(original, donor, which) {
  return original.map((row, i) => ({
    ...row,
    current: row.current.map((v, j) => (j === which ? donor[i].current[j] : v)),
  }))
}
function run(readings) {
  const policy = motorPolicy(model)
  let firstAlert = null
  for (const [i, row] of readings.entries()) {
    policy.observe(row)
    if (policy.decision?.slipping) firstAlert ??= i
  }
  const { goal, score } = policy.decision
  return { firstAlert, score, goal }
}
const results = {
  test: run(test),
  control: run(control),
  test_quiet_gripper_current: run(replace(test, control, 1)),
  test_quiet_elbow_current: run(replace(test, control, 0)),
  control_test_gripper_current: run(replace(control, test, 1)),
  control_test_elbow_current: run(replace(control, test, 0)),
}
assert.equal(results.test.score, trace.estimates.find((d) => d.slipping).score)
assert.equal(results.control.firstAlert, null)
const last = (n, key, j) =>
  test.slice(-n).filter((row, i) => row[key][j] !== control.at(i - n)[key][j]).length
const counts = (n) =>
  Object.fromEntries(
    ["position", "target", "current"].map((key) => [key, test[0][key].map((_, j) => last(n, key, j))]),
  )
const report = {
  purpose:
    "Detector channel substitution at first alert. Replay only, no outcomes inferred from mixed inputs.",
  k,
  firstChange,
  prior: test[k].request,
  mu,
  changed_samples_all: counts(k + 1),
  changed_samples_last_60: counts(60),
  results,
}
console.log(report)
writeFileSync(destination, JSON.stringify(report, null, 2) + "\n")
