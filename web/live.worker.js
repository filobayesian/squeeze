import load from "./mujoco.js"
import { makeGripReader } from "./sense.mjs"
import { Simulation } from "./live-engine.mjs"
import { unpack } from "./load.mjs"

let sim,
  episode = 0,
  matched
const stateID = async () => {
  const id = await crypto.subtle.digest("SHA-256", new Float64Array(sim.snapshot).buffer)
  return Array.from(new Uint8Array(id), (b) => b.toString(16).padStart(2, "0")).join("")
}
async function handle({ type, params }) {
  if (type === "init") {
    const assets = new Map([
      ["MuJoCo", load()],
      ["arm geometry", unpack("station.pack?v=2")],
      ["grip model", unpack("model.pack")],
    ])
    const pending = new Set(assets.keys())
    const [mj, s, model] = await Promise.all(
      Array.from(assets, async ([name, promise]) => {
        const value = await promise
        pending.delete(name)
        const waiting = pending.size === 1 ? [...pending][0] : "simulation"
        const progress = assets.size - pending.size + " of " + assets.size
        self.postMessage({
          startup: pending.size ? "Loading " + waiting + " · " + progress + " ready" : "Preparing the arm…",
        })
        return value
      }),
    )
    sim = new Simulation(mj, s, makeGripReader(model))
    return mj.mj_versionString()
  }
  if (!sim) throw Error("Wait for the engine to finish loading.")
  if (type === "probe") {
    ++episode
    const record = sim.probe(params)
    const digest = await stateID()
    return { ...record, episode, digest }
  }
  if (type === "pairProbe") {
    if (!Array.isArray(params) || params.length !== 2) throw Error("Choose a pair of cartons.")
    ++episode
    const probes = []
    for (const c of params) {
      const record = sim.probe(c)
      probes.push({ ...record, digest: await stateID() })
    }
    matched = { probes, settings: params, episode }
    return { probes, episode }
  }
  if (type === "pairPick") {
    if (!matched || params.episode !== episode || episode !== matched.episode)
      throw Error("This pair has changed.")
    // Freeze both commands before picking. Replay each probe to restore its
    // own contact history and check the full state against the original.
    const { probes, settings } = matched
    const commands = probes.map((p) => p.plan.closure_mrad)
    const outcomes = []
    for (let i = 0; i < 2; ++i) {
      const probe = sim.probe(settings[i], false)
      if ((await stateID()) !== probes[i].digest || probe.plan.closure_mrad !== commands[i])
        throw Error("The release state did not reproduce.")
      const f = commands[params.swapped ? 1 - i : i]
      outcomes.push(f ? sim.pick(f) : null)
    }
    return outcomes
  }
  if (type === "measure") {
    if (params.episode !== episode) throw Error("This probe is out of date.")
    if (!Number.isFinite(params.command)) throw Error("Use a numerical jaw position.")
    return sim.pick(params.command, false)
  }
  if (type === "pick") {
    if (params.episode !== episode) throw Error("This probe is out of date.")
    if (!Array.isArray(params.commands) || params.commands.length !== 2) throw Error("Use two commands.")
    const outputs = []
    for (const f of params.commands) outputs.push(f === 0 ? null : sim.pick(f))
    return outputs
  }
  throw Error("Unknown simulation action.")
}
self.onmessage = async ({ data }) => {
  try {
    const result = await handle(data)
    self.postMessage({ id: data.id, result })
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e.message || e) })
  }
}
