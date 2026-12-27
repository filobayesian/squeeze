// Public inputs describe two physical environments. Keep this boundary separate
// from the controller's sensor packet, including for links and worker messages.
export const properties = {
  grams: { label: "Weight", min: 55, max: 180, step: 1, unit: "g", digits: 0 },
  mu: { label: "Friction", min: 0.155, max: 0.85, step: 0.005, unit: "", digits: 3 },
  strength: { label: "Fragility", min: 0.9, max: 6, step: 0.1, unit: "N", digits: 1 },
}
export const ids = ["carton", "parcel"]
export const names = ["Apple carton", "Air parcel"]

export function formatValue(key, value) {
  const num = value.toFixed(properties[key].digits)
  return key === "mu" ? num.replace(/0$/, "") : num
}

export function validProperty(key, value) {
  const { min, max, step } = properties[key]
  const count = (value - min) / step
  return Number.isFinite(value) && value >= min && value <= max && Math.abs(count - Math.round(count)) < 1e-8
}

export function materials(settings) {
  return settings.map(({ grams, mu, strength }) => ({ grams, mu, strength }))
}

export function validateMaterials(values) {
  if (!Array.isArray(values) || values.length !== ids.length)
    throw Error("Set the three properties of each package.")
  for (const [i, v] of values.entries()) {
    if (!v || typeof v !== "object" || Object.keys(v).sort().join() !== "grams,mu,strength")
      throw Error("Only weight, friction and wall resistance are adjustable.")
    for (const key of Object.keys(properties)) {
      if (!validProperty(key, v[key]))
        throw Error("Check " + names[i] + " " + properties[key].label.toLowerCase() + ".")
    }
  }
  return materials(values)
}

export function pairSearch(values) {
  return ids
    .map(
      (id, i) =>
        id +
        "=" +
        Object.keys(properties)
          .map((k) => values[i][k])
          .join(","),
    )
    .join("&")
}

export function fromSearch(search, defaults) {
  const params = new URLSearchParams(search)
  const values = materials(defaults)
  for (const [i, id] of ids.entries()) {
    if (!params.has(id)) continue
    const parts = params.get(id).split(",")
    if (
      params.getAll(id).length !== 1 ||
      parts.length !== 3 ||
      !parts.every((v) => /^\d{1,3}(?:\.\d{1,3})?$/.test(v))
    )
      throw Error("Invalid package link.")
    const [grams, mu, strength] = parts.map(Number)
    values[i] = { grams, mu, strength }
  }
  return validateMaterials(values)
}

export function decision(probe) {
  // The evaluator can veto the second attempt after a failed test lift.
  // Never feed that assessment back to the planner or execute its vetoed angle.
  if (!probe.first.safe || !probe.first.clear) return "blocked"
  return (probe.plan.torque_mNm ?? probe.plan.closure_mrad) > 0 ? "chosen" : "declined"
}

export function command(probe) {
  return decision(probe) === "chosen" ? (probe.plan.torque_mNm ?? probe.plan.closure_mrad) : null
}
