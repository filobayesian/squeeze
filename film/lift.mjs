/** Record the real page, giving it a deterministic display clock.
 * No intervention in the controller, physics integration or observations.
 * Only the pointer highlight and the display rate change for the movie.
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { begin } from "../tests/browser/server.mjs"

const dir = fileURLToPath(new URL("../runs/lift/film/", import.meta.url))
await mkdir(dir, { recursive: true })
let photos = 0
await begin(async (browser, base) => {
  const page = await browser.newPage({
    viewport: { width: 1504, height: 846 },
    reducedMotion: "no-preference",
  })
  page.setDefaultTimeout(35000)
  page.on("pageerror", console.error)
  await page.addInitScript(() => {
    const queue = []
    let clock = 500
    window.requestAnimationFrame = (fn) => queue.push(fn)
    window.animate = (ms) => {
      clock += ms
      for (const draw of queue.splice(0)) draw(clock)
    }
    const Worker = window.Worker
    window.tick = -Infinity
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args)
        this.addEventListener("message", ({ data }) => {
          if (data.rows?.length) window.tick = data.rows.at(-1).k
        })
      }
    }
    window.queued = () => queue.length > 0
  })
  await page.goto(base + "lift/", { waitUntil: "networkidle" })
  await page.waitForFunction(() => window.queued(), null, { polling: 20 })
  await page.evaluate(() => document.fonts.ready)
  const photo = async (copies = 1) => {
    const jpg = await page.screenshot({ type: "jpeg", quality: 96 })
    for (let i = 0; i < copies; i++) await writeFile(dir + String(photos++).padStart(4, "0") + ".jpg", jpg)
  }
  let tick = -Infinity
  const advance = async (until, rate) => {
    for (let count = 0; count < 260; count++) {
      const delta = rate(tick)
      await page.evaluate((ms) => window.animate(ms), delta)
      await page.waitForFunction((k) => window.tick > k || !document.querySelector("#error").hidden, tick, {
        polling: 4,
      })
      const { k, phase, error } = await page.evaluate(() => ({
        k: window.tick,
        phase: document.querySelector("#lab").dataset.phase,
        error: document.querySelector("#error span").textContent,
      }))
      if (error) throw Error(error)
      tick = k
      await photo()
      if (phase === until) {
        console.log(
          "Frame",
          photos,
          "tick",
          tick,
          "status",
          await page.locator(".state, .force, #mass").allTextContents(),
        )
        return
      }
    }
    throw Error("Timed out waiting for " + until)
  }
  const act = async (name) => {
    const loc = page.locator("#" + name)
    const b = await loc.boundingBox()
    const x = b.x + b.width * 0.73,
      y = b.y + b.height * 0.75
    await page.mouse.move(x, y)
    await page.evaluate(
      ({ x, y }) => {
        const arrow = document.createElement("span")
        arrow.id = "movie-pointer"
        arrow.style.cssText =
          "position:fixed;pointer-events:none;z-index:500;left:" +
          x +
          "px;top:" +
          y +
          "px;filter:drop-shadow(0 1px 2px #10294480)"
        arrow.innerHTML =
          '<svg style="width:28px;height:34px" viewBox="0 0 28 34"><path fill="#102944" stroke="white" stroke-width="2" d="M2 2L25 16L15 18L21 30L15 33L9 20L3 27Z"/></svg>'
        document.body.append(arrow)
      },
      { x, y },
    )
    await photo(11)
    await page.mouse.down()
    await page.evaluate(() => (document.querySelector("#movie-pointer").style.transform = "scale(.8)"))
    await photo(4)
    await page.mouse.up()
    await page.evaluate(() => document.querySelector("#movie-pointer").remove())
    await page.mouse.move(1, 1)
  }
  await advance("waiting", () => 40)
  assert.equal(tick, 79)
  await photo(16)
  await act("fill")
  // Play the fall at quarter speed to make the separation visible.
  await advance("waiting", (t) => (t >= 240 && t <= 282 ? 10 : 40))
  assert.equal(tick, 499)
  await photo(20)
  await act("fill")
  await advance("waiting", () => 49)
  assert.equal(tick, 859)
  await photo(10)
  await act("fill")
  await advance("waiting", () => 49)
  assert.equal(tick, 1219)
  await photo(14)
  await act("place")
  await advance("done", () => 40)
  assert.deepEqual(await page.locator(".state").allTextContents(), ["Dropped", "Delivered"])
  assert(Number((await page.locator(".force").last().innerText()).split(" ")[1]) < 4)
  await photo(47)
})
const args = [
  "-hide_banner",
  "-loglevel",
  "error",
  "-y",
  "-framerate",
  "25",
  "-i",
  dir + "%04d.jpg",
  "-frames:v",
  String(photos),
  "-c:v",
  "libx264",
  "-preset",
  "medium",
  "-crf",
  "16",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  dir + "../mid-lift.mp4",
]
const result = spawnSync("ffmpeg", args, { stdio: "inherit" })
if (result.status !== 0) throw result.error || Error("Failed to encode")
console.log(photos, "frames at 25 fps", dir + "../mid-lift.mp4")
