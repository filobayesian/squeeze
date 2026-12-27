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
  await page.goto(home + "?demo=fragility")
  await ready("prior")
  const labels = () => page.locator(".compression .scaleText span:first-child").allTextContents()
  const names = ["Old · Crushed", "New · Intact"]
  assert.deepEqual(await name(), names)
  assert.deepEqual(await at(), ["White pad", "Green pad"])
  assert.deepEqual(await labels(), ["12.0 mm tall", "50.9 mm tall"])
  assert.equal(await page.inputValue("#vary"), "1.8")
  assert.equal(await page.innerText("#cut"), "Replay crush")
  await snap("press")
  await page.locator("#time").fill("0.06")
  await snap("press-approach")
  await page.locator("#time").fill("0.28")
  await snap("press-buckles")
  const mid = await labels()
  assert(parseFloat(mid[0]) > 25 && parseFloat(mid[0]) < 50 && parseFloat(mid[1]) >= 50)
  await click("layers")
  assert(await page.isVisible("#physicsLegend"))
  assert.deepEqual(await labels(), mid)
  await snap("press-physical")
  await page.locator("#time").fill("0.46")
  await snap("press-bottom")
  await click("layers")
  assert(!(await page.isVisible("#physicsLegend")))
  assert.deepEqual(await at(), ["White pad", "White pad"])
  assert.deepEqual(await labels(), ["12.0 mm tall", "51.0 mm tall"])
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
  const data = await getRun()
  const [a, b] = data.packages
  assert.equal(data.experiment.policy, "sleeve")
  assert.equal(data.sleeve.initial_height_mm, 51)
  assert.deepEqual(a.packet.ticks[0], b.packet.ticks[0])
  assert.notDeepEqual(a.packet.ticks, b.packet.ticks)
  assert.equal(a.command_mrad, 24.4)
  assert.equal(b.command_mrad, 19)
  assert.equal(b.plan.response.length, 311)
  const old = b.previous_grip_on_new_package
  assert.equal(old.command_mrad, a.command_mrad)
  assert(old.source_at_limit && old.both_at_limit && old.squeezed_on_white && old.at_source)
  assert(!old.contact_spike)
  assert(b.pickup.on_green && b.pickup.continuous_hold && b.pickup.released)
  assert.equal(old.trace.samples.length, 7005)
  assert.equal(b.test_trace.samples.length, 4225)
  const samples = old.trace.samples
  for (const [wall, l, u, h] of samples) assert(Math.abs(51 - l - u - h) < 0.0002 && wall < 3.51)
  assert.equal(samples[Math.round(old.wall_limit_s / 0.002) - 1][5], 7)
  assert(samples.at(-1)[3] < 12.1 && samples.at(-1)[1] > 19 && samples.at(-1)[2] > 19)
  console.log("Cutaway and timeline", old.final_height_mm, b.pickup.final_height_mm)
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
  assert.equal(await page.inputValue("#jaw"), "24.4")
  await click("action")
  await ready("custom")
  assert.deepEqual(await name(), ["Robot · Intact", "Yours · Crushed"])
  await snap("press-mine-result")
  await page.locator("#jaw").fill("19.00")
  await click("action")
  await ready("custom")
  assert.deepEqual(await name(), ["Robot · Intact", "Yours · Intact"])
  assert.deepEqual(await at(), ["Green pad", "Green pad"])
  await click("info")
  assert(await page.isVisible("#foldingMethod"))
  assert(!(await page.isVisible("#standardMethod")))
  await snap("press-method")
  await page.keyboard.press("Escape")
  for (const [value, step] of [
    ["0.9", "probe"],
    ["1.6", "probe"],
    ["4.5", "probe"],
    ["2.5", "probe"],
    ["1.9", "prior"],
  ]) {
    await page.locator("#vary").fill(value)
    await click("applyChange")
    await ready(step)
    assert.equal(new URL(page.url()).searchParams.get("strength"), value)
    await snap("changed-" + value)
    console.log("strength", value, await name())
    if (value === "0.9" || value === "1.6") {
      assert(await page.isDisabled("#toCustom"))
      assert(await page.isDisabled("#prior"))
      assert.equal((await name())[1], value === "0.9" ? "Crushed in test" : "No grip selected")
    }
    if (value === "2.5") {
      await click("toChosen")
      await ready("chosen")
      assert.deepEqual(await name(), ["Intact", "Crushed"])
      await snap("press-miss")
    }
  }
  await click("restoreGuide")
  await ready("prior")
  assert.equal(page.url(), home + "?demo=fragility")
  assert.deepEqual(await name(), names)
  assert.deepEqual(errors, [])
  console.log("Test lifts, chosen grips, comparison, manual commands and slider passed.")
})
