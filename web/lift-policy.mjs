// FACTR 2 inspired, elbow only. The simulator makes one observation every
// 10 ms. Only the motor packet enters this module. The load slider, body
// masses, pad forces, contacts and carton motion belong to the other side.
const logistic = (x) => 1 / (1 + Math.exp(-x))
const clamp = (x, low, high) => Math.max(low, Math.min(high, x))

export function freeElbow(model) {
  const { mean, scale, head, bias, intercept, history, hidden: n } = model
  const rows = 4 * n
  const past = []
  const R = new Float64Array(model.recurrent.flat())
  const U = new Float64Array(model.input.flat())
  const h = new Float64Array(n),
    cell = new Float64Array(n),
    z = new Float64Array(rows)
  return function predict(motors) {
    // Unlike the hardware paper, omit tracking error. MuJoCo's ideal
    // servo equation would leak the measured motor torque through it.
    const input = motors.slice(0, 9)
    input.push(Math.tanh(2000 * (input[4] - input[7])), Math.tanh(2000 * input[4]))
    for (let i = 0; i < 11; i++) input[i] = (input[i] - mean[i]) / scale[i]
    const embed = new Float64Array(rows)
    for (let i = 0; i < rows; i++) {
      let total = bias[i]
      for (let j = 0; j < 11; j++) total += U[i * 11 + j] * input[j]
      embed[i] = total
    }
    past.push(embed)
    if (past.length < history) return null
    if (past.length > history) past.shift()
    // Sliding window with zero initial hidden state, as in NEXT.
    h.fill(0)
    cell.fill(0)
    for (const x of past) {
      for (let i = 0; i < rows; i++) {
        let total = x[i]
        for (let j = 0; j < n; j++) total += R[i * n + j] * h[j]
        z[i] = total
      }
      for (let j = 0; j < n; j++) {
        cell[j] = logistic(z[j + n]) * cell[j] + logistic(z[j]) * Math.tanh(z[j + 2 * n])
        h[j] = logistic(z[j + 3 * n]) * Math.tanh(cell[j])
      }
    }
    let out = intercept
    for (let i = 0; i < n; i++) out += h[i] * head[i]
    return out * scale[11] + mean[11]
  }
}

function median(x) {
  const a = x.slice().sort((i, j) => i - j)
  const k = a.length >> 1
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2
}
export function sense(elbow) {
  const next = freeElbow(elbow)
  const recent = []
  return (packet) => {
    if (packet.length !== 10 || !packet.every(Number.isFinite)) throw Error("Missing elbow motor observation")
    const free = next(packet)
    if (free === null) return null
    const measured = packet[9]
    const v = packet[4],
      start = v - packet[7]
    // Avoid the stick-slip reversals where static friction masks small
    // payloads. Positive load is the magnitude opposing this lift.
    recent.push(Math.abs(v) > 0.003 && Math.abs(start) > 0.003 && start * v > 0 ? free - measured : null)
    if (recent.length > 20) recent.shift()
    const valid = recent.filter((x) => x !== null)
    if (valid.length < 3) return null
    return { free, measured, residual: measured - free, load: median(valid) }
  }
}

// Same response-curve estimator as the original sleeve reader. The
// interventions are now short branches from in-flight grasps.
export function forecast(model, load, jaw, pitch) {
  const input = [load, jaw, pitch]
  const ds = model.x.map((row) => row.reduce((r, x, i) => r + ((x - input[i]) / model.widths[i]) ** 2, 0))
  const near = Math.min(...ds)
  const weights = ds.map((v) => Math.exp((near - v) / 2))
  const sum = weights.reduce((a, b) => a + b)
  return model.actions.map((action, i) => {
    const out = [action, 0, 0, 0, 0, 0]
    for (let j = 0; j < weights.length; j++) {
      const w = weights[j] / sum
      if (w < 1e-10) continue
      const row = model.y[j][i]
      for (let t = 0; t < row.length; t++) out[t + 1] += w * row[t]
    }
    return out
  })
}
export function interpolate(curve, goal) {
  const i = clamp(Math.floor((goal - curve[0][0]) / (curve[1][0] - curve[0][0])), 0, curve.length - 2)
  const a = curve[i],
    b = curve[i + 1],
    u = clamp((goal - a[0]) / (b[0] - a[0]), 0, 1)
  return a.map((v, j) => v + u * (b[j] - v))
}

// Work inward from the lightest admissible grip. A small angular reserve
// covers the response delay. Here a smaller target closes the fingers.
export function choose(curve) {
  let firm = Infinity,
    light = -Infinity
  for (let i = 90; i <= 210; i++) {
    const [a, slip, wall, , , lost] = interpolate(curve, i / 10)
    if (slip <= 0.16 && wall < 0.025 && lost <= 0.01) {
      firm = Math.min(firm, a)
      light = Math.max(light, a)
    }
  }
  if (light < firm) return null
  return { firm, light, selected: Math.max(firm, light - 1.25) }
}

export function feedback({ elbow, response, settings }) {
  const read = sense(elbow)
  let count = 0,
    last = null,
    reference = null
  return {
    goal: settings.initial,
    signal: null,
    decision: null,
    observe({ packet, jaw }) {
      count++
      const signal = read(packet)
      if (!signal) return
      this.signal = signal
      if (count % 5 !== 0) return
      const { load } = signal
      const curve = forecast(response, load, jaw, packet[1])
      const range = choose(curve)
      if (count <= settings.weigh) reference = last = load
      else if (Math.abs(load - reference) < 9) {
        this.goal = settings.initial
        last = reference
      } else if (range && (Math.abs(load - last) > 5 || this.goal > range.light || this.goal < range.firm)) {
        if (Math.abs(this.goal - range.selected) >= 0.21) this.goal = range.selected
        last = load
      }
      this.decision = { load, range, goal: this.goal, curve }
    },
  }
}
