// Assemble a self-contained offline replay. Deliberately exclude all
// experiment settings, outcomes and validation metadata from the page.
import { build } from "esbuild"
import { readFileSync, writeFileSync } from "node:fs"
import { gzipSync, gunzipSync } from "node:zlib"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { motorModels } from "../motor-policy.mjs"
process.chdir(fileURLToPath(new URL(".", import.meta.url)))
const read = (name) => readFileSync(name, "utf8")
const bytes = (name) => readFileSync(name).toString("base64")
const asset = "../../docs/assets/"
const { settings, empty, observer, response } = motorModels(
  JSON.parse(gunzipSync(readFileSync(asset + "motor.pack"))),
)
const dense = ({ xm, xs, ym, ys, layers }) => ({ xm, xs, ym, ys, layers })
const { training, validation, ...unloaded } = empty
const { fields, wall, detect, traction } = observer.full
const model = {
  settings,
  empty: unloaded,
  response: dense(response),
  observer: {
    scales: observer.scales.map(({ coeff }) => ({ coeff })),
    full: { fields, wall: dense(wall), detect: dense(detect), traction: dense(traction) },
  },
}
const pack = readFileSync("../../runs/motor/signal.pack")
const logs = JSON.parse(gunzipSync(pack))
assert.equal(logs.length, 41)
for (const rows of logs) {
  assert(rows.length >= 60)
  assert(
    rows.every(
      (r) => r.length === 23 && r.every((v, i) => (i === 6 ? Number.isFinite(v) : Number.isSafeInteger(v))),
    ),
  )
}
const js = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ["app.js"],
  write: false,
  bundle: true,
  minify: true,
  metafile: true,
  target: "es2022",
  format: "iife",
})
assert.deepEqual(
  Object.keys(js.metafile.inputs).sort(),
  ["../grip-model.mjs", "../motor-policy.mjs", "app.js", "run.mjs"].sort(),
)
const font = read(asset + "NOTICE.txt")
assert(font.includes("DM Sans\nCopyright"))
const replacements = {
  MARK: read(asset + "mark.svg"),
  STYLE: read("page.css").replace("__FONT__", bytes(asset + "dm-sans.woff2")),
  SCRIPT: js.outputFiles[0].text,
  LICENSE: read("../../LICENSE") + "\n" + font.slice(font.indexOf("DM Sans\nCopyright")),
  RECORDINGS: pack.toString("base64"),
  WEIGHTS: gzipSync(JSON.stringify(model), { level: 9 }).toString("base64"),
}
let page = read("page.html")
for (const [key, value] of Object.entries(replacements)) {
  const token = "__" + key + "__"
  assert.equal(page.split(token).length, 2, key)
  page = page.replace(token, () => value)
}
assert.equal(page.match(/<\/script>/g).length, 3)
writeFileSync("../../docs/signal.html", page)
console.log("Packed", logs.length, "motor pairs,", page.length, "characters.")
