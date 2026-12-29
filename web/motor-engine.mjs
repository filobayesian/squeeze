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
