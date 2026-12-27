"""Cameras and animated paper sleeves for the Squeeze size challenge.

Called inside Blender through render.py --packages. All object and gripper
motions are logged samples. Product views are illustrations of each rest shape.
"""

import json
import time

import bpy
import numpy as np
from mathutils import Matrix, Vector

MM = 0.01
SHOTS = (
    "redHook",
    "blueHook",
    "redTest",
    "blueTest",
    "redMove",
    "blueMove",
    "redDent",
    "redSafe",
    "blueDrop",
    "blueHold",
    "blueGoal",
    "blueStart",
    "wide",
    "hero",
    "tallPack",
    "shortPack",
)


def cover(name, spec, root, sc, material):
    m = bpy.data.meshes.new("Printed " + name)
    m.from_pydata((np.array(spec["pos"]) * MM).tolist(), [], spec["faces"])
    m.update()
    uv = m.uv_layers.new(name="Print")
    coords = np.array(spec["uv"], dtype=np.float32)[np.array(spec["faces"]).ravel()]
    uv.data.foreach_set("uv", coords.ravel())
    m.polygons.foreach_set("use_smooth", np.ones(len(m.polygons), dtype=bool))
    mat = material("Paperboard " + name, "ffffff", 0.45 if name == "tall" else 0.28)
    nodes = mat.node_tree.nodes
    surface = nodes.get("Principled BSDF")
    surface.inputs["Specular IOR Level"].default_value = (
        0.22 if name == "tall" else 0.38
    )
    ink = nodes.new("ShaderNodeTexImage")
    ink.image = bpy.data.images.load(str(root / (name + ".png")))
    mat.node_tree.links.new(ink.outputs["Color"], surface.inputs["Base Color"])
    m.materials.append(mat)
    obj = bpy.data.objects.new("Wrap_" + name, m)
    sc.collection.objects.link(obj)
    obj.shape_key_add(name="Open")
    for mode in spec.get("keys", ["close", "fold"]):
        key = obj.shape_key_add(name=mode)
        key.slider_max = 8.5
        a = (np.array(spec["pos"]) + np.array(spec[mode])) * MM
        key.data.foreach_set("co", np.asarray(a, dtype=np.float32).ravel())
    return obj


def record(a, root, out, sc, objects, meta, aim, ease, material):
    book = json.loads((root / "cartons.json").read_text())
    packs = {n: cover(n, v, root, sc, material) for n, v in book["packages"].items()}
    # Unused lane and spare carton stay in physics. Remove the inactive props
    # from the shot so the viewer follows one object per simulation.
    skip = {36, 38, 54, 56, 57, 61, 63, 64, 68}
    floor = next(o for o in sc.objects if o.type == "MESH" and o.name == "Plane")

    def position(shot, t):
        if shot == "hero":
            aim((-0.53, 0.00, 1.8), -51, 25, 6.52)
        elif shot == "wide":
            aim((-0.57, -0.03, 1.75), -47 + 11 * t, 23 - 2 * t, 6.92 - 0.91 * t)
        elif shot.endswith("Pack"):
            aim((0, 0, 0.26), -30 + 18 * ease(0, 1, t), 11 - 3 * t, 0.72)
        elif shot in ("crushOld", "crushNew"):
            zoom = ease(0.01, 0.26, t)
            aim(
                (-0.10, -0.77, 0.97 - 0.018 * zoom),
                18 - 5 * zoom,
                7 + 2 * zoom,
                1.30 - 0.36 * zoom,
            )
        elif shot in ("crushOldRoute", "crushNewRoute"):
            aim((-0.105, 0, 1.245), 11, 19, 2.78)
        elif shot in ("crushWhite", "crushGreen"):
            white = shot == "crushWhite"
            aim((-0.1, -0.77 if white else 0.77, 0.933), 19 if white else -16, 14, 0.94)
        elif shot == "crushOriginal":
            pan = ease(0.39, 0.585, t)
            wider = ease(0.17, 0.395, t) * (1 - ease(0.59, 0.78, t))
            aim(
                (-0.10, -0.77 + 1.53 * pan, 1.0 + 0.37 * wider),
                17 - 10 * t,
                9 + 12 * wider,
                1.33 + 1.67 * wider,
            )
        elif shot.endswith("Test"):
            aim((-0.10, -0.77, 1.0), 17 + 3 * t, 5 + 2 * t, 1.12 - 0.05 * t)
        elif shot.endswith("Move"):
            wide = ease(0.20, 0.42, t) * (1 - ease(0.68, 0.91, t))
            move = ease(0.43, 0.69, t)
            aim(
                (-0.10 - 0.067 * wide, -0.77 + 1.53 * move, 1.02 + 0.32 * wide),
                21 - 4 * t,
                11 + 16 * wide,
                1.34 + 1.93 * wide,
            )
        elif shot in ("blueDrop", "blueHold"):
            aim((-0.095, -0.77, 1.20), 19 - 3 * t, 6 - t, 1.72 - 0.04 * t)
        elif shot in ("blueGoal", "blueStart", "wallOldTrip", "wallNewTrip"):
            # Never follow the package: reveal which side of the divider it reaches.
            aim((-0.105, 0, 1.255), 12, 21, 2.90)
        elif shot == "blueHook":
            aim((-0.10, -0.77, 1.116), 18 - 6 * t, 6, 1.26 - 0.035 * t)
        elif shot in ("wallOldDent", "wallNewDent"):
            close = ease(0.0, 0.28, t)
            aim(
                (-0.10, 0.76, 1.27 - 0.27 * close),
                -15 + 5 * t,
                10 - 4 * close,
                1.81 - 0.92 * close,
            )
        elif shot in ("redDent", "redSafe"):
            aim((-0.10, 0.76, 1.00), -19 + 7 * t, 6, 1.13 - 0.22 * ease(0.08, 0.51, t))
        elif shot == "redHook":
            aim((-0.10, 0.76, 0.98), -20 + 10 * t, 5, 0.97 - 0.18 * ease(0.07, 0.55, t))
        else:
            raise ValueError(shot)

    started = time.time()
    defaults = (
        [f.stem for f in sorted(root.glob("crush*.json"))]
        if "keys" in book["packages"]["tall"]
        else SHOTS
    )
    for shot in a.shots or defaults:
        pkg = shot.endswith("Pack")
        hero = shot == "hero"
        transparent = pkg or hero
        if not pkg:
            with np.load(root / (shot + ".npz")) as f:
                poses = f["poses"]
                body = f["body"] if "body" in f else None
            info = json.loads((root / (shot + ".json")).read_text())
            n = len(poses)
            name = info["package"]
        else:
            name = shot[:-4]
            n = 96
        pack = packs[name]
        for k, o in packs.items():
            o.hide_render = k != name
        for k, o in objects.items():
            o.hide_render = pkg or k in skip
        floor.hide_render = transparent
        sc.render.film_transparent = transparent
        sc.render.image_settings.color_mode = "RGBA" if transparent else "RGB"
        if shot.endswith("Hook"):
            dims = (1060, 900)
        elif shot == "wide":
            dims = (1100, 900)
        elif pkg:
            dims = (840, 812)
        elif hero:
            dims = (1800, 1550)
        else:
            dims = (850, 610)
        sc.render.resolution_x = round(dims[0] * a.quality)
        sc.render.resolution_y = round(dims[1] * a.quality)
        for k in a.frames or range(n):
            if k >= n:
                continue
            dest = out / (shot + "-%04d.png" % k)
            if dest.exists() and dest.stat().st_size > 1000:
                continue
            if pkg:
                pack.matrix_world = Matrix.Translation(
                    (0, 0, MM * book["packages"][name]["dims"][2] / 2)
                )
                travel = peak = 0
            else:
                for (idx, *_), row in zip(meta, poses[k], strict=True):
                    mat = Matrix(row[3:].reshape(3, 3).tolist()).to_4x4()
                    mat.translation = Vector(row[:3] * 10)
                    objects[idx].matrix_world = mat
                # Geom 36 is the fixed half, offset by -5.5 mm in carton space.
                if body is None:
                    pack.matrix_world = objects[36].matrix_world @ Matrix.Translation(
                        (0, 0.055, 0)
                    )
                else:
                    mat = Matrix(body[k, 3:].reshape(3, 3).tolist()).to_4x4()
                    mat.translation = Vector(body[k, :3] * 10)
                    pack.matrix_world = mat
                travel = info["mm"][k]
                peak = info["peak"][k]
            keys = pack.data.shape_keys.key_blocks
            keys["close"].value = max(travel, 0.0)
            if "fold" in keys:
                keys["fold"].value = ease(
                    book["fold_start_mm"], book["fold_full_mm"], peak
                )
            else:
                spec = book["packages"][name]
                for part, drop in enumerate(info["slides"][k]):
                    keys["drop" + str(part)].value = max(0, drop / spec["travel"])
                    r = min(
                        1,
                        max(
                            0,
                            (drop - spec["crease"]) / (spec["travel"] - spec["crease"]),
                        ),
                    )
                    keys["bend" + str(part)].value = (r * (2 - r)) ** 0.5
            position(shot, k / max(1, n - 1))
            lens = sc.camera.data.dof
            lens.use_dof = not transparent and shot not in (
                "wide",
                "blueGoal",
                "blueStart",
                "wallOldTrip",
                "wallNewTrip",
                "crushOldRoute",
                "crushNewRoute",
                "crushOriginal",
            )
            lens.aperture_fstop = 3.6
            lens.focus_distance = 12.0 - (0.113 if name == "tall" else 0.18)
            sc.render.filepath = str(dest)
            bpy.ops.render.render(write_still=True)
            print("WROTE", dest.name, round(time.time() - started, 1), flush=True)
