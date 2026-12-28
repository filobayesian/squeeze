// Real browser checks. Run against the local docs/ tree or provide a deployed root URL.
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, base) => {
  const home = remote || base
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
  const errors = []
  p.setDefaultTimeout(105000)
  p.on("pageerror", (e) => errors.push(String(e)))
  p.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.status() + " " + response.url())
  })
  await p.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (url) => {
          window.runLink = url
        },
      },
    })
  })
  const by = (id) => p.locator("#" + id)
  const get = (id) => by(id).innerText()
  const click = (id) => by(id).click()
  const key = (button) => p.keyboard.press(button)
  async function phase(name) {
    await p.waitForSelector('#lab[data-phase="' + name + '"], #error:not([hidden])')
    if (await by("error").isVisible()) throw Error(await get("error"))
  }
  const tick = (n) => p.waitForFunction((n) => Number(document.getElementById("lab").dataset.tick) >= n, n)
  const states = () => p.locator(".state").allTextContents()
  const label = (remote ? "hosted" : "local") + "-adapt-"
  async function snap(tag) {
    await p.evaluate(() => document.fonts.ready)
    const result = await p.evaluate(() => {
      const view = document.querySelector(".scene").getBoundingClientRect()
      const chart = document.querySelector("#chart").getBoundingClientRect()
      return [
        document.documentElement.scrollWidth <= innerWidth,
        chart.width > 85 && chart.height >= 80,
        view.width > 90 && view.height >= 135,
        [...document.querySelectorAll(".grip,.arm,.parameter,.stage,.intro")].every(
          (e) => e.scrollWidth <= e.clientWidth + 1,
        ),
      ]
    })
    assert.deepEqual(result, [true, true, true, true], tag)
    await p.screenshot({ path: dir + label + tag + ".png", fullPage: true })
  }
  async function exportData() {
    const save = p.waitForEvent("download")
    await click("download")
    const data = JSON.parse(await readFile(await (await save).path(), "utf8"))
    assert(data.trace.length > 0)
    assert(data.estimates.length > 0)
    assert.equal(data.estimates[0].curve.length, 27)
    return data
  }
  await p.goto(home, { waitUntil: "domcontentloaded" })
  await p.locator('.actions a[href="adapt/"]').first().click()
  await phase("waiting")
  assert.deepEqual(await states(), ["Holding", "Holding", "Holding"])
  assert.deepEqual(await p.locator(".request").allTextContents(), ["1.40 N", "1.85 N", "3.20 N"])
  assert.match(await get("band"), /0.8.*3.4/)
  for (const width of [320, 375, 720, 768, 960, 1280, 1440]) {
    await p.setViewportSize({ width, height: width >= 950 ? Math.round(width * 0.63) : 812 })
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await snap("start-" + width)
  }
  await click("about")
  assert.match(await get("how"), /FACTR 2/)
  await key("Escape")
  await click("run")
  await phase("adjusting")
  await tick(512)
  await click("pause")
  await phase("paused")
  assert.equal((await states())[2], "Dented")
  assert.match(await get("band"), /1\.[45] N/)
  await snap("weak")
  await click("mesh")
  await click("wide")
  assert.equal(await by("mesh").getAttribute("aria-pressed"), "true")
  await snap("physics")
  await click("wide")
  await click("mesh")
  await click("pause")
  await tick(2328)
  await snap("slippery")
  await phase("done")
  assert.deepEqual(await states(), ["Dropped", "Delivered", "Crushed"])
  assert.equal(await get("band"), "No overlap")
  assert.match(await get("reason"), /1.4 N/)
  assert.match(await get("reason"), /2.7 N/)
  await snap("landing")
  await click("share")
  assert.match(await p.evaluate(() => window.runLink), /adapt\/\?demo=1/)
  await click("inspect")
  const compare = async () => {
    await click("check")
    await p.waitForSelector("#trial:not([hidden]), #branchError:not([hidden])")
    assert(await by("branchError").isHidden(), await by("branchError").textContent())
  }
  await click("weakest")
  await compare()
  assert.match(await get("comparison"), /Dent/)
  await snap("fork-weak")
  await click("tightest")
  await compare()
  assert.match(await get("comparison"), /Drop|Slip/)
  const normal = await exportData()
  await writeFile(dir + label + "challenge.json", JSON.stringify(normal))
  assert.equal(normal.comparisons.length, 2)
  const screen = JSON.parse(
    await readFile(new URL("../../benchmark/results/adapt_screen.json", import.meta.url), "utf8"),
  )
  assert.deepEqual(normal.events, screen.events)
  for (const [i, c] of normal.comparisons.entries()) {
    assert.equal(c.k, screen.comparisons[i].k)
    for (const [j, t] of c.trials.entries()) {
      for (const source of ["actual", "expected"]) {
        for (const metric of ["action", "slip", "set", "peak"])
          assert(Math.abs(t[source][metric] - screen.comparisons[i].trials[j][source][metric]) < 1e-4)
      }
    }
  }
  assert.equal(normal.trace.length, 3382)
  assert.equal(normal.estimates.length, 400)
  assert.deepEqual(normal.results, ["Dropped", "Delivered", "Crushed"])
  await key("Escape")
  console.log("Landing, two counterfactuals and full trace passed.")
  await click("sweep")
  assert.match(await get("results"), /0 \/ 53/)
  await click("tryFixed")
  await by("first").press("End")
  assert.equal(await get("firstValue"), "3.40 N")
  await click("runFixed")
  await tick(180)
  assert.equal((await p.locator(".request").allTextContents())[0], "3.40 N")
  // Steer the running preset. The next setting cancels future scripted events.
  await by("grams").press("Home")
  await by("friction").press("End")
  await by("fragility").press("Home")
  await click("place")
  await phase("done")
  assert.equal(await get("g"), "80 g")
  assert.equal(await get("m"), "0.95")
  assert.equal(await get("b"), "4.50 N limit")
  await click("share")
  const url = await p.evaluate(() => window.runLink)
  assert.match(url, /adapt\/\?fixed=3.40#run=/)
  await click("inspect")
  const one = await exportData()
  await key("Escape")
  await p.setViewportSize({ width: 375, height: 812 })
  // Force a real reload, even in a browser which treats a hash change as in-page.
  await p.goto(url.replace("?fixed", "?verify=1&fixed"))
  await phase("done")
  await snap("replay")
  await click("inspect")
  const two = await exportData()
  assert.deepEqual(two.trace, one.trace)
  await key("Escape")
  console.log("Independent settings, custom fixed force and exact shared replay passed.")
  await click("reset")
  await phase("waiting")
  await by("grams").press("End")
  await by("friction").press("Home")
  await by("fragility").press("End")
  await click("place")
  await phase("done")
  assert.notEqual((await states())[1], "Delivered")
  await snap("infeasible")
  await click("reset")
  await phase("waiting")
  await click("run")
  await phase("done")
  assert.deepEqual(await states(), normal.results)
  await snap("phone")
  await click("inspect")
  await click("weakest")
  await compare()
  await snap("phone-test")
  await key("Escape")
  assert.deepEqual(errors, [])
  console.log("Mobile delivery, failure and branch comparison passed.")
})
