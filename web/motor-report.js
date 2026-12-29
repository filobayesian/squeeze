// Diagnostics are a consumer of recorded decisions. This code cannot
// steer the physics or supply observations to the controller.
import { $, text, force } from "./adapt-report.js"

export function signal(series, disabled, stopped) {
  const d = series.at(-1)
  const alert = stopped ? series.find((s) => s.slipping) : series.findLast((s) => s.slipping)
  const recent = alert && (d.k - alert.k <= 120 || stopped)
  // Hold a warning long enough to read. The details show its exact time.
  const reading = recent ? alert : d
  const label = !d
    ? "Waiting"
    : recent
      ? disabled
        ? "Ignored"
        : "Alert"
      : d.protecting
        ? "Raised grip"
        : "Quiet"
  text("warning", label)
  $("sensing").disabled = !d
  $("sensing").dataset.alert = recent ? "yes" : "no"
  $("score").style.width = (reading?.score ?? 0) * 100 + "%"
  $("sensing").title = d
    ? (recent ? "Alert score " : "Current score ") +
      reading.score.toFixed(2) +
      " · Inspect the motor readings"
    : "Waiting for a full motor history"
}

function download(inputs) {
  const data = JSON.stringify(inputs)
  const file = new Blob([data], { type: "application/json" })
  const a = document.createElement("a")
  a.download = "squeeze-motors.json"
  a.href = URL.createObjectURL(file)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function check(inputs, log) {
  const node = $("proof")
  const dialog = $("motorDialog")
  node.dataset.verified = "pending"
  text(node, "Replaying the motor log without the simulation…")
  const worker = new Worker(new URL("../assets/motor-check.worker.js?v=2", document.baseURI), {
    type: "module",
  })
  const stop = () => worker.terminate()
  dialog.addEventListener("close", stop, { once: true })
  const failed = () => {
    text(node, "Replay could not verify this log. Save it to check the readings offline.")
    node.dataset.verified = "no"
    stop()
  }
  worker.onerror = failed
  // Only the packet stream enters the verifier. Compare its outputs here,
  // outside the worker, including every value in every forecast curve.
  const expected = log
    .filter((r) => r.decision)
    .map(({ decision: { k, alternatives, ...rest } }) => ({ k, ...rest }))
  worker.onmessage = ({ data }) => {
    if (data.error || JSON.stringify(data.decisions) !== JSON.stringify(expected)) return failed()
    const n = inputs.readings.length.toLocaleString("en-US")
    const m = expected.length.toLocaleString("en-US")
    text(
      node,
      "Motor log verified. A separate replay matched all " +
        n +
        " jaw commands and " +
        m +
        (m === "1" ? " forecast" : " forecasts") +
        " without the scene.",
    )
    node.dataset.verified = "yes"
    stop()
  }
  worker.postMessage(inputs)
}

// Score the warning after the lift. The evaluation is confined to this
// viewer. Neither the decision process nor the replay sees these positions.
function evaluateTiming(log, warning) {
  const grade = $("timingGrade")
  grade.hidden = !log.some((r) => r.finish >= 0)
  if (grade.hidden) return
  const onset = log.find(
    (r, i) => r.k >= 10 && r.finish < 0 && !r.arms[1].lost && r.arms[1].gap - log[i - 10].arms[1].gap > 0.25,
  )
  const diff = warning && onset ? (warning.k - onset.k) * 10 : null
  grade.dataset.early = String(!!warning && (!onset || diff < 0))
  const result =
    diff !== null
      ? diff === 0
        ? "The alert coincided with the first measurable slip."
        : "The alert came " +
          Math.abs(diff) +
          " ms " +
          (diff < 0 ? "before" : "after") +
          " the first measurable slip."
      : warning
        ? "The arm warned without measurable slip before transfer."
        : onset
          ? "The carton slipped before transfer without a warning."
          : "No measurable slip or warning before transfer."
  text(grade, "Simulation check. " + result)
}

export function inspectMotors(log, series, disabled, profile) {
  const match = profile === "aligned" || profile === "fresh"
  const warning = series.find((d) => d.slipping)
  const now = warning ?? series.at(-1)
  if (!now) return
  const previous = series.find((d) => d.k === now.k - 40) ?? series[0]
  const at = (d) => {
    const i = d.k - log[0].k
    const pulse = log.slice(i - 4, i + 1).map((r) => r.reading)
    const avg = (key, index) => pulse.reduce((sum, r) => sum + r[key][index], 0) / pulse.length
    const single = log[i - (log[i].signal.alignment?.samples ?? 0)].reading
    return [
      force(single.request),
      single.position[5] + " counts",
      (avg("current", 1) * 10).toFixed(0) + " mA",
      (log[i].signal.measured * 10).toFixed(0) + " mA",
      d.score.toFixed(2),
      force(d.goal),
    ]
  }
  const time = (d) => ((d.k - log[0].k + 1) / 100).toFixed(2) + " s"
  text("now", warning ? "Alert" : "Latest")
  text(
    "observed",
    warning
      ? "First alert at " +
          time(now) +
          " of simulated time. " +
          (disabled
            ? "The arm ignored the alert."
            : now.goal > log[now.k - log[0].k].reading.request
              ? "The arm asked for a firmer grip."
              : "The model checked whether a tighter grip could damage the walls.")
      : "No slip alert through " + time(now) + ". The arm checks the motor history every 0.1 seconds.",
  )
  const a = at(previous),
    b = at(now)
  const labels = [
    "Grip before decision",
    "Jaw position",
    "Gripper current",
    "Elbow current",
    "Slip score",
    "New grip request",
  ]
  $("evidence").innerHTML = labels
    .map((s, i) => "<tr><td>" + s + "</td><td>" + a[i] + "</td><td>" + b[i] + "</td></tr>")
    .join("")
  text(
    "meaning",
    previous === now
      ? "This is the first estimate."
      : time(previous) +
          " and " +
          time(now) +
          ". " +
          (a[1] === b[1] && a[2] !== b[2]
            ? "The jaw reported the same position while motor current changed. "
            : "") +
          "The detector compares six pulses at a time.",
  )
  if (match) {
    const lag = log[now.k - log[0].k].signal.alignment.samples
    text(
      "meaning",
      $("meaning").textContent +
        (lag === null
          ? " Timing was inconclusive. The arm used the original readings."
          : " The first five pulses put the current delay at " + lag * 10 + " ms."),
    )
  }
  evaluateTiming(log, warning)
  const inputs = {
    ...(match ? { alignCurrent: true } : {}),
    disableSlip: disabled,
    initialJaw: log.find((r) => r.k === -1).reading.position[5],
    readings: log.filter((r) => r.k >= 0 && r.finish < 0).map((r) => r.reading),
  }
  $("log").onclick = () => download(inputs)
  $("retest").hidden =
    !warning ||
    disabled ||
    !series.slice(-2400).includes(warning) ||
    warning.goal === log[warning.k - log[0].k].requests[1]
  $("motorDialog").showModal()
  check(inputs, log)
}
