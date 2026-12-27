"""Force-dependent permanent set on a native MuJoCo flex.

The arm, divider, pads and table are the Cyberwave export. Only the carton
is exchanged. MuJoCo owns every vertex, contact force and position update.
There are no carton motors, programmed motions or vertical collapse joints.
"""

from dataclasses import dataclass
import hashlib
from pathlib import Path
import xml.etree.ElementTree as ET

import mujoco as mj
import numpy as np

from design import BARRIER, FLOOR, X, Y
from engine import Feedback, TICK
from instrument import DOCK, FIXED, MOVING, PADS, SOURCE, STRAY, WALL
from physics import state
from planner import Planner
from plant import XML, contact_name
from probe import release
from regrasp import Regrasp

DIMS = (24, 22, 45)
GRAMS, MU = 100, 0.70
DT = 0.001
WAIT = 410  # control periods at 100 Hz before raising the arm
INTEGRATION = mj.mjtState.mjSTATE_INTEGRATION
WEIGHTS = Path(__file__).resolve().parents[2] / "Squeeze/results/band-observer.npz"
LAW = dict(
    dt=DT,
    radius_mm=1.5,
    reference_s=0.009,
    reference_N=3.0,
    relaxation_s=0.003,
    min_fraction=0.28,
    wait=WAIT,
    settle=20,
    early=120,
    closing_rad_s=0.08,
    encoder_stop=-0.152,
    min_target=-0.170,
    open_step=0.0045,
    dent_mm=0.5,
    crush_mm=11.0,
    torque_min=120,
    torque_max=380,
)
WIDTH = DIMS[1]
RADIUS = LAW["radius_mm"]


def model_xml():
    """Free 2 x 2 x 3 grid. Twelve mass nodes and twelve tetrahedra."""
    root = ET.parse(XML)
    world = root.find("worldbody")
    world.remove(root.find('.//body[@name="shell__case"]'))
    root.find("actuator").remove(root.find('.//motor[@name="shell__dent_ctrl"]'))
    root.find("contact").remove(root.find('.//exclude[@body1="shell__case"]'))
    root.find("option").attrib.update(
        timestep=str(DT), solver="Newton", tolerance="1e-8"
    )
    grid = (2, 2, 3)
    sep = (np.asarray(DIMS) - 2 * RADIUS) / 1000 / (np.array(grid) - 1)
    center = f"-0.010 -0.077 {(FLOOR+DIMS[2]*.5+.02)/1000}"
    flex = ET.SubElement(
        world,
        "flexcomp",
        name="carton",
        type="grid",
        count="2 2 3",
        spacing=" ".join(map(str, sep)),
        radius=str(RADIUS / 1000),
        dim="3",
        pos=center,
        dof="full",
        mass=str(GRAMS / 1000),
    )
    ET.SubElement(
        flex,
        "contact",
        selfcollide="none",
        condim="3",
        priority="4",
        solref=".010 1",
        solimp=".95 .99 .001",
        friction=f"{MU} .005 .005",
        activelayers="1",
    )
    ET.SubElement(
        flex,
        "edge",
        equality="true",
        solref=f"{LAW['reference_s']} 1",
        solimp=".91 .91 .001",
    )
    return root


def retain_set(rest, length, limit, load, strength, dt):
    """Only take up existing compression under a two-finger overload.

    rest, length and limit are per-edge lengths in metres. Only transverse
    edges have a lower bound smaller than their original length. The rule
    updates rest lengths AFTER the solver sample. Each update lies between
    the old rest length and the actual shorter length. It cannot pull an
    uncompressed edge inward, even with arbitrarily large loads.
    """
    if load <= strength:
        return
    rate = (1 - strength / load) * (1 - np.exp(-dt / LAW["relaxation_s"]))
    rest[:] = np.maximum(limit, rest + rate * np.minimum(0, length - rest))


@dataclass
class Rollout:
    # Each row describes the pose at the START of a solver interval, the
    # forces computed there, then the retained widths after that sample.
    q: np.ndarray
    u: np.ndarray
    contact: np.ndarray
    normal: np.ndarray
    depth: np.ndarray
    vertices: np.ndarray
    widths: np.ndarray
    rest: np.ndarray
    torque: np.ndarray
    dt: float
    opening: int

    @property
    def pinch(self):
        return self.normal.min(axis=1)

    @property
    def wall(self):
        return np.maximum(0, WIDTH - self.rest.min(axis=1))

    @property
    def width(self):
        return self.widths.min(axis=1)

    def envelope(self):
        """Actual surface extent including the MuJoCo flex collision radius."""
        v = self.vertices
        center = v.mean(axis=1)
        bottom = v[:, :, 2].min(axis=1) - RADIUS - FLOOR
        over = (v[:, :, 1].min(axis=1) - RADIUS <= 4) & (
            v[:, :, 1].max(axis=1) + RADIUS >= -4
        )
        up = (v[:, 2::3] - v[:, ::3]).mean(axis=1)
        tilt = np.degrees(
            np.arccos(np.clip(up[:, 2] / np.linalg.norm(up, axis=1), -1, 1))
        )
        return center, bottom, over, tilt

    def write(self, file):
        np.savez_compressed(file, **vars(self))


class Sleeve:
    """One free flex in lane zero. The policy sees only encoder ticks."""

    def __init__(self):
        root = model_xml()
        root.find("compiler").set("assetdir", str(XML.parent / "assets"))
        self.m = m = mj.MjModel.from_xml_string(
            ET.tostring(root.getroot(), encoding="unicode")
        )
        self.data = d = mj.MjData(m)
        mj.mj_forward(m, d)
        if (m.nq, m.nu, m.nflex, m.nflexvert, m.nflexelem, m.neq) != (
            49,
            6,
            1,
            12,
            12,
            1,
        ) or not np.array_equal(m.actuator_trnid[:, 0], np.arange(6)):
            raise ValueError("Check SO-101 motors and free flex layout")
        self.v0 = d.flexvert_xpos.copy()
        self.original = m.flexedge_length0.copy()
        edge = m.flex_edge
        diff = self.v0[edge[:, 0]] - self.v0[edge[:, 1]]
        # A floor on compressed rest lengths avoids driving the material to
        # zero thickness. Edges in the original x-z planes remain elastic.
        self.limit = self.original.copy()
        mask = np.abs(diff[:, 1]) > 1e-5
        self.limit[mask] = np.sqrt(
            self.original[mask] ** 2
            - (1 - LAW["min_fraction"] ** 2) * diff[mask, 1] ** 2
        )
        self.side = np.flatnonzero(
            mask & (np.linalg.norm(diff[:, [0, 2]], axis=1) < 1e-5)
        )
        assert len(self.side) == 6 and np.allclose(
            self.original[self.side] * 1000 + 2 * RADIUS, WIDTH
        )
        ref = Regrasp()
        self.path = ref.world.libraries[0]
        # Allow the compliant carton to settle on green before unclamping.
        self.path.turn += LAW["settle"]
        self.path.finish += LAW["settle"]
        self.skip = ref.skip
        self.flags = np.full(m.ngeom, STRAY, dtype=np.uint8)
        for name, value in [
            ("so101__fixed_finger_pad", FIXED),
            ("so101__moving_finger_pad", MOVING),
            (contact_name("source_0"), SOURCE),
            (contact_name("dock_0"), DOCK),
            (contact_name("divider"), WALL),
        ]:
            self.flags[m.geom(name).id] = value
        self.wrench = np.empty(6)
        self.default_cap = m.actuator_forcerange[5, 0]
        self.release = None

    def scene(self):
        return dict(
            xml=ET.tostring(model_xml().getroot(), encoding="unicode"),
            dims=list(DIMS),
            flags=[self.flags],
            dentLimit=LAW["dent_mm"],
            law=LAW,
            flex=dict(
                side=self.side,
                edges=self.m.flex_edge,
                limit=self.limit,
                elements=self.m.flex_elem.reshape(-1, 4),
                rest=self.original,
            ),
        )

    def _sample(self):
        c = self.data.contact
        bits = 0
        left = right = depth = 0.0
        for j, (a, b) in enumerate(c.geom):
            if a >= 0 and b >= 0:
                continue
            k = max(a, b)
            flag = self.flags[k] if k >= 0 else STRAY
            bits |= flag
            if flag in (FIXED, MOVING):
                mj.mj_contactForce(self.m, self.data, j, self.wrench)
                if flag == FIXED:
                    left += self.wrench[0]
                else:
                    right += self.wrench[0]
                depth = max(depth, -c.dist[j] * 1000)
        return left, right, bits, depth

    def probe(self, strength):
        if not np.isfinite(strength) or not 0.9 <= strength <= 6:
            raise ValueError("Outside the carton test range")
        m, d = self.m, self.data
        self.release = None
        self.strength = float(strength)
        m.flexedge_length0[:] = self.original
        m.actuator_forcerange[5, 0] = self.default_cap
        # One material parameter sets both yield and initial compliance.
        # This correlation is an assumption and makes strength inferable.
        m.eq_solref[0, 0] = LAW["reference_s"] * (LAW["reference_N"] / strength) ** 0.5
        m.opt.timestep = DT
        mj.mj_resetData(m, d)
        p = self.path
        ctrl = Planner(p.entry, p.N, p.turn, p.finish, down=p.down, encoder=WEIGHTS)
        ctrl.select_lane(0)
        feedback = Feedback(ctrl, 0)
        feedback.rise = p.rise
        trace = self._run(
            np.vstack((p.pre, p.rise, p.withdraw))[::5, :6].copy(), feedback=feedback
        )
        self.packet = np.rint(np.asarray(feedback.obs[:280]) / TICK).astype("int16")
        self.release = state(m, d, INTEGRATION)
        self.saved = m.flexedge_length0.copy()
        self.fingerprint = self._digest()
        self.first = self.assess(trace, probe=True)
        return trace

    def _digest(self):
        return hashlib.sha256(
            state(self.m, self.data, INTEGRATION).tobytes()
            + self.m.flexedge_length0.tobytes()
        ).hexdigest()

    def pick(self, cap, sub=1, *, commands=None, plastic=True, open_after=None):
        """Motor torque cap in mN m. Optional early opening depends on time only."""
        if self.release is None or not self.first["safe"]:
            raise ValueError("A safe probe is required")
        if not LAW["torque_min"] <= cap <= LAW["torque_max"] or sub not in (1, 2, 4, 8):
            raise ValueError("Grip or timestep outside the experiment")
        if open_after is not None and (
            commands is not None or not 0 <= open_after < WAIT
        ):
            raise ValueError("Specify a release control tick within the squeeze")
        m, d, p = self.m, self.data, self.path
        m.opt.timestep = DT / sub
        m.actuator_forcerange[5, 0] = self.default_cap
        mj.mj_setState(m, d, self.release, INTEGRATION)
        m.flexedge_length0[:] = self.saved
        if self._digest() != self.fingerprint:
            raise RuntimeError("Could not restore release")
        u = np.vstack(
            (
                p.pre[self.skip :: 5, :6],
                np.repeat(p.rise[:1, :6], WAIT, axis=0),
                p.rise[::5, :6],
                p.carry[::5, :6],
            )
        )
        if commands is not None:
            if (
                commands.shape != u.shape
                or not np.array_equal(commands[:, :5], u[:, :5])
                or not np.isfinite(commands).all()
            ):
                raise ValueError("Unexpected arm motion")
            u = commands.copy()
        return self._run(
            u,
            cap=cap,
            replay=commands is not None,
            plastic=plastic,
            open_after=open_after,
        )

    def _run(
        self, u, feedback=None, cap=None, replay=False, plastic=True, open_after=None
    ):
        m, d, p = self.m, self.data, self.path
        dt = m.opt.timestep
        steps = round(0.01 / dt)
        n = steps * len(u)
        start = (p.start - (0 if feedback else self.skip)) // 5
        data = Rollout(
            np.empty((n, m.nq)),
            u,
            np.empty(n, dtype=np.uint8),
            np.empty((n, 2)),
            np.empty(n),
            np.empty((n, 12, 3)),
            np.empty((n, 6)),
            np.empty((n, 6)),
            np.empty(n),
            dt,
            -1,
        )
        widths = m.flexedge_length0
        pos = p.entry
        begin = d.time
        for k, row in enumerate(u):
            i = k - start
            if i >= 0 and feedback:
                row[5] = feedback(d.qpos[:6])
                if (
                    feedback.policy.lower
                    and feedback.policy.abort >= 0
                    and feedback.i <= p.N
                ):
                    feedback.lower_to_source(row, np.arange(5))
            elif i >= 0:
                if i == 0:
                    m.actuator_forcerange[5, 0] = -cap / 1000
                if not replay:
                    jaw = np.rint(d.qpos[5] / TICK) * TICK
                    # Encoder-only travel guard. It opens the arm if the
                    # fingers nearly meet. It never writes to the carton.
                    if (
                        data.opening < 0
                        and i < WAIT
                        and (jaw <= LAW["encoder_stop"] or i == open_after)
                    ):
                        data.opening = k
                    if data.opening >= 0:
                        pos = min(0.49, pos + LAW["open_step"])
                    elif i >= WAIT + p.N + p.turn:
                        if i == WAIT + p.N + p.turn:
                            rel = jaw
                        pos = release(rel, i - WAIT - p.N, p.turn, p.finish)
                    elif i < WAIT - 30:
                        pos = max(
                            LAW["min_target"],
                            p.entry - LAW["closing_rad_s"] * 0.01 * (i + 1),
                        )
                    row[5] = pos
            d.ctrl[:] = row
            for j in range(k * steps, (k + 1) * steps):
                data.q[j] = d.qpos
                mj.mj_step(m, d)
                left, right, bits, depth = self._sample()
                data.normal[j] = [left, right]
                data.contact[j] = bits
                data.depth[j] = depth
                data.torque[j] = d.actuator_force[5]
                if plastic:
                    retain_set(
                        widths,
                        d.flexedge_length,
                        self.limit,
                        min(left, right),
                        self.strength,
                        dt,
                    )
                data.vertices[j] = d.flexvert_xpos
                data.widths[j] = d.flexedge_length[self.side]
                data.rest[j] = widths[self.side]
        data.vertices *= 1000
        data.widths[:] = data.widths * 1000 + 2 * RADIUS
        data.rest[:] = data.rest * 1000 + 2 * RADIUS
        if (
            d.warning.number.any()
            or not np.isfinite(data.q).all()
            or abs(d.time - begin - n * dt) > 1e-8
        ):
            raise RuntimeError("Invalid integration")
        if d.xfrc_applied.any() or d.qfrc_applied.any():
            raise RuntimeError("External force applied")
        return data

    def assess(self, t, probe=False):
        p = self.path
        sub = round(0.002 / t.dt)
        origin = 0 if probe else self.skip
        after = (p.np + (0 if probe else WAIT * 5) - origin) * sub
        center, z, over, tilt = t.envelope()
        b = t.contact
        hold = slice(-200 * sub, None)
        held = t.pinch > 0.01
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
        wall = t.wall
        crush = np.flatnonzero((wall >= LAW["crush_mm"]) & (t.width <= WIDTH / 2))
        dent = np.flatnonzero(wall >= LAW["dent_mm"])
        contact = int(b[dent[0]]) if len(dent) else 0
        load = t.pinch
        over_limit = np.flatnonzero(load > self.strength)

        def timing(hits):
            return float(hits[0] * t.dt) if len(hits) else None

        values = dict(
            wall_mm=float(wall.max()),
            final_width_mm=float(t.width[-1]),
            min_width_mm=float(t.width.min()),
            peak_N=float(t.normal.max()),
            pinch_N=float(load.max()),
            peak_penetration_mm=float(t.depth.max()),
            peak_tilt_deg=float(tilt.max()),
            final_tilt_deg=float(tilt[-1]),
            landing_error_mm=error,
            wall_limit_s=timing(dent),
            overload_s=timing(over_limit),
            overload_duration_s=float(len(over_limit) * t.dt),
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
            continuous_hold=bool(len(j) and continuous),
            opened_s=float(t.opening * 0.01) if t.opening >= 0 else None,
        )
        damage = len(dent) > 0 or len(crush) > 0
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
            squeeze_N=float(load[:squeeze].max()),
            squeezed_on_white=bool(
                len(crush) and crush[0] < squeeze and source[crush[0]]
            ),
        )
