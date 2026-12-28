// Twin virtual cameras for the two physical trials. Only the renderer knows
// about paper and ink. The printed carton follows MuJoCo's surface triangles.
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
  const keys = spec.keys ?? ["close", "fold"]
  if (keys.length) {
    g.morphTargetsRelative = true
    g.morphAttributes.position = []
    g.morphAttributes.normal = []
  }
  for (const key of keys) {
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
  const mesh = new T.Mesh(
    g,
    new T.MeshStandardMaterial({
      map: texture,
      roughness: 0.72,
      metalness: 0,
      flatShading: false,
    }),
  )
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

// Bind the artwork to the actual exterior triangles. Rounding follows the
// collision radius. Mesh mode exposes all the nodes and edges of the flex.
function flexPrint(scene, template, spec) {
  const wrap = template.clone()
  wrap.geometry = template.geometry.clone()
  wrap.frustumCulled = false
  scene.add(wrap)
  const group = new T.Group()
  scene.add(group)
  const skin = new T.BufferGeometry()
  const xyz = new T.Float32BufferAttribute(new Float32Array(36), 3)
  skin.setAttribute("position", xyz)
  skin.setIndex(spec.surface.flat())
  const shell = new T.Mesh(
    skin,
    new T.MeshStandardMaterial({
      color: 0x9bd3f4,
      roughness: 0.7,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  )
  shell.frustumCulled = false
  group.add(shell)
  const nodeGeom = new T.SphereGeometry(0.91, 12, 10)
  const dark = new T.MeshStandardMaterial({ color: 0x132f58, roughness: 0.55 })
  const markers = Array.from({ length: 12 }, () => {
    const ball = new T.Mesh(nodeGeom, dark)
    group.add(ball)
    return ball
  })
  const lines = new T.BufferGeometry()
  lines.setAttribute("position", xyz)
  const meshLines = new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0x16385f }))
  meshLines.frustumCulled = false
  group.add(meshLines)
  // Highlight the six spans that actually determine measured width. A
  // cylinder stays legible on screens where line width is fixed at 1 px.
  const rod = new T.CylinderGeometry(0.33, 0.33, 1, 8)
  const material = new T.MeshBasicMaterial({
    color: 0x006c55,
    transparent: true,
    opacity: 0.93,
    depthTest: false,
    depthWrite: false,
  })
  const axisY = new T.Vector3(0, 1, 0),
    direction = new T.Vector3()
  const spans = Array.from({ length: 6 }, () => {
    const span = new T.Mesh(rod, material)
    span.frustumCulled = false
    span.renderOrder = 2
    group.add(span)
    return span
  })
  const result = wrap.geometry.attributes.position
  const weight = spec.weight.flat(),
    index = spec.index.flat(),
    pad = spec.pad.flat()
  const axis = new Float64Array(9)
  let ready = false
  function basis(v) {
    axis.fill(0)
    for (let j = 0; j < 12; j++) {
      const sx = j < 6 ? -1 : 1,
        sy = j % 6 < 3 ? -1 : 1,
        sz = (j % 3) - 1
      for (let i = 0; i < 3; i++) {
        const val = v[j * 3 + i]
        axis[i] += val * sx
        axis[3 + i] += val * sy
        axis[6 + i] += val * sz
      }
    }
    for (let j = 0; j < 9; j += 3) {
      const n = Math.hypot(axis[j], axis[j + 1], axis[j + 2])
      for (let k = j; k < j + 3; k++) axis[k] /= n
    }
  }
  return ({ clip, k, showPhysics }) => {
    const v = clip.vertices.subarray(k * 36, (k + 1) * 36)
    wrap.visible = !showPhysics
    group.visible = showPhysics
    if (showPhysics) {
      if (!ready) {
        lines.setIndex(clip.edges.flat())
        ready = true
      }
      material.color.setHex(clip.load[k] > clip.limit ? 0xc92824 : 0x006c55)
      for (let j = 0; j < 12; j++) markers[j].position.fromArray(v, j * 3)
      for (const [j, edge] of clip.side.entries()) {
        const [a, b] = clip.edges[edge]
        const span = spans[j]
        direction.subVectors(markers[b].position, markers[a].position)
        span.position.copy(markers[a].position).addScaledVector(direction, 0.5)
        span.scale.y = direction.length()
        span.quaternion.setFromUnitVectors(axisY, direction.normalize())
      }
      xyz.array.set(v)
      xyz.needsUpdate = true
      skin.computeVertexNormals()
      return
    }
    basis(v)
    for (let i = 0; i < index.length; i += 3) {
      const a = 3 * index[i],
        b = 3 * index[i + 1],
        c = 3 * index[i + 2]
      for (let j = 0; j < 3; j++) {
        result.array[i + j] =
          v[a + j] * weight[i] +
          v[b + j] * weight[i + 1] +
          v[c + j] * weight[i + 2] +
          pad[i] * axis[j] +
          pad[i + 1] * axis[j + 3] +
          pad[i + 2] * axis[j + 6]
      }
    }
    result.needsUpdate = true
    wrap.geometry.computeVertexNormals()
  }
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
    const deform = designs.packages.tall.index ? flexPrint(scene, packages[0], designs.packages.tall) : null
    if (deform) parts[6].visible = false
    let aspect = 1,
      last
    function update(frame) {
      if (!frame) return
      last = frame
      const { index, travel, peak, shot } = frame
      if (deform) deform(frame)
      else {
        for (const [j, obj] of sleeves.entries()) obj.visible = j === index
        const shape = sleeves[index].morphTargetInfluences
        shape[0] = Math.max(0, travel)
        shape[1] = between(designs.fold_start_mm, designs.fold_full_mm, peak)
      }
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
      if(frame.clip?.overlay){
        camera.updateMatrixWorld()
        frame.clip.overlay(camera)
      }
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

export async function makeViewports(holders, folding = false) {
  const texture = new T.TextureLoader()
  const [geo, designs, tall, short] = await Promise.all([
    unpack("../lab/geometry.pack"),
    folding
      ? unpack("../assets/sleeve-mesh.pack?flex=1").then((tall) => ({ packages: { tall } }))
      : unpack("../assets/cartons.pack"),
    texture.loadAsync("../assets/tall.webp"),
    folding ? null : texture.loadAsync("../assets/short.webp"),
  ])
  const models = [printed(designs.packages.tall, tall)]
  if (!folding) models.push(printed(designs.packages.short, short))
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
  return (pane, index, clip, k, shot, showPhysics = false) => {
    const poses = bodies(clip, clip.t[k])
    frames[pane].update(poses, 0, undefined, {
      index,
      shot,
      travel: clip.travel[k],
      peak: clip.peak[k],
      showPhysics,
      clip,
      k,
    })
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
  if (clip.width) {
    const t = clip.t[k]
    const press = blend([-10, -77, 94, 12, 8, 121], [-10, -80, 93, 3, 7, 92], between(2.05, 2.77, t))
    if (key === "crush") return press
    const lift = blend(press, [-10, -77, 113, 16, 6, 171], between(6.6, 10.2, t))
    const both = blend(lift, overview, between(10.2, 11.02, t))
    const pad = clip.contact[k] & 12
    if (t <= 15.04 || !pad) return both
    const white = pad === 4,
      fallen = clip.vertices[k * 36 + 8] - clip.vertices[k * 36 + 2] < 22
    return blend(
      both,
      [
        -10,
        white && fallen ? -68 : white ? -77 : 77,
        fallen ? 86 : 92,
        white ? 18 : -16,
        fallen ? 50 : 16,
        110,
      ],
      between(15.04, 16.3, t),
    )
  }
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
