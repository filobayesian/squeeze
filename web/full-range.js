// An independent probe and two real-valued interventions for each full-range trial.
// Read the anonymous log first. Decode the separate physical outcome buffer on reveal.
import { atStop } from "./window-info.js"
import { forceLimits, requestAngle } from "./direct.mjs"
const $ = (id) => document.getElementById(id)
const f = (v, d = 3) => (v == null ? "—" : Number(v).toFixed(d))
const signed = (v, d = 3) => (v > 0 ? "+" : "") + f(v, d)
const unit = (v, u) => (v == null ? "—" : f(v) + " " + u)
const reason = (s) =>
  s === "intact" ? "Delivered intact" : s === "returned" ? "Left on pad" : s[0].toUpperCase() + s.slice(1)
const color = (s) =>
  s === "intact" ? "#04745f" : s === "dented" ? "#ae3a1c" : s === "returned" ? "#426378" : "#875006"
const table = (fields, rows) =>
  '<div class="table"><table><thead><tr>' +
  fields.map((t) => '<th scope="col">' + t + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map(
      (v) =>
        '<tr><th scope="row">' +
        v[0] +
        "</th>" +
        v
          .slice(1)
          .map((c) => "<td>" + c + "</td>")
          .join("") +
        "</tr>",
    )
    .join("") +
  "</tbody></table></div>"
const forecastLabel = ["Force per finger", "Peak wall travel"]
const jawOf = (plan) => ({
  lo: plan.low_mrad,
  hi: plan.high_mrad,
  closure: plan.closure_mrad,
  curve: plan.response,
})

function requestedOutcomes(rows, method) {
  if (!rows) return ""
  const values = rows.map((entry, j) => {
    const goal = entry[0],
      [u, outcome, force, wall] = entry[method]
    const ok = outcome === "intact" && Math.abs(force - goal) <= 0.1
    const name = outcome === "intact" ? (ok ? "Hit" : "Miss") : reason(outcome)
    const label = !u && outcome === "returned" ? "Declined" : name
    const ink = ok ? "#067762" : u ? "#a0381c" : "#526a7c"
    return [
      j < 2 ? "External " + (1 + j) : "In range " + (j - 1),
      f(goal),
      u ? f(u) : "—",
      u ? f(force) : "—",
      f(wall),
      '<b style="color:' + ink + '">' + label + "</b>",
    ]
  })
  return (
    table(["Request", "Target N", "Jaw mrad", "Carry N", "Wall mm", "Outcome"], values) +
    '<p class="minor">A hit requires an intact delivery within 0.10 N per finger of the target. Each row starts again at the original release. All methods share the same decisions to try or decline. ' +
    (rows.length === 2
      ? "The model did not offer a 0.60 N span for the additional pair."
      : "The last two requests were drawn inside the robot’s own forecast, making those easier.") +
    "</p>"
  )
}

export function rangeTabs(full) {
  return (
    '<div class="segment" id="rangeTabs"><button id="gapTab" aria-pressed="' +
    !full +
    '">Withheld ranges</button><button id="rangeTab" aria-pressed="' +
    full +
    '">Full range</button></div>'
  )
}

function profile(model, x, forecast, actual, idx, query) {
  const series = model.response
  const min = series[0][0],
    max = series.at(-1)[0]
  const X = (u) => 55 + (677 * (u - min)) / (max - min)
  const observed = actual ? actual.grid.map((o) => o[idx + 1]) : []
  const all = [
    ...series.map((v) => v[1 + idx]),
    ...forecast.map((v) => v[idx]),
    ...observed,
    ...(idx ? [1] : []),
  ]
  const low = Math.floor((Math.min(...all) - 0.025) * 10) / 10
  const span = Math.max(0.4, Math.ceil((Math.max(...all) + 0.025 - low) / 0.4) * 0.4)
  const Y = (v) => 173 - (145 * (v - low)) / span
  let s =
    '<svg role="img" aria-label="Model prediction by closure with two random grips marked" viewBox="0 0 760 212" font-size="13" fill="#466479">'
  if (model.high_mrad > model.low_mrad)
    s +=
      '<rect x="' +
      X(model.low_mrad) +
      '" y="23" width="' +
      (X(model.high_mrad) - X(model.low_mrad)) +
      '" height="155" fill="#e2f4ee"/>'
  for (let i = 0; i <= 4; i++) {
    const v = low + (span * i) / 4,
      u = min + ((max - min) * i) / 4
    s +=
      '<path d="M55 ' +
      Y(v) +
      'H732" stroke="#cfdae2"/><text x="44" y="' +
      (Y(v) + 4) +
      '" text-anchor="end">' +
      f(v, 1) +
      '</text><text x="' +
      X(u) +
      '" y="201" text-anchor="middle">' +
      f(u, 1) +
      "</text>"
  }
  if (idx) s += '<path d="M55 ' + Y(1) + 'H732" stroke="#ae3a1c" stroke-dasharray="6 4"/>'
  s +=
    '<path d="' +
    series
      .map(([u, force, wall], i) => (i ? "L" : "M") + f(X(u), 2) + " " + f(Y(idx ? wall : force), 2))
      .join("") +
    '" fill="none" stroke="#1257ce" stroke-width="2.8"/>'
  x.forEach((v, j) => {
    const a = X(v),
      b = Y(forecast[j][idx])
    s +=
      '<path d="M' +
      a +
      ' 21V178" stroke="#6b8494" stroke-dasharray="3 4"/><text x="' +
      (a + (j ? 7 : -7)) +
      '" y="17" font-weight="700" text-anchor="' +
      (j ? "start" : "end") +
      '">' +
      (j ? "2" : "1") +
      "</text>"
    s += '<circle cx="' + a + '" cy="' + b + '" r="4.7" fill="#1257ce" stroke="white" stroke-width="1"/>'
    if (actual) {
      const truth = Y(observed[j]),
        tone = color(actual.grid[j][0])
      s +=
        '<path d="M' +
        a +
        " " +
        b +
        "V" +
        truth +
        '" stroke="' +
        tone +
        '" stroke-width="2"/><circle cx="' +
        a +
        '" cy="' +
        truth +
        '" r="6" stroke="' +
        tone +
        '" stroke-width="2.5" fill="white" fill-opacity=".72"/>'
    }
  })
  s += '<path d="M' + X(query) + ' 23V178" stroke="#142f46" stroke-width="2"/>'
  return s + "</svg>"
}

export function fullRange(data, modal, read, unpack, gaps) {
  let ticks = null,
    outcomes = null,
    serial = 0
  return async (initial) => {
    let current = -1,
      log,
      plan,
      physical = null
    modal(
      "How does force change?",
      '<section id="rangeTest">' +
        rangeTabs(true) +
        "<p>One probe per carton. Two random jaw positions for each of 1,024 previously unseen cartons. Here mass, friction and wall yield vary independently across their full ranges, including training intervals.</p>" +
        '<form class="buttons" id="fullForm"><label for="fullNumber">Trial</label><input id="fullNumber" type="number" min="1" max="' +
        data.n +
        '" step="1" required><button>Load</button><button type="button" class="outline" id="nextFull">Draw another</button></form>' +
        '<div id="reading" role="status"></div><div id="fullProbe" hidden>' +
        '<div class="buttons"><button id="revealFull">Reveal both outcomes</button><button id="fullDownload">Download probe</button></div>' +
        '<div class="buttons"><select aria-label="Quantity" id="fullAxis"><option value="0">Force per finger</option><option value="1">Peak wall travel</option></select><b id="fullDelta"></b></div>' +
        '<figure id="fullPlot"></figure><figcaption id="fullCaption"></figcaption>' +
        '<div class="buttons"><label for="probeAngle">Forecast at</label><input type="range" id="probeAngle" step=".001"><output id="fullGuess"></output></div>' +
        '<div id="forecasts"></div><div id="requestProbe" hidden><h3>Can it hit two specified forces?</h3>' +
        '<p class="minor">Select a target to see the predicted jaw position. The two targets were drawn independently of the sensor readings.</p><div class="buttons"><button id="askLow"></button><button id="askHigh"></button><span id="goalReadout" role="status"></span></div></div>' +
        '<div id="fullScores"></div><div id="fullGoals" hidden><div class="buttons"><h3>Force requests</h3><select aria-label="Method for force requests" id="targetRule"><option value="1">Continuous</option><option value="2">Eight stops</option><option value="3">Eight offsets</option><option value="4">Whole encoder count</option></select></div><div id="targetResults"></div></div></div></section>',
    )
    $("gapTab").onclick = () => {
      serial++
      gaps()
    }
    const update = () => {
      if (!plan) return
      const x = data.actions[current],
        forecast = data.forecast[current],
        idx = Number($("fullAxis").value),
        units = idx ? " mm" : " N"
      const box = $("probeAngle"),
        q = Number(box.value),
        pred = atStop(plan, q)
      const delta = forecast[1][idx] - forecast[0][idx]
      const actual = physical ? physical.grid[1][1 + idx] - physical.grid[0][1 + idx] : null
      $("fullGuess").textContent =
        f(q) + " mrad · " + (pred ? f(idx ? pred.wall : pred.force) + units : "Outside range")
      $("fullPlot").innerHTML = profile(plan, x, forecast, physical, idx, q)
      $("fullDelta").textContent =
        "Predicted change " +
        signed(delta) +
        units +
        (physical ? " · Measured " + signed(actual) + units : "")
      $("fullCaption").textContent =
        "Jaw closure in mrad. Blue dots are the saved predictions at grips 1 and 2. The line shows the reader’s predictions from joint counts. " +
        (physical ? "Rings show simulated outcomes. " : "") +
        "Shading shows the predicted working range." +
        (idx ? " A dashed line marks damage at 1 mm." : "")
      $("forecasts").innerHTML = table(
        ["Forecast", "Jaw in mrad", "N per finger", "Wall in mm"],
        [
          [
            "Robot",
            plan.closure_mrad ? f(plan.closure_mrad) : "Decline",
            plan.closure_mrad ? f(plan.predicted_N) : "—",
            plan.closure_mrad ? f(plan.wall_mm) : "—",
          ],
          ...x.map((u, j) => ["Grip " + (j + 1), f(u), ...forecast[j].map((v) => f(v))]),
        ],
      )
      if (!physical) return
      const t = physical.props
      $("fullGoals").hidden = !physical.targets
      $("targetResults").innerHTML = requestedOutcomes(physical.targets, Number($("targetRule").value))
      const row = (name, u, o) => [
        name,
        u ? f(u) : "Decline",
        u ? f(o[1]) : "—",
        f(o[2]),
        '<b style="color:' + color(o[0]) + '">' + reason(o[0]) + "</b>",
      ]
      $("fullScores").innerHTML =
        "<p><b>" +
        f(t[0], 1) +
        " g</b> · Friction <b>" +
        f(t[1]) +
        "</b> · Wall yield <b>" +
        unit(t[2], "N") +
        "</b></p>" +
        table(
          ["Measured", "Jaw in mrad", "N per finger", "Wall in mm", "Outcome"],
          [
            row("Robot", physical.u, physical.own),
            ...x.map((u, k) => row("Grip " + (k + 1), u, physical.grid[k])),
            row("Eight stops", physical.menu[0], physical.menu[1]),
          ],
        ) +
        '<p class="math">' +
        forecastLabel[idx] +
        " changed by <b>" +
        signed(actual) +
        units +
        "</b>. Absolute error on the change was <b>" +
        f(Math.abs(delta - actual)) +
        units +
        "</b>.</p>" +
        '<p class="minor">The simulated grasps start at the same release. The eight-stop control restricts the robot to eight training positions. A failed transfer can register little force because the gripper is empty. The forecast slider does not run extra physics.</p>'
    }
    const choose = async (i) => {
      const token = ++serial
      $("fullNumber").value = i + 1
      $("reading").textContent = "Reading the probe…"
      $("fullProbe").hidden = true
      $("fullScores").innerHTML = ""
      $("targetResults").innerHTML = ""
      $("fullGoals").hidden = true
      $("targetRule").value = "1"
      physical = plan = null
      try {
        ticks ??= new Int16Array(await unpack(data.ticks))
        if (ticks.length !== data.n * 1680) throw Error("Missing probe samples")
        const q = ticks.subarray(i * 1680, (i + 1) * 1680)
        const record = Array.from({ length: 280 }, (_, j) => Array.from(q.subarray(j * 6, (j + 1) * 6)))
        const result = await read({ ticks: record, lane: data.lanes[i] })
        if (token !== serial || !$("rangeTest") || !$("modal").open) return
        current = i
        plan = result
        log = record
        $("watchForces")?.remove()
        if (window.SAVED_TEST?.loads?.[String(i + 1)]) {
          const link = document.createElement("a")
          link.id = "watchForces"
          link.href = "#goals=" + (i + 1)
          link.textContent = "Watch in 3D"
          $("targetRule").before(link)
        }
        history.replaceState(null, "", "#range=" + (i + 1))
        const s = $("probeAngle")
        s.min = Math.ceil(plan.response[0][0] * 1000) / 1000
        s.max = Math.floor(plan.response.at(-1)[0] * 1000) / 1000
        s.value = plan.closure_mrad || data.actions[i][0]
        $("requestProbe").hidden = !data.requests
        if (data.requests) {
          const jaw = jawOf(plan),
            r = forceLimits(jaw)
          $("goalReadout").textContent = r
            ? "Predicted range " + f(r[0]) + "–" + f(r[1]) + " N"
            : "No working range predicted"
          for (const [j, key] of ["askLow", "askHigh"].entries()) {
            const goal = data.requests[i][j]
            $(key).textContent = f(goal) + " N"
            $(key).onclick = () => {
              const v = requestAngle(jaw, goal)
              $("goalReadout").textContent =
                f(goal) + " N · " + (v ? "Close to " + f(v) + " mrad" : "Decline")
              if (v) {
                s.value = v
                $("fullAxis").value = "0"
                update()
              }
            }
          }
        }
        $("reading").textContent =
          "Trial " +
          (i + 1) +
          " · 280 samples per joint · Lane " +
          data.lanes[i] +
          " · Material properties hidden"
        $("revealFull").hidden = $("fullProbe").hidden = false
        update()
      } catch (e) {
        if ($("rangeTest")) $("reading").textContent = e.message
      }
    }
    $("fullForm").onsubmit = (e) => {
      e.preventDefault()
      choose(Number($("fullNumber").value) - 1)
    }
    $("nextFull").onclick = () => choose((current + 1 + Math.floor(Math.random() * (data.n - 1))) % data.n)
    $("targetRule").onchange = $("fullAxis").onchange = $("probeAngle").oninput = update
    $("revealFull").onclick = async () => {
      const token = serial
      try {
        outcomes ??= JSON.parse(new TextDecoder().decode(await unpack(data.scores)))
        if (token !== serial || !$("rangeTest")) return
        physical = outcomes[current]
        if (Math.abs(plan.closure_mrad - physical.u) > 0.001 || !!plan.closure_mrad !== !!physical.u)
          throw Error("Sensor reading and recorded choice differ.")
        $("reading").textContent = "Trial " + (current + 1) + " · Simulated outcomes"
        $("revealFull").hidden = true
        update()
        $("fullScores").scrollIntoView({ block: "nearest" })
      } catch (e) {
        if ($("rangeTest")) $("reading").textContent = e.message
      }
    }
    $("fullDownload").onclick = () => {
      const link = document.createElement("a")
      link.href = URL.createObjectURL(
        new Blob([log.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv" }),
      )
      link.download = "squeeze-full-" + (current + 1) + "-lane-" + data.lanes[current] + ".csv"
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 400)
    }
    await choose(
      Number.isInteger(initial) && initial >= 0 && initial < data.n
        ? initial
        : Math.floor(Math.random() * data.n),
    )
  }
}
