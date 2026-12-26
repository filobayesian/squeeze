// Both arms start with one anonymous observation, then receive different numerical goals.
import { forceLimits, requestAngle } from "./direct.mjs"
const $ = (id) => document.getElementById(id)
const f = (n) => Number(n).toFixed(3)
const names = ["inverse", "eight", "relative", "whole"]
export const loadButtons = () => Array.from(document.querySelectorAll("[data-load]"))
const toJaw = (p) => ({ lo: p.low_mrad, hi: p.high_mrad, closure: p.closure_mrad, curve: p.response })
const signed = (v) => (v > 0 ? "+" : "") + f(v)

export function verifyPositions(plan, goals, solutions) {
  if (goals.length !== 2 || goals.some((v) => !Number.isFinite(v) || v <= 0 || v > 8))
    throw Error("Invalid force request")
  const jaw = toJaw(plan)
  for (const [i, v] of goals.entries()) {
    const u = requestAngle(jaw, v)
    for (const k of names) {
      const command = solutions[k][i][0]
      if (
        !Number.isFinite(command) ||
        !!u !== !!command ||
        (k === "inverse" && Math.abs(u - command) > 0.001)
      )
        throw Error(
          "The two sensor readers disagree at this target. Choose a force farther from the estimated limits.",
        )
    }
  }
}

export function printTargets(data, method, cards, live) {
  const on = !!data
  $("choices").hidden = on
  $("targets").hidden = $("loadMethods").hidden = !on
  $("pairGoals").hidden = !on || !live
  $("twoLoads").textContent = on ? "Compare cartons" : "Force test"
  $("fresh").lastChild.nodeValue = on ? "New carton" : "New pair"
  if (!on) {
    for (const { get } of cards) get("targetStrip").hidden = true
    return
  }
  for (const b of loadButtons()) b.setAttribute("aria-pressed", b.dataset.load === method)
  const limits = forceLimits(toJaw(data.plan))
  $("pairRange").textContent = limits
    ? "Predicted range " +
      f(Math.ceil(limits[0] * 1000) / 1000) +
      "–" +
      f(Math.floor(limits[1] * 1000) / 1000) +
      " N"
    : "No working range predicted"
  for (const { get, i } of cards) {
    get("targetStrip").hidden = false
    get("targetNumber").textContent = f(data.goals[i]) + " N"
    get("targetScore").textContent = data.solutions[method][i][0] ? "Awaiting pickup" : "Decline"
    get("targetScore").className = "targetScore"
    $(i ? "loadB" : "loadA").value = f(data.goals[i])
  }
  $("loadNote").textContent =
    "Same carton, same release. Each pickup must deliver intact within 0.10 N per finger of its own target."
}

export function scoreTargets(data, rows, cards) {
  let count = 0
  for (const { get, i } of cards) {
    const r = rows[i].result,
      score = get("targetScore")
    const good = r.outcome === "intact",
      error = good ? r.held_N - data.goals[i] : null,
      hit = good && Math.abs(error) <= 0.1
    score.className = "targetScore " + (hit ? "good" : "bad")
    if (hit) count++
    score.textContent = good
      ? (hit ? "Hit" : "Miss") + " · " + signed(error) + " N"
      : r.f
        ? "Failed delivery"
        : r.outcome === "returned"
          ? "Declined"
          : "Unsafe probe"
  }
  const both = rows.every((v) => v.result.outcome === "intact")
  const delta = data.goals[1] - data.goals[0]
  $("loadNote").textContent =
    (count === 2 ? "Both targets met. " : count === 1 ? "One of two targets met. " : "Neither target met. ") +
    (both
      ? "Requested change " +
        signed(delta) +
        " N. Measured " +
        signed(rows[1].result.held_N - rows[0].result.held_N) +
        " N."
      : "Each target requires an intact delivery. A decline earns no credit.")
}

export function readGoals(data) {
  return ["loadA", "loadB"].map((id, i) =>
    $(id).value === f(data.goals[i]) ? data.goals[i] : $(id).valueAsNumber,
  )
}

export function suggestedGoals() {
  // Use the same distribution as the external diagnostic irrespective of the carton.
  const a = Number((0.6 + 1.9 * Math.random()).toFixed(3))
  return [a, Number((a + 0.3 + 0.4 * Math.random()).toFixed(3))]
}
