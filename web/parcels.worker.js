import load from "./mujoco.js"
import { unpack } from "./load.mjs"
import { ParcelExperiment } from "./parcels-engine.mjs"

let pair
async function handle({ type, index, angle, values, experiment }) {
  if (type === "init") {
    const queue = [
      ["physics", load()],
      ["arm", unpack("station.pack?v=2")],
      ["model", unpack("model.pack")],
      [
        "packages",
        experiment === "fragility"
          ? Promise.all([unpack("parcels.pack"), unpack("sleeve.pack")]).then(([parcels, sleeve]) => ({
              parcels,
              sleeve,
            }))
          : unpack("parcels.pack"),
      ],
    ]
    let count = 0
    const values = await Promise.all(
      queue.map(async ([name, task]) => {
        const value = await task
        self.postMessage({ progress: ++count, name })
        return value
      }),
    )
    pair = new ParcelExperiment(...values, experiment)
    return pair.settings
  }
  if (!pair) throw Error("The simulation is still loading.")
  if (type === "probe") return pair.probe(values)
  if (type === "chosen" || type === "swap") return pair.pick(type === "swap")
  if (type === "custom") return pair.tryGrip(index, angle)
  throw Error("Unknown experiment")
}

self.onmessage = async ({ data }) => {
  try {
    const result = await handle(data)
    self.postMessage({ id: data.id, result })
  } catch (e) {
    self.postMessage({ id: data.id, error: e.message || String(e) })
  }
}
