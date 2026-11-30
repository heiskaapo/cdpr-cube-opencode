"""20-Variant 30x30 Twist-and-Lock Wire-Guide Clip Fit Pack (5 Shapes x 4 Sizes, FDM Zero Supports).

Directly solves why the baseline wire_guide_clip_twist3030_short spun freely and sat
loosely in 3030 Slot-8 aluminum extrusions:
  - Baseline had CLIP_Z = 6.60 mm and octagonal neck swept dia 7.02 mm (huge play in 8.0 mm slot).
  - Baseline had LIP_CLEAR_Y = 2.75 mm (air gap over typical 2.0-2.5 mm aluminum lips).
  - Baseline had HEAD_SPAN_X = 13.40 mm (swept 13.85 mm << 16.2 mm cavity; spun 360 deg freely).

This fit pack puts 20 distinct clips on one compact Z = 0 print plate (5 columns x 4 rows,
~110 x 140 mm, fits 180x180+ beds), each with a crisp engraved 2-character identifier
(A1..E4) on the flat flange shoulder so you can test and identify the exact winner:

  Shape A (A1..A4) - Tight Symmetric T-Lock:
    Bi-directional symmetric T-head with tighter lip gap (2.35 -> 1.75 mm), thicker clip
    body (7.10 -> 7.65 mm), and wider locking span (14.4 -> 15.6 mm).

  Shape B (B1..B4) - Hammer-Nut Cam-Stop (twist 90 deg CW):
    Asymmetric diagonal chamfers like commercial 3030 drop-in hammer T-nuts. Leading
    corners clear the cavity; square trailing corners hit a hard stop at 90 deg so it
    cannot over-rotate.

  Shape C (C1..C4) - Wedge-Ramp Self-Tightening Lock (twist 90 deg CW):
    T-head underside slopes from a generous entry gap (2.65..2.35 mm) down to a tight
    clamping gap (2.10..1.50 mm) across Z so twisting 90 deg CW wedges tightly against
    varying extrusion lip thicknesses, plus hammer-stop trailing corners.

  Shape D (D1..D4) - 90-Deg Snap-Detent Indexed Neck (bi-directional):
    Chamfered-square neck whose 45-deg cam diagonal (8.12 -> 8.75 mm) snaps elastically
    past the 8.0 mm slot opening and seats flat-on-flat (7.60 -> 7.95 mm) at 90 deg to
    prevent accidental spinning.

  Shape E (E1..E4) - Spring-Wing Preload Lock (bi-directional):
    Compliant swept-forward cantilever T-wings (1.55..1.70 mm thick) flex elastically
    into the 3030 cavity behind the aluminum lip for continuous zero-rattle preload,
    paired with a light anti-spin indexed neck.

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
class TwistClipSpec:
    code: str               # Crisp 2-char engraved ID: "A1" .. "E4"
    shape_kind: str         # "sym", "hammer", "ramp", "detent", "spring"
    col_idx: int            # 0..4 (A..E)
    row_idx: int            # 0..3 (1..4)
    color: str
    clip_z: float           # Z thickness (passes through 8.0 mm slot at drop-in)
    neck_w: float           # Neck width along X (spans 8.0 mm slot when locked)
    neck_chamf: float       # 46-deg corner chamfer horizontal width on neck XZ cross-section
    lip_y: float            # Primary lip clearance Y (or trailing clamp Y for ramp / tip Y for spring)
    lip_lead_y: float       # Leading lip clearance Y (used by "ramp"; equals lip_y otherwise)
    head_span_x: float      # Full T-head span along X inside 3030 cavity
    head_end_chamf: float   # 46-deg wing-tip chamfer width (leading corners for hammer/ramp; all for sym/detent/spring)
    wing_t: float = 1.60    # Spring wing beam thickness (used by "spring")


# 5 Shapes (A..E) x 4 Sizes (1..4) = 20 Variants
SPECS: tuple[TwistClipSpec, ...] = (
    # --- Group A: Tight Symmetric T-Lock (Bi-Directional Lip Pinch) ---
    TwistClipSpec("A1", "sym",    0, 0, "#4e9af1", 7.10, 7.30, 1.90, 2.35, 2.35, 14.40, 1.40),
    TwistClipSpec("A2", "sym",    0, 1, "#3b82d6", 7.30, 7.50, 1.95, 2.15, 2.15, 14.80, 1.40),
    TwistClipSpec("A3", "sym",    0, 2, "#2a6bb8", 7.50, 7.70, 2.00, 1.95, 1.95, 15.20, 1.35),
    TwistClipSpec("A4", "sym",    0, 3, "#1d5394", 7.65, 7.85, 2.05, 1.75, 1.75, 15.60, 1.35),

    # --- Group B: Hammer-Nut Cam-Stop (Twist 90 deg CW -> Hard Cavity Stop) ---
    TwistClipSpec("B1", "hammer", 1, 0, "#36b595", 7.20, 7.40, 1.92, 2.30, 2.30, 15.00, 2.15),
    TwistClipSpec("B2", "hammer", 1, 1, "#2a9d80", 7.35, 7.55, 1.98, 2.15, 2.15, 15.50, 2.20),
    TwistClipSpec("B3", "hammer", 1, 2, "#20856b", 7.50, 7.70, 2.02, 2.00, 2.00, 16.00, 2.25),
    TwistClipSpec("B4", "hammer", 1, 3, "#176b56", 7.65, 7.85, 2.08, 1.85, 1.85, 16.50, 2.30),

    # --- Group C: Wedge-Ramp Self-Tightening (Twist 90 deg CW -> Auto-Clamping Ramp) ---
    TwistClipSpec("C1", "ramp",   2, 0, "#8bc34a", 7.20, 7.40, 1.92, 2.10, 2.65, 14.80, 1.95),
    TwistClipSpec("C2", "ramp",   2, 1, "#74aa36", 7.30, 7.50, 1.96, 1.90, 2.55, 15.20, 2.00),
    TwistClipSpec("C3", "ramp",   2, 2, "#5f8f28", 7.45, 7.65, 2.00, 1.70, 2.45, 15.60, 2.05),
    TwistClipSpec("C4", "ramp",   2, 3, "#4c751d", 7.60, 7.75, 2.04, 1.50, 2.35, 16.00, 2.10),

    # --- Group D: 90-Deg Snap-Detent Indexed Neck (Anti-Spin Slot Cam) ---
    TwistClipSpec("D1", "detent", 3, 0, "#f5b841", 7.25, 7.60, 1.65, 2.25, 2.25, 14.80, 1.40),
    TwistClipSpec("D2", "detent", 3, 1, "#e89f24", 7.40, 7.75, 1.65, 2.15, 2.15, 15.00, 1.40),
    TwistClipSpec("D3", "detent", 3, 2, "#d48415", 7.50, 7.85, 1.60, 2.05, 2.05, 15.30, 1.38),
    TwistClipSpec("D4", "detent", 3, 3, "#b86b0a", 7.65, 7.95, 1.58, 1.95, 1.95, 15.60, 1.35),

    # --- Group E: Spring-Wing Preload Lock (Compliant Swept Wings + Light Detent Neck) ---
    TwistClipSpec("E1", "spring", 4, 0, "#eb6b56", 7.20, 7.55, 1.68, 2.15, 2.15, 14.80, 1.30, 1.55),
    TwistClipSpec("E2", "spring", 4, 1, "#db523d", 7.35, 7.65, 1.68, 1.95, 1.95, 15.20, 1.30, 1.60),
    TwistClipSpec("E3", "spring", 4, 2, "#c43c29", 7.50, 7.75, 1.68, 1.75, 1.75, 15.60, 1.30, 1.65),
    TwistClipSpec("E4", "spring", 4, 3, "#a32a1a", 7.60, 7.85, 1.68, 1.55, 1.55, 16.00, 1.30, 1.70),
)

# Shared Geometry Constants (all in mm)
SLOPE_DEG = 46.0          # > 45 deg for zero-support FDM printing
FLANGE_W = 13.60          # Wide rail-seating flange + flat label shoulder
RING_OFFSET_Y = -2.40     # Flat shoulder pad between rail face (Y=0) and ring bore fillet (Y=-7.0)
RING_LEN_R = 9.00         # Short elliptical ring semi-major centerline radius (24 mm outer, 12 mm inner)
RING_WID_R = 6.00         # Short elliptical ring semi-minor centerline radius (18 mm outer, 6 mm inner)
RING_WALL_W = 6.00        # Radial ring wall thickness
RING_BOT_CHAMF = 1.35     # 46-deg bottom chamfer on ring (zero overhangs)
RING_TOP_FILLET = 1.40    # Smooth wire-safe top fillet on ring
LABEL_STROKE_W = 0.84     # >= 0.762 mm FDM gap min (2+ nozzle widths) -> crisp groove, zero DFM warnings
LABEL_DEPTH = 0.60        # 3 layers at 0.2 mm layer height
LABEL_Y = -3.45           # Centered on flat shoulder pad (Y in [-5.97, -0.93], >= 0.93 mm margins)
LABEL_CHAR_DX = 2.45      # Half-spacing between letter (A..E) and digit (1..4)

# Print Plate Layout (5 columns A..E x 4 rows 1..4 = ~110 x 145 mm)
PLATE_PITCH_X = 23.00
PLATE_PITCH_Y = 38.00

# FDM-engineered geometric stroke glyphs (coordinates in mm, centered at (0, 0)):
# Every groove is 0.84 mm wide, every solid wall/island is >= 1.26 mm, every corner >= 52 deg.
GLYPH_STROKES: dict[str, tuple[tuple[tuple[float, float], tuple[float, float]], ...]] = {
    "A": (
        ((-1.50, -2.10), (-0.85,  2.10)),
        ((-0.85,  2.10), ( 0.85,  2.10)),
        (( 0.85,  2.10), ( 1.50, -2.10)),
        ((-1.22, -0.35), ( 1.22, -0.35)),
    ),
    "B": (
        ((-1.50, -2.10), (-1.50,  2.10)),
        ((-1.50,  2.10), ( 1.15,  2.10)),
        (( 1.15,  2.10), ( 1.15,  0.00)),
        ((-1.50,  0.00), ( 1.55,  0.00)),
        (( 1.55,  0.00), ( 1.55, -2.10)),
        (( 1.55, -2.10), (-1.50, -2.10)),
    ),
    "C": (
        (( 1.45,  2.10), (-1.45,  2.10)),
        ((-1.45,  2.10), (-1.45, -2.10)),
        ((-1.45, -2.10), ( 1.45, -2.10)),
    ),
    "D": (
        ((-1.50, -2.10), (-1.50,  2.10)),
        ((-1.50,  2.10), ( 0.60,  2.10)),
        (( 0.60,  2.10), ( 1.50,  1.20)),
        (( 1.50,  1.20), ( 1.50, -1.20)),
        (( 1.50, -1.20), ( 0.60, -2.10)),
        (( 0.60, -2.10), (-1.50, -2.10)),
    ),
    "E": (
        ((-1.45, -2.10), (-1.45,  2.10)),
        ((-1.45,  2.10), ( 1.45,  2.10)),
        ((-1.45,  0.00), ( 1.10,  0.00)),
        ((-1.45, -2.10), ( 1.45, -2.10)),
    ),
    "1": (
        ((-1.25,  1.15), ( 0.00,  2.10)),
        (( 0.00,  2.10), ( 0.00, -2.10)),
        ((-1.15, -2.10), ( 1.15, -2.10)),
    ),
    "2": (
        ((-1.45,  2.10), ( 1.45,  2.10)),
        (( 1.45,  2.10), ( 1.45,  0.00)),
        (( 1.45,  0.00), (-1.45,  0.00)),
        ((-1.45,  0.00), (-1.45, -2.10)),
        ((-1.45, -2.10), ( 1.45, -2.10)),
    ),
    "3": (
        ((-1.45,  2.10), ( 1.45,  2.10)),
        (( 1.45,  2.10), ( 1.45, -2.10)),
        (( 1.45, -2.10), (-1.45, -2.10)),
        ((-1.05,  0.00), ( 1.45,  0.00)),
    ),
    "4": (
        ((-1.45,  2.10), (-1.45, -0.10)),
        ((-1.45, -0.10), ( 1.45, -0.10)),
        (( 1.45,  2.10), ( 1.45, -2.10)),
    ),
}


def _build_label_cutout(code: str, z_top: float) -> bd.Part:
    """Build crisp FDM-safe engraved 2-character capsule-stroke cutout on Z = z_top."""
    assert len(code) == 2, f"Expected 2-char code, got {code!r}"
    r = LABEL_STROKE_W / 2.0
    with bd.BuildSketch(bd.Plane.XY.offset(z_top)) as sk:
        for ch, cx in ((code[0], -LABEL_CHAR_DX), (code[1], LABEL_CHAR_DX)):
            for (x0, y0), (x1, y1) in GLYPH_STROKES[ch]:
                mx = cx + (x0 + x1) / 2.0
                my = LABEL_Y + (y0 + y1) / 2.0
                length = math.hypot(x1 - x0, y1 - y0)
                ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
                with bd.Locations(bd.Pos(mx, my) * bd.Rot(0.0, 0.0, ang)):
                    bd.SlotCenterToCenter(length, LABEL_STROKE_W)
    return bd.extrude(sk.sketch, amount=-LABEL_DEPTH)


def neck_cam_width_45(spec: TwistClipSpec) -> float:
    """Return exact projected width of the octagonal neck across the slot at 45 deg mid-twist."""
    hw = spec.neck_w / 2.0
    hz = spec.clip_z / 2.0
    dx = spec.neck_chamf
    dz = dx * math.tan(math.radians(SLOPE_DEG))
    verts = [
        (-hw + dx, -hz), (hw - dx, -hz),
        (hw, -hz + dz), (hw, hz - dz),
        (hw - dx, hz), (-hw + dx, hz),
        (-hw, hz - dz), (-hw, -hz + dz),
    ]
    c = math.cos(math.radians(45.0))
    s = math.sin(math.radians(45.0))
    proj = [x * c + z * s for x, z in verts]
    return max(proj) - min(proj)


def _build_neck(spec: TwistClipSpec, y_end: float) -> bd.Part:
    """Build 46-deg chamfered octagonal/square neck from Y = -0.8 to y_end."""
    hw = spec.neck_w / 2.0
    dx = spec.neck_chamf
    dz = dx * math.tan(math.radians(SLOPE_DEG))
    assert hw - dx >= 1.10, f"{spec.code}: neck bottom flat too narrow ({2*(hw-dx):.2f})"
    assert spec.clip_z - 2.0 * dz >= 1.10, f"{spec.code}: neck vertical flat too short"

    with bd.BuildSketch(bd.Plane.XZ) as sk:
        bd.Polygon([
            (-hw + dx, 0.0),
            (hw - dx, 0.0),
            (hw, dz),
            (hw, spec.clip_z - dz),
            (hw - dx, spec.clip_z),
            (-hw + dx, spec.clip_z),
            (-hw, spec.clip_z - dz),
            (-hw, dz),
        ])
    # Plane.XZ normal is -Y, so negative extrude goes along +Y
    return bd.extrude(sk.sketch, amount=-(y_end + 0.8)).moved(bd.Pos(0.0, -0.8, 0.0))


def _head_poly_asym(
    hx_l: float, hx_r: float, y_back: float, y_full: float, y_tip: float, nose_taper: float = 1.25
) -> list[tuple[float, float]]:
    """Asymmetric-capable T-head XY cross-section with 45-deg nose taper clearing 3030 V-cavity."""
    tx_l = max(1.5, hx_l - nose_taper)
    tx_r = max(1.5, hx_r - nose_taper)
    return [
        (-hx_l, y_back),
        (hx_r, y_back),
        (hx_r, y_full),
        (tx_r, y_tip),
        (-tx_l, y_tip),
        (-hx_l, y_full),
    ]


def _build_head_sym(spec: TwistClipSpec) -> tuple[bd.Part, float]:
    """Symmetric T-head with 46-deg top & bottom wing-tip chamfers."""
    hx = spec.head_span_x / 2.0
    ch_x = spec.head_end_chamf
    ch_z = ch_x * math.tan(math.radians(SLOPE_DEG))
    y_back = spec.lip_y
    y_full = y_back + 1.55
    y_tip = min(y_full + 1.25, 5.55)

    with bd.BuildSketch(bd.Plane.XY) as s0:
        bd.Polygon(_head_poly_asym(hx - ch_x, hx - ch_x, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(ch_z)) as s1:
        bd.Polygon(_head_poly_asym(hx, hx, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z - ch_z)) as s2:
        bd.Polygon(_head_poly_asym(hx, hx, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z)) as s3:
        bd.Polygon(_head_poly_asym(hx - ch_x, hx - ch_x, y_back, y_full, y_tip))

    head = (
        bd.loft([s0.sketch, s1.sketch], ruled=True)
        + bd.extrude(s1.sketch, amount=spec.clip_z - 2.0 * ch_z)
        + bd.loft([s2.sketch, s3.sketch], ruled=True)
    )
    return head, y_back + 0.9


def _build_head_hammer(spec: TwistClipSpec) -> tuple[bd.Part, float]:
    """Asymmetric 3030 hammer-nut T-head: leading CW corners chamfered 46 deg, trailing corners square."""
    hx = spec.head_span_x / 2.0
    ch_x = spec.head_end_chamf
    ch_z = ch_x * math.tan(math.radians(SLOPE_DEG))
    assert 2.0 * ch_z < spec.clip_z - 1.0, f"{spec.code}: hammer chamfer too tall for clip_z"
    y_back = spec.lip_y
    y_full = y_back + 1.55
    y_tip = min(y_full + 1.25, 5.55)

    # CW twist (looking from -Y toward +Y): leading corners are (+X, Z=0) and (-X, Z=clip_z)
    with bd.BuildSketch(bd.Plane.XY) as s0:
        bd.Polygon(_head_poly_asym(hx, hx - ch_x, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(ch_z)) as s1:
        bd.Polygon(_head_poly_asym(hx, hx, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z - ch_z)) as s2:
        bd.Polygon(_head_poly_asym(hx, hx, y_back, y_full, y_tip))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z)) as s3:
        bd.Polygon(_head_poly_asym(hx - ch_x, hx, y_back, y_full, y_tip))

    head = (
        bd.loft([s0.sketch, s1.sketch], ruled=True)
        + bd.extrude(s1.sketch, amount=spec.clip_z - 2.0 * ch_z)
        + bd.loft([s2.sketch, s3.sketch], ruled=True)
    )
    return head, y_back + 0.9


def _build_head_ramp(spec: TwistClipSpec) -> tuple[bd.Part, float]:
    """Wedge-ramp self-tightening T-head (CW twist ramps underside tighter across Z) + hammer stop."""
    hx = spec.head_span_x / 2.0
    ch_x = spec.head_end_chamf
    ch_z = ch_x * math.tan(math.radians(SLOPE_DEG))
    y_tip = min(spec.lip_lead_y + 2.75, 5.60)
    z_levels = (0.0, ch_z, spec.clip_z - ch_z, spec.clip_z)
    nose_taper = 1.25

    def _wing_poly(side: int, z: float, inset_x: float) -> list[tuple[float, float]]:
        # side=+1 (+X wing): leading is Z=0 (lip_lead_y), trailing is Z=clip_z (lip_y)
        # side=-1 (-X wing): trailing is Z=0 (lip_y), leading is Z=clip_z (lip_lead_y)
        t = z / spec.clip_z
        if side == 1:
            y_back = spec.lip_lead_y + (spec.lip_y - spec.lip_lead_y) * t
        else:
            y_back = spec.lip_y + (spec.lip_lead_y - spec.lip_y) * t
        y_full = min(y_back + 1.55, y_tip - 0.90)
        x_out = hx - inset_x
        x_tip = max(1.4, x_out - nose_taper)
        x_in = -0.40 * side  # Overlap 0.40 mm across X=0 inside the solid neck
        if side == 1:
            return [
                (x_in, y_back),
                (x_out, y_back),
                (x_out, y_full),
                (x_tip, y_tip),
                (x_in, y_tip),
            ]
        return [
            (-x_out, y_back),
            (x_in, y_back),
            (x_in, y_tip),
            (-x_tip, y_tip),
            (-x_out, y_full),
        ]

    # Right wing (+X): chamfered at Z=0 (leading), square at Z=clip_z (trailing stop)
    r_insets = (ch_x, 0.0, 0.0, 0.0)
    r_sketches = []
    for z, ins in zip(z_levels, r_insets):
        with bd.BuildSketch(bd.Plane.XY.offset(z)) as sk:
            bd.Polygon(_wing_poly(1, z, ins))
        r_sketches.append(sk.sketch)
    right_wing = (
        bd.loft([r_sketches[0], r_sketches[1]], ruled=True)
        + bd.loft([r_sketches[1], r_sketches[2]], ruled=True)
        + bd.loft([r_sketches[2], r_sketches[3]], ruled=True)
    )

    # Left wing (-X): square at Z=0 (trailing stop), chamfered at Z=clip_z (leading)
    l_insets = (0.0, 0.0, 0.0, ch_x)
    l_sketches = []
    for z, ins in zip(z_levels, l_insets):
        with bd.BuildSketch(bd.Plane.XY.offset(z)) as sk:
            bd.Polygon(_wing_poly(-1, z, ins))
        l_sketches.append(sk.sketch)
    left_wing = (
        bd.loft([l_sketches[0], l_sketches[1]], ruled=True)
        + bd.loft([l_sketches[1], l_sketches[2]], ruled=True)
        + bd.loft([l_sketches[2], l_sketches[3]], ruled=True)
    )

    # Central stem plug ensures seamless inner blend between ramped wings
    stem = bd.Box(
        min(spec.neck_w - 2.0 * spec.neck_chamf, 3.4),
        y_tip - spec.lip_y,
        spec.clip_z,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, spec.lip_y, 0.0))

    return (right_wing + left_wing + stem), spec.lip_lead_y + 1.4


def _build_head_spring(spec: TwistClipSpec) -> tuple[bd.Part, float]:
    """Compliant swept-forward cantilever spring T-wings for zero-rattle elastic lip preload."""
    hx = spec.head_span_x / 2.0
    ch_x = spec.head_end_chamf
    ch_z = ch_x * math.tan(math.radians(SLOPE_DEG))
    wt = spec.wing_t
    y_tip_front = spec.lip_y          # Swept forward toward rail lip (1.55..2.15 mm)
    y_root_front = 3.25               # Recessed root gives long compliant cantilever arm
    y_root_back = y_root_front + wt   # ~4.85..4.95 mm (well clear of 3030 V-taper!)
    root_x = 1.90                     # Narrow central root hub maximizes spring flex length

    def _spring_poly(inset_x: float) -> list[tuple[float, float]]:
        # Interpolate tip Y along wing slope when inset_x trims the wing tips for 46-deg chamfer
        x_outer = hx - inset_x
        frac = (x_outer - root_x) / (hx - root_x)
        y_f = y_root_front + (y_tip_front - y_root_front) * frac
        y_b = y_f + wt
        # Slight inner neck reinforcement at center
        return [
            (-root_x, y_root_front),
            (-x_outer, y_f),
            (-x_outer, y_b),
            (-root_x - 0.35, y_root_back),
            (root_x + 0.35, y_root_back),
            (x_outer, y_b),
            (x_outer, y_f),
            (root_x, y_root_front),
        ]

    with bd.BuildSketch(bd.Plane.XY) as s0:
        bd.Polygon(_spring_poly(ch_x))
    with bd.BuildSketch(bd.Plane.XY.offset(ch_z)) as s1:
        bd.Polygon(_spring_poly(0.0))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z - ch_z)) as s2:
        bd.Polygon(_spring_poly(0.0))
    with bd.BuildSketch(bd.Plane.XY.offset(spec.clip_z)) as s3:
        bd.Polygon(_spring_poly(ch_x))

    wings = (
        bd.loft([s0.sketch, s1.sketch], ruled=True)
        + bd.extrude(s1.sketch, amount=spec.clip_z - 2.0 * ch_z)
        + bd.loft([s2.sketch, s3.sketch], ruled=True)
    )
    # Central hub extends neck to root of spring wings
    return wings, y_root_front + 0.9


def build_twist_clip_variant(spec: TwistClipSpec) -> bd.Part:
    """Build one complete 3030 twist-lock wire-guide clip flat on Z = 0 with engraved ID."""
    # 1. Locking head + neck (shape-specific)
    if spec.shape_kind in ("sym", "detent"):
        head, neck_y_end = _build_head_sym(spec)
    elif spec.shape_kind == "hammer":
        head, neck_y_end = _build_head_hammer(spec)
    elif spec.shape_kind == "ramp":
        head, neck_y_end = _build_head_ramp(spec)
    elif spec.shape_kind == "spring":
        head, neck_y_end = _build_head_spring(spec)
    else:
        raise ValueError(f"Unknown shape_kind: {spec.shape_kind}")

    neck = _build_neck(spec, neck_y_end)

    # 2. Flush exterior rail-seating flange + flat label pad (Y in [-6.85, 0.0], clear of bore fillet at -7.0)
    flange = bd.Box(
        FLANGE_W,
        6.85,
        spec.clip_z,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, 0.0))

    # 3. Short elliptical wire-guide ring extending along -Y
    outer_rx = RING_WID_R + RING_WALL_W / 2.0  # 9.0 mm (18 mm outer width)
    outer_ry = RING_LEN_R + RING_WALL_W / 2.0  # 12.0 mm (24 mm outer length)
    inner_rx = RING_WID_R - RING_WALL_W / 2.0  # 3.0 mm (6 mm inner width)
    inner_ry = RING_LEN_R - RING_WALL_W / 2.0  # 6.0 mm (12 mm inner length)
    y_center = RING_OFFSET_Y - outer_ry        # -14.4 mm (bore top at Y = -8.4 mm, fillet edge at -7.0 mm)

    ch_w = RING_BOT_CHAMF
    ch_h = ch_w * math.tan(math.radians(SLOPE_DEG))

    with bd.BuildSketch(bd.Plane.XY) as out_bot_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx - ch_w, outer_ry - ch_w)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as out_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(outer_rx, outer_ry)
    ring_outer = bd.loft([out_bot_sk.sketch, out_mid_sk.sketch], ruled=True) + bd.extrude(
        out_mid_sk.sketch, amount=spec.clip_z - ch_h
    )

    with bd.BuildSketch(bd.Plane.XY.offset(-0.1)) as in_bot_sk:
        with bd.Locations((0.0, y_center)):
            pad = 0.1 / math.tan(math.radians(SLOPE_DEG))
            bd.Ellipse(inner_rx + ch_w + pad, inner_ry + ch_w + pad)
    with bd.BuildSketch(bd.Plane.XY.offset(ch_h)) as in_mid_sk:
        with bd.Locations((0.0, y_center)):
            bd.Ellipse(inner_rx, inner_ry)
    ring_bore = bd.loft([in_bot_sk.sketch, in_mid_sk.sketch], ruled=True) + bd.extrude(
        in_mid_sk.sketch, amount=(spec.clip_z - ch_h) + 0.2
    )

    ring = ring_outer - ring_bore
    top_edges = ring.edges().filter_by(
        lambda e: abs(e.bounding_box().center().Z - spec.clip_z) < 0.05
    )
    ring = bd.fillet(top_edges, radius=RING_TOP_FILLET)

    flange_clean = flange - ring_bore
    part = (neck + head + flange_clean + ring).clean()

    # 4. Crisp FDM-safe engraved 2-character identifier ("A1".."E4") on the flat flange shoulder
    label_cut = _build_label_cutout(spec.code, spec.clip_z)
    part = (part - label_cut).clean()

    # Dimensional & manifold assertions
    assert len(part.solids()) == 1, f"{spec.code}: expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, f"{spec.code}: invalid geometry"
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-3 and abs(bb.max.Z - spec.clip_z) < 1e-3, (
        f"{spec.code}: Z bounds {bb.min.Z:.3f}..{bb.max.Z:.3f} vs 0..{spec.clip_z}"
    )
    assert spec.clip_z <= 7.80, f"{spec.code}: clip_z {spec.clip_z} too wide for 8.0 mm drop-in"

    part.label = f"{spec.code}_{spec.shape_kind}"
    part.color = spec.color
    part.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    return part


# Individual representative models (one per shape family) for exact single-part FDM DFM checks
@model
def twist_shape_a3():
    return build_twist_clip_variant(SPECS[2])   # A3 (Symmetric T-Lock)


@model
def twist_shape_b3():
    return build_twist_clip_variant(SPECS[6])   # B3 (Hammer-Nut Cam-Stop)


@model
def twist_shape_c3():
    return build_twist_clip_variant(SPECS[10])  # C3 (Wedge-Ramp Self-Tightening)


@model
def twist_shape_d3():
    return build_twist_clip_variant(SPECS[14])  # D3 (90-Deg Snap-Detent Neck)


@model
def twist_shape_e3():
    return build_twist_clip_variant(SPECS[18])  # E3 (Spring-Wing Preload)


@model
def twist_clip_fit_pack_20x():
    """All 20 twist-lock wire-guide clip variants (A1..E4) laid flat on Z = 0 for a single 3MF print."""
    placed = []
    x0 = -2.0 * PLATE_PITCH_X
    y0 = 1.5 * PLATE_PITCH_Y  # Row 1 (index 0) at top (+Y), Row 4 (index 3) at bottom (-Y)
    for spec in SPECS:
        part = build_twist_clip_variant(spec)
        px = x0 + spec.col_idx * PLATE_PITCH_X
        py = y0 - spec.row_idx * PLATE_PITCH_Y
        p = part.moved(bd.Pos(px, py, 0.0))
        p.label = f"{spec.code}_{spec.shape_kind}"
        p.color = spec.color
        p.material = plastics.petg(process=fdm(layer_height_mm=0.2))
        placed.append(p)
    return bd.Compound(children=placed, label="wire_guide_clip_twist3030_20x_fitpack")


@model
def twist_clip_shapes_on_rail():
    """Visual fit-check assembly: representative shapes A3, B3, C3, D3, E3 locked in a 3030 V-taper rail."""
    rail = extrusion_3030_vtaper(160.0).moved(bd.Pos(0.0, P.RAIL_SIZE / 2.0, -20.0))
    rail.label = "ref_rail_3030_vtaper"

    reps = [
        (SPECS[2],  twist_shape_a3().shape),
        (SPECS[6],  twist_shape_b3().shape),
        (SPECS[10], twist_shape_c3().shape),
        (SPECS[14], twist_shape_d3().shape),
        (SPECS[18], twist_shape_e3().shape),
    ]
    children = [rail]
    for idx, (spec, shp) in enumerate(reps):
        hz = spec.clip_z / 2.0
        p = shp.moved(bd.Pos(0.0, 0.0, -hz + idx * 28.0))
        p.label = f"{spec.code}_{spec.shape_kind}"
        p.color = spec.color
        children.append(p)
    return bd.Compound(children=children, label="twist_clip_shapes_on_rail")


if __name__ == "__main__":
    twist_shape_a3()
    twist_shape_b3()
    twist_shape_c3()
    twist_shape_d3()
    twist_shape_e3()
    twist_clip_fit_pack_20x()
    twist_clip_shapes_on_rail()
