// Online policy. Its interface contains only joint signals, its own servo
// request, and the quantized position of a tracked mark between the fingers.
// All scores, contacts and interventions are in adapt-engine, downstream.
import { sense } from "./lift-policy.mjs"
const clip = (x, l, h) => Math.max(l, Math.min(h, x))
const mix = (x, y, n) => (x == null ? y : x + n * (y - x))
import { dense, predict, slipRisk, dentRisk } from "./grip-model.mjs"
export { predict, slipRisk, dentRisk }

export function inputs(history, load) {
  const average = (key, offset = 0) => {
    let sum = 0
    for (let i = 0; i < 6; i++) sum += history.at(-i - offset - 1)[key]
    return sum / 6
  }
  const jaw = average("jaw"),
    force = average("request"),
    position = average("marker")
  return [
    load,
    jaw,
    force,
    average("speed"),
    average("motor"),
    jaw - average("jaw", 12),
    force - average("request", 12),
    position,
    position - average("marker", 6),
    position - average("marker", 18),
  ]
}

export function adaptivePolicy({ settings, observer, response }, elbow) {
  const read = sense(elbow)
  const history = []
  let count = 0,
    grams,
    limit,
    quiet = 0
  // A prior for a grasp that has not moved. With static friction there is no
  // direct observation of the coefficient. Revise this on incipient slip.
  let mu = 0.6
  return {
    goal: settings.initial,
    decision: null,
    signal: null,
    observe(reading) {
      const signal = read(reading.packet)
      history.push(reading)
      if (history.length > 24) history.shift()
      count++
      if (!signal) return
      this.signal = signal
      if (count < 36 || count % 6) return
      const x = inputs(history, signal.load)
      const [b, pinch] = dense(observer.wall, x.slice(0, 8))
      const [slope, bias] = observer.scale
      grams = mix(grams, clip(signal.load * slope + bias, 76, 185), 0.48)
      const drift = x[9]
      const motion = Math.abs(x[6])
      limit = mix(limit, clip(b, 1.35, 4.6), motion > 0.14 ? 0.08 : 0.5)
      const slipping = drift > 0.046 && x[8] > -0.005
      if (slipping) {
        const [grip] = dense(observer.traction, x)
        mu = mix(mu, clip(grip, 0.21, 0.78), grip < mu ? 0.8 : 0.18)
        quiet = 0
      } else if (++quiet > 7) {
        // A cautious re-test after motion has stopped. Lower the pressure
        // in small increments. New drift immediately ends the test.
        mu = Math.min(0.6, mu + 0.011)
      }
      const curve = settings.actions.map((a) => predict(response, grams, mu, limit, reading.request, a))
      const ok = (p) => !slipRisk(p) && !dentRisk(p)
      // Use one contiguous band. Never silently span an unsafe candidate.
      const bands = []
      for (let j = 0; j < curve.length; j++) {
        if (!ok(curve[j])) continue
        if (!j || !ok(curve[j - 1])) bands.push([])
        bands.at(-1).push(curve[j])
      }
      const safe = bands.sort((a, b) => b.length - a.length)[0] ?? []
      const low = safe.at(0)?.action ?? null,
        high = safe.at(-1)?.action ?? null
      let action =
        low === null
          ? (curve.filter((p) => !dentRisk(p)).at(-1)?.action ?? settings.min_grip)
          : low + (high - low) * 0.4
      action = clip(Math.round(action * 20) / 20, settings.min_grip, settings.max_grip)
      if (low !== null && Math.abs(this.goal - action) <= 0.075 && this.goal >= low && this.goal <= high)
        action = this.goal
      // Check the rounded command too. The servo can interpolate between
      // the 0.1 N training actions using 0.05 N increments.
      let choice = predict(response, grams, mu, limit, reading.request, action)
      if (safe.length && !ok(choice))
        choice = safe.reduce((p, q) => (Math.abs(q.action - action) < Math.abs(p.action - action) ? q : p))
      this.goal = choice.action
      this.decision = { grams, mu, limit, pinch, drift, slipping, low, high, goal: this.goal, choice, curve }
    },
  }
}
