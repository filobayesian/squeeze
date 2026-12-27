// This smoke test uses the actual packaged WebAssembly, weights and resized XML.
import assert from "node:assert/strict"
import fs from "node:fs"
import { gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { ParcelExperiment } from "./parcels-engine.mjs"
import { command, decision, fromSearch, materials, pairSearch } from "./parcel-settings.mjs"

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

  const film = materials(pair.settings)
  const updated = (i, values) => film.map((v, j) => (j === i ? { ...v, ...values } : v))
  // Vary one physical input at a time, keeping the other world identical.
  for (const [i, property, value] of [
    [0, "grams", 100],
    [0, "mu", 0.5],
    [0, "strength", 6],
    [1, "grams", 125],
    [1, "strength", 1.8],
    [1, "mu", 0.6],
  ]) {
    const inputs = updated(i, { [property]: value })
    assert.deepEqual(fromSearch("?" + pairSearch(inputs), film), inputs)
    const cases = pair.probe(inputs)
    assert.deepEqual(cases[1 - i].packet, probes[1 - i].packet)
    assert.deepEqual(cases[1 - i].plan, probes[1 - i].plan)
    assert.notDeepEqual(cases[i].packet, probes[i].packet)
    assert.notEqual(command(cases[i]), command(probes[i]))
    assert.deepEqual(pair.cases[i].read(cases[i].packet), cases[i].plan)
    assert.equal(cases[i].plan.response.length, 141)
    console.log("vary", i, property, value, command(cases[i]))
  }
  assert(command(pair.probes[0]) > command(pair.probes[1]))
  const flipped = pair.pick()
  assert.deepEqual(
    flipped.map((r) => r.outcome),
    ["intact", "intact"],
  )
  assert.deepEqual(flipped[0].clip.v, original[0].clip.v)
  assert.notDeepEqual(flipped[1].clip.v, original[1].clip.v)
  assert.deepEqual(
    pair.pick(true).map((r) => r.f),
    flipped.map((r) => r.f).reverse(),
  )

  const decline = { grams: 180, mu: 0.155, strength: 0.9 }
  const bad = { grams: 55, mu: 0.85, strength: 6 }
  for (const i of [0, 1]) {
    const chosen = pair.probe(updated(i, decline))
    assert.equal(decision(chosen[i]), "declined")
    const pickup = pair.pick()
    assert.equal(pickup[i], null)
    assert.deepEqual(pickup[1 - i].clip.v, original[1 - i].clip.v)
    assert.throws(() => pair.pick(true), /Two selected/)
    assert.throws(() => pair.tryGrip(i, 25), /selected grip/)
  }
  const both = pair.probe([bad, decline])
  assert.deepEqual(both.map(decision), ["blocked", "declined"])
  assert(both[0].plan.closure_mrad > 0)
  assert.deepEqual(both.map(command), [null, null])
  assert.deepEqual(pair.pick(), [null, null])
  assert.throws(() => pair.tryGrip(0, 20))
  assert.throws(() => pair.pick(true))

  for (const x of [
    { mu: NaN },
    { mu: 0.151 },
    { grams: "105" },
    { grams: 181 },
    { strength: 0.8 },
    { strength: 7 },
    { lane: 1 },
    { dx: 1 },
    { xml: "" },
  ]) {
    assert.throws(() => pair.probe(updated(0, x)))
    assert.throws(() => pair.pick(), /test lifts/)
  }
  for (const query of [
    "carton=7,0.5,2",
    "parcel=80,0.156,4",
    "carton=80,0.4,1.8,100",
    "parcel=80,0.3,1&parcel=81,0.4,2",
    "carton=NaN,0.6,1",
  ]) {
    assert.throws(() => fromSearch(query, film))
  }
  assert.deepEqual(pair.probe().map(command), probes.map(command))
  assert.deepEqual(
    pair.pick().map((r) => r.clip.v),
    original.map((r) => r.clip.v),
  )
} finally {
  pair.dispose()
}
