// Two independent worlds. The printed artwork exists only in the renderer.
// The frozen planner receives the same (lane, encoder ticks) packet as usual.
import { readSleeve } from "./sleeve-reader.mjs"
import { makeGripReader } from "./sense.mjs"
import { applyPolicy, guideFor, pairFor } from "./parcel-guide.mjs"
import { Simulation } from "./live-engine.mjs"
import { command, materials, validateMaterials } from "./parcel-settings.mjs"

export class ParcelExperiment {
  constructor(mj, station, model, cases, experiment = null) {
    const guide = (this.guide = guideFor(experiment))
    const folding = guide?.policy === "sleeve"
    let extra
    if (folding) {
      extra = cases.sleeve
      cases = cases.parcels
      if (!extra?.scene?.law) throw Error("Folding carton data missing")
      station = { ...station, ...extra.scene }
    }
    if (guide) {
      const fixture = cases[guide.index]
      const spec = folding ? { ...fixture, ...guide.before, xml: station.xml, dims: station.dims } : fixture
      cases = [spec, spec]
    }
    this.settings = cases.map(({ xml, ...rest }) => rest)
    this.cases = cases.map(
      ({ dims, xml }) =>
        new Simulation(
          mj,
          { ...station, dims, xml, fineReplay: true },
          folding ? readSleeve(makeGripReader(model), extra.reader) : makeGripReader(model),
        ),
    )
    this.probes = null
  }
  probe(values = this.guide ? pairFor(this.guide) : materials(this.settings)) {
    // Drop both old snapshots as a unit, even if a new request is invalid.
    this.probes = null
    const inputs = validateMaterials(values)
    if (this.guide) {
      const expected = pairFor(this.guide, inputs[1][this.guide.field])
      if (JSON.stringify(inputs) !== JSON.stringify(expected))
        throw Error("Only one property may change in a guided comparison.")
    }
    const probes = this.cases.map((simulation, i) => {
      const probe = simulation.probe({ ...this.settings[i], ...inputs[i] })
      // Timing for replay only. The six encoders are sampled before each
      // block of five simulation steps, starting at the first rise command.
      const period = 5 * simulation.s.dt
      const start = simulation.s.paths[probe.packet.lane].pre.length * period
      return applyPolicy({ ...probe, sensing: { start, period } }, this.guide?.policy ?? "steady")
    })
    this.probes = probes
    return probes
  }
  pick(swapped = false) {
    if (!this.probes) throw Error("Run the test lifts first.")
    const chosen = this.probes.map(command)
    if (swapped && chosen.includes(null)) throw Error("Two selected grips are required for a swap.")
    return this.cases.map((simulation, i) => {
      const angle = chosen[swapped ? 1 - i : i]
      return angle === null ? null : simulation.pick(angle)
    })
  }
  tryGrip(index, angle) {
    if (!this.probes || ![0, 1].includes(index) || command(this.probes[index]) === null)
      throw Error("Choose a package with a selected grip.")
    return this.cases[index].pick(angle)
  }
  dispose() {
    this.cases.forEach((s) => s.dispose())
  }
}
