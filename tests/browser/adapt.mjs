// Real browser checks. Run against the local docs/ tree or provide a deployed root URL.
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, base) => {
  const home = remote || base
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" })
  const errors = []
  const loads = []
  p.on("request", (r) => loads.push(r.url()))
  const study = JSON.parse(
    await readFile(new URL("../../benchmark/results/motor.json", import.meta.url), "utf8"),
  )
  p.setDefaultTimeout(175000)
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
  async function motors(expectedCount, off = false) {
    await click("sensing")
    await p.waitForSelector("#proof[data-verified]:not([data-verified=pending])")
    assert.equal(await by("proof").getAttribute("data-verified"), "yes", await get("proof"))
    assert.equal(await by("motorDialog").evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
    const save = p.waitForEvent("download")
    await click("log")
    const raw = await readFile(await (await save).path(), "utf8")
    const file = JSON.parse(raw)
    assert.equal(file.disableSlip, off)
    assert.equal(file.readings.length, expectedCount)
    for (const row of file.readings)
      assert.deepEqual(Object.keys(row).sort(), ["current", "position", "request", "target"])
    const run = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../../web/replay-motors.mjs", import.meta.url))],
      {
        input: raw,
        encoding: "utf8",
        maxBuffer: 8 << 20,
      },
    )
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(run.stdout)
  }
  await p.goto(home, { waitUntil: "domcontentloaded" })
  await p.locator('.actions a[href="adapt/"]').first().click()
  await phase("waiting")
  assert.deepEqual(await states(), ["Holding", "Holding", "Holding"])
  assert.deepEqual(await p.locator(".request").allTextContents(), ["1.40 N", "2.10 N", "3.20 N"])
  assert.match(await get("band"), /0.8.*3.4/)
  for (const width of [320, 375, 720, 768, 960, 1280, 1440]) {
    await p.setViewportSize({ width, height: width >= 950 ? Math.round(width * 0.63) : 812 })
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await snap("start-" + width)
  }
  assert(loads.some((url) => url.includes("motor.pack")))
  assert(!loads.some((url) => url.includes("/adapt.pack")))
  await motors(110)
  assert.match(await get("observed"), /No slip alert/)
  await key("Escape")
  await click("about")
  assert.match(await get("how"), /FACTR 2/)
  await key("Escape")
  await click("run")
  await phase("adjusting")
  await tick(512)
  await click("pause")
  await phase("paused")
  assert.equal((await states())[2], "Dented")
  assert.match(await get("band"), /1\.[6789] N/)
  await snap("weak")
  await click("mesh")
  await click("wide")
  assert.equal(await by("mesh").getAttribute("aria-pressed"), "true")
  await snap("physics")
  await click("wide")
  await click("mesh")
  await click("pause")
  await tick(2298)
  await snap("slippery")
  await phase("done")
  assert.deepEqual(await states(), ["Dropped", "Delivered", "Crushed"])
  assert.equal(await get("band"), "No overlap")
  assert.match(await get("reason"), /1.7 N/)
  assert.match(await get("reason"), /3.0 N/)
  assert.equal(await get("warning"), "Alert")
  const cold = await motors(2430)
  assert.equal(cold.length, 238)
  assert.match(await get("evidence"), /268 mA/)
  assert.match(await get("timingGrade"), /130 ms after/)
  assert.equal(await p.locator("#swapSignals").getAttribute("href"), "../signal.html")
  assert.match(await get("evidence"), /3.40 N/)
  await snap("motors")
  await key("Escape")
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
  await click("alertTick")
  assert.equal(await get("branchValue"), "2.10 N")
  await compare()
  assert.match(await get("branchResult"), /fell.*stayed/)
  await snap("fork-alert")
  const normal = await exportData()
  assert.equal(normal.protocol, "motor-v1")
  assert.equal(normal.disableSlip, false)
  for (const [i, d] of cold.entries()) {
    const item = normal.estimates[i]
    assert.equal(item.goal, d.goal)
    assert.equal(item.k, d.k)
    assert(Math.abs(item.score - d.score) < 1e-8)
    for (const [j, test] of d.curve.entries())
      for (const key of ["action", "slip", "set", "peak", "lost", "mean"])
        assert(Math.abs(test[key] - item.curve[j][key]) < 1e-7)
  }
  await writeFile(dir + label + "challenge.json", JSON.stringify(normal))
  assert.equal(normal.comparisons.length, 3)
  const screen = study.full
  assert.deepEqual(
    normal.events,
    study.events.map((e, i) => ({
      k: e.k,
      target: e.target ?? study.events[i - 1].target,
      place: !!e.place,
    })),
  )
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
  assert.equal(normal.estimates.length, 238)
  assert.deepEqual(normal.results, ["Dropped", "Delivered", "Crushed"])
  await key("Escape")
  console.log("Motor-only replay, landing, three counterfactuals and full trace passed.")
  await click("place")
  await phase("adjusting")
  await phase("done")
  assert.deepEqual(await states(), ["Dropped", "Dropped", "Crushed"])
  assert.equal(await get("warning"), "Ignored")
  await snap("ignored")
  await click("share")
  assert.match(await p.evaluate(() => window.runLink), /response=off/)
  const ignored = await motors(2430, true)
  const i = cold.findIndex((d) => d.slipping)
  assert.deepEqual(ignored.slice(0, i), cold.slice(0, i))
  assert.equal(ignored[i].score, cold[i].score)
  assert.equal(ignored[i].goal, 2.1)
  await key("Escape")
  await click("inspect")
  const off = await exportData()
  assert.deepEqual(normal.trace.slice(0, study.identical_ticks), off.trace.slice(0, study.identical_ticks))
  assert.notDeepEqual(normal.trace[study.identical_ticks].requests, off.trace[study.identical_ticks].requests)
  await key("Escape")
  await click("reset")
  await phase("waiting")
  assert.equal(await by("lab").getAttribute("data-blind"), "false")
  await click("sweep")
  assert.match(await get("results"), /0 \/ 53/)
  assert.match(await get("results"), /37 of 40/)
  const miss = new URL(await by("miss").getAttribute("href"), p.url()).href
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
  await motors(2430)
  await snap("phone-motor")
  await click("retest")
  await p.waitForSelector("#catchLab[data-frame='120']")
  assert.deepEqual(await p.locator(".forkView b").allTextContents(), ["Dropped", "Held"])
  assert.match(await get("forkNote"), /0.53 s/)
  assert.match(await get("catchLab"), /2.18 mm/)
  assert.equal(await by("catchDialog").evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
  await snap("phone-catch")
  await by("forkTime").press("Home")
  assert.equal(await get("elapsed"), "0.00 s")
  await click("forkPlay")
  await p.waitForSelector("#catchLab[data-frame='120']")
  await click("allGrips")
  await p.waitForSelector("#branchResult:not([hidden])")
  await snap("phone-alert")
  await click("weakest")
  await compare()
  await snap("phone-test")
  await key("Escape")
  await p.goto(miss)
  await phase("done")
  assert.equal((await states())[1], "Dropped")
  const missed = await motors(2500)
  assert.equal(missed.find((d) => d.slipping).k, 2229)
  await key("Escape")
  await click("inspect")
  const failure = await exportData()
  const combined = JSON.parse(
    await readFile(new URL("../../benchmark/results/motor_combined.json", import.meta.url), "utf8"),
  )
  const trial = combined.trials[203]
  assert.deepEqual(
    failure.events.map((e) => (e.place ? { k: e.k, place: true } : { k: e.k, target: e.target })),
    trial.events,
  )
  assert.equal(failure.estimates.find((d) => d.slipping).k, trial.alarm)
  await key("Escape")
  console.log("The missed catch is reproducible with the same warning.")
  await p.goto(home + "adapt/?tracker=1&demo=1")
  await phase("done")
  assert(await by("sensing").isHidden())
  assert.match(await get("method"), /optical tracker/)
  assert.deepEqual(await states(), normal.results)
  await click("inspect")
  const tracked = await exportData()
  assert.equal(tracked.protocol, "optical-v1")
  assert.equal(tracked.estimates.length, 400)
  assert("marker" in tracked.trace[0].reading)
  await key("Escape")
  assert.deepEqual(errors, [])
  console.log("Mobile delivery, failure and branch comparison passed.")
})
