import load from "./mujoco.js"
import { unpack } from "./load.mjs"
import { Experiment } from "./adapt-engine.mjs"
import { same } from "./adapt-script.mjs"
import { Motor, motorPlan, registerArm } from "./motor-engine.mjs"
import { motorModels, motorPolicy } from "./motor-policy.mjs"

let trial,
  hold,
  skipSlip = false
function advance({ type, first, steps, target, place, continuing, disableSlip }) {
  if (type === "reset") {
    skipSlip = disableSlip === true
    trial.reset(first)
    hold = trial.c.weigh
  }
  if (!Number.isInteger(steps) || steps < 1 || steps > 38) throw Error("Invalid control interval.")
  if (trial.finish < 0 && !same(target, trial.target)) {
    trial.setConditions(target)
    // Let a low yield limit run long enough to show progressive failure.
    // The operator may change it again or queue delivery at any time.
    const delta = Math.max(
      ...target.map((v, j) => Math.ceil(Math.abs(v - trial.physical[j]) / trial.c.rates[j])),
    )
    hold = Math.max(
      trial.c.weigh + trial.c.rise + 100,
      Math.max(trial.c.weigh, trial.k) + delta + (target[2] < 3.2 ? 1350 : 205),
    )
  }
  const rows = []
  for (let n = 0; n < steps && !trial.done; n++) {
    if (trial.finish < 0) {
      if (place && trial.canPlace) trial.place()
      else if (!place && !continuing && trial.k >= hold) break
    }
    const row = trial.tick()
    // Send a forecast once, on its true observation tick. All the control
    // samples are retained even when the display skips a video frame.
    if (!row.update) row.decision = null
    rows.push(row)
    if (row.arms.some((a) => a.lost && a.bottom > 2 && !a.contact)) break
  }
  const locked = trial.finish >= 0
  return {
    rows,
    view: trial.view(),
    idle: !locked && !place && !continuing && trial.k >= hold,
    done: trial.done,
    ready: trial.k >= trial.c.weigh,
    locked,
  }
}
self.onmessage = async ({ data }) => {
  const { id, type } = data
  try {
    if (type === "init") {
      const optical = data.optical === true
      const [mj, station, sleeve, scene, weights] = await Promise.all([
        load(),
        unpack("station.pack?v=2"),
        unpack("sleeve.pack?flex=1"),
        unpack(optical ? "adapt.pack?v=1" : "motor-scene.pack?v=1"),
        unpack(optical ? "lift.pack?v=1" : "motor.pack?v=1"),
      ])
      const plan = optical ? scene : motorPlan(scene, weights)
      const options = { saveDecisions: true }
      if (!optical) {
        const models = motorModels(weights)
        options.Arm = data.profile ? registerArm(data.profile) : Motor
        options.policy = () =>
          motorPolicy(models, {
            disableSlip: skipSlip,
            alignCurrent: ["fresh", "aligned"].includes(data.profile),
          })
      }
      trial = new Experiment(mj, station, sleeve, plan, optical ? weights.elbow : null, options)
      hold = trial.c.weigh
      self.postMessage({ id, settings: plan.settings, validation: plan.validation })
    } else if (type === "check") {
      try {
        self.postMessage({ id, comparison: trial.compare(data.k, data.force, data.playback === true) })
      } catch (e) {
        self.postMessage({ id, comparisonError: e.message })
      }
    } else self.postMessage({ id, ...advance(data) })
  } catch (error) {
    self.postMessage({ id, error: error.message })
  }
}
