// No physics, experiment schedule, labels or saved outputs enter this replay.
// Every stored row contains one shared target vector and pressure request,
// followed by the two six-encoder, two-current readings.
import { motorPolicy } from "../motor-policy.mjs"

export function histories(rows, mode) {
  const channel = { original: -1, gripper: 1, elbow: 0 }[mode]
  if (!Number.isInteger(channel)) throw Error("Choose a motor channel.")
  const packets = [[], []]
  for (const row of rows) {
    if (row.length !== 23 || !row.every(Number.isFinite)) throw Error("Unexpected motor input.")
    const target = row.slice(0, 6),
      request = row[6]
    for (let j = 0; j < 2; j++) {
      const i = 7 + j * 8,
        donor = 7 + (1 - j) * 8
      const current = row.slice(i + 6, i + 8)
      if (channel >= 0) current[channel] = row[donor + 6 + channel]
      packets[j].push({ position: row.slice(i, i + 6), target, current, request })
    }
  }
  return packets
}

export function evaluate(model, packets) {
  const observer = motorPolicy(model)
  let end = -1
  for (const [k, row] of packets.entries()) {
    const last = observer.decision
    observer.observe(row)
    if (last !== observer.decision) end = k
  }
  if (end < 0) throw Error("No complete decision in the recording.")
  const { score, goal, slipping } = observer.decision
  return { end, score, goal, slipping, prior: packets[end].request }
}

export function replayPair(model, rows, mode) {
  return histories(rows, mode).map((h) => evaluate(model, h))
}
