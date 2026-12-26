// Deliberately keep this outside the controller. No material labels or indices
// are included in the packet consumed by makeGripReader.
import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { gunzipSync } from "node:zlib"
import { createHash } from "node:crypto"
import { strict as assert } from "node:assert"
import load from "@mujoco/mujoco"
import { makeGripReader } from "./sense.mjs"
import { Simulation } from "./live-engine.mjs"
import { interpolate } from "./direct.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const get = (name) => JSON.parse(gunzipSync(fs.readFileSync(root + "docs/assets/" + name + ".pack")))
const dataset = JSON.parse(fs.readFileSync(0))
const mj = await load()
const sim = new Simulation(mj, get("station"), makeGripReader(get("model")))
const write = (row) => fs.writeSync(1, row.join(",") + "\n")
const axes = ["grams", "mu", "strength"]
const digest = (state) =>
  createHash("sha256")
    .update(new Uint8Array(new Float64Array(state).buffer))
    .digest("hex")
write([
  "group",
  "corner",
  "donor",
  "changed",
  ...axes,
  "probe_ok",
  "release_sha256",
  "command_mrad",
  "predicted_N",
  "predicted_mm",
  "outcome",
  "carry_N",
  "wall_mm",
])
try {
  for (const { group, cases } of dataset) {
    // All eight plans are locked before any delivery attempt is executed.
    assert.equal(cases.length, 8)
    const locked = cases.map((c) => {
      const { plan, first, packet } = sim.probe(c, false)
      return { plan, first, packet, release: digest(sim.snapshot) }
    })
    for (const [i, c] of cases.entries()) {
      // Repeat the probe and verify its readings and full integration state.
      const { plan, first, packet } = sim.probe(c, false)
      const release = digest(sim.snapshot)
      assert.deepEqual({ plan, first, packet, release }, locked[i])
      const forks = [0, 1, 2, 4].map((mask) => {
        const j = i ^ mask
        const diff = Object.keys(c).filter((k) => c[k] !== cases[j][k])
        assert.deepEqual(diff, mask ? [axes[Math.log2(mask)]] : [])
        const f = locked[j].plan.closure_mrad
        // Never extrapolate when a donor command is outside the forecast grid.
        const estimate = f ? interpolate(plan.response, f) : null
        return { j, f, estimate, axis: diff[0] ?? "own" }
      })
      // Use both execution orders across recipients. pick() restores and
      // verifies the entire release state on every branch.
      if ((i + group) % 2) forks.reverse()
      for (const { j, f, estimate, axis } of forks) {
        const result = f ? sim.pick(f, false) : null
        const outcome = result?.outcome ?? (first.safe ? "returned" : "bad probe")
        write([
          group,
          i,
          j,
          axis,
          ...axes.map((k) => c[k]),
          +first.safe,
          release,
          f,
          estimate?.[1] ?? "",
          estimate?.[2] ?? "",
          outcome,
          result?.held_N ?? 0,
          result?.wall_mm ?? first.wall_mm,
        ])
      }
    }
    console.error("Completed block", group)
  }
} finally {
  sim.dispose()
}
