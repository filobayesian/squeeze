import * as T from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"

function binary(s, Type = Int16Array) {
  const x = atob(s),
    bytes = new Uint8Array(x.length)
  for (let i = 0; i < x.length; i++) bytes[i] = x.charCodeAt(i)
  return new Type(bytes.buffer)
}
export function bodies(data, t) {
  if (!data.v) data.v = binary(data.data)
  const { v, t: stamp } = data
  let a = 0,
    b = stamp.length - 1
  if (t <= stamp[0]) b = 0
  else if (t >= stamp[b]) a = b
  else
    while (b - a > 1) {
      const c = (a + b) >> 1
      if (stamp[c] <= t) a = c
      else b = c
    }
  const u = b === a ? 0 : (t - stamp[a]) / (stamp[b] - stamp[a])
  const poses = []
  for (let i = 0; i < data.count; i++) {
    const p = (a * data.count + i) * 7,
      q = (b * data.count + i) * 7,
      arr = []
    let dot = 0
    for (let j = 3; j < 7; j++) dot += v[p + j] * v[q + j]
    for (let j = 0; j < 7; j++) {
      const sign = j > 2 && dot < 0 ? -1 : 1
      arr.push(((1 - u) * v[p + j] + sign * u * v[q + j]) / (j > 2 ? 32767 : 50))
    }
    poses.push(arr)
  }
  return poses
}

export function buildScene(canvas, world, geo, options = {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "low-power",
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene()
  scene.background = new T.Color("#e0ecf1")
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 5500)
  camera.up.set(0, 0, 1)
  camera.position.set(860, -480, 740)
  const orbit = new OrbitControls(camera, canvas)
  if (options.fixed) {
    orbit.enabled = false
    canvas.style.touchAction = "pan-y"
  }
  orbit.enableDamping = false
  orbit.enablePan = false
  orbit.minPolarAngle = 0.00005
  orbit.maxPolarAngle = Math.PI * 0.489
  orbit.minZoom = 0.59
  orbit.maxZoom = 3.0
  orbit.zoomSpeed = 0.84
  scene.add(new T.HemisphereLight(0xfffcf4, 0xb0ccdf, 1.92))
  const sun = new T.DirectionalLight(0xfff5e1, 2.28)
  sun.position.set(550, -520, 1300)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -520, right: 520, top: 520, bottom: -520, near: 250, far: 2400 })
  const shadowSize = options.shadowSize || 2048
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  sun.shadow.bias = -0.00012
  sun.shadow.normalBias = 0.25
  sun.shadow.radius = 3
  scene.add(sun)
  const fill = new T.DirectionalLight(0xdce9ff, 1.08)
  fill.position.set(-530, 720, 750)
  scene.add(fill)
  const floor = new T.Mesh(
    new T.PlaneGeometry(3300, 3300),
    new T.ShadowMaterial({ opacity: 0.16, color: 0x2d5870 }),
  )
  floor.position.z = -0.6
  floor.receiveShadow = true
  scene.add(floor)
  const parts = Array.from({ length: 9 }, () => new T.Group())
  parts.forEach((x) => scene.add(x))
  const matCache = new Map(),
    geomCache = new Map()
  for (const s of geo.shapes) {
    const key = s.mesh !== undefined ? "m" + s.mesh : s.kind + s.size
    if (!geomCache.has(key)) {
      let g
      if (s.mesh !== undefined) {
        const src = geo.meshes[s.mesh]
        const data = binary(src.xyz)
        const points = new Float32Array(data.length)
        for (let i = 0; i < points.length; i++) points[i] = data[i] / 10
        g = new T.BufferGeometry()
        g.setAttribute("position", new T.BufferAttribute(points, 3))
        g.setIndex(new T.BufferAttribute(binary(src.faces, Uint16Array), 1))
        g.computeVertexNormals()
      } else if (s.kind === "box") {
        g = new T.BoxGeometry(...s.size.map((x) => 2 * x))
      } else {
        g = new T.CylinderGeometry(s.size[0], s.size[0], s.size[1] * 2, 72)
        g.rotateX(Math.PI / 2)
      }
      geomCache.set(key, g)
    }
    if (!matCache.has(s.color)) {
      matCache.set(
        s.color,
        new T.MeshStandardMaterial({
          color: s.color,
          roughness: 0.65,
          metalness: s.color === "#91a6b9" ? 0.45 : 0.06,
        }),
      )
    }
    const mesh = new T.Mesh(geomCache.get(key), matCache.get(s.color))
    mesh.position.fromArray(s.p)
    mesh.quaternion.set(s.q[1], s.q[2], s.q[3], s.q[0]).normalize()
    mesh.castShadow = s.mesh !== undefined || s.size[2] > 1 || s.kind === "cylinder"
    mesh.receiveShadow = true
    ;(s.parent === -1 ? scene : parts[s.parent]).add(mesh)
  }
  // An optional presentation layer can replace the carton surface and
  // position the camera. It has no reference to the integrator.
  const composition = options.setup?.({ parts, scene, camera, renderer, sun, fill })
  let view = "wide",
    focus = new T.Vector3(-10, -77, 91)
  function render() {
    renderer.render(scene, camera)
  }
  function resize() {
    const w = world.clientWidth,
      h = world.clientHeight
    if (!h || !w) return
    const aspect = w / h
    const [frameH, frameW] = view === "wide" ? [565, 652] : view === "top" ? [340, 420] : [158, 208]
    const height = Math.max(frameH, frameW / aspect),
      width = height * aspect
    Object.assign(camera, { left: -width / 2, right: width / 2, bottom: -height / 2, top: height / 2 })
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    composition?.resize?.(aspect)
    render()
  }
  function preset(id) {
    view = id
    world.parentElement.dataset.view = id
    if (id === "wide") {
      orbit.target.set(-45, 0, 127)
      camera.position.set(348, -980, 824)
    } else if (id === "top") {
      orbit.target.set(28, 0, 89)
      camera.position.set(28.1, 0, 1540)
    } else {
      orbit.target.copy(focus)
      camera.position.copy(focus).add(new T.Vector3(1040, -275, 367))
    }
    camera.zoom = 1
    orbit.update()
    resize()
  }
  if (!options.fixed) {
    orbit.addEventListener("change", render)
    preset(view)
  }
  new ResizeObserver(resize).observe(world)
  return {
    preset,
    update(poses, kind = 0, dims = [32, 22, 42], display) {
      for (const id of [6, 7]) parts[id].scale.set(dims[0] / 32, dims[1] / 22, dims[2] / 42)
      const active = poses[kind ? 8 : 6]
      focus.set(active[0], active[1], active[2] + 6)
      if (view === "detail") {
        camera.position.add(focus.clone().sub(orbit.target))
        orbit.target.copy(focus)
      }
      poses.forEach(([x, y, z, w, i, j, k], id) => {
        parts[id].position.set(x, y, z)
        parts[id].quaternion.set(i, j, k, w).normalize()
      })
      composition?.update?.(display)
      render()
    },
  }
}

export function planView(canvas, world) {
  const ctx = canvas.getContext("2d")
  let last
  function update(p, kind = 0, dims = [32, 22, 42]) {
    last = [p, kind, dims]
    const w = world.clientWidth,
      h = world.clientHeight
    canvas.width = w * 2
    canvas.height = h * 2
    const s = Math.min((w - 44) / 451, (h - 80) / 395)
    ctx.setTransform(2 * s, 0, 0, -2 * s, w, 2 * (h - 30))
    const project = (x, y, z) => [0.36 * x + y, z + 0.1 * y - 0.19 * x]
    function line(a, b, width, color) {
      ctx.lineWidth = width
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.moveTo(...a)
      ctx.lineTo(...b)
      ctx.stroke()
    }
    function disk(p, r, c) {
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(...p, r, 0, 7)
      ctx.fill()
    }
    function box(x, y, z, l, w, h, top, front, side) {
      const xy = (sx, sy, sz) => project(x + (sx * l) / 2, y + (sy * w) / 2, z + (sz * h) / 2)
      const polygon = (points, c) => {
        ctx.fillStyle = c
        ctx.beginPath()
        points.forEach((v) => ctx.lineTo(...v))
        ctx.closePath()
        ctx.fill()
      }
      polygon([xy(-1, 1, 1), xy(1, 1, 1), xy(1, -1, 1), xy(-1, -1, 1)], top)
      polygon([xy(-1, -1, -1), xy(1, -1, -1), xy(1, -1, 1), xy(-1, -1, 1)], side)
      polygon([xy(1, -1, -1), xy(1, 1, -1), xy(1, 1, 1), xy(1, -1, 1)], front)
    }
    box(-50, 0, 39, 415, 358, 43, "#a9c5d0", "#254051", "#496775")
    for (let x of [-10, 76]) {
      box(x, -77, 65, 78, 78, 10, "#f8fafc", "#ccd7de", "#afc6ce")
      box(x, 77, 65, 78, 78, 10, "#35ad93", "#138471", "#227463")
    }
    box(33, 0, 79, 182, 8, 38, "#f3ac25", "#152b40", "#314355")
    box(-171, 0, 76, 135, 112, 32, "#637d8c", "#20384b", "#364c5c")
    const joints = p.slice(0, 5).map((a) => project(...a))
    ctx.lineJoin = "round"
    ctx.lineCap = "round"
    for (let i = 1; i < 5; i++) {
      line(joints[i - 1], joints[i], 28, "#b97814")
      line(joints[i - 1], joints[i], 22, "#ffb420")
    }
    joints.forEach((v) => {
      disk(v, 16, "#192e41")
      disk(v, 8, "#e2eef2")
    })
    for (let i of [6, 8]) {
      const [x, y, z] = p[i],
        d = i === 6 ? Math.hypot(...p[6].slice(0, 3).map((v, n) => p[7][n] - v)) : 0
      const [l, w, h] = i === 6 ? dims : [32, 22, 42]
      box(x, y - d / 2, z, l, w - d, h, "#609aff", "#2168c3", "#125399")
    }
    for (let finger of [4, 5]) {
      const [x, y, z, w, a, b, c] = p[finger],
        local = finger === 4 ? [-16.5, 0, -74.5] : [-2.25, -54, 18.5]
      const off = new T.Vector3(...local).applyQuaternion(new T.Quaternion(a, b, c, w))
      line(joints[4], project(x + off.x, y + off.y, z + off.z), 8, "#efa61c")
    }
  }
  new ResizeObserver(() => {
    if (last) update(...last)
  }).observe(world)
  return { update, preset() {} }
}
