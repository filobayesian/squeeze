"""Passive folding sleeve for the isolated fragility demonstration.

The SO-101, the bench and the parked package come from the Cyberwave export.
Two extra passive joints model shortening of a scored sleeve under gravity.
There is no carton controller. The material law can only dissipate energy.
"""

from dataclasses import dataclass
from pathlib import Path
import xml.etree.ElementTree as ET

import mujoco as mj
import numpy as np

from design import BARRIER, FLOOR, MASS, X, Y
from engine import Feedback, TICK
from fixed import FixedJaw
from instrument import DOCK, FIXED, MOVING, PADS, SOURCE, STRAY, WALL, Meter
from physics import digest, state
from planner import Planner
from plant import XML, contact_name, resize_shell
from regrasp import Regrasp

DIMS = (24, 23, 51)  # mm at the wider grip band
GRAMS, MU = 150, 0.70
DT = 0.002
WAIT = 160  # extra control periods at the source, same for all pickups
INTEGRATION = mj.mjtState.mjSTATE_INTEGRATION
WEIGHTS = Path(__file__).resolve().parents[2] / "Squeeze/results/band-observer.npz"
LAW = dict(
    onset_mm=0.85,
    yield_mm=1.0,
    residual=0.08,
    support_N=2.0,
    folded_N=0.02,
    base_mm=10.0,
    rib_mm=0.3,
    width_mm=18.0,
    travel_mm=19.5,
    wait=WAIT,
)
HEIGHT = DIMS[-1]
# A crush is an observed loss of at least half the height. The onset of
# yielding by itself never earns this label.
CRUSH = HEIGHT / 2


def model_xml():
    """Build two lower contact blocks, an intermediate rib and a moving lid."""
    root = ET.parse(XML)
    resize_shell(root, (24, 22, HEIGHT))
    body = root.find('.//body[@name="shell__case"]')
    face = body.find("body")
    face.find("joint").attrib.update(
        range="0 0.0035", solreflimit="0.005 1", solimplimit=".99 .9999 .0002"
    )

    def vector(v):
        return " ".join(map(str, v))

    def plate(node, dims, center, mass):
        x, y, z = np.asarray(dims) * 0.001
        xyz = vector(np.asarray(center) * 0.001)
        inertia = mass * np.array([y * y + z * z, z * z + x * x, x * x + y * y]) / 12
        node.find("inertial").attrib.update(
            mass=str(mass), pos=xyz, diaginertia=vector(inertia)
        )
        for g in node.findall("geom"):
            g.attrib.update(size=vector([x / 2, y / 2, z / 2]), pos=xyz)

    base = LAW["base_mm"]
    for sign, part in ((-1, body), (1, face)):
        plate(part, (24, 9, base), (0, sign * 7, (base - HEIGHT) / 2), MASS * 0.74 / 2)
    pieces = [body, face]
    parent = body
    for i, name in enumerate(("rib", "lid")):
        node = ET.SubElement(parent, "body", name="sleeve__" + name)
        ET.SubElement(
            node,
            "joint",
            name="sleeve__fold_" + name,
            type="slide",
            axis="0 0 -1",
            range="0 " + str(LAW["travel_mm"] / 1000),
            frictionloss=str(LAW["support_N"]),
            damping=str((2 - i) * 1.5),
            solreffriction="0.004 1",
            solimpfriction=".999 .9999 .0002",
            solreflimit="0.005 1",
            solimplimit=".99 .9999 .0002",
        )
        ET.SubElement(node, "inertial")
        attributes = dict(
            name="sleeve__" + name + "_contact", type="box", friction="0.6 0.6 0.01"
        )
        ET.SubElement(node, "geom", **attributes).set("class", "collision")
        z = base - HEIGHT / 2 + (HEIGHT - base) * (i + 1) / 2 - LAW["rib_mm"] / 2
        plate(node, (24, LAW["width_mm"], LAW["rib_mm"]), (0, 0, z), MASS * 0.26 / 2)
        for previous in pieces:
            ET.SubElement(
                root.find("contact"),
                "exclude",
                body1=previous.get("name"),
                body2=node.get("name"),
            )
        pieces.append(node)
        parent = node
    return root


def soften(peak_mm):
    """Irreversible loss of support from lateral compression, independent of the action."""
    return float(
        min(
            1, max(0, (peak_mm - LAW["onset_mm"]) / (LAW["yield_mm"] - LAW["onset_mm"]))
        )
    )


@dataclass
class Rollout:
    q: np.ndarray
    u: np.ndarray
    contact: np.ndarray
    normal: np.ndarray
    depth: np.ndarray
    dt: float

    @property
    def heights(self):
        return HEIGHT - self.q[:, 14:16].sum(axis=1) * 1000

    @property
    def wall(self):
        return self.q[:, 13] * 1000

    def envelope(self):
        """Union of the actual base, rib and lid in world space, in mm."""
        q = self.q
        w, a, b, c = q[:, 9:13].T
        col_y = np.column_stack(
            (2 * (a * b - w * c), 1 - 2 * (a * a + c * c), 2 * (b * c + w * a))
        )
        col_z = np.column_stack(
            (2 * (a * c + w * b), 2 * (b * c - w * a), 1 - 2 * (a * a + b * b))
        )
        row_z = np.column_stack((2 * (a * c - w * b), col_y[:, 2], col_z[:, 2]))
        row_y = np.column_stack((2 * (a * b + w * c), col_y[:, 1], col_z[:, 1]))
        origin = 1000 * q[:, 6:9]
        h = self.heights
        middle = (
            origin
            - self.wall[:, None] * 0.5 * col_y
            + (h - HEIGHT)[:, None] * 0.5 * col_z
        )
        bottom, over = np.full(len(q), np.inf), np.zeros(len(q), bool)
        base = LAW["base_mm"]
        for y, z, width, thickness in [
            (-0.5 * self.wall, (base - HEIGHT) / 2, DIMS[1] - self.wall, base),
            (
                0.0,
                base / 2 - 1000 * q[:, 14] - LAW["rib_mm"] / 2,
                LAW["width_mm"],
                LAW["rib_mm"],
            ),
            (0.0, h - HEIGHT / 2 - LAW["rib_mm"] / 2, LAW["width_mm"], LAW["rib_mm"]),
        ]:
            center = (
                origin
                + np.asarray(y)[..., None] * col_y
                + np.asarray(z)[..., None] * col_z
            )

            def radius(row):
                return (
                    np.abs(row[:, 0]) * DIMS[0]
                    + np.abs(row[:, 1]) * width
                    + np.abs(row[:, 2]) * thickness
                ) * 0.5

            bottom = np.minimum(bottom, center[:, 2] - radius(row_z) - FLOOR)
            over |= np.abs(center[:, 1]) <= 4 + radius(row_y)
        return middle, bottom, over, np.degrees(np.arccos(np.clip(col_z[:, 2], -1, 1)))

    def write(self, file):
        np.savez_compressed(file, **vars(self))


class Sleeve:
    """One free-standing package. Observer gets 280 rows of six joint ticks."""

    def __init__(self):
        root = model_xml()
        root.find("compiler").set("assetdir", str(XML.parent / "assets"))
        self.m = m = mj.MjModel.from_xml_string(
            ET.tostring(root.getroot(), encoding="unicode")
        )
        self.data = mj.MjData(m)
        ref = Regrasp()
        self.path = ref.world.libraries[0]
        self.skip = ref.skip
        self.pads = ref.st.pads
        self.sources = [m.geom(contact_name("source_" + str(i))).id for i in [0, 1]]
        self.docks = [m.geom(contact_name("dock_" + str(i))).id for i in [0, 1]]
        self.wall = m.geom(contact_name("divider")).id
        self.geoms = [
            np.array(
                [
                    m.geom(k).id
                    for k in (
                        "shell__case_shell",
                        "shell__face_shell",
                        "sleeve__rib_contact",
                        "sleeve__lid_contact",
                    )
                ]
            ),
            np.array([m.geom(contact_name("rigid")).id]),
        ]
        self.cargo = m.geom_bodyid[np.concatenate(self.geoms)]
        self.mass = m.body_mass[self.cargo].copy()
        self.inertia = m.body_inertia[self.cargo].copy()
        self.flags = Meter(self, 0, 0).flags
        self.slide = m.joint("shell__dent").id
        self.lat = int(m.jnt_dofadr[self.slide])
        self.axial = slice(self.lat + 1, self.lat + 3)
        if (m.nq, m.njnt, m.nu, m.neq) != (23, 11, 7, 0) or not np.array_equal(
            m.jnt_qposadr[7:10], [13, 14, 15]
        ):
            raise ValueError("Unexpected folding sleeve layout")
        self.release = None

    def scene(self):
        return dict(
            xml=ET.tostring(model_xml().getroot(), encoding="unicode"),
            dims=list(DIMS),
            cargo=self.cargo,
            geoms=self.geoms,
            flags=[self.flags],
            start=[6, 16],
            dent=13,
            slide_dof=self.lat,
            law=LAW,
        )

    def _material(self, damage):
        # Only nonnegative resistance coefficients change. The carton never
        # receives a drive signal, prescribed trajectory, impulse or pose edit.
        self.m.dof_frictionloss[self.lat] = self.strength * (
            1 - (1 - LAW["residual"]) * damage
        )
        self.m.dof_frictionloss[self.axial] = (
            LAW["support_N"] * (1 - damage) + LAW["folded_N"] * damage
        )

    def probe(self, strength, grams=GRAMS, mu=MU):
        m, d = self.m, self.data
        self.release = None
        if not (0.9 <= strength <= 6 and 55 <= grams <= 180 and 0.155 <= mu <= 0.85):
            raise ValueError("Outside the sleeve test range")
        self.strength = strength
        ratio = grams / 1000 / MASS
        m.body_mass[self.cargo] = self.mass * ratio
        m.body_inertia[self.cargo] = self.inertia * ratio
        for g in self.geoms[0]:
            m.geom_priority[g] = 4
            m.geom_friction[g, 0] = mu
            m.geom_solref[g] = m.geom_solref[self.pads[0]]
            m.geom_solimp[g] = m.geom_solimp[self.pads[0]]
        self._material(0.0)
        m.opt.timestep = DT
        mj.mj_setConst(m, d)
        mj.mj_resetData(m, d)
        p = self.path
        ctrl = Planner(p.entry, p.N, p.turn, p.finish, down=p.down, encoder=WEIGHTS)
        ctrl.select_lane(0)
        feedback = Feedback(ctrl, 0)
        feedback.rise = p.rise
        trace = self._run(
            np.vstack((p.pre, p.rise, p.withdraw)), len(p.pre), feedback, 0.0, 1
        )
        self.probe_peak = max(0.0, float(trace.wall.max()))
        self.packet = np.rint(np.asarray(feedback.obs[:280]) / TICK).astype("int16")
        self.release = state(m, d, INTEGRATION)
        self.fingerprint = digest(m, d)
        self.first = self.assess(trace, probe=True)
        return trace

    def pick(self, angle, sub=1, *, commands=None, support=True):
        if self.release is None or not self.first["safe"]:
            raise ValueError("A safe test lift is required")
        if not 5 <= angle <= 56 or sub not in (1, 2, 4, 8):
            raise ValueError("Grip or time step outside the experiment")
        mj.mj_setState(self.m, self.data, self.release, INTEGRATION)
        if digest(self.m, self.data) != self.fingerprint:
            raise RuntimeError("Could not restore the post-probe state")
        self._material(soften(self.probe_peak))
        p = self.path
        ctrl = FixedJaw(p.entry, p.N + WAIT, p.turn, p.finish, down=p.down, value=angle)
        feedback = Feedback(ctrl, 1)
        pause = np.repeat(p.rise[:1], WAIT * 5, axis=0)
        u = np.vstack((p.pre[self.skip :], pause, p.rise, p.carry))
        if commands is not None:
            if commands.shape != u.shape or not np.array_equal(
                commands[:, :5], u[:, :5]
            ):
                raise ValueError("Unexpected motion")
            u, feedback = commands.copy(), None
        return self._run(
            u, len(p.pre) - self.skip, feedback, self.probe_peak, sub, support=support
        )

    def _run(self, u, start, feedback, peak, sub, *, support=True):
        m, d = self.m, self.data
        dt = DT / sub
        m.opt.timestep = dt
        n = len(u) * sub
        q = np.empty((n, m.nq))
        normal = np.zeros((n, 2))
        bits = np.empty(n, dtype=np.uint8)
        depth = np.zeros(n)
        wrench = np.empty(6)
        damage = soften(peak)
        self._material(damage)
        time = d.time
        for i in range(n):
            if i % (5 * sub) == 0:
                k = i // sub
                d.ctrl[:] = u[k]
                if feedback is not None and k >= start:
                    d.ctrl[5] = feedback(d.qpos[:6])
                    if (
                        getattr(feedback.policy, "lower", 0)
                        and feedback.policy.abort >= 0
                        and feedback.i <= feedback.policy.N
                    ):
                        feedback.lower_to_source(d.ctrl, np.arange(5))
                    u[k : k + 5] = d.ctrl
            mj.mj_step(m, d)
            q[i] = d.qpos
            if d.actuator_force[6] or d.ctrl[6]:
                raise RuntimeError("Object actuator used")
            g = d.contact.geom
            flags = self.flags[g[:, 0], g[:, 1]]
            bits[i] = np.bitwise_or.reduce(flags)
            if bits[i] & PADS:
                for j, flag in enumerate(flags):
                    if flag not in (FIXED, MOVING):
                        continue
                    mj.mj_contactForce(m, d, j, wrench)
                    normal[i, flag - 1] += wrench[0]
                    depth[i] = max(depth[i], -d.contact.dist[j] * 1000)
            if support and 1000 * q[i, 13] > peak:
                peak = 1000 * q[i, 13]
                value = soften(peak)
                if value != damage:
                    self._material(value)
                    damage = value
        if (
            d.warning.number.any()
            or not np.isfinite(q).all()
            or abs(d.time - time - dt * n) > 1e-8
        ):
            raise RuntimeError("Invalid integration")
        if (
            d.xfrc_applied.any()
            or d.qfrc_applied.any()
            or not np.array_equal(u[::5].repeat(5, axis=0), u)
        ):
            raise RuntimeError("Unexpected motor command or external force")
        return Rollout(q, u, bits, normal, depth, dt)

    def assess(self, t, probe=False):
        p = self.path
        sub = round(DT / t.dt)
        origin = 0 if probe else self.skip
        after = (p.np + (0 if probe else WAIT * 5) - origin) * sub
        center, z, over, tilt = t.envelope()
        b = t.contact
        hold = slice(-200 * sub, None)
        held = t.normal.min(axis=1) > 0.01
        j = np.flatnonzero(z > 2)
        lift = int(j[0]) if len(j) else len(z)
        source = (b & SOURCE) != 0
        on_dock = (b & DOCK) != 0
        land = np.flatnonzero(
            (source if probe else on_dock) & (np.arange(len(z)) > lift)
        )
        k = int(land[0]) if len(land) else len(z)
        continuous = bool(held[lift:k].all())
        free = not np.any(b[hold] & PADS)
        error = float(np.linalg.norm(center[-1, :2] - [X[0], -Y if probe else Y]))
        stable = bool(
            error <= 15
            and abs(z[-1]) <= 1
            and tilt[-1] <= 10
            and np.max(np.ptp(center[hold], axis=0)) < 0.5
        )
        spike = bool(t.normal.max() > 20 or t.depth.max() > 2)
        h = t.heights
        crush = np.flatnonzero(h <= CRUSH)
        wall = np.flatnonzero(t.wall >= 1)
        contact = int(b[wall[0]]) if len(wall) else 0

        def timing(hits):
            return float((hits[0] + 1) * t.dt) if len(hits) else None

        values = dict(
            wall_mm=float(t.wall.max()),
            final_height_mm=float(h[-1]),
            min_height_mm=float(h.min()),
            peak_N=float(t.normal.max()),
            peak_penetration_mm=float(t.depth.max()),
            final_tilt_deg=float(tilt[-1]),
            landing_error_mm=error,
            wall_limit_s=timing(wall),
            crush_s=timing(crush),
            contact_spike=spike,
            both_at_limit=(contact & PADS) == PADS,
            source_at_limit=bool(contact & SOURCE),
            both_at_crush=bool(len(crush) and (b[crush[0]] & PADS) == PADS),
            source_at_crush=bool(len(crush) and b[crush[0]] & SOURCE),
            at_source=bool(np.all(source[hold])),
            on_green=bool(np.all(on_dock[hold])),
            released=free,
            highest_mm=float(z.max()),
            continuous_hold=continuous,
        )
        damage = len(wall) > 0 or len(crush) > 0
        if probe:
            clean = bool(free and np.all(source[hold]) and t.q[hold, 5].min() > 0.45)
            ok = bool(
                clean
                and stable
                and not damage
                and z.max() < 5
                and not np.any(b & (STRAY | WALL | DOCK))
                and continuous
                and not spike
            )
            return dict(**values, clear=clean, safe=ok)
        bridge = float(z[after + p.cross * sub])
        crossed = np.any((np.abs(center[:, 1]) <= 4) & held)
        over[:after] = False
        clearance = bool(np.any(over) and z[over].min() > BARRIER - FLOOR)
        early = (
            not len(land) or k >= (p.start + 5 * (p.N + WAIT + p.turn) - origin) * sub
        )
        if len(crush):
            grade = "crushed"
        elif damage:
            grade = "dented"
        elif np.any(b & WALL):
            grade = "divider"
        elif np.any(b & STRAY):
            grade = "other contact"
        elif not crossed:
            grade = "slipped" if z.max() >= 5 else "no lift"
        elif not clearance:
            grade = "clearance"
        elif not free:
            grade = "still held"
        elif not (
            stable
            and np.all(on_dock[hold])
            and bridge > BARRIER - FLOOR
            and center[after:, 1].max() > 10
        ):
            grade = "off target"
        elif not continuous:
            grade = "lost contact"
        elif early:
            grade = "early opening"
        elif spike:
            grade = "contact spike"
        else:
            grade = "intact"
        a = after + int(p.lift_t[3]) * sub
        f = after + int(p.nl + p.post_t[1]) * sub
        squeeze = (p.start - origin + WAIT * 5) * sub
        return dict(
            **values,
            outcome=grade,
            bridge_mm=bridge,
            held_N=float(t.normal[a:f].mean()),
            squeeze_N=float(t.normal[:squeeze].mean(axis=1).max()),
            squeezed_on_white=bool(
                len(crush) and crush[0] < squeeze and source[crush[0]]
            ),
        )
