// Shared action-response equations for the two calibrated controllers.
// The weights and the sensor models are separate in each experiment.
const clip = (x, l, h) => Math.max(l, Math.min(h, x))
export function dense(model, x) {
  let a = x.map((v, i) => clip((v - model.xm[i]) / model.xs[i], -5, 5))
  for (const [i, { w, b }] of model.layers.entries()) {
    a = w.map((row, j) => {
      let z = b[j]
      for (let k = 0; k < a.length; k++) z += a[k] * row[k]
      return i + 1 === model.layers.length ? z : Math.tanh(z)
    })
  }
  return a.map((v, j) => v * model.ys[j] + model.ym[j])
}
export function predict(model, grams, mu, strength, previous, action, sliding = false) {
  const demand = (0.004905 * grams) / mu
  const [slip, wall, peak, lost, mean] = dense(model, [
    demand,
    mu,
    strength,
    previous,
    action,
    demand - action,
    action - strength,
    previous - action,
    ...(model.xm.length === 9 ? [Number(sliding)] : []),
  ])
  return {
    action,
    slip: clip(Math.expm1(slip) / 20, 0, 85),
    set: clip(Math.expm1(wall) / 100, 0, 14),
    peak: Math.max(0, peak),
    lost: clip(lost, 0, 1),
    mean: Math.max(0, mean),
  }
}
export const slipRisk = (v) => v.slip > 1.8 || v.lost >= 0.18
export const dentRisk = (v) => v.set > 0.015
