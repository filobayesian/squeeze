import { begin, dir } from "./server.mjs"
import { strict as assert } from "node:assert"
import fs from "node:fs/promises"
await begin(async (browser, base) => {
  const online = process.argv[2]
  const problems = []
  for (const width of [1350, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 890 }, reducedMotion: "reduce" })
    page.setDefaultTimeout(120000)
    page.on("pageerror", (err) => {
      problems.push(err.message)
      console.log("error", err.message)
    })
    page.on("console", (m) => {
      if (m.type() == "error") console.log(m.text().slice(0, 200))
    })
    const get = (id) => page.locator("#" + id)
    const snap = async (label) => {
      await get("mapTest").screenshot({ path: dir + "plot-" + width + "-" + label + ".png" })
    }
    await page.goto((online || base) + "live/")
    await get("probe").click()
    await get("sweep").click()
    await get("exportSweep").waitFor({ state: "visible" })
    console.log("loaded", width, await get("mapTotals").innerText(), await get("mapAngle").innerText())
    await snap("load")
    const [dl] = await Promise.all([page.waitForEvent("download"), get("exportSweep").click()])
    const content = await fs.readFile(await dl.path(), "utf8")
    const r = content
      .trim()
      .split("\n")
      .slice(1)
      .map((l) => l.split(","))
    assert.equal(15, r.length)
    assert.equal(new Set(r.map((a) => a[0])).size, 1)
    assert.equal(new Set(r.map((a) => a[1])).size, 15)
    assert(r.every((a) => a.length === 15 && a.slice(1, 8).every((v) => isFinite(+v))))
    assert(r.some((a) => a[8] == "intact"))
    await fs.writeFile(dir + "sweep-" + width + ".csv", content)
    await page.click('[data-key="1"]')
    await snap("surprise")
    assert.equal(await get("mapNumber").innerText(), "Grip 7 of 15")
    assert.match(await get("mapNote").innerText(), /tipped/)
    await get("inspect").focus()
    await page.keyboard.press("End")
    assert.equal(await get("mapNumber").innerText(), "Grip 15 of 15")
    await snap("wall")
    await page.click('[data-key="2"]')
    await get("sweepPlot").click({ position: { x: 50, y: 118 } })
    await snap("height")
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    await page.click('[data-key="0"]')
    await get("inspect").focus()
    await page.keyboard.press("End")
    const expected = await get("sweepActual").innerText()
    await get("replayGrip").click()
    await get("findings").waitFor({ state: "visible" })
    const outcome = await get("resultB").innerText()
    console.log("replayed", expected, outcome)
    assert(outcome.includes(expected))
    await get("edit").click()
    assert(!(await get("mapTest").isVisible()))
    if (width == 1350) {
      await get("blind").click()
      await get("sweep").click()
      await get("edit").click()
      await get("reset").click()
      await get("probe").click()
      await get("sweep").waitFor()
      assert(!(await get("mapBody").isVisible()))
    }
    await page.close()
  }
  assert.deepEqual(problems, [])
  console.log("passed")
})
