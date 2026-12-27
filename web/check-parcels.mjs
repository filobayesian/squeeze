// This smoke test uses the actual packaged WebAssembly, weights and resized XML.
import assert from "node:assert/strict"
import fs from "node:fs"
import { gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { ParcelExperiment } from "./parcels-engine.mjs"

const file = (name) => fs.readFileSync(new URL("../" + name, import.meta.url))
const get = (name) => JSON.parse(gunzipSync(file("docs/assets/" + name + ".pack")))
const expected = JSON.parse(file("benchmark/results/showcase.json"))
const designs = get("cartons")
const pair = new ParcelExperiment(await load(), get("station"), get("model"), get("parcels"))
const near = (a, b, tol) => assert(Math.abs(a - b) < tol, "Difference " + (a - b) + " is too large")
try {
  assert.deepEqual(pair.settings, expected.inputs)
  const probes = pair.probe()
  const original = pair.pick()
  const exchange = pair.pick(true)
  for (const [i, fixture] of pair.settings.entries()) {
    const p = probes[i]
    const reference = expected.parcels[fixture.id]
    assert.deepEqual(designs.packages[fixture.id].dims, fixture.dims)
    assert.deepEqual(Object.keys(p.packet).sort(), ["lane", "ticks"])
    assert.equal(p.packet.ticks.length, 280)
    assert(p.packet.ticks.every((row) => row.length === 6 && row.every(Number.isInteger)))
    console.log(fixture.id, "lift", p.first.highest_mm, "grip", p.plan.closure_mrad)
    near(p.first.highest_mm, reference.probe_mm, 0.02)
    for (const [label, r] of [
      ["own", original[i]],
      ["swapped", exchange[i]],
    ]) {
      const row = reference.runs[label]
      const c = r.clip
      console.log(
        label,
        r.outcome,
        r.f,
        "peak",
        r.wall_mm,
        "unsupported",
        c.airborne,
        "carry",
        r.held_N,
        "clock",
        p.clip.t.at(-1),
        c.t.at(-1),
        "dented",
        r.wall_limit_s,
        r.dock_at_limit,
        r.finger_at_limit,
      )
      assert.equal(r.outcome, row.outcome)
      assert(!r.contact_spike)
      near(r.f, row.command_mrad, 0.001)
      near(r.wall_mm, row.wall_mm, 0.01)
      near(r.held_N, row.carry_N, 0.02)
      // The independent JS forecast changes the red command by ~0.00001
      // mrad. Contact on the missing grip can then end two steps later.
      near(c.airborne, row.steps[0].airborne_without_grip_mm, 0.5)
      const same = pair.tryGrip(i, row.command_mrad)
      assert.equal(same.outcome, row.outcome)
      near(same.clip.airborne, row.steps[0].airborne_without_grip_mm, 0.01)
      // Contact integration can vary at the 0.01 mm level between builds.
      near(same.wall_mm, row.wall_mm, 0.02)
      assert.equal(c.travel.length, c.t.length)
      assert.equal(c.v.length, c.count * 7 * c.t.length)
      assert(c.t.every((v, k) => Math.abs(v - 0.002 * (k + 1)) < 1e-10))
    }
    const replay = pair.tryGrip(i, original[i].f)
    assert.deepEqual(replay.clip.v, original[i].clip.v)
    assert.deepEqual(replay.clip.travel, original[i].clip.travel)
  }
  const different = pair.tryGrip(0, 23.75)
  assert.equal(different.f, 23.75)
  assert.notDeepEqual(different.clip.v, original[0].clip.v)
} finally {
  pair.dispose()
}
