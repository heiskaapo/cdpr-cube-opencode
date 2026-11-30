"""3D-printable Boltless NEMA 17 Fishing-Wire Spool v2 (Symmetric Sloped Flanges, FDM zero supports).

Identical to `cad/motor_spool.py` (v1) in every dimension, fit, and knot-anchor
feature, with one change:
  - Both sides of the rolling wheel now have the exact same 46-deg conical
    flange slope (6.0 mm radial flare over 6.21 mm axial height), preventing
    fishing wire from climbing over the flat flange side.
  - All other dimensions (Ø20 mm drum root, 8.0 mm straight drum width, Ø32 mm
    flanges, 2.4 mm rims, Ø5.0 mm / 4.5 mm D-shaft bore with 4.0 mm round pilot,
    recessed front knot bay, mushroom bollard, and twin 60-deg Ø2.0 mm feed
    tunnels) are unchanged.

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

import math
import build123d as bd
from bd_materials import metals, plastics
from bd_materials.processes import fdm
from cad import model
import params as P
from reference_frame import reference_bottom_rail, reference_nema17
from stepper_holder import (
    build_motor_cradle,
    build_motor_top_clip,
    build_twist_lock_key,
)

# ---------------------------------------------------------------------------
# Tunable Parametric Dimensions (all in mm — identical defaults to v1)
# ---------------------------------------------------------------------------
SHAFT_D = model.param("shaft_d", 5.0, min=3.0, max=8.0, unit="mm")
SHAFT_FLAT_D = model.param("shaft_flat_d", 4.5, min=2.5, max=7.5, unit="mm")
SHAFT_CLEARANCE = model.param("shaft_clearance", 0.10, min=0.0, max=0.35, unit="mm")
ROUND_PILOT_H = model.param("round_pilot_h", 4.0, min=0.0, max=10.0, unit="mm")

DRUM_OD = model.param("drum_od", 20.0, min=14.0, max=32.0, unit="mm")
FLANGE_OD = model.param("flange_od", 32.0, min=22.0, max=44.0, unit="mm")
DRUM_WIDTH = model.param("drum_width", 8.0, min=4.0, max=16.0, unit="mm")
FLANGE_T = model.param("flange_t", 2.4, min=1.6, max=4.0, unit="mm")
WIRE_HOLE_D = model.param("wire_hole_d", 2.0, min=1.2, max=3.5, unit="mm")

FLARE_ANGLE_DEG = 46.0      # > 45 deg for support-free FDM overhangs (both sides symmetric!)
POCKET_DEPTH = 4.2          # Recessed front knot bay depth
POCKET_ARC_HALF_DEG = 32.0  # Centerline half-angle of rounded arc knot bay


def _cylinder_between(
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    radius: float,
) -> bd.Solid:
    """Create a cylinder of given radius whose axis runs exactly from p0 to p1."""
    v0 = bd.Vector(*p0)
    v1 = bd.Vector(*p1)
    dv = v1 - v0
    length = dv.length
    plane = bd.Plane(origin=v0, z_dir=dv.normalized())
    with bd.BuildPart(plane) as bp:
        bd.Cylinder(
            radius=radius,
            height=length,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        )
    return bp.part.solids()[0]


def build_motor_spool_v2() -> bd.Part:
    """Build the v2 symmetric-slope FDM-printable NEMA 17 spool standing flat on Z = 0."""
    r_bore = SHAFT_D / 2.0 + SHAFT_CLEARANCE
    x_flat = (SHAFT_FLAT_D - SHAFT_D / 2.0) + SHAFT_CLEARANCE
    assert x_flat < r_bore, "shaft_flat_d must be smaller than shaft_d"

    r_drum = DRUM_OD / 2.0
    r_flange = FLANGE_OD / 2.0
    assert r_flange >= r_drum + 3.0, "flange_od must exceed drum_od by at least 6 mm"

    flare_dr = r_flange - r_drum
    tan_flare = math.tan(math.radians(FLARE_ANGLE_DEG))
    flare_h = flare_dr * tan_flare

    # Symmetric 46-deg flange slopes on BOTH bottom and top sides of the drum root
    z_bot_top = FLANGE_T
    z_bot_flare_top = z_bot_top + flare_h
    z_drum_top = z_bot_flare_top + DRUM_WIDTH
    z_flare_top = z_drum_top + flare_h
    z_top = z_flare_top + FLANGE_T

    # 1. Revolved spool body (symmetric analytic cylindrical + twin 46-deg conical faces)
    bot_chamf_w = 0.40
    bot_chamf_h = bot_chamf_w * tan_flare
    with bd.BuildSketch(bd.Plane.XZ) as prof_sk:
        bd.Polygon([
            (0.0, 0.0),
            (r_flange - bot_chamf_w, 0.0),
            (r_flange, bot_chamf_h),
            (r_flange, z_bot_top),
            (r_drum, z_bot_flare_top),
            (r_drum, z_drum_top),
            (r_flange, z_flare_top),
            (r_flange, z_top),
            (0.0, z_top),
        ])
    spool = bd.revolve(prof_sk.sketch, axis=bd.Axis.Z, revolution_arc=360.0)

    # Top outer rim fillet (identical to v1)
    top_flange_rim = spool.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - z_top) < 0.05
        and abs(e.bounding_box().size.X - 2.0 * r_flange) < 0.2
    )
    if top_flange_rim:
        spool = spool.fillet(0.8, top_flange_rim)

    # 2. Recessed front knot bay (unchanged from v1)
    z_pocket_floor = z_top - POCKET_DEPTH
    r_flare_at_floor = r_drum + max(0.0, z_pocket_floor - z_drum_top) / tan_flare
    r_pocket_in = max(r_bore + 2.8, r_drum - 4.4)
    r_pocket_out = min(r_flange - 2.0, r_flare_at_floor - 1.85)
    assert r_pocket_out - r_pocket_in >= 4.5, (
        f"Insufficient radial space for knot bay ({r_pocket_in:.2f}..{r_pocket_out:.2f} mm); "
        "increase flange_od or drum_od"
    )
    r_pocket_mid = 0.5 * (r_pocket_in + r_pocket_out)
    pocket_half_w = 0.5 * (r_pocket_out - r_pocket_in)

    arc_rad = math.radians(POCKET_ARC_HALF_DEG)
    with bd.BuildSketch(bd.Plane.XY) as bay_sk:
        with bd.BuildLine():
            bd.CenterArc(
                (0.0, 0.0),
                r_pocket_out,
                -POCKET_ARC_HALF_DEG,
                2.0 * POCKET_ARC_HALF_DEG,
            )
            bd.Line(
                (r_pocket_out * math.cos(arc_rad), r_pocket_out * math.sin(arc_rad)),
                (r_pocket_in * math.cos(arc_rad), r_pocket_in * math.sin(arc_rad)),
            )
            bd.CenterArc(
                (0.0, 0.0),
                r_pocket_in,
                POCKET_ARC_HALF_DEG,
                -2.0 * POCKET_ARC_HALF_DEG,
            )
            bd.Line(
                (r_pocket_in * math.cos(-arc_rad), r_pocket_in * math.sin(-arc_rad)),
                (r_pocket_out * math.cos(-arc_rad), r_pocket_out * math.sin(-arc_rad)),
            )
        bd.make_face()
        for sign in (-1.0, 1.0):
            cx = r_pocket_mid * math.cos(sign * arc_rad)
            cy = r_pocket_mid * math.sin(sign * arc_rad)
            with bd.Locations((cx, cy)):
                bd.Circle(pocket_half_w)

    bay_cut = bd.extrude(bay_sk.sketch, amount=POCKET_DEPTH + 1.0).moved(
        bd.Pos(0.0, 0.0, z_pocket_floor)
    )
    spool = spool - bay_cut

    # 3. Integral mushroom-topped tie-off bollard post inside the knot bay (unchanged)
    r_post_waist = 1.60
    r_post_cap = 2.00
    r_post_base = 1.95
    z_post_base_top = z_pocket_floor + 0.45
    z_post_cap_bot = z_top - 1.75
    z_post_cap_mid = z_post_cap_bot + (r_post_cap - r_post_waist) * math.tan(math.radians(48.0))
    z_post_top = z_top - 0.50

    with bd.BuildSketch(bd.Plane.XZ) as bollard_sk:
        bd.Polygon([
            (0.0, z_pocket_floor - 0.6),
            (r_post_base, z_pocket_floor - 0.6),
            (r_post_base, z_pocket_floor),
            (r_post_waist, z_post_base_top),
            (r_post_waist, z_post_cap_bot),
            (r_post_cap, z_post_cap_mid),
            (r_post_cap, z_post_top),
            (0.0, z_post_top),
        ])
    bollard = bd.revolve(bollard_sk.sketch, axis=bd.Axis.Z, revolution_arc=360.0).moved(
        bd.Pos(r_pocket_mid, 0.0, 0.0)
    )
    bollard_top_edge = bollard.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - z_post_top) < 0.05
    )
    if bollard_top_edge:
        bollard = bollard.fillet(0.25, bollard_top_edge)

    spool = spool + bollard

    # 4. Twin symmetric tangential wire feed tunnels (drum root -> knot bay floor, unchanged)
    r_tunnel = WIRE_HOLE_D / 2.0
    r_top_tunnel = r_pocket_in + 1.80
    th_top = math.radians(26.0)
    th_bot = math.radians(36.0)
    z_root_exit = z_drum_top - 0.8

    tunnels = []
    for sign in (-1.0, 1.0):
        p_top = bd.Vector(
            r_top_tunnel * math.cos(sign * th_top),
            r_top_tunnel * math.sin(sign * th_top),
            z_pocket_floor,
        )
        p_bot = bd.Vector(
            r_drum * math.cos(sign * th_bot),
            r_drum * math.sin(sign * th_bot),
            z_root_exit,
        )
        axis_dir = (p_top - p_bot).normalized()
        elev_deg = math.degrees(math.asin(axis_dir.Z))
        assert elev_deg >= 48.0, f"Wire feed tunnel elevation {elev_deg:.1f} deg too shallow for FDM"

        p_start = p_bot - axis_dir * 4.0
        p_end = p_top + axis_dir * 0.6
        tunnels.append(_cylinder_between(tuple(p_start), tuple(p_end), r_tunnel))

    spool = spool - tunnels

    # 5. NEMA 17 D-shaft bore with bottom lead-in chamfer & 48-deg round-to-D transition (unchanged)
    with bd.BuildSketch(bd.Plane.XY) as dbore_sk:
        bd.Circle(r_bore)
        with bd.Locations((x_flat + r_bore, 0.0)):
            bd.Rectangle(2.0 * r_bore, 2.5 * r_bore, mode=bd.Mode.SUBTRACT)
    d_bore_cut = bd.extrude(dbore_sk.sketch, amount=z_top + 2.0).moved(bd.Pos(0.0, 0.0, -1.0))

    cuts = [d_bore_cut]
    if ROUND_PILOT_H > 0.05:
        step_dx = r_bore - x_flat
        step_dz = step_dx * math.tan(math.radians(48.0))
        z_trans_top = ROUND_PILOT_H + step_dz
        round_cyl = bd.Cylinder(
            r_bore,
            z_trans_top + 1.5,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        ).moved(bd.Pos(0.0, 0.0, -1.0))
        with bd.BuildSketch(bd.Plane.XZ) as roof_sk:
            bd.Polygon([
                (-r_bore - 1.0, -1.0),
                (r_bore + 1.0, -1.0),
                (r_bore + 1.0, ROUND_PILOT_H),
                (r_bore, ROUND_PILOT_H),
                (x_flat, z_trans_top),
                (-r_bore - 1.0, z_trans_top),
            ])
        roof_prism = bd.extrude(roof_sk.sketch, amount=r_bore + 1.0, both=True)
        round_pilot_cut = round_cyl & roof_prism
        cuts.append(round_pilot_cut)

    bore_ch_r = 0.50
    bore_ch_h = bore_ch_r * math.tan(math.radians(48.0))
    bore_lead = bd.Cone(
        bottom_radius=r_bore + bore_ch_r,
        top_radius=r_bore,
        height=bore_ch_h,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    cuts.append(bore_lead)

    spool = (spool - cuts).clean()

    # Geometry & dimensional checks
    assert len(spool.solids()) == 1, f"motor_spool_v2 must be 1 solid, got {len(spool.solids())}"
    assert spool.is_valid, "motor_spool_v2 geometry is invalid"
    bb = spool.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4, f"Spool bottom must sit on Z=0, got {bb.min.Z}"
    assert abs(bb.max.Z - z_top) < 1e-3, f"Unexpected height {bb.max.Z} vs {z_top}"
    assert abs(bb.size.X - FLANGE_OD) < 1e-2, f"Unexpected OD {bb.size.X} vs {FLANGE_OD}"

    spool.label = "motor_spool_v2"
    spool.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    spool.color = "#e87a24"
    return spool


def _reference_nema17_with_dshaft(body_length: float = P.MOTOR_LEN) -> bd.Compound:
    """Reference NEMA 17 motor with realistic 4.5 mm D-flat on the outer 15 mm of its Ø5 mm shaft."""
    base_motor = reference_nema17(body_length)
    children = [c for c in base_motor.children if c.label != "nema17_shaft"]

    shaft_len = 22.0
    d_flat_len = 15.0
    shaft = bd.Cylinder(
        SHAFT_D / 2.0,
        shaft_len,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    x_cut = SHAFT_FLAT_D - SHAFT_D / 2.0
    flat_cutter = bd.Box(
        SHAFT_D,
        2.0 * SHAFT_D,
        d_flat_len + 1.0,
        align=(bd.Align.MIN, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(x_cut, 0.0, shaft_len - d_flat_len))
    shaft = (shaft - flat_cutter).moved(bd.Pos(0.0, P.MOTOR_BOSS_H + 0.05, 0.0) * bd.Rot(-90, 0, 0))
    shaft.label = "nema17_shaft"
    shaft.material = metals.stainless()
    shaft.color = "#9ea3aa"
    children.append(shaft)

    return bd.Compound(children=children, label="ref_nema17_motor")


@model
def motor_spool_v2():
    """Printable NEMA 17 fishing-wire spool v2 (symmetric 46-deg slopes, zero supports)."""
    return build_motor_spool_v2()


@model
def motor_spool_v2_on_stepper():
    """Symmetric-slope spool v2 mounted on the NEMA 17 stepper motor inside the 30x30 cradle."""
    spool = motor_spool_v2().shape
    z_motor_ctr = P.CRADLE_BASE_T + P.MOTOR_W / 2.0
    y_cradle_front = P.MOTOR_LEN / 2.0 + P.CRADLE_FRONT_T
    y_spool_rear = y_cradle_front + 0.8

    spool_mounted = spool.moved(bd.Pos(0.0, y_spool_rear, z_motor_ctr) * bd.Rot(-90, 0, 0))
    spool_mounted.label = "motor_spool_v2"

    cradle = build_motor_cradle()
    key_l = build_twist_lock_key().moved(bd.Pos(-P.TWIST_KEY_X, 0.0, 0.0))
    key_l.label = "twist_lock_key_left"
    key_r = build_twist_lock_key().moved(bd.Pos(P.TWIST_KEY_X, 0.0, 0.0))
    key_r.label = "twist_lock_key_right"
    top_clip = build_motor_top_clip()

    rail = reference_bottom_rail(length=150.0)
    motor = _reference_nema17_with_dshaft(P.MOTOR_LEN).moved(
        bd.Pos(0.0, P.MOTOR_LEN / 2.0, z_motor_ctr)
    )

    return bd.Compound(
        children=[spool_mounted, cradle, key_l, key_r, top_clip, rail, motor],
        label="motor_spool_v2_on_stepper_assembly",
    )


if __name__ == "__main__":
    motor_spool_v2()
    motor_spool_v2_on_stepper()
