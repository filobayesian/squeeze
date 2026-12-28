// Read only the sensor packet from a fresh native grasp. The evaluation
// process keeps the material, pad loads and outcomes on the Python side.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { adaptivePolicy, dentRisk, slipRisk } from "./adapt-policy.mjs"
const get = (name) =>
  JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/" + name + ".pack", import.meta.url))))
const model = get("adapt"),
  elbow = get("lift").elbow
const reader = adaptivePolicy(model, elbow)
const step = model.settings.tracker_mm
const history = JSON.parse(readFileSync(0, "utf8"))
let marker
for (const [k, [request, jaw, speed, motor, offset, ...packet]] of history.entries()) {
  assert.equal(packet.length, 10)
  if (k % 2 === 0) marker = Math.round(offset / step) * step
  reader.observe({ request, jaw, speed, motor, marker, packet })
}
const d = reader.decision
const ok = (p) => !slipRisk(p) && !dentRisk(p)
process.stdout.write(
  JSON.stringify({
    estimate: [d.grams, d.mu, d.limit],
    choice: d.goal,
    band: [d.low, d.high],
    choice_ok: ok(d.choice),
    actions: d.curve.map((v) => v.action),
    possible: d.curve.map(ok),
  }),
)
