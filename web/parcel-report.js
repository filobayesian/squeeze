import { command, decision, names } from "./parcel-settings.mjs"
import { interpolate } from "./direct.mjs"

const $ = (id) => document.getElementById(id)
const fixed = (x) => x.toFixed(2)
const clamp = (x) => Math.max(0, x)

function chart(p, index, maxN, title) {
  const box = document.createElement("section")
  const plan = p.plan,
    rows = plan.response
  const min = rows[0][0],
    max = rows.at(-1)[0],
    choice = command(p)
  const x = (v) => 12 + ((v - min) / (max - min)) * 296
  const y = (v) => 116 - (clamp(v) / maxN) * 104
  const dot =
    choice === null
      ? ""
      : '<circle class="marker" cx="' + x(choice) + '" cy="' + y(plan.predicted_N) + '" r="5"/>'
  const band =
    plan.high_mrad > plan.low_mrad
      ? '<rect x="' +
        x(plan.low_mrad) +
        '" y="12" width="' +
        (x(plan.high_mrad) - x(plan.low_mrad)) +
        '" height="104" fill="#c2eee1"/>'
      : ""
  const curve = rows.map(([angle, n]) => fixed(x(angle)) + "," + fixed(y(n))).join(" ")
  const verdict =
    choice === null
      ? decision(p) === "declined"
        ? "No grip selected"
        : "Pickup blocked"
      : fixed(choice) + " mrad chosen"
  const limits = band
    ? fixed(plan.low_mrad) + "–" + fixed(plan.high_mrad) + " mrad preferred"
    : "No preferred range"
  box.className = index ? "blue" : "apple"
  box.innerHTML =
    "<h3>" +
    title +
    '</h3><div class="summary">' +
    clamp(p.first.highest_mm).toFixed(1) +
    " mm test lift · " +
    verdict +
    "</div>" +
    '<svg viewBox="0 0 320 142" aria-hidden="true">' +
    band +
    '<path d="M12 12H308 M12 64H308 M12 116H308"/>' +
    '<text x="12" y="9">' +
    maxN +
    ' N</text><text x="12" y="136">' +
    fixed(min) +
    " mrad</text>" +
    '<text text-anchor="end" x="308" y="136">' +
    fixed(max) +
    " mrad</text>" +
    '<polyline points="' +
    curve +
    '"/>' +
    dot +
    '<line y1="12" y2="116"/><circle class="cursor" r="3.5"/></svg>' +
    '<input type="range" min="0" max="' +
    (rows.length - 1) +
    '" step="1" aria-label="' +
    title +
    ' forecast position">' +
    '<output></output><div class="limits">' +
    limits +
    "</div>"
  const slider = box.querySelector("input"),
    cursor = box.querySelector(".cursor"),
    line = box.querySelector("line")
  function inspect([angle, n, wall, , , height]) {
    cursor.style.visibility = choice !== null && Math.abs(angle - choice) < 0.1 ? "hidden" : "visible"
    line.setAttribute("x1", x(angle))
    line.setAttribute("x2", x(angle))
    cursor.setAttribute("cx", x(angle))
    cursor.setAttribute("cy", y(n))
    const result =
      fixed(angle) +
      " mrad → " +
      fixed(clamp(n)) +
      " N per finger · " +
      fixed(clamp(wall)) +
      " mm peak compression" +
      (height == null ? "" : " · " + height.toFixed(1) + " mm minimum height")
    slider.setAttribute("aria-valuetext", result)
    box.querySelector("output").textContent = result
  }
  slider.oninput = () => inspect(rows[slider.valueAsNumber])
  const plot = box.querySelector("svg")
  function scrub(event) {
    const bounds = plot.getBoundingClientRect()
    const pos = (event.clientX - bounds.left) / bounds.width
    slider.value = Math.round(((pos * 320 - 12) / 296) * (rows.length - 1))
    slider.oninput()
  }
  plot.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return
    plot.setPointerCapture(event.pointerId)
    scrub(event)
  }
  plot.onpointermove = (event) => {
    if (plot.hasPointerCapture(event.pointerId)) scrub(event)
  }
  slider.value =
    choice === null
      ? Math.floor(rows.length / 2)
      : Math.round(((choice - min) / (max - min)) * (rows.length - 1))
  inspect(choice === null ? rows[slider.valueAsNumber] : interpolate(rows, choice))
  return box
}

// Put both recommendations on one axis. The dashed marker projects the
// original jaw position onto the second probe's predicted range.
function showRanges(probes, guide) {
  const box = $("ranges")
  box.hidden = !guide || probes.some((p) => command(p) === null)
  box.replaceChildren()
  if (box.hidden) return
  const domain = probes.flatMap((p) => [p.plan.low_mrad, p.plan.high_mrad, command(p)])
  const min = Math.floor(Math.min(...domain)) - 1,
    max = Math.ceil(Math.max(...domain)) + 1
  const pct = (v) => (100 * (v - min)) / (max - min) + "%"
  const first = command(probes[0])
  for (const [i, p] of probes.entries()) {
    const item = document.createElement("div")
    item.className = "bandRow"
    const { low_mrad: lo, high_mrad: hi } = p.plan
    const caption = document.createElement("span")
    caption.textContent = (i ? "After" : "Before") + " · " + fixed(command(p)) + " mrad"
    const bar = document.createElement("div")
    bar.setAttribute("aria-hidden", "true")
    bar.className = "band"
    for (const [role, left, right] of [
      ["preferred", lo, hi],
      ["earlier", first],
      ["picked", command(p)],
    ]) {
      if (role === "earlier" && !i) continue
      const mark = document.createElement("i")
      mark.className = role
      mark.style.left = pct(left)
      if (right) mark.style.width = (100 * (right - left)) / (max - min) + "%"
      bar.append(mark)
    }
    const label = document.createElement("span")
    label.textContent = fixed(lo) + "–" + fixed(hi) + " mrad"
    item.append(caption, bar, label)
    box.append(item)
  }
  const note = document.createElement("p")
  const plan = probes[1].plan
  const relation = first < plan.low_mrad ? "below" : first > plan.high_mrad ? "above" : "inside"
  note.textContent =
    "Green marks each predicted range. The solid line is the selected grip. " +
    (command(probes[1]) === first
      ? "The robot chose the same grip twice."
      : "The old grip (dashed) is " + relation + " the new range.")
  box.append(note)
}

export function showForecast(probes, guide) {
  showRanges(probes, guide)
  const maxN = Math.max(1, ...probes.map((p) => Math.ceil(Math.max(...p.plan.response.map((r) => r[1])))))
  $("charts").replaceChildren(
    ...probes.map((p, i) => chart(p, guide?.index ?? i, maxN, guide?.pair[i] ?? names[i])),
  )
  $("reasoning").hidden = false
}

function physicalLog(c) {
  if (!c?.height) return undefined
  const rounded = (x) => Math.round(x * 1e4) / 1e4
  return {
    boxes_at_rest_mm: c.blocks,
    period_s: c.t[0],
    first_s: c.t[0],
    columns: ["wall_mm", "lower_slide_mm", "upper_slide_mm", "height_mm", "mean_normal_N", "contact_mask"],
    mask: { fixed: 1, moving: 2, white: 4, green: 8, divider: 16, other: 32 },
    samples: c.t.map((_, k) => [
      rounded(c.travel[k]),
      rounded(c.lower[k]),
      rounded(c.upper[k]),
      rounded(c.height[k]),
      rounded(c.normal[k]),
      c.contact[k],
    ]),
  }
}

function score(run) {
  if (!run) return null
  const { clip, f, ...values } = run
  return { command_mrad: f, ...values, unsupported_height_mm: clip.airborne, trace: physicalLog(clip) }
}

export function saveRun({ settings, probes, chosen, swapped, previous, prior, trials, guide = null }) {
  const payload = {
    simulation: "Cyberwave SO-101 / MuJoCo 3.17.0",
    setup: location.search,
    ...(guide
      ? {
          experiment: {
            changed: guide.field,
            policy: guide.policy,
            grip_fraction: guide.policy === "jawHigh" ? 0.82 : undefined,
            scope:
              "Selected demonstration. The previous grip on package 2 reuses package 1’s jaw command with package 2’s own post-probe state.",
          },
        }
      : {}),
    ...(guide?.policy === "sleeve"
      ? {
          sleeve: {
            initial_height_mm: 51,
            base_mm: 10,
            travel_per_stage_mm: 19.5,
            onset_mm: 0.85,
            yield_mm: 1,
            crush_at_or_below_mm: 25.5,
            physics:
              "Two gravity-driven slides with support loss from peak wall travel. Printed folds are visual.",
          },
        }
      : {}),
    response_columns:
      guide?.policy === "sleeve"
        ? [
            "closure_mrad",
            "predicted_N_per_finger",
            "wall_mm",
            "bridge_mm",
            "intact_fraction",
            "min_height_mm",
            "squeeze_N",
          ]
        : ["closure_mrad", "predicted_N_per_finger", "wall_mm", "bridge_mm", "margin"],
    notes:
      "Only packet enters the frozen planner. The test-lift check can veto pickup. held_N is the mean per finger over the carry window, even if contact is lost.",
    packages: probes.map((p, i) => ({
      name: names[guide?.index ?? i],
      ...(guide ? { version: i ? "changed" : "original" } : {}),
      ...settings[i],
      decision: decision(p),
      command_mrad: command(p),
      packet: p.packet,
      encoder_timing_seconds: p.sensing,
      probe: p.first,
      test_trace: physicalLog(p.clip),
      plan: p.plan,
      ...(chosen ? { pickup: score(chosen[i]) } : {}),
      ...(swapped ? { swapped: score(swapped[i]) } : {}),
      ...(previous ? { previous: previous[i] } : {}),
      ...(prior?.[i] ? { previous_grip_on_new_package: score(prior[i]) } : {}),
      manual: trials.filter((t) => t.index === i).map((t) => t.score),
    })),
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }))
  link.download = "squeeze-packages.json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export function recordTrial(index, run) {
  return { index, score: score(run) }
}

export function forecast(probe, angle) {
  const row = interpolate(probe.plan.response, angle)
  if (!row) return "Outside the model’s forecast range. You can still run the physics."
  return (
    "Forecast per finger " +
    fixed(clamp(row[1])) +
    " N · Peak wall travel " +
    fixed(clamp(row[2])) +
    " mm" +
    (row[5] == null ? "" : " · Minimum height " + row[5].toFixed(1) + " mm")
  )
}
