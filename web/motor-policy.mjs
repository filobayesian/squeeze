// Pure motor-log replay. No scene, timestamps, material values, pose,
// optical offsets, force sensors or access to the simulator.
import { dense, predict, slipRisk, dentRisk } from "./grip-model.mjs"

const clip = (x, l, h) => Math.max(l, Math.min(h, x))
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
const mix = (x, y, n) => (x == null ? y : x + n * (y - x))
const sigmoid = (x) => 1 / (1 + Math.exp(-x))

// Unloaded prediction from the past commands, excluding tracking error
// and measured current. Zero state on each 36-command LSTM window.
export function emptyArm(model) {
  const { hidden: n, history, xm, xs, ym, ys, bias, head, intercept } = model
  const U = Float64Array.from(model.input.flat())
  const R = Float64Array.from(model.recurrent.flat())
  const h = new Float64Array(n),
    cell = new Float64Array(n),
    z = new Float64Array(n * 4)
  return function forecast(commands) {
    h.fill(0)
    cell.fill(0)
    for (let i = commands.length - history; i < commands.length; i++) {
      const now = commands[i]
      const delta = (j, k) => now[k] - commands[i - j][k]
      const x = [
        ...now.slice(1, 4),
        delta(1, 1),
        delta(1, 2),
        delta(1, 3),
        delta(5, 1),
        delta(5, 2),
        delta(5, 3),
        delta(10, 2),
        delta(20, 2),
      ]
      for (let j = 0; j < x.length; j++) x[j] = (x[j] - xm[j]) / xs[j]
      for (let j = 0; j < 4 * n; j++) {
        let v = bias[j]
        for (let l = 0; l < x.length; l++) v += x[l] * U[j * x.length + l]
        for (let l = 0; l < n; l++) v += h[l] * R[j * n + l]
        z[j] = v
      }
      for (let j = 0; j < n; j++) {
        cell[j] = sigmoid(z[j + n]) * cell[j] + sigmoid(z[j]) * Math.tanh(z[j + 2 * n])
        h[j] = sigmoid(z[j + 3 * n]) * Math.tanh(cell[j])
      }
    }
    return head.map((row, j) => row.reduce((v, w, k) => v + w * h[k], intercept[j]) * ys[j] + ym[j])
  }
}

function pulse(h) {
  const close = h.slice(5)
  const compensated = close.map((r) => r.target[5] + r.current[1] * (0.01 / ((50 * Math.PI) / 2048)))
  return [
    mean(h.map((r) => r.request)),
    mean(h.map((r) => r.position[5])),
    mean(h.map((r) => r.target[5])),
    mean(close.map((r) => r.current[1])),
    mean(h.slice(0, 5).map((r) => r.current[1])),
    mean(compensated),
    h[9].position[5] - h[4].position[5],
    compensated[4] - compensated[0],
    h[9].request - h[0].request,
    mean(compensated.slice(2)),
    mean(h.slice(7).map((r) => r.current[1])),
    mean(h.slice(7).map((r) => r.target[5])),
    mean(h.slice(7).map((r) => r.position[5])),
  ]
}
export function motorFeatures(h, grams) {
  const cycles = Array.from({ length: 6 }, (_, i) => pulse(h.slice(i * 10, i * 10 + 10)))
  const now = cycles[5]
  const x = [grams, ...now.slice(0, 9)]
  for (const n of [1, 2, 4]) for (let j = 0; j < 6; j++) x.push(now[j] - cycles[5 - n][j])
  x.push(now[5] - mean(cycles.slice(3).map((c) => c[5])), now[5] - now[1])
  const smooth = (j) => mean(cycles.slice(3).map((c) => c[j]))
  const drift = (j) => smooth(j) - mean(cycles.slice(0, 3).map((c) => c[j]))
  const trend = (j) => (now[j] + cycles[4][j] - cycles[3][j] - cycles[2][j]) / 2
  for (let j = 0; j < 6; j++) x.push(drift(j))
  for (let j = 0; j < 6; j++) x.push(trend(j))
  for (let j = 0; j < 5; j++) x.push(now[j] - smooth(j))
  for (const f of [(j) => now[j], drift, trend, (j) => now[j] - cycles[4][j]])
    for (let j = 9; j < 13; j++) x.push(f(j))
  const close = h.slice(-5)
  x.push(
    ...close.map((r) => r.target[5] - r.position[5]),
    ...close.map((r) => r.current[1]),
    ...close.map((r) => r.target[5] + r.current[1] * (0.01 / ((50 * Math.PI) / 2048)) - now[1]),
  )
  return x
}

function band(curve) {
  const safe = (p) => !slipRisk(p) && !dentRisk(p)
  let current = [],
    best = []
  for (const p of curve) {
    if (!safe(p)) {
      current = []
      continue
    }
    current.push(p)
    if (current.length > best.length) best = current
  }
  return best
}

function select(model, grams, mu, limit, request, prior, grip, sliding) {
  const evalGrip = (a) => predict(model.response, grams, mu, limit, request, a, sliding)
  const curve = model.settings.actions.map(evalGrip)
  const candidates = band(curve)
  const low = candidates[0]?.action ?? null,
    high = candidates.at(-1)?.action ?? null
  const softness = clip((3.7 - limit) / 0.6, 0, 1)
  let value =
    low === null
      ? (curve.filter((p) => !dentRisk(p)).at(-1)?.action ?? 0.8)
      : low + (high - low) * (grip ? 0.8 - 0.22 * softness : 0.5 - 0.12 * softness)
  value = Math.round(value * 20) / 20
  if (low !== null && prior >= low && prior <= high && Math.abs(value - prior) < 0.0999) value = prior
  let choice = evalGrip(value)
  if (candidates.length && (slipRisk(choice) || dentRisk(choice))) {
    choice = candidates.reduce((p, q) => (Math.abs(p.action - value) < Math.abs(q.action - value) ? p : q))
  }
  return { curve, choice, low, high, goal: choice.action }
}

export function motorModels({ settings: { initial, actions }, observer, empty, response }) {
  return { settings: { initial, actions }, observer, empty, response }
}

// Estimate the relative offset between current and the gripper's tracking
// error from five probe cycles. Never consult step time or a scene profile.
// A weak or ambiguous peak leaves the stream unchanged.
export function currentAlignment(rows) {
  if (rows.length < 50) throw Error("Need five complete pulses for timing.")
  const window = rows.slice(0, 50)
  const error = window.map((r) => Math.abs(r.position[5] - r.target[5]))
  const effort = window.slice(4).map((r) => r.current[1])
  const centre = mean(effort)
  const scores = Array.from({ length: 5 }, (_, lag) => {
    const x = error.slice(4 - lag, 50 - lag)
    const average = mean(x)
    let xy = 0,
      xx = 0,
      yy = 0
    for (let i = 0; i < x.length; i++) {
      const dx = x[i] - average,
        dy = effort[i] - centre
      xy += dx * dy
      xx += dx * dx
      yy += dy * dy
    }
    return xx && yy ? xy / Math.sqrt(xx * yy) : 0
  })
  const [best, next] = scores.slice().sort((a, b) => b - a)
  const samples = best >= 0.7 && best - next >= 0.15 ? scores.indexOf(best) : null
  return { samples, scores }
}

export function motorPolicy(model, options = {}) {
  const { observer, settings } = model
  const free = emptyArm(model.empty)
  const history = []
  const positionsOnly = !!options.positionsOnly
  const head = positionsOnly ? observer.encoder : observer.full
  const { wall: compliance } = head
  const pending = options.alignCurrent && !positionsOnly ? [] : null
  let alignment
  let count = 0,
    grams,
    limit,
    mu = 0.6,
    ttl = 0,
    previousScore = 0
  return {
    goal: settings.initial,
    signal: null,
    decision: null,
    observe(reading) {
      const { position, target, request } = reading
      const current = positionsOnly ? [0, 0] : reading.current
      for (const [array, n] of [
        [position, 6],
        [target, 6],
        [current, 2],
      ])
        if (array.length !== n || !array.every(Number.isSafeInteger)) throw Error("Incomplete motor packet.")
      if (!Number.isFinite(request) || current.some((v) => v < 0))
        throw Error("Invalid motor request or current.")
      const row = { position, target, current, request }
      if (pending) {
        pending.push(row)
        if (!alignment) {
          if (pending.length < 50) return
          alignment = currentAlignment(pending)
        }
        // Keep the latest positions pending until the associated current
        // arrives. The first 50 packets are processed before any decisions.
        const lag = alignment.samples ?? 0
        while (pending.length > lag) {
          const measured = pending[lag].current
          history.push({ ...pending.shift(), current: measured })
          count++
        }
      } else {
        history.push(row)
        count++
      }
      if (history.length > 60) history.shift()
      if (count < 60 || count % 10) return
      const predicted = free(history.map((r) => r.target))
      const last = history.slice(-10)
      const measured = mean(last.map((r) => r.current[0]))
      const error = mean(last.map((r) => r.position[2] - r.target[2]))
      const load = measured - predicted[0]
      const [m, b] = observer.scales[0].coeff
      const [p, q] = observer.scales[1].coeff
      const positionEstimate = p * (error - predicted[1]) + q
      const estimate = clip(
        positionEstimate + (positionsOnly ? 0 : 0.8 * clip(m * load + b - positionEstimate, -12, 12)),
        76,
        185,
      )
      this.signal = { free: predicted[0], measured, load, grams: estimate, positionEstimate }
      if (alignment) {
        this.signal.alignment = alignment
        this.signal.alignedRequest = history.at(-1).request
      }
      grams = mix(grams, estimate, 0.38)
      const all = motorFeatures(history, estimate)
      const x = [estimate, ...head.fields.map((i) => all[i + 1])]
      const [wall, pinch] = dense(compliance, x.slice(0, compliance.xm.length))
      // A single noisy pulse should not overturn the previous reading.
      const rawScore = clip(dense(head.detect, x)[0], 0, 1)
      const score = 0.65 * rawScore + 0.35 * previousScore
      previousScore = rawScore
      const slipping = score >= 0.55
      const sliding = slipping && !options.disableSlip
      const moving = Math.abs(all[10]) > 0.13
      if (!sliding || !limit)
        limit = mix(limit, clip(wall, 1.35, 4.6), moving ? 0.1 : wall < limit ? 0.62 : 0.36)
      if (sliding) {
        const [grip] = dense(head.traction, x.slice(0, head.traction.xm.length))
        mu = Math.min(mu, clip(grip - 0.025, 0.22, 0.68))
        ttl = 35
      } else if (ttl > 0) ttl--
      else mu = Math.min(0.6, mu + 0.012)
      // A force request can be changing between the measured and arrival
      // ticks. Pass the request from the same sample as the motor readings.
      const d = select(model, grams, mu, limit, history.at(-1).request, this.goal, ttl > 0, sliding)
      this.goal = d.goal
      this.decision = {
        ...d,
        grams,
        mu,
        limit,
        pinch,
        rawScore,
        score,
        slipping,
        sliding,
        protecting: ttl > 0,
      }
    },
  }
}
