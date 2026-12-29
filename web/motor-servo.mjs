// The jaw regulator is deliberately portable. The state contains only
// controller memory. At step n it reads the encoder from step n-1.
export const rad = Math.PI / 2048
export const counts = (q) => Math.round(q / rad)
export const newServo = (initial) => ({
  previous: initial,
  derivative: 0,
  filtered: null,
  fraction: 0,
  opening: null,
})

export function jawCommand(state, k, q, request, { stop_count, cycle }) {
  if (q <= stop_count) state.opening ??= q * rad
  if (state.opening !== null) {
    state.opening = Math.min(0.49, state.opening + 0.0045)
    return counts(state.opening)
  }
  state.derivative = 0.4 * state.derivative + 0.6 * (request - state.previous)
  state.previous = request
  state.filtered = state.filtered === null ? q : 0.4 * state.filtered + 0.6 * q
  // Alternate a small position bias on every arm. Carry the rounding
  // remainder between commands so an integer target can vary in time.
  const offset = 0.69 * request + 0.135
  const pulse = Math.min(2.4, 4.5 - offset) * (k % cycle < cycle / 2 ? 1 : -1)
  const raw = state.filtered - offset - 4 * state.derivative * (0.02 / rad) + pulse
  const command = Math.round(raw + state.fraction)
  state.fraction = Math.round((state.fraction + raw - command) * 1e9) / 1e9
  return Math.max(-110, command)
}
