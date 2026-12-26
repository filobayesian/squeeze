// Inference-only code shared by the browser worker and the independent Node check.
// Joint counts and side are sufficient at the reference size. For other sizes
// the packet must also contain the dimensions and the unloaded path correction.
export function makeGripReader(packed) {
  const { observer, world, binary, presets, thresholds } = packed
  const tick = (2 * Math.PI) / 4096,
    entry = 0.02689490101978241
  const fp = Math.fround
  const clip = (v, l, h) => Math.max(l, Math.min(v, h))
  const sigmoid = (x) => 1 / (1 + Math.exp(-clip(x, -40, 40)))
  const avg = (x) => x.reduce((s, v) => s + v, 0) / x.length
  const rowMean = (v, j, count, k) => {
    let sum = 0
    const start = Math.max(0, j - count + 1)
    for (let i = start; i <= j; i++) sum += v[i][k]
    return sum / (j - start + 1)
  }
  function unpack(d) {
    const obj = {}
    for (const [k, { bytes, bits, shape }] of Object.entries(d)) {
      const buffer = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)).buffer
      const x = bits === 64 ? new Float64Array(buffer) : new Float32Array(buffer)
      if (x.length !== shape.reduce((a, b) => a * b, 1)) throw Error("Invalid weight shape")
      obj[k] = { x, shape }
    }
    return obj
  }
  const obs = unpack(observer),
    net = world ? unpack(world) : null,
    reward = binary ? unpack(binary) : null
  const limits = packed.limits ? unpack(packed.limits) : null
  const jaw = packed.jaw ? unpack(packed.jaw) : null
  const size = packed.size ? unpack(packed.size) : null
  const gentle = packed.gentle ? unpack(packed.gentle) : null
  const ref = obs.ref.x
  const senses = [2, 1, 0.5, 3],
    outScale = [2, 1, 0.5, 6, 55, 2, 0.7, 154]
  const p = obs["gru.weight_hh_l0"].shape[1]
  function dense(w, b, x, n = 0) {
    const R = w.shape.at(-2),
      C = w.shape.at(-1),
      v = new Float32Array(R)
    if (C !== x.length) throw Error("Unexpected model input")
    let at = n * R * C
    const W = w.x,
      B = b.x
    for (let r = 0; r < R; r++) {
      let total = 0
      for (let j = 0; j < C; ++j) total += W[at++] * x[j]
      v[r] = fp(total) + B[n * R + r]
    }
    return v
  }
  const head = (j, x) => dense(obs["head." + j + ".weight"], obs["head." + j + ".bias"], x)
  const recurrent = (kind, x) => dense(obs["gru.weight_" + kind + "_l0"], obs["gru.bias_" + kind + "_l0"], x)
  // One causal pass is used both online in the simulator and when replaying
  // a log. The callback has no access to the simulator or the material settings.
  function startProbe(lane, openingAngle = entry) {
    const offset = lane * obs.ref.shape[1] * 6
    const baseline = (i, k) => ref[offset + 6 * i + k]
    let h = new Float32Array(p),
      u = openingAngle,
      reason = "",
      stop = -1
    const enc = [],
      est = []
    function advance(i, angles) {
      const jaw = angles[5],
        v = angles.slice(0, 5).map((a, k) => clip((a - baseline(i, k)) / tick, -8, 8) / 2)
      v.push(
        (jaw - u) * 100,
        jaw * 32,
        u * 32,
        baseline(i, 0) * 3 - 1.25,
        baseline(i, 2),
        (baseline(i, 1) * 1000 + 100) / 60,
        i * 0.005,
        Math.sin(0.055 * i),
        Math.cos(0.055 * i),
      )
      const A = recurrent("ih", new Float32Array(v)),
        B = recurrent("hh", h)
      const next = new Float32Array(p)
      for (let k = 0; k < p; k++) {
        const r = fp(sigmoid(fp(A[k] + B[k]))),
          z = fp(sigmoid(fp(A[k + p] + B[k + p])))
        const g = fp(Math.tanh(fp(A[k + 2 * p] + fp(r * B[k + 2 * p]))))
        next[k] = g + fp(z * fp(h[k] - g))
      }
      h = next
      enc.push(h)
      const y = head(2, head(0, h).map(Math.tanh))
      est.push(Array.from(y, (t, k) => t * senses[k]))
      if (stop < 0) {
        if (i >= 75 && rowMean(est, i, 4, 2) > 0.155) reason = "wall"
        else if (i >= 85 && rowMean(est, i, 4, 3) > 0.365 && rowMean(est, i, 4, 1) > 0.35) reason = "lift"
        else if (i >= 215) reason = "timeout"
        if (reason) stop = i
        else {
          const time = i * 0.01
          u =
            openingAngle +
            0.003 -
            Math.min(0.068, 0.003 + 0.004 * Math.min(1, time / 0.38) + 0.036 * Math.max(time - 0.62, 0))
        }
      }
      return { u, stop, reason, ready: stop >= 0 && i === stop + 23 }
    }
    return { advance, baseline, enc, est }
  }
  function summarize(ticks, lane, correction, openingAngle = entry) {
    const q = ticks.map((row, i) => row.map((v, k) => v * tick - (correction ? correction[i][k] : 0)))
    const { advance, baseline, enc, est } = startProbe(lane, openingAngle)
    let i = 0,
      state
    for (; i < q.length; i++) {
      state = advance(i, q[i])
      if (state.ready) break
    }
    if (!state) throw Error("Missing observation")
    const { stop, u, reason } = state,
      h = enc.at(-1)
    if (i >= q.length) throw Error("The observation window is incomplete.")
    const v = [...enc[stop], ...h]
    for (const d of [-25, -14, -7, 0, 7, 14, 23])
      for (let k = 0; k < 4; k++) v.push(rowMean(est, stop + d, 5, k))
    for (const d of [-8, 0, 9, 23]) {
      for (let k = 0; k < 6; k++) {
        let base = 0
        for (let l = 0; l < 5; l++) base += baseline(stop + d - l, k)
        v.push(1000 * (rowMean(q, stop + d, 5, k) - base / 5))
      }
    }
    for (const d of [-8, 0, 9, 23]) v.push(1000 * q[stop + d][5])
    v.push(1000 * u, stop, lane)
    const memory = v.map(fp)
    if (memory.length !== 203) throw Error("Invalid first-grasp features")
    const delay = i < 185 && reason === "lift" ? 62 : 0,
      k = i + delay
    if (k + 32 >= q.length) throw Error("Incomplete release")
    const first = q[i][5] / tick,
      command = memory[200] / 1000
    const held = Array.from({ length: 16 }, (_, j) => q[i + Math.round((j * delay) / 15)][5] / tick - first)
    const opening = q.slice(k + 1, k + 33).map((a) => a[5] / tick)
    const residual = opening.map((a) => a - first)
    memory.push(...held, ...opening.map((a) => a - command / tick))
    for (let j = 0; j < 32; j += 4) memory.push(avg(residual.slice(j, j + 4)))
    for (const j of [Math.min(k, i + 30), k, k + 6, k + 12])
      for (const m of [1, 2, 3]) memory.push(q[j][m] / tick - q[i][m] / tick)
    memory.push(avg(held), Math.min(...held), Math.max(...held))
    for (const j of [8, 16, 24, 32]) memory.push(avg(residual.slice(0, j)))
    memory.push(first - command / tick, delay)
    if (memory.length !== 280) throw Error("Invalid release features")
    return {
      features: new Float32Array(memory),
      scale: clip(0.74 * rowMean(est, i, 8, 0) + 0.2, 0.6, 5.6),
      stop,
      reason,
      early: i + 1,
      samples: k + 33,
      trace: est,
    }
  }
  function model(weights, x, scale, classification, direct = false) {
    const w = weights,
      ns = w.w0.shape[0]
    const norm = x.map((v, j) => clip(fp(fp(v - w.loc.x[j]) / w.scale.x[j]), -4, 4))
    const layer = (i, n, input) => {
      const output = dense(w["w" + i], w["b" + i], input, n)
      if (i !== 4) for (let k = 0; k < output.length; k++) output[k] = output[k] * sigmoid(output[k])
      return output
    }
    const features = Array.from({ length: ns }, (_, j) => layer(1, j, layer(0, j, norm)))
    const cat = (a, b) => {
      const out = new Float32Array(a.length + b.length)
      out.set(a)
      out.set(b, a.length)
      return out
    }
    return (f) => {
      const a = direct ? (f - scale) / 7 : (9 * Math.log(f / scale)) / 7
      const basis = [a, Math.abs(a), Math.min(a + 0.72, 0), Math.max(a - 0.4, 0), Math.tanh(a * 3)]
      const ys = features.map((z, j) => {
        for (let l = 2; l <= 3; l++) z = layer(l, j, cat(z, basis))
        return layer(4, j, z)
      })
      if (classification) return avg(ys.map((row) => sigmoid(row[0])))
      const mean = outScale.map((v, k) => v * avg(ys.map((y) => y[k])))
      const sd = outScale.map((v, k) => Math.sqrt(avg(ys.map((y) => (v * y[k] - mean[k]) ** 2))))
      if (direct) {
        const low = (k) => mean[k] - 0.4 * sd[k]
        const margin = Math.min(
          (low(4) - 51) / 8,
          (low(7) - 140) / 20,
          (0.74 - mean[6] - 0.4 * sd[6]) / 0.6,
          (low(5) - 0.25) / 0.25,
          (low(3) - 2) / 3,
        )
        return [f, mean[5], mean[6], mean[4], margin]
      }
      const low = (k) => mean[k] - 0.36 * sd[k]
      const margin = Math.min(
        (low(4) - 50) / 8,
        (low(7) - 136) / 20,
        (0.64 - mean[6] - 0.36 * sd[6]) / 0.6,
        (low(5) / f - 0.77) / 0.25,
        (low(3) - 1.9) / 3,
      )
      return [f, mean[5], mean[6], mean[4], margin]
    }
  }
  function select(curve, direct = false) {
    const hits = []
    const root = (k, j) => {
      const [x, , , , a] = curve[k]
      if (j < 0 || j >= curve.length) return x
      const [y, , , , b] = curve[j]
      return x + (a / (a - b)) * (y - x)
    }
    for (let i = 0; i < curve.length; i++) {
      if (curve[i][4] <= 0) continue
      const start = i
      while (i + 1 < curve.length && curve[i + 1][4] > 0) i++
      hits.push([root(start, start - 1), root(i, i + 1)])
    }
    if (!hits.length) return { lo: 0, hi: 0, force: 0 }
    if (direct) {
      const [lo, hi] = hits.sort(([a, b], [c, d]) => d - c - (b - a))[0]
      return { lo, hi, force: hi - lo >= 0.6 ? lo + Math.min(4, 0.42 * (hi - lo)) : 0 }
    }
    const [lo, hi] = hits.sort(([a, b], [c, d]) => d / c - b / a)[0]
    return { lo, hi, force: hi >= lo * 1.035 ? Math.min(lo + 0.43 * (hi - lo), lo * 1.1) : 0 }
  }
  // The specialist has its own worker. It never needs a material value, trial
  // number, simulation state, or an answer from the original jaw network.
  function gripWindow(features, ticks) {
    const w = limits,
      raw = new Float32Array(456)
    raw.set(features)
    let c = 280
    for (let i = 60; i < 280; i += 5) for (const d of [1, 2, 3, 5]) raw[c++] = rowMean(ticks, i + 4, 5, d)
    const norm = raw.map((v, j) => clip(fp(fp(v - w.center.x[j]) / w.scale.x[j]), -4, 4))
    const members = Array.from({ length: w.w0.shape[0] }, (_, i) => {
      let a = norm
      for (let j = 0; j < 4; j++) {
        a = dense(w["w" + j], w["b" + j], a, i)
        if (j < 3) a = a.map((x) => x * sigmoid(x))
      }
      return a.map((v, j) => fp(v * w.units.x[j]) + w.baseline.x[j])
    })
    const curve = Array.from(members[0], (_, k) => avg(members.map((r) => r[k])))
    const [placement, high, first, minimum, atFirst] = curve
    const spread = Math.sqrt(avg(members.map((v) => (v[0] - placement) ** 2)))
    const { guard, margin, cap, ceiling } = packed.settings
    const low = Math.max(placement, 0.5 * (placement + first)),
      width = high - low
    let closure = 0,
      force = 0,
      wall = 0
    const x = low + Math.min(width * margin, cap)
    if (width > guard && x >= 17 && x <= 32) {
      const i = Math.min(Math.floor(x - 17), 14),
        f = x - 17 - i
      const y = (k) => (1 - f) * curve[k + i] + f * curve[k + i + 1]
      if (y(21) <= ceiling && y(5) > 0) {
        closure = x
        force = y(5)
        wall = y(21)
      }
    }
    return {
      curve,
      closure_mrad: closure,
      predicted_N: force,
      wall_mm: wall,
      low_mrad: low,
      high_mrad: high,
      placement_mrad: placement,
      estimated_minimum_N: minimum,
      at_first_mm: atFirst,
      spread_mrad: spread,
    }
  }
  function lightGrip(features, run, segment) {
    const w = gentle,
      n = w.w0.shape[0]
    const norm = features.map((v, j) => clip(fp(fp(v - w.loc.x[j]) / w.scale.x[j]), -4, 4))
    const regressions = Array.from({ length: n }, (_, i) => {
      let a = norm
      for (let j = 0; j < 4; j++) {
        a = dense(w["w" + j], w["b" + j], a, i)
        if (j < 3) a = a.map((x) => x * sigmoid(x))
      }
      return a.map((v, j) => v * w.units.x[j])
    })
    const means = Array.from(regressions[0], (_, k) => avg(regressions.map((r) => r[k])))
    const spread = Math.sqrt(avg(regressions.map((r) => (r[0] - means[0]) ** 2)))
    const { lo, hi, closure, probe, curve } = segment
    const raw = probe + means[0],
      ceiling = Math.min(curve.at(-1)[0], probe + means[1])
    const slope = clip(means[3], 0.06, 0.23)
    const peak = curve.reduce((a, b) => (a[4] >= b[4] ? a : b))
    const floor = closure ? 0.6 * lo + 0.4 * raw : raw
    const reserve = clip(0.12 / slope + 0.3 * spread, 0.95, 2.4)
    let position = 0
    if (closure)
      position = clip(floor + reserve, hi - lo < 4 ? lo + 0.15 * (hi - lo) : lo, hi - 0.1 * (hi - lo))
    else if (
      peak[4] > -0.25 &&
      means[4] < 0.88 &&
      means[5] - means[0] < 1 &&
      spread < 0.5 &&
      ceiling - raw > 2 &&
      means[3] > 0.02
    )
      position = Math.min(0.55 * (floor + reserve) + 0.45 * peak[0], ceiling - 0.45)
    if (position) position = clip(position, curve[0][0], curve.at(-1)[0])
    const estimate = position ? run(position) : null
    const load = position ? Math.max(0, means[2] + slope * (position - raw)) : 0
    const lower = position ? (closure ? lo : floor) + 1.25 : 0
    const steady =
      closure && packed.reserve ? Math.min(closure, Math.max(position, floor + packed.reserve)) : 0
    const safer = steady ? run(steady) : null
    return {
      lower,
      steady,
      safer,
      closure: position,
      minimum: Math.max(0, means[2]),
      estimate,
      load,
      floor,
      ceiling,
      slope,
      reserve,
    }
  }
  function stroke(features, dims) {
    const probe = (entry + 0.003) * 1000 - features[200]
    const forward = dims
      ? model(size, new Float32Array([...features, ...dims]), probe, false, true)
      : model(jaw, features, probe, false, true)
    const curve = Array.from({ length: 141 }, (_, k) => forward(probe - 8 + k * 0.125))
    const { lo, hi, force } = select(curve, true)
    const targets = {
      jaw: force,
      jawLow: force ? lo + 0.15 * (hi - lo) : probe - 4,
      jawHigh: force ? lo + 0.82 * (hi - lo) : probe + 5.3,
    }
    const estimates = Object.fromEntries(Object.entries(targets).map(([k, f]) => [k, f ? forward(f) : null]))
    const segment = { curve, probe, lo, hi, closure: force, targets, estimates }
    if (!dims && gentle) segment.gentle = lightGrip(features, forward, segment)
    return segment
  }
  const read = (input) => {
    const fields = input && Object.keys(input).sort().join()
    const sized = fields === "dims,empty_motion,lane,start,ticks"
    if (!sized && fields !== "lane,ticks") throw Error("Expected a sensor recording.")
    const { ticks, lane, dims, empty_motion, start: openingAngle } = input
    if (
      ![0, 1].includes(lane) ||
      !Array.isArray(ticks) ||
      ticks.length !== 280 ||
      !ticks.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 6 &&
          row.every((x) => Number.isInteger(x) && Math.abs(x) <= 4096),
      )
    )
      throw Error("Use 280 samples with six signed integer counts.")
    if (sized) {
      if (
        !size ||
        !Array.isArray(dims) ||
        dims.length !== 3 ||
        !dims.every((v, k) => Number.isFinite(v) && v >= [24, 20, 36][k] && v <= [40, 26, 48][k]) ||
        !Number.isFinite(openingAngle) ||
        Math.abs(openingAngle - entry) >= 1e-12 ||
        !Array.isArray(empty_motion) ||
        empty_motion.length !== ticks.length ||
        !empty_motion.every(
          (row) =>
            Array.isArray(row) &&
            row.length === 6 &&
            row.every((x) => Number.isFinite(x) && Math.abs(x) <= 0.2),
        )
      )
        throw Error("Invalid exterior dimensions or unloaded path.")
      const { features, scale, ...observation } = summarize(ticks, lane, empty_motion, openingAngle)
      return { ...observation, jaw: stroke(features, dims) }
    }
    const { features, scale, ...observation } = summarize(ticks, lane)
    if (limits) return gripWindow(features, ticks)
    if (packed.steadyOnly) {
      const { curve, lo, hi, gentle } = stroke(features)
      const { steady, safer, minimum } = gentle
      return {
        closure_mrad: steady,
        low_mrad: lo,
        high_mrad: hi,
        estimated_minimum_N: minimum,
        predicted_N: safer?.[1] ?? 0,
        wall_mm: safer?.[2] ?? 0,
        response: curve,
      }
    }
    const predict = model(net, features, scale, false)
    const probability = model(reward, features, scale, true)
    const start = Math.max(0.435, scale * 0.48),
      end = Math.min(7.25, scale * 1.94)
    const points = Array.from({ length: 129 }, (_, i) =>
      i === 0 ? start : i === 128 ? end : start * (end / start) ** (i / 128),
    )
    const curve = points.map(predict)
    const decision = select(curve)
    const best = (set, threshold) => {
      let f = 0,
        p = 0
      for (const candidate of set) {
        const score = probability(candidate)
        if (score > p) {
          p = score
          f = candidate
        }
      }
      return { candidate: f, confidence: p, force: p >= threshold ? f : 0 }
    }
    const preset = best(
      presets.filter((f) => f >= start && f <= end),
      thresholds.presets,
    )
    const flexible = best(points, thresholds.binary)
    const center = decision.force || scale
    const targets = {
      world: decision.force,
      presets: preset.force,
      binary: flexible.force,
      looser: Math.max(start, 0.75 * center),
      tighter: Math.min(end, 1.35 * center),
    }
    const estimates = Object.fromEntries(Object.entries(targets).map(([k, f]) => [k, f ? predict(f) : null]))
    return {
      ...decision,
      curve,
      targets,
      estimates,
      preset,
      flexible,
      ...observation,
      jaw: jaw ? stroke(features) : null,
    }
  }
  read.startProbe = startProbe
  return read
}
