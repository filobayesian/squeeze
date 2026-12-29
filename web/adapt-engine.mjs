// The same free carton, trajectory and motor servo for every candidate.
// Only the adaptive arm passes measurements back to a high-level policy.
import { Flight } from "./lift-engine.mjs"
import { adaptivePolicy, predict } from "./adapt-policy.mjs"
import { controls, same } from "./adapt-script.mjs"

export const start = [100, 0.7, 4]
export function nextConditions(current, target, settings) {
  return current.map((x, i) =>
    Math.abs(x - target[i]) <= settings.rates[i]
      ? target[i]
      : x + Math.sign(target[i] - x) * settings.rates[i],
  )
}
export function valid(values, settings) {
  return (
    Array.isArray(values) &&
    values.length === 3 &&
    values.every((x, j) => Number.isFinite(x) && x >= settings.bounds[j][0] && x <= settings.bounds[j][1])
  )
}
export class Grip extends Flight {
  constructor(mj, station, sleeve, plan) {
    const xml = sleeve.scene.xml.replace(
      /<option ([^>]*?)tolerance="1e-8"/,
      '<option $1cone="elliptic" impratio="5" tolerance="1e-10"',
    )
    if (!xml.includes('cone="elliptic"')) throw Error("Check carton contact model.")
    super(mj, station, { scene: { ...sleeve.scene, xml } }, plan)
    if (this.model.opt.impratio !== 5) throw Error("Incorrect contact setup.")
  }
  restart() {
    super.restart()
    this.material(start)
    this.previous = this.goal
    this.derivative = 0
    this.marker = null
    this.opening = null
    this.firstLoss = null
    this.firstDent = null
    this.firstCrush = null
    this.minRoom = Infinity
    this.recent = []
  }
  material([grams, mu, limit]) {
    this.setMass(grams)
    this.mu = mu
    this.strength = limit
    this.model.flex_friction[0] = mu
    this.model.eq_solref[0] = 0.009 * Math.sqrt(3 / limit)
  }
  gripperCommand(k, angle) {
    // Common encoder travel stop. A crushed carton must be released above
    // the source rather than carried across in a bottomed-out gripper.
    if (angle * 0.001 <= this.s.law.encoder_stop) this.opening ??= angle * 0.001
    if (this.opening !== null) return (this.opening = Math.min(0.49, this.opening + this.s.law.open_step))
    this.derivative = 0.4 * this.derivative + 0.6 * (this.goal - this.previous)
    this.previous = this.goal
    const pulse = k % 6 >= 3 ? 0.15 : -0.15
    const torque = 0.053 * this.goal + pulse + 2.4 * this.derivative - 4.25 * this.data.qvel[5]
    return Math.max(-0.17, (angle - torque * 20) * 0.001)
  }
  drive(k, force, physical, finish = -1) {
    this.material(physical)
    const { packet, jaw } = this.step(k, force, physical[0], finish)
    const r = this.row
    this.minRoom = Math.min(this.minRoom, this.strength - r.stepPeak)
    if (r.lost) this.firstLoss ??= k
    if (r.wall >= this.s.law.dent_mm) this.firstDent ??= k
    if (r.wall >= this.s.law.crush_mm) this.firstCrush ??= k
    this.recent.push(r.pinch)
    if (this.recent.length > 10) this.recent.shift()
    r.display = this.recent.reduce((s, n) => s + n, 0) / this.recent.length
    r.gap = this.gap()
    return this.observeMotor(k, packet, jaw)
  }
  observeMotor(k, packet, jaw) {
    // Optical baseline only. Motor overrides this sampling operation.
    const r = this.row
    const unit = this.c.tracker_mm
    if (this.marker === null || k % 2 === 0) this.marker = Math.round(r.gap / unit) * unit
    r.marker = this.marker
    r.speed = this.data.qvel[5] * 1000
    return { packet, jaw, speed: r.speed, motor: r.motor, request: this.goal, marker: this.marker }
  }
  outcome() {
    return this.worst >= this.s.law.crush_mm ? "Crushed" : super.outcome()
  }
  saveAt(k) {
    return {
      k,
      physical: [this.grams, this.mu, this.strength],
      goal: this.goal,
      derivative: this.derivative,
      opening: this.opening,
      state: this.snapshotState(),
      rest: this.model.flexedge_length0.slice(),
      gap: this.gap(),
    }
  }
  loadAt(before) {
    this.restart()
    this.material(before.physical)
    this.goal = this.previous = before.goal
    this.opening = before.opening
    this.derivative = before.derivative
    this.model.flexedge_length0.set(before.rest)
    this.mj.mj_setState(this.model, this.data, before.state, this.mode)
    if (!this.snapshotState().every((v, i) => v === before.state[i])) throw Error("Reset failed.")
  }
  branch(before, command, frames = null) {
    this.loadAt(before)
    let held = true,
      slip = 0
    for (let j = 1; j <= this.c.forecast; j++) {
      this.drive(before.k + j, command, before.physical)
      held = held && this.row.held
      slip = Math.max(slip, this.gap() - before.gap)
      if (frames) frames.push({ view: this.view(), held, slip })
    }
    return { action: command, slip, set: this.worst, peak: this.peak, held }
  }
}

// Three independent worlds. Each grip starts at the same airborne checkpoint.
// The interventions go to the dynamics, never to the learned controller.
export class Experiment {
  constructor(
    mj,
    station,
    sleeve,
    plan,
    elbow,
    { saveDecisions = false, Arm = Grip, policy = adaptivePolicy } = {},
  ) {
    this.plan = plan
    this.c = plan.settings
    this.elbow = elbow
    this.createArm = () => new Arm(mj, station, sleeve, plan)
    this.createPolicy = () => policy(plan, elbow)
    this.arms = Array.from({ length: 3 }, this.createArm)
    this.steps = this.arms[0].carry.length - this.c.split + this.c.fade
    if (saveDecisions) this.saved = new Map()
    this.reset()
  }
  reset(first = controls[0]) {
    const { c } = this
    if (!Number.isFinite(first) || first < c.min_grip || first > c.max_grip)
      throw Error("Choose a fixed force between 0.8 and 3.4 N.")
    this.fixed = [first, controls[1]]
    this.saved?.clear()
    for (const a of this.arms) a.restart()
    this.controller = this.createPolicy()
    this.physical = this.target = start
    this.k = c.start
    this.finish = -1
    this.done = false
    this.settled = 0
    this.last = null
  }
  setConditions(values) {
    if (this.finish >= 0 || !valid(values, this.c)) throw Error("Invalid carton settings")
    this.target = values.slice()
  }
  get canPlace() {
    return (
      !this.done &&
      this.finish < 0 &&
      this.k >= this.c.rise + this.c.weigh &&
      this.settled >= this.c.settle &&
      same(this.physical, this.target)
    )
  }
  place() {
    if (!this.canPlace) throw Error("Wait for the lift and material changes to settle.")
    this.finish = 0
  }
  tick() {
    if (this.done) throw Error("Restart for a new lift.")
    const { k, c, arms, controller, finish, fixed } = this
    if (k >= c.weigh) this.physical = nextConditions(this.physical, this.target, c)
    this.settled = same(this.physical, this.target) ? this.settled + 1 : 0
    const requests = k < 0 ? Array(3).fill(c.initial) : [fixed[0], controller.goal, fixed[1]]
    let reading
    for (const [i, a] of arms.entries()) {
      const sample = a.drive(k, requests[i], this.physical, finish)
      if (i === 1) reading = sample
    }
    const before = controller.decision
    if (k >= 0 && finish < 0) controller.observe(reading)
    const update = before !== controller.decision
    const d = controller.decision
    // Each prediction is made AFTER sensing tick k. It can affect k+1 at
    // the earliest. The fixed comparisons start in the centre arm's state.
    if (update) {
      d.k = k
      const request = controller.signal?.alignedRequest ?? reading.request
      d.alternatives = fixed.map((f) =>
        predict(this.plan.response, d.grams, d.mu, d.limit, request, f, d.sliding),
      )
      if (this.saved && !arms[1].lost && arms[1].firstDent === null) {
        const snap = arms[1].saveAt(k)
        this.saved.set(k, { snap, d, request, view: d.slipping ? arms[1].view() : null })
        if (this.saved.size > 2400) this.saved.delete(this.saved.keys().next().value)
      }
    }
    if (finish >= 0) this.done = ++this.finish >= this.steps
    this.k++
    const report = {
      k,
      finish,
      physical: this.physical,
      target: this.target,
      fixed,
      arms: arms.map((a) => a.row),
      requests,
      reading,
      decision: d,
      signal: finish < 0 ? controller.signal : null,
      update,
    }
    if (this.done) report.results = arms.map((a) => a.outcome())
    this.last = report
    return report
  }
  view() {
    return this.arms.map((a) => a.view())
  }
  compare(k, action, playback = false) {
    const sample = this.saved?.get(k)
    if (!sample || !Number.isFinite(action) || action < this.c.min_grip || action > this.c.max_grip)
      throw Error("Pick a recorded, intact grasp and a force between 0.8 and 3.4 N.")
    const { snap, d, view, request } = sample
    if (playback && !view) throw Error("Choose an intact grasp at a slip warning.")
    this.scratch ??= this.createArm()
    const clips = playback ? [0, 1].map(() => [{ view, held: true, slip: 0 }]) : null
    const trials = [action, d.goal, this.fixed[1]].map((f, i) => ({
      expected: predict(this.plan.response, d.grams, d.mu, d.limit, request, f, d.sliding),
      actual: this.scratch.branch(snap, f, clips?.[i]),
    }))
    return { k, physical: snap.physical, trials, ...(playback ? { clips } : {}) }
  }
  dispose() {
    this.scratch?.dispose()
    for (const a of this.arms) a.dispose()
  }
}
