"""5-Size 30x30 Arch-Hole Wire-Guide Snap Clip Fit Pack (FDM, Zero Supports).

Eliminates the external protruding ring: the fishing wire routes directly through
the strongly reinforced U-arch hole formed between the two snap legs, sitting right
against the 3030 rail with zero cantilever leverage.

Key features:
  - 5 progressive snap-clip snugness levels (V1 mild -> V5 tightest), marked with
    1..5 recessed dots along the reinforced arch crown.
  - Strongly supported arch hole (2.6 mm side walls thickening to a 4.5 mm crown,
    9.0 mm Z-height along the rail, wide rail-seating flanges) while keeping the
    slot legs compliant (1.35..1.70 mm wall) for clean snap-in insertion.
  - Smooth, wire-safe rounded entry/exit on BOTH sides of the hole (1.2 mm 46-deg
    bottom flare blended with R=1.2 mm fillet on Z=0 for zero-support FDM, and
    R=1.6 mm circular fillet on Z=9.0 mm).

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

from dataclasses import dataclass
import math
import build123d as bd
from bd_materials import plastics
from bd_materials.processes import fdm
from cad import model
import params as P
from wire_guide_clip_twist3030 import extrusion_3030_vtaper


@dataclass(frozen=True)
class ArchClipSpec:
    index: int
    name: str
    color: str
    neck_w: float          # Outer width of straight neck in 8 mm slot
    neck_depth: float      # Straight neck depth from rail face (Y=0) to barb catch
    barb_w: float          # Max outer span across snap barbs
    wall_t: float          # Snap leg wall thickness at slot neck
    catch_angle_deg: float # Upper barb retention slope from horizontal (lower = stronger hook)
    flange_w: float        # Exterior rail-seating flange width at Y=0
    ix_tip: float          # Inner leg tip X (widened slightly on larger sizes so tips clear at squeeze)
    y_tip: float           # Total insertion depth (negative Y, stays >= -6.25 mm)


ARCH_CLIP_SPECS: tuple[ArchClipSpec, ...] = (
    ArchClipSpec(1, "arch_clip_v1_mild",   "#4e9af1", 8.35, 2.20, 11.00, 1.35, 34.0, 13.00, 2.85, -6.05),
    ArchClipSpec(2, "arch_clip_v2_medium", "#36b595", 8.45, 2.35, 11.40, 1.45, 29.0, 13.40, 2.92, -6.10),
    ArchClipSpec(3, "arch_clip_v3_snug",   "#8bc34a", 8.55, 2.50, 11.80, 1.55, 25.0, 13.80, 3.02, -6.15),
    ArchClipSpec(4, "arch_clip_v4_firm",   "#f0a830", 8.65, 2.65, 12.20, 1.62, 21.0, 14.20, 3.15, -6.20),
    ArchClipSpec(5, "arch_clip_v5_tight",  "#e05a47", 8.75, 2.80, 12.60, 1.70, 18.0, 14.60, 3.30, -6.25),
)

CLIP_Z = 9.00            # Taller Z height along rail -> stronger support & generous rounded hole edges
HOLE_R_IN = 3.20         # Inner arch radius (~6.4 mm wide wire passage)
HOLE_CY = 5.40           # Inner arch center Y (hole roof at Y = 8.60 mm above rail face)
ARCH_CROWN_T = 5.20      # Strongly reinforced arch crown thickness (outer apex at Y = 13.80 mm)
ARCH_SIDE_R_OUT = 6.60   # Outer arch radius (generous >= 3.2 mm walls around rounded hole)
BOT_FLARE_W = 1.20       # 46-deg bottom hole flare width (support-free wire-safe entry on Z=0)
SLOPE_DEG = 46.0         # > 45 deg for zero-support FDM
TOP_HOLE_FILLET = 1.40   # Smooth circular fillet on top hole edge (Z=CLIP_Z)
OUTER_TOP_FILLET = 0.55  # Softened outer arch top edge
PLATE_PITCH_X = 22.00    # Center-to-center spacing along X on the 5-clip print plate


def _outer_arch_tangent(fx: float, cy: float, r_out: float) -> tuple[float, float]:
    """Return upper-right tangent point (tx, ty) from (fx, 0) to circle (0, cy, r_out)."""
    d = math.hypot(fx, cy)
    assert d > r_out + 0.15, f"Flange ({fx}, 0) too close to outer arch (d={d:.2f}, R={r_out:.2f})"
    phi = math.atan2(-cy, fx)
    alpha = math.acos(r_out / d)
    theta = phi + alpha
    return (r_out * math.cos(theta), cy + r_out * math.sin(theta))


def build_arch_clip_variant(spec: ArchClipSpec) -> bd.Part:
    """Build one reinforced arch-hole 3030 snap clip lying flat on Z = 0."""
    nx = spec.neck_w / 2.0
    ix = nx - spec.wall_t
    bx = spec.barb_w / 2.0
    fx = spec.flange_w / 2.0

    # Inner arch geometry: smooth U-tunnel centered at (0, HOLE_CY) with radius HOLE_R_IN
    # Straight inner leg wall at X = ix meets the inner arch circle at y_in_join
    y_in_join = HOLE_CY - math.sqrt(HOLE_R_IN**2 - ix**2)
    assert y_in_join > 1.0, f"V{spec.index}: inner arch join too low ({y_in_join:.2f})"

    # Reinforced eccentric outer arch: centered slightly higher so the top crown is extra thick (ARCH_CROWN_T)
    # while side walls stay strong (~3.0 mm) and buttress cleanly down to the rail-seating flanges
    outer_cy = HOLE_CY + (ARCH_CROWN_T - (ARCH_SIDE_R_OUT - HOLE_R_IN))
    outer_r = ARCH_SIDE_R_OUT
    outer_apex_y = outer_cy + outer_r  # HOLE_CY + HOLE_R_IN + ARCH_CROWN_T = 13.20 mm
    tx, ty = _outer_arch_tangent(fx, outer_cy, outer_r)

    # Barb profile (right leg, mirrored across X = 0)
    dx_barb = bx - nx
    dy_catch = dx_barb * math.tan(math.radians(spec.catch_angle_deg))
    y_barb_top = -spec.neck_depth - dy_catch
    crest_h = 0.45
    y_barb_bot = y_barb_top - crest_h
    tip_outer_x = spec.ix_tip + 1.00  # 1.00 mm blunt tip (zero knife edges)

    # 1. Build solid body via 2D profile extrusion on Plane.XY (Z = 0 .. CLIP_Z)
    with bd.BuildSketch(bd.Plane.XY) as sk:
        with bd.BuildLine():
            bd.ThreePointArc((-tx, ty), (0.0, outer_apex_y), (tx, ty))
            bd.Polyline(
                (tx, ty),
                (fx, 0.0),
                (nx, 0.0),
                (nx, -spec.neck_depth),
                (bx, y_barb_top),
                (bx, y_barb_bot),
                (tip_outer_x, spec.y_tip),
                (spec.ix_tip, spec.y_tip),
                (ix, -spec.neck_depth),
                (ix, y_in_join),
            )
            bd.ThreePointArc((ix, y_in_join), (0.0, HOLE_CY + HOLE_R_IN), (-ix, y_in_join))
            bd.Polyline(
                (-ix, y_in_join),
                (-ix, -spec.neck_depth),
                (-spec.ix_tip, spec.y_tip),
                (-tip_outer_x, spec.y_tip),
                (-bx, y_barb_bot),
                (-bx, y_barb_top),
                (-nx, -spec.neck_depth),
                (-nx, 0.0),
                (-fx, 0.0),
                (-tx, ty),
            )
        bd.make_face()

        # Smooth barb crests, leg outer tips, and flange corners in 2D
        crest_verts = sk.vertices().filter_by(
            lambda v: abs(abs(v.X) - bx) < 0.05 and (y_barb_bot - 0.05) <= v.Y <= (y_barb_top + 0.05)
        )
        if len(crest_verts) > 0:
            bd.fillet(crest_verts, radius=0.20)

        tip_verts = sk.vertices().filter_by(
            lambda v: abs(v.Y - spec.y_tip) < 0.05 and abs(abs(v.X) - tip_outer_x) < 0.05
        )
        if len(tip_verts) > 0:
            bd.fillet(tip_verts, radius=0.35)

        flange_verts = sk.vertices().filter_by(
            lambda v: abs(v.Y) < 0.05 and abs(abs(v.X) - fx) < 0.05
        )
        if len(flange_verts) > 0:
            bd.fillet(flange_verts, radius=0.35)

    part = bd.extrude(sk.sketch, amount=CLIP_Z)

    # 2. Wire-safe rounded entry on BOTTOM of arch hole (Z = 0):
    #    Cut a smooth 46-deg flared bevel (zero overhangs under 45 deg!) around the entire
    #    inner U-arch above Y = 0.2 mm, so fishing wire never hits a sharp bed-side corner.
    ch_w = BOT_FLARE_W
    ch_h = ch_w * math.tan(math.radians(SLOPE_DEG))
    y_cut_base = 0.25  # Starts just above rail seating line so snap-leg neck stays full-thickness

    def _u_cut_sketch(plane: bd.Plane, r_expand: float):
        r_c = HOLE_R_IN + r_expand
        x_side = ix + r_expand
        y_j = HOLE_CY - math.sqrt(max(0.01, r_c**2 - x_side**2))
        y_lo = min(y_cut_base, y_j - 0.1)
        with bd.BuildSketch(plane) as csk:
            with bd.BuildLine():
                bd.Polyline((-x_side, y_lo), (x_side, y_lo), (x_side, y_j))
                bd.ThreePointArc((x_side, y_j), (0.0, HOLE_CY + r_c), (-x_side, y_j))
                bd.Line((-x_side, y_j), (-x_side, y_lo))
            bd.make_face()
        return csk.sketch

    pad = 0.15 / math.tan(math.radians(SLOPE_DEG))
    bot_sk = _u_cut_sketch(bd.Plane.XY.offset(-0.15), ch_w + pad)
    mid_sk = _u_cut_sketch(bd.Plane.XY.offset(ch_h), 0.0)
    bot_flare_cut = bd.loft([bot_sk, mid_sk], ruled=True)
    part = (part - bot_flare_cut).clean()

    # 3. Smooth circular fillets on TOP (Z = CLIP_Z) and bottom-flare blend edge of inner arch hole
    #    Keep snap legs (Y <= 0.1) crisp and full-thickness; round the entire wire-contact arch!
    top_hole_edges = part.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - CLIP_Z) < 0.05
        and e.bounding_box().min.Y > 0.3
        and abs(e.bounding_box().center().X) < (HOLE_R_IN + 0.5)
        and e.bounding_box().max.Y < (HOLE_CY + HOLE_R_IN + 0.5)
    )
    assert len(top_hole_edges) > 0, f"V{spec.index}: failed to find top hole edges"
    part = bd.fillet(top_hole_edges, radius=TOP_HOLE_FILLET)

    # Blend the bottom 46-deg flare smoothly into the vertical inner arch wall (removes sharp kink!)
    blend_edges = part.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - ch_h) < 0.08
        and e.bounding_box().min.Y > 0.3
        and abs(e.bounding_box().center().X) < (HOLE_R_IN + 0.5)
        and e.bounding_box().max.Y < (HOLE_CY + HOLE_R_IN + 0.5)
    )
    if len(blend_edges) > 0:
        part = bd.fillet(blend_edges, radius=1.00)

    # Soften the outer top rim of the arch as well (in case wire wraps around outside)
    outer_top_edges = part.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - CLIP_Z) < 0.05
        and e.bounding_box().max.Y > (HOLE_CY + HOLE_R_IN + 1.0)
    )
    if len(outer_top_edges) > 0:
        part = bd.fillet(outer_top_edges, radius=OUTER_TOP_FILLET)

    # 4. Recessed identification dots (1..5) along a concentric arc on the reinforced arch crown
    #    Centered on outer_cy with >= 0.88 mm walls to inner fillet, outer fillet, and neighbors
    r_dot = 4.65
    ang_step = 24.0
    n = spec.index
    angles = [90.0 + (k - (n - 1) / 2.0) * ang_step for k in range(n)]
    with bd.BuildSketch(bd.Plane.XY.offset(CLIP_Z)) as dot_sk:
        for deg in angles:
            rad = math.radians(deg)
            px = r_dot * math.cos(rad)
            py = outer_cy + r_dot * math.sin(rad)
            with bd.Locations((px, py)):
                bd.Circle(0.525)
    part = (part - bd.extrude(dot_sk.sketch, amount=-0.80)).clean()

    # Dimensional & manifold assertions
    assert len(part.solids()) == 1, f"{spec.name}: expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, f"{spec.name}: invalid solid"
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-3 and abs(bb.max.Z - CLIP_Z) < 1e-3, f"{spec.name}: Z={bb.min.Z}..{bb.max.Z}"
    assert abs(bb.min.Y - spec.y_tip) < 0.05, f"{spec.name}: min.Y={bb.min.Y} vs {spec.y_tip}"

    part.label = spec.name
    part.color = spec.color
    part.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    return part


@model
def arch_clip_v1_mild():
    return build_arch_clip_variant(ARCH_CLIP_SPECS[0])


@model
def arch_clip_v2_medium():
    return build_arch_clip_variant(ARCH_CLIP_SPECS[1])


@model
def arch_clip_v3_snug():
    return build_arch_clip_variant(ARCH_CLIP_SPECS[2])


@model
def arch_clip_v4_firm():
    return build_arch_clip_variant(ARCH_CLIP_SPECS[3])


@model
def arch_clip_v5_tight():
    return build_arch_clip_variant(ARCH_CLIP_SPECS[4])


@model
def arch_clip_fit_pack_5x():
    """All 5 reinforced arch-hole wire-guide clips laid out flat on Z = 0 for PrusaSlicer."""
    parts = [
        arch_clip_v1_mild().shape,
        arch_clip_v2_medium().shape,
        arch_clip_v3_snug().shape,
        arch_clip_v4_firm().shape,
        arch_clip_v5_tight().shape,
    ]
    placed = []
    x0 = -2.0 * PLATE_PITCH_X
    for idx, (spec, shp) in enumerate(zip(ARCH_CLIP_SPECS, parts)):
        p = shp.moved(bd.Pos(x0 + idx * PLATE_PITCH_X, 0.0, 0.0))
        p.label = spec.name
        p.color = spec.color
        p.material = plastics.petg(process=fdm(layer_height_mm=0.2))
        placed.append(p)
    return bd.Compound(children=placed, label="wire_guide_clip_arch3030_5x_fitpack")


@model
def arch_clip_fit_pack_on_rail():
    """Fit-check assembly: all 5 arch-hole clips seated along a V-tapered 3030 extrusion."""
    rail = extrusion_3030_vtaper(140.0).moved(bd.Pos(0.0, -P.RAIL_SIZE / 2.0, -15.0))
    rail.label = "ref_rail_3030_vtaper"

    parts = [
        arch_clip_v1_mild().shape,
        arch_clip_v2_medium().shape,
        arch_clip_v3_snug().shape,
        arch_clip_v4_firm().shape,
        arch_clip_v5_tight().shape,
    ]
    children = [rail]
    for idx, (spec, shp) in enumerate(zip(ARCH_CLIP_SPECS, parts)):
        p = shp.moved(bd.Pos(0.0, 0.0, idx * 24.0))
        p.label = spec.name
        p.color = spec.color
        children.append(p)
    return bd.Compound(children=children, label="arch_clip_fit_pack_on_rail")


if __name__ == "__main__":
    arch_clip_fit_pack_5x()
    arch_clip_fit_pack_on_rail()
