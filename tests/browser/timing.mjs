// Follow the same public links a viewer uses and check both exported logs.
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { begin, dir } from "./server.mjs"

const remote = process.argv[2]
await begin(async (browser, local) => {
  const home = remote || local
  const label = (remote ? "hosted" : "local") + "-timing-"
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 }, reducedMotion: "no-preference" })
  const errors = []
  p.on("pageerror", (e) => errors.push(String(e)))
  p.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.status() + " " + response.url())
  })
  p.setDefaultTimeout(200000)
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
  const click = (id) => by(id).click()
  const shots = async (id, tag) => {
    assert(await by(id).evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.screenshot({ path: dir + label + tag + ".png" })
  }
  async function save(id, file) {
    const [download] = await Promise.all([p.waitForEvent("download"), click(id)])
    const data = await readFile(await download.path(), "utf8")
    await writeFile(dir + label + file + ".json", data)
    return JSON.parse(data)
  }
  await p.goto(home + "adapt/")
  await p.waitForSelector("#lab[data-phase=waiting]")
  await click("about")
  await click("timingHelp")
  await shots("timing", "choices")
  for (const [profile, expected, warning, grade, width] of [
    ["lag", "Dropped", 1979, "1990 ms before", 1366],
    ["aligned", "Delivered", 2280, "140 ms after", 390],
    ["fresh", "Delivered", 2279, "130 ms after", 1280],
  ]) {
    await p.locator('#timing a[data-profile="' + profile + '"]').click()
    await p.setViewportSize({ width, height: 844 })
    // On CPU rendering the total duration depends on the system load.
    // Require progress through the lift, with a separate timeout per stage.
    await p.waitForSelector('#lab[data-current="' + profile + '"], #error:not([hidden])')
    for (const tick of [0, 900, 1800, 2400, 3000, Infinity]) {
      await p.waitForFunction(
        (until) => {
          const lab = document.getElementById("lab")
          return (
            lab.dataset.phase === "error" || lab.dataset.phase === "done" || Number(lab.dataset.tick) >= until
          )
        },
        tick,
        { timeout: 125000, polling: 500 },
      )
      assert(await by("error").isHidden(), await by("error").textContent())
      assert.deepEqual(errors, [])
      console.log(
        profile,
        await by("lab").getAttribute("data-phase"),
        await by("lab").getAttribute("data-tick"),
      )
    }
    assert.equal(await by("lab").getAttribute("data-phase"), "done")
    assert.deepEqual(await p.locator(".state").allTextContents(), ["Dropped", expected, "Crushed"])
    await shots("lab", profile)
    await click("share")
    assert.equal(new URL(await p.evaluate(() => window.runLink)).searchParams.get("current"), profile)
    await click("sensing")
    await p.waitForSelector("#proof[data-verified]:not([data-verified=pending])")
    assert.equal(await by("proof").getAttribute("data-verified"), "yes", await by("proof").innerText())
    const timing = await by("timingGrade").innerText()
    assert(timing.includes(grade), timing)
    const log = await save("log", profile + "-log")
    assert.equal(log.alignCurrent === true, profile !== "lag")
    assert.equal(log.readings.length, 2430)
    const run = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../../web/replay-motors.mjs", import.meta.url)), "--summary"],
      {
        input: JSON.stringify(log),
        encoding: "utf8",
      },
    )
    assert.equal(run.status, 0, run.stderr)
    const summary = JSON.parse(run.stdout)
    if (profile !== "lag") {
      const expectedLag = profile === "aligned" ? 1 : 0
      assert.equal(summary.current_alignment.samples, expectedLag)
      assert((await by("meaning").innerText()).includes("delay at " + expectedLag * 10 + " ms"))
    } else assert(!summary.current_alignment)
    assert.equal(summary.verified_jaw_commands, 2430)
    assert.equal(summary.forecasts, profile === "aligned" ? 237 : 238)
    assert.equal(summary.first_warning.tick, warning)
    await shots("motorDialog", profile + "-signals")
    if (profile === "aligned") {
      await click("retest")
      await p.waitForSelector("#catchLab[data-frame='120']")
      assert.deepEqual(await p.locator(".forkView b").allTextContents(), ["Dropped", "Held"])
      await shots("catchDialog", profile + "-catch")
    }
    await p.keyboard.press("Escape")
    await click("inspect")
    const report = await save("download", profile + "-trace")
    assert.equal(report.currentProfile, profile)
    assert.equal(report.estimates.find((x) => x.slipping).k, warning)
    assert.deepEqual(
      report.trace.filter((r) => r.k >= 0 && r.finish < 0).map((r) => r.reading),
      log.readings,
    )
    await p.keyboard.press("Escape")
    console.log(profile, expected, timing, await by("proof").textContent())
    await click("sensing")
    await click("timingMenu")
    assert.equal(await p.locator("#timing a[aria-current]").getAttribute("data-profile"), profile)
    if (profile === "aligned") await p.setViewportSize({ width: 320, height: 710 })
    await shots("timing", profile + "-menu")
  }
  assert.deepEqual(errors, [])
  console.log("Current timing controls, exports and independent replay verified.")
})
