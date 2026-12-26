import { buildScene, bodies, planView } from "./scene.js"
const $ = (id) => document.getElementById(id)
const text = (id, value) => {
  $(id).textContent = value
}
const motion = matchMedia("(prefers-reduced-motion: reduce)")
const end = (clip) => clip.t.at(-1)
const labels = ["first", "second"]
export function rangeFill(el) {
  const ratio = (Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))
  el.style.setProperty("--pct", 100 * ratio + "%")
}
function cameraView(parent, geo) {
  const view = parent.querySelector(".viewport")
  const canvas = view.querySelector("canvas")
  let scene
  try {
    scene = buildScene(canvas, view, geo)
  } catch {
    const flat = document.createElement("canvas")
    flat.setAttribute("aria-label", "Plan view of the simulated arm")
    canvas.replaceWith(flat)
    scene = planView(flat, view)
    $("cameras").hidden = true
  }
  return {
    scene,
    tag: parent.querySelector(".tag span"),
    detail: parent.querySelector(".tag strong"),
    display: parent.querySelector(".telemetry"),
  }
}

export function viewer(geo) {
  const cards = []
  let which = "detail",
    flat = false,
    paths = [],
    elapsed = 0,
    frame = 0,
    last = 0,
    finish,
    probe,
    playing = false,
    done = true
  const pause = () => {
    cancelAnimationFrame(frame)
    playing = false
    $("playbackButton").setAttribute("aria-label", "Play")
    $("playbackButton").querySelector("use").setAttribute("href", "#play")
  }
  function stop() {
    pause()
    finish = null
    done = true
    $("stageViews").hidden = true
    $("still").hidden = false
    $("caption").hidden = false
    $("findings").hidden = true
    $("playback").hidden = true
    $("cameras").hidden = true
    $("world").classList.remove("paired")
  }
  for (const button of $("cameras").children)
    button.onclick = () => {
      which = button.dataset.camera
      for (const b of $("cameras").children) b.setAttribute("aria-pressed", b === button)
      for (const card of cards) card.scene.preset(which)
    }
  const clock = $("clock")
  function render(t) {
    const duration = +clock.max
    elapsed = Math.max(0, Math.min(t, duration))
    for (const [k, path] of paths.entries()) {
      if (!path) continue
      const { clip, f } = path
      const card = cards[k],
        at = !probe && !f ? end(clip) : Math.min(end(clip), elapsed)
      card.scene.update(bodies(clip, at))
      const idx = Math.min(clip.t.length - 1, Math.max(0, Math.round(at / 0.02)))
      card.display.textContent = probe
        ? "Six joint encoders  ·  100 Hz"
        : !f
          ? "Left on pad"
          : clip.normal[idx].toFixed(2) + " N  ·  " + clip.peak[idx].toFixed(3) + " mm"
    }
    clock.value = elapsed
    rangeFill(clock)
    const phase =
      elapsed >= duration
        ? "Finished"
        : probe
          ? elapsed < 3.97
            ? "Approach"
            : elapsed < 5.2
              ? "Test grip"
              : elapsed < 6.07
                ? "Test lift"
                : "Release"
          : elapsed < 2.32
            ? "Approach"
            : elapsed < 3.62
              ? "Closing"
              : elapsed < 6.99
                ? "Lifting"
                : elapsed < 7.84
                  ? "Carrying"
                  : elapsed < 10.58
                    ? "Lowering"
                    : "Release"
    text("phase", phase)
    text("duration", elapsed.toFixed(1) + " / " + duration.toFixed(1) + " s")
    clock.setAttribute("aria-valuetext", elapsed.toFixed(1) + " seconds. " + phase)
    if (elapsed >= duration) {
      pause()
      if (!done) {
        done = true
        finish?.()
      }
    }
  }
  function advance(now) {
    const step = Math.min(140, Math.max(0, now - last))
    last = now
    render(elapsed + step * (probe ? 0.002 : 0.0023))
    if (playing) frame = requestAnimationFrame(advance)
  }
  function play() {
    pause()
    last = performance.now()
    playing = true
    $("playbackButton").setAttribute("aria-label", "Pause")
    $("playbackButton").querySelector("use").setAttribute("href", "#pause")
    frame = requestAnimationFrame(advance)
  }
  $("playbackButton").onclick = () => {
    if (playing) return pause()
    if (elapsed >= +clock.max) render(0)
    play()
  }
  $("skip").onclick = () => render(+clock.max)
  clock.oninput = () => {
    pause()
    render(Number(clock.value))
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause()
  })
  function show(items, isProbe, callback) {
    pause()
    paths = items
    finish = callback
    done = false
    probe = isProbe
    $("still").hidden = true
    $("caption").hidden = true
    $("stageViews").hidden = false
    $("playback").hidden = false
    $("world").classList.toggle("paired", items.length > 1)
    $("second").hidden = items.length < 2
    $("cameras").hidden = flat
    clock.max = Math.max(...paths.map((p) => end(p.clip)))
    for (const [i, p] of paths.entries()) {
      if (!cards[i]) {
        cards[i] = cameraView($(labels[i]), geo)
        if ($("cameras").hidden) flat = true
      }
      const c = cards[i]
      c.tag.textContent =
        p.label ?? (probe ? "Test lift" : i === 0 ? "Model’s grip" : p.goal ? "Requested grip" : "Your grip")
      c.detail.textContent = p.detail ?? (probe ? "" : p.f ? p.f.toFixed(2) + " mrad" : "Declined")
      c.scene.update(bodies(p.clip, 0))
      c.scene.preset(which)
    }
    if (motion.matches) return render(+clock.max)
    render(probe ? 2.65 : 1.55)
    play()
  }
  return { show, stop, pause }
}

export function graph(plan, position) {
  const rows = plan.response
  const low = rows[0][0],
    high = rows.at(-1)[0]
  const x = (value) => 27 + (319 * (value - low)) / (high - low)
  const max = Math.max(1, Math.ceil(Math.max(...rows.map((r) => r[1]))))
  const y = (value) => 86 - (76 * Math.max(0, value)) / max
  const hit = rows.filter((r) => r[0] >= plan.low_mrad && r[0] <= plan.high_mrad)
  const shade = hit.length
    ? '<rect x="' +
      x(plan.low_mrad) +
      '" y="6" width="' +
      (x(plan.high_mrad) - x(plan.low_mrad)) +
      '" height="80" fill="#cceddd"/>'
    : ""
  let markup = '<svg viewBox="0 0 355 101" aria-hidden="true">' + shade
  for (const n of [0, max / 2, max]) {
    markup +=
      '<path stroke="#b8cbdd" stroke-width=".7" d="M27 ' +
      y(n) +
      'H346"/><text x="20" y="' +
      (y(n) + 3) +
      '" font-size="10" text-anchor="end" fill="#536b81">' +
      n +
      "</text>"
  }
  const pts = rows.map((r) => x(r[0]) + "," + y(r[1])).join(" ")
  markup += '<polyline stroke="#175ada" stroke-width="2.6" points="' + pts + '"/>'
  if (position > 0) {
    const closest = rows.reduce((a, b) => (Math.abs(a[0] - position) < Math.abs(b[0] - position) ? a : b))
    markup +=
      '<path stroke="#102b46" stroke-dasharray="3 3" d="M' +
      x(position) +
      ' 4V86"/><circle cx="' +
      x(position) +
      '" cy="' +
      y(closest[1]) +
      '" r="4.3" stroke="white" stroke-width="1.5" fill="#102b46"/>'
  }
  for (const [p, anchor] of [
    [low, "start"],
    [high, "end"],
  ])
    markup +=
      '<text x="' +
      x(p) +
      '" y="99" text-anchor="' +
      anchor +
      '" font-size="10" fill="#536b81">' +
      p.toFixed(1) +
      " mrad</text>"
  $("graph").innerHTML = markup + "</svg>"
  $("graph").setAttribute(
    "aria-label",
    "Predicted force in newtons per finger from " +
      low.toFixed(2) +
      " to " +
      high.toFixed(2) +
      " milliradians. " +
      (hit.length
        ? "Estimated working range " + plan.low_mrad.toFixed(2) + " to " + plan.high_mrad.toFixed(2) + "."
        : "No working range."),
  )
}
