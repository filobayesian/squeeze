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
  async function verify(kind) {
    await ready("prior")
    assert.equal(
      await page.getAttribute("#" + (kind === "dent" ? "fragility" : kind), "aria-current"),
      "page",
    )
    const walls = kind === "dent"
    const [failure, place] = walls ? ["Dented", "Green pad"] : ["Slipped", "White pad"]
    assert.deepEqual(await name(), ["Old · " + failure, "New · Intact"])
    assert.deepEqual(await at(), [place, "Green pad"])
    assert.equal(
      await page
        .locator(".assignment")
        .first()
        .innerText()
        .then((s) => s.includes("Old grip")),
      true,
    )
    assert.equal(
      await page
        .locator(".assignment")
        .last()
        .innerText()
        .then((s) => s.includes("New grip")),
      true,
    )
    assert.equal(await page.locator("#cut").innerText(), "Key moment")
    await snap(kind)
    await click("cut")
    assert.equal(await page.locator("#cut").innerText(), "Full pickup")
    await page.locator("#time").fill(walls ? "0.42" : "0.32")
    if (walls) assert.equal(await page.locator('.compression[data-dented="true"]').count(), 0)
    else assert.deepEqual(await at(), ["Free fall", "In grip"])
    await page.locator("#time").fill(walls ? "0.68" : "0.82")
    if (walls) assert.equal(await page.locator('.compression[data-dented="true"]').count(), 1)
    await snap(kind + "-event")
    await page.locator("#time").fill("1")
    assert.deepEqual(await name(), ["Old · " + failure, "New · Intact"])
    await click("cut")
    assert.equal(await page.locator("#ranges .bandRow").count(), 2)
    assert.equal(await page.locator("#ranges .earlier").count(), 1)
    if (walls) assert.match(await page.locator("#ranges p").textContent(), /above the new range/)
    const data = await getRun()
    const [original, current] = data.packages
    const field = walls ? "strength" : "mu"
    assert.equal(data.experiment.changed, field)
    assert.equal(data.experiment.policy, walls ? "jawHigh" : "steady")
    assert.deepEqual(
      ["grams", "mu", "strength", "name"].filter((k) => original[k] !== current[k]),
      [field],
    )
    for (const trial of [original, current]) {
      assert.deepEqual(Object.keys(trial.packet).sort(), ["lane", "ticks"])
      assert.equal(trial.packet.ticks.length, 280)
      assert.equal(trial.pickup.outcome, "intact")
      assert.equal(trial.pickup.command_mrad, trial.command_mrad)
    }
    const old = current.previous_grip_on_new_package
    assert.equal(old.command_mrad, original.command_mrad)
    assert.equal(old.outcome, failure.toLowerCase())
    if (walls) {
      assert(old.finger_at_limit && old.dock_at_limit)
      assert(old.wall_mm > 1 && current.pickup.wall_mm < 1 && original.pickup.wall_mm < 0.25)
      assert(original.command_mrad > current.command_mrad)
    } else {
      assert(old.unsupported_height_mm > 25)
      assert(original.command_mrad < current.command_mrad)
    }
    await click("toProbe")
    await ready("probe")
    assert.deepEqual(await name(), ["Original grip", "New grip"])
    await click("toChosen")
    await ready("chosen")
    assert.deepEqual(await name(), ["Intact", "Intact"])
    await click("prior")
    await ready("prior")
    assert.deepEqual(await name(), ["Old · " + failure, "New · Intact"])
    console.log(
      "Verified",
      kind,
      old.outcome,
      old.command_mrad,
      current.command_mrad,
      old.wall_mm,
      current.pickup.wall_mm,
    )
  }
  await page.goto(home + "?demo=dent")
  await verify("dent")
  await page.setViewportSize({ width: 390, height: 844 })
  await snap("phone-wall")
  await page.locator("#vary").fill("4.5")
  assert.equal(await page.innerText("#applyChange"), "Test change")
  await click("applyChange")
  await ready("probe")
  assert(await page.isDisabled("#prior"))
  const equal = await getRun()
  assert.deepEqual(equal.packages[0].packet, equal.packages[1].packet)
  assert.equal(equal.packages[0].command_mrad, equal.packages[1].command_mrad)
  assert.equal(new URL(page.url()).searchParams.get("strength"), "4.5")
  await page.reload()
  await ready("probe")
  assert.equal(await page.inputValue("#vary"), "4.5")
  await page.locator("#vary").fill("0.9")
  await click("applyChange")
  await ready("probe")
  assert(await page.isDisabled("#prior"))
  const stopped = await getRun()
  assert.equal(stopped.packages[1].command_mrad, null)
  assert(!stopped.packages[1].previous_grip_on_new_package)
  await snap("declined")
  await click("restoreGuide")
  await ready("prior")
  assert.equal(page.url(), home + "?demo=dent")
  await click("friction")
  await verify("friction")
  // The target pad can support the package even when the delivery fails.
  // At this setting an old command actually does better than a new one.
  await page.locator("#vary").fill("0.555")
  await click("applyChange")
  await ready("prior")
  assert.deepEqual(await at(), ["Green pad", "Green pad"])
  assert.deepEqual(await name(), ["Old · Intact", "New · Tipped"])
  assert.match(await page.locator(".reading").last().innerText(), /tilt · 10° limit/)
  assert.match(await page.innerText("#explain"), /Both reach green/)
  assert.match(await page.innerText("#headline"), /new grip.*tipped/)
  const tipped = (await getRun()).packages[1]
  assert(tipped.pickup.final_tilt_deg > 85)
  assert(tipped.previous_grip_on_new_package.final_tilt_deg < 10)
  assert.equal(tipped.pickup.outcome, "off target")
  await snap("tipped")
  await click("restoreGuide")
  await ready("prior")
  assert.deepEqual(await name(), ["Old · Slipped", "New · Intact"])
  await page.setViewportSize({ width: 320, height: 680 })
  await snap("small")
  await click("both")
  await ready("question")
  // Start directly at a chapter and jump between cached pickups without
  // retracing the entire sequence. Changing package must reset the preview.
  await click("toCompare")
  await ready("compare")
  await click("compareBlue")
  assert.deepEqual(await at(), ["Green pad", "White pad"])
  await click("toCustom")
  await ready("custom")
  await click("compareRed")
  assert.deepEqual(await page.locator(".recipe span").allTextContents(), ["Apple carton", "Apple carton"])
  assert(await page.isVisible("#custom"))
  assert(await page.isHidden("#playback"))
  await page.locator("#jaw").fill("29.25")
  await click("action")
  await ready("custom")
  assert.deepEqual(await name(), ["Robot · Intact", "Yours · Dented"])
  await snap("my-grip")
  await click("toProbe")
  await ready("probe")
  await click("toSwap")
  await ready("swap")
  assert.deepEqual(await name(), ["Dented", "Slipped"])
  assert.deepEqual(await at(), ["Green pad", "White pad"])
  await click("toChosen")
  await ready("chosen")
  assert.deepEqual(await name(), ["Intact", "Intact"])
  await click("startOver")
  await ready("question")
  // A custom pair where the borrowed command succeeds after the robot drops
  // the carton. Result captions have to follow the contacts, even in reverse.
  await page.goto(home + "?carton=95,0.25,4.5&parcel=75,0.3,4.5")
  await ready("question")
  await click("toCompare")
  await ready("compare")
  await click("compareRed")
  assert.deepEqual(await name(), ["Robot · Slipped", "Swap · Intact"])
  assert.match(await page.innerText("#headline"), /borrowed grip/)
  assert.match(await page.innerText("#subtitle"), /robot’s grip loses contact/)
  await snap("reverse")
  await page.goto(home + "?carton=95,0.30,1.9&parcel=75,0.3,4.5")
  await ready("question")
  await click("toCompare")
  await ready("compare")
  await click("compareRed")
  assert.match(await page.locator(".reading").first().innerText(), /Unstable contact/)
  assert(await page.isHidden("#cut"))
  assert.deepEqual(errors, [])
  await page.close()
})
