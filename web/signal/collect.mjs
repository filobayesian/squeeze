// Record matched histories for the standalone current-swap demonstration.
// node web/signal/collect.mjs [number of independent MuJoCo processes]
import assert from "node:assert/strict"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { gzipSync, gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { Motor, motorPlan } from "../motor-engine.mjs"
import { nextConditions, start } from "../adapt-engine.mjs"
import { motorModels, motorPolicy } from "../motor-policy.mjs"
import { child, receive, runBatches } from "../motor-batch.mjs"
import { promisify } from "node:util"
import { challenge } from "../adapt-script.mjs"
const here = (name) => new URL(name, import.meta.url)
const get = (name) => JSON.parse(gunzipSync(readFileSync(here("../../docs/assets/" + name + ".pack"))))
const read = (file) => JSON.parse(readFileSync(here("../../benchmark/results/" + file + ".json")))
const base = here("../../runs/motor/")
const names = ["original", "steady", "replace_gripper", "replace_elbow", "give_gripper", "give_elbow"]
const swap = (row, donor, channel) => ({
  ...row,
  current: row.current.map((x, j) => (j === channel ? donor.current[j] : x)),
})
if (child) {
  const schedules = await receive()
  // Each pair exceeds the IPC buffer. Await delivery before continuing.
  const send = promisify(process.send.bind(process))
  const weights = get("motor"),
    model = motorModels(weights),
    plan = motorPlan(get("motor-scene"), weights)
  const mujoco = await load()
  const arms = [0, 1].map(() => new Motor(mujoco, get("station"), get("sleeve"), plan))
  const [primary, control] = arms
  // Only the primary controls the trajectory. The twin gets the exact targets from this tick.
  control.positionCommands = () => Array.from(primary.data.ctrl.slice(0, 6))

  for (const t of schedules) {
    const packets = []
    for (const a of arms) a.restart()
    const policies = names.map(() => motorPolicy(model))
    const alarms = policies.map(() => null)
    let target = start,
      p = start,
      event = 0,
      n = 0,
      enc = 0,
      gripperChanges = 0,
      elbowChanges = 0
    const gap = [[], []],
      onset = [null, null]
    const stop = t.events.at(-1).k
    let row
    for (let k = plan.settings.start; k < stop; k++) {
      if (t.events[event].k === k) target = t.events[event++].target
      p = nextConditions(p, target, plan.settings)
      const request = k < 0 ? plan.settings.initial : policies[0].goal
      const a = primary.drive(k, request, p)
      const b = control.drive(k, request, [p[0], start[1], p[2]])
      assert.deepEqual(a.target, b.target)
      assert.equal(a.request, b.request)
      if (p[1] === start[1]) assert.deepEqual(a, b)
      if (k < 0) continue
      for (const [j, g] of gap.entries()) {
        g.push(arms[j].row.gap)
        if (k >= 10 && g[k] - g[k - 10] > 0.25 && !arms[j].lost) onset[j] ??= k
      }
      n++
      if (a.position[5] !== b.position[5]) enc++
      if (a.current[1] !== b.current[1]) gripperChanges++
      if (a.current[0] !== b.current[0]) elbowChanges++
      packets.push([...a.target, a.request, ...a.position, ...a.current, ...b.position, ...b.current])
      const signals = [a, b, swap(a, b, 1), swap(a, b, 0), swap(b, a, 1), swap(b, a, 0)]
      const previous = policies[0].decision
      for (const [j, observer] of policies.entries()) {
        observer.observe(signals[j])
        if (observer.decision?.slipping) alarms[j] ??= k
      }
      if (previous !== policies[0].decision) {
        row = Object.fromEntries(
          policies.map(({ decision: d }, j) => [
            names[j],
            { first: alarms[j], score: d.score, alert: d.slipping, next_N: d.goal },
          ]),
        )
      }
      if (alarms[0] !== null) break
    }
    assert.equal(alarms[0], t.alarm)
    assert.equal(onset[0], t.onset)
    assert.equal(onset[1], null)
    assert.equal(control.firstLoss, null)
    assert.equal(control.firstDent, null)

    await send({
      packets,
      entry: {
        index: t.index,
        motor_packets: n,
        same_targets: true,
        initial_friction: start[1],
        changed_friction: t.events.at(-2).target[1],
        control_slip: onset[1],
        observed_slip: onset[0],
        different_jaw_positions: enc,
        different_gripper_currents: gripperChanges,
        different_elbow_currents: elbowChanges,
        ...row,
      },
    })
  }
  for (const a of arms) a.dispose()
  process.disconnect()
} else {
  mkdirSync(base, { recursive: true })
  const schedules = read("motor_combined").trials.filter((t) => t.mode === "full" && t.name === "combined")
  assert.equal(schedules.length, 40)

  const tasks = [{ index: -1, events: challenge, onset: 2266, alarm: 2279 }, ...schedules]
  const output = await runBatches(import.meta.url, Number(process.argv[2] || 3), tasks)
  output.sort((a, b) => a.entry.index - b.entry.index)
  assert.deepEqual(
    output.map((t) => t.entry.index),
    tasks.map((t) => t.index),
  )
  const [demo, ...results] = output.map((t) => t.entry)
  const featured = read("motor_channels").results
  for (const [i, name] of names.entries()) {
    const ref =
      featured[
        [
          "test",
          "control",
          "test_quiet_gripper_current",
          "test_quiet_elbow_current",
          "control_test_gripper_current",
          "control_test_elbow_current",
        ][i]
      ]
    assert.equal(demo[name].first, ref.firstAlert)
    assert.equal(demo[name].score, ref.score)
    assert.equal(demo[name].next_N, ref.goal)
  }
  // Only raw motor input histories go to the page. Ground truth, decisions and
  // even the labels used to evaluate a slide are in the separate results file.
  writeFileSync(
    new URL("signal.pack", base),
    gzipSync(JSON.stringify(output.map((t) => t.packets)), { level: 9 }),
  )
  function summarize(trials) {
    const count = (test) => trials.filter(test).length
    return {
      pairs: trials.length,
      same_jaw_counts_throughout: count((r) => r.different_jaw_positions === 0),
      packets_per_arm: trials.reduce((n, r) => n + r.motor_packets, 0),
      alerts_at_cutoff: Object.fromEntries(names.map((name) => [name, count((r) => r[name].alert)])),
      alerts_any_time: Object.fromEntries(names.map((name) => [name, count((r) => r[name].first !== null)])),
      gripper_swap_flips_both_at_cutoff: count(
        (r) => r.original.alert && !r.steady.alert && !r.replace_gripper.alert && r.give_gripper.alert,
      ),
    }
  }
  const summary = {
    all: summarize(results),
    moving: summarize(results.filter((r) => r.observed_slip !== null)),
    no_measured_slip: summarize(results.filter((r) => r.observed_slip === null)),
  }
  console.log(JSON.stringify(summary, null, 2))
  const result = {
    source:
      "benchmark/results/motor_combined.json, 40 held-out combined schedules. Default 100 Hz synthetic motor interface.",
    method:
      "Two fresh MuJoCo simulations per pair. Repeat the six identical motor targets and pressure request in a twin at friction 0.70. Stop at first warning in the original or before transfer. Check that the twin stays in contact with no measurable slip or dent.",
    substitutions:
      "Replace a single current in each packet of the original history with the twin’s reading (replace), or give only that channel from the original history to the twin (give). All other inputs stay fixed. Only the original controller drives the plants. The original and steady records are unmixed.",
    scope:
      "Only the detector is tested on mixed inputs. They may be physically inconsistent. We stop at the original alert or before transfer. Use the separate closed-loop simulations to compare deliveries.",
    summary,
    demo,
    results,
  }

  writeFileSync(new URL("substitutions.json", base), JSON.stringify(result, null, 2) + "\n")
}
