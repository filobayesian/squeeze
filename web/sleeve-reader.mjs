// Forward model for this fixture only. Gaussian kernel regression on
// five-frame encoder sums, with linear interpolation in jaw position.
// See benchmark/sleeve_reader.py. There is no material key or force input.
import { interpolate } from "./direct.mjs"

export function readSleeve(observer, model) {
  function read({ lane, ticks }) {
    if (
      lane !== 0 ||
      ticks.length !== 280 ||
      ticks.some((row) => row.length !== 6 || !row.every(Number.isInteger))
    )
      throw Error("Expected six joint encoders for 280 ticks")
    const v = model.columns.map((k) => {
      const a = 5 * Math.floor(k / 6)
      let total = 0
      for (let j = 0; j < 5; j++) total += ticks[a + j][k % 6]
      return total
    })
    const dist = model.x.map((row) => row.reduce((r, x, j) => r + (x - v[j]) ** 2, 0))
    const offset = Math.min(...dist)
    const w = dist.map((d) => Math.exp((offset - d) / (2 * (model.sigma * 5) ** 2)))
    const sum = w.reduce((x, y) => x + y)
    const knots = model.actions.map((a, j) => [
      a,
      ...model.y[0][j].map((_, k) => w.reduce((r, p, i) => r + p * model.y[i][j][k], 0) / sum),
    ])
    const response = []
    const lim = model.limits
    let best = [],
      span = []
    for (let i = 10 * knots[0][0]; i <= 10 * knots.at(-1)[0]; i++) {
      const [a, n, wall, bridge, height, squeeze, ok] = interpolate(knots, i / 10)
      const row = [a, n, wall, bridge, ok, height, squeeze]
      response.push(row)
      if (ok >= lim.success && height >= lim.height && wall <= lim.wall && bridge > lim.clearance) {
        span.push(row)
        if (span.length > best.length) best = span
      } else span = []
    }
    const plan = { policy: "sleeve", response }
    if (best.length - 1 < lim.span * 10)
      return { ...plan, low_mrad: 0, high_mrad: 0, closure_mrad: 0, predicted_N: 0 }
    const selected = best.reduce((prev, row) => (row[1] > prev[1] ? row : prev))
    const [closure_mrad, predicted_N, wall_mm, bridge_mm, , min_height_mm, squeeze_N] = selected
    return {
      ...plan,
      low_mrad: best[0][0],
      high_mrad: best.at(-1)[0],
      closure_mrad,
      predicted_N,
      wall_mm,
      bridge_mm,
      min_height_mm,
      squeeze_N,
    }
  }
  read.startProbe = observer.startProbe
  return read
}
