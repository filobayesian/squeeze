// Compare a fixed response curve against new MuJoCo forks. Measured points
// never feed back into the forecast, the model's grip or the test schedule.
import { interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const text = (id, value) => {
  $(id).textContent = value
}
const metrics = [
  {
    name: "Mean load per finger",
    key: "held_N",
    unit: "N",
    digits: 2,
    hint: "Mean normal force per finger during the transport window, including any time after a slip.",
  },
  {
    name: "Peak wall travel",
    key: "wall_mm",
    unit: "mm",
    digits: 3,
    hint: "Maximum inward motion over the whole run, including the test lift. The dent threshold is 1 mm.",
  },
  {
    name: "Height at crossing",
    key: "bridge_mm",
    unit: "mm",
    digits: 1,
    hint: "Height of the bottom of the carton at the scheduled crossing time. The divider is 28 mm tall.",
  },
]
const COUNT = 15
const info =
  "The forecast is locked. Try 15 grips from the same release and see where the model gets it wrong."
const clamp = (x, low, high) => Math.min(high, Math.max(low, x))
function stepFor(span) {
  const size = 10 ** Math.floor(Math.log10(Math.max(0.01, span) / 4))
  return ([1, 2, 2.5, 5, 10].find((a) => a * size >= span / 4) || 10) * size
}
function schedule(plan) {
  const rows = plan.response
  const low = Math.max(500, Math.ceil(rows[0][0] * 100)),
    high = Math.min(5600, Math.floor(rows.at(-1)[0] * 100))
  return Array.from({ length: COUNT }, (_, i) => {
    const f = Math.round(low + ((high - low) * i) / (COUNT - 1)) / 100
    const predicted = interpolate(rows, f)
    if (!predicted) throw Error("Position outside the forecast.")
    return { f, predicted, measured: null }
  })
}
function plot(plan, points, index, m) {
  const area = $("sweepPlot")
  const width = Math.max(256, Math.floor(area.clientWidth)),
    height = 250
  const left = width < 355 ? 37 : 48,
    right = width - 13,
    top = 16,
    bottom = height - 45
  const xStart = points[0].f,
    xEnd = points.at(-1).f
  const field = metrics[m].key,
    units = metrics[m].unit
  const trace = plan.response,
    observed = points.filter((p) => p.measured)
  const values = trace.map((row) => row[m + 1]).concat(observed.map((p) => p.measured[field]))
  const threshold = [null, 1, 28][m]
  const min = Math.min(0, ...values),
    max = Math.max(0.1, threshold || 0, ...values)
  const step = stepFor(max - min)
  const lower = min > -0.09 * step ? 0 : step * Math.floor(min / step),
    upper = step * Math.ceil(max / step)
  const x = (v) => left + clamp((v - xStart) / (xEnd - xStart), 0, 1) * (right - left)
  const y = (v) => bottom - ((v - lower) / (upper - lower)) * (bottom - top)
  const line = (x1, y1, x2, y2, stroke, w = 1, dash = "") =>
    '<line x1="' +
    x1 +
    '" y1="' +
    y1 +
    '" x2="' +
    x2 +
    '" y2="' +
    y2 +
    '" stroke="' +
    stroke +
    '" stroke-width="' +
    w +
    '" stroke-dasharray="' +
    dash +
    '"/>'
  const label = (x, y, s, anchor = "middle", color = "#526a82") =>
    '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '" fill="' + color + '">' + s + "</text>"
  const dot = (a, b, r, col, stroke = "#fff") =>
    '<circle cx="' +
    a +
    '" cy="' +
    b +
    '" r="' +
    r +
    '" fill="' +
    col +
    '" stroke="' +
    stroke +
    '" stroke-width="1.7"/>'
  const svg = []
  if (plan.closure_mrad) {
    const start = x(plan.low_mrad),
      end = x(plan.high_mrad)
    svg.push(
      '<rect x="' +
        start +
        '" y="' +
        top +
        '" width="' +
        Math.max(0, end - start) +
        '" height="' +
        (bottom - top) +
        '" fill="#d7f0e5"/>',
    )
  }
  for (let j = 0; j <= Math.round((upper - lower) / step); j++) {
    const val = lower + j * step,
      ty = y(val)
    svg.push(line(left, ty, right, ty, "#dbe5ef"))
    svg.push(label(left - 8, ty + 4, Number(val.toFixed(3)), "end"))
  }
  const ticks = width < 430 ? 2 : 4
  for (let i = 0; i <= ticks; i++) {
    const v = xStart + ((xEnd - xStart) * i) / ticks
    svg.push(label(x(v), bottom + 18, v.toFixed(1), !i ? "start" : i === ticks ? "end" : "middle"))
  }
  svg.push(label((left + right) / 2, height - 3, "Jaw closure (mrad)"))
  if (threshold != null) {
    const ty = y(threshold)
    svg.push(line(left, ty, right, ty, "#b44028", 1.3, "6 4"))
    svg.push(label(right - 4, ty - 5, m === 1 ? "Dent at 1 mm" : "Divider at 28 mm", "end", "#a2321c"))
  }
  const path = trace.map((row) => x(row[0]) + "," + y(row[m + 1])).join(" ")
  svg.push(
    '<polyline points="' +
      path +
      '" stroke="#175ada" fill="none" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  )
  const chosen = points[index],
    cursor = x(chosen.f)
  svg.push(line(cursor, top, cursor, bottom, "#516a83", 1.4, "3 3"))
  for (const p of observed) svg.push(dot(x(p.f), y(p.measured[field]), 5.2, "#102d48"))
  svg.push(dot(cursor, y(chosen.predicted[m + 1]), 5.4, "#fff", "#175ada"))
  if (chosen.measured) svg.push(dot(cursor, y(chosen.measured[field]), 7, "#102d48"))
  area.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 ' + width + " " + height + '">' + svg.join("") + "</svg>"
  area.setAttribute(
    "aria-label",
    metrics[m].name +
      " in " +
      units +
      " by jaw position. The line shows predicted values and the " +
      observed.length +
      " dots show measurements. Use the grip slider to inspect each point.",
  )
  return { left, right }
}

export function responseTest({ request, diagnosis, rangeFill, inspectable, reveal, replay }) {
  let trial = null,
    points = [],
    metric = 0,
    index = 0,
    bounds = null,
    interacted = false
  const selected = () => points[index]?.measured || null
  function render() {
    if (!trial || $("mapBody").hidden || !points.length) return
    const m = metrics[metric],
      chosen = points[index]
    const observed = points.filter((p) => p.measured)
    const good = observed.filter((p) => p.measured.outcome === "intact").length
    const display = (v) => v.toFixed(m.digits) + " " + m.unit
    bounds = plot(trial.plan, points, index, metric)
    for (const b of $("metrics").children) b.setAttribute("aria-pressed", Number(b.dataset.key) === metric)
    text("mapNumber", "Grip " + (index + 1) + " of " + points.length)
    text("mapAngle", chosen.f.toFixed(2) + " mrad")
    text("sweepForecast", display(chosen.predicted[metric + 1]))
    text("sweepActual", selected() ? display(selected()[m.key]) : "…")
    $("inspect").value = index
    $("inspect").setAttribute(
      "aria-valuetext",
      "Grip " +
        (index + 1) +
        ", " +
        chosen.f.toFixed(2) +
        " milliradians. " +
        m.name +
        " forecast " +
        $("sweepForecast").textContent +
        ", measured " +
        $("sweepActual").textContent,
    )
    rangeFill($("inspect"))
    const outcome = selected()?.outcome
    text("mapOutcome", outcome ? diagnosis[outcome] || outcome : "Waiting for this pickup…")
    $("mapOutcome").className = outcome ? (outcome === "intact" ? "good" : "bad") : ""
    const event = selected()
    const hit =
      event &&
      event.tip_s != null &&
      event.wall_limit_s > event.tip_s &&
      event.dock_at_limit &&
      event.finger_at_limit
    const warn = event?.contact_spike ? " A sharp contact spike makes the precise force uncertain." : ""
    const explanation = hit ? "The carton tipped, then a finger pressed it against the landing pad." : m.hint
    text("mapNote", explanation + warn)
    $("replayGrip").disabled = !selected() || !inspectable()
    const done = observed.length
    const error = done
      ? observed.reduce((sum, p) => sum + Math.abs(p.measured[m.key] - p.predicted[metric + 1]), 0) / done
      : 0
    text(
      "mapTotals",
      done < COUNT
        ? "Simulating " + (done + 1) + " of " + COUNT + " pickups…"
        : good + " of " + COUNT + " arrived intact. Mean absolute forecast error was " + display(error) + ".",
    )
  }
  function reset() {
    trial = null
    points = []
    metric = index = 0
    bounds = null
    interacted = false
    $("mapTest").hidden = true
    $("mapBody").hidden = true
    $("exportSweep").hidden = true
    $("sweep").hidden = false
    text("mapDesc", info)
  }
  function start(probe) {
    reset()
    trial = probe
    $("mapTest").hidden = false
  }
  async function measure() {
    if (!trial || $("sweep").hidden) return
    const run = trial
    try {
      points = schedule(trial.plan)
      index = 0
      $("sweep").hidden = true
      $("mapBody").hidden = false
      text("mapDesc", "Each dot is a new pickup. Select any point or use the slider to inspect a grip.")
      render()
      $("mapTest").scrollIntoView({ block: "nearest" })
      for (const [i, p] of points.entries()) {
        const result = await request("measure", { episode: run.episode, command: p.f })
        if (run !== trial) return
        if (result.f !== p.f || !metrics.every((m) => Number.isFinite(result[m.key])))
          throw Error("Invalid measurement.")
        p.measured = result
        if (!interacted) index = i
        render()
      }
      if (run !== trial) return
      if (!interacted) {
        const errors = points.map((p) => Math.abs(p.measured[metrics[metric].key] - p.predicted[metric + 1]))
        index = errors.indexOf(Math.max(...errors))
        text(
          "mapDesc",
          "We selected the largest forecast error. Choose any dot to inspect or replay that grip.",
        )
      }
      $("exportSweep").hidden = false
      reveal()
      render()
    } catch (e) {
      if (run === trial) {
        $("sweep").hidden = false
        $("mapBody").hidden = true
        text("mapDesc", "This test stopped. " + e.message)
      }
    }
  }
  function choose(n) {
    interacted = true
    index = clamp(n, 0, COUNT - 1)
    text("mapDesc", "Each dot is a new pickup. Select any point or use the slider to inspect a grip.")
    render()
  }
  $("sweep").onclick = measure
  $("sweepPlot").onclick = (e) => {
    if (!bounds) return
    const pos = e.clientX - $("sweepPlot").getBoundingClientRect().left
    choose(Math.round(((COUNT - 1) * (pos - bounds.left)) / (bounds.right - bounds.left)))
  }
  $("inspect").oninput = () => choose(+$("inspect").value)
  for (const b of $("metrics").children)
    b.onclick = () => {
      metric = +b.dataset.key
      if (!interacted && points.every((p) => p.measured)) {
        const errors = points.map((p) => Math.abs(p.measured[metrics[metric].key] - p.predicted[metric + 1]))
        index = errors.indexOf(Math.max(...errors))
        render()
      } else choose(index)
    }
  $("replayGrip").onclick = () => {
    if (selected() && inspectable()) replay(points[index].f)
  }
  $("exportSweep").onclick = () => {
    if (!trial || points.length !== COUNT || points.some((p) => !p.measured)) return
    const rows = [
      [
        "release_sha256",
        "closure_mrad",
        "forecast_N",
        "measured_N",
        "forecast_wall_mm",
        "measured_wall_mm",
        "forecast_bridge_mm",
        "measured_bridge_mm",
        "outcome",
      ],
    ]
    const extra = [
      "peak_tilt_deg",
      "tip_s",
      "wall_limit_s",
      "dock_at_limit",
      "finger_at_limit",
      "contact_spike",
    ]
    rows[0].push(...extra)
    for (const p of points)
      rows.push([
        trial.digest,
        p.f,
        ...metrics.flatMap((m, i) => [p.predicted[i + 1], p.measured[m.key]]),
        p.measured.outcome,
        ...extra.map((k) => p.measured[k]),
      ])
    const a = document.createElement("a")
    a.href = URL.createObjectURL(
      new Blob([rows.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv;charset=utf-8" }),
    )
    a.download = "squeeze-grips-" + trial.digest.slice(0, 12) + ".csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }
  new ResizeObserver(() => render()).observe($("sweepPlot"))
  return { reset, start, selected }
}
