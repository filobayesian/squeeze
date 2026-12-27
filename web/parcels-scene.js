// Twin virtual cameras for the two physical trials. Only the renderer knows
// about artwork and creases. The measured wall slider drives both morphs.
import * as T from "three"
import { bodies, buildScene } from "./scene.js"
import { unpack } from "./load.mjs"

const between = (lo, hi, t) => {
  const x = Math.max(0, Math.min(1, (t - lo) / (hi - lo)))
  return x * x * (3 - 2 * x)
}

function printed(spec, texture) {
  const g = new T.BufferGeometry()
  const positions = new T.Float32BufferAttribute(spec.pos.flat(), 3)
  g.setAttribute("position", positions)
  g.setAttribute("uv", new T.Float32BufferAttribute(spec.uv.flat(), 2))
  g.setIndex(spec.faces.flat())
  g.computeVertexNormals()
  g.morphTargetsRelative = true
  g.morphAttributes.position = []
  g.morphAttributes.normal = []
  for (const key of ["close", "fold"]) {
    const changes = new T.Float32BufferAttribute(spec[key].flat(), 3)
    const target = new T.BufferGeometry()
    const absolute = positions.array.map((x, i) => x + changes.array[i])
    target.setAttribute("position", new T.BufferAttribute(absolute, 3))
    target.setIndex(g.index)
    target.computeVertexNormals()
    const dn = target.attributes.normal.array.map((v, i) => v - g.attributes.normal.array[i])
    g.morphAttributes.position.push(changes)
    g.morphAttributes.normal.push(new T.BufferAttribute(dn, 3))
    target.dispose()
  }
  g.computeBoundingSphere()
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  const mesh = new T.Mesh(g, new T.MeshStandardMaterial({ map: texture, roughness: 0.72, metalness: 0 }))
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function visuals(designs, packages) {
  return ({ parts, scene, camera, renderer, sun }) => {
    renderer.toneMapping = T.NoToneMapping
    const backdrop = new Uint8Array(64 * 4)
    for (let i = 0; i < 64; i++) {
      const t = i / 63
      backdrop.set([206 - 51 * t, 222 - 47 * t, 232 - 41 * t, 255], 4 * i)
    }
    const sky = new T.DataTexture(backdrop, 1, 64, T.RGBAFormat)
    sky.colorSpace = T.SRGBColorSpace
    sky.magFilter = T.LinearFilter
    sky.needsUpdate = true
    scene.background = sky
    sun.position.set(620, -430, 890)
    sun.intensity = 2.04
    sun.shadow.radius = 4
    const rim = new T.DirectionalLight(0xfff8ef, 0.61)
    rim.position.set(180, 580, 80)
    scene.add(rim)
    Object.assign(sun.shadow.camera, { left: -320, right: 235, top: 270, bottom: -245 })
    sun.shadow.camera.updateProjectionMatrix()
    parts[6].clear()
    parts[7].visible = parts[8].visible = false
    const sleeves = packages.map((obj) => obj.clone())
    for (const obj of sleeves) parts[6].add(obj)
    let aspect = 1,
      last
    function update(frame) {
      if (!frame) return
      last = frame
      const { index, travel, peak, shot } = frame
      for (const [j, obj] of sleeves.entries()) obj.visible = j === index
      const shape = sleeves[index].morphTargetInfluences
      shape[0] = Math.max(0, travel)
      shape[1] = between(designs.fold_start_mm, designs.fold_full_mm, peak)
      const [x, y, z, az, el, width] = shot
      const a = (az * Math.PI) / 180,
        b = (el * Math.PI) / 180
      const h = Math.max(width / 1.39, (width * 0.7) / aspect)
      const w = h * aspect
      Object.assign(camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2, zoom: 1 })
      camera.position.set(
        x + 1200 * Math.cos(a) * Math.cos(b),
        y + 1200 * Math.sin(a) * Math.cos(b),
        z + 1200 * Math.sin(b),
      )
      camera.lookAt(x, y, z)
      camera.updateProjectionMatrix()
    }
    return {
      update,
      resize(value) {
        aspect = value
        update(last)
      },
    }
  }
}

export async function makeViewports(holders) {
  const texture = new T.TextureLoader()
  const [geo, designs, tall, short] = await Promise.all([
    unpack("../lab/geometry.pack"),
    unpack("../assets/cartons.pack"),
    texture.loadAsync("../assets/tall.webp"),
    texture.loadAsync("../assets/short.webp"),
  ])
  const models = [printed(designs.packages.tall, tall), printed(designs.packages.short, short)]
  // Keep the entire station in dynamics. Omit the parked carton and its
  // two empty pads in this camera, just as in the Blender film.
  const scene = {
    ...geo,
    shapes: geo.shapes.filter(
      (s) => s.parent !== 8 && !(s.parent === -1 && s.kind === "box" && s.p[0] > 35 && Math.abs(s.p[1]) > 60),
    ),
  }
  const frames = holders.map((holder) =>
    buildScene(holder.querySelector("canvas"), holder, scene, {
      fixed: true,
      shadowSize: 1024,
      setup: visuals(designs, models),
    }),
  )
  return (pane, index, clip, k, shot) => {
    const poses = bodies(clip, clip.t[k])
    frames[pane].update(poses, 0, undefined, { index, shot, travel: clip.travel[k], peak: clip.peak[k] })
  }
}

// Presentation time -> physics time. The 80 ms drop and landing run in slow
// motion. Sample the recorded physics steps, without overriding any pose.
export const timings = {
  probe: [
    [0, 2.77],
    [0.7, 3.8],
    [1.3, 4.78],
    [2.25, 5.25],
    [2.82, 5.57],
    [3.4, 6.03],
    [4.15, 7.15],
    [5, 8.45],
  ],
  chosen: [
    [0, 10.22],
    [0.83, 11.44],
    [1.65, 13.07],
    [2.06, 14.4],
    [2.82, 14.94],
    [3.1, 15.3],
    [3.73, 15.83],
    [4.3, 16.46],
    [5.16, 17.41],
    [5.8, 18.19],
    [6.5, 19.28],
    [7, 20.86],
  ],
  swap: [
    [0, 10.22],
    [0.74, 11.44],
    [1.45, 13.89],
    [2.1, 14.52],
    [2.56, 14.735],
    [3.9, 14.838],
    [4.46, 15.21],
    [5.1, 15.83],
    [5.65, 16.46],
    [6.45, 17.63],
    [7, 18.004],
    [7.87, 18.06],
    [8.53, 19.1],
    [9.3, 20.86],
  ],
  landing: [
    [0, 16.55],
    [0.78, 17.5],
    [1.42, 17.94],
    [1.94, 18.004],
    [2.68, 18.052],
    [3.28, 18.225],
    [3.9, 19.093],
    [4.65, 20.55],
    [5, 20.86],
  ],
  lift: [
    [0, 13.89],
    [0.6, 14.375],
    [1.5, 14.665],
    [1.94, 14.735],
    [2.34, 14.758],
    [3.31, 14.828],
    [3.73, 14.905],
    [4.39, 15.134],
    [5, 15.38],
  ],
}
export function timeAt(key, t) {
  const points = timings[key]
  for (let i = 1; i < points.length; i++) {
    const [x, a] = points[i - 1],
      [y, b] = points[i]
    if (t <= y) return a + (b - a) * Math.max(0, (t - x) / (y - x))
  }
  return points.at(-1)[1]
}
export function shot(key, time, clip, k, wide) {
  if (wide) return [-55, 0, 167, -41, 24, 667]
  if (key === "probe") return [-10, -77, 99, 19, 6, 114]
  if (key === "lift") return [-10, -77, 119, 19, 5, 170]
  if (key === "landing") return [-10, 76, 101, -15, 6, 112 - 17 * between(16.73, 18, time)]
  // Track the actual object during any non-scripted pickup, even for
  // commands that never leave the start pad or fall on the far side.
  const [x, y, z] = bodies(clip, clip.t[k])[6]
  const bottom = Math.max(0, clip.bottom[k])
  // Hold the frame steady at the instant of slip. This exposes the
  // free flight even on the first pass through the paired experiment.
  const steady = between(13.9, 14.61, time) * (1 - between(14.86, 15.21, time))
  const expand = between(10, 55, bottom)
  const open = between(14.86, 15.43, time) * expand
  const center = Math.min(1, Math.max(0, (y + 77) / 154))
  const cross = 1 - Math.abs(center - 0.5) * 2
  return [
    (x - 5 * open) * (1 - steady) - 10 * steady,
    y * (1 - 0.55 * open) * (1 - steady) - 77 * steady,
    ((1 - expand) * 101 + expand * (z - 7) - open * 10) * (1 - steady) + 122 * steady,
    18 - 34 * center + open * (22 * center + 7 * cross),
    7 + 19 * open,
    (125 + 31 * expand + 170 * open) * (1 - steady) + 179 * steady,
  ]
}
