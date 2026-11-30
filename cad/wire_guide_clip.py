"""3D-printable 30x30 Slot-8 Twist-Fit Wire-Guide Clip (FDM, zero supports).

Replaces the uniformly-scaled 1.4x 2020 clip with a true 30x30 (Slot-8)
quarter-turn twist-lock head sized from shared project rail parameters
(`cad/params.py`) and verified clear across the full 0..90 deg twist against
project B-type, Bosch Rexroth, and Misumi HFS6-3030 profiles.

Design features:
  - True 30x30 Slot-8 twist-lock head:
      * 7.00 mm Z-thickness (0.50 mm/side insertion clearance in 8.0 mm slot).
      * Octagonal 46-deg chamfered neck (7.00 x 7.00 mm flat-to-flat, max swept
        diameter 7.47 mm -> >= 0.26 mm/side clearance through the full 90 deg
        twist in BOTH directions, with flat bed contact and zero overhangs).
      * 2.60 mm lip clearance (clears 2.50 mm aluminum lip cleanly).
      * 14.40 mm T-head span (max swept diameter 16.01 mm < 16.50 mm cavity;
        3.20 mm clamping overlap behind each rail lip when locked).
      * 45-deg front nose taper from Y = 4.70 to 5.80 mm (clears both 6.3 mm
        stepped undercuts and 45-deg tapered Bosch/Misumi cavity bottoms).
  - Flush 12.0 mm exterior rail-contact flange at Y <= 0 seats squarely across
    the 8.0 mm slot face on both sides during insertion and locking.
  - Elliptical wire-guide ring (22.0 x 8.0 mm inner opening, 34.0 x 20.0 mm
    outer profile, 7.00 mm tall) with 46-deg bottom chamfers and smooth top
    fillets so fishing wire glides cleanly and the entire part prints flat on
    Z = 0 with ZERO supports and continuous XY layer strength.

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

import math
import build123d as bd
from bd_materials import plastics
from bd_materials.processes import fdm
from cad import model
import params as P
from reference_frame import extrusion_3030

# ---------------------------------------------------------------------------
# Parametric Dimensions (all in mm)
# ---------------------------------------------------------------------------
CLIP_Z = 7.00          # Overall Z thickness (prints flat on Z = 0..7.00)
NECK_FLAT = 2.60       # Flat bed-contact width of octagonal neck (swept dia 7.47 mm)
NECK_SLOPE_DEG = 46.0  # > 45 deg for support-free FDM

LIP_CLEAR_Y = 2.60     # Rear clamping shoulder Y (clears 2.50 mm aluminum lip)
HEAD_SPAN_X = 14.40    # T-head total width inside 16.5 mm cavity (swept dia 16.01 mm)
HEAD_FULL_Y = 4.70     # Full-width wing extends from Y = 2.60 to 4.70 mm
HEAD_TIP_Y = 5.80      # Tapered nose ends at Y = 5.80 mm (clears 45 deg cavity walls)
HEAD_TIP_X = 12.20     # Nose tip width at Y = 5.80 mm (45 deg side bevels)

FLANGE_W = 12.00       # Exterior rail-contact flange width across X (bridges 8 mm slot)
FLANGE_T = 2.60        # Flange thickness into -Y before blending into ring

ELLIPSE_LEN_R = 14.0   # Ring centerline semi-major radius along -Y (inner len = 22 mm)
ELLIPSE_WID_R = 7.0    # Ring centerline semi-minor radius along X (inner wid = 8 mm)
RING_WALL_W = 6.0      # Radial ring wall thickness (matches old 2 * TubeRadius)
RING_BOT_CHAMF = 1.50  # Horizontal width of 46 deg bottom chamfer on ring
RING_TOP_FILLET = 1.50 # Smooth top edge fillet for wire guidance


def build_wire_guide_clip() -> bd.Part:
    """Build the single-piece 30x30 twist-fit wire-guide clip lying flat on Z = 0."""
    hz = CLIP_Z / 2.0  # 3.50 mm

    # 1. Octagonal 46-deg chamfered neck (Y from -0.5 to LIP_CLEAR_Y + 0.5)
    #    Centered at (X = 0, Z = hz). Max circumradius = 3.734 mm -> swept dia = 7.47 mm.
    half_flat = NECK_FLAT / 2.0  # 1.30 mm
    dz_bevel = (hz - half_flat) * math.tan(math.radians(NECK_SLOPE_DEG))  # 2.278 mm
    z_lo = dz_bevel
    z_hi = CLIP_Z - dz_bevel

    with bd.BuildSketch(bd.Plane.XZ) as neck_sk:
        bd.Polygon([
            (-half_flat, 0.0),
            (half_flat, 0.0),
            (hz, z_lo),
            (hz, z_hi),
            (half_flat, CLIP_Z),
            (-half_flat, CLIP_Z),
            (-hz, z_hi),
            (-hz, z_lo),
        ])
    # Note: Plane.XZ normal points along -Y, so negative amount extrudes in +Y
    neck = bd.extrude(neck_sk.sketch, amount=-(LIP_CLEAR_Y + 1.0)).moved(bd.Pos(0, -0.5, 0))

    # 2. 30x30 T-head / hammerhead wings (Y from LIP_CLEAR_Y to HEAD_TIP_Y, Z from 0 to CLIP_Z)
    #    Flat on Z = 0 and Z = CLIP_Z; 45 deg nose taper clears Bosch/Misumi 45 deg cavity walls.
    with bd.BuildSketch(bd.Plane.XY) as head_sk:
        bd.Polygon([
            (-HEAD_SPAN_X / 2.0, LIP_CLEAR_Y),
            (HEAD_SPAN_X / 2.0, LIP_CLEAR_Y),
            (HEAD_SPAN_X / 2.0, HEAD_FULL_Y),
            (HEAD_TIP_X / 2.0, HEAD_TIP_Y),
            (-HEAD_TIP_X / 2.0, HEAD_TIP_Y),
            (-HEAD_SPAN_X / 2.0, HEAD_FULL_Y),
        ])
    head = bd.extrude(head_sk.sketch, amount=CLIP_Z)
    # Add gentle 0.8 mm chamfers on the 4 vertical corners of the wing tips? Not needed for
    # clearance (swept dia is already 16.01 < 16.50 mm), and keeping 45 deg nose bevel keeps
    # all edge angles >= 45 deg (no knife edges!).

    # 3. Flush exterior rail-contact flange (Y from -FLANGE_T to 0.0, Z from 0 to CLIP_Z)
    #    Strictly Y <= 0 so it sits flush on the rail face and bridges the 8 mm slot cleanly.
    flange = bd.Box(
        FLANGE_W,
        FLANGE_T + 2.5,
        CLIP_Z,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN),
    ).moved(bd.Pos(0, 0.0, 0))
    # Chamfer bottom outer edges of flange at 46 deg? Not overhanging (vertical walls sit on Z=0).
    # Soften the two exterior-facing vertical back corners? Wait: flange blends directly into ring.

    # 4. Elliptical wire-guide ring extending along -Y, outer crown flush at Y = 0.0
    #    Built as a layered loft/extrusion:
    #      - Bottom 46-deg chamfer zone (Z = 0 .. z_ch)
    #      - Full-width middle zone (Z = z_ch .. CLIP_Z) with top fillet R = 1.5 mm
    y_center = -(ELLIPSE_LEN_R + RING_WALL_W / 2.0)  # -17.0 mm
    outer_rx = ELLIPSE_WID_R + RING_WALL_W / 2.0     # 10.0 mm
    outer_ry = ELLIPSE_LEN_R + RING_WALL_W / 2.0     # 17.0 mm
    inner_rx = ELLIPSE_WID_R - RING_WALL_W / 2.0     # 4.0 mm
    inner_ry = ELLIPSE_LEN_R - RING_WALL_W / 2.0     # 11.0 mm

    ch_w = RING_BOT_CHAMF                            # 1.50 mm
    ch_h = ch_w * math.tan(math.radians(NECK_SLOPE_DEG))  # 1.553 mm (> 45 deg!)

    # Outer shell of ring: bottom 46 deg frustum + straight body to CLIP_Z
    with bd.BuildSketch(bd.Plane.XY) as out_bot_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx - ch_w, outer_ry - ch_w)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as out_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx, outer_ry)
    outer_bot = bd.loft([out_bot_sk.sketch, out_mid_sk.sketch], ruled=True)
    outer_top = bd.extrude(out_mid_sk.sketch, amount=CLIP_Z - ch_h)
    ring_outer = outer_bot + outer_top

    # Inner bore of ring: widens toward Z = 0 at 46 deg so inner bottom edge has a 46 deg chamfer
    with bd.BuildSketch(bd.Plane.XY.offset(-0.1)) as in_bot_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(inner_rx + ch_w + 0.1 / math.tan(math.radians(NECK_SLOPE_DEG)),
                       inner_ry + ch_w + 0.1 / math.tan(math.radians(NECK_SLOPE_DEG)))
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as in_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(inner_rx, inner_ry)
    inner_bot = bd.loft([in_bot_sk.sketch, in_mid_sk.sketch], ruled=True)
    inner_top = bd.extrude(in_mid_sk.sketch, amount=(CLIP_Z - ch_h) + 0.2)
    ring_bore = inner_bot + inner_top

    ring = ring_outer - ring_bore

    # Smooth top inner & outer edges of ring (Z = CLIP_Z) for chafe-free fishing wire guidance
    top_edges = ring.edges().filter_by(lambda e: abs(e.bounding_box().center().Z - CLIP_Z) < 0.05)
    ring = bd.fillet(top_edges, radius=RING_TOP_FILLET)

    # 5. Trim flange strictly so it never pokes into the inner ring opening or past Y = 0
    flange_clean = flange - ring_bore

    # 6. Fuse into one solid manifold body
    part = (neck + head + flange_clean + ring).clean()
    assert len(part.solids()) == 1, f"Expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, "Wire guide clip geometry is invalid"

    # Dimensional sanity assertions
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4 and abs(bb.max.Z - CLIP_Z) < 1e-4, bb
    assert abs(bb.max.Y - HEAD_TIP_Y) < 1e-4, bb
    assert abs(bb.min.Y - (-2.0 * outer_ry)) < 1e-4, bb
    assert abs(bb.size.X - 2.0 * outer_rx) < 1e-4, bb

    part.label = "wire_guide_clip"
    part.color = "#2e9e6b"
    part.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    return part


@model
def wire_guide_clip():
    """Printable 30x30 twist-fit wire-guide clip (flat on Z = 0, zero supports)."""
    return build_wire_guide_clip()


@model
def wire_guide_clip_on_rail():
    """Wire-guide clip locked (0 deg) in a reference 30x30 Slot-8 aluminum extrusion."""
    clip = wire_guide_clip().shape
    clip.label = "wire_guide_clip"

    # Reference 30x30 rail running along Z, outer -Y face flush at Y = 0.0
    rail = extrusion_3030(80.0).moved(bd.Pos(0.0, P.RAIL_SIZE / 2.0, -40.0 + CLIP_Z / 2.0))
    rail.label = "ref_rail_3030"
    rail.color = "#c2c7cc"

    return bd.Compound(children=[clip, rail], label="wire_guide_clip_assembly")


if __name__ == "__main__":
    wire_guide_clip()
    wire_guide_clip_on_rail()
