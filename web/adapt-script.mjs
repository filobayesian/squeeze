/** Interventions belong to the simulator. The controller never imports this file. */
export const controls = [1.4, 3.2]
export const challenge = [
  { k: 110, target: [100, 0.7, 1.5] },
  { k: 1720, target: [100, 0.7, 4.0] },
  { k: 2035, target: [100, 0.22, 4.0] },
  { k: 2430, place: true },
]
export const same = (a, b) => a.every((v, i) => v === b[i])
export function play(trial, events) {
  if (events[0]?.k !== trial.k) return
  const command = events.shift()
  if (command.target) trial.setConditions(command.target)
  if (command.place) trial.place()
}
