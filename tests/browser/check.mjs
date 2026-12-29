import { begin, dir } from "./server.mjs"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
const target = process.argv[2] || ""
await begin(async (browser, base) => {
  if (target) base = target
  console.log("checking", base)
  const errors = []
  for (const width of [390, 1392]) {
    const height = width === 390 ? 844 : 907
    const p = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    p.setDefaultTimeout(120000)
    p.on("pageerror", (err) => {
      errors.push(err.message)
      console.log("error", err.message)
    })
    p.on("response", (r) => {
      if (r.status() >= 400) console.log("http", r.status(), r.url())
    })
    p.on("console", (m) => {
      if (m.type() == "error") console.log(m.text().slice(0, 200))
    })
    const snap = async (name, full = true) => {
      await p.evaluate(() => document.fonts.ready)
      const gap = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (gap) errors.push(name + width + " overflow " + gap)
      await p.screenshot({
        path: dir + (target ? "online-" : "ui-") + width + "-" + name + ".png",
        fullPage: full,
      })
    }
    const enabled = async (id) =>
      p.waitForFunction(
        (id) =>
          !document.getElementById(id)?.disabled &&
          document.getElementById(id)?.getBoundingClientRect().width > 0,
        id,
      )
    const open = async (key) => {
      await p.goto(base + key, { waitUntil: "domcontentloaded", timeout: 60000 })
      await p.waitForLoadState("load")
    }
    const results = async () => {
      await p.locator("#findings").waitFor({ state: "visible" })
      const message = await p.locator("#findings").textContent()
      console.log("result", width, message.trim().replace(/\s+/g, " "))
      return message
    }
    await open("")
    await snap("home", false)
    await p.click("[data-film]")
    await p.waitForSelector("dialog[open]")
    console.log("video", await p.evaluate(() => document.querySelector("video").canPlayType("video/mp4")))
    await p.click("#closeFilm")
    await p.locator("#scene").scrollIntoViewIfNeeded()
    await enabled("run")
    await p.click('[data-preset="other"]')
    await p.click("#run")
    await p.waitForFunction(() =>
      document.querySelector("#verdict").textContent.toLowerCase().includes("slip"),
    )
    console.log("film swap", await p.locator("#verdict").textContent())
    for (const [key, n] of [
      ["delivery", 796],
      ["force", 182],
      ["strength", 623],
      ["grams", 711],
      ["mu", 737],
    ]) {
      await p.click('[data-score="' + key + '"]')
      assert(
        (
          await p.locator(["delivery", "force"].includes(key) ? "#score" : "#pairScores").textContent()
        ).includes(String(n)),
      )
    }
    await snap("page")
    await p.click("#pairLink")
    await enabled("probe")
    await snap("pair")
    await p.click("#probe")
    await enabled("execute")
    await p.click("#execute")
    const own = await results()
    assert.equal((own.match(/intact/gi) || []).length, 2)
    await p.click("#swap")
    await p.click("#execute")
    const swap = await results()
    assert.match(swap, /slip/i)
    await snap("swap")
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#save")])
    const data = JSON.parse(await fs.readFile(await dl.path(), "utf8"))
    console.log("download", dl.suggestedFilename(), Object.keys(data))
    if (width > 400)
      for (const key of ["grams", "strength"]) {
        await p.click("#edit")
        await p.click('[data-key="' + key + '"]')
        await p.click("#probe")
        await enabled("execute")
        await p.click("#swap")
        await p.click("#execute")
        await results()
      }
    await open("live/")
    await enabled("probe")
    await p.click("#probe")
    await enabled("execute")
    await p.click("#execute")
    assert.match(await results(), /dent/i)
    await snap("live")
    const testTargets = async (id, expected) => {
      await open("lab/#goals=" + id)
      await p.getByRole("heading", { name: "One carton, two force targets" }).waitFor()
      await enabled("run")
      await p
        .locator("#provenance")
        .filter({ hasText: "Full-range trial " + id + " " })
        .waitFor({ state: "attached" })
      assert.match(await p.locator("#provenance").innerText(), new RegExp("Full-range trial " + id + " "))
      for (const [i, method] of ["inverse", "eight"].entries()) {
        if (i) await p.click('[data-load="eight"]')
        await p.click("#run")
        await p.waitForFunction(() => document.querySelector("#run span")?.textContent === "Run again")
        const hits = await p.locator(".targetScore.good").count()
        console.log("targets", id, width, method, hits, await p.locator("#loadNote").innerText())
        assert.equal(hits, expected[i])
        if (id === 197) await snap(i ? "goals-eight" : "goals")
      }
    }
    await testTargets(197, [2, 1])
    if (width > 400) await testTargets(165, [1, 2])
    await open("film/")
    // The full phone transcript now exceeds a single GPU texture. Check
    // both films in view as well as the header and the final example.
    await snap("transcript", false)
    for (const [section, file] of [
      ["challenge", "motor-grip"],
      ["tracker", "grip-challenge"],
    ]) {
      const video = p.locator("#" + section + " video")
      await video.scrollIntoViewIfNeeded()
      assert.equal(await video.getAttribute("src"), "../" + file + ".mp4")
      assert.equal(await video.getAttribute("poster"), "../assets/" + file + ".jpg")
      await snap("film-" + section, false)
    }
    await p.locator("#failure").scrollIntoViewIfNeeded()
    assert.equal(await p.locator("#failure video").getAttribute("src"), "../failure.mp4")
    await snap("failure", false)
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log("Passed")
})
