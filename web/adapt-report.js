import { slipRisk, dentRisk } from "./adapt-policy.mjs"
export const $ = (id) => document.getElementById(id)
export const text = (node, value) => {
  const el = typeof node === "string" ? $(node) : node
  if (el.textContent !== value) el.textContent = value
}
export const force = (x) => x.toFixed(2) + " N"
export const range = (input) =>
  input.style.setProperty("--progress", (100 * (+input.value - input.min)) / (input.max - input.min) + "%")
const round = (n) => +n.toFixed(2)
const fmt = (n) => n.toFixed(1)

// Every plotted point is a time-stamped network decision. Missing bands are
// left blank. Never fill them using slider readings, contacts or future data.
export function chart(series, fixed, ended = false) {
  const el = $("chart"),
    w = el.clientWidth,
    h = el.clientHeight
  if (!w || !h) return
  el.setAttribute("viewBox", "0 0 " + w + " " + h)
  const left = w < 181 ? 24 : 31,
    top = 9,
    right = w - 7,
    bottom = h - 21,
    last = series.at(-1)
  const from = series[0]?.k || 0,
    to = Math.max(from + 6, last?.k || 0)
  const y = (f) => round(top + ((3.55 - f) * (bottom - top)) / 2.95)
  const x = (d) => round(left + ((right - left) * (d.k - from)) / (to - from))
  const pt = (d, key) => x(d) + " " + y(d[key])
  let out = ""
  const line = (u, v, s, col, dash = "") =>
    '<path d="M' +
    left +
    " " +
    y(u) +
    " L" +
    right +
    " " +
    y(v) +
    '" fill="none" stroke="' +
    col +
    '" stroke-width="' +
    s +
    '" stroke-dasharray="' +
    dash +
    '"/>'
  for (const n of [1, 2, 3]) out += line(n, n, 1, "#e1e9f1")
  const polygon = (a) => {
    if (!a.length) return ""
    return (
      '<path d="M' +
      a.map((d) => pt(d, "high")).join(" L") +
      " L" +
      a
        .slice()
        .reverse()
        .map((d) => pt(d, "low"))
        .join(" L") +
      ' Z" fill="#c9f0de" stroke="#77c8a9" stroke-width="1"/>'
    )
  }
  let group = []
  for (const d of series) {
    if (d.low !== null) group.push(d)
    else {
      out += polygon(group)
      group = []
    }
  }
  out += polygon(group)
  for (const n of fixed) out += line(n, n, 1.65, "#51697f", "5 4")
  const label = (u, v, word, anchor = "end") =>
    '<text x="' + u + '" y="' + v + '" text-anchor="' + anchor + '">' + word + "</text>"
  const crowded = Math.abs(fixed[0] - fixed[1]) < 0.37
  for (const n of crowded ? [1, 2, 3] : fixed) {
    out += label(left - 5, y(n) + 4, crowded ? String(n) : String(round(n)))
  }
  out += label(left, h - 3, "Start", "start") + label(right, h - 3, ended ? "Last grip" : "Now")
  if (last) {
    out +=
      '<path d="M' +
      series.map((d) => pt(d, "goal")).join(" L") +
      '" fill="none" stroke="#1256d9" stroke-width="3"/>'
    for (const warning of series) {
      if (warning.score === undefined || !warning.slipping) continue
      out +=
        '<circle cx="' +
        x(warning) +
        '" cy="' +
        y(warning.goal) +
        '" r="5" stroke="white" stroke-width="1.5" fill="#c85a08"/>'
    }
    out +=
      '<circle cx="' +
      x(last) +
      '" cy="' +
      y(last.goal) +
      '" r="5" stroke="white" stroke-width="1.8" fill="#1256d9"/>'
  }
  el.innerHTML = out
}

// Use two recorded decisions, with no interpolation or hand-picked times.
// The band with the lowest ceiling and the one with the highest floor
// demonstrate whether the model found a common target at every reading.
function extremes(series) {
  let ceiling, floor
  for (const d of series)
    if (d.low !== null) {
      if (!ceiling || d.high < ceiling.high) ceiling = d
      if (!floor || d.low > floor.low) floor = d
    }
  return ceiling && floor && ceiling.high < floor.low ? { ceiling, floor } : null
}
export function forecast(series, fixed, stopped, finished = false, disabled = false) {
  const d = series.at(-1),
    empty = d?.low === null
  text("bandLabel", stopped ? "Last predicted range" : "Predicted safe grip")
  text("horizon", stopped ? "At last reading" : "Next 1.2 s")
  text(
    "band",
    !d
      ? "— N"
      : empty
        ? d.sliding && d.score !== undefined
          ? "Recovery attempt"
          : "No safe grip"
        : fmt(d.low) + " – " + fmt(d.high) + " N",
  )
  $("band").classList.toggle("bad", empty)
  let reason = "Waiting for the first reading."
  if (d) {
    const weak = d.alternatives[0],
      strong = d.alternatives[1]
    if (disabled && d.score !== undefined && series.some((v) => v.slipping))
      reason = "Slip response off. Weight and wall feedback stay on."
    else if (d.sliding && empty)
      reason = "Every grip risks slip or damage. Trying " + force(d.goal) + " to catch it."
    else if (empty) reason = "Every tested grip risks slip or damage."
    else if (d.protecting && d.mu < 0.48)
      reason = "The arm sensed slip. It now requests " + force(d.goal) + "."
    else if (slipRisk(weak))
      reason = force(weak.action) + " risks slipping. " + force(d.goal) + " is inside the band."
    else if (dentRisk(weak)) reason = force(weak.action) + " risks a dent. The arm eases its grip."
    else if (dentRisk(strong)) reason = force(strong.action) + " risks a dent. The arm eases its grip."
    else if (d.slipping || d.mu < 0.44) reason = "The carton is slipping. The arm tightens its grip."
    else if (d.grams > 120) reason = "More load at the elbow. The grip shifts up."
    else if (d.limit < 2.9) reason = "The walls feel softer. The arm squeezes less."
    else reason = "Both fixed targets fit this grasp right now."
    if (stopped === "lost") reason = "Contact lost. The graph stops at the last intact grasp."
    if (stopped === "dent") reason = "The carton dented. The graph stops at the last intact grasp."
  }
  const conflict = finished && stopped === "crossing" && extremes(series)
  $("band").classList.toggle("summary", !!conflict)
  $("reason").classList.toggle("summary", !!conflict)
  if (conflict) {
    const { ceiling, floor } = conflict
    text("bandLabel", "One grip for the whole lift")
    text("band", "No overlap")
    text("horizon", "Final forecast")
    const lines = [
      [ceiling.limit < 2.1 ? "Soft walls" : "Lowest ceiling", "At most " + fmt(ceiling.high) + " N"],
      [floor.mu < 0.43 ? "Slippery surface" : "Highest minimum", "At least " + fmt(floor.low) + " N"],
    ]
    $("reason").innerHTML = lines.map(([s, n]) => "<span>" + s + "<b>" + n + "</b></span>").join("")
  } else text("reason", reason)
  chart(series, fixed, !!stopped)
}

function cell(v, real) {
  const drop = real ? !v.held : v.lost >= 0.18,
    slip = v.slip > 1.8,
    dent = dentRisk(v)
  const status = drop
    ? "Drop"
    : dent
      ? v.set >= 0.5
        ? "Dent"
        : "Crease"
      : slip
        ? real
          ? "Slid, held"
          : "Slip"
        : "Hold"
  return (
    '<td data-risk="' +
    (drop || slip || dent ? "bad" : "good") +
    '">' +
    status +
    "<small>" +
    v.slip.toFixed(2) +
    " / " +
    v.set.toFixed(2) +
    "</small></td>"
  )
}
function saveRun(log, comparisons, events, disableSlip, profile) {
  const trace = [],
    estimates = []
  for (const r of log) {
    trace.push({
      k: r.k,
      finish: r.finish,
      physical: r.physical,
      requests: r.requests,
      measured: r.arms.map((a) => [a.command, a.gap, a.pinch, a.wall, a.bottom, a.y, a.stepPeak]),
      reading: r.reading,
      signal: r.signal,
    })
    if (r.decision) estimates.push(r.decision)
  }
  const motor = !!log[0].reading.current
  const data = {
    protocol: motor ? "motor-v1" : "optical-v1",
    ...(profile ? { currentProfile: profile } : {}),
    disableSlip,
    units: {
      ...(motor
        ? {
            position: "signed count, 4096/rev",
            target: "signed count",
            current: "10 mA [elbow, gripper] proxy",
            request: "slewed setpoint N",
          }
        : {}),
      tick_seconds: 0.01,
      physical: ["grams", "friction", "wall_limit_N"],
      requests: "N per finger",
      measured: ["command_rad", "separation_mm", "pinch_N", "wall_mm", "bottom_mm", "y_mm", "peak_N"],
      forecast: { action: "N", slip: "mm", set: "mm", peak: "N", lost: "loss score", mean: "N" },
    },
    fixed: log[0].fixed,
    events,
    trace,
    estimates,
    comparisons,
    results: log.at(-1).results ?? null,
  }
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" })
  const a = document.createElement("a")
  a.download = "squeeze-grip-challenge.json"
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export function inspect(log, series, comparisons, events, measure, disableSlip = false, profile = null) {
  const points = series.slice(-2400)
  const moment = $("moment"),
    branch = $("branch")
  const first = log[0].fixed[0]
  moment.max = points.length - 1
  moment.value = points.length - 1
  branch.value = Math.round(first * 100)
  const current = () => points[Number(moment.value)]
  let ticket = 0
  const clear = () => {
    ticket++
    $("trial").hidden = true
    $("branchError").hidden = true
    $("check").disabled = false
    const d = current()
    const t = (d.k - log[0].k + 1) / 100
    text("time", t.toFixed(2) + " s")
    const [g, m, b] = log[d.k - log[0].k].physical
    text(
      "details",
      "Simulator settings at this moment · " +
        Math.round(g) +
        " g · friction " +
        m.toFixed(2) +
        " · " +
        b.toFixed(2) +
        " N limit",
    )
    text("branchValue", force(branch.value / 100))
    range(moment)
    range(branch)
    text(
      "thought",
      d.low === null
        ? "No target passed every check. The model tried " + force(d.goal) + "."
        : "The model chose " +
            force(d.goal) +
            " within a predicted range of " +
            fmt(d.low) +
            " to " +
            fmt(d.high) +
            " N.",
    )
  }
  moment.oninput = branch.oninput = clear
  const conflict = extremes(points)
  const warning = points.find((d) => d.score !== undefined && d.slipping)
  $("jump").hidden = !conflict && !warning
  for (const name of ["weakest", "tightest"]) $(name).hidden = !conflict
  $("alertTick").hidden = !warning
  $("alertTick").onclick = () => {
    if (!warning) return
    moment.value = points.indexOf(warning)
    branch.value = Math.round(log[warning.k - log[0].k].requests[1] * 100)
    clear()
  }
  if (conflict)
    for (const [id, d, name] of [
      ["weakest", conflict.ceiling, conflict.ceiling.limit < 2.1 ? "Soft walls" : "Lowest ceiling"],
      ["tightest", conflict.floor, conflict.floor.mu < 0.43 ? "Slippery surface" : "Highest minimum"],
    ]) {
      text(id, name)
      $(id).onclick = () => {
        moment.value = points.indexOf(d)
        branch.value = Math.round(first * 100)
        clear()
      }
    }
  $("download").onclick = () => saveRun(log, comparisons, events, disableSlip, profile)
  $("check").onclick = async () => {
    const request = ++ticket
    $("check").disabled = true
    try {
      const comparison = await measure(current().k, branch.value / 100)
      if (request !== ticket) return
      if (
        !comparisons.some(
          (c) => c.k === comparison.k && c.trials[0].expected.action === comparison.trials[0].expected.action,
        )
      )
        comparisons.push(comparison)
      const [old, chosen] = comparison.trials.map((t) => t.actual)
      const retest =
        warning && comparison.k === warning.k && old.action === log[warning.k - log[0].k].requests[1]
      const caught = retest && !old.held && chosen.held && chosen.set < 0.015
      $("branchResult").hidden = !caught
      if (caught)
        text(
          "branchResult",
          "At " +
            force(old.action) +
            " the carton fell. At " +
            force(chosen.action) +
            " it slid " +
            chosen.slip.toFixed(2) +
            " mm and stayed between the fingers.",
        )
      $("comparison").innerHTML = comparison.trials
        .map(
          ({ expected, actual }, i) =>
            "<tr><td>" +
            [retest ? "Old grip" : "Yours", disableSlip ? "Alert off" : "Adaptive", "Strong"][i] +
            "<small>" +
            force(expected.action) +
            "</small></td>" +
            cell(expected, false) +
            cell(actual, true) +
            "</tr>",
        )
        .join("")
      $("trial").hidden = false
      $("trial").scrollIntoView({ block: "nearest" })
    } catch (error) {
      text("branchError", error.message)
      $("branchError").hidden = false
    } finally {
      if (request === ticket) $("check").disabled = false
    }
  }
  clear()
  $("labbook").showModal()
}
