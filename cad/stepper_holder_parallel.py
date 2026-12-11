"""Horizontal-Rail Parallel 3D-Printable NEMA 17 Stepper Holder (M8 T-Nut Bolted, Full Top + Bottom Box).

Mounts directly onto the OUTER vertical face of a HORIZONTAL bottom 30x30 Slot-8
(B-type) aluminum rail using two standard M8 x 16 mm T-nut bolts, with:
  - ZERO XY footprint inside the 500x500 mm CDPR cage interior (entire motor box sits
    cleanly outside the rail at Y >= 0).
  - Full 4-wall structural cage: 5.0 mm bottom wall + 5.0 mm INTEGRAL TOP WALL +
    14.0 mm rail-side backing wall + 7.0 mm front M3 faceplate + rear stop wall.
    Ties the top of the front faceplate solidly back into the rear rail wall so upward
    cable tension (+Z) and stepper vibration cannot flex or delaminate the faceplate.
  - 100% support-free single-piece FDM print orientation lying FLAT on the rear rail
    face (Y = 0 on print bed, +Y upward):
      * Continuous unbroken X-Z filament perimeters carry both the upward (+Z) cable
        pull and horizontal M8 clamping loads completely IN-PLANE (zero Z-delamination!).
      * Both M8 bolt bores print vertically (perfect round holes, zero teardrops needed).
      * Ø22.5 mm pilot bore & 4x recessed M3 SHCS counterbores have 45-deg teardrop
        crowns pointing toward print +Z (assembly +Y) -> 0.0 mm² overhangs!
  - Motor body, Ø5 mm shaft, and symmetric-flange spool oriented PARALLEL to the
    horizontal 30x30 rail (along +X / -X), slashing spool cantilever leverage in half
    (35.4 mm vs 69.4 mm on perpendicular vertical-post mounts) while placing the front
    M8 T-nut bolt directly alongside the spool drum (X = 43.5 vs 44.4 mm).
  - Open outward motor face (+Y) with 2.5 mm rear axial clearance so the NEMA 17 drops
    straight in from the outside, engages the Ø22 mm pilot boss, and exposes the 6-pin
    JST PH connector straight outward away from the cage.
  - Available in mirror-matched Right (+X shaft) and Left (-X shaft) variants for all
    8 corners/rails of an 8-motor CDPR cube.

Run standalone with build123d:
    uv run --with build123d python cad/stepper_holder_parallel.py
"""

from pathlib import Path
import math
import build123d as bd
import params as P

# ---------------------------------------------------------------------------
# Parametric Dimensions (mm)
# ---------------------------------------------------------------------------
FLANGE_T = 8.0               # Rear M8 rail-mounting tab thickness (ideal for M8 x 16 mm SHCS)
RAIL_BACK_WALL_T = 14.0      # Solid backing bridge from rail face (Y=0) to motor inner face (Y=14)
WALL_T = 5.0                 # Both bottom AND integral top cage wall thickness
FRONT_PLATE_T = P.CRADLE_FRONT_T  # 7.0 mm front M3 faceplate (3.6 mm cbore + 3.4 mm web)
REAR_STOP_T = 5.0            # Full-height rear structural end wall closing the X-Z box loop

TAB_LEN_X = 24.0             # Length of each horizontal M8 mounting tab along rail (Ø20 mm wrench zone)
TAB_H_Z = P.RAIL_SIZE        # 30.0 mm tall — flush with horizontal 3030 rail top & bottom!
M8_HOLE_D = 8.6              # M8 bolt clearance bore (8.0 mm shank + 0.6 mm FDM clearance)
M8_BOLT_Z = P.RAIL_SIZE / 2.0  # 15.0 mm — dead center of horizontal 3030 rail T-slot

# 2.5 mm axial clearance behind 48 mm motor lets the Ø22x2 mm front pilot boss clear when
# dropping the motor straight in from the open outward (+Y) face, then sliding +2 mm into bore!
MOTOR_AXIAL_CLEAR = 2.5
CAGE_INNER_Y = P.MOTOR_W + 2.0 * P.FIT_SLIP  # 42.8 mm
CAGE_INNER_Z = P.MOTOR_W + 2.0 * P.FIT_SLIP  # 42.8 mm

# Derived Assembly Coordinates (Right variant: shaft points +X, outward is +Y, rail face Y=0)
X_MOTOR_FRONT = P.MOTOR_LEN / 2.0                        # +24.0 mm (motor front faceplate)
X_FRONT_OUT = X_MOTOR_FRONT + FRONT_PLATE_T              # +31.0 mm (outer front face)
X_MOTOR_BACK = -P.MOTOR_LEN / 2.0 - MOTOR_AXIAL_CLEAR    # -26.5 mm
X_REAR_OUT = X_MOTOR_BACK - REAR_STOP_T                  # -31.5 mm

X_TAB_REAR_MIN = X_REAR_OUT - TAB_LEN_X                  # -55.5 mm
X_TAB_FRONT_MAX = X_FRONT_OUT + TAB_LEN_X                # +55.0 mm
X_BOLT_REAR = X_REAR_OUT - TAB_LEN_X / 2.0               # -43.5 mm
X_BOLT_FRONT = X_FRONT_OUT + TAB_LEN_X / 2.0 + 0.5       # +43.5 mm (symmetric 87.0 mm pitch!)

Y_MOTOR_IN = RAIL_BACK_WALL_T                            # +14.0 mm (clears M8 SHCS head by 2.46 mm!)
Y_MOTOR_CTR = Y_MOTOR_IN + CAGE_INNER_Y / 2.0            # +35.4 mm (HALF the 69.4 mm vertical cantilever!)
Y_MOTOR_OUT = Y_MOTOR_IN + CAGE_INNER_Y                  # +56.8 mm (open outward face)

Z_MOTOR_BOT = WALL_T                                     # +5.0 mm
Z_MOTOR_CTR = Z_MOTOR_BOT + CAGE_INNER_Z / 2.0           # +26.4 mm (spool bottom at +10.4 mm > 0!)
Z_MOTOR_TOP = Z_MOTOR_BOT + CAGE_INNER_Z                 # +47.8 mm
Z_WALL_TOP = Z_MOTOR_TOP + WALL_T                        # +52.8 mm


def _teardrop_yz_plus_y_sketch(cy: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing +Y (print UP when lying flat on Y=0!) in Plane.YZ."""
    with bd.BuildSketch(bd.Plane.YZ) as sk:
        with bd.Locations((cy, cz)):
            bd.Circle(radius)
            d = radius / math.sqrt(2.0)
            bd.Polygon([
                (d, -d),
                (radius * math.sqrt(2.0), 0.0),
                (d, d),
            ])
    return sk.sketch


def build_parallel_motor_cradle(mirror_x: bool = False) -> bd.Part:
    """Build 100% support-free horizontal-rail parallel M8 T-nut NEMA 17 cradle (assembly coords).

    Right variant (mirror_x=False):
      - Y = 0 sits flush against the outer vertical face of the bottom horizontal 3030 rail.
      - +Y points outward away from the cage (open casing face + JST connector!).
      - +X is the motor shaft & spool direction (parallel to the horizontal 3030 rail!).
      - Z = 0 is flush with bottom of the 3030 rail; Z = 52.8 mm is top of integral top cage wall.
    """
    # Verify spool-flange clearance against front M8 DIN 912 socket head (Y_max=17.6, Z_top=21.5)
    spool_clear = math.hypot(Y_MOTOR_CTR - 17.6, Z_MOTOR_CTR - 21.5) - 16.0
    assert spool_clear >= 2.0, f"Spool flange clearance to front M8 bolt too small: {spool_clear:.2f} mm"
    assert Z_MOTOR_CTR - 16.0 >= 8.0, "Spool flange too close to table Z=0"

    cage_len_x = X_FRONT_OUT - X_REAR_OUT

    # 1. Solid rail-side structural back wall (Y = 0..14.0, Z = 0..52.8) — flat print bed on Y = 0!
    back_wall = bd.Box(
        cage_len_x,
        RAIL_BACK_WALL_T,
        Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    # 2. Bottom cage wall (Z = 0..5.0) AND integral TOP cage wall (Z = 47.8..52.8)
    bot_wall = bd.Box(
        cage_len_x,
        Y_MOTOR_OUT,
        WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    top_wall = bd.Box(
        cage_len_x,
        Y_MOTOR_OUT,
        WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, Z_MOTOR_TOP))

    # 3. Full-height front M3 faceplate (X = 24.0..31.0, Y = 0..56.8, Z = 0..52.8)
    front_plate = bd.Box(
        FRONT_PLATE_T,
        Y_MOTOR_OUT,
        Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_MOTOR_FRONT, 0.0, 0.0))

    # 4. Full-height rear structural tie wall closing the rigid box loop (with center cooling window!)
    rear_wall = bd.Box(
        REAR_STOP_T,
        Y_MOTOR_OUT,
        Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    cradle = back_wall + bot_wall + top_wall + front_plate + rear_wall

    # Carve a clean 45-deg teardrop-topped rear ventilation/wiring cutout in rear_wall
    rear_vent = bd.extrude(_teardrop_yz_plus_y_sketch(Y_MOTOR_CTR, Z_MOTOR_CTR, 13.0), amount=REAR_STOP_T + 4.0).moved(
        bd.Pos(X_REAR_OUT - 2.0, 0.0, 0.0)
    )
    cradle = cradle - rear_vent

    # 5. Inside bottom & top corner 45-deg chamfer ribs along rail-side wall (Y = 14.0)
    #    Match NEMA 17 4.5 mm corner chamfers and slope 45 deg up from print bed Y = 0 -> 0 overhangs!
    for z_corner, z_sign in ((Z_MOTOR_BOT, 1.0), (Z_MOTOR_TOP, -1.0)):
        with bd.BuildSketch(bd.Plane.YZ) as ch_sk:
            bd.Polygon([
                (Y_MOTOR_IN, z_corner),
                (Y_MOTOR_IN + 3.4, z_corner),
                (Y_MOTOR_IN, z_corner + z_sign * 3.4),
            ])
        ch_rib = bd.extrude(ch_sk.sketch, amount=X_MOTOR_FRONT - X_MOTOR_BACK).moved(
            bd.Pos(X_MOTOR_BACK, 0.0, 0.0)
        )
        cradle = cradle + ch_rib

    # 6. Twin symmetric horizontal M8 T-nut mounting tabs flush with 3030 rail (Z = 0..30, Y = 0..8)
    rear_tab = bd.Box(
        TAB_LEN_X + 0.5,
        FLANGE_T,
        TAB_H_Z,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_TAB_REAR_MIN, 0.0, 0.0))

    front_tab = bd.Box(
        TAB_LEN_X + 0.5,
        FLANGE_T,
        TAB_H_Z,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_FRONT_OUT - 0.5, 0.0, 0.0))

    cradle = cradle + rear_tab + front_tab

    # 7. Front M3 faceplate bores: Ø22.5 mm pilot boss + 4x recessed M3 SHCS counterbores
    #    All have 45-deg teardrop crowns pointing +Y (print UP when flat on Y=0!) -> 0 overhangs!
    r_boss = (P.MOTOR_BOSS_D + 0.5) / 2.0
    boss_bore = bd.extrude(
        _teardrop_yz_plus_y_sketch(Y_MOTOR_CTR, Z_MOTOR_CTR, r_boss),
        amount=FRONT_PLATE_T + 4.0,
    ).moved(bd.Pos(X_MOTOR_FRONT - 2.0, 0.0, 0.0))
    cradle = cradle - boss_bore

    half_pitch = P.MOTOR_HOLE_PITCH / 2.0
    r_m3_thru = 1.7
    r_m3_cbore = P.CRADLE_M3_CBORE_D / 2.0      # 3.25 mm (Ø6.5 mm)
    cbore_depth = P.CRADLE_M3_CBORE_DEPTH       # 3.6 mm (leaves 3.4 mm web)
    x_cbore_floor = X_FRONT_OUT - cbore_depth

    for sy in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            cy = Y_MOTOR_CTR + sy * half_pitch
            cz = Z_MOTOR_CTR + sz * half_pitch
            m3_thru = bd.extrude(
                _teardrop_yz_plus_y_sketch(cy, cz, r_m3_thru),
                amount=FRONT_PLATE_T + 4.0,
            ).moved(bd.Pos(X_MOTOR_FRONT - 2.0, 0.0, 0.0))
            m3_cbore = bd.extrude(
                _teardrop_yz_plus_y_sketch(cy, cz, r_m3_cbore),
                amount=cbore_depth + 2.0,
            ).moved(bd.Pos(x_cbore_floor, 0.0, 0.0))
            cradle = cradle - m3_thru - m3_cbore

    # 8. Twin clean round M8 T-nut bolt clearance holes (vertical along +Y in print orientation!)
    r_m8 = M8_HOLE_D / 2.0
    for xb in (X_BOLT_REAR, X_BOLT_FRONT):
        m8_hole = bd.Cylinder(
            r_m8,
            FLANGE_T + 4.0,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        ).moved(bd.Pos(xb, -2.0, M8_BOLT_Z) * bd.Rot(-90, 0, 0))
        cradle = cradle - m8_hole

    # 9. Mirror across YZ plane for Left (-X shaft) corners while keeping Y=0 flat & +Y outward!
    if mirror_x:
        cradle = bd.mirror(cradle, bd.Plane.YZ)

    cradle = cradle.clean()
    assert len(cradle.solids()) == 1, f"parallel_motor_cradle must be 1 solid, got {len(cradle.solids())}"
    assert cradle.is_valid, "parallel_motor_cradle geometry is invalid"
    bb = cradle.bounding_box()
    assert abs(bb.min.Y - 0.0) < 1e-4, f"Rear rail mounting face must be dead-flat on Y=0, got {bb.min.Y}"

    cradle.label = "parallel_motor_cradle_left" if mirror_x else "parallel_motor_cradle_right"
    cradle.color = bd.Color(0.22, 0.25, 0.29, 1.0)
    return cradle


def orient_for_print(part: bd.Part) -> bd.Part:
    """Place the flat rear rail-mounting face (Y = 0) flat on the print bed Z = 0 (ZERO supports!)."""
    # Rot(90, 0, 0) maps (x, y, z) -> (x, -z, y), so Y=0..56.8 maps to print Z=0..56.8!
    printed = part.moved(bd.Rot(90, 0, 0))
    bb = printed.bounding_box()
    printed = printed.moved(bd.Pos(0.0, -(bb.min.Y + bb.max.Y) / 2.0, -bb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4
    return printed


def _build_m8_fastener_horiz(x_pos: float, label_prefix: str) -> bd.Compound:
    """Reference M8 x 16 mm DIN 912 SHCS + washer + 3030 M8 T-nut at (x_pos, Y=0, Z=15)."""
    washer = (
        bd.Cylinder(8.0, 1.55, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
        - bd.Cylinder(4.2, 2.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
    ).moved(bd.Pos(x_pos, FLANGE_T + 0.05, M8_BOLT_Z) * bd.Rot(-90, 0, 0))
    washer.color = bd.Color(0.75, 0.77, 0.80, 1.0)
    washer.label = f"{label_prefix}_washer"

    head = bd.Cylinder(6.5, 8.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN)).moved(
        bd.Pos(x_pos, FLANGE_T + 1.65, M8_BOLT_Z) * bd.Rot(-90, 0, 0)
    )
    shank = bd.Cylinder(3.95, 15.9, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MAX)).moved(
        bd.Pos(x_pos, FLANGE_T + 1.65, M8_BOLT_Z) * bd.Rot(-90, 0, 0)
    )
    bolt = (head + shank).clean()
    bolt.color = bd.Color(0.18, 0.20, 0.23, 1.0)
    bolt.label = f"{label_prefix}_bolt_m8x16"

    tnut = bd.Box(16.0, 3.5, 15.8, align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.CENTER)).moved(
        bd.Pos(x_pos, -P.SLOT_LIP_T - 0.1, M8_BOLT_Z)
    )
    tnut.color = bd.Color(0.60, 0.63, 0.67, 1.0)
    tnut.label = f"{label_prefix}_tnut"

    return bd.Compound(children=[bolt, washer, tnut], label=f"{label_prefix}_assembly")


def build_parallel_assembly() -> bd.Compound:
    """Complete horizontal-rail parallel NEMA 17 winch assembly with reference 3030 rail & M8 hardware."""
    from reference_frame import extrusion_3030, reference_nema17

    cradle = build_parallel_motor_cradle(mirror_x=False)
    rail = extrusion_3030(180.0).moved(bd.Pos(-90.0, -P.RAIL_SIZE / 2.0, P.RAIL_SIZE / 2.0) * bd.Rot(0, 90, 0))
    rail.label = "ref_bottom_rail_3030"

    motor = reference_nema17(P.MOTOR_LEN).moved(
        bd.Pos(X_MOTOR_FRONT, Y_MOTOR_CTR, Z_MOTOR_CTR) * bd.Rot(-90, 0, 0) * bd.Rot(0, 0, -90)
    )
    m8_rear = _build_m8_fastener_horiz(X_BOLT_REAR, "ref_m8_rear")
    m8_front = _build_m8_fastener_horiz(X_BOLT_FRONT, "ref_m8_front")

    return bd.Compound(
        children=[cradle, rail, motor, m8_rear, m8_front],
        label="stepper_holder_parallel_assembly",
    )


def export_all() -> None:
    """Export assembly-oriented STLs (for sim/CAD), print-flat pair kit (Y=0 on bed), and STEPs."""
    out_dir = Path(__file__).resolve().parent / "out"
    stl_dir = out_dir / "stl"
    stl_dir.mkdir(parents=True, exist_ok=True)

    right = build_parallel_motor_cradle(mirror_x=False)
    left = build_parallel_motor_cradle(mirror_x=True)

    # Print-oriented Left + Right pair lying flat on their Y=0 rail face (Z=0 bed, ZERO supports!)
    right_print = orient_for_print(right)
    left_print = orient_for_print(left).moved(bd.Pos(0.0, 64.0, 0.0))
    kit = bd.Compound(children=[right_print, left_print], label="stepper_holder_parallel_pair_kit")
    asm = build_parallel_assembly()

    bd.export_stl(right, str(stl_dir / "11_parallel_motor_cradle_right.stl"))
    bd.export_stl(left, str(stl_dir / "12_parallel_motor_cradle_left.stl"))
    bd.export_stl(kit, str(stl_dir / "stepper_holder_parallel_pair_kit.stl"))
    bd.export_step(right_print, str(out_dir / "stepper_holder_parallel_right.step"))
    bd.export_step(left_print, str(out_dir / "stepper_holder_parallel_left.step"))
    bd.export_step(kit, str(out_dir / "stepper_holder_parallel_pair_kit.step"))
    bd.export_step(asm, str(out_dir / "stepper_holder_parallel_assembly.step"))

    bb_r = right.bounding_box()
    print(f"Exported full-box parallel motor holder: X=[{bb_r.min.X:.2f},{bb_r.max.X:.2f}] Y=[{bb_r.min.Y:.2f},{bb_r.max.Y:.2f}] Z=[{bb_r.min.Z:.2f},{bb_r.max.Z:.2f}]")
    print(f"Bolt centers X = {X_BOLT_REAR:.1f} / +{X_BOLT_FRONT:.1f} mm (pitch {X_BOLT_FRONT - X_BOLT_REAR:.1f} mm), Z = {M8_BOLT_Z:.1f} mm")


if __name__ == "__main__":
    export_all()
