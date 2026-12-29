// Standalone controller. No MuJoCo, renderer, intervention sequence,
// contact labels or environment state is imported. Accept the lab's JSON
// download or receive one cycle of observations at a time over stdin.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { gunzipSync } from "node:zlib"
import { controller, replay } from "./motor-replay.mjs"
import { currentAlignment } from "./motor-policy.mjs"
import { slipRisk, dentRisk, predict } from "./grip-model.mjs"

const pack = JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/motor.pack", import.meta.url))))
const { initial, cycle } = pack.settings
const send = (value) => process.stdout.write(JSON.stringify(value) + "\n")

if (process.argv[2] === "--stream") {
  let observe,
    goal = initial,
    limit = cycle,
    remaining = cycle
  for await (const line of createInterface({ input: process.stdin })) {
    const data = JSON.parse(line)
    if (!observe) {
      const fields = ["disableSlip", "initialJaw"]
      if (data.alignCurrent === true) {
        fields.unshift("alignCurrent")
        limit = remaining = 1
      }
      assert.deepEqual(Object.keys(data).sort(), fields)
      observe = controller(pack, data)
      send({ goal: initial })
    } else {
      // A transfer can lock the grip between decisions. Validate that
      // partial cycle too, without fabricating a sensor reading or decision.
      assert(Array.isArray(data) && data.length > 0 && data.length <= remaining)
      remaining = remaining - data.length || limit
      const d = data.map(observe).at(-1)
      if (d) goal = d.goal
      send(d ? { goal, score: d.score, slipping: d.slipping } : { goal })
    }
  }
} else {
  const exploration = process.argv[2] === "--choice"
  const summary = process.argv[2] === "--summary"
  const input = summary ? process.argv[3] : process.argv[2]
  const log = JSON.parse(readFileSync(exploration ? 0 : input || 0, "utf8"))
  if (exploration) {
    const decisions = log.readings.map(controller(pack, log, true)).filter(Boolean)
    const d = decisions.at(-1)
    const ok = (p) => !slipRisk(p) && !dentRisk(p)
    send({
      estimate: [d.grams, d.mu, d.limit],
      choice: d.goal,
      band: [d.low, d.high],
      choice_ok: ok(d.choice),
      actions: d.curve.map((v) => v.action),
      possible: d.curve.map(ok),
    })
  } else {
    const decisions = replay(pack, log)
    if (!summary) send(decisions)
    else {
      const first = decisions.find((d) => d.slipping)
      const alignment = log.alignCurrent ? currentAlignment(log.readings) : null
      const prior = first && log.readings[first.k].request
      const atReading = first && log.readings[first.k - (alignment?.samples ?? 0)].request
      send({
        verified_jaw_commands: log.readings.length,
        forecasts: decisions.length,
        response_enabled: !log.disableSlip,
        ...(alignment ? { current_alignment: alignment } : {}),
        first_warning: first
          ? {
              tick: first.k,
              score: first.score,
              prior_request_N: prior,
              next_request_N: first.goal,
              predicted_old_slip_mm: predict(
                pack.response,
                first.grams,
                first.mu,
                first.limit,
                atReading,
                prior,
                first.sliding,
              ).slip,
              predicted_new_slip_mm: first.choice.slip,
            }
          : null,
      })
    }
  }
}
