"""Drop-In 30x30 Slot-8 Twist-and-Lock Wire-Guide Clip (Short Ring, FDM Zero Supports).

Solves why the previous 3030_twist_clip.step version could only slide in from the rail end
and could not twist 90 deg:
  1. Previous Z-thickness was 7.84 mm (jams in 8.0 mm slot with FDM tolerance).
     -> Reduced to 6.60 mm (0.70 mm/side clearance for effortless top drop-in).
  2. Previous neck was rectangular (~8.2 x 7.84 mm, diagonal 11.3 mm >> 8.0 mm slot).
     -> Replaced with 46-deg octagonal neck (max swept diameter 7.02 mm < 8.0 mm slot).
  3. Previous T-head was 16.73 mm wide (diagonal 18.48 mm) and 8.40 mm deep, wedging
     wall-to-wall in the ~16.2 mm 45-deg V-tapered 3030 cavity.
     -> Sized to 13.40 mm locking span (2.70 mm overlap behind each lip) with 46-deg
        top/bottom end chamfers (max swept diameter 13.85 mm) and 5.50 mm depth with
        45-deg nose taper so it twists 90 deg freely inside V-tapered 3030 cavities.

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

import math
import build123d as bd
from bd_materials import plastics
from bd_materials.processes import fdm
from cad import model
import params as P

# ---------------------------------------------------------------------------
# Parametric Dimensions (all in mm)
# ---------------------------------------------------------------------------
CLIP_Z = 6.60            # Drops effortlessly into 8.0 mm slot from the top (0.70 mm/side)
SLOPE_DEG = 46.0         # > 45 deg for support-free FDM

# Octagonal neck: 6.60 x 6.60 mm with 46 deg chamfers (max swept dia = 7.02 mm < 8.0 mm)
NECK_FLAT = 2.40         # Flat bed-contact width on Z = 0
LIP_CLEAR_Y = 2.75       # Clears 2.2-2.5 mm aluminum lip with smooth rotational play

# T-head: 13.40 mm span, 46 deg top/bottom end chamfers -> swept dia 13.85 mm (< 15.5 mm cavity)
HEAD_SPAN_X = 13.40      # 2.70 mm solid locking overlap behind each 8.0 mm slot lip
HEAD_FULL_Y = 4.20       # Full-width shoulder from Y = 2.75 to 4.20 mm
HEAD_TIP_Y = 5.50        # Stops well clear of 45 deg V-taper cavity bottom (depth 9 mm)
HEAD_TIP_X = 10.80       # 45 deg nose bevel matches V-tapered 3030 cavity walls
HEAD_END_CHAMF = 1.50    # 46 deg bottom & top chamfers on wing tips (cuts swept dia to 13.85 mm)

# Exterior rail-seating flange (Y <= 0)
FLANGE_W = 12.00         # Bridges 8.0 mm slot cleanly across rail face
FLANGE_T = 2.40          # Solid seating neck before ring

# Short elliptical wire-guide ring (matches wire_guide_clip_snap3030_short: 24 x 18 outer, 12 x 6 inner)
RING_LEN_R = 9.00        # Centerline semi-major radius along -Y
RING_WID_R = 6.00        # Centerline semi-minor radius along X
RING_WALL_W = 6.00       # Radial wall thickness
RING_BOT_CHAMF = 1.35    # 46 deg bottom chamfer (zero overhangs)
RING_TOP_FILLET = 1.80   # Smooth top fillet for wire gliding


def extrusion_3030_vtaper(length: float) -> bd.Part:
    """Accurate 30x30 Slot-8 B-type aluminum extrusion with 45-deg V-tapered cavity (matches photos)."""
    s = 15.0
    slot_w = 8.0
    lip = 2.4
    cav_w = 16.2
    cav_full_d = 4.6
    cav_bot_d = 9.0
    cav_bot_w = 7.4  # 45 deg taper from 16.2 mm at d=4.6 down to 7.4 mm at d=9.0

    with bd.BuildSketch() as sk:
        bd.Rectangle(30.0, 30.0)
        bd.fillet(sk.vertices(), radius=1.5)
        for angle in (0, 90, 180, 270):
            with bd.Locations(bd.Rot(0, 0, angle)):
                bd.Polygon(
                    [
                        (-slot_w / 2.0, s + 0.2),
                        (slot_w / 2.0, s + 0.2),
                        (slot_w / 2.0, s - lip),
                        (cav_w / 2.0, s - lip),
                        (cav_w / 2.0, s - cav_full_d),
                        (cav_bot_w / 2.0, s - cav_bot_d),
                        (-cav_bot_w / 2.0, s - cav_bot_d),
                        (-cav_w / 2.0, s - cav_full_d),
                        (-cav_w / 2.0, s - lip),
                        (-slot_w / 2.0, s - lip),
                    ],
                    mode=bd.Mode.SUBTRACT,
                )
        bd.Circle(3.4, mode=bd.Mode.SUBTRACT)

    part = bd.extrude(sk.sketch, amount=length)
    part.color = "#c2c7cc"
    return part


def build_twist_wire_guide_clip() -> bd.Part:
    """Build single-piece drop-in twist-and-lock 30x30 wire-guide clip flat on Z = 0."""
    hz = CLIP_Z / 2.0
    half_flat = NECK_FLAT / 2.0
    dz_bevel = (hz - half_flat) * math.tan(math.radians(SLOPE_DEG))
    z_lo = dz_bevel
    z_hi = CLIP_Z - dz_bevel

    # Verify neck swept diameter < 8.0 mm slot
    neck_r = max(math.hypot(half_flat, hz), math.hypot(hz, hz - z_lo))
    assert 2.0 * neck_r < 7.3, f"Neck swept dia {2*neck_r:.2f} too large for 8 mm slot"

    # 1. Octagonal 46-deg chamfered neck (Y = -0.6 .. LIP_CLEAR_Y + 0.6)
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
    # Plane.XZ normal is -Y, so negative amount extrudes along +Y
    neck = bd.extrude(neck_sk.sketch, amount=-(LIP_CLEAR_Y + 1.2)).moved(bd.Pos(0.0, -0.6, 0.0))

    # 2. Drop-in T-head with 46-deg bottom & top wing-tip chamfers (swept dia 13.85 mm)
    #    Built by lofting bottom chamfer -> straight middle -> top chamfer so all overhangs >= 46 deg!
    ch_x = HEAD_END_CHAMF
    ch_z = ch_x * math.tan(math.radians(SLOPE_DEG))  # 1.553 mm

    def _head_poly(inset_x: float) -> list[tuple[float, float]]:
        hx = HEAD_SPAN_X / 2.0 - inset_x
        tx = HEAD_TIP_X / 2.0 - inset_x
        return [
            (-hx, LIP_CLEAR_Y),
            (hx, LIP_CLEAR_Y),
            (hx, HEAD_FULL_Y),
            (tx, HEAD_TIP_Y),
            (-tx, HEAD_TIP_Y),
            (-hx, HEAD_FULL_Y),
        ]

    with bd.BuildSketch(bd.Plane.XY) as h_bot_sk:
        bd.Polygon(_head_poly(ch_x))
    with bd.BuildSketch(bd.Plane.XY.offset(ch_z)) as h_mid1_sk:
        bd.Polygon(_head_poly(0.0))
    with bd.BuildSketch(bd.Plane.XY.offset(CLIP_Z - ch_z)) as h_mid2_sk:
        bd.Polygon(_head_poly(0.0))
    with bd.BuildSketch(bd.Plane.XY.offset(CLIP_Z)) as h_top_sk:
        bd.Polygon(_head_poly(ch_x))

    head = (
        bd.loft([h_bot_sk.sketch, h_mid1_sk.sketch], ruled=True)
        + bd.extrude(h_mid1_sk.sketch, amount=CLIP_Z - 2.0 * ch_z)
        + bd.loft([h_mid2_sk.sketch, h_top_sk.sketch], ruled=True)
    )

    # Verify T-head swept diameter clears 15.5 mm cavity easily
    head_r = max(
        math.hypot(HEAD_SPAN_X / 2.0 - ch_x, hz),
        math.hypot(HEAD_SPAN_X / 2.0, hz - ch_z),
    )
    assert 2.0 * head_r < 14.5, f"T-head swept dia {2*head_r:.2f} too large for cavity"

    # 3. Flush exterior rail-seating flange (Y <= 0)
    flange = bd.Box(
        FLANGE_W,
        FLANGE_T + 2.5,
        CLIP_Z,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, 0.0))

    # 4. Short elliptical wire-guide ring extending along -Y, outer crown flush at Y = 0
    outer_rx = RING_WID_R + RING_WALL_W / 2.0  # 9.0 mm (18 mm outer)
    outer_ry = RING_LEN_R + RING_WALL_W / 2.0  # 12.0 mm (24 mm outer)
    inner_rx = RING_WID_R - RING_WALL_W / 2.0  # 3.0 mm (6 mm inner)
    inner_ry = RING_LEN_R - RING_WALL_W / 2.0  # 6.0 mm (12 mm inner)
    y_center = -outer_ry

    ch_w = RING_BOT_CHAMF
    ch_h = ch_w * math.tan(math.radians(SLOPE_DEG))

    with bd.BuildSketch(bd.Plane.XY) as out_bot_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx - ch_w, outer_ry - ch_w)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as out_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx, outer_ry)
    ring_outer = bd.loft([out_bot_sk.sketch, out_mid_sk.sketch], ruled=True) + bd.extrude(
        out_mid_sk.sketch, amount=CLIP_Z - ch_h
    )

    with bd.BuildSketch(bd.Plane.XY.offset(-0.1)) as in_bot_sk:
        with bd.Locations((0.0, y_center)):
            pad = 0.1 / math.tan(math.radians(SLOPE_DEG))
            bd.Ellipse(inner_rx + ch_w + pad, inner_ry + ch_w + pad)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as in_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(inner_rx, inner_ry)
    ring_bore = bd.loft([in_bot_sk.sketch, in_mid_sk.sketch], ruled=True) + bd.extrude(
        in_mid_sk.sketch, amount=(CLIP_Z - ch_h) + 0.2
    )

    ring = ring_outer - ring_bore
    top_edges = ring.edges().filter_by(lambda e: abs(e.bounding_box().center().Z - CLIP_Z) < 0.05)
    ring = bd.fillet(top_edges, radius=RING_TOP_FILLET)

    flange_clean = flange - ring_bore
    part = (neck + head + flange_clean + ring).clean()

    assert len(part.solids()) == 1, f"Expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, "Twist wire-guide clip geometry is invalid"
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-3 and abs(bb.max.Z - CLIP_Z) < 1e-3, bb
    assert abs(bb.max.Y - HEAD_TIP_Y) < 1e-3, bb

    part.label = "wire_guide_clip_twist3030_short"
    part.color = "#2e9e6b"
    part.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    return part


@model
def wire_guide_clip_twist3030_short():
    """Printable drop-in 30x30 twist-and-lock wire-guide clip (flat on Z = 0, zero supports)."""
    return build_twist_wire_guide_clip()


@model
def wire_guide_clip_twist3030_sweep_check():
    """Verify clearance against V-tapered 3030 rail at 0 deg (locked), 45 deg (mid-twist), and 90 deg (drop-in)."""
    rail = extrusion_3030_vtaper(120.0).moved(bd.Pos(0.0, P.RAIL_SIZE / 2.0, -25.0))
    rail.label = "ref_rail_3030_vtaper"

    base = wire_guide_clip_twist3030_short().shape
    hz = CLIP_Z / 2.0
    children = [rail]
    for idx, (ang, name, col) in enumerate([
        (90.0, "twist_90_drop_in", "#4e9af1"),
        (45.0, "twist_45_mid_turn", "#f0a830"),
        (0.0, "twist_0_locked", "#2e9e6b"),
    ]):
        # Rotate clip around its Y twist axis (centered at X=0, Z=hz), then space along rail Z
        p = base.moved(bd.Pos(0.0, 0.0, -hz)).moved(bd.Rot(0.0, ang, 0.0)).moved(bd.Pos(0.0, 0.0, idx * 35.0))
        p.label = name
        p.color = col
        children.append(p)

    return bd.Compound(children=children, label="twist3030_sweep_check")


if __name__ == "__main__":
    wire_guide_clip_twist3030_short()
    wire_guide_clip_twist3030_sweep_check()
