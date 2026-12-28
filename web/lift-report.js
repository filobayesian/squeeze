import { interpolate } from "./lift-policy.mjs"

const $ = (id) => document.getElementById(id)
const n = (x) => (Math.abs(x) < 0.01 ? "0" : x.toFixed(2))
export function fillRange(node) {
  const pct = (Number(node.value) - Number(node.min)) / Math.max(0.0001, Number(node.max) - Number(node.min))
  node.style.setProperty("--pct", 100 * pct + "%")
}
export function chart(rows, weigh) {
  if (!rows.length) return
  const canvas = $("chart"),
    ctx = canvas.getContext("2d")
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    scale = Math.min(devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const left = 35,
    y0 = h - 22
  const end = rows.at(-1),
    first = rows[0]
  const total = Math.max((end.k - first.k) * 0.01, 5)
  const axis = (k) => left + (((k - first.k) * 0.01) / total) * (w - left - 9)
  const y = (n) => y0 - (n / 4) * (y0 - 12)
  ctx.font = "550 12px DM, sans-serif"
  ctx.textBaseline = "middle"
  ctx.lineWidth = 1
  for (const a of [0, 2, 4]) {
    ctx.textAlign = "left"
    ctx.fillStyle = a === 4 ? "#a32a40" : "#4a657f"
    ctx.fillText(a + " N", 1, y(a))
    ctx.beginPath()
    ctx.setLineDash(a === 4 ? [5, 4] : [])
    ctx.strokeStyle = a === 4 ? "#d06976" : "#cbdaea"
    ctx.moveTo(left, y(a))
    ctx.lineTo(w - 7, y(a))
    ctx.stroke()
  }
  ctx.textAlign = "center"
  ctx.fillStyle = "#4a657f"
  const step = Math.max(1, Math.ceil(total / (w < 600 ? 5 : 10)))
  for (let t = 0; t < total; t += step) ctx.fillText(t + " s", axis(first.k + t * 100), h - 7)
  // A continuous drag is a single intervention until the load settles or reverses.
  let mark = null,
    previous = 0
  const changes = []
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    if (r.k < weigh) continue
    const direction = Math.sign(r.grams - rows[i - 1].grams)
    if (!direction) continue
    if (!mark || mark.direction !== direction || r.k - previous > 25) {
      mark = { k: r.k, direction, target: r.target }
      changes.push(mark)
    }
    mark.target = r.target
    previous = r.k
  }
  let edge = w
  for (const marker of changes.reverse()) {
    const x = axis(marker.k)
    if (x > edge - 5) continue
    ctx.strokeStyle = "#6f8399"
    ctx.setLineDash([2, 4])
    ctx.beginPath()
    ctx.moveTo(x, 12)
    ctx.lineTo(x, y0)
    ctx.stroke()
    const label = "To " + marker.target + " g"
    ctx.textAlign = "right"
    const size = ctx.measureText(label).width + 8
    if (x > left + size) {
      ctx.fillText(label, x - 5, y(3.25))
      edge = x - size
    } else edge = x
  }
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  for (const i of [1, 0]) {
    const color = i ? "#1256d9" : "#425d76"
    ctx.beginPath()
    ctx.setLineDash(i ? [] : [5, 5])
    ctx.lineWidth = i ? 2.8 : 1.9
    ctx.strokeStyle = color
    let x, yValue
    for (const row of rows) {
      x = axis(row.k)
      yValue = y(row.arms[i].pinch)
      ctx.lineTo(x, yValue)
    }
    ctx.stroke()
    ctx.beginPath()
    ctx.fillStyle = color
    ctx.arc(x, yValue, i ? 4 : 3, 0, 2 * Math.PI)
    ctx.fill()
  }
  canvas.setAttribute(
    "aria-label",
    "Squeeze per finger. Peak fixed " +
      end.arms[0].peak.toFixed(2) +
      " N. Peak adaptive " +
      end.arms[1].peak.toFixed(2) +
      " N. Dent limit 4 N.",
  )
}

function write(id, value) {
  $(id).textContent = value
}
export function inspect(history, settings, measure, interventions) {
  const samples = history.filter(
    (r) => r.finish < 0 && r.k >= 0 && r.decision && r.signal && (r.k + 1) % 5 === 0,
  )
  if (!samples.length) return
  const scrub = $("scrub"),
    test = $("try")
  scrub.max = samples.length - 1
  scrub.value = scrub.max
  const button = $("branch")
  let revision = 0
  const update = () => {
    const version = ++revision
    fillRange(scrub)
    fillRange(test)
    const row = samples[Number(scrub.value)]
    const { free, measured, load } = row.signal
    write(
      "moment",
      ((row.k - settings.start) * 0.01).toFixed(2) +
        " s into the run · " +
        row.grams.toFixed(0) +
        " g in the simulator",
    )
    write("free", free.toFixed(1))
    write("measured", measured.toFixed(1))
    write("load", Math.abs(load).toFixed(1))
    const { curve, goal } = row.decision
    const action = (300 - Number(test.value)) / 10
    write("angle", action.toFixed(1) + " mrad")
    test.setAttribute("aria-valuetext", action.toFixed(1) + " milliradians")
    const body = $("branches")
    button.disabled = false
    write("branch", "Test all 3 grips")
    write("verdict", "Compare the predictions with three new MuJoCo runs from this grasp.")
    write("tableKey", "Model predictions")
    body.replaceChildren()
    const mm = (x) => (x < 1e-6 ? "0 mm" : x < 0.01 ? "<0.01 mm" : n(x) + " mm")
    for (const [name, target] of [
      ["Fixed", row.fixed],
      ["Chosen", goal],
      ["Yours", action],
    ]) {
      const [, slip, wall, peak] = interpolate(curve, target)
      const tr = document.createElement("tr")
      const th = document.createElement("th")
      th.scope = "row"
      th.textContent = name + " · " + target.toFixed(2)
      tr.append(th)
      for (const value of [n(peak) + " N", mm(slip), mm(wall)]) {
        const td = document.createElement("td")
        td.textContent = value
        tr.append(td)
      }
      body.append(tr)
    }
    button.onclick = async () => {
      button.disabled = true
      write("branch", "Testing…")
      write("verdict", "Restoring the right arm and carton for each grip…")
      try {
        const answer = await measure(row.k, action)
        if (scrub.oninput !== update || version !== revision) return
        interventions.push(answer)
        for (const [i, t] of answer.trials.entries()) {
          const verdict = !t.held ? "Slipped" : t.peak_N > settings.yield_N ? "Over 4 N" : "Held"
          const cells = body.rows[i].cells
          const entries = [verdict, n(t.peak_N) + " N", mm(t.slip_mm), mm(t.wall_mm)]
          for (const [j, value] of entries.entries()) {
            const result = document.createElement("span")
            result.textContent = value
            result.className = "actual"
            if (j === 0) result.dataset.status = verdict === "Held" ? "ok" : "bad"
            cells[j].append(result)
          }
        }
        write("tableKey", "Prediction above · Measured result in bold below")
        write("branch", "Tested")
        write(
          "verdict",
          "Three fresh simulations at " + Math.round(row.grams) + " g. Move either slider to test again.",
        )
      } catch (error) {
        if (scrub.oninput !== update || version !== revision) return
        button.disabled = false
        write("branch", "Try again")
        write("verdict", error.message)
      }
    }
  }
  scrub.oninput = test.oninput = update
  $("export").onclick = () => {
    const forecasts = []
    const frames = history.map(({ decision, ...rest }) => {
      if (decision && rest.finish < 0 && (rest.k + 1) % 5 === 0) forecasts.push({ k: rest.k, ...decision })
      return rest
    })
    const record = {
      experiment: "Squeeze / mid-lift",
      simulator: "MuJoCo 3.17.0, Cyberwave export",
      settings,
      step_s: 0.01,
      packet: [
        "shoulder_rad",
        "elbow_rad",
        "wrist_rad",
        "shoulder_rad_s",
        "elbow_rad_s",
        "wrist_rad_s",
        "shoulder_delta_rad_s",
        "elbow_delta_rad_s",
        "wrist_delta_rad_s",
        "elbow_motor_mNm",
      ],
      armOrder: ["fixed", "adaptive"],
      units:
        "time in steps k, mass in g, distances in mm, jaw and goal in mrad, command in radians, motor torque in mN·m, force in N",
      curve: ["target_mrad", "slip_mm", "wall_mm", "peak_N", "held_N", "lost_fraction"],
      forecasts,
      frames,
      trialOrder: ["original", "chosen", "user"],
      interventions,
    }
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([JSON.stringify(record)], { type: "application/json" }))
    link.download = "Squeeze-mid-lift.json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 3000)
  }
  update()
  $("predictions").showModal()
}
