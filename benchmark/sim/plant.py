"""Physics-only access to the exported scene. The controller does not import this module."""

import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path

import mujoco as mj
import numpy as np
from design import FLOOR, GRIPPY, MASS, SHAPE, SLICK, YIELD, X, Y
from motion import channels

ROOT = Path(__file__).resolve().parents[1]
XML = ROOT / "scene" / "mujoco_scene.xml"
RESULTS = ROOT / "results"


def contact_name(code):
    return "procedural__fg_" + code + "__0_collision"


def resize_shell(root, dims):
    """Resize both halves and set the matching inertia and starting height."""
    length, width, height = dims
    if not (22 <= length <= 45 and width == 22 and 32 <= height <= 54):
        raise ValueError("Stress shapes keep the grasp width at 22 mm.")
    x, y, z = length / 1000, width / 2000, height / 1000
    inertia = np.asarray([y * y + z * z, x * x + z * z, x * x + y * y]) * MASS / 24
    for suffix, sign in (("__case", -1), ("__face", 1)):
        (body,) = [e for e in root.iter("body") if e.get("name", "").endswith(suffix)]
        if sign < 0:
            coords = body.attrib["pos"].split()
            coords[2] = str((FLOOR + height / 2 + 0.02) / 1000)
            body.set("pos", " ".join(coords))
        body.find("inertial").set("diaginertia", " ".join(map(str, inertia)))
        for g in body.findall("geom"):
            g.set("size", f"{x / 2} {y / 2} {z / 2}")


def read_model(path, dims=None):
    path = Path(path).resolve()
    root = ET.parse(path)
    if root.getroot().tag != "mujoco" or any(
        e.tag in ("include", "plugin", "extension", "attach") for e in root.iter()
    ):
        raise ValueError("Expected a standalone trusted MJCF export.")
    if any(
        n.tag != "mesh" or not n.get("file").lower().endswith(".stl")
        for n in root.iter()
        if "file" in n.attrib
    ):
        raise ValueError("Unexpected external assets")
    if dims is None:
        m = mj.MjModel.from_xml_path(str(path))
    else:
        resize_shell(root, dims)
        root.find("compiler").set("assetdir", str(path.parent / "assets"))
        m = mj.MjModel.from_xml_string(ET.tostring(root.getroot(), encoding="unicode"))
    if (m.nq, m.nv, m.njnt, m.neq, m.ntendon, m.na) != (21, 19, 9, 0, 0, 0) or m.nu not in (6, 7):
        raise ValueError("Expected six arm actuators, two free bodies and a slider.")
    if not (
        np.all(m.actuator_trntype == mj.mjtTrn.mjTRN_JOINT) and np.isclose(m.opt.timestep, 0.002)
    ):
        raise ValueError("Wrong solver or actuation")
    return m


def locate(items, suffix):
    found = [i for i, x in enumerate(items) if x.name.endswith(suffix)]
    if len(found) != 1:
        raise ValueError(f"Could not identify unique {suffix}")
    return found[0]


@dataclass(frozen=True)
class Condition:
    """An intervention before reset. A pair always has the SAME mass and starting offsets."""

    kg: float = MASS
    slick: float = SLICK
    resistance: float = YIELD
    dx: float = 0.0
    dy: float = 0.0
    yaw: float = 0.0
    swapped: bool = False
    surface: float | None = None  # primary sliding-shell contact coefficient

    def kind(self, lane):
        return lane ^ int(self.swapped)


class Station:
    def __init__(self, path=XML, dims=None):
        self.dims = SHAPE[0] if dims is None else dims
        self.m = m = read_model(path, dims)
        self.dt = m.opt.timestep
        self.q, self.dof, self.ctrl = channels(m)
        self.unused = np.setdiff1d(np.arange(m.nu), self.ctrl)
        self.pads = np.array(
            [
                locate((m.geom(i) for i in range(m.ngeom)), s + "_finger_pad")
                for s in ("fixed", "moving")
            ]
        )
        self.sources = [m.geom(contact_name("source_" + str(i))).id for i in (0, 1)]
        self.docks = [m.geom(contact_name("dock_" + str(i))).id for i in (0, 1)]
        self.wall = m.geom(contact_name("divider")).id
        self.slide = np.flatnonzero(m.jnt_type == mj.mjtJoint.mjJNT_SLIDE).item()
        self.dent = m.jnt_qposadr[self.slide]
        self.slide_dof = m.jnt_dofadr[self.slide]
        face = m.jnt_bodyid[self.slide]
        shell = m.body_parentid[face]
        rigid = m.geom_bodyid[m.geom(contact_name("rigid")).id]
        self.bodies = ([shell, face], [rigid])
        self.free = m.body_jntadr[[shell, rigid]]
        self.start = m.jnt_qposadr[self.free]
        self.geoms = [
            np.flatnonzero(np.isin(m.geom_bodyid, part) & (m.geom_contype != 0))
            for part in self.bodies
        ]
        self.cargo = np.array([shell, face, rigid])
        self.mass = m.body_mass[self.cargo].copy()
        self.inertia = m.body_inertia[self.cargo].copy()
        self.priority = m.geom_priority[self.geoms[0]].copy()
        self.shell_ref = m.geom_solref[self.geoms[0]].copy()
        self.shell_imp = m.geom_solimp[self.geoms[0]].copy()
        self.shell_mu = m.geom_friction[self.geoms[0]].copy()
        self.setting = Condition()
        self.nominal = m.qpos0.copy()
        self.data = mj.MjData(m)
        if not (
            np.all(m.jnt_type[self.free] == mj.mjtJoint.mjJNT_FREE)
            and np.allclose(self.mass, [MASS / 2, MASS / 2, MASS])
            and np.allclose(m.dof_frictionloss[self.slide_dof], YIELD)
            and np.allclose(m.jnt_axis[self.slide], [0, -1, 0])
            and np.allclose(m.jnt_range[self.slide], [0, 0.008])
            and np.allclose(m.geom_friction[self.pads, 0], GRIPPY)
            and np.allclose(m.geom_friction[self.geoms[1], 0], SLICK)
            and m.geom_priority[self.geoms[1]].min() > m.geom_priority[self.pads].max()
            and np.allclose(m.qpos0[self.start] * 1000, X)
            and np.allclose(m.qpos0[self.start + 1] * 1000, -Y)
            and np.all(m.actuator_trnid[self.unused, 0] == self.slide)
        ):
            raise ValueError("Recheck exported materials, joints, poses and collision priorities.")

    def reset(self, case=None):
        case = case or Condition()
        m = self.m
        d = self.data
        if not (
            0.025 <= case.kg <= 0.22
            and 0.01 <= case.slick <= 1.2
            and 0.35 <= case.resistance <= 30.0
            and abs(case.dx) <= 5
            and abs(case.dy) <= 3
            and abs(case.yaw) <= 10
        ):
            raise ValueError("Out of test range")
        if case.surface is not None and not 0.01 <= case.surface <= 1.2:
            raise ValueError("Invalid surface")
        if case == self.setting:
            mj.mj_resetData(m, d)
            return d
        ratio = case.kg / MASS
        m.body_mass[self.cargo] = self.mass * ratio
        m.body_inertia[self.cargo] = self.inertia * ratio
        m.dof_frictionloss[self.slide_dof] = case.resistance
        m.geom_friction[self.geoms[1], 0] = case.slick
        # The native finger pads have higher priority than the soft shell.
        # The experiment varies the shell material while fixing the contact solver law.
        m.geom_priority[self.geoms[0]] = self.priority if case.surface is None else 4
        shell = self.geoms[0]
        m.geom_friction[shell] = self.shell_mu
        if case.surface is None:
            m.geom_solref[shell] = self.shell_ref
            m.geom_solimp[shell] = self.shell_imp
        else:
            m.geom_friction[shell, 0] = case.surface
            # Keep the effective finger solver law constant while sweeping friction.
            m.geom_solref[shell] = m.geom_solref[self.pads[0]]
            m.geom_solimp[shell] = m.geom_solimp[self.pads[0]]
        m.qpos0[:] = self.nominal
        for lane in (0, 1):
            s = self.start[case.kind(lane)]
            m.qpos0[s] = self.nominal[self.start[lane]] + case.dx / 1000
            m.qpos0[s + 1] += case.dy / 1000
            if case.yaw:
                a = np.deg2rad(case.yaw) / 2
                m.qpos0[s + 3 : s + 7] = [np.cos(a), 0, 0, np.sin(a)]
        mj.mj_setConst(m, d)
        mj.mj_resetData(m, d)
        self.setting = case
        return d

    def commands(self, arm):
        if arm.shape[-1] != 6 or not (
            np.isfinite(arm).all()
            and np.all(arm >= self.m.actuator_ctrlrange[self.ctrl, 0])
            and np.all(arm <= self.m.actuator_ctrlrange[self.ctrl, 1])
        ):
            raise ValueError("Invalid arm commands")
        u = np.zeros((*arm.shape[:-1], self.m.nu))
        u[..., self.ctrl] = arm
        return u
