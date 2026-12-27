// Passive material model shared by every grip, including the test lift.
// Compare benchmark/sim/folding.py. Material softening only updates losses.
// The vertical slides have inertia and travel limits. MuJoCo determines
// their motion from contact, gravity and damping at every integration step.
export function setResistance(m, s, strength, peak) {
  const { law, slide_dof: j } = s
  const damage = Math.min(1, Math.max(0, (peak - law.onset_mm) / (law.yield_mm - law.onset_mm)))
  const f = m.dof_frictionloss
  f[j] = strength * (1 - (1 - law.residual) * damage)
  f[j + 1] = f[j + 2] = law.support_N * (1 - damage) + law.folded_N * damage
}

// Hold the same unloaded arm pose during the pinch for all second attempts.
// The jaw continues following its position controller at 100 Hz.
export function pickupPath(p, law) {
  const n = law.wait
  return {
    ...p,
    N: p.N + n,
    rise: [...Array(n).fill(p.rise[0]), ...p.rise],
    np: p.np + 5 * n,
    forceStart: p.forceStart + 5 * n,
    forceEnd: p.forceEnd + 5 * n,
    letgo: p.letgo + 5 * n,
    end_release: p.end_release + 5 * n,
  }
}

// Measure the union of the lower grip band, moving rib and lid. World z
// alone would mistake a tipped or a lifted carton for a change in height.
export function sleeveEnvelope(q, s, wall, yy, zy, zz) {
  const [w, a, b, c] = [q[9], q[10], q[11], q[12]]
  const { base_mm: base, rib_mm: rib, width_mm: width } = s.law
  const [length, girth, full] = s.dims
  const lower = q[14] * 1000,
    upper = q[15] * 1000
  const height = full - (q[14] + q[15]) * 1000
  const xy = 2 * (a * b - w * c),
    xz = 2 * (a * c + w * b),
    yz = 2 * (b * c - w * a)
  const zx = 2 * (a * c - w * b),
    yx = 2 * (a * b + w * c)
  const x = q[6] * 1000 - wall * 0.5 * xy + (height - full) * 0.5 * xz
  const y = q[7] * 1000 - wall * 0.5 * yy + (height - full) * 0.5 * yz
  const z = q[8] * 1000 - wall * 0.5 * zy + (height - full) * 0.5 * zz
  let bottom = Infinity,
    over = false
  for (const [dy, dz, dySize, dzSize] of [
    [-0.5 * wall, (base - full) * 0.5, girth - wall, base],
    [0, base * 0.5 - lower - rib * 0.5, width, rib],
    [0, height - full * 0.5 - rib * 0.5, width, rib],
  ]) {
    const cy = q[7] * 1000 + dy * yy + dz * yz,
      cz = q[8] * 1000 + dy * zy + dz * zz
    const radiusZ = 0.5 * (Math.abs(zx) * length + Math.abs(zy) * dySize + Math.abs(zz) * dzSize)
    const radiusY = 0.5 * (Math.abs(yx) * length + Math.abs(yy) * dySize + Math.abs(yz) * dzSize)
    bottom = Math.min(bottom, cz - radiusZ - s.floor)
    over ||= Math.abs(cy) <= 4 + radiusY
  }
  return {
    x,
    y,
    z,
    wall,
    lower,
    upper,
    height,
    bottom,
    over,
    tilt: (Math.acos(Math.max(-1, Math.min(1, zz))) * 180) / Math.PI,
  }
}
