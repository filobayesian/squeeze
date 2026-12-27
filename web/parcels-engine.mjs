// Two independent worlds. The printed sleeves exist only in the renderer.
// The frozen planner receives the same (lane, encoder ticks) packet as usual.
import { makeGripReader } from "./sense.mjs"
import { Simulation } from "./live-engine.mjs"

export class ParcelExperiment {
  constructor(mj, station, model, cases) {
    this.settings = cases.map(({ xml, ...rest }) => rest)
    this.cases = cases.map(
      ({ dims, xml }) =>
        new Simulation(mj, { ...station, dims, xml, fineReplay: true }, makeGripReader(model)),
    )
    this.probes = null
  }
  probe() {
    const probes = this.cases.map((simulation, i) => simulation.probe(this.settings[i]))
    if (!probes.every((p) => p.first.safe && p.first.clear && p.plan.closure_mrad))
      throw Error("The controller did not select both grips. Check the probe.")
    this.probes = probes
    return probes
  }
  pick(swapped = false) {
    if (!this.probes) throw Error("Run the test lifts first.")
    const chosen = this.probes.map((p) => p.plan.closure_mrad)
    return this.cases.map((simulation, i) => simulation.pick(chosen[swapped ? 1 - i : i]))
  }
  tryGrip(index, angle) {
    if (!this.probes || ![0, 1].includes(index)) throw Error("Choose a probed parcel.")
    return this.cases[index].pick(angle)
  }
  dispose() {
    this.cases.forEach((s) => s.dispose())
  }
}
