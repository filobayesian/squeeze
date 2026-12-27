// The text and the force meter read the same trial as the live contact mesh.
const $ = (id) => document.getElementById(id)
export function configureSleeve() {
  document.body.dataset.sleeve = "true"
  $("toCustom").hidden = $("early").hidden = $("layers").hidden = false
  $("standardMethod").hidden = true
  $("foldingMethod").hidden = false
  $("forecastIntro").textContent =
    "The model uses six joint angles from the test lift to compare 261 motor torque limits. Drag across a curve to inspect another grip."
  $("policy").textContent =
    "The model learned from 1,944 simulated pickups. It estimates holding force, peak squeeze, width, permanent compression, clearance and delivery for each grip. It chooses a torque 5 mN·m below the top of the widest range that passes its checks."
  $("modelNote").textContent =
    "The model can get it wrong. Different cartons can produce the same joint readings. We chose the starting example after testing. It is separate from the benchmark."
  $("otherWalls").hidden = false
  $("jaw").step = "1"
  $("jaw").setAttribute("aria-label", "Gripper motor torque limit in millinewton metres")
}
export function sleeveMeter(meter, clip, k, phase, finished) {
  meter.hidden = phase === "preview"
  if (meter.hidden) return
  const limit = clip.limit
  const force = finished ? clip.maxLoad[k] : clip.load[k]
  const scale = Math.max(1.25, limit * 1.35)
  const mark = (100 * limit) / scale + "%"
  meter.dataset.dented = String(force > limit)
  meter.querySelector(".scale").style.setProperty("--limit", mark)
  meter.querySelector("i").style.transform = "scaleX(" + Math.min(1, force / scale) + ")"
  meter.querySelector("b").style.left = mark
  const reading = (force > limit && force.toFixed(2) === limit.toFixed(2) ? ">" : "") + force.toFixed(2)
  meter.querySelector(".scaleText span").textContent = reading + (finished ? " N peak" : " N now")
  meter.querySelector(".scaleText span:last-child").textContent = limit.toFixed(1) + " N limit"
}
export function squeezeReading(clip, k, r) {
  const width = clip.width[k],
    set = clip.peak[k],
    load = clip.load[k]
  const danger = load > clip.limit
  const open = r?.opened_s != null && clip.t[k] >= r.opened_s
  const crushed = r?.crush_s != null && clip.t[k] >= r.crush_s
  const label = crushed
    ? "Crushed"
    : open
      ? load > 0.01
        ? "Opening"
        : "Released"
      : danger
        ? "Over limit"
        : load > 0.01
          ? "In contact"
          : set >= 0.5
            ? "Dented"
            : "No squeeze"
  return [label, clip.restWidth.toFixed(0) + " → " + width.toFixed(1) + " mm", danger || set >= 0.5]
}
export function pickupStory({ title, note, stage, done, chosen, probes, prior, view }) {
  const first = probes[1].first
  if (stage === "probe") {
    if (done && first.crush_s != null)
      return [
        "Even the test crushed it.",
        "The robot stops here. Raise the force limit to try a stronger carton.",
      ]
    if (done && first.safe && !probes[1].plan.torque_mNm)
      return [
        "The robot declines the pickup.",
        "No grip passed its checks. Open early lets you test the original grip on this carton.",
      ]
    if (done && !first.safe)
      return ["The test lift failed.", "The simulator blocked a second attempt on this carton."]
    if (!done)
      return [
        "What can one test lift tell us?",
        "The model gets 280 samples of six joint angles. It cannot see the wall setting or measured force.",
      ]
    return [
      "The robot has picked its grips.",
      "The choice comes from the test lift. The force meter shows the peak squeeze measured during that test.",
    ]
  }
  if (stage === "chosen") {
    if (!chosen[1])
      return [
        "Only the original carton gets a pickup.",
        "The model found no suitable grip for the changed carton. You can still test the old grip under Open early.",
      ]
    if (!done)
      return [
        "Each carton gets its own grip.",
        "Both use the same test. The model picks how much torque the gripper can apply as it closes.",
      ]
    if (chosen[1]?.outcome === "crushed")
      return [
        "The new grip still crushes it.",
        "The model’s choice can fail. Try a gentler squeeze under Your grip.",
      ]
    if (chosen.every((r) => r?.outcome === "intact"))
      return [
        "Both arrive intact.",
        "Compare the measured peak force with each carton’s limit. The final width shows how much each carton recovered.",
      ]
    return [title, "Check the final width and which pad each carton reached."]
  }
  if (stage === "early") {
    const declined = !probes[1].plan.torque_mNm
    if (!done)
      return [
        "What if the fingers open sooner?",
        (declined ? "The model declined. We test the old grip twice. " : "Both sides repeat the old grip. ") +
          "On the right the robot opens 1.2 s after it starts closing.",
      ]
    const [a, b] = view.runs
    if (view.key === "crush")
      return ["Watch the right gripper let go.", "Select Full pickup to compare the widths after release."]
    const gap = b.final_width_mm - a.final_width_mm
    return [
      gap > 0.1
        ? "Opening early saves " + gap.toFixed(1) + " mm of width."
        : "Same grip, different release times.",
      (declined ? "The model declined this pickup. " : "") +
        "The robot repeats the old grip until the right-hand gripper opens. Permanent compression stops when either finger drops below the limit.",
    ]
  }
  if (stage === "prior") {
    const old = prior[1],
      fresh = chosen[1]
    if (!done)
      return [
        title,
        "Same fragile carton, two torque limits. Watch the width as both fingers press. Red means both exceed the limit.",
      ]
    if (view.key === "crush")
      return ["The jaws pinch the walls inward.", "Select Full pickup to see where each carton finishes."]
    if (old.outcome === "crushed" && fresh.outcome === "intact")
      return [
        old.squeezed_on_white && old.at_source && old.highest_mm < 1
          ? "The old grip crushes it on the pad."
          : "Only the old grip crushes it.",
        "The old grip leaves " +
          old.final_width_mm.toFixed(1) +
          " mm of width. The new grip delivers it intact. Try Open early to interrupt the squeeze.",
      ]
    if (fresh.outcome === "crushed" && old.outcome === "intact")
      return [
        "The old grip works better here.",
        "The new grip crushes the carton. Try a gentler squeeze under Your grip.",
      ]
    if (fresh.outcome === "crushed" && old.outcome === "crushed")
      return ["Both grips crush it.", "Try a gentler grip or raise the carton’s force limit."]
    if (old.outcome === "intact" && fresh.outcome === "intact")
      note = "Both arrive upright on green. Lower the carton’s force limit to make it more fragile."
  }
  return [title, note]
}
