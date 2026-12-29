import { build } from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
process.chdir(fileURLToPath(new URL(".", import.meta.url)))
const base = "../docs/"
await mkdir(base + "assets", { recursive: true })
const targets = [
  ["window-lab.js", "lab/lab.js", "iife"],
  ["mini.js", "mini.js", "esm"],
  ["model.worker.js", "assets/model.worker.js", "iife"],
  ["live.worker.js", "assets/live.worker.js", "esm"],
  ["live.js", "live/live.js", "esm"],
  ["parcels.worker.js", "assets/parcels.worker.js", "esm"],
  ["parcels.js", "parcels/parcels.js", "esm"],
  ["lift.worker.js", "assets/lift.worker.js", "esm"],
  ["lift.js", "lift/lift.js", "esm"],
  ["adapt.worker.js", "assets/adapt.worker.js", "esm"],
  ["motor-check.worker.js", "assets/motor-check.worker.js", "esm"],
  ["adapt.js", "adapt/adapt.js", "esm"],
  ["twins.js", "twins/twins.js", "esm"],
]
for (const [file, out, format] of targets) {
  await build({
    entryPoints: [file],
    outfile: base + out,
    format,
    bundle: true,
    minify: true,
    legalComments: "none",
    external: ["./mujoco.js"],
    target: "es2022",
  })
  console.log(file, "→", out)
}
for (const name of ["mujoco.js", "mujoco.wasm"]) {
  await copyFile("node_modules/@mujoco/mujoco/" + name, base + "assets/" + name)
}
