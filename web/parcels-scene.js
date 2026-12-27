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
      const minWidth = width >= 260 && width < 500 ? 252 : width * 0.7
      const h = Math.max(width / 1.39, minWidth / aspect)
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

// Both pads remain visible throughout the crossing, so an empty gripper
// never looks as though it delivered a parcel. Close up on the destination
// only after the actual package crosses. Never follow a fallen parcel.
const overview = [-10.5, 0, 125.5, 12, 21, 291]
const blend = (from, to, k) => from.map((v, i) => v + (to[i] - v) * k)
export function shot(key, time, clip, k, wide, moment) {
  if (wide) return [-55, 0, 167, -41, 24, 667]
  if (key === "probe") return [-10, -77, 99, 19, 6, 114]
  const close = [-10, 76, 101, -15, 6, 102]
  if (key === "landing") {
    const tight = between(moment.t - 1.22, moment.t - 0.28, time)
    return blend([-10, 76, 126, -11, 11, 190], [-10, 76, 101, -15, 6, 95], tight)
  }
  const lift = [-10, -77, 119, 19, 5, 170]
  if (key === "lift") return blend(lift, overview, between(moment.t + 0.13, moment.t + 0.6, time))
  const source = [-10, -77, 100, 18, 6, 126]
  const start = blend(source, lift, between(12.6, 14.52, time))
  const route = blend(start, overview, between(14.86, 15.38, time))
  if (moment?.key === "lift") {
    const up = blend(source, lift, between(12.6, Math.min(14.1, moment.t - 0.08), time))
    return blend(up, overview, between(moment.t + 0.13, moment.t + 0.6, time))
  }
  const y = bodies(clip, clip.t[k])[6][1]
  const zoom = between(16.68, moment?.key === "landing" ? moment.t - 0.26 : 17.85, time) * between(40, 70, y)
  return blend(route, close, zoom)
}
