import { setResistance } from "./sleeve-physics.mjs"
import { restoreSTL } from "./stl.mjs"
// The only physics is mj_step on the packaged Cyberwave export. The jaw is a
// position actuator. No weld, pose correction or external force is applied.
import { Grader, contactSample } from "./score.mjs"
const TICK = (2 * Math.PI) / 4096
const bound = (v, a, b) => Number.isFinite(v) && v >= a && v <= b
function validate(c) {
  if (
    !bound(c.grams, 55, 180) ||
    !bound(c.mu, 0.155, 0.85) ||
    !bound(c.strength, 0.9, 6) ||
    ![0, 1].includes(c.lane) ||
    !bound(c.dx, -1.3, 1.3) ||
    !bound(c.dy, -0.45, 0.45) ||
    !bound(c.yaw, -0.65, 0.65)
  )
    throw Error("The requested carton is outside the experiment.")
}
// The timestamped poses come from forward kinematics after stepping. A second
// data object is used for display so forward never perturbs the live integrator.
class Clip {
  constructor(mj, m, visual, s) {
    Object.assign(this, { mj, m, visual, s })
    this.ids = Array.from(m.jnt_bodyid)
    if (s.law) {
      // Folding joints deform the printed mesh in the original body's frame.
      this.ids.splice(8, 2)
      this.blocks = s.geoms[0].map((g) => ({
        center: Array.from(m.geom_pos.slice(3 * g, 3 * g + 3), (x) => x * 1000),
        size: Array.from(m.geom_size.slice(3 * g, 3 * g + 3), (x) => x * 2000),
      }))
      this.lower = []
      this.upper = []
      this.height = []
    }
    this.count = this.ids.length
    this.t = []
    this.positions = []
    this.normal = []
    this.peak = []
    if (s.fineReplay) {
      this.travel = []
      this.bottom = []
      this.contact = []
      this.airborne = 0
    }
  }
  record(data, i, grader) {
    const { mj, m, visual, s } = this
    visual.qpos.set(data.qpos)
    mj.mj_kinematics(m, visual)
    const p = visual.xpos,
      q = visual.xquat
    for (const n of this.ids) {
      for (let j = 0; j < 3; j++) this.positions.push(Math.round(5e4 * p[3 * n + j]))
      for (let j = 0; j < 4; j++) this.positions.push(Math.round(32767 * q[4 * n + j]))
    }
    this.t.push(i * s.dt)
    this.normal.push(grader.rows.at(-1).mean)
    this.peak.push(grader.peakWall)
    if (s.fineReplay) {
      const row = grader.rows.at(-1)
      if (s.law) {
        this.lower.push(row.lower)
        this.upper.push(row.upper)
        this.height.push(row.height)
      }
      this.travel.push(row.wall)
      this.bottom.push(row.bottom)
      this.contact.push(row.bits)
      if (row.bits === 0) this.airborne = Math.max(this.airborne, row.bottom)
    }
  }
  result() {
    return {
      t: this.t,
      count: this.count,
      v: new Int16Array(this.positions),
      normal: this.normal,
      peak: this.peak,
      ...(this.s.law
        ? {
            blocks: this.blocks,
            lower: new Float32Array(this.lower),
            upper: new Float32Array(this.upper),
            height: new Float32Array(this.height),
          }
        : {}),
      ...(this.s.fineReplay
        ? {
            travel: new Float32Array(this.travel),
            bottom: new Float32Array(this.bottom),
            contact: new Uint8Array(this.contact),
            airborne: this.airborne,
          }
        : {}),
    }
  }
}
function jawCommand(p, index, mrad) {
  const grip = (i) =>
    p.entry +
    0.003 -
    Math.min(
      mrad * 0.001,
      0.003 + 0.004 * Math.min(1, (i * 0.01) / 0.38) + 0.036 * Math.max(i * 0.01 - 0.62, 0),
    )
  const begin = p.N + p.turn
  if (index < begin) return grip(index)
  const at = grip(begin - 1)
  const k = Math.min(1, (index - begin + 1) / (p.finish - p.turn))
  return at + (0.49 - at) * k * k * (3 - 2 * k) + 0.015 * (1 - k)
}
function testController(read, p, lane) {
  const observer = read.startProbe(lane, p.entry)
  let abort = -1,
    delay = 0,
    release
  return (i, angles, cmd) => {
    if (abort < 0) {
      const probe = observer.advance(i, angles)
      cmd[5] = probe.u
      if (!probe.ready) return
      abort = i
      if (i < 185 && probe.reason === "lift") delay = 62
      release = probe.u
    }
    cmd[5] = Math.min(0.49, release + 0.006 * Math.max(0, i - abort + 1 - delay))
    if (delay && i < p.N) {
      const floor = Math.max(0, abort - 56)
      const lower = i <= abort + delay
      const begin = p.rise[lower ? abort : floor],
        end = p.rise[lower ? floor : p.N - 1]
      const k = lower
        ? Math.min(1, (i - abort) / (delay - 14))
        : Math.max(0, (i - abort - delay - 35) / (p.N - 1 - abort - delay - 35))
      const weight = k * k * (3 - 2 * k)
      for (let j = 0; j < 5; j++) cmd[j] = begin[j] * (1 - weight) + end[j] * weight
    }
  }
}

export class Simulation {
  constructor(mj, s, read) {
    this.mj = mj
    this.s = s
    this.read = read
    if (mj.mj_versionString() !== "3.17.0") throw Error("MuJoCo version mismatch")
    if (!mj.FS.analyzePath("/assets").exists) mj.FS.mkdir("/assets")
    for (const [name, bytes] of Object.entries(s.assets)) {
      if (!/^[a-z0-9_]+\.stl$/i.test(name)) throw Error("Unrecognized mesh")
      mj.FS.writeFile("/assets/" + name, restoreSTL(bytes))
    }
    const m = (this.model = mj.MjModel.from_xml_string(s.xml))
    if (
      m.nq !== (s.law ? 23 : 21) ||
      m.nu !== 7 ||
      m.njnt !== (s.law ? 11 : 9) ||
      m.neq ||
      m.opt.timestep !== 0.002 ||
      s.ctrl.some((k, i) => i !== k) ||
      s.unused[0] !== 6
    )
      throw Error("Incompatible SO-101 export")
    this.data = new mj.MjData(m)
    this.visual = new mj.MjData(m)
    this.nominal = m.qpos0.slice()
    this.mass = m.body_mass.slice()
    this.inertia = m.body_inertia.slice()
    this.wrench = new mj.DoubleBuffer(6)
    this.mode = mj.mjtState.mjSTATE_INTEGRATION.value
    this.buffer = new mj.DoubleBuffer(mj.mj_stateSize(m, this.mode))
  }
  dispose() {
    for (const v of [this.buffer, this.wrench, this.data, this.visual, this.model]) v.delete()
  }
  reset(c) {
    validate(c)
    const { mj, s, model: m, data: d } = this
    const ratio = c.grams / 1000 / s.mass
    this.lane = c.lane
    this.snapshot = null
    for (const n of s.cargo) {
      m.body_mass[n] = this.mass[n] * ratio
      for (let k = 3 * n; k < 3 * n + 3; k++) m.body_inertia[k] = this.inertia[k] * ratio
    }
    if (s.law) {
      if (c.lane !== 0 || !s.fineReplay)
        throw Error("Folding carton requires the first lane and a full trace.")
      this.strength = c.strength
      setResistance(m, s, this.strength, 0)
    } else m.dof_frictionloss[s.slide_dof] = c.strength
    for (const n of s.geoms[0]) {
      m.geom_priority[n] = 4
      m.geom_friction[3 * n] = c.mu
      for (let j = 0; j < 2; j++) m.geom_solref[2 * n + j] = m.geom_solref[2 * s.pads[0] + j]
      for (let j = 0; j < 5; j++) m.geom_solimp[5 * n + j] = m.geom_solimp[5 * s.pads[0] + j]
    }
    m.qpos0.set(this.nominal)
    for (let i = 0; i < 2; i++) {
      const offset = s.start[i ^ c.lane]
      m.qpos0[offset] = this.nominal[s.start[i]] + c.dx / 1000
      m.qpos0[offset + 1] += c.dy / 1000
      if (c.yaw) {
        const a = (c.yaw * Math.PI) / 180 / 2
        m.qpos0.set([Math.cos(a), 0, 0, Math.sin(a)], offset + 3)
      }
    }
    mj.mj_setConst(m, d)
    mj.mj_resetData(m, d)
  }
  snapshotState() {
    this.mj.mj_getState(this.model, this.data, this.buffer, this.mode)
    return Array.from(this.buffer.GetView())
  }
  pass(probe, mrad = 0, playback = true) {
    const { s, mj, model: m, data: d, lane, read } = this
    const grader = new Grader(s, lane, probe)
    let peak = probe ? 0 : this.first.wall_mm
    if (s.law) setResistance(m, s, this.strength, peak)
    const p = grader.path,
      flags = s.flags[lane]
    const pre = probe ? p.pre : p.pre.slice(s.skip / 5)
    const commands = [...pre, ...p.rise, ...(probe ? p.withdraw : p.carry)]
    const control = probe ? testController(read, p, lane) : null
    const ticks = [],
      clip = playback ? new Clip(mj, m, this.visual, s) : null
    const start = d.time
    let j = 0
    for (let step = 0; step < commands.length; step++) {
      const cmd = commands[step].slice()
      const i = step - pre.length
      if (i >= 0) {
        if (probe) {
          const encoded = s.q.map((k) => Math.round(d.qpos[k] / TICK))
          if (i < 280) ticks.push(encoded)
          control(
            i,
            encoded.map((n) => n * TICK),
            cmd,
          )
        } else cmd[5] = jawCommand(p, i, mrad)
      }
      if (cmd[6] !== 0 || !cmd.every(Number.isFinite)) throw Error("Invalid actuator target")
      d.ctrl.set(cmd)
      for (let f = 0; f < 5; f++) {
        mj.mj_step(m, d)
        if (d.actuator_force[6] !== 0) throw Error("Unexpected carton actuation")
        grader.add(d.qpos, contactSample(mj, m, d, flags, this.wrench))
        if (s.law && peak < s.law.yield_mm && grader.peakWall > peak) {
          peak = grader.peakWall
          if (peak > s.law.onset_mm) setResistance(m, s, this.strength, peak)
        }
        ++j
        if (clip && (s.fineReplay || j === 1 || j % 10 === 0 || j === 5 * commands.length))
          clip.record(d, j, grader)
      }
    }
    if (!Number.isFinite(d.time) || Math.abs(d.time - start - j * s.dt) > 1e-8)
      throw Error("Simulation clock mismatch")
    return { result: grader.finish(this.first), clip: clip?.result(), ticks }
  }
  probe(c, playback = true) {
    this.reset(c)
    const { result, clip, ticks } = this.pass(true, 0, playback)
    this.first = result
    this.snapshot = this.snapshotState()
    const packet = { lane: c.lane, ticks }
    const plan = this.read(packet)
    return { first: result, clip, packet, plan }
  }
  pick(mrad, playback = true) {
    if (!this.snapshot) throw Error("Probe the carton first")
    if (!bound(mrad, 5, 56)) throw Error("Use a valid jaw position in milliradians")
    this.mj.mj_setState(this.model, this.data, this.snapshot, this.mode)
    const restored = this.snapshotState()
    if (!restored.every((v, i) => v === this.snapshot[i])) throw Error("Failed to restore release state")
    const { result, clip } = this.pass(false, mrad, playback)
    return { f: mrad, ...result, clip }
  }
}
