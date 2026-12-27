"""Pack the Cyberwave visual meshes once for both film renderers."""

import json
import mujoco as mj
import numpy as np

VISUAL = 2


def arm_mesh(out, spec):
    geoms = [i for i in range(spec.ngeom) if spec.geom_group[i] == VISUAL and i != 70]
    parts = {}
    meta = []
    for i in geoms:
        typ = int(spec.geom_type[i])
        if typ == mj.mjtGeom.mjGEOM_MESH:
            j = spec.geom_dataid[i]
            name = spec.mesh(j).name
            offset = spec.mesh_vertadr[j]
            parts[name + "_v"] = spec.mesh_vert[offset : offset + spec.mesh_vertnum[j]].astype(
                np.float32
            )
            offset = spec.mesh_faceadr[j]
            parts[name + "_f"] = spec.mesh_face[offset : offset + spec.mesh_facenum[j]]
            meta.append([i, name, []])
        elif typ == mj.mjtGeom.mjGEOM_BOX:
            meta.append([i, "box", (spec.geom_size[i] * 2).tolist()])
        else:
            raise ValueError(f"Unknown visual geometry {i}")
    np.savez(out / "mesh.npz", **parts)
    (out / "mesh.json").write_text(json.dumps(meta))
    return geoms
