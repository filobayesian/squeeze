// Diagnostic for the offset estimator used by the browser and the replay.
// The test harness owns timing labels. The estimator receives motor rows.
import { readFileSync } from "node:fs"
import { currentAlignment } from "./motor-policy.mjs"

const windows = JSON.parse(readFileSync(0, "utf8"))
const offsets = [0, 1, 2, 3, 4]
const tests = {}
let seed = 164129
const noise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor((3 * seed) / 4294967296) - 1
}
for (const name of ["clean", "one_bin", "two_sample_mean", "half_rate", "flat"]) {
  const result = { correct: 0, wrong: 0, uncertain: 0, counts: [] }
  for (const lag of offsets) {
    const counts = Array(6).fill(0)
    for (const [i, source] of windows.entries()) {
      if (source.length !== 55) throw Error("Need 50 motor samples and five preceding currents.")
      const rows = source.slice(5).map(([q, u], k) => {
        const index = 5 + k - lag
        const current = source[index][2]
        let value = current
        if (name === "one_bin") value = Math.max(0, current + noise())
        if (name === "two_sample_mean") value = Math.round((current + source[index - 1][2]) / 2)
        if (name === "half_rate") value = source[index - ((i + k) % 2)][2]
        if (name === "flat") value = source[5][2]
        return { position: [0, 0, 0, 0, 0, q], target: [0, 0, 0, 0, 0, u], current: [0, value] }
      })
      const guess = currentAlignment(rows).samples
      counts[guess ?? 5]++
      if (guess === null) result.uncertain++
      else if (guess === lag) result.correct++
      else result.wrong++
    }
    result.counts.push(counts)
  }
  tests[name] = result
}
process.stdout.write(
  JSON.stringify({
    windows: windows.length,
    samples_per_window: 50,
    sample_ms: 10,
    true_lag_samples: offsets,
    estimated_lag_samples: [...offsets, null],
    minimum_correlation: 0.7,
    minimum_margin: 0.15,
    noise_seed: 164129,
    tests,
  }),
)
