import { interpolate } from "./direct.mjs"
const $ = (id) => document.getElementById(id)
const count = (x) => Number(x).toLocaleString("en-US")
const n = (x, d = 3) => Number(x).toFixed(d)
const colors = ["#1557c4", "#b54e24"]
const ab = ["A", "B"]
const table = (fields, rows) =>
  '<div class="table"><table><thead><tr>' +
  fields.map((t) => '<th scope="col">' + t + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows.map((v) => "<tr>" + v.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") +
  "</tbody></table></div>"
const short = (label, x, units) =>
  '<span class="key"><i style="background:' +
  colors[label] +
  '"></i>' +
  ab[label] +
  " &nbsp; " +
  (x == null ? "Outside model range" : n(x, 3) + " " + units) +
  "</span>"
const yAxis = ["Carry force per finger · N", "Peak wall travel · mm"]

export function atStop(plan, x) {
  if (plan.response) {
    if (x === plan.closure_mrad && x > 0) return { force: plan.predicted_N, wall: plan.wall_mm }
    const r = interpolate(plan.response, x)
    return r ? { force: r[1], wall: r[2] } : null
  }
  if (x < 17 || x > 32) return null
  const i = Math.min(14, Math.floor(x - 17)),
    v = x - i - 17
  const get = (k) => plan.curve[k + i] * (1 - v) + plan.curve[k + i + 1] * v
  return { force: get(5), wall: get(21) }
}
export function lineValues(plan, wall) {
  if (plan.response) return plan.response.map((row) => [row[0], row[wall ? 2 : 1]])
  return Array.from({ length: 16 }, (_, i) => [17 + i, atStop(plan, 17 + i)[wall ? "wall" : "force"]])
}

export function showInformation(modal, pkg) {
  if (pkg.broad) {
    modal(
      "How does it choose?",
      "<p>The cartons look alike. Their mass, friction coefficient and the force needed to move a side wall are drawn independently. The robot sees six joint encoders and the pickup side. It receives no material labels, force readings or camera images.</p>" +
        "<h3>One test lift, then a different grasp</h3><p>The SO-101 tries a small lift using joint feedback. It sets the carton back down, fully releases it and withdraws. The probe leaves 280 measurements per joint. A neural model predicts the consequences of changing the next jaw command. The shaded band estimates where transport and low wall motion are compatible. The Steady controller chooses a position near the lower edge with a margin estimated on validation data. It can decline if the predicted range is too narrow.</p>" +
        "<p>Higher numbers in milliradians mean more closure. Actual force is the measured mean per finger during the carry interval. A missed lift can show zero. The overlay averages force over 20 milliseconds. Peak wall travel includes both grasps. A movement of 1 mm counts as damage, including an impact during a slip. This wall can deform before it fails. A hidden fracture threshold may give no warning.</p>" +
        "<h3>Try the other carton’s grip</h3><p>Swap grips exchanges the two positions, keeping each carton’s release state fixed. One grip for both tests a shared position. Each panel shows a separate run of the same arm. Choose Two futures to run the same carton twice from one release. Keep the robot’s choice on the left and change the grip on the right. The spare blue carton stays idle. Small placement errors and pickup side can vary between trials.</p>" +
        "<h3>One carton, two numerical targets</h3><p>In Force test the two views share a single probe. Each target is a separate external request. The continuous controller searches its predicted force curve for each load. Eight stops uses eight fixed jaw positions. Eight offsets uses eight adjustments to the probe closure. Whole count rounds only the final position to the nearest encoder count. Each controller inherits the same refusals. Select Test both loads to measure what happens. A hit requires an intact delivery within 0.10 N per finger of the target. Target values are displayed to three decimals.</p>" +
        (pkg.live
          ? "<p>Enter two forces and press Update targets to keep the current release. New carton draws another carton and two independent inputs for the lower target and increment. Custom runs stay separate from the reported scores.</p>"
          : "<p>The four recorded examples show full-range trials 197, 165, 873 and 28. Use the live launcher to try any two target values on a new carton.</p>") +
        (pkg.live
          ? "<h3>Ask for a force</h3><p>In Two futures, enter a target in newtons per finger. Select Find grip and then Run both futures. The model looks for a jaw position that should give you that force during the carry. It declines if its estimated range excludes the target. For example, try 1.50 N and 2.50 N on carton A of the first pair.</p><p>New pair draws from the current set of ranges. Full continuous range draws uniformly from 55–180 g, friction 0.155–0.850 and wall yield 0.90–6.00 N. After a run, select Change materials and Copy A to B to keep both starting poses identical. The browser and the reference Python reader use the same packet. The simulator takes the Python position at full precision.</p>"
          : "<p>The browser recomputes commands from the logs, checks them against the recorded choices and replays the original full-precision commands in MuJoCo recordings. Blind test hides the carton’s properties. Withheld ranges offers 22 recorded positions. Full range compares two arbitrary grips on each of 1,024 other cartons. Use Open squeeze.command to enter your own force request or draw fresh cartons.</p>") +
        '<div class="math">The illustrated pairs were selected after scoring. Every outcome is simulated. Nothing here operates hardware.</div><details><summary>Credits and licences</summary><pre id="licence"></pre></details>',
    )
    $("licence").textContent = pkg.credits
    return
  }
  const access = pkg.live
    ? "This page sends local simulation requests to the Python process on this computer. New pair draws independent physical properties within the withheld ranges. Choose trial numbers to inspect the test set. Try changing a property after the first pickup."
    : "The browser computes both choices from scratch. It plays recorded trajectories for those commands, the swapped commands and 25 common stops. Open the Grip window launcher on the project Mac to draw fresh cartons and run new physics."
  modal(
    "What the robot knows",
    "<p>Two cartons share the same starting pose and shape. Mass, surface friction and the resistance of a sliding wall vary independently. The robot must grasp the carton, carry it over the divider and set it down intact on the far pad.</p>" +
      "<h3>One test lift each</h3><p>Each SO-101 tries a small lift using joint feedback, lowers the carton, fully opens and withdraws. The model sees 280 readings from each of six joint encoders and the pickup side. Both pickups start on the left. The model has no direct contact sensor or material settings. Use Compare probes to inspect its inputs.</p>" +
      "<h3>One continuous choice</h3><p>The model estimates how far to close to carry the carton and where wall damage begins. It also forecasts force and wall travel for other jaw positions. The teal band is an estimate. The two predictions are learned separately and can disagree. The margin rule selected on validation permits predicted wall travel up to 1.025 mm, even though 1.00 mm of actual wall travel counts as a dent. A new controller takes only the selected jaw position and follows a fixed carry path.</p>" +
      "<p>A milliradian is a unit of jaw rotation. A higher number here means closing further. The force readout measures mean normal contact per finger over the carry interval. A missed lift can show zero. The overlay averages force over the preceding 20 milliseconds. The wall readout is the greatest inward movement during either grasp. Reaching 1.00 mm counts as damage, even on a dropped carton. An impact during a slip can also dent the wall. The spare blue carton on the right stays idle.</p>" +
      "<h3>Try a different future</h3><p>Two futures repeats the same carton from one release. The left panel uses the robot’s command and the right panel uses your alternative. Swap grips exchanges the commands between the two cartons. One grip for both lets you move the slider. Every comparison starts at that carton’s exact state just after the test lift. The two rendered arms show separate simulations of the same robot.</p>" +
      '<div class="math">' +
      access +
      " The cartons model a wall that can move before damage. A hidden fracture threshold may give no such warning. Nothing here operates hardware.</div>" +
      '<details><summary>Credits and licences</summary><pre id="licence"></pre></details>',
  )
  $("licence").textContent = pkg.credits
}

function targetReport(t) {
  if (!t) return ""
  const methods = {
    inverse: "Continuous",
    eight: "Eight positions",
    relative: "Eight offsets",
    whole: "Whole-count position",
  }
  const a = t.external,
    b = t.within
  const rows = Object.entries(methods).map(([k, name]) => {
    const u = a.policies[k],
      v = b.policies[k]
    return [
      name,
      count(u.hits),
      count(u.both_hit),
      count(u.dented),
      n(u.error_delivered_N.mae) + " N",
      count(v.both_hit),
    ]
  })
  return (
    "<h3>Can it hit two target forces?</h3>" +
    "<p>A second experiment used the same " +
    count(a.n) +
    " probe logs. The first target was drawn between 0.60 and 2.50 N, then we added 0.30–0.70 N for the second. These targets were set independently of the object. A hit requires an intact delivery within 0.10 N per finger. Each request starts from the same release. A decline earns zero.</p>" +
    "<p>The model accepted " +
    count(a.attempted) +
    " of " +
    count(a.requests) +
    " requests and tried both on " +
    count(a.both_attempted) +
    " cartons. All controls use those same attempts. Error is the mean absolute deviation from target on intact deliveries.</p>" +
    table(
      ["Method", "Hits of " + count(a.requests), "Both of " + count(a.n), "Dents", "Error", "Both in range"],
      rows,
    ) +
    "<p>We also tried every position from each eight-choice menu. Even selecting the best measured result for each accepted request gives " +
    count(a.hindsight.eight.both_hit) +
    " double hits with eight fixed positions or " +
    count(a.hindsight.relative.both_hit) +
    " with eight offsets from the probe. This bounds these specific menus only.</p>" +
    "<p>The last column is a separate, easier test on " +
    count(b.eligible) +
    " cartons with a predicted force span of at least 0.60 N. We chose both targets inside that span. All other columns describe the external requests. Neither test measures the robot’s ability to choose its own goal.</p>"
  )
}

function fullReport(c) {
  if (!c) return ""
  const u = c.policies.steady,
    alt = c.alternative
  const controls = {
    steady: "Steady",
    menu: "Eight fitted stops",
    whole: "Whole-count position",
    previous: "Original",
    lower: "Lower edge and margin",
    matched: "Exchange by side and first motion",
    random: "Exchange by side",
    lo: "First random grip on all",
    hi: "Tighter random grip on all",
  }
  const rows = Object.entries(controls).map(([k, name]) => [
    name,
    ...["tried", "intact", "left", "failed", "dented"].map((field) => count(c.policies[k][field])),
  ])
  const forecasts = [
    ["Force · all", "carry_N", "all", " N"],
    ["Force · both delivered", "carry_N", "both", " N"],
    ["Wall · all", "wall_mm", "all", " mm"],
    ["Wall · both delivered", "wall_mm", "both", " mm"],
  ]
  return (
    "<h3>Across the full range</h3>" +
    "<p>The robot used " +
    count(u.distinct) +
    " jaw positions on " +
    count(u.tried) +
    " attempts. We drew mass (55–180 g), friction (0.155–0.850) and wall yield (0.90–6.00 N) independently. This test includes previously seen intervals. All individual draws were new. Dents count as failures.</p>" +
    table(["Method", "Tried", "Intact", "Left", "Failed", "Dents"], rows) +
    "<p>Forecasters received the six joint logs and pickup side. On intact deliveries the mean absolute force error at the chosen grip was " +
    n(c.delivered_force.mae) +
    " N per finger. The first seven rows share the same attempts. Exchanging by first motion changed " +
    count(c.matched_changed) +
    " commands. The last two rows force a pickup even when the robot would decline.</p>" +
    "<h3>What if I close a little further?</h3>" +
    "<p>Before running either random grip we saved a forecast for each. Both grips delivered intact on " +
    count(alt.both_intact) +
    " cartons. Below is the mean absolute error in the <b>change</b> between grips. A single slope uses one conversion from jaw motion to force or wall motion, fitted with access to the test answers.</p>" +
    table(
      ["Error on change", "Trials", "Model", "One slope", "No change"],
      forecasts.map(([title, k, group, unit]) => {
        const z = alt[k][group]
        return [
          title,
          count(z.difference.n),
          ...[z.difference, z.hindsight_error, z.no_change].map((v) => n(v.mae) + unit),
        ]
      }),
    ) +
    "<p>All trials include drops and missed pickups, which may register very little force. On " +
    count(alt.carry_N.all.matched.n) +
    " cartons we could give the forecaster another probe with identical first motor commands. Force change error went from " +
    n(alt.carry_N.all.matched.mae) +
    " to " +
    n(alt.carry_N.all.reassigned.mae) +
    " N. The original measurements add information even with the same initial motion.</p>"
  )
}

export function showReport(modal, r, broad) {
  if (broad) {
    const rows = Object.entries({
      steady: "Steady",
      previous: "Original",
      gentle: "Gentle",
      lower: "Lower edge and margin",
      menu: "Eight fitted stops",
      whole: "Whole-count position",
      matched: "Exchange by range, side and first motion",
      within: "Exchange by range and side",
      repeat: "Repeat first grip",
    }).map(([k, name]) => [
      name,
      ...["attempted", "delivered", "returns", "fail", "dented", "hits"].map((field) =>
        count(r.policies[k][field]),
      ),
    ])
    modal(
      r.continuous ? "Two tests of " + count(r.n) + " cartons each" : "All " + count(r.n) + " unseen cartons",
      (r.continuous
        ? fullReport(r.continuous) + targetReport(r.targets) + "<h3>Across withheld ranges</h3>"
        : "") +
        "<p>Each of the three properties fell in a range excluded from training and validation. We saved every second grip before testing any. A refusal earns zero delivery credit. Dents count as failures.</p>" +
        table(["Method", "Tried", "Intact", "Left", "Failed", "Dents", "Gentle holds"], rows) +
        "<p>Gentle holds count intact deliveries within 0.20 N per finger of the lightest observed intact hold for each carton. We tested 22 stops plus extra positions near the first successful one. A lighter working grip can still exist.</p>" +
        "<p>The two exchanges preserve the same attempts and set of positive commands. They move them between cartons in the same mass, friction and wall intervals and pickup side. The stricter exchange requires identical motor commands throughout the first grasp. Eight fitted stops restricts the continuous planner to positions chosen on training probes.</p>" +
        "<h3>How often does the swap break both?</h3><p>After scoring, we selected all " +
        r.cross.n +
        " same-side pairs where Steady delivered both cartons, each had a working stop, and none of the 22 stops worked for both. They reuse " +
        r.cartons +
        " cartons. Swapping the chosen grips made both pickups fail in " +
        r.cross.neither +
        " pairs. This deliberately difficult subset comes from different material groups.</p>" +
        (r.fine
          ? "<p>For each featured pair we also tried " +
            r.fine.count +
            " positions from 11 to 44 mrad in 0.1 mrad increments.</p>" +
            table(
              ["Trials", "Worked on A", "Worked on B", "Worked on both"],
              r.fine.pairs.map((v) => [v.trials.join(" and "), ...v.worked, v.common]),
            )
          : "") +
        '<div class="math">The examples were chosen after testing. Every number above comes from simulated grasps on the same carton design. Weak walls opens a separate model with its own training and test sets.</div>',
    )
    return
  }
  const labels = {
    window: "Grip window",
    always: "Fixed on every carton",
    fixed: "Fixed on same attempts",
    lookup: "First motion lookup",
    menu: "Eight stops",
    whole: "Rounded final grip",
    random: "Random exchange",
    matched: "Same first commands",
    stratum: "Same commands and ranges",
    reverse: "Opposite grips by motion",
    ends: "Opposite grips overall",
    original: "Earlier direct model",
    gentle: "Earlier Gentle grip",
  }
  const rows = Object.entries(labels).map(([k, label]) => {
    const v = r.policies[k]
    return [label, ...[v.attempts, v.delivered, v.returned, v.failed, v.dented].map(count)]
  })
  const w = r.policies.window,
    overlap = r.overlap.pairs.and_motion
  modal(
    "All " + count(r.n) + " unseen cartons",
    "<p>In this focused test the robot delivered <b>" +
      count(w.delivered) +
      " intact</b> with " +
      count(w.dented) +
      " dents. It used " +
      count(w.distinct_positions) +
      " different positive jaw commands. A refusal earns no credit. Dents are included among failures.</p>" +
      table(["Method", "Tried", "Intact", "Refused", "Failed", "Dents"], rows) +
      "<p>The fixed grip was selected on calibration cartons. First motion lookup uses one calibrated grip per complete initial motor sequence. Eight stops rounds the model’s choices to positions fitted on the training data. The exchanges reassign actual commands while preserving the same attempts. Opposite grips deliberately exchange each smallest choice with the largest, then the next smallest with the next largest.</p>" +
      "<h3>Can one setting do the job?</h3><p>After committing every decision we tested 25 positions from 18 to 30 mrad. The best single stop in hindsight at " +
      n(r.best.positions[0], 1) +
      " mrad delivered " +
      count(r.best.deliveries) +
      " cartons. At least one tested stop worked on " +
      count(r.valid) +
      ". This scan can miss a good grip.</p>" +
      "<p>Of the pairs with identical first motor commands and at least one successful stop on each carton, " +
      count(overlap.disjoint) +
      " had no common successful stop. The model delivered both cartons in " +
      count(overlap.both_delivered) +
      " of those pairs. The same carton can appear in more than one pair.</p>" +
      (r.cross
        ? "<p>Looking only at pairs in the same three material ranges, " +
          r.cross.n +
          " delivered both originals but had no common success among the 25 stops. Exchanging the actual commands still delivered both in " +
          r.cross.both +
          " pairs. A finite scan can miss a good grip.</p>"
        : "") +
      "<h3>Does it predict the forces?</h3><p>Across " +
      count(r.force.n) +
      " completed transports in the scan, including dented placements, mean absolute error was " +
      n(r.force.mae) +
      " N per finger and " +
      n(r.wall.mae) +
      " mm of wall motion. These errors exclude incomplete transfers. The model uses a different training set from the two earlier planners.</p>" +
      (r.stress
        ? "<h3>What survives noisier measurements?</h3><p>In a separate test on " +
          r.stress.clean.model.n +
          " cartons, deliveries fell from " +
          r.stress.clean.model.delivered +
          " to " +
          r.stress.both.model.delivered +
          " with noisy joint readings and rounded motor commands. The fixed grip delivered " +
          r.stress.both.constant.delivered +
          " under the same disturbances. These are simulated perturbations.</p>"
        : "") +
      '<div class="math">Each test carton has a mass, friction coefficient and internal wall yield from three independently withheld sets of intervals. Geometry, pickup pose and side are fixed. The model is specialised to this family. Featured replays are illustrations chosen after testing.</div>',
  )
}

export function showProbes(modal, rows, broad) {
  const [a, b] = rows.map((x) => x.probe.packet.ticks)
  const diffs = Array.from({ length: 6 }, (_, i) => a.map((v, k) => b[k][i] - v[i]))
  const joints = ["Base", "Shoulder", "Elbow", "Wrist pitch", "Wrist roll", "Gripper"]
  const changed = diffs.reduce((sum, v) => sum + v.filter((x) => x).length, 0)
  const max = Math.max(1, ...diffs.map((v) => Math.max(...v.map(Math.abs))))
  const fx = (i) => 113 + (i * 640) / 279
  let graph =
    '<svg role="img" aria-label="Joint count differences on each axis over the 2.8 second log" viewBox="0 0 770 286" fill="#46637a" font-size="13">'
  diffs.forEach((v, j) => {
    const y = 25 + 42 * j
    graph +=
      '<text x="0" y="' +
      (y + 4) +
      '">' +
      joints[j] +
      '</text><path d="M113 ' +
      y +
      'h640" stroke="#bfd1df"/>'
    graph +=
      '<path d="' +
      v.map((d, i) => (i ? "L" : "M") + n(fx(i), 1) + " " + n(y - (17 * d) / max, 1)).join("") +
      '" fill="none" stroke="#1459c8" stroke-linejoin="round" stroke-width="1.7"/>'
  })
  for (let i = 0; i < 5; i++)
    graph += '<text x="' + fx(69.75 * i) + '" y="273" text-anchor="middle">' + n(0.7 * i, 1) + " s</text>"
  graph += "</svg>"
  const done = rows.every((v) => v.revealed && v.history.length)
  const commands = done
    ? rows[0].history[0].motion === rows[1].history[0].motion
      ? "Both first motor sequences matched exactly."
      : "The motor sequences differed as the probe responded to contact."
    : "Run both grips to check the original motor commands."
  modal(
    "What changed during the probe?",
    "<p>The two logs differ in <b>" +
      count(changed) +
      " of 1,680 individual readings</b>. " +
      commands +
      " Each reading is an integer count at 100 Hz, with 4,096 counts per turn. Pickup lanes are " +
      rows.map((r) => r.probe.packet.lane).join(" and ") +
      ".</p>" +
      "<figure>" +
      graph +
      "<figcaption>B minus A in encoder counts. The same vertical scale applies to all six joints, from −" +
      max +
      " to +" +
      max +
      ". The logs cover 2.80 seconds.</figcaption></figure>" +
      table(
        ["Joint", "Differences", "Largest gap"],
        diffs.map((v, i) => [
          joints[i],
          count(v.filter((x) => x).length),
          Math.max(...v.map(Math.abs)) + " counts",
        ]),
      ) +
      '<div class="buttons"><button id="downA">Download A · CSV</button><button id="downB">Download B · CSV</button></div>' +
      '<p class="minor">The files contain only the six raw columns above. Run the independent ' +
      (broad ? "Steady" : "Grip window") +
      " reader with the corresponding lane. No physics engine is required.</p>" +
      '<details><summary>Check the trial records</summary><p id="hashNote"></p><pre id="tokens"></pre></details>',
  )
  $("hashNote").textContent =
    done && rows.every((x) => x.verified)
      ? "Both revealed configurations matched the SHA-256 digests supplied with the probes. This checks consistency within the demonstration."
      : "The hidden settings can be checked after a run."
  $("tokens").textContent = rows
    .map(({ probe, history }, i) => ab[i] + "   " + probe.commitment + (done ? "\n" + history[0].reveal : ""))
    .join("\n\n")
  for (const [i, ticks] of [a, b].entries())
    $("down" + ab[i]).onclick = () => {
      const link = document.createElement("a")
      link.href = URL.createObjectURL(
        new Blob([ticks.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv" }),
      )
      link.download = broad
        ? "squeeze-" + ab[i] + "-lane-" + rows[i].probe.packet.lane + ".csv"
        : "grip-window-" + ab[i] + ".csv"
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 400)
    }
}
function chart(which, rows, points, start, end, broad) {
  const left = 55,
    right = 738,
    span = right - left
  const xs = (v) => left + ((v - start) * span) / (end - start)
  const series = rows.map(({ plan }) => lineValues(plan, which).filter(([u]) => u >= start && u <= end))
  const dots = points.map((a) =>
    a.map((v) => [v.f, which ? v.wall_mm : v.held_N]).filter((pair) => pair[1] != null),
  )
  const values = [
    ...series.flat().map((v) => v[1]),
    ...dots.flat().map((r) => (which ? Math.min(r[1], 1.6) : r[1])),
    ...(which ? [1] : []),
  ]
  const from = Math.floor((Math.min(...values) - 0.03) * 5) / 5
  const spanY = Math.max(0.4, Math.ceil((Math.max(...values) + 0.03 - from) / 0.4) * 0.4)
  const ys = (v) => 176 - ((v - from) * 150) / spanY
  let d =
    '<svg role="img" aria-label="' + yAxis[which] + '" viewBox="0 0 770 212" fill="#46637a" font-size="13">'
  for (let i = 0; i < 5; i++) {
    const v = from + (spanY * i) / 4,
      y = ys(v)
    d +=
      '<path d="M55 ' +
      y +
      'H738" stroke="#d3e2ea"/><text x="40" y="' +
      (y + 4) +
      '" text-anchor="end">' +
      n(v, 1) +
      "</text>"
  }
  for (const x of broad ? [11, 16, 22, 28, 34, 40, 44] : [17, 20, 23, 26, 29, 32])
    d += '<text x="' + xs(x) + '" y="199" text-anchor="middle">' + x + "</text>"
  if (which)
    d +=
      '<path d="M55 ' +
      ys(1) +
      'H738" stroke="#963411" stroke-width="1.5" stroke-dasharray="5 6"/><text x="732" y="' +
      (ys(1) - 6) +
      '" fill="#8a3715" text-anchor="end">Damage</text>'
  for (let k = 0; k < 2; k++) {
    const path = series[k].map(([u, v], i) => (i ? "L" : "M") + n(xs(u), 2) + " " + n(ys(v), 2)).join("")
    d +=
      '<path d="' +
      path +
      '" stroke="' +
      colors[k] +
      '" fill="none" stroke-width="2.7" ' +
      (k ? 'stroke-dasharray="8 3"' : "") +
      "/>"
    for (const [x, v] of dots[k]) {
      if (v > from + spanY)
        d +=
          '<path d="M' +
          xs(x) +
          ' 16l-5 9h10z" fill="' +
          colors[k] +
          '"><title>' +
          n(v) +
          " mm</title></path>"
      else
        d +=
          '<circle cx="' +
          xs(x) +
          '" cy="' +
          ys(v) +
          '" r="3.8" fill="' +
          colors[k] +
          '" stroke="white" stroke-width="1.3"/>'
    }
  }
  d += '<line id="guide' + which + '" x1="0" x2="0" y1="13" y2="176" stroke="#3b5565" stroke-width="1.2"/>'
  return d + "</svg>"
}

export function showCurves(modal, rows, pkg, action) {
  const fork = rows[0].probe === rows[1].probe
  const start = pkg.broad ? 11 : 17,
    end = pkg.broad ? 44 : 32
  const reveal = rows.every((v) => v.revealed && v.history.length)
  const points = rows.map((v) =>
    reveal
      ? (v.recording ? v.recording.stops : v.history).filter((r) => r.f > 0 && r.f >= start && r.f <= end)
      : [],
  )
  const desc = reveal
    ? pkg.live
      ? "Dots show the commands already tested in this session."
      : "Dots show physics at the " + pkg.grid.length + " fixed positions."
    : "Run both pickups to reveal measured points."
  const get = (k, points) =>
    "<h3>" +
    yAxis[k] +
    '</h3><div class="buttons" id="peek' +
    k +
    '"></div><figure>' +
    chart(k, rows, points, start, end, pkg.broad) +
    "<figcaption>Jaw closure in milliradians. " +
    (k
      ? "Includes failed pickups. Triangles indicate impacts above the scale."
      : "Measured dots show intact deliveries.") +
    "</figcaption></figure>"
  const actions = new Set(points.flat().map((v) => v.f))
  const report = [...actions]
    .sort((a, b) => a - b)
    .map((f) => [
      n(f, 2),
      ...points.flatMap((seq) => {
        const v = seq.find((q) => q.f === f)
        if (!v) return ["—", "—", "—"]
        const c = v.outcome === "intact" ? "good" : v.outcome === "dented" ? "bad" : "lost"
        return ['<b class="' + c + '">' + v.outcome + "</b>", n(v.held_N), n(v.wall_mm)]
      }),
    ])
  const both = report.filter((v) => v[1].includes("intact") && v[4].includes("intact")).length
  const shared = report.filter((v) => v[1] !== "—" && v[4] !== "—").length
  modal(
    "What if I close a little further?",
    "<p>" +
      (fork ? "Both panels use the same probe. Their forecasts coincide. " : "") +
      (pkg.broad
        ? "The lines show raw model forecasts over each probe’s search interval. Near zero, the model can predict small negative values. "
        : "The lines predict the force and wall movement <b>if the carton makes the trip</b>. ") +
      "Failures can fall far outside the curves. " +
      desc +
      "</p>" +
      '<div class="buttons"><label for="query">Predict at</label><input id="query" type="range" min="' +
      start +
      '" max="' +
      end +
      '" step=".01" value="' +
      (action(0) || 24) +
      '"><output id="queryValue"></output></div>' +
      get(
        0,
        points.map((p) => p.filter((q) => q.outcome === "intact")),
      ) +
      get(1, points) +
      (shared
        ? '<p class="math">Of the ' +
          shared +
          " jaw positions tried on " +
          (fork ? "this carton" : "both cartons") +
          ", <b>" +
          both +
          "</b> delivered " +
          (fork ? "it" : "both") +
          " intact. Other positions between these stops could work.</p>"
        : "") +
      (report.length
        ? "<details><summary>Inspect measured positions</summary>" +
          table(["mrad", "A outcome", "N", "mm", "B outcome", "N", "mm"], report) +
          "</details>"
        : ""),
  )
  const update = () => {
    const x = Number($("query").value)
    $("queryValue").textContent = n(x, 2) + " mrad"
    for (let k = 0; k < 2; k++) {
      $("peek" + k).innerHTML = rows
        .map(({ plan }, i) => short(i, atStop(plan, x)?.[k ? "wall" : "force"], k ? "mm" : "N"))
        .join("")
      for (const field of ["x1", "x2"])
        $("guide" + k).setAttribute(field, 55 + ((x - start) * 683) / (end - start))
    }
  }
  $("query").oninput = update
  update()
}
export function editPair(modal, rows, accept, broad) {
  const axes = broad
    ? [
        ["grams", "Mass (g)", 55, 180],
        ["mu", "Friction", 0.155, 0.85],
        ["strength", "Wall yield (N)", 0.9, 6],
      ]
    : [
        ["grams", "Mass (g)", 132, 163.5],
        ["mu", "Friction", 0.525, 0.686],
        ["strength", "Wall yield (N)", 1.24, 2.1],
      ]
  const current = rows.map((r) => JSON.parse(r.history[0].reveal).case)
  const sources = [0, 1]
  function numberInput(k, i, lo, hi) {
    return (
      '<input id="' +
      k +
      i +
      '" aria-label="Carton ' +
      ab[i] +
      " " +
      k +
      '" type="number" step="any" min="' +
      lo +
      '" max="' +
      hi +
      '" required>'
    )
  }
  modal(
    "Change one property at a time",
    "<p>Copy A to B, then change one value in B. Copying also matches the starting pose and side. Only the simulator receives these settings.</p>" +
      '<form id="materials">' +
      table(
        ["Property", "A", "B", "Allowed"],
        axes.map(([k, label, lo, hi]) => [
          label,
          numberInput(k, 0, lo, hi),
          numberInput(k, 1, lo, hi),
          lo + "–" + hi,
        ]),
      ) +
      '<div class="buttons"><button type="button" id="duplicate">Copy A to B</button><button type="button" id="restore">Reset</button><button id="submitMaterials">Probe both</button></div></form>' +
      '<p class="minor">Unchanged values keep their original precision. You can try the full local calibration domain. Custom trials are outside the test totals.</p>',
  )
  function reset() {
    for (let i = 0; i < 2; i++) {
      sources[i] = i
      for (const [k] of axes) $(k + i).value = Number(current[i][k].toFixed(7))
    }
  }
  reset()
  $("restore").onclick = reset
  $("duplicate").onclick = () => {
    sources[1] = 0
    for (const [k] of axes) $(k + 1).value = $(k + 0).value
  }
  $("materials").onsubmit = (e) => {
    e.preventDefault()
    const variants = sources.map((source, i) => {
      const properties = {}
      for (const [k] of axes) {
        const x = Number($(k + i).value)
        const v = current[source][k]
        properties[k] = x === Number(v.toFixed(7)) ? v : x
      }
      return { variant: rows[source].probe.token, properties }
    })
    $("modal").close()
    accept(variants)
  }
}
