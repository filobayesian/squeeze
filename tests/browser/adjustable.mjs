// Exercise a local or hosted pair of simulated packages, including the
// counterfactual on a changed surface and a safe exit for each refused side.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, base) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
  page.setDefaultTimeout(45000)
  const errors = []
  page.on("pageerror", (err) => errors.push(err.message))
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()])
  })
  // Never touch the system clipboard during a test.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (t) => {
          window.copied = t
        },
      },
    }),
  )
  const home = (remote || base) + "parcels/"
  async function open(url = home) {
    await page.goto(url, { waitUntil: "domcontentloaded" })
    await page.waitForSelector("#load.ready,#error:not([hidden])")
    if (await page.isVisible("#error")) throw Error(await page.innerText("#error"))
  }
  async function snap(tag) {
    await page.evaluate(() => document.fonts.ready)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), tag)
    await page.screenshot({
      path: dir + (remote ? "hosted" : "local") + "-pair-" + tag + ".png",
      fullPage: true,
    })
  }
  const visible = (id) => page.isVisible("#" + id)
  const click = (id) => page.click("#" + id)
  const fill = (id, v) => page.locator("#" + id).fill(String(v))
  const results = () => page.locator(".stage strong").allTextContents()
  const details = () => page.locator(".stage .detail").allTextContents()
  const sliders = () =>
    page.locator("#options input[type=range]").evaluateAll((nodes) => nodes.map((el) => el.valueAsNumber))
  async function waitFor(message) {
    await page.waitForFunction((t) => {
      const b = document.querySelector("#action")
      return (
        !document.querySelector("#error").hidden ||
        (!document.querySelector("#show").hidden && !b.hidden && !b.disabled && b.textContent.includes(t))
      )
    }, message)
    if (await visible("error")) throw Error(await page.innerText("#error"))
  }
  async function advance(id, message) {
    await click(id)
    await waitFor(message)
  }
  async function step(id) {
    await click(id)
    await page.waitForFunction(
      (id) =>
        document.querySelector("#" + id).getAttribute("aria-current") === "step" &&
        !document.querySelector("#" + id).disabled,
      id,
    )
  }
  async function report() {
    const d = page.waitForEvent("download")
    await click("download")
    const file = await d
    assert.equal(file.suggestedFilename(), "squeeze-packages.json")
    const payload = JSON.parse(await readFile(await file.path(), "utf8"))
    await file.delete()
    for (const obj of payload.packages) {
      assert.deepEqual(Object.keys(obj.packet).sort(), ["lane", "ticks"])
      assert.equal(obj.packet.ticks.length, 280)
      assert.equal(obj.plan.response.length, 141)
    }
    return payload.packages
  }
  await open()
  const film = [150, 0.6, 1.8, 75, 0.3, 4.5]
  assert.deepEqual(await sliders(), film)
  // Check all six fields, both directions, valid extrema, keyboard, and sharing.
  const edited = [55, 0.155, 6, 180, 0.85, 0.9]
  const ids = ["carton-grams", "carton-mu", "carton-strength", "parcel-grams", "parcel-mu", "parcel-strength"]
  for (const [i, id] of ids.entries()) {
    await fill(id + (i % 2 ? "-value" : ""), edited[i])
    await page.keyboard.press("Tab")
    assert.deepEqual(await sliders(), [...edited.slice(0, i + 1), ...film.slice(i + 1)])
    assert.equal(Number(await page.inputValue("#" + id + "-value")), edited[i])
  }
  await click("share")
  const link = await page.evaluate(() => window.copied)
  assert.equal(link, home + "?carton=55,0.155,6&parcel=180,0.85,0.9")
  await open(link)
  assert.deepEqual(await sliders(), edited)
  await click("resetPair")
  assert.equal(page.url(), home)
  assert.deepEqual(await sliders(), film)
  await page.locator("#carton-strength").press("ArrowRight")
  assert.equal(await page.inputValue("#carton-strength-value"), "1.7")
  await fill("carton-grams-value", 181)
  await click("skip")
  assert(await visible("choose"))
  assert(!(await page.locator("#carton-grams-value").evaluate((x) => x.checkValidity())))
  await click("resetPair")
  await click("match")
  assert.deepEqual(await sliders(), [150, 0.6, 1.8, 75, 0.6, 4.5])
  await snap("match")
  await advance("guessRed", "Run both pickups")
  assert.deepEqual(await results(), ["Firmer grip", "Gentler grip"])
  assert.deepEqual(await details(), ["1.30 N predicted", "1.01 N predicted"])
  assert.match(await page.innerText("#subtitle"), /called it/)
  await page.locator("#reasoning summary").click()
  const graph = page.locator("#charts .blue")
  const before = await graph.locator("output").innerText()
  await graph.locator("svg").click({ position: { x: 18, y: 30 } })
  assert.notEqual(await graph.locator("output").innerText(), before)
  assert.deepEqual(await details(), ["1.30 N predicted", "1.01 N predicted"])
  await snap("forecast")
  const equal = await report()
  assert(!equal[1].pickup)
  assert.deepEqual(equal[1].encoder_timing_seconds, { start: 3.97, period: 0.01 })
  await fill("time", 0.48)
  assert.match(await page.innerText("#signal"), /Joint samples collected [1-9][0-9]+ \/ 280/)
  await fill("time", 0.91)
  assert.match(await page.innerText("#signal"), /141 grips/)
  await fill("time", 1)
  await page.locator("#reasoning summary").click()
  await advance("action", "Swap the grips")
  assert.deepEqual(await results(), ["Intact", "Intact"])
  assert(!(await visible("prior")))
  assert.deepEqual(await details(), ["1.31 N measured", "0.87 N measured"])
  await click("startOver")
  await fill("parcel-mu", 0.3)
  await advance("skip", "Run both pickups")
  assert.deepEqual(await results(), ["Gentler grip", "Firmer grip"])
  assert.match(await page.locator(".stage .reading").last().innerText(), /was 1.01 N/)
  await advance("action", "Swap the grips")
  assert.deepEqual(await results(), ["Intact", "Intact"])
  assert.deepEqual(await details(), ["1.31 N measured", "1.85 N measured"])
  await step("prior")
  assert.deepEqual(await results(), ["New · Intact", "Old · Slipped"])
  assert(!(await visible("fork")))
  await snap("same-parcel")
  await page.locator("#reasoning summary").click()
  const latest = await report()
  assert.deepEqual(latest[0].packet, equal[0].packet)
  assert.deepEqual(latest[0].plan, equal[0].plan)
  const parcel = latest[1],
    replay = parcel.previous_grip_on_new_package
  assert.notDeepEqual(parcel.packet, equal[1].packet)
  assert.equal(replay.command_mrad, equal[1].command_mrad)
  assert.equal(replay.outcome, "slipped")
  assert.equal(parcel.pickup.outcome, "intact")
  console.log(
    "New and earlier commands",
    parcel.pickup.command_mrad,
    replay.command_mrad,
    "unsupported mm",
    replay.unsupported_height_mm,
  )
  await advance("toChosen", "Swap the grips")
  await click("startOver")
  await page.setViewportSize({ width: 375, height: 760 })
  await fill("carton-grams-value", 100)
  await fill("parcel-strength-value", 1.6)
  await advance("skip", "Run both pickups")
  await advance("action", "Swap the grips")
  await step("prior")
  assert(await visible("fork"))
  await click("compareRed")
  assert.deepEqual(await results(), ["New · Intact", "Old · Intact"])
  await click("compareBlue")
  assert.deepEqual(await results(), ["New · Intact", "Old · Slipped"])
  await snap("changed-wall")
  await advance("toChosen", "Swap the grips")
  await advance("action", "Compare the grips")
  await step("toCompare")
  await click("compareRed")
  await click("compareBlue")
  await click("startOver")

  await click("resetPair")
  await fill("carton-strength", 0.9)
  await advance("skip", "Run one pickup")
  assert.deepEqual(await results(), ["No grip selected", "Grip selected"])
  await step("toChosen")
  assert.deepEqual(await results(), ["No grip selected", "Intact"])
  await snap("only-parcel")
  await advance("toCustom", "Test my grip")
  await fill("jaw", 30.5)
  await click("action")
  await page.waitForFunction(() => document.querySelector("#subtitle").textContent.includes("30.50 mrad"))
  await step("toChosen")
  await click("startOver")
  await fill("parcel-strength", 0.9)
  await advance("skip", "Edit packages")
  assert.deepEqual(await results(), ["No grip selected", "No grip selected"])
  await click("action")
  assert(await visible("choose"))
  await fill("carton-grams", 55)
  await fill("carton-mu", 0.85)
  await fill("carton-strength", 6)
  await advance("skip", "Edit packages")
  assert.deepEqual(await results(), ["Pickup blocked", "No grip selected"])
  await snap("blocked")
  await click("action")
  await click("resetPair")
  await advance("skip", "Run both pickups")
  assert.deepEqual(await results(), ["Gentler grip", "Firmer grip"])
  await open(home + "?carton=bad,0.6,1.8")
  assert.deepEqual(await sliders(), film)
  assert.match(await page.innerText("#load"), /invalid settings/)
  assert.deepEqual(errors, [])
  console.log(
    "Six independent inputs, re-probing, charts, previous commands, partial pickups, vetoes and JSON passed",
  )
  await page.close()
})
