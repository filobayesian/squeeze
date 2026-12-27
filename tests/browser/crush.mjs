// Use the public links, live worker, WebGL view and downloaded evidence.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, base) => {
  const home = (remote || base) + "parcels/"
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1370, height: 900 }, reducedMotion: "reduce" })
  page.on("pageerror", (e) => errors.push(e.message))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text())
  })
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url())
  })
  page.setDefaultTimeout(75000)
  const click = (id) => page.click("#" + id)
  const name = () => page.locator(".stage strong").allTextContents()
  const at = () => page.locator(".location").allTextContents()
  async function ready(step) {
    await page.waitForFunction((step) => {
      const err = document.querySelector("#error")
      if (!err) return false
      if (!err.hidden) return true
      const current = document.querySelector("#chapters [aria-current=step]")
      return (
        current?.dataset.step === step && !current.disabled && !document.querySelector("#chapters").hidden
      )
    }, step)
    if (await page.isVisible("#error")) throw Error(await page.innerText("#error"))
  }
  async function snap(tag) {
    await page.evaluate(() => document.fonts.ready)
    const dimensions = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])
    assert.equal(...dimensions)
    assert.equal(await page.locator("#chapters [aria-current=step]").count(), 1)
    assert.equal(await page.locator("#experiments [aria-current=page]").count(), 1)
    await page.screenshot({
      path: dir + (remote ? "hosted" : "local") + "-guide-" + tag + ".png",
      fullPage: true,
    })
  }
  async function getRun() {
    await page.locator("summary").click()
    const promise = page.waitForEvent("download")
    await click("download")
    const file = await promise
    const data = JSON.parse(await readFile(await file.path(), "utf8"))
    await file.delete()
    await page.locator("summary").click()
    return data
  }
  const start = Date.now()
  await page.goto(home + "?demo=fragility")
  await ready("prior")
  const labels = () => page.locator(".compression .scaleText span:first-child").allTextContents()
  console.log("First comparison", (Date.now() - start) / 1000, "seconds")
  const widths = () => page.locator(".stage .detail").allTextContents()
  const names = ["Crushed", "Intact"]
  assert.deepEqual(await name(), names)
  assert.deepEqual(await at(), ["White pad", "Green pad"])
  assert.deepEqual(await labels(), ["2.93 N peak", "2.15 N peak"])
  assert.deepEqual(await widths(), ["22 → 9.2 mm", "22 → 22.0 mm"])
  assert.equal(await page.inputValue("#vary"), "2.4")
  assert.equal(await page.innerText("#cut"), "Replay crush")
  await snap("press")
  await page.locator("#time").fill("0.06")
  await snap("press-approach")
  await page.locator("#time").fill("0.28")
  assert.equal((await labels())[0], ">2.40 N now")
  await page.locator("#time").fill("0.36")
  await snap("press-buckles")
  const mid = await labels()
  assert(parseFloat(mid[0]) > 2.4 && parseFloat(mid[1]) < 2.4)
  assert.deepEqual(await name(), ["Over limit", "In contact"])
  await click("layers")
  assert(await page.isVisible("#physicsLegend"))
  assert.deepEqual(await labels(), mid)
  await snap("press-physical")
  await page.locator("#time").fill("0.396")
  await snap("press-bottom")
  await click("layers")
  assert(!(await page.isVisible("#physicsLegend")))
  assert.deepEqual(await at(), ["White pad", "White pad"])
  assert.deepEqual(await name(), ["Crushed", "In contact"])
  await snap("press-crush")
  await page.locator("#time").fill("0.707")
  assert.deepEqual(await at(), ["White pad", "In grip"])
  await snap("press-cross")
  await page.locator("#time").fill("1")
  await click("cut")
  assert.equal(await page.innerText("#cut"), "Full pickup")
  assert.deepEqual(await at(), ["White pad", "White pad"])
  await snap("press-replay")
  await click("cut")
  assert.deepEqual(await name(), names)
  await click("camera")
  await snap("press-arm")
  await click("camera")
  assert.equal(await page.locator("#ranges .bandRow").count(), 2)
  assert.match(await page.locator("#ranges p").textContent(), /above the new range/)
  await click("early")
  await ready("early")
  assert.deepEqual(await name(), ["Crushed", "Dented"])
  assert.deepEqual(await widths(), ["22 → 9.2 mm", "22 → 17.0 mm"])
  assert.equal(new URL(page.url()).hash, "#release")
  await snap("press-release-end")
  await page.locator("#time").fill("0.35")
  assert.deepEqual(await name(), ["Over limit", "Released"])
  assert(parseFloat((await labels())[1]) === 0)
  await snap("press-release")
  const data = await getRun()
  const [a, b] = data.packages
  assert.equal(data.experiment.policy, "sleeve")
  assert.equal(data.sleeve.nominal_width_mm, 22)
  assert.equal(data.sleeve.nodes, 12)
  assert.notDeepEqual(a.packet.ticks, b.packet.ticks)
  assert.deepEqual([a.torque_mNm, b.torque_mNm], [289, 157])
  assert.equal(a.pickup.outcome, "intact")
  const old = b.previous_grip_on_new_package
  assert.equal(old.torque_mNm, a.torque_mNm)
  assert(old.source_at_crush && old.both_at_crush && old.squeezed_on_white && old.at_source)
  assert(!old.contact_spike)
  assert(b.pickup.on_green && b.pickup.continuous_hold && b.pickup.released)
  assert.equal(old.trace.samples.length, 16510)
  assert.equal(b.test_trace.samples.length, 8450)
  const samples = old.trace.samples
  const stop = Math.round(b.open_early.opened_s / old.trace.period_s)
  assert.deepEqual(b.open_early.trace.samples.slice(0, stop), samples.slice(0, stop))
  let count = 0
  for (const [k, [left, right, pinch, torque, width, set, flags]] of samples.entries()) {
    assert.equal(pinch, Math.min(left, right))
    if (k > 0 && set > samples[k - 1][5] + 0.000001) {
      count++
      assert(pinch > 2.4 && (flags & 7) === 7)
    }
  }
  assert(count > 1500)
  assert(samples.at(-1)[4] < 9.3 && samples.at(-1)[2] === 0)
  console.log(
    "Measured final widths",
    old.final_width_mm,
    b.open_early.final_width_mm,
    b.pickup.final_width_mm,
  )
  await click("toProbe")
  await ready("probe")
  await snap("press-probes")
  await click("toChosen")
  await ready("chosen")
  assert.deepEqual(await name(), ["Intact", "Intact"])
  await snap("press-pickups")
  await click("prior")
  await ready("prior")
  for (const width of [1024, 751, 520, 476, 390, 320]) {
    await page.setViewportSize({ width, height: width > 600 ? 768 : 844 })
    await snap("press-" + width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await click("layers")
  await snap("press-phone-physical")
  await click("layers")
  await click("toCustom")
  await ready("custom")
  await snap("press-mine")
  assert.equal(await page.inputValue("#jaw"), "289")
  await click("action")
  await ready("custom")
  assert.deepEqual(await name(), ["Intact", "Crushed"])
  await snap("press-mine-result")
  await page.locator("#jaw").fill("157")
  await click("action")
  await ready("custom")
  assert.deepEqual(await name(), ["Intact", "Intact"])
  assert.deepEqual(await at(), ["Green pad", "Green pad"])
  await click("info")
  assert(await page.isVisible("#foldingMethod"))
  assert(!(await page.isVisible("#standardMethod")))
  await snap("press-method")
  await page.keyboard.press("Escape")
  for (const [value, step] of [
    ["0.9", "probe"],
    ["2.3", "probe"],
    ["6.0", "probe"],
    ["2.5", "prior"],
    ["4.2", "prior"],
  ]) {
    await page.locator("#vary").fill(value)
    await click("applyChange")
    await ready(step)
    assert.equal(Number(new URL(page.url()).searchParams.get("strength")), Number(value))
    await snap("changed-" + value)
    console.log("strength", value, await name())
    if (Number(value) <= 2.3) {
      assert(await page.isDisabled("#toCustom"))
      assert(await page.isDisabled("#prior"))
      assert.equal((await name())[1], "No grip selected")
      assert(await page.isEnabled("#early"))
      if (value === "0.9") {
        await click("early")
        await ready("early")
        assert.equal((await name())[0], "Crushed")
        await snap("weak-release")
      }
    }
    if (value === "2.5") {
      await click("toChosen")
      await ready("chosen")
      assert.deepEqual(await name(), ["Intact", "Intact"])
    }
  }
  await click("restoreGuide")
  await ready("prior")
  assert.equal(page.url(), home + "?demo=fragility")
  assert.deepEqual(await name(), names)
  await page.goto(home + "?demo=fragility&strength=2.4#release")
  await ready("early")
  assert.deepEqual(await widths(), ["22 → 9.2 mm", "22 → 17.0 mm"])
  await click("prior")
  await ready("prior")
  assert.deepEqual(await name(), names)
  assert.equal(new URL(page.url()).hash, "")
  assert.deepEqual(errors, [])
  console.log("Test lifts, chosen grips, comparison, manual commands and slider passed.")
})
