// A replay changes the presentation clock, never a simulation step. The two
// panes share a clock, including when a user edits the material or grip.
import { DOCK, PADS, SOURCE, WALL } from "./score.mjs"

export const timings = {
  probe: [
    [0, 2.77],
    [0.7, 3.8],
    [1.3, 4.78],
    [2.25, 5.25],
    [2.82, 5.57],
    [3.4, 6.03],
    [4.15, 7.15],
    [5, 8.45],
  ],
  chosen: [
    [0, 10.22],
    [0.83, 11.44],
    [1.65, 13.07],
    [2.06, 14.4],
    [2.82, 14.94],
    [3.1, 15.3],
    [3.73, 15.83],
    [4.3, 16.46],
    [5.16, 17.41],
    [5.8, 18.19],
    [6.5, 19.28],
    [7, 20.86],
  ],
  swap: [
    [0, 10.22],
    [0.74, 11.44],
    [1.45, 13.89],
    [2.1, 14.52],
    [2.56, 14.735],
    [3.9, 14.838],
    [4.46, 15.21],
    [5.1, 15.83],
    [5.9, 16.46],
    [6.7, 17.63],
    [7.2, 18.004],
    [8.04, 18.06],
    [8.7, 18.36],
    [9.4, 19.2],
    [10, 20.86],
  ],
}

export function inspectMoment(runs, offset) {
  // Select a close-up only for a clear, measured event. A divider hit, an
  // unsafe probe and an ordinary missed delivery keep the whole view.
  if (!runs.every(Boolean) || runs.some((r) => r.contact_spike) || !runs.some((r) => r.outcome === "intact"))
    return null
  if (runs.some((r) => r.clip?.height)) {
    const pressed = runs.find(
      (r) =>
        r.outcome === "crushed" &&
        r.squeezed_on_white &&
        r.source_at_limit &&
        r.both_at_limit &&
        r.wall_limit_s > 2.66,
    )
    if (!pressed) return null
    const t = offset + pressed.wall_limit_s
    // Close-only replay ends before takeoff. The ordinary comparison shows
    // the whole pickup including the two final contact locations.
    return {
      key: "crush",
      t,
      points: [
        [0, t - 0.65],
        [0.74, t - 0.035],
        [4.05, t + 0.24],
        [4.64, t + 0.42],
      ],
    }
  }
  const damage = runs.find((r) => r.outcome === "dented" && r.dock_at_limit && r.wall_limit_s !== null)
  if (damage) {
    const t = offset + damage.wall_limit_s
    if (t > 16.9 && t < 19.7)
      return {
        key: "landing",
        t,
        points: [
          [0, Math.max(16.55, t - 1.27)],
          [0.85, t - 0.43],
          [1.65, t - 0.09],
          [2.4, t - 0.027],
          [3.42, t + 0.042],
          [4.16, t + 0.22],
          [4.9, t + 0.81],
          [5.8, 20.86],
        ],
      }
  }
  const drop = runs.find((r) => r.outcome === "slipped")
  if (drop) {
    const c = drop.clip
    const k = c.contact.findIndex((v, j) => v === 0 && c.bottom[j] > 1)
    if (k >= 0) {
      const t = offset + c.t[k]
      if (t > 13.6 && t < 15.32)
        return {
          key: "lift",
          t,
          points: [
            [0, t - 0.86],
            [0.8, t - 0.3],
            [1.55, t - 0.038],
            [2.05, t],
            [3.72, t + 0.096],
            [4.2, t + 0.25],
            [4.76, t + 0.66],
            [5.55, 16.38],
            [6.32, 18.03],
            [6.96, 19.2],
            [7.5, 20.86],
          ],
        }
    }
  }
  return null
}
export function timeAt(points, t) {
  for (let i = 1; i < points.length; i++) {
    const [x, a] = points[i - 1],
      [y, b] = points[i]
    if (t <= y) return a + (b - a) * Math.max(0, (t - x) / (y - x))
  }
  return points.at(-1)[1]
}
export function position(clip, k) {
  const flags = clip.contact[k]
  if (flags & WALL) return ["Divider", "bad"]
  if (flags & DOCK) return ["Green pad", "goal"]
  if (flags & SOURCE) return ["White pad", "source"]
  if (flags & PADS) return ["In grip", "grip"]
  if (flags === 0 && clip.bottom[k] > 1) return ["Free fall", "bad"]
  return ["", ""]
}
export function mm(value) {
  // Don't round a sub-threshold result up to a displayed dent.
  if (value < 1 && value >= 0.995) return "<1.00"
  return Math.max(0, value).toFixed(2)
}

// Signed world position of the carton body in millimetres. The replay encodes
// body translations in 1/50 mm units. Lane 0 runs from y=-77 to y=+77.
export function routePosition(clip, k) {
  const y = clip.v[(k * clip.count + 6) * 7 + 1] / 50
  return Math.max(0, Math.min(1, (y + 77) / 154))
}
export function playbackClock(key, moment, folding = false, runs = []) {
  if (key === "crush") return moment.points
  if (folding && key === "probe") {
    const broken = runs.find((r) => r?.first?.crush_s != null)
    if (!broken) return timings.probe
    const t = broken.first.crush_s
    return [
      [0, 2.77],
      [0.9, t - 0.55],
      [1.55, t - 0.17],
      [4.06, t + 0.12],
      [4.61, t + 0.47],
      [6.02, 8.45],
    ]
  }
  if (folding || moment?.key === "crush") {
    const roll = [
      [0, 8.45],
      [0.8, 10.65],
      [1.35, 11.1],
    ]
    const transfer = [
      [0, 13.5],
      [0.62, 15.2],
      [1.26, 16.58],
      [1.72, 17.07],
      [2.84, 17.96],
      [3.57, 19.65],
      [4.47, 20.87],
      [5.31, 21.98],
      [5.81, 22.46],
    ]
    const t = moment?.t
    if (t) roll.push([1.98, t - 0.035], [5.29, t + 0.24], [5.67, t + 0.5])
    else roll.push([1.92, 11.94], [2.59, 12.82])
    const anchor = roll.at(-1)[0] + 0.37
    return [...roll, ...transfer.map(([dt, s]) => [anchor + dt, s])]
  }
  if (!moment) return timings[key]
  if (key === moment.key) return moment.points
  // Include approach, pickup and transfer without speeding up the critical
  // event. The close-up and full playback always finish at the final pose.
  const first = moment.points[0][1]
  const lead =
    moment.key === "landing"
      ? [
          [0, 8.45],
          [0.8, 11.44],
          [1.55, 13.07],
          [2.25, 14.4],
          [2.9, 15.1],
          [3.6, 15.8],
        ]
      : [
          [0, 8.45],
          [0.73, 11.44],
          [1.27, 12.67],
        ]
  const prefix = lead.filter(([, step]) => step < first)
  const start = prefix.at(-1)[0] + 0.68
  return [...prefix, ...moment.points.map(([sec, stamp]) => [start + sec, stamp])]
}
