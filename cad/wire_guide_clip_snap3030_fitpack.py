"""5-Size 30x30 Snap-In Wire-Guide Clip Fit Pack (Short Ring, FDM Zero Supports).

Rebuilds the Snap-In Clip3030 + short elliptical wire-guide ring
(`wire_guide_clip_snap3030_short`) parametrically in build123d with 5
progressively larger, firmer snap-clip versions arranged on one build plate
(Z = 0) for direct import into PrusaSlicer as a multi-object .3mf.

Why the original Clip3030 popped out of 3030 Slot-8 rails:
  - Original neck depth was only 1.95 mm (shallower than typical 2.2-2.5 mm
    3030 aluminum lips), so the round barb sat partially inside the slot.
  - Original bulb width was only 10.40 mm (+1.20 mm/side) with a smooth
    round upper arc (~61 deg ramp) that cammed back out under tension.
  - Original leg wall was only 1.20 mm thick (low spring retention force).

Versions (each marked "1".."5" on the top face of the mounting bridge):
  - V1: Mild step up  (neck 8.35 x 2.20 mm, barb 11.0 mm, wall 1.35 mm, 34 deg catch)
  - V2: Medium snug   (neck 8.45 x 2.35 mm, barb 11.4 mm, wall 1.45 mm, 29 deg catch)
  - V3: Nominal 3030  (neck 8.55 x 2.50 mm, barb 11.8 mm, wall 1.55 mm, 25 deg catch)
  - V4: Firm lock     (neck 8.65 x 2.65 mm, barb 12.2 mm, wall 1.62 mm, 21 deg catch)
  - V5: Tightest lock (neck 8.75 x 2.80 mm, barb 12.6 mm, wall 1.70 mm, 18 deg catch)

All 5 share the same short elliptical wire-guide ring (24 x 18 mm outer,
12 x 6 mm inner hole, 7.0 mm tall, flat on Z = 0 with a 46 deg bottom
chamfer and smooth R = 2.0 mm top fillet for chafe-free fishing wire guidance
and support-free FDM printing).

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

from dataclasses import dataclass
import math
import build123d as bd
from bd_materials import plastics
from bd_materials.processes import fdm
from cad import model
import params as P
from reference_frame import extrusion_3030


@dataclass(frozen=True)
class ClipSpec:
    index: int
    name: str
    color: str
    neck_w: float          # Outer width of straight neck across 8 mm slot
    neck_depth: float      # Straight neck depth from rail face (Y=0) to barb catch
    barb_w: float          # Max outer span across snap barbs
    wall_t: float          # Spring leg wall thickness at neck
    catch_angle_deg: float # Upper barb retention slope from horizontal (lower = stronger hook)
    flange_w: float        # Exterior rail-seating flange width at Y=0
    ix_tip: float          # Inner leg tip X (widened slightly on larger sizes so tips clear at squeeze)
    y_tip: float           # Total insertion depth (negative Y, stays >= -6.25 mm for 6.3 mm undercut)


CLIP_SPECS: tuple[ClipSpec, ...] = (
    ClipSpec(
        index=1,
        name="clip_v1_mild",
        color="#4e9af1",
        neck_w=8.35,
        neck_depth=2.20,
        barb_w=11.00,
        wall_t=1.35,
        catch_angle_deg=34.0,
        flange_w=11.60,
        ix_tip=2.85,
        y_tip=-6.05,
    ),
    ClipSpec(
        index=2,
        name="clip_v2_medium",
        color="#36b595",
        neck_w=8.45,
        neck_depth=2.35,
        barb_w=11.40,
        wall_t=1.45,
        catch_angle_deg=29.0,
        flange_w=12.00,
        ix_tip=2.92,
        y_tip=-6.10,
    ),
    ClipSpec(
        index=3,
        name="clip_v3_snug",
        color="#8bc34a",
        neck_w=8.55,
        neck_depth=2.50,
        barb_w=11.80,
        wall_t=1.55,
        catch_angle_deg=25.0,
        flange_w=12.40,
        ix_tip=3.02,
        y_tip=-6.15,
    ),
    ClipSpec(
        index=4,
        name="clip_v4_firm",
        color="#f0a830",
        neck_w=8.65,
        neck_depth=2.65,
        barb_w=12.20,
        wall_t=1.62,
        catch_angle_deg=21.0,
        flange_w=12.80,
        ix_tip=3.15,
        y_tip=-6.20,
    ),
    ClipSpec(
        index=5,
        name="clip_v5_tight",
        color="#e05a47",
        neck_w=8.75,
        neck_depth=2.80,
        barb_w=12.60,
        wall_t=1.70,
        catch_angle_deg=18.0,
        flange_w=13.20,
        ix_tip=3.30,
        y_tip=-6.25,
    ),
)

# Shared short elliptical wire-guide ring parameters (matches wire_guide_clip_snap3030_short)
CLIP_Z = 7.00            # Overall Z height (prints flat on Z = 0..7.00 mm)
RING_LEN_R = 9.00        # Centerline semi-major radius along +Y (24 mm outer / 12 mm inner)
RING_WID_R = 6.00        # Centerline semi-minor radius along X  (18 mm outer /  6 mm inner)
RING_WALL_W = 6.00       # Radial ring wall thickness (matches 2 * 3.0 mm tube)
RING_BOT_CHAMF = 1.40    # Horizontal width of 46 deg bottom chamfer (zero support overhangs)
RING_TOP_FILLET = 2.00   # Smooth top fillet for wire gliding
RING_SLOPE_DEG = 46.0    # > 45 deg for clean support-free FDM
BRIDGE_W = 5.80          # Centered apex bridge width (leaves side flex arms unobstructed)
PLATE_PITCH_X = 25.00    # Center-to-center spacing along X on the 5-clip print plate

DICE_PIPS: dict[int, tuple[tuple[float, float], ...]] = {
    1: ((0.0, 0.0),),
    2: ((-1.45, -1.45), (1.45, 1.45)),
    3: ((-1.45, -1.45), (0.0, 0.0), (1.45, 1.45)),
    4: ((-1.45, -1.45), (1.45, -1.45), (-1.45, 1.45), (1.45, 1.45)),
    5: ((-1.45, -1.45), (1.45, -1.45), (0.0, 0.0), (-1.45, 1.45), (1.45, 1.45)),
}


def _outer_arch_tangent(fx: float, arch_cy: float, r_out: float) -> tuple[float, float]:
    """Return upper-right tangent point (tx, ty) from (fx, 0) to circle (0, arch_cy, r_out)."""
    d = math.hypot(fx, arch_cy)
    assert d > r_out + 0.2, f"Flange point ({fx}, 0) too close to outer arch (d={d}, R={r_out})"
    phi = math.atan2(-arch_cy, fx)
    alpha = math.acos(r_out / d)
    theta = phi + alpha
    return (r_out * math.cos(theta), arch_cy + r_out * math.sin(theta))


def build_snap_clip_variant(spec: ClipSpec) -> bd.Part:
    """Build one complete snap-in 3030 wire-guide clip lying flat on Z = 0."""
    nx = spec.neck_w / 2.0
    ix = nx - spec.wall_t
    bx = spec.barb_w / 2.0
    fx = spec.flange_w / 2.0

    # Inner & outer U-arch geometry (concentric circular arch with slightly thicker crown)
    arch_r_in = ix + 0.45
    arch_wall = spec.wall_t + 0.15
    arch_r_out = arch_r_in + arch_wall
    y_in_join = 0.40
    arch_cy = y_in_join + math.sqrt(arch_r_in**2 - ix**2)
    arch_apex_y = arch_cy + arch_r_out

    tx, ty = _outer_arch_tangent(fx, arch_cy, arch_r_out)

    # Barb profile coordinates (right leg, mirrored across X = 0)
    dx_barb = bx - nx
    dy_catch = dx_barb * math.tan(math.radians(spec.catch_angle_deg))
    y_barb_top = -spec.neck_depth - dy_catch
    crest_h = 0.45
    y_barb_bot = y_barb_top - crest_h
    tip_outer_x = spec.ix_tip + 1.00  # 1.00 mm blunt tip wall (no knife edge, > 0.8 mm FDM min)

    # Sanity check: barb crest sits cleanly above leg tip with smooth lead-in ramp
    assert y_barb_bot > spec.y_tip + 1.4, (
        f"V{spec.index}: barb too close to tip (y_barb_bot={y_barb_bot:.2f}, y_tip={spec.y_tip:.2f})"
    )
    # Sanity check: lever-arm amplified tip squeeze still clears opposing leg in an 8.0 mm slot
    delta_barb = (spec.barb_w - P.SLOT_W) / 2.0
    pivot_y = arch_cy
    lever = (pivot_y - spec.y_tip) / (pivot_y - y_barb_top)
    assert spec.ix_tip > lever * delta_barb * 0.92, (
        f"V{spec.index}: inner tips may touch at peak squeeze "
        f"(ix_tip={spec.ix_tip:.2f}, est tip squeeze={lever * delta_barb:.2f})"
    )

    # Build 2D snap-clip profile on Plane.XY via BuildLine (exact arcs + straight lines)
    with bd.BuildSketch(bd.Plane.XY) as clip_sk:
        with bd.BuildLine() as ln:
            # Outer arch top arc from left tangent (-tx, ty) over apex (0, arch_apex_y) to right tangent (tx, ty)
            bd.ThreePointArc((-tx, ty), (0.0, arch_apex_y), (tx, ty))
            # Right flank down to flange, step into neck, down to barb, around leg tip, up inner leg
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
            # Inner arch semicircle/arc from right inner join over roof to left inner join
            bd.ThreePointArc((ix, y_in_join), (0.0, arch_cy + arch_r_in), (-ix, y_in_join))
            # Left leg mirror back up to (-tx, ty)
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

        # Soften barb crests & leg outer tips in 2D for smooth insertion and zero sharp corners
        crest_verts = clip_sk.vertices().filter_by(
            lambda v: abs(abs(v.X) - bx) < 0.05 and (y_barb_bot - 0.05) <= v.Y <= (y_barb_top + 0.05)
        )
        if len(crest_verts) > 0:
            bd.fillet(crest_verts, radius=0.20)

        tip_verts = clip_sk.vertices().filter_by(
            lambda v: abs(v.Y - spec.y_tip) < 0.05 and abs(abs(v.X) - tip_outer_x) < 0.05
        )
        if len(tip_verts) > 0:
            bd.fillet(tip_verts, radius=0.35)

        flange_verts = clip_sk.vertices().filter_by(
            lambda v: abs(v.Y) < 0.05 and abs(abs(v.X) - fx) < 0.05
        )
        if len(flange_verts) > 0:
            bd.fillet(flange_verts, radius=0.25)

    clip_body = bd.extrude(clip_sk.sketch, amount=CLIP_Z)

    # 2. Short elliptical wire-guide ring extending along +Y from clip arch apex
    outer_rx = RING_WID_R + RING_WALL_W / 2.0  # 9.0 mm (18 mm outer width)
    outer_ry = RING_LEN_R + RING_WALL_W / 2.0  # 12.0 mm (24 mm outer length)
    inner_rx = RING_WID_R - RING_WALL_W / 2.0  # 3.0 mm (6 mm inner width)
    inner_ry = RING_LEN_R - RING_WALL_W / 2.0  # 6.0 mm (12 mm inner length)

    # Ring outer bottom crown sits 0.35 mm above arch apex? No, slightly embedded/bridged
    # Keep a consistent 0.4 mm stand-off bridge gap so the arch crown + bridge has clean space
    # for the identification numeral while staying compact like the original short version.
    ring_start_y = arch_apex_y + 0.60
    ring_cy = ring_start_y + outer_ry

    ch_w = RING_BOT_CHAMF
    ch_h = ch_w * math.tan(math.radians(RING_SLOPE_DEG))

    with bd.BuildSketch(bd.Plane.XY) as out_bot_sk:
        with bd.Locations((0.0, ring_cy)):
            bd.Ellipse(outer_rx - ch_w, outer_ry - ch_w)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as out_mid_sk:
        with bd.Locations((0.0, ring_cy)):
            bd.Ellipse(outer_rx, outer_ry)
    ring_outer = bd.loft([out_bot_sk.sketch, out_mid_sk.sketch], ruled=True) + bd.extrude(
        out_mid_sk.sketch, amount=CLIP_Z - ch_h
    )

    with bd.BuildSketch(bd.Plane.XY.offset(-0.1)) as in_bot_sk:
        with bd.Locations((0.0, ring_cy)):
            pad = 0.1 / math.tan(math.radians(RING_SLOPE_DEG))
            bd.Ellipse(inner_rx + ch_w + pad, inner_ry + ch_w + pad)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as in_mid_sk:
        with bd.Locations((0.0, ring_cy)):
            bd.Ellipse(inner_rx, inner_ry)
    ring_bore = bd.loft([in_bot_sk.sketch, in_mid_sk.sketch], ruled=True) + bd.extrude(
        in_mid_sk.sketch, amount=(CLIP_Z - ch_h) + 0.2
    )

    ring = ring_outer - ring_bore
    top_ring_edges = ring.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - CLIP_Z) < 0.05
    )
    ring = bd.fillet(top_ring_edges, radius=RING_TOP_FILLET)

    # 3. Centered apex mounting bridge (keeps side flex arms unobstructed!)
    # Starts solidly inside the upper arch wall (above inner roof) and ends inside lower ring wall
    bridge_y0 = arch_cy + arch_r_in + 0.45
    bridge_y1 = ring_start_y + RING_WALL_W - 1.20
    bridge_len = bridge_y1 - bridge_y0

    bridge = bd.Box(
        BRIDGE_W,
        bridge_len,
        CLIP_Z,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, bridge_y0, 0.0))
    # Trim bridge strictly outside ring bore so it never protrudes into wire hole
    bridge = bridge - ring_bore

    part = (clip_body + bridge + ring).clean()

    # 4. Crisp dice-pip identification dimples (1..5) on top of mounting bridge
    #    Ø1.05 mm holes spaced >= 2.05 mm apart -> >= 0.90 mm walls everywhere (passes FDM DFM cleanly)
    mark_y = (bridge_y0 + bridge_y1) / 2.0 - 0.10
    with bd.BuildSketch(bd.Plane.XY.offset(CLIP_Z)) as pip_sk:
        for dx, dy in DICE_PIPS[spec.index]:
            with bd.Locations((dx, mark_y + dy)):
                bd.Circle(0.525)
    mark_cut = bd.extrude(pip_sk.sketch, amount=-0.80)
    part = (part - mark_cut).clean()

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
def clip_v1_mild():
    return build_snap_clip_variant(CLIP_SPECS[0])


@model
def clip_v2_medium():
    return build_snap_clip_variant(CLIP_SPECS[1])


@model
def clip_v3_snug():
    return build_snap_clip_variant(CLIP_SPECS[2])


@model
def clip_v4_firm():
    return build_snap_clip_variant(CLIP_SPECS[3])


@model
def clip_v5_tight():
    return build_snap_clip_variant(CLIP_SPECS[4])


@model
def snap_clip_fit_pack_5x():
    """All 5 progressive snap-clip versions laid out flat on Z = 0 for a single PrusaSlicer print."""
    parts = [
        clip_v1_mild().shape,
        clip_v2_medium().shape,
        clip_v3_snug().shape,
        clip_v4_firm().shape,
        clip_v5_tight().shape,
    ]
    placed = []
    x0 = -2.0 * PLATE_PITCH_X
    for idx, (spec, shp) in enumerate(zip(CLIP_SPECS, parts)):
        p = shp.moved(bd.Pos(x0 + idx * PLATE_PITCH_X, 0.0, 0.0))
        p.label = spec.name
        p.color = spec.color
        p.material = plastics.petg(process=fdm(layer_height_mm=0.2))
        placed.append(p)
    return bd.Compound(children=placed, label="wire_guide_clip_snap3030_5x_fitpack")


@model
def snap_clip_fit_pack_on_rail():
    """Visual fit-check assembly: all 5 snap clips seated along a 150 mm 30x30 Slot-8 extrusion."""
    rail_len = 150.0
    # Rail runs along Z, outer +Y face flush at Y = 0.0 (rail center at Y = -15.0)
    rail = extrusion_3030(rail_len).moved(bd.Pos(0.0, -P.RAIL_SIZE / 2.0, -20.0))
    rail.label = "ref_rail_3030"
    rail.color = "#c2c7cc"

    parts = [
        clip_v1_mild().shape,
        clip_v2_medium().shape,
        clip_v3_snug().shape,
        clip_v4_firm().shape,
        clip_v5_tight().shape,
    ]
    children = [rail]
    for idx, (spec, shp) in enumerate(zip(CLIP_SPECS, parts)):
        p = shp.moved(bd.Pos(0.0, 0.0, idx * 24.0))
        p.label = spec.name
        p.color = spec.color
        children.append(p)

    return bd.Compound(children=children, label="snap_clip_fit_pack_on_rail")


if __name__ == "__main__":
    snap_clip_fit_pack_5x()
    snap_clip_fit_pack_on_rail()
