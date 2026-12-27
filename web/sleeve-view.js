// Explanations use the measured result of this trial. The weakest settings
// can fail during the probe and never get a second pickup.
const $ = (id) => document.getElementById(id)
export function configureSleeve() {
  document.body.dataset.sleeve = "true"
  $("toCustom").hidden = false
  $("layers").hidden = false
  $("standardMethod").hidden = true
  $("foldingMethod").hidden = false
  $("forecastIntro").textContent =
    "The model compares 311 jaw positions using the six joint angles from the test lift. Drag across a curve to inspect another grip."
  $("policy").textContent =
    "For this carton we trained a separate model on 2,112 simulated pickups. It matches the test motion to earlier ones and estimates force, height, wall travel and delivery for each grip. It favors the highest predicted holding force in the widest range that passes its checks."
  $("modelNote").textContent =
    "A forecast can be wrong. Some cartons give identical encoder readings. At 2.5 N the selected grip crushes this carton. The starting pair was chosen after testing and is separate from the benchmark."
  $("otherWalls").hidden = false
}
export function sleeveMeter(meter, clip, k, phase) {
  meter.hidden = phase === "preview"
  if (meter.hidden) return
  const h = clip.height[k]
  meter.dataset.dented = String(clip.peak[k] >= 1 || h <= 25.5)
  meter.querySelector("i").style.transform = "scaleX(" + Math.max(0, Math.min(1, h / 51)) + ")"
  meter.querySelector("b").hidden = true
  meter.querySelector(".scaleText span").textContent = h.toFixed(1) + " mm tall"
  meter.querySelector(".scaleText span:last-child").textContent = "51 mm start"
}
export function pickupStory({ title, note, stage, done, chosen, probes, prior, view }) {
  const first = probes[1].first
  if (stage === "probe") {
    if (done && first.crush_s != null)
      return [
        "Even the test crushed it.",
        "The robot stops here. Increase wall resistance to give it another try.",
      ]
    if (done && first.safe && !probes[1].plan.closure_mrad)
      return [
        "The robot declines the pickup.",
        "No grip passed its checks. Move the slider left for a stronger carton.",
      ]
    if (done && !first.safe)
      return ["The test lift failed.", "The simulator blocked a second attempt on this carton."]
    if (!done)
      return [
        "What can one test lift tell us?",
        "The model gets 280 samples of six joint angles. It cannot see the wall setting or measured force.",
      ]
  }
  if (stage === "chosen") {
    if (!done)
      return [
        "Each carton gets its own grip.",
        "The robot tests each carton separately before choosing how far to close the jaws.",
      ]
    if (chosen[1]?.outcome === "crushed")
      return [
        "The new carton still collapses.",
        "The robot’s chosen grip can fail. Try a gentler position under Your grip.",
      ]
  }
  if (stage === "prior") {
    const old = prior[1],
      fresh = chosen[1]
    if (!done)
      return [title, "Both grips start on the same changed carton. Watch the lid as the fingers close."]
    if (view.key === "crush")
      return [
        "The wall gives way on the pad.",
        "The close-up ends at the white pad. Select Full pickup to see where each carton finishes.",
      ]
    if (old.outcome === "crushed" && fresh.outcome === "intact") {
      if (old.squeezed_on_white && old.at_source && old.highest_mm < 1)
        return [
          "The old grip crushes it on the pad.",
          "The carton flattens on white. The gentler grip carries it over the divider and releases it on green.",
        ]
      return [
        "Only the old grip crushes the carton.",
        "The new grip keeps the carton intact and releases it on green.",
      ]
    }
    if (fresh.outcome === "crushed" && old.outcome === "intact")
      return [
        "The old grip works better here.",
        "The new grip crushes the carton. Try a different jaw position under Your grip.",
      ]
    if (fresh.outcome === "crushed" && old.outcome === "crushed")
      return ["Both grips crush it.", "Try a gentler grip or increase the wall resistance."]
    if (old.outcome === "intact" && fresh.outcome === "intact")
      note = "Both arrive upright on green. A smaller wall resistance makes the carton more fragile."
  }
  return [title, note]
}
