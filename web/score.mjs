// The grader sees MuJoCo contacts after each integration step. Its only output
// during the probe goes into the visualization. No force or pose feeds the policy.
import { pickupPath } from "./sleeve-physics.mjs"
export const FIXED = 1,
  MOVING = 2,
  SOURCE = 4,
  DOCK = 8,
  WALL = 16,
  STRAY = 32
export const PADS = FIXED | MOVING

export function contactSample(mj, m, d, flags, wrench) {
  const contacts = d.contact
  let bits = 0,
    a = 0,
    b = 0,
    penetration = 0
  try {
    const n = contacts.size()
    for (let k = 0; k < n; k++) {
      const c = contacts.get(k)
      try {
        const g = c.geom,
          signal =
            typeof flags[0] === "number"
              ? g[0] < 0 || g[1] < 0
                ? (flags[Math.max(g[0], g[1])] ?? STRAY)
                : 0
              : flags[g[0]][g[1]]
        bits |= signal
        if (signal === FIXED || signal === MOVING) {
          mj.mj_contactForce(m, d, k, wrench)
          const force = wrench.GetView()[0]
          if (signal === FIXED) a += force
          else b += force
          penetration = Math.max(penetration, -1000 * c.dist)
        }
      } finally {
        c.delete()
      }
    }
  } finally {
    contacts.delete()
  }
  return { bits, a, b, penetration }
}

// Same moving envelope and floor check as benchmark/sim/physics.py.
function envelope(q, s) {
  const i = s.start[0],
    w = q[i + 3],
    a = q[i + 4],
    b = q[i + 5],
    c = q[i + 6]
  const wall = q[s.dent] * 1000
  const yy = 1 - 2 * (a * a + c * c),
    zy = 2 * (b * c + w * a),
    zz = 1 - 2 * (a * a + b * b)
  const x = q[i] * 1000 - wall * (a * b - w * c)
  const y = q[i + 1] * 1000 - 0.5 * wall * yy
  const z = q[i + 2] * 1000 - 0.5 * wall * zy
  const [rx, ry, rz] = [s.dims[0] / 2, (s.dims[1] - wall) / 2, s.dims[2] / 2]
  const bottom = z - (Math.abs(2 * (a * c - w * b)) * rx + Math.abs(zy) * ry + Math.abs(zz) * rz) - s.floor
  const over =
    Math.abs(y) <=
    4 + Math.abs(2 * (a * b + w * c)) * rx + Math.abs(yy) * ry + Math.abs(2 * (b * c - w * a)) * rz
  return { x, y, z, wall, bottom, over, tilt: (Math.acos(Math.max(-1, Math.min(1, zz))) * 180) / Math.PI }
}

export class Grader {
  constructor(s, lane, probe) {
    this.s = s
    this.lane = lane
    this.probe = probe
    this.path = !probe && s.law ? pickupPath(s.paths[lane], s.law) : s.paths[lane]
    this.crushedAt = null
    this.crushContact = 0
    this.minWidth = Infinity
    this.scale = s.law ? s.dt / s.law.dt : 1
    this.overloadAt = null
    this.overloadCount = 0
    this.pinch = 0
    this.openedAt = null
    this.squeeze = 0
    this.highest = -Infinity
    this.offset = probe ? 0 : s.skip
    this.rows = []
    this.maxTilt = 0
    this.tippedAt = null
    this.dentedAt = null
    this.dentContact = 0
    this.peakWall = 0
    this.peakForce = 0
    this.penetration = 0
    this.bits = 0
    this.observed = 0
    this.heldInAir = true
    this.started = false
    this.landed = false
    this.crossed = false
    this.maxLift = -Infinity
    this.maxY = -Infinity
    this.gap = Infinity
    this.atCrossing = null
  }
  add(q, { bits, a, b, penetration }, shape = null, strength = null) {
    const next = shape ?? envelope(q, this.s),
      i = this.rows.length
    const clock = i / this.scale + this.offset
    const at = this.s.law ? i * this.s.law.dt : (i + 1) * this.s.dt
    const { x, y, z, wall, bottom, over } = next
    const held = a > 0.01 && b > 0.01
    this.rows.push({ ...next, bits, held, mean: (a + b) / 2, jaw: q[this.s.q[5]] })
    if (this.s.law) {
      this.highest = Math.max(this.highest, bottom)
      this.minWidth = Math.min(this.minWidth, next.width)
      const load = Math.min(a, b)
      this.pinch = Math.max(this.pinch, load)
      if (load > strength) {
        this.overloadAt ??= at
        this.overloadCount++
      }
      if (!this.probe && clock < this.path.start + this.s.law.wait * 5)
        this.squeeze = Math.max(this.squeeze, load)
      if (this.crushedAt === null && wall >= this.s.law.crush_mm && next.width <= this.s.dims[1] / 2) {
        this.crushedAt = at
        this.crushContact = bits
      }
    }
    this.maxTilt = Math.max(this.maxTilt, next.tilt)
    if (this.tippedAt == null && next.tilt >= 45) this.tippedAt = at
    if (this.dentedAt == null && wall >= this.s.dentLimit) {
      this.dentedAt = at
      this.dentContact = bits
    }
    this.bits |= bits
    this.peakForce = Math.max(this.peakForce, a, b)
    this.penetration = Math.max(this.penetration, penetration)
    this.peakWall = Math.max(this.peakWall, wall)
    if (!this.started && bottom > 2) {
      this.started = true
      this.liftAt = i
    }
    if (
      !this.landed &&
      (this.probe ? i > this.liftAt && bits & SOURCE : (!this.s.law || i > this.liftAt) && bits & DOCK)
    ) {
      this.landed = true
      this.landedAt = clock
    }
    if (this.started && !this.landed && !held) this.heldInAir = false
    if (Math.abs(y) <= 4 && held) this.crossed = true
    if (this.probe || clock >= this.path.np) {
      this.maxLift = Math.max(this.maxLift, bottom)
      this.maxY = Math.max(this.maxY, y)
      if (over) this.gap = Math.min(this.gap, bottom + this.s.floor - this.s.barrier)
    }
    if (clock === this.path.np + this.path.cross) this.atCrossing = bottom
    if (clock >= this.path.forceStart && clock < this.path.forceEnd) this.observed += (a + b) / 2
    if (!Number.isFinite(x + y + z + wall + a + b)) throw Error("Nonfinite simulation output")
  }
  finish(first) {
    const { s, path: p, rows } = this
    const end = rows.at(-1),
      tail = rows.slice(-200 * this.scale)
    const span = (key) => {
      const a = tail.map((r) => r[key])
      return Math.max(...a) - Math.min(...a)
    }
    const upright =
      end.tilt <= 10 && Math.abs(end.bottom) <= 1 && Math.max(span("x"), span("y"), span("z")) < 0.5
    const error = Math.hypot(end.x - s.x[this.lane], end.y - (this.probe ? -s.y : s.y))
    const free = tail.every((r) => !(r.bits & PADS))
    const stable = upright && error <= 15
    const spike = this.peakForce > 20 || this.penetration > 2
    const damaged = this.peakWall >= s.dentLimit || this.crushedAt !== null
    const details = s.law
      ? {
          min_width_mm: this.minWidth,
          final_width_mm: end.width,
          pinch_N: this.pinch,
          overload_s: this.overloadAt,
          overload_duration_s: this.overloadCount * s.law.dt,
          opened_s: this.openedAt,
          crush_s: this.crushedAt,
          source_at_limit: !!(this.dentContact & SOURCE),
          both_at_limit: (this.dentContact & PADS) === PADS,
          source_at_crush: !!(this.crushContact & SOURCE),
          both_at_crush: (this.crushContact & PADS) === PADS,
          at_source: tail.every((r) => r.bits & SOURCE),
          on_green: tail.every((r) => r.bits & DOCK),
          continuous_hold: this.started && this.heldInAir,
          released: free,
          highest_mm: this.highest,
          peak_penetration_mm: this.penetration,
          ...(this.probe
            ? {}
            : {
                squeeze_N: this.squeeze,
                squeezed_on_white:
                  !!(this.crushContact & SOURCE) &&
                  this.crushedAt <= (p.start + s.law.wait * 5 - this.offset) * s.dt,
              }),
        }
      : {}
    if (this.probe) {
      const clear = free && tail.every((r) => r.bits & SOURCE && r.jaw > 0.45)
      const safe =
        clear &&
        stable &&
        !damaged &&
        this.maxLift < 5 &&
        !(this.bits & (STRAY | WALL | DOCK)) &&
        this.heldInAir &&
        !spike
      return { clear, safe, wall_mm: this.peakWall, highest_mm: this.maxLift, ...details }
    }
    const supported = tail.every((r) => r.bits & DOCK)
    const bridge = this.atCrossing
    const feasible = this.gap > 0 && this.gap < Infinity && bridge > s.barrier - s.floor && this.maxY > 10
    const early = !this.landed || this.landedAt >= p.start + 5 * (p.N + p.turn)
    let outcome = "intact"
    if (!first.safe || !first.clear) outcome = "bad probe"
    else if (this.crushedAt !== null) outcome = "crushed"
    else if (damaged) outcome = "dented"
    else if (this.bits & WALL) outcome = "divider"
    else if (this.bits & STRAY) outcome = "other contact"
    else if (!this.crossed) outcome = (s.law ? this.highest : this.maxLift) >= 5 ? "slipped" : "no lift"
    else if (!(this.gap > 0 && this.gap < Infinity)) outcome = "clearance"
    else if (!free) outcome = "still held"
    else if (!feasible || !supported || !stable) outcome = "off target"
    else if (!this.heldInAir) outcome = "lost contact"
    else if (early) outcome = "early opening"
    else if (spike) outcome = "contact spike"
    return {
      outcome,
      ...details,
      held_N: this.observed / ((p.forceEnd - p.forceStart) * this.scale),
      wall_mm: Math.max(this.peakWall, first.wall_mm),
      bridge_mm: bridge,
      landing_error_mm: error,
      peak_N: this.peakForce,
      peak_tilt_deg: this.maxTilt,
      final_tilt_deg: end.tilt,
      tip_s: this.tippedAt,
      wall_limit_s: this.dentedAt,
      dock_at_limit: !!(this.dentContact & DOCK),
      finger_at_limit: !!(this.dentContact & PADS),
      contact_spike: spike,
    }
  }
}
