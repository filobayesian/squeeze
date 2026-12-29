// The page must be usable as a single downloaded file without a server.
import { readFile } from "node:fs/promises"
import assert from "node:assert/strict"
import { begin, dir } from "./server.mjs"
const hosted = process.argv[2]
const start = hosted ? hosted + "signal.html" : new URL("../../docs/signal.html", import.meta.url).href
const tag = (hosted ? "hosted" : "local") + "-signal-"
const source = JSON.parse(
  await readFile(new URL("../../benchmark/results/motor_substitutions.json", import.meta.url), "utf8"),
)
const cases = [source.demo, ...source.results]
const expected = JSON.parse(
  await readFile(new URL("../../benchmark/results/motor_log.json", import.meta.url), "utf8"),
)
await begin(async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  const errors = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("request", (r) => {
    if (r.url() !== start && /^(https?:|file:)/.test(r.url())) errors.push(r.url())
  })
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  if (!hosted) await page.context().setOffline(true)
  await page.goto(start)
  await page.waitForSelector("#experiment, #load:has-text('could not')")
  assert.deepEqual(errors, [])
  assert(await page.locator("#experiment").isVisible())
  assert.equal(await page.locator("option").count(), 41)
  const by = (id) => page.locator("#" + id)
  const change = async (mode) => {
    await page.locator('button[data-channel="' + mode + '"]').click()
    await page.waitForSelector('html[data-channel="' + mode + '"]')
  }
  const shot = async (label) => {
    await page.waitForTimeout(330)
    // The terminals extend out of their columns to connect to the wires. Check every text container separately.
    await page.screenshot({ path: dir + tag + label + ".png", fullPage: true })
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "body,main,.board,.label,.trace-head,.output-head,button,.scores,.requested",
          ),
        ]
          .filter((el) => el.offsetWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.outerHTML.slice(0, 100)),
      ),
      [],
    )
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const check = async (i, a, b) => {
    const values = await page
      .locator(".decision")
      .evaluateAll((nodes) => nodes.map((el) => [+el.dataset.score, +el.dataset.request, el.dataset.event]))
    for (const [j, key] of [a, b].entries()) {
      const x = cases[i][key]
      assert(Math.abs(values[j][0] - x.score) < 1e-10)
      assert.equal(values[j][1], x.next_N)
      assert.equal(values[j][2], x.alert ? "yes" : "no")
    }
  }
  await check(0, "original", "steady")
  assert.equal(await page.locator("#chart0 .change").count(), 17)
  assert.equal(await page.locator("#chart1 .change").count(), 17)
  await shot("recorded")
  await change("gripper")
  await check(0, "replace_gripper", "give_gripper")
  await shot("swap")
  await page.locator("summary").first().click()
  const download = async () => {
    const [f] = await Promise.all([page.waitForEvent("download"), by("save").click()])
    return JSON.parse(await readFile(await f.path(), "utf8"))
  }
  const mixed = await download()
  await change("original")
  const original = await download()
  assert.deepEqual(original.A, expected.readings.slice(0, cases[0].motor_packets))
  for (const [i, row] of original.A.entries()) {
    const b = original.B[i]
    assert.equal(row.position[5], b.position[5])
    assert.deepEqual(row.target, b.target)
    assert.deepEqual(mixed.A[i], { ...row, current: [row.current[0], b.current[1]] })
    assert.deepEqual(mixed.B[i], { ...b, current: [b.current[0], row.current[1]] })
  }
  await page.locator("summary").first().click()
  for (const width of [768, 390, 350, 320]) {
    await page.setViewportSize({ width, height: 820 })
    await change(width === 350 || width === 768 ? "elbow" : "gripper")
    await shot(width)
  }
  console.log("Matched original clip, sensor substitutions and 5 layouts.")
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 1150, height: 940 })
  for (let i = 0; i < cases.length; i++) {
    if (i > 0) await by("pair").selectOption(String(i))
    else await change("original")
    await check(i, "original", "steady")
    await change("gripper")
    await check(i, "replace_gripper", "give_gripper")
    if (i === 6 || i === 19) await shot("pair-" + i)
    await change("elbow")
    await check(i, "replace_elbow", "give_elbow")
  }
  console.log("All 246 model replays matched the collector.")
  await page.locator("summary").last().click()
  await by("repeat").click()
  await page.waitForSelector("#repeat:enabled", { timeout: 90000 })
  const stats = await by("stats").innerText()
  assert.deepEqual(stats.match(/\d+/g), ["34", "0", "34", "33", "0"])
  console.log(stats)
  await by("exception").click()
  assert.equal(await by("pair").inputValue(), "6")
  await check(6, "replace_gripper", "give_gripper")
  assert.equal(await by("story").innerText(), "Neither score clears the threshold.")
  assert.deepEqual(errors, [])
  console.log("No extra requests or browser errors.")
})
