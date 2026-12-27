// These are selected demonstrations, separate from the benchmark. Each pair
// uses the same scene twice, including dimensions, initial pose and controller.
import { command, formatValue, names, properties, validProperty } from "./parcel-settings.mjs"
import { interpolate } from "./direct.mjs"

export const guides = {
  fragility: {
    index: 0,
    field: "strength",
    noun: "carton",
    heading: "Wall resistance",
    pair: ["Original carton", "Changed carton"],
    before: { grams: 150, mu: 0.7, strength: 4.5 },
    after: 1.8,
    policy: "sleeve",
  },
  dent: {
    index: 0,
    field: "strength",
    noun: "carton",
    heading: "Wall resistance",
    pair: ["Original carton", "Changed carton"],
    before: { grams: 150, mu: 0.7, strength: 4.5 },
    after: 1.6,
    policy: "jawHigh",
  },
  friction: {
    index: 1,
    field: "mu",
    noun: "parcel",
    heading: "Friction",
    pair: ["Original parcel", "Changed parcel"],
    before: { grams: 75, mu: 0.6, strength: 4.5 },
    after: 0.3,
    policy: "steady",
  },
}

export function guideFor(key) {
  if (key == null) return null
  if (!Object.hasOwn(guides, key)) throw Error("Unknown comparison.")
  return guides[key]
}

export function pairFor(g, value = g.after) {
  if (!validProperty(g.field, value)) throw Error("Check the changed property.")
  return [{ ...g.before }, { ...g.before, [g.field]: value }]
}

export function measure(g, value) {
  return formatValue(g.field, value) + (g.field === "strength" ? " N" : "")
}

export function description(g, values) {
  const change = values.map((v) => measure(g, v[g.field])).join(" → ")
  const { grams, mu, strength } = g.before
  const fixed =
    g.field === "mu" ? formatValue("strength", strength) + " N wall" : "friction " + formatValue("mu", mu)
  return g.heading + " " + change + "   ·   " + grams + " g   ·   " + fixed
}

// Use the existing firm end of the jaw model's range (jawHigh in sense.mjs)
// for BOTH probes of the wall stress test. Selection uses only the response
// to the robot's encoder packet, never the material setting or pickup result.
// Keep the original steady recommendation in the download for inspection.
export function applyPolicy(probe, policy) {
  if (policy === "steady" || policy === "sleeve" || command(probe) === null) return probe
  if (policy !== "jawHigh") throw Error("Unknown grip selection rule.")
  const p = probe.plan
  if (!(p.high_mrad > p.low_mrad)) throw Error("No predicted grip range.")
  const grip = p.low_mrad + 0.82 * (p.high_mrad - p.low_mrad)
  const prediction = interpolate(p.response, grip)
  if (!prediction) throw Error("Grip outside the forecast.")
  const [, force, wall, clearance] = prediction
  return {
    ...probe,
    plan: {
      ...p,
      policy,
      steady_mrad: p.closure_mrad,
      closure_mrad: grip,
      predicted_N: force,
      wall_mm: wall,
      bridge_mm: clearance,
    },
  }
}

export function makeGuideEditor(g, rerun) {
  const $ = (id) => document.getElementById(id)
  const key = g.field
  const { min, max, step } = properties[key]
  const slider = $("vary")
  let applied
  Object.assign(slider, { min, max, step })
  if (key === "strength") slider.dir = "rtl"
  $("fixedBefore").textContent = measure(g, g.before[key])
  $("varyLabel").textContent = g.heading
  $("varyHelp").textContent =
    g.policy === "sleeve"
      ? "Slide right for a weaker carton. The robot tests it before lifting."
      : key === "strength"
        ? "Slide right for a more fragile wall. Both trials use the same firm grip rule."
        : "Slide left for a more slippery surface. Both trials use the standard grip rule."
  document.title = names[g.index] + " · " + g.heading + " · Squeeze"
  $("guideName").textContent = key === "strength" ? "Testing the carton walls…" : "Testing both surfaces…"
  $("guidePhoto").src = "../assets/" + (g.index ? "parcel" : "apple") + ".webp"
  function display() {
    const value = slider.valueAsNumber
    const label = measure(g, value)
    $("varyValue").textContent = label
    slider.setAttribute(
      "aria-valuetext",
      label + (g.field === "strength" ? " of wall resistance" : " friction coefficient"),
    )
    $("applyChange").disabled = value === applied
    $("applyChange").textContent = value === applied ? "Applied" : "Test change"
    $("restoreGuide").disabled = applied === g.after && value === applied
  }
  function apply(value) {
    applied = value
    slider.value = value
    const link = new URL(location.href)
    if (value === g.after) link.searchParams.delete(key)
    else link.searchParams.set(key, String(value))
    if (link.href !== location.href) history.replaceState(null, "", link)
    display()
    return pairFor(g, value)
  }
  slider.oninput = display
  $("varyForm").onsubmit = (e) => {
    e.preventDefault()
    if (slider.valueAsNumber !== applied) rerun(apply(slider.valueAsNumber))
  }
  $("restoreGuide").onclick = () => {
    const change = applied !== g.after
    const values = apply(g.after)
    if (change) rerun(values)
  }
  const value = Number(new URLSearchParams(location.search).get(key))
  const initial = apply(validProperty(key, value) ? value : g.after)
  return {
    initial,
    lock(on) {
      $("guideFields").disabled = on
    },
  }
}
