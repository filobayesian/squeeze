// Run the same single-threaded WebAssembly engine used by the live page.
// The JSON fixtures go to the simulator. The controller reads the probe packet only.
import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { makeGripReader } from "./sense.mjs"
import { Simulation } from "./live-engine.mjs"
import { requestAngle } from "./direct.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const get = (name) => JSON.parse(gunzipSync(fs.readFileSync(root + "docs/assets/" + name + ".pack")))
const dataset = JSON.parse(fs.readFileSync(0))
const mj = await load()
const sim = new Simulation(mj, get("station"), makeGripReader(get("model")))
const pick = (plan, f, first) => {
  if (!f) return [0, first.safe ? "returned" : "bad probe", 0, first.wall_mm]
  const r = sim.pick(f, false)
  return [f, r.outcome, r.held_N, r.wall_mm]
}
const write = (row) => fs.writeSync(1, row + "\n")
const offset = dataset.offset || 0
if (!offset) write("index,policy,command_mrad,outcome,carry_N,wall_mm")
try {
  for (const [i, c] of dataset.cases.entries()) {
    if (i < offset) continue
    const { plan, first } = sim.probe(c, false)
    const choice = plan.closure_mrad
    const jaw = { closure: choice, lo: plan.low_mrad, hi: plan.high_mrad, curve: plan.response }
    const commands = [["steady", choice]]
    if (dataset.goals) {
      for (const [j, g] of dataset.goals[i].entries()) commands.push(["target" + j, requestAngle(jaw, g)])
    }
    for (const [label, f] of commands) write([i, label, ...pick(plan, f, first)].join(","))
    if ((i + 1) % 64 === 0) console.error("WASM trials", i + 1, "/", dataset.cases.length)
  }
} finally {
  sim.dispose()
}
