"""Blender 5.1. Render the real SO-101 mesh at logged MuJoCo poses."""

import argparse
import json
import math
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

SCALE = 10
parser = argparse.ArgumentParser()
parser.add_argument("folder", type=Path)
parser.add_argument("--shots", nargs="+", default=[])
parser.add_argument("--frames", nargs="+", type=int)
parser.add_argument("--cpu", type=int, default=5)
parser.add_argument("--samples", type=int, default=18)
parser.add_argument("--quality", type=float, default=1.0)
parser.add_argument("--dir", default="rgb")
parser.add_argument("--metal", action="store_true")
parser.add_argument("--packages", action="store_true", help="Render the two-size challenge")
a = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
root = a.folder.resolve()
out = root / a.dir
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = a.samples
sc.cycles.use_denoising = True
sc.cycles.use_adaptive_sampling = False
sc.cycles.max_bounces = 4
sc.cycles.diffuse_bounces = 2
sc.cycles.glossy_bounces = 2
sc.cycles.sample_clamp_indirect = 3.0
sc.cycles.seed = 173
sc.render.film_transparent = False
sc.render.use_persistent_data = True
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.image_settings.compression = 15
sc.render.resolution_percentage = 100
sc.render.threads_mode = "FIXED"
sc.render.threads = a.cpu
sc.view_settings.view_transform = "AgX"
sc.view_settings.look = "AgX - Medium High Contrast"
sc.view_settings.exposure = -0.25
sc.render.use_motion_blur = False
if a.metal:
    devices = bpy.context.preferences.addons["cycles"].preferences
    devices.compute_device_type = "METAL"
    devices.refresh_devices()
    for dev in devices.devices:
        dev.use = dev.type == "METAL"
    if not any(d.use for d in devices.devices):
        raise RuntimeError("No compatible Metal device")
    sc.cycles.device = "GPU"


def color(hexcode):
    def linear(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(linear(int(hexcode[i : i + 2], 16) / 255) for i in [0, 2, 4]) + (1.0,)


def material(name, hexcode, rough=0.4, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = color(hexcode)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    return m


gold = material("Golden polymer", "FFA504", 0.31, 0.10)
motor = material("Dark servo", "1C2A3D", 0.27, 0.28)
carton = material("Cobalt carton", "0553D6", 0.42, 0.09)
foot = material("Enclosure", "203650", 0.31, 0.30)
plate = material("Aluminium", "BDCEDE", 0.34, 0.32)
source = material("Pickup", "F6F9FC", 0.35)
mint = material("Dock", "15A48D", 0.38, 0.05)
bar = material("Divider", "203A52", 0.35, 0.17)
stripe = material("Top edge", "FFBB37", 0.36)
trim = material("Silver", "A2B9CF", 0.24, 0.42)
floor = material("Studio", "C9DFF4", 0.55)

sc.world = bpy.data.worlds.new("Softbox")
sc.world.use_nodes = True
sky = sc.world.node_tree.nodes["Background"]
sky.inputs["Color"].default_value = color("DCEAFB")
sky.inputs["Strength"].default_value = 0.60


def light(title, xyz, power, size, rgb):
    lamp = bpy.data.lights.new(title, "AREA")
    lamp.energy = power
    lamp.color = rgb
    lamp.shape = "DISK"
    lamp.size = size
    o = bpy.data.objects.new(title, lamp)
    sc.collection.objects.link(o)
    o.location = xyz
    o.rotation_euler = (Vector((-0.5, 0, 1.3)) - o.location).to_track_quat("-Z", "Y").to_euler()


light("Key", (3, -5, 7.1), 550, 4.6, (1.0, 0.945, 0.84))
light("Reflector", (-3, 4, 5.6), 710, 3.8, (0.82, 0.91, 1.0))
light("Fill", (-4, -2, 4.8), 245, 4.9, (0.94, 0.97, 1))
light("Edge", (4.6, 3.6, 2.4), 165, 2.0, (0.92, 0.97, 1))
bpy.ops.mesh.primitive_plane_add(size=160, location=(0, 0, -0.00015))
bpy.context.object.data.materials.append(floor)

meta = json.loads((root / "mesh.json").read_text())
objects = {}
loaded = {}
with np.load(root / "mesh.npz") as models:
    for index, name, dims in meta:
        if name != "box":
            if name not in loaded:
                mesh = bpy.data.meshes.new(name)
                mesh.from_pydata(
                    (SCALE * models[name + "_v"]).tolist(), [], models[name + "_f"].tolist()
                )
                mesh.update()
                for face in mesh.polygons:
                    face.use_smooth = True
                mesh.set_sharp_from_angle(angle=0.57)
                mesh.materials.append(motor if name.startswith("sts") else gold)
                loaded[name] = mesh
            o = bpy.data.objects.new("SO101_" + str(index), loaded[name])
            sc.collection.objects.link(o)
        else:
            bpy.ops.mesh.primitive_cube_add(size=1)
            o = bpy.context.object
            o.name = "Mesh_" + str(index)
            o.dimensions = tuple(x * SCALE for x in dims)
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            mat, bevel = {
                36: (carton, 0.00042),
                38: (carton, 0.00042),
                68: (carton, 0.00042),
                40: (foot, 0.0038),
                42: (trim, 0.001),
                44: (plate, 0.0021),
                46: (foot, 0.002),
                48: (trim, 0.0008),
                50: (source, 0.00145),
                54: (source, 0.00145),
                58: (mint, 0.00145),
                61: (mint, 0.00145),
                65: (bar, 0.00064),
                67: (stripe, 0.00004),
            }.get(index, (source, 0.000035))
            o.data.materials.append(mat)
            mod = o.modifiers.new("Edge highlights", "BEVEL")
            mod.width = bevel * SCALE
            mod.segments = 3
            mod.harden_normals = True
            o.modifiers.new("Face normals", "WEIGHTED_NORMAL")
        objects[index] = o

camera = bpy.data.cameras.new("Camera")
cam = bpy.data.objects.new("Camera", camera)
sc.collection.objects.link(cam)
sc.camera = cam
camera.type = "ORTHO"
camera.clip_start = 0.01
camera.clip_end = 160


def ease(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def aim(target, angle, elevation, width):
    az = math.radians(angle)
    el = math.radians(elevation)
    v = Vector([math.cos(az) * math.cos(el), math.sin(az) * math.cos(el), math.sin(el)])
    cam.location = Vector(target) + v * 12
    cam.rotation_euler = (-v).to_track_quat("-Z", "Y").to_euler()
    camera.ortho_scale = width


def view(shot, t):
    x = -0.10 if shot.startswith(("test", "own", "swap")) else 0.76
    if shot == "intro":
        aim((-0.53, 0.0, 1.78), -61 + 19 * t, 25 - 3 * t, 7.55 - 0.35 * t)
    elif shot.startswith("tip"):
        move = ease(0.235, 0.462, t)
        high = ease(0.10, 0.24, t) * (1 - ease(0.414, 0.765, t))
        widen = ease(0.19, 0.32, t) * (1 - ease(0.665, 0.785, t))
        aim(
            (-0.10 - 0.02 * move, -0.77 + 1.47 * move, 1.044 + 0.397 * high),
            17 + 6 * move,
            13 + 4 * move,
            1.97 + 0.60 * widen - 0.18 * move,
        )
    elif shot.startswith("test"):
        aim((x, -0.77, 1.04), -36 + 5 * t, 13 + 3 * t, 1.80 - 0.21 * t)
    else:
        # Use the same camera for both branches. A failed pickup can remain
        # on the source while the empty gripper crosses the divider.
        exchange = shot.startswith(("swap", "friction"))
        wide = ease(0.405, 0.62, t) if exchange else ease(0.25, 0.50, t)
        if shot.startswith("friction"):
            wide = ease(0.41, 0.64, t)
        if shot.startswith("goal"):
            wide = ease(0.27, 0.53, t)
        z = 1.11 + (0.32 * wide) + 0.15 * ease(0.24, 0.38, t) * (1 - wide)
        if shot.startswith("goal"):
            z += 0.08
        y = -0.77 + 0.77 * wide
        # Slight movement on the camera rig, independent of the outcome.
        az = -34 - 4 * t if not shot.startswith("friction") else -29 - 5 * t
        if shot.startswith("goal"):
            az = -44 + 12 * t
        aim((x - 0.10 * wide, y, z), az, 14 + 15 * wide, 2.14 + 2.13 * wide)


if a.packages:
    sys.path.insert(0, str(Path(__file__).parent))
    from studio import record

    record(a, root, out, sc, objects, meta, aim, ease, material)
    sys.exit(0)

start = time.time()
shots = a.shots or [
    "intro",
    "testA",
    "testB",
    "ownA",
    "ownB",
    "swapA",
    "swapB",
    "frictionA",
    "frictionB",
    "goalA",
    "goalB",
]
for shot in shots:
    with np.load(root / (shot + ".npz")) as f:
        poses = f["poses"]
    width, height = (1120, 900) if shot == "intro" else (744, 480)
    sc.render.resolution_x = int(width * a.quality)
    sc.render.resolution_y = int(height * a.quality)
    for k in a.frames or range(len(poses)):
        if k >= len(poses):
            continue
        dest = out / (shot + "-%04d.png" % k)
        if dest.exists() and dest.stat().st_size > 1000:
            continue
        for (index, *_), row in zip(meta, poses[k], strict=True):
            mat = Matrix(row[3:].reshape(3, 3).tolist()).to_4x4()
            mat.translation = Vector(row[:3] * SCALE)
            objects[index].matrix_world = mat
        view(shot, k / (len(poses) - 1))
        sc.render.filepath = str(dest)
        bpy.ops.render.render(write_still=True)
        print("WROTE", dest.name, round(time.time() - start, 1), flush=True)
