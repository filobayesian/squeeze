// This tests the same decoder used at runtime, with the original Cyberwave
// export as the independent reference rather than a second copy of the packer.
import { strict as assert } from "node:assert"
import { readFileSync, readdirSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { restoreSTL } from "./stl.mjs"

const scene = new URL("../benchmark/scene/", import.meta.url)
const folder = new URL("assets/", scene)
const station = JSON.parse(gunzipSync(readFileSync(new URL("../docs/assets/station.pack", import.meta.url))))
assert.equal(station.xml, readFileSync(new URL("mujoco_scene.xml", scene), "utf8"))
const files = readdirSync(folder)
  .filter((file) => file.endsWith(".stl"))
  .sort()
assert.deepEqual(Object.keys(station.assets).sort(), files)
assert.equal(files.length, 13)
for (const name of files) {
  const mesh = readFileSync(new URL(name, folder))
  assert(mesh.equals(restoreSTL(station.assets[name])), name)
}
const sample = station.assets[files[0]]
assert.throws(() => restoreSTL({ ...sample, faces: "" }), /mesh sizes/)
assert.throws(() => restoreSTL({ ...sample, vertices: "" }), /mesh vertex/)
assert.throws(() => restoreSTL({ ...sample, header: "" }), /mesh header/)
console.log("Scene XML and all", files.length, "decoded STL files are byte-identical.")
