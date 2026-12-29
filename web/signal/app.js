import { histories, replayPair } from "./run.mjs"
const $ = (id) => document.getElementById(id)
const text = (id, content) => {
  $(id).textContent = content
}
const stream = (i) => (i === 0 ? "A" : "B")
const current = (n) => n.toFixed(0) + " mA"
const force = (n) => n.toFixed(2) + " N"
const format = (n) => n.toLocaleString("en-US")
const modes = ["original", "gripper", "elbow"]
const two = (i) => String(i).padStart(2, "0")
const set = (key, value) => (document.documentElement.dataset[key] = value)
let model,
  recordings,
  mode = "original",
  series = 0
async function unpack(field) {
  const data = Uint8Array.from(atob($(field).textContent.trim()), (s) => s.charCodeAt(0))
  const decoded = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))
  return new Response(decoded).json()
}

function layout() {
  $("icon").href = "data:image/svg+xml," + encodeURIComponent(document.querySelector(".brand svg").outerHTML)
  document.querySelector(".inputs").innerHTML = [0, 1]
    .map(
      (i) =>
        '<div class="input" data-stream="' +
        stream(i) +
        '"><div class="trace-head"><strong><span class="dot">' +
        stream(i) +
        "</span>" +
        (i ? "Steady friction" : "Friction fell") +
        '</strong><b id="amp' +
        i +
        '"></b></div><svg id="chart' +
        i +
        '" viewBox="0 0 360 60" preserveAspectRatio="none" role="img"></svg></div>',
    )
    .join("")
  document.querySelector(".decisions").innerHTML = [0, 1]
    .map(
      (i) =>
        '<div class="decision" id="decision' +
        i +
        '"><div class="output-head"><strong>Run ' +
        stream(i) +
        '</strong><span class="received" id="source' +
        i +
        '"></span></div><div class="scores"><span class="state" id="state' +
        i +
        '"></span><b id="score' +
        i +
        '"></b></div><div class="track" aria-hidden="true"><i id="bar' +
        i +
        '"></i></div><div class="requested">Grip per finger <strong id="grip' +
        i +
        '"></strong></div></div>',
    )
    .join("")
  for (let i = 1; i < recordings.length; i++) $("pair").add(new Option("Test pair " + two(i), i))
}

// The current charts use the same zero and upper limit, including on mobile.
function plot(i, samples, top, elbow, other) {
  const close = samples.slice(elbow ? -10 : -5)
  const mean = close.reduce((sum, v) => sum + v, 0) / close.length
  text("amp" + i, current(mean))
  const chart = $("chart" + i)
  const points = samples
    .flatMap((v, k) => {
      const y = 49 - (46 * v) / top
      return [6 * k + "," + y, 6 * (k + 1) + "," + y]
    })
    .join(" ")
  const guides = [0, 1, 2, 3, 4, 5]
    .map((k) => '<rect fill="#eff4fa" x="' + (60 * k + 30) + '" y="0" width="30" height="51"/>')
    .join("")
  chart.setAttribute(
    "aria-label",
    "Recording " +
      stream(i) +
      ". Six pulses. Scale from zero to " +
      current(top) +
      ". Final " +
      (elbow ? "pulse" : "closing") +
      " average " +
      current(mean) +
      ".",
  )
  const differences = samples
    .map((v, k) =>
      v === other[k] ? "" : '<rect class="change" x="' + (6 * k + 0.5) + '" width="5" y="55" height="4"/>',
    )
    .join("")
  chart.innerHTML =
    guides +
    differences +
    '<path d="M0 49H360M0 26H360" stroke="#dce6f1" stroke-width="1"/><polyline points="' +
    points +
    '"/>'
}
let transition = 0,
  offset = 0
function wires(swapped) {
  cancelAnimationFrame(transition)
  const to = swapped ? 1 : 0,
    from = offset,
    start = performance.now()
  const draw = (v) => {
    offset = v
    const a = 50 + v * 100,
      b = 150 - v * 100
    $("wireA").setAttribute("d", "M0 50 C52 50 48 " + a + " 100 " + a)
    for (const id of ["clearB", "wireB"]) $(id).setAttribute("d", "M0 150 C52 150 48 " + b + " 100 " + b)
  }
  if (to === from || matchMedia("(prefers-reduced-motion: reduce)").matches) return draw(to)
  function tick(t) {
    const progress = Math.min(1, Math.max(0, (t - start) / 250))
    draw(from + (to - from) * progress * progress * (3 - 2 * progress))
    if (progress < 1) transition = requestAnimationFrame(tick)
  }
  transition = requestAnimationFrame(tick)
}
function describe(base, selected, samples) {
  const a = selected[0].slipping,
    b = selected[1].slipping
  const different = samples[0].filter((v, i) => samples[1][i] !== v).length
  const channel = mode === "elbow" ? "elbow" : "gripper"
  if (mode === "original") {
    text("story", a ? "Only A raises a slip alert." : "Neither recording triggers an alert.")
    text(
      "explain",
      different +
        " of the last 60 gripper current readings differ. " +
        (a
          ? "Swap gripper current to see if B raises the alert instead."
          : "A drop in friction can leave the grasp stable. The detector waits for evidence of motion."),
    )
  } else {
    const moved = base[0].slipping && !base[1].slipping && !a && b
    const story = moved
      ? "The alert moved from A to B."
      : a && b
        ? "Both recordings trigger an alert."
        : a
          ? "The alert stayed with A."
          : b
            ? "B now triggers an alert."
            : base[0].slipping
              ? "Neither score clears the threshold."
              : "Both recordings stay quiet."
    text("story", story)
    const source = "Only the " + channel + " current was exchanged. "
    const note = moved
      ? "The stronger grip request followed it."
      : a
        ? "The gripper readings stayed with their original recordings."
        : base[0].slipping
          ? "A’s original score was " +
            base[0].score.toFixed(3) +
            ". The other readings matter in this pair too."
          : "A change of friction alone does not guarantee a slip."
    text(
      "explain",
      source +
        (moved && selected[1].goal <= selected[1].prior
          ? "The controller raised the warning without increasing the grip."
          : note),
    )
  }
}

// Cache only decisions already calculated on this device. Every fresh load
// starts with the recordings and weights alone.
const calculated = new WeakMap()
function recorded(rows, channel) {
  if (!calculated.has(rows)) calculated.set(rows, new Map())
  const saved = calculated.get(rows)
  if (!saved.has(channel)) saved.set(channel, replayPair(model, rows, channel))
  return saved.get(channel)
}
function render() {
  const rows = recordings[series]
  const swapped = mode !== "original",
    elbow = mode === "elbow"
  const original = recorded(rows, "original")
  const out = swapped ? recorded(rows, mode) : original
  const cut = original[0].end + 1
  const recent = rows.slice(cut - 60, cut)
  const samples = [0, 1].map((i) => recent.map((r) => 10 * r[(elbow ? 13 : 14) + i * 8]))
  const top = Math.max(50, Math.ceil(Math.max(...samples.flat()) / 50) * 50)
  text("inputName", elbow ? "Elbow current" : "Gripper current")
  for (const b of document.querySelectorAll("button[data-channel]"))
    b.setAttribute("aria-pressed", b.dataset.channel === mode)
  for (const [i, d] of out.entries()) {
    plot(i, samples[i], top, elbow, samples[1 - i])
    const donor = stream(swapped ? 1 - i : i)
    const box = $("decision" + i)
    box.dataset.event = d.slipping ? "yes" : "no"
    box.dataset.stream = donor
    box.dataset.score = String(d.score)
    box.dataset.request = String(d.goal)
    text("state" + i, d.slipping ? "Alert" : "Quiet")
    text("source" + i, "From " + donor)
    text("score" + i, d.score.toFixed(3))
    $("bar" + i).style.width = d.score * 100 + "%"
    text("grip" + i, d.prior.toFixed(2) + " → " + force(d.goal))
  }
  const message = rows.every((r) => r[12] === r[20])
    ? "All " + format(rows.length) + " jaw readings match."
    : "Jaw readings differ."
  text("same", message + " Ticks mark different current readings.")
  wires(swapped)
  describe(original, out, samples)
  set("case", series)
  set("channel", mode)
}
function save() {
  const [A, B] = histories(recordings[series], mode)
  const file = new Blob([JSON.stringify({ A, B })], { type: "application/json" })
  const a = document.createElement("a")
  a.download = "motor-inputs-" + (series ? two(series) : "featured") + "-" + mode + ".json"
  a.href = URL.createObjectURL(file)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
async function repeat() {
  $("repeat").disabled = true
  $("exception").hidden = true
  const missed = []
  const progress = $("progress")
  progress.value = 0
  progress.hidden = false
  text("stats", "Replaying the trained model…")
  let alerts = 0,
    cleared = 0,
    gripper = 0,
    elbow = 0,
    control = 0
  const move = (pair) => !pair[0].slipping && pair[1].slipping
  for (let i = 1; i < recordings.length; i++) {
    const scores = []
    for (const channel of modes) {
      await new Promise((resolve) => setTimeout(resolve, 6))
      scores.push(recorded(recordings[i], channel))
    }
    const [normal, grip, arm] = scores
    if (normal[1].slipping) control++
    if (normal[0].slipping && !normal[1].slipping) {
      alerts++
      if (!grip[0].slipping) cleared++
      if (move(grip)) gripper++
      else missed.push(i)
      if (move(arm)) elbow++
    }
    progress.value = i
  }
  progress.hidden = true
  text(
    "stats",
    "A raised " +
      alerts +
      " alerts and B raised " +
      control +
      ". Swapping gripper current cleared " +
      cleared +
      " of A’s alerts and moved " +
      gripper +
      " to B. Swapping elbow current moved " +
      elbow +
      " to B.",
  )
  if (missed.length === 1) {
    const sample = missed[0]
    $("exception").textContent = "Inspect the exception in pair " + two(sample)
    $("exception").hidden = false
    $("exception").onclick = () => {
      series = sample
      mode = "gripper"
      $("pair").value = String(sample)
      render()
      document.querySelector("button[data-channel=gripper]").focus()
      $("experiment").scrollIntoView({ block: "start" })
    }
  }
  $("repeat").disabled = false
}
async function start() {
  ;[model, recordings] = await Promise.all([unpack("weights"), unpack("recordings")])
  if (recordings.length !== 41) throw Error("Incomplete dataset.")
  layout()
  if (/^https?:$/.test(location.protocol))
    for (const link of document.querySelectorAll(".lift")) link.href = "./adapt/?demo=1"
  const selection = Number(new URLSearchParams(location.search).get("pair"))
  if (Number.isInteger(selection) && selection > 0 && selection < recordings.length) series = selection
  $("pair").value = String(series)
  for (const b of document.querySelectorAll("button[data-channel]"))
    b.onclick = () => {
      mode = b.dataset.channel
      render()
    }
  $("pair").onchange = () => {
    series = Number($("pair").value)
    mode = "original"
    render()
  }
  $("save").onclick = save
  $("repeat").onclick = repeat
  render()
  $("load").hidden = true
  $("experiment").hidden = $("checkSection").hidden = $("pair").disabled = false
}
start().catch((e) => {
  text("load", "The detector could not start. Open the complete file in a current browser.")
  console.error(e)
})
