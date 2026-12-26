// Invert the predicted continuous response after the forward model has returned.
// The external load request never enters the probe or the forward model.
export function inside(jaw) {
  return jaw.closure ? jaw.curve.filter((row) => row[0] > jaw.lo && row[0] < jaw.hi) : []
}
export function forceLimits(jaw) {
  const values = inside(jaw).map((row) => row[1])
  return values.length ? [Math.min(...values), Math.max(...values)] : null
}
export function requestAngle(jaw, goal) {
  if (!Number.isFinite(goal) || goal <= 0) return 0
  const allowed = inside(jaw),
    center = (jaw.lo + jaw.hi) / 2
  let nearest = 0,
    best = Infinity
  for (let i = 1; i < allowed.length; i++) {
    const [xa, a] = allowed[i - 1],
      [xb, b] = allowed[i]
    if ((a - goal) * (b - goal) > 0) continue
    const x = a === b ? xa : xa + ((goal - a) / (b - a)) * (xb - xa)
    if (Math.abs(x - center) < best) {
      best = Math.abs(x - center)
      nearest = x
    }
  }
  return nearest
}
export function interpolate(rows, x) {
  if (x < rows[0][0] || x > rows.at(-1)[0]) return null
  const i = rows.findIndex((y) => y[0] >= x)
  if (i < 1) return rows[0]
  const a = rows[i - 1],
    b = rows[i],
    u = (x - a[0]) / (b[0] - a[0])
  return a.map((v, k) => (1 - u) * v + u * b[k])
}
