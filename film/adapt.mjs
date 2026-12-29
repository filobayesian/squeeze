/** Record the real page, giving it a deterministic display clock.
 * No intervention in the controller, physics integration or observations.
 * The movie adds a pointer and a simulation label, hides secondary
 * navigation and changes the display rate. Every trial is freshly run.
 */
import { strict as assert } from "node:assert"
import { mkdir, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { begin } from "../tests/browser/server.mjs"

const motor = process.argv.includes("--motors")
const title = motor ? "motor-grip" : "grip-challenge"
const dir = fileURLToPath(new URL("../runs/" + (motor ? "motor" : "adapt") + "/film/", import.meta.url))
await mkdir(dir, { recursive: true })
let photos = 0
await begin(async (browser, base) => {
  const page = await browser.newPage({
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: 1.25,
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
  await page.goto(base + (motor ? "adapt/" : "adapt/?tracker=1"), { waitUntil: "networkidle" })
  await page.waitForFunction(() => window.queued(), null, { polling: 20 })
  await page.addStyleTag({
    content:
      ".toolbar,footer{display:none!important} #lab{margin-bottom:20px} header nav{visibility:hidden} #about{display:none} header::after{content:'SO-101 · MuJoCo simulation';justify-self:end;color:var(--text);font-weight:620;font-size:17px}",
  })
  await page.evaluate(() => document.fonts.ready)
  assert(
    await page.evaluate(
      () => document.querySelector("#lab").getBoundingClientRect().bottom <= innerHeight - 8,
    ),
  )
  const photo = async (copies = 1) => {
    const jpg = await page.screenshot({ type: "jpeg", quality: 96 })
    if (photos % 100 === 0) console.log("Rendering", photos, tick)
    for (let i = 0; i < copies; i++) await writeFile(dir + String(photos++).padStart(4, "0") + ".jpg", jpg)
  }
  let tick = -Infinity,
    captured = false
  const advance = async (until, rate) => {
    for (let count = 0; count < 700; count++) {
      const delta = rate(tick)
      await page.evaluate((ms) => window.animate(ms), delta)
      await page.waitForFunction((k) => window.tick > k || !document.querySelector("#error").hidden, tick, {
        polling: 4,
      })
      const { k, phase, error } = await page.evaluate(() => ({
        k: window.tick,
        phase: document.querySelector("#lab").dataset.phase,
        error: document.querySelector("#error").textContent,
      }))
      if (error) throw Error(error)
      tick = k
      if (tick >= (motor ? 2301 : 2370) && !captured) {
        captured = true
        await page.screenshot({ path: dir + "../" + title + ".jpg", type: "jpeg", quality: 94 })
      }
      await photo()
      if (phase === until) {
        console.log(
          "Frame",
          photos,
          "tick",
          tick,
          "status",
          await page.locator(".state, .request, #band").allTextContents(),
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
        const host = document.querySelector("dialog[open]") ?? document.body
        host.append(arrow)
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
  assert.equal(tick, 109)
  await photo(16)
  await act("run")
  await advance("done", (t) => {
    if (motor) {
      if (t < 420) return 55
      if (t < 1370) return 57
      if (t < 1620) return 40
      if (t < 1710) return 20
      if (t < 2035) return 64
      if (t < 2180) return 46
      if (t < 2240) return 52
      if (t < 2380) return 43
      return 55
    }
    if (t < 420) return 34
    if (t < 1370) return 40
    if (t < 1530) return 34
    if (t < 1584) return 10
    if (t < 2035) return 46
    if (t < 2180) return 30
    if (t < 2240) return 40
    if (t < 2290) return 21
    if (t < 2335) return 42
    if (t < 2430) return 42
    return 40
  })
  assert.equal(tick, 3056)
  assert.deepEqual(await page.locator(".state").allTextContents(), ["Dropped", "Delivered", "Crushed"])
  assert.equal(await page.innerText("#band"), "No overlap")
  console.log("Landing at", photos, "frames")
  await page.screenshot({
    path: dir + (motor ? "../motor-finish.jpg" : "../grip-finish.jpg"),
    type: "jpeg",
    quality: 95,
  })
  if (motor) {
    await photo(39)
    await act("sensing")
    await page.waitForFunction(() => document.querySelector("#proof").dataset.verified === "yes", null, {
      polling: 20,
    })
    console.log("Evidence", photos, await page.innerText("#proof"))
    await page.screenshot({ path: dir + "../motor-evidence.jpg", type: "jpeg", quality: 95 })
    await photo(104)
    await act("retest")
    await page.waitForFunction(() => document.querySelector("#catchLab").dataset.frame === "0", null, {
      polling: 20,
    })
    console.log("Forks", photos)
    await page.evaluate(() => window.animate(40))
    await photo(15)
    for (let i = 1; i <= 120; i++) {
      await page.evaluate(() => window.animate(40))
      assert.equal(await page.getAttribute("#catchLab", "data-frame"), String(i))
      await photo()
    }
    assert.deepEqual(await page.locator(".forkView b").allTextContents(), ["Dropped", "Held"])
    console.log("Forks ended", photos, await page.innerText("#forkNote"))
    await page.screenshot({ path: dir + "../motor-fork.jpg", type: "jpeg", quality: 95 })
    await photo(Math.ceil((photos + 65) / 25) * 25 - photos)
  } else await photo(Math.max(75, Math.ceil((photos + 75) / 25) * 25 - photos))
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
  "-vf",
  "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
  "-color_range",
  "tv",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  dir + "../" + title + ".mp4",
]
const result = spawnSync("ffmpeg", args, { stdio: "inherit" })
if (result.status !== 0) throw result.error || Error("Failed to encode")
console.log(photos, "frames at 25 fps", dir + "../" + title + ".mp4")
