import { begin, dir } from "./server.mjs"
import assert from "node:assert/strict"
const target = process.argv[2] || ""
const errors = []
await begin(async (browser, base) => {
  // Normal playback must reach the end by itself, even under software WebGL.
  {
    const p = await browser.newPage({
      viewport: { width: 1080, height: 840 },
      reducedMotion: "no-preference",
    })
    p.setDefaultTimeout(75000)
    p.on("pageerror", (err) => errors.push(err.message))
    const play = async (label) => {
      await p.waitForFunction(
        (t) =>
          document.querySelector("#action").textContent.includes(t) &&
          !document.querySelector("#action").hidden &&
          !document.querySelector("#action").disabled,
        label,
      )
      console.log("animated", label, await p.locator(".stage strong").allTextContents())
    }
    await p.goto((target || base) + "parcels/", { waitUntil: "domcontentloaded" })
    await p.click("#guessBlue")
    await p.waitForFunction(() => Number(document.querySelector("#time").value) > 0.12)
    await p.click("#playButton")
    assert.equal(await p.getAttribute("#playButton", "aria-label"), "Play")
    await p.click("#speed")
    await p.click("#speed")
    assert.equal(await p.locator("#speed").innerText(), "2×")
    await p.click("#playButton")
    await play("Run both pickups")
    await p.click("#action")
    await play("Swap the grips")
    await p.click("#action")
    await play("Compare the grips")
    assert.deepEqual(await p.locator(".stage strong").allTextContents(), ["Dented", "Slipped"])
    await p.locator("#time").fill("0.365")
    await p.screenshot({ path: dir + "action-fall.png" })
    await p.locator("#time").fill("0.85")
    await p.screenshot({ path: dir + "action-dent.png" })
    await p.locator("#time").fill("1")
    await p.click("#action")
    await p.waitForFunction(
      () =>
        document.querySelector("#toCompare").hasAttribute("aria-current") &&
        document.querySelector("#playButton").getAttribute("aria-label") === "Replay",
    )
    assert(await p.isHidden("#action"))
    await p.locator("#time").fill("0.64")
    await p.screenshot({ path: dir + "action-detail.png" })
    await p.click("#playButton")
    await p.waitForFunction(
      () => document.querySelector("#playButton").getAttribute("aria-label") === "Replay",
    )
    await p.click("#toCustom")
    await p.locator("#jaw").fill("29.25")
    assert.match(await p.locator("#estimate").innerText(), /outside/i)
    await p.click("#action")
    await p.waitForFunction(() => document.querySelector("#subtitle").textContent.includes("29.25 mrad"))
    assert.deepEqual(await p.locator(".stage strong").allTextContents(), ["Robot · Intact", "Yours · Dented"])
    console.log("animated: verified a fresh custom grip against the saved release")
    await p.close()
  }
  for (const [width, height] of [
    [1370, 900],
    [390, 844],
    [320, 750],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" })
    page.setDefaultTimeout(45000)
    page.on("pageerror", (err) => {
      errors.push(err.message)
      console.log("error", err.message)
    })
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.status() + " " + r.url())
    })
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type())) console.log(m.type(), m.text().slice(0, 180))
    })
    async function snap(tag) {
      await page.evaluate(() => document.fonts.ready)
      const [x, y, t] = await page.evaluate(() => [
        document.documentElement.scrollWidth - window.innerWidth,
        document.body.scrollHeight,
        document.querySelector("#headline").textContent,
      ])
      console.log(width, tag, x, y, t)
      if (x) errors.push(tag + " overflow " + x)
      await page.screenshot({
        path: dir + (target ? "online" : "local") + "-" + width + "-" + tag + ".png",
        fullPage: true,
      })
    }
    const label = async (message) => {
      await page.waitForFunction(
        (t) =>
          document.querySelector("#action").textContent.includes(t) &&
          !document.querySelector("#action").disabled &&
          !document.querySelector("#action").hidden,
        message,
      )
    }
    const results = () => page.locator(".stage strong").allTextContents()
    const click = (id) => page.locator("#" + id).click()
    await page.goto((target || base) + "parcels/")
    await page.waitForSelector("#load.ready,#error:not([hidden])")
    if (await page.isVisible("#error")) throw Error(await page.innerText("#error"))
    await snap("choose")
    await click("info")
    await page.keyboard.press("Escape")
    await click(width === 390 ? "guessRed" : width === 320 ? "skip" : "guessBlue")
    await label("Run both pickups")
    await snap("probe")
    assert.deepEqual(await results(), ["Gentler grip", "Firmer grip"])
    await click("action")
    await label("Swap the grips")
    assert.deepEqual(await results(), ["Intact", "Intact"])
    await snap("intact")
    if (width > 355) {
      await page.locator("#time").fill("0.52")
      await snap("cross")
      await click("camera")
      await snap("wide")
      await click("camera")
      await page.locator("#time").fill("1")
    }
    await click("action")
    await label("Compare the grips")
    assert.deepEqual(await results(), ["Dented", "Slipped"])
    await snap("exchange")
    await click("action")
    await page.waitForSelector("#toCompare[aria-current=step]")
    assert(await page.isHidden("#action"))
    assert.deepEqual(await results(), ["Robot · Intact", "Swap · Dented"])
    await snap("apple")
    await click("compareBlue")
    assert.deepEqual(await results(), ["Robot · Intact", "Swap · Slipped"])
    await snap("parcel")
    await click("toCustom")
    await label("Test my grip")
    await page.locator("#jaw").fill("30.5")
    await snap("custom")
    await click("action")
    await page.waitForFunction(() => document.querySelector("#subtitle").textContent.includes("30.50 mrad"))
    await snap("mine")
    await click("toCompare")
    await click("toSwap")
    await label("Compare the grips")
    await click("startOver")
    await page.waitForSelector("#choose")
    await page.close()
  }
})
assert.deepEqual(errors, [])
console.log("All three screens passed")
