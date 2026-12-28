// Factorial sensor check. Vary how quickly the surface becomes slippery
// and how much the mass changes. Do not select only successful runs.
import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads"
import load from "@mujoco/mujoco"
import { Grip, nextConditions, start } from "./adapt-engine.mjs"
import { adaptivePolicy } from "./adapt-policy.mjs"
const schedule = []
for (const grams of [100, 120, 140, 160, 180]) {
  for (const mu of [0.22, 0.26, 0.3, 0.34, 0.38, 0.42]) {
    schedule.push({ grams, mu })
  }
}
if (isMainThread) {
  const all = []
  const jobs = 4
  await Promise.all(
    Array.from(
      { length: jobs },
      (_, i) =>
        new Promise((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), {
            workerData: schedule.filter((_, k) => k % jobs === i),
          })
          w.on("message", (row) => {
            console.log(row.grams, row.mu, row.online.outcome, row.masked.outcome)
            all.push(row)
          })
          w.on("error", reject)
          w.on("exit", (code) => (code === 0 ? resolve() : reject(Error("Worker failed"))))
        }),
    ),
  )
  all.sort((a, b) => a.grams - b.grams || a.mu - b.mu)
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(all, null, 2) + "\n")
} else {
  const get = (name) =>
    JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
  const plan = get("adapt"),
    c = plan.settings
  const a = new Grip(await load(), get("station"), get("sleeve"), plan)
  const packets = [],
    elbow = get("lift").elbow
  function play(grams, mu, mode) {
    a.restart()
    const policy = adaptivePolicy(plan, elbow)
    let p = start
    const stop = 920
    for (let k = c.start; k < stop + a.carry.length - c.split + c.fade; k++) {
      p = nextConditions(p, [k < 110 ? 100 : grams, k < 410 ? 0.7 : mu, 4], c)
      const r = a.drive(k, policy.goal, p, Math.max(-1, k - stop))
      if (k >= 0 && k < stop) {
        if (mode === "record") packets.push(r.packet)
        if (mode === "masked") r.packet = packets[k]
        policy.observe(r)
      }
    }
    return {
      outcome: a.outcome(),
      goal_N: policy.goal,
      peak_N: +a.peak.toFixed(5),
      permanent_mm: +a.worst.toFixed(5),
      loss_tick: a.firstLoss,
    }
  }
  play(100, 0.7, "record")
  for (const { grams, mu } of workerData) {
    parentPort.postMessage({
      grams,
      mu,
      online: play(grams, mu, "online"),
      masked: play(grams, mu, "masked"),
    })
  }
  a.dispose()
}
