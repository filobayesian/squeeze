import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, base) => {
  const home = remote || base
  const page = await browser.newPage({
    viewport: { width: 1366, height: 800 },
    reducedMotion: "no-preference",
  })
  page.setDefaultTimeout(75000)
  const errors = []
  page.on("pageerror", (e) => errors.push(String(e)))
  page.on("response", (x) => {
    if (x.status() >= 400) errors.push(x.url())
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.runLink = text
        },
      },
    })
  })
  const click = (name) => page.click("#" + name)
  const phase = async (name) => {
    await page.waitForSelector('#lab[data-phase="' + name + '"],#error:not([hidden])')
    if (await page.isVisible("#error")) throw Error(await page.innerText("#error"))
  }
  const state = () => page.locator(".state").allTextContents()
  const reading = () => page.locator(".force").allTextContents()
  const snap = async (label) => {
    await page.evaluate(() => document.fonts.ready)
    const widths = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])
    assert.equal(...widths)
    await page.screenshot({
      path: dir + (remote ? "public" : "local") + "-lift-" + label + ".png",
      fullPage: true,
    })
  }
  const receipt = async () => {
    await click("inspect")
    const event = page.waitForEvent("download")
    await click("export")
    const download = await event
    const run = JSON.parse(await readFile(await download.path(), "utf8"))
    await page.keyboard.press("Escape")
    return run
  }
  await page.goto(home, { waitUntil: "domcontentloaded" })
  await page.locator('.guided a[href="lift/"]').click()
  await phase("waiting")
  assert.deepEqual(await state(), ["Holding", "Holding"])
  assert.deepEqual(await reading(), ["1.90 N", "1.90 N"])
  await snap("initial")
  await click("about")
  assert.match(await page.innerText("#details"), /FACTR 2/)
  await page.keyboard.press("Escape")
  // An actual keyboard event changes the input while suspended.
  await page.locator("#grams").press("End")
  await phase("adjusting")
  await click("pause")
  await phase("paused")
  await snap("paused")
  await click("pause")
  await phase("waiting")
  assert.deepEqual(await state(), ["Dropped", "Tighter"])
  assert.equal(await page.innerText("#mass"), "180 g")
  assert(parseFloat((await reading())[1]) > 2.9)
  await snap("loaded")
  await click("mesh")
  await snap("mesh")
  await click("mesh")
  await click("wide")
  await snap("wide")
  await click("wide")
  await click("inspect")
  const history = page.locator("#scrub")
  assert.equal(await page.locator("#branches tr").count(), 3)
  await page.locator("#try").press("End")
  assert.match(await page.innerText("#angle"), /9\.0 mrad/)
  await history.press("Home")
  assert.match(await page.innerText("#moment"), /100 g/)
  await history.press("End")
  assert.match(await page.innerText("#moment"), /180 g/)
  await snap("forecast")
  await click("branch")
  await page.waitForFunction(() => document.querySelector("#branch").textContent === "Tested")
  assert.deepEqual(await page.locator("#branches th .actual").allTextContents(), [
    "Slipped",
    "Held",
    "Over 4 N",
  ])
  assert.match(await page.innerText("#branches"), /70\.29 mm/)
  assert.match(await page.innerText("#branches"), /4\.33 N/)
  await snap("measured")
  await page.keyboard.press("Escape")
  await click("fill")
  await phase("adjusting")
  await phase("waiting")
  assert.equal(await page.innerText("#mass"), "100 g")
  assert(parseFloat((await reading())[1]) < 2.2)
  await snap("unloaded")
  await click("place")
  await phase("done")
  assert.deepEqual(await state(), ["Dropped", "Delivered"])
  const log = await receipt()
  assert.equal(log.interventions.length, 1)
  assert.equal(log.interventions[0].grams, 180)
  assert.equal(log.interventions[0].trials[2].held, true)
  const changed = log.frames.find((x) => x.grams !== 100)
  const adjusted = log.frames.find((x) => x.arms[1].goal !== x.fixed)
  const lost = log.frames.find((x) => x.arms[0].lost)
  assert(changed.k < adjusted.k && adjusted.k < lost.k)
  assert.equal(log.frames.at(-1).grams, 100)
  assert(log.frames.every((x) => x.arms[1].wall < 1e-7 && !x.arms[1].lost))
  assert(log.forecasts.every((v) => v.curve.length === 25))
  console.log("Load and unload verified", changed.k, adjusted.k, lost.k, log.frames.length)
  await click("share")
  const url = await page.evaluate(() => window.runLink)
  assert(url.startsWith(home + "lift/#run="))
  assert.match(url, /180/)
  console.log("Shared changes", new URL(url).hash)
  await page.goto(url.replace("/lift/#", "/lift/?replay=1#"), { waitUntil: "domcontentloaded" })
  await phase("done")
  assert.deepEqual((await receipt()).frames, log.frames)
  await click("place")
  await phase("lifting")
  await phase("done")
  assert.deepEqual((await receipt()).frames, log.frames)
  console.log("Shared and replayed trajectories matched")
  await click("reset")
  await phase("waiting")
  assert.deepEqual(await state(), ["Holding", "Holding"])
  await page.setViewportSize({ width: 375, height: 812 })
  await snap("phone")
  await click("fill")
  await phase("adjusting")
  await click("place")
  await phase("done")
  assert.deepEqual(await state(), ["Dropped", "Delivered"])
  assert.deepEqual(await reading(), ["Peak 2.05 N", "Peak 3.67 N"])
  await snap("phone-done")
  await click("inspect")
  await click("branch")
  await page.waitForFunction(() => document.querySelector("#branch").textContent === "Tested")
  await snap("phone-tested")
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Two packages" }).click()
  await page.getByRole("link", { name: "Mid-lift" }).click()
  assert.equal(await page.locator("#experiments [aria-current=page]").innerText(), "Grip challenge")
  await page.getByRole("link", { name: "Weight only" }).click()
  await phase("waiting")
  assert.equal(await page.getAttribute("#experiments [aria-current=page]", "href"), "./")
  assert.deepEqual(errors, [])
  console.log("Navigation, forecast inspection, download, reset and mobile delivery passed.")
})
