// This smoke test uses the actual packaged WebAssembly, weights and resized XML.
import assert from "node:assert/strict"
import fs from "node:fs"
import { gunzipSync } from "node:zlib"
import load from "@mujoco/mujoco"
import { inspectMoment, routePosition, playbackClock, timeAt } from "./parcel-motion.mjs"
import { guideFor, pairFor } from "./parcel-guide.mjs"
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

// Independently reproduce the guided comparisons with the distributed WASM.
// Reversing the execution order must preserve all positions and wall travel.
for (const key of ["dent", "friction"]) {
  const guide = guideFor(key)
  const sim = new ParcelExperiment(await load(), get("station"), get("model"), get("parcels"), key)
  try {
    assert.deepEqual(sim.settings[0], sim.settings[1])
    const values = pairFor(guide)
    assert.deepEqual(
      Object.keys(values[0]).filter((k) => values[0][k] !== values[1][k]),
      [guide.field],
    )
    const p = sim.probe(values)
    for (const q of p) {
      assert.deepEqual(Object.keys(q.packet).sort(), ["lane", "ticks"])
      assert.equal(q.packet.ticks.length, 280)
      assert.equal(q.plan.response.length, 141)
      assert.equal(decision(q), "chosen")
      if (key === "dent") {
        near(q.plan.closure_mrad, q.plan.low_mrad * 0.18 + q.plan.high_mrad * 0.82, 1e-10)
        assert(q.plan.steady_mrad > 0)
      }
    }
    const [a, b] = p.map(command)
    assert.notDeepEqual(p[0].packet, p[1].packet)
    const snapshot = sim.cases[1].snapshot.slice()
    const old = sim.tryGrip(1, a)
    const [original, current] = sim.pick()
    const second = sim.tryGrip(1, a)
    assert.deepEqual(sim.cases[1].snapshot, snapshot)
    assert.deepEqual(second.clip.v, old.clip.v)
    assert.deepEqual(second.clip.contact, old.clip.contact)
    assert.deepEqual(second.clip.travel, old.clip.travel)
    assert.equal(original.f, old.f)
    assert.notEqual(current.f, old.f)
    assert.equal(original.outcome, "intact")
    assert.equal(current.outcome, "intact")
    assert(!old.contact_spike)
    const focus = inspectMoment([old, current], p[1].clip.t.at(-1))
    for (const key of ["chosen", focus.key]) {
      const clock = playbackClock(key, focus)
      const last = clock.at(-1)
      assert(clock.every(([time, t], i) => !i || (time > clock[i - 1][0] && t > clock[i - 1][1])))
      assert.equal(timeAt(clock, last[0]), 20.86)
      if (key === "chosen") assert.equal(clock[0][1], 8.45)
    }
    if (key === "dent") {
      assert.equal(old.outcome, "dented")
      assert.equal(focus.key, "landing")
      near(a, 25.407, 0.001)
      near(b, 22.838, 0.001)
      near(old.wall_mm, 1.178, 0.01)
      near(current.wall_mm, 0.951, 0.01)
      assert(original.wall_mm < 0.21 && old.wall_mm > 1 && current.wall_mm < 1)
      assert(old.finger_at_limit && old.dock_at_limit)
      assert.equal(old.clip.contact[old.clip.peak.findIndex((x) => x >= 1)] & 11, 11)
      assert(old.clip.travel.at(-1) > 1 && current.clip.travel.at(-1) < 1)
      assert(old.held_N > current.held_N)
    } else {
      assert.equal(old.outcome, "slipped")
      assert.equal(focus.key, "lift")
      assert(old.clip.airborne > 25)
      assert(routePosition(old.clip, old.clip.t.length - 1) < 0.05)
      assert(routePosition(current.clip, current.clip.t.length - 1) > 0.95)
      const [before, after] = sim.probe(pairFor(guide, 0.555))
      const upright = sim.tryGrip(1, command(before))
      const tipped = sim.tryGrip(1, command(after))
      assert.equal(upright.outcome, "intact")
      assert(upright.final_tilt_deg < 10)
      assert.equal(tipped.outcome, "off target")
      assert(tipped.final_tilt_deg > 85 && tipped.final_tilt_deg < 95)
      assert(!tipped.contact_spike)
      console.log("Tilt at same destination", upright.final_tilt_deg, tipped.final_tilt_deg)
    }
    console.log(key, original.outcome, old.outcome, current.outcome, a, b, old.wall_mm, current.wall_mm)
    const illegal = pairFor(guide)
    illegal[1].grams += 1
    assert.throws(() => sim.probe(illegal), /Only one property/)
    assert.throws(() => sim.pick(), /test lifts/)
    const same = sim.probe(pairFor(guide, guide.before[guide.field]))
    assert.deepEqual(same[0].packet, same[1].packet)
    assert.equal(command(same[0]), command(same[1]))
    const declined = sim.probe(pairFor(guide, key === "dent" ? 0.9 : 0.155))
    if (command(declined[1]) === null) assert.throws(() => sim.tryGrip(1, a))
  } finally {
    sim.dispose()
  }
}

// The fragile sleeve is a separate physical fixture. Check against a fresh
// native run, including commands produced solely from the test packet.
{
  const reference = JSON.parse(file("benchmark/results/crush.json"))
  const extra = get("sleeve")
  const guide = guideFor("fragility")
  const sim = new ParcelExperiment(
    await load(),
    get("station"),
    get("model"),
    { parcels: get("parcels"), sleeve: extra },
    "fragility",
  )
  try {
    assert(!Object.hasOwn(extra.reader, "strength"))
    assert(!Object.hasOwn(extra.reader, "resistance"))
    const p = sim.probe()
    const own = sim.pick()
    const old = sim.tryGrip(1, command(p[0]))
    const other = sim.tryGrip(1, command(p[1]))
    for (const [i, record] of [reference.original, reference.changed].entries()) {
      assert.deepEqual(Object.keys(p[i].packet).sort(), ["lane", "ticks"])
      assert.deepEqual(p[i].plan, sim.cases[1 - i].read(p[i].packet))
      assert.equal(p[i].plan.response.length, 261)
      for (const field of ["torque_mNm", "low_mNm", "high_mNm", "pinch_N", "predicted_N"])
        near(p[i].plan[field], record.plan[field], 1e-6)
      assert(p[i].first.safe && p[i].first.clear)
      assert.equal(own[i].outcome, "intact")
      assert(own[i].on_green && own[i].continuous_hold && own[i].released)
    }
    const copy = new ParcelExperiment(
      await load(),
      get("station"),
      get("model"),
      { parcels: get("parcels"), sleeve: extra },
      "fragility",
    )
    try {
      const transfer = structuredClone(sim.releaseCopy())
      const restored = copy.replayCopy(transfer)
      for (const field of ["vertices", "left", "right", "width", "motor"])
        assert.deepEqual(restored.clip[field], old.clip[field])
      assert.throws(() => copy.replayCopy({ ...transfer, snapshot: [] }))
    } finally {
      copy.dispose()
    }
    const early = sim.replayOriginal(true)
    const expected = [
      reference.original.old.steps[0],
      reference.changed.old.steps[0],
      reference.changed.new.steps[0],
      reference.changed.old.controls.early,
    ]
    for (const [j, result] of [own[0], old, own[1], early].entries()) {
      const native = expected[j]
      for (const field of [
        "outcome",
        "at_source",
        "on_green",
        "continuous_hold",
        "released",
        "both_at_crush",
        "source_at_crush",
        "contact_spike",
        "squeezed_on_white",
      ])
        assert.equal(result[field], native[field], field)
      for (const field of [
        "pinch_N",
        "held_N",
        "final_width_mm",
        "min_width_mm",
        "wall_mm",
        "peak_N",
        "final_tilt_deg",
        "highest_mm",
        "overload_s",
        "crush_s",
        "opened_s",
        "peak_penetration_mm",
      ]) {
        if (native[field] == null) assert.equal(result[field], null, field)
        else near(result[field], native[field], 1e-4)
      }
      const c = result.clip
      assert.equal(c.dt, 0.001)
      assert.equal(c.vertices.length, c.t.length * 36)
      assert.equal(c.t[0], 0)
      let changes = 0
      for (let k = 0; k < c.t.length; k++) {
        near(c.load[k], Math.min(c.left[k], c.right[k]), 1e-6)
        const widths = c.side.map((e) => {
          const [a, b] = c.edges[e]
          return (
            2 * reference.law.radius_mm +
            Math.hypot(
              ...[0, 1, 2].map((i) => c.vertices[36 * k + 3 * a + i] - c.vertices[36 * k + 3 * b + i]),
            )
          )
        })
        near(c.width[k], Math.min(...widths), 0.00003)
        if (k > 0 && c.travel[k] > c.travel[k - 1] + 1e-6) {
          changes++
          assert(c.load[k] > c.limit && (c.contact[k] & 3) === 3)
        }
      }
      if (result.outcome === "intact") assert.equal(changes, 0)
      else assert(changes > 100)
    }
    for (const field of ["v", "travel", "vertices", "width", "contact", "load", "left", "right", "motor"])
      assert.deepEqual(other.clip[field], own[1].clip[field])
    const stop = Math.round(early.opened_s / old.clip.dt)
    assert.deepEqual(early.clip.vertices.slice(0, 36 * stop), old.clip.vertices.slice(0, 36 * stop))
    assert.deepEqual(early.clip.load.slice(0, stop), old.clip.load.slice(0, stop))
    assert(early.final_width_mm > old.final_width_mm + 5)
    assert(old.crush_s < old.opened_s && old.opened_s < reference.start_lift_s && old.at_source)
    const offset = p[1].clip.t.at(-1) + p[1].clip.dt
    const moment = inspectMoment([old, other], offset)
    assert.equal(moment.key, "crush")
    for (const key of ["crush", "chosen"]) {
      const tape = playbackClock(key, moment, true, [old, other])
      assert(tape.every(([x, t], k) => !k || (x > tape[k - 1][0] && t > tape[k - 1][1])))
      assert(tape[0][1] < moment.t && tape.at(-1)[1] > offset + old.crush_s)
      if (key === "chosen") near(tape.at(-1)[1], offset + old.clip.t.at(-1) + old.clip.dt, 0.0001)
    }
    assert.throws(() => sim.tryGrip(1, 119))
    assert.throws(() => sim.tryGrip(1, 381))
    const weak = sim.probe(pairFor(guide, 0.9))
    assert.equal(decision(weak[1]), "declined")
    assert.equal(sim.pick()[1], null)
    assert.throws(() => sim.tryGrip(1, 180))
    assert.equal(sim.replayOriginal().outcome, "crushed")
    console.log("MuJoCo flex", old.final_width_mm, early.final_width_mm, other.final_width_mm)
  } finally {
    sim.dispose()
  }
}

// Optional exhaustive check of every value exposed by the fragility slider.
if (process.argv.includes("--sleeve-sweep")) {
  const cases = JSON.parse(file("benchmark/results/sleeve_sweep.json"))
  assert.equal(cases.length, 52)
  const sim = new ParcelExperiment(
    await load(),
    get("station"),
    get("model"),
    { parcels: get("parcels"), sleeve: get("sleeve") },
    "fragility",
  )
  const counts = {}
  try {
    const world = sim.cases[1]
    for (const [i, row] of cases.entries()) {
      assert.equal(row.strength, (i + 9) / 10)
      const p = world.probe({ ...sim.settings[1], strength: row.strength }, false)
      const grip = command(p)
      const result = grip == null ? null : world.pick(grip, false)
      const status = result?.outcome ?? decision(p)
      console.log("sleeve", row.strength, status, grip, result?.final_width_mm ?? p.first.final_width_mm)
      assert.equal(status, row.status)
      near(p.first.final_width_mm, row.probe_width_mm, 0.001)
      if (result) {
        near(grip, row.torque_mNm, 0.0001)
        near(result.final_width_mm, row.final_width_mm, 0.001)
        near(result.pinch_N, row.pinch_N, 0.001)
      }
      counts[status] = (counts[status] ?? 0) + 1
    }
    console.log("All marks", counts)
  } finally {
    sim.dispose()
  }
}
