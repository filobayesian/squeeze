import load from "./mujoco.js"
import { unpack } from "./load.mjs"
import { MassExperiment } from "./lift-engine.mjs"

let trial, hold, release, locked
function restart() {
  trial.reset()
  hold = trial.c.weigh
  locked = false
  release = false
}

function advance({ target, deliver, steps }) {
  if (!Number.isInteger(steps) || steps < 1 || steps > 15) throw Error("Invalid simulation time")
  if (trial.finish < 0) {
    if (target !== trial.target || (deliver && !release)) {
      if (target !== trial.target || hold === trial.c.weigh) {
        hold = Math.max(trial.c.weigh + trial.c.rise + 100, trial.k + 360)
      }
      trial.setWeight(target)
    }
    release = deliver
  }
  const rows = []
  for (let n = 0; n < steps && !trial.done; n++) {
    if (trial.finish < 0 && trial.k >= hold) {
      if (!release) break
      trial.place()
      locked = true
    }
    const row = trial.tick()
    rows.push(row)
    // Keep an actual fall visible, even on a slower device.
    if (row.arms.some((a) => a.lost && a.bottom > 2 && !a.contact)) break
  }
  const idle = trial.finish < 0 && trial.k >= hold && !release
  return { rows, view: trial.view(), idle, locked, done: trial.done, ready: trial.k >= trial.c.weigh }
}
self.onmessage = async ({ data }) => {
  const { type, id } = data
  try {
    if (type === "init") {
      const [mj, station, sleeve, plan] = await Promise.all([
        load(),
        unpack("station.pack?v=2"),
        unpack("sleeve.pack?flex=1"),
        unpack("lift.pack?v=1"),
      ])
      trial = new MassExperiment(mj, station, sleeve, plan, { saveDecisions: true })
      restart()
      self.postMessage({
        id,
        settings: plan.settings,
        branches: plan.response.branches,
        validation: plan.elbow.validation,
      })
    } else if (type === "compare") {
      try {
        self.postMessage({ id, comparison: trial.compare(data.k, data.angle) })
      } catch (error) {
        self.postMessage({ id, comparisonError: error.message })
      }
    } else {
      if (type === "reset") restart()
      const result = advance(data)
      self.postMessage({ id, ...result })
    }
  } catch (error) {
    self.postMessage({ id, error: error.message })
  }
}
