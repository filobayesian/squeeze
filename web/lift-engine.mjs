// Online paired experiment. The only intervention is a change to the mass
// and inertia of four bottom nodes on the same unconstrained MuJoCo flex.
import { Simulation } from "./live-engine.mjs"
import { contactSample, DOCK, SOURCE, WALL, STRAY } from "./score.mjs"
import { retainCompression, sleeveEnvelope } from "./sleeve-physics.mjs"
import { feedback } from "./lift-policy.mjs"

const clamp = (x, a, b) => Math.max(a, Math.min(x, b))
const approach = (x, y, d) => x + clamp(y - x, -d, d)
const smooth = (t) => {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}
function positionTarget(goal, angle) {
  const bias = clamp((23 - goal) * 0.015, 0.03, 0.2) + 0.101 * clamp((angle - goal) / 0.23, -1, 1)
  return 0.001 * (goal - bias * 20)
}
export class Flight extends Simulation {
  constructor(mj, station, sleeve, plan) {
    super(mj, { ...station, ...sleeve.scene, fineReplay: true }, null)
    this.plan = plan
    this.c = plan.settings
    this.nodes = Array.from(this.model.flex_vertbodyid).filter((_, i) => i % 3 === 0)
    this.ids = Array.from(this.model.jnt_bodyid.slice(0, 6))
    this.grams = 100
    this.carry = station.paths[0].carry
    this.turn = station.paths[0].turn + this.s.law.settle
    this.finish = station.paths[0].finish + this.s.law.settle
    this.restart()
  }
  restart() {
    this.setMass(100)
    this.reset({ grams: 100, mu: 0.7, dx: 0, dy: 0, yaw: 0, strength: this.c.yield_N, lane: 0 })
    this.mj.mj_setState(this.model, this.data, this.plan.checkpoint, this.mode)
    if (!this.snapshotState().every((v, k) => v === this.plan.checkpoint[k]))
      throw Error("Invalid lifting state")
    this.goal = this.c.initial
    this.release = null
    this.highest = 0
    this.worst = 0
    this.lost = false
    this.down = false
    this.obstructed = false
    this.clearance = Infinity
    this.landing = []
    this.peak = 0
  }
  setMass(grams) {
    if (grams === this.grams) return
    if (!Number.isFinite(grams) || grams < this.c.low || grams > this.c.high)
      throw Error("Invalid carton mass")
    const m = this.model,
      scale = 1 + (grams - 100) * 0.03
    for (const node of this.nodes) {
      m.body_mass[node] = this.mass[node] * scale
      for (let j = 3 * node; j < 3 * node + 3; j++) m.body_inertia[j] = this.inertia[j] * scale
    }
    const rest = m.flexedge_length0.slice()
    this.mj.mj_setConst(m, this.visual) // scratch data, never touch qpos or qvel
    m.flexedge_length0.set(rest)
    this.grams = grams
  }
  reference(k, finish) {
    const c = this.c
    if (finish >= c.fade) return this.carry[c.split + finish - c.fade].slice(0, 6)
    const cmd = this.plan.reference[Math.min(k, 0) - c.start].slice()
    const offset = k < 0 ? smooth((k + c.split - 40) / 66) : 1 - smooth((k - c.weigh) / c.rise)
    for (let i = 0; i < 6; i++) cmd[i] += c.travel[i] * offset
    const wave = smooth((k + 25) / 25) * (1 - smooth(finish / c.fade))
    cmd[2] += wave * c.wave * Math.sin((2 * Math.PI * (k + 1)) / c.period)
    return cmd
  }
  gripperCommand(k, angle) {
    return positionTarget(this.goal, angle)
  }
  motorAngle(angle) {
    return angle
  }
  positionCommands(cmd) {
    return cmd
  }
  step(k, goal, grams, finish) {
    const { mj, model: m, data: d, s, c } = this
    this.setMass(grams)
    const cmd = this.reference(k, finish)
    const i = finish - c.fade + c.split
    this.goal = approach(this.goal, goal, c.max_slew)
    if (k < 0) m.actuator_forcerange[10] = -this.plan.initial_cap * 0.001
    else if (i >= this.turn) {
      this.release ??= this.motorAngle(d.qpos[5])
      const t = (i + 1 - this.turn) / (this.finish - this.turn)
      cmd[5] = this.release + (0.49 - this.release) * smooth(t) + 0.015 * (1 - Math.min(1, t))
    } else {
      m.actuator_forcerange[10] = -c.torque_limit
      cmd[5] = this.gripperCommand(k, this.motorAngle(d.qpos[5]) * 1000)
    }
    d.ctrl.set(this.positionCommands(cmd))
    const time = d.time
    const v = d.qvel.slice(1, 4)
    let stepPeak = 0,
      effort = 0,
      contact,
      pinch,
      held = true
    // Keep the motor clock at 100 Hz when a convergence test uses
    // smaller physics steps. The live station uses ten 1 ms steps.
    const substeps = Math.round(0.01 / s.law.dt)
    for (let j = 0; j < substeps; j++) {
      mj.mj_step(m, d)
      contact = contactSample(mj, m, d, s.flags[0], this.wrench)
      pinch = Math.min(contact.a, contact.b)
      stepPeak = Math.max(stepPeak, pinch)
      held = held && pinch > 0.01
      effort += (1000 / substeps) * d.actuator_force[2]
      retainCompression(m, d, s, pinch, this.strength)
      // None of these diagnostics go to the observer or the controller.
      if (contact.bits & DOCK) this.down = true
      if (contact.bits & (WALL | STRAY)) this.obstructed = true
      if (!this.down && this.highest > 2 && (pinch <= 0.01 || contact.bits & SOURCE)) this.lost = true
    }
    const shape = sleeveEnvelope(m, d, s)
    if (
      !Number.isFinite(shape.x + shape.y + shape.z + effort + pinch) ||
      Math.abs(d.time - time - 0.01) > 1e-8
    )
      throw Error("Unstable simulation")
    this.highest = Math.max(this.highest, shape.bottom)
    this.worst = Math.max(this.worst, shape.wall)
    this.peak = Math.max(this.peak, stepPeak)
    if (shape.over) this.clearance = Math.min(this.clearance, shape.bottom + s.floor - s.barrier)
    const jaw = 1000 * d.qpos[5]
    const packet = [
      ...d.qpos.slice(1, 4),
      ...d.qvel.slice(1, 4),
      ...v.map((x, j) => d.qvel[j + 1] - x),
      effort,
    ]
    this.row = {
      ...shape,
      goal: this.goal,
      jaw,
      command: d.ctrl[5],
      pinch,
      left: contact.a,
      right: contact.b,
      peak: this.peak,
      stepPeak,
      held,
      lost: this.lost,
      landed: this.down,
      contact: contact.bits,
      motor: d.actuator_force[5] * 1000,
    }
    if (this.down) {
      this.landing.push(this.row)
      if (this.landing.length > 40) this.landing.shift()
    }
    return { packet, jaw }
  }
  gap() {
    const pads = this.s.pads
    const z = this.data.geom_xpos
    return (z[pads[0] * 3 + 2] + z[pads[1] * 3 + 2]) * 500 - this.row.z
  }
  save(k, original, selected) {
    return {
      k,
      original,
      selected,
      grams: this.grams,
      gap: this.gap(),
      goal: this.goal,
      state: this.snapshotState(),
      rest: this.model.flexedge_length0.slice(),
    }
  }
  // Score one held action in a third world. The physical state, payload,
  // irreversible compression and servo slew start where they were logged.
  branch(saved, target) {
    this.restart()
    this.setMass(saved.grams)
    this.model.flexedge_length0.set(saved.rest)
    this.mj.mj_setState(this.model, this.data, saved.state, this.mode)
    this.goal = saved.goal
    if (!this.snapshotState().every((v, i) => v === saved.state[i]))
      throw Error("Could not restore the grasp")
    let slip = 0,
      held = true
    for (let i = 1; i <= this.c.forecast; i++) {
      this.step(saved.k + i, target, saved.grams, -1)
      slip = Math.max(slip, this.gap() - saved.gap)
      held = held && this.row.held
    }
    return { target_mrad: target, peak_N: this.peak, slip_mm: slip, wall_mm: this.worst, held }
  }
  outcome() {
    const a = this.row
    if (this.worst >= this.s.law.dent_mm) return "Dented"
    if (this.lost) return "Dropped"
    if (!this.down || this.obstructed || this.clearance <= 0 || !Number.isFinite(this.clearance))
      return "Missed"
    const steady =
      this.landing.length === 40 &&
      this.landing.every(
        (r) =>
          r.contact & DOCK &&
          r.pinch <= 0.01 &&
          Math.abs(r.bottom) < 1 &&
          r.tilt < 10 &&
          Math.hypot(r.x - a.x, r.y - a.y, r.z - a.z) < 0.5,
      )
    return steady && Math.hypot(a.x + 10, a.y - 77) <= 15 ? "Delivered" : "Unsteady"
  }
  view() {
    const q = this.data.xquat,
      p = this.data.xpos,
      r = this.row
    const v = []
    for (const n of this.ids) {
      for (let i = 0; i < 3; i++) v.push(50000 * p[3 * n + i])
      for (let i = 0; i < 4; i++) v.push(32767 * q[4 * n + i])
    }
    v.push(50 * r.x, 50 * r.y, 50 * r.z, 32767, 0, 0, 0)
    const pads = Array.from(this.s.pads, (id) =>
      Array.from(this.data.geom_xpos.slice(3 * id, 3 * id + 3), (x) => 1000 * x),
    )
    return {
      t: [0],
      count: 7,
      v,
      pads,
      vertices: Float32Array.from(this.data.flexvert_xpos, (x) => x * 1000),
      edges: this.s.flex.edges,
      side: this.s.flex.side,
      load: [r.pinch],
      limit: this.strength,
      travel: [r.wall],
      peak: [this.worst],
    }
  }
}

export class MassExperiment {
  constructor(mj, station, sleeve, plan, { saveDecisions = false } = {}) {
    this.plan = plan
    this.c = plan.settings
    this.createArm = () => new Flight(mj, station, sleeve, plan)
    this.arms = [this.createArm(), this.createArm()]
    if (saveDecisions) this.saved = new Map()
    this.steps = this.arms[0].carry.length - this.c.split + this.c.fade
    this.reset()
  }
  reset() {
    this.saved?.clear()
    for (const a of this.arms) a.restart()
    this.grams = this.target = 100
    this.fixed = this.c.initial
    this.controller = feedback(this.plan)
    this.k = this.c.start
    this.finish = -1
    this.settled = 0
    this.done = false
    this.last = null
  }
  setWeight(value) {
    if (this.finish >= 0 || !Number.isInteger(value) || value < this.c.low || value > this.c.high)
      throw Error("That weight cannot be set now.")
    this.target = value
  }
  get canPlace() {
    return (
      !this.done &&
      this.finish < 0 &&
      this.k >= this.c.rise + this.c.weigh &&
      this.settled >= this.c.settle &&
      this.grams === this.target
    )
  }
  place() {
    if (!this.canPlace) throw Error("Wait for the weight and lift to settle.")
    this.finish = 0
  }
  tick() {
    if (this.done) throw Error("Restart for a new lift.")
    const { k, c, arms, controller, finish } = this
    if (k >= c.weigh) this.grams = approach(this.grams, this.target, c.rate)
    this.settled = this.grams === this.target ? this.settled + 1 : 0
    // Both arms have the same lead-in, payload and reference movement.
    // After the initial weighing the left arm keeps its target.
    if (k <= c.weigh) this.fixed = controller.goal
    arms[0].step(k, this.fixed, this.grams, finish)
    const sense = arms[1].step(k, controller.goal, this.grams, finish)
    if (k >= 0 && finish < 0) controller.observe(sense)
    if (this.saved && finish < 0 && controller.decision && (k + 1) % 5 === 0)
      this.saved.set(k, arms[1].save(k, this.fixed, controller.goal))
    if (finish >= 0) this.done = ++this.finish >= this.steps
    this.k++
    const report = {
      k,
      finish,
      grams: this.grams,
      target: this.target,
      fixed: this.fixed,
      arms: arms.map((a) => a.row),
      packet: sense.packet,
      signal: finish < 0 ? controller.signal : null,
      decision: controller.decision,
    }
    if (this.done) report.results = arms.map((a) => a.outcome())
    this.last = report
    return report
  }
  view() {
    return this.arms.map((a) => a.view())
  }
  compare(k, target) {
    const sample = this.saved?.get(k)
    if (!sample || !Number.isFinite(target) || target < 9 || target > 21)
      throw Error("Pick a recorded grip and a target from 9 to 21 mrad")
    this.scratch ??= this.createArm()
    const trials = [sample.original, sample.selected, target].map((action) =>
      this.scratch.branch(sample, action),
    )
    return { k, grams: sample.grams, trials }
  }
  dispose() {
    this.scratch?.dispose()
    for (const a of this.arms) a.dispose()
  }
}
