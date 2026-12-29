// Standalone motor audit. Deployed both as a separate worker and in Node.
// Deliberately no interface to the scene, clock, scoring or event schedule.
import { motorModels, motorPolicy } from "./motor-policy.mjs"
import { newServo, jawCommand } from "./motor-servo.mjs"

function keys(packet, expected) {
  if (Object.keys(packet).sort().join(" ") !== expected) throw Error("Unexpected motor log fields.")
}

export function controller(weights, { disableSlip, initialJaw, alignCurrent }, exploration = false) {
  const { initial, max_slew, cycle, stop_count } = weights.settings
  const reader = motorPolicy(motorModels(weights), {
    disableSlip: disableSlip === true,
    alignCurrent: alignCurrent === true,
  })
  const servo = newServo(initial)
  let jaw = initialJaw,
    request = initial,
    i = 0
  if (!exploration && !Number.isSafeInteger(jaw)) throw Error("Missing the initial jaw count.")
  return function observe(row) {
    keys(row, "current position request target")
    const last = reader.decision
    // Exploration traces for one-step forecasts intentionally used other
    // actions. Live downloads always check the complete jaw command stream.
    if (exploration) reader.observe(row)
    else {
      request += Math.max(-max_slew, Math.min(max_slew, reader.goal - request))
      const target = row.target.slice()
      target[5] = jawCommand(servo, i, jaw, request, { cycle, stop_count })
      if (request !== row.request) throw Error("Wrong force request at tick " + i)
      if (target[5] !== row.target[5]) throw Error("Wrong jaw command at tick " + i)
      reader.observe({ position: row.position, current: row.current, target, request })
      jaw = row.position[5]
    }
    const k = i++
    return reader.decision !== last ? { k, ...reader.decision } : null
  }
}

export function replay(weights, log) {
  keys(
    log,
    log.alignCurrent === true
      ? "alignCurrent disableSlip initialJaw readings"
      : "disableSlip initialJaw readings",
  )
  if (typeof log.disableSlip !== "boolean" || !log.readings.length) throw Error("Incomplete motor log.")
  return log.readings.map(controller(weights, log)).filter(Boolean)
}
