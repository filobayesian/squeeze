// The score buffer is separate. Only six count columns and pickup side enter the worker.
import { atStop, lineValues } from "./window-info.js"
import { rangeTabs, fullRange } from "./full-range.js"
const $ = (id) => document.getElementById(id)
const n = (x, d = 3) => Number(x).toFixed(d)
const trialName = (r) =>
  r === "intact" ? "Delivered intact" : r === "returned" ? "Left on pad" : r[0].toUpperCase() + r.slice(1)
const shade = (o) =>
  o === "intact" ? "#067762" : o === "returned" ? "#425d72" : o === "dented" ? "#b3351a" : "#965308"
const term = (x, u) => (x == null ? "—" : n(x) + " " + u)
const row = (who, x, v) =>
  '<tr><th scope="row">' +
  who +
  "</th><td>" +
  (x ? n(x) : "Decline") +
  "</td><td>" +
  term(x ? v[1] : null, "N") +
  "</td><td>" +
  term(v[2], "mm") +
  '</td><td style="font-weight:700;color:' +
  shade(v[0]) +
  '">' +
  trialName(v[0]) +
  "</td></tr>"
async function unpack(data) {
  const packed = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))
  return new Response(stream).arrayBuffer()
}
function draw(plan, grid, idx, truth, wall) {
  const broad = !!plan.response,
    start = broad ? 11 : 17,
    end = broad ? 44 : 32
  const X = (u) => 54 + ((u - start) * 677) / (end - start)
  const series = lineValues(plan, wall).filter(([u]) => u >= start && u <= end)
  const projected = series.map((v) => v[1])
  const values = truth ? truth.grid.map((o) => (wall ? o[2] : o[0] === "intact" ? o[1] : null)) : []
  const all = [...projected, ...values.filter((x) => x != null).map((v) => (wall ? Math.min(1.65, v) : v))]
  const low = Math.floor((Math.min(...all, wall ? 1 : Infinity) - 0.05) * 5) / 5
  const hi =
    low + Math.max(0.4, Math.ceil(((wall ? Math.max(1, ...all) : Math.max(...all)) + 0.05 - low) / 0.4) * 0.4)
  const Y = (v) => 184 - (155 * (v - low)) / (hi - low)
  const point = grid[idx],
    hint = atStop(plan, point)?.[wall ? "wall" : "force"]
  let s =
    '<svg role="img" aria-label="Predicted ' +
    (wall ? "peak wall travel" : "carry force") +
    ' by jaw position" viewBox="0 0 760 260" font-size="13" fill="#466479">'
  if (plan.low_mrad < plan.high_mrad) {
    const l = X(Math.max(start, plan.low_mrad)),
      r = X(Math.min(end, plan.high_mrad))
    if (l < r) s += '<rect x="' + l + '" y="25" width="' + (r - l) + '" height="162" fill="#e1f4ef"/>'
  }
  for (let i = 0; i < 5; i++) {
    const v = low + ((hi - low) * i) / 4
    s +=
      '<path d="M54 ' +
      Y(v) +
      'H731" stroke="#cfdce3"/><text x="42" y="' +
      (Y(v) + 4) +
      '" text-anchor="end">' +
      n(v, 1) +
      "</text>"
  }
  if (wall)
    s +=
      '<path d="M54 ' +
      Y(1) +
      'H731" stroke="#983d21" stroke-dasharray="6 3"/><text x="725" y="' +
      (Y(1) - 5) +
      '" text-anchor="end" fill="#953813">Dent</text>'
  s +=
    '<path d="' +
    series.map(([u, v], j) => (j ? "L" : "M") + n(X(u), 2) + " " + n(Y(v), 2)).join("") +
    '" stroke="#175dd2" fill="none" stroke-width="2.8"/>'
  s += '<path d="M' + X(point) + ' 16V220" stroke="#16354b" stroke-width="2"/>'
  if (hint != null)
    s +=
      '<circle cx="' +
      X(point) +
      '" cy="' +
      Y(hint) +
      '" r="5" fill="#1257ce" stroke="white" stroke-width="1.5"/>'
  for (const [j, u] of grid.entries()) {
    const x = X(u),
      color = truth ? shade(truth.grid[j][0]) : "#cad8df"
    s +=
      '<rect rx="3" x="' +
      (x - 8) +
      '" y="200" width="16" height="15" fill="' +
      color +
      '"' +
      (j === idx ? ' stroke="#0f304b" stroke-width="2.5"' : "") +
      "/>"
    if (!(j % 4)) s += '<text x="' + x + '" y="246" text-anchor="middle">' + (broad ? n(u, 1) : u) + "</text>"
    if (values[j] == null) continue
    const v = values[j]
    s +=
      v > hi
        ? '<path d="M' + x + ' 14l-5 10h10z" fill="' + color + '"/>'
        : '<circle cx="' +
          x +
          '" cy="' +
          Y(v) +
          '" r="4" fill="' +
          color +
          '" stroke="white" stroke-width="1"/>'
  }
  if (truth?.u) s += '<path d="M' + X(truth.u) + ' 220l-5 9h10z" fill="#132f46"/>'
  return s + "</svg>"
}

export function startTest(data, grid, modal, read) {
  const broad = !!data.lanes
  let ticks = null,
    scores = null,
    serial = 0
  const broadTest = async (initial) => {
    let answer = null,
      model = null,
      current = -1
    modal(
      "Can you choose a grip?",
      (data.full ? rangeTabs(false) : "") +
        "<p>Try any of the " +
        data.n.toLocaleString("en-US") +
        " held-out cartons. The model forecasts what a new jaw position will do. You get its predictions before you choose.</p>" +
        '<form class="buttons" id="testForm"><label for="number">Trial</label><input id="number" type="number" min="1" max="' +
        data.n +
        '" step="1" required><button>Load</button><button type="button" class="outline" id="drawProbe">Draw another</button></form>' +
        '<div id="reading" role="status"></div><div id="exercise" hidden><div class="buttons"><select id="measure" aria-label="Prediction"><option value="force">Force per finger</option><option value="wall">Peak wall travel</option></select><b id="readout"></b></div>' +
        '<figure id="profile"></figure><figcaption id="caption"></figcaption>' +
        '<div class="buttons"><label for="challengePos">Jaw closure</label><input type="range" min="0" max="' +
        (grid.length - 1) +
        '" step="1" id="challengePos"><output id="desired" for="challengePos"></output></div>' +
        '<div class="buttons"><button id="submitGrip">Test this grip</button><button id="declineGrip">Leave on pad</button><button id="downloadLog">Download probe</button></div><div id="verdict"></div></div>',
    )
    if (data.full)
      $("rangeTab").onclick = () => {
        serial++
        uniform()
      }
    let raw,
      locked = -1
    const update = () => {
      if (!model) return
      const j = Number($("challengePos").value),
        wall = $("measure").value === "wall"
      const u = grid[j],
        pred = atStop(model, u)
      $("desired").textContent = n(u, broad ? 3 : 1) + " mrad"
      $("readout").textContent = pred
        ? "Forecast    " + (wall ? term(pred.wall, "mm") : term(pred.force, "N"))
        : "Outside forecast range"
      $("profile").innerHTML = draw(model, grid, j, answer, wall)
      $("caption").textContent = answer
        ? (wall
            ? "Dots include failed moves. Triangles above the scale mark impacts."
            : "Dots show intact deliveries.") +
          " Green means intact, red means dented and amber means another failure. The black triangle marks the robot’s choice if it tried."
        : "Shading marks the predicted grip range when the model finds one. " +
          (broad ? "The line covers the model’s search interval. " : "The line assumes a completed carry. ") +
          "Select a point or move the slider to test one of " +
          grid.length +
          " jaw positions."
      if (!answer) return
      const t = answer.props
      $("verdict").innerHTML =
        "<p><b>" +
        n(t[0], 1) +
        " g</b> &nbsp;·&nbsp; Friction <b>" +
        n(t[1]) +
        "</b> &nbsp;·&nbsp; Wall yield <b>" +
        n(t[2]) +
        ' N</b></p><div class="table"><table><thead><tr><th>Choice</th><th>mrad</th><th>Force</th><th>Peak wall</th><th>Outcome</th></tr></thead><tbody>' +
        row("Robot", answer.u, answer.own) +
        (locked < 0
          ? row("You", 0, [answer.clear ? "returned" : "bad probe", 0, answer.first])
          : row("You", grid[locked], answer.grid[locked])) +
        (locked === j ? "" : row("Slider", u, answer.grid[j])) +
        "</tbody></table></div>" +
        '<p class="minor">Every position starts at the same physical release. Try all ' +
        answer.grid.length +
        " positions on the slider. A refusal earns no delivery credit.</p>"
    }
    const choose = async (i) => {
      const token = ++serial
      $("exercise").hidden = true
      $("number").value = i + 1
      $("reading").textContent = "Reading the six joint encoders…"
      answer = model = null
      try {
        ticks ??= new Int16Array(await unpack(data.ticks))
        if (ticks.length !== data.n * 1680) throw Error("Missing probe samples")
        const q = ticks.subarray(i * 1680, (i + 1) * 1680)
        const record = Array.from({ length: 280 }, (_, j) => Array.from(q.subarray(j * 6, (j + 1) * 6)))
        const result = await read({ ticks: record, lane: data.lanes?.[i] ?? 0 })
        if (token !== serial || !$("reading") || !$("modal").open) return
        model = result
        current = i
        raw = record
        if ($("modal").open) history.replaceState(null, "", "#blind=" + (i + 1))
        $("challengePos").value = broad ? 9 : grid.indexOf(24)
        $("exercise").hidden = false
        $("submitGrip").hidden = $("declineGrip").hidden = false
        $("verdict").innerHTML = ""
        $("reading").textContent =
          "Trial " +
          (i + 1) +
          "  ·  280 samples per joint  ·  Lane " +
          (data.lanes?.[i] ?? 0) +
          "  ·  Material properties hidden"
        update()
      } catch (e) {
        if ($("reading")) $("reading").textContent = e.message
      }
    }
    async function reveal(skip) {
      const token = serial
      locked = skip ? -1 : Number($("challengePos").value)
      try {
        scores ??= JSON.parse(new TextDecoder().decode(await unpack(data.scores)))
        if (token !== serial || !$("exercise")) return
        answer = scores[current]
        if (Math.abs(answer.u - model.closure_mrad) > 0.001) throw Error("Forecast and replay differ.")
        $("submitGrip").hidden = $("declineGrip").hidden = true
        $("reading").textContent = "Trial " + (current + 1) + "  ·  Measured simulation outcomes"
        update()
        $("verdict").scrollIntoView({ block: "nearest" })
      } catch (e) {
        if ($("reading")) $("reading").textContent = e.message
      }
    }
    $("challengePos").oninput = $("measure").onchange = update
    $("profile").onclick = (e) => {
      const svg = $("profile").querySelector("svg")
      if (!svg || !model) return
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse())
      const u = (broad ? 11 : 17) + ((pt.x - 54) * (broad ? 33 : 15)) / 677
      $("challengePos").value = grid.reduce((a, x, i) => (Math.abs(x - u) < Math.abs(grid[a] - u) ? i : a), 0)
      update()
    }
    $("submitGrip").onclick = () => reveal(false)
    $("declineGrip").onclick = () => reveal(true)
    $("drawProbe").onclick = () => choose((current + 1 + Math.floor(Math.random() * (data.n - 1))) % data.n)
    $("testForm").onsubmit = (e) => {
      e.preventDefault()
      choose(Number($("number").value) - 1)
    }
    $("downloadLog").onclick = () => {
      const link = document.createElement("a")
      link.href = URL.createObjectURL(
        new Blob([raw.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv" }),
      )
      link.download = broad
        ? "squeeze-" + (current + 1) + "-lane-" + data.lanes[current] + ".csv"
        : "grip-window-" + (current + 1) + ".csv"
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 400)
    }
    await choose(
      Number.isInteger(initial) && initial >= 0 && initial < data.n
        ? initial
        : Math.floor(Math.random() * data.n),
    )
  }
  const uniform = data.full ? fullRange(data.full, modal, read, unpack, broadTest) : null
  return (initial, wide = false) => (wide && uniform ? uniform(initial) : broadTest(initial))
}
