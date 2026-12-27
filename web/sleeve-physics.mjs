// Native MuJoCo flex. The material can retain only the shortening that the
// solver already measured, and only while BOTH finger loads exceed yield.
// No qpos, external forces, spring targets or mesh vertices are set here.
export function resetMesh(m, s, strength) {
  const { law, flex } = s
  m.flexedge_length0.set(flex.rest)
  m.eq_solref[0] = law.reference_s * Math.sqrt(law.reference_N / strength)
}
export function retainCompression(m, d, s, load, strength) {
  if (load <= strength) return
  const alpha = (1 - strength / load) * (1 - Math.exp(-s.law.dt / s.law.relaxation_s))
  const rest = m.flexedge_length0,
    measure = d.flexedge_length
  for (let j = 0; j < rest.length; j++) {
    if (measure[j] < rest[j] && s.flex.limit[j] < rest[j])
      rest[j] = Math.max(s.flex.limit[j], rest[j] + alpha * (measure[j] - rest[j]))
  }
}

// 100 Hz motor controller. The first six joint angles are its only sensors.
// A travel guard reopens the gripper when the two fingers nearly meet.
export function capController(p, law, early = false) {
  let pos = p.entry,
    release,
    opened = null
  return (i, angle, cmd) => {
    if (opened === null && i < law.wait && (angle <= law.encoder_stop || (early && i === law.early)))
      opened = i
    if (opened !== null) pos = Math.min(0.49, pos + law.open_step)
    else if (i >= p.N + p.turn) {
      release ??= angle
      const k = Math.min(1, (i - p.N - p.turn + 1) / (p.finish - p.turn))
      pos = release + (0.49 - release) * k * k * (3 - 2 * k) + 0.015 * (1 - k)
    } else if (i < law.wait - 30) pos = Math.max(law.min_target, p.entry - law.closing_rad_s * 0.01 * (i + 1))
    cmd[5] = pos
    return opened
  }
}
export function pickupPath(p, law) {
  const n = law.wait
  return {
    ...p,
    N: p.N + n,
    turn: p.turn + law.settle,
    finish: p.finish + law.settle,
    rise: [...Array(n).fill(p.rise[0]), ...p.rise],
    np: p.np + 5 * n,
    forceStart: p.forceStart + 5 * n,
    forceEnd: p.forceEnd + 5 * n,
    letgo: p.letgo + 5 * (n + law.settle),
    end_release: p.end_release + 5 * (n + law.settle),
  }
}

// The six cross-edges span the jaw direction at rest. Width is the shortest
// of their current lengths, plus the collision radius on both sides.
// The same measure after a tip cannot be mistaken for a flat package.
export function sleeveEnvelope(m, d, s) {
  const v = d.flexvert_xpos,
    r = s.law.radius_mm
  let x = 0,
    y = 0,
    z = 0,
    lo = Infinity,
    hi = -Infinity,
    bottom = Infinity
  let ux = 0,
    uy = 0,
    uz = 0
  for (let j = 0; j < v.length; j += 3) {
    x += v[j]
    y += v[j + 1]
    z += v[j + 2]
    bottom = Math.min(bottom, v[j + 2])
    lo = Math.min(lo, v[j + 1])
    hi = Math.max(hi, v[j + 1])
    if (j % 9 === 0) {
      ux += v[j + 6] - v[j]
      uy += v[j + 7] - v[j + 1]
      uz += v[j + 8] - v[j + 2]
    }
  }
  const scale = 3000 / v.length
  const rest = m.flexedge_length0,
    actual = d.flexedge_length
  let retained = Infinity,
    gap = Infinity
  for (const k of s.flex.side) {
    retained = Math.min(retained, rest[k])
    gap = Math.min(gap, actual[k])
  }
  return {
    x: x * scale,
    y: y * scale,
    z: z * scale,
    wall: Math.max(0, s.dims[1] - 2 * r - retained * 1000),
    width: gap * 1000 + 2 * r,
    bottom: bottom * 1000 - r - s.floor,
    over: lo * 1000 - r <= 4 && hi * 1000 + r >= -4,
    tilt: (180 / Math.PI) * Math.acos(Math.max(-1, Math.min(1, uz / Math.hypot(ux, uy, uz)))),
  }
}
