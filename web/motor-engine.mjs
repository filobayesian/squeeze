// The only boundary between the simulated plant and motor feedback.
// All signed encoder counts below are relative to calibrated joint zero.
import { Grip } from "./adapt-engine.mjs"

import { jawCommand, newServo, rad, counts } from "./motor-servo.mjs"

const toAngle = (q) => counts(q) * rad

export function motorPlan(scene, weights) {
  for (const [key, value] of Object.entries(weights.settings)) {
    if (JSON.stringify(scene.settings[key]) !== JSON.stringify(value))
      throw Error("Incompatible motor settings.")
  }
  return { ...scene, ...weights, settings: scene.settings }
}

export class Motor extends Grip {
  restart() {
    super.restart()
    this.servo = newServo(this.goal)
  }
  motorAngle(q) {
    return toAngle(q)
  }
  positionCommands(cmd) {
    return cmd.map(toAngle)
  }
  gripperCommand(k, angle) {
    return jawCommand(this.servo, k, counts(angle * 0.001), this.goal, this.c) * rad
  }
  observeMotor() {
    const d = this.data
    // Unsigned effort at the two servo shafts, sampled at the end of
    // the tick, in synthetic 10 mA bins at an assumed 1 N m per amp.
    return {
      position: Array.from(d.qpos.slice(0, 6), counts),
      target: Array.from(d.ctrl.slice(0, 6), counts),
      current: [2, 5].map((j) => Math.round(Math.abs(d.actuator_force[j]) / this.c.current_step_A)),
      request: this.goal,
    }
  }
  saveAt(k) {
    return { ...super.saveAt(k), servo: { ...this.servo } }
  }
  loadAt(before) {
    super.loadAt(before)
    this.servo = { ...before.servo }
  }
}

// Quantize the simulated current BEFORE the network's 10 mA preprocessing.
// Direction is discarded like the training data. The motor still uses the
// uncalibrated 1 N m per amp proxy. No physical measurement is implied.
export function registerReader(kind) {
  if (!["fresh", "lag", "mean"].includes(kind)) throw Error("Unknown current profile.")
  let prev
  return (data) => {
    const raw = [2, 5].map((j) => {
      const current = data.actuator_force[j]
      const count = Math.round(Math.abs(current) / 0.0065)
      if (count > 0x7fff) throw Error("Current outside the register range.")
      return (current < 0 ? 0x8000 : 0) | count
    })
    const now = raw.map((word) => word & 0x7fff)
    const previous = prev ?? now
    prev = now
    return now.map((value, j) => {
      const count = kind === "lag" ? previous[j] : kind === "mean" ? (previous[j] + value) / 2 : value
      return Math.round((count * 13) / 20)
    })
  }
}

// Alternate input format for the timing experiment. The simulator still
// has one 100 Hz motor bus. The same late stream feeds both delay tests.
export function registerArm(profile) {
  const format = profile === "aligned" ? "lag" : profile
  return class extends Motor {
    restart() {
      super.restart()
      this.register = registerReader(format)
    }
    observeMotor(k) {
      // Reset the reader at the first controlled tick. For the lag test
      // the first available value is held once to initialize the buffer.
      if (k === 0) this.register = registerReader(format)
      const sample = super.observeMotor()
      sample.current = this.register(this.data)
      return sample
    }
  }
}
