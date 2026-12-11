"""Horizontal-Rail Parallel 3D-Printable NEMA 17 Stepper Holder (M8 T-Nut Bolted).

Mounts directly onto the OUTER vertical face of a HORIZONTAL bottom 30x30 Slot-8
(B-type) aluminum rail using two standard M8 x 16 mm T-nut bolts, with:
  - ZERO XY footprint inside the 500x500 mm CDPR cage interior (entire motor box sits
    cleanly outside the rail at Y >= 0).
  - Motor body, Ø5 mm shaft, and symmetric-flange spool oriented PARALLEL to the
    horizontal 30x30 rail (along +X / -X), slashing spool cantilever leverage in half
    (35.4 mm vs 69.4 mm on perpendicular vertical-post mounts) while putting the front
    M8 T-nut bolt directly alongside the spool drum (X = 43.5 vs 44.4 mm)!
  - Open outward motor casing (+Y) and open top (+Z) so the 6-pin JST PH connector
    exits straight outward away from the cage with full airflow and tool access.
  - 100% support-free FDM print orientation lying flat on Z = 0 (zero bridges,
    45-deg teardrop crowns on all horizontal M8/M3/pilot bores, 47.5-deg chamfered
    rear 3030 T-slot centering lugs).
  - Available in mirror-matched Right (+X shaft) and Left (-X shaft) variants so all
    four corners of the CDPR cube point their spools neatly toward the corner posts
    with near-zero cable fleet angle (~0.2 deg) up to the top wire-guide ring clips.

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
BOTTOM_FLOOR_T = 5.0         # Flat floor thickness under motor (sits flush on Z = 0)
FRONT_PLATE_T = P.CRADLE_FRONT_T  # 7.0 mm front M3 faceplate (3.6 mm cbore + 3.4 mm web)
REAR_STOP_T = 5.0            # Rear motor-stop wall thickness behind motor (-X)
REAR_STOP_H = 19.0           # Height of rear retention curb (leaves motor rear open for cooling)
OUTER_CURB_H = 4.5           # Subtle front-bottom retention lip on outer +Y floor edge
OUTER_CURB_W = 2.8

TAB_LEN_X = 24.0             # Length of each horizontal M8 mounting tab along rail (Ø20 mm wrench zone)
TAB_H_Z = P.RAIL_SIZE        # 30.0 mm tall — flush with horizontal 3030 rail top & bottom!
M8_HOLE_D = 8.6              # M8 bolt clearance bore (8.0 mm shank + 0.6 mm FDM clearance)
M8_BOLT_Z = P.RAIL_SIZE / 2.0  # 15.0 mm — dead center of horizontal 3030 rail T-slot

MOTOR_AXIAL_CLEAR = 0.8      # Axial fit clearance behind 48.0 mm NEMA 17 body
CAGE_INNER_Y = P.MOTOR_W + 2.0 * P.FIT_SLIP  # 42.8 mm
CAGE_INNER_Z = P.MOTOR_W + 2.0 * P.FIT_SLIP  # 42.8 mm

# Derived Assembly Coordinates (Right variant: shaft points +X, outward is +Y, print bed is Z=0)
X_MOTOR_FRONT = P.MOTOR_LEN / 2.0                        # +24.0 mm (motor front faceplate)
X_FRONT_OUT = X_MOTOR_FRONT + FRONT_PLATE_T              # +31.0 mm (outer front face)
X_MOTOR_BACK = -P.MOTOR_LEN / 2.0 - MOTOR_AXIAL_CLEAR    # -24.8 mm
X_REAR_OUT = X_MOTOR_BACK - REAR_STOP_T                  # -29.8 mm

X_TAB_REAR_MIN = X_REAR_OUT - TAB_LEN_X                  # -53.8 mm
X_TAB_FRONT_MAX = X_FRONT_OUT + TAB_LEN_X                # +55.0 mm
X_BOLT_REAR = X_REAR_OUT - TAB_LEN_X / 2.0               # -41.8 mm
X_BOLT_FRONT = X_FRONT_OUT + TAB_LEN_X / 2.0 + 0.5       # +43.5 mm (pitch = 85.3 mm!)

Y_MOTOR_IN = RAIL_BACK_WALL_T                            # +14.0 mm (clears M8 SHCS head by 2.46 mm!)
Y_MOTOR_CTR = Y_MOTOR_IN + CAGE_INNER_Y / 2.0            # +35.4 mm (HALF the 69.4 mm vertical cantilever!)
Y_MOTOR_OUT = Y_MOTOR_IN + CAGE_INNER_Y                  # +56.8 mm (open outward face)

Z_MOTOR_BOT = BOTTOM_FLOOR_T                             # +5.0 mm
Z_MOTOR_CTR = Z_MOTOR_BOT + CAGE_INNER_Z / 2.0           # +26.4 mm (spool bottom at +10.4 mm > 0!)
Z_MOTOR_TOP = Z_MOTOR_BOT + CAGE_INNER_Z                 # +47.8 mm
Z_WALL_TOP = Z_MOTOR_TOP + 5.0                           # +52.8 mm


def _teardrop_yz_sketch(cy: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing +Z (print UP!) in Plane.YZ."""
    with bd.BuildSketch(bd.Plane.YZ) as sk:
        with bd.Locations((cy, cz)):
            bd.Circle(radius)
            d = radius / math.sqrt(2.0)
            bd.Polygon([
                (-d, d),
                (0.0, radius * math.sqrt(2.0)),
                (d, d),
            ])
    return sk.sketch


def _teardrop_xz_sketch(cx: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing +Z (print UP!) in Plane.XZ."""
    with bd.BuildSketch(bd.Plane.XZ) as sk:
        with bd.Locations((cx, cz)):
            bd.Circle(radius)
            d = radius / math.sqrt(2.0)
            bd.Polygon([
                (-d, d),
                (0.0, radius * math.sqrt(2.0)),
                (d, d),
            ])
    return sk.sketch


def build_parallel_motor_cradle(mirror_x: bool = False) -> bd.Part:
    """Build 100% support-free horizontal-rail parallel M8 T-nut NEMA 17 cradle (flat on Z=0).

    Right variant (mirror_x=False):
      - Y = 0 sits flush against the outer vertical face of the bottom horizontal 3030 rail.
      - +Y points outward away from the cage (open casing face + JST connector!).
      - +X is the motor shaft & spool direction (parallel to the horizontal 3030 rail!).
      - Z = 0 is flat on the table / FDM print bed (ZERO supports, ZERO bridges!).
    """
    # Verify spool-flange clearance against front M8 DIN 912 socket head (Y_max=17.6, Z_top=21.5)
    spool_clear = math.hypot(Y_MOTOR_CTR - 17.6, Z_MOTOR_CTR - 21.5) - 16.0
    assert spool_clear >= 2.0, f"Spool flange clearance to front M8 bolt too small: {spool_clear:.2f} mm"
    assert Z_MOTOR_CTR - 16.0 >= 8.0, "Spool flange too close to table Z=0"

    # 1. Flat bottom floor deck under motor & front faceplate (Z = 0..BOTTOM_FLOOR_T)
    floor = bd.Box(
        X_FRONT_OUT - X_REAR_OUT,
        Y_MOTOR_OUT,
        BOTTOM_FLOOR_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    # 2. Solid rail-side structural wall behind motor (Y = 0..RAIL_BACK_WALL_T, Z = 0..Z_WALL_TOP)
    back_wall = bd.Box(
        X_FRONT_OUT - X_REAR_OUT,
        RAIL_BACK_WALL_T,
        Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    # 3. Full-height front M3 faceplate (X = X_MOTOR_FRONT..X_FRONT_OUT, Y = 0..Y_MOTOR_OUT)
    front_plate = bd.Box(
        FRONT_PLATE_T,
        Y_MOTOR_OUT,
        Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_MOTOR_FRONT, 0.0, 0.0))

    # 4. Rear motor-stop curb (X = X_REAR_OUT..X_MOTOR_BACK, Z = 0..REAR_STOP_H)
    rear_stop = bd.Box(
        REAR_STOP_T,
        Y_MOTOR_OUT,
        REAR_STOP_H,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, 0.0, 0.0))

    # 5. Subtle outer-bottom retention curb along +Y edge (keeps motor seated during assembly)
    outer_curb = bd.Box(
        X_FRONT_OUT - X_REAR_OUT,
        OUTER_CURB_W,
        OUTER_CURB_H,
        align=(bd.Align.MIN, bd.Align.MAX, bd.Align.MIN),
    ).moved(bd.Pos(X_REAR_OUT, Y_MOTOR_OUT, BOTTOM_FLOOR_T))

    cradle = floor + back_wall + front_plate + rear_stop + outer_curb

    # 6. Inside bottom-rail chamfer rib along Y = Y_MOTOR_IN (clears NEMA 17 4.5 mm chamfer, 45 deg -> 0 overhang!)
    with bd.BuildSketch(bd.Plane.YZ) as ch_sk:
        bd.Polygon([
            (Y_MOTOR_IN, Z_MOTOR_BOT),
            (Y_MOTOR_IN + 3.4, Z_MOTOR_BOT),
            (Y_MOTOR_IN, Z_MOTOR_BOT + 3.4),
        ])
    ch_rib = bd.extrude(ch_sk.sketch, amount=X_MOTOR_FRONT - X_MOTOR_BACK).moved(
        bd.Pos(X_MOTOR_BACK, 0.0, 0.0)
    )
    cradle = cradle + ch_rib

    # 7. Twin horizontal M8 T-nut mounting tabs flush with 3030 rail (Z = 0..30, Y = 0..8)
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

    # 8. Self-supporting horizontal 3030 T-slot centering lugs on rear face (Y = -2..0)
    #    47.5-deg bottom ramp so they print flat on Z=0 with ZERO supports!
    lug_d = 2.0
    lug_z_hi = M8_BOLT_Z + (P.SLOT_W / 2.0 - P.FIT_SLOT)   # 18.75 mm
    lug_z_lo = M8_BOLT_Z - (P.SLOT_W / 2.0 - P.FIT_SLOT)   # 11.25 mm
    lug_z_ramp = lug_z_lo - lug_d * math.tan(math.radians(47.5))  # 9.07 mm (> 45 deg!)
    with bd.BuildSketch(bd.Plane.YZ) as lug_sk:
        bd.Polygon([
            (0.0, lug_z_ramp),
            (-lug_d, lug_z_lo),
            (-lug_d, lug_z_hi),
            (0.0, lug_z_hi),
        ])
    for x0, span in ((X_REAR_OUT + 1.0, 18.0), (X_FRONT_OUT - 19.0, 18.0)):
        lug = bd.extrude(lug_sk.sketch, amount=span).moved(bd.Pos(x0, 0.0, 0.0))
        cradle = cradle + lug

    # 9. Front M3 faceplate cutouts: Ø22.5 mm pilot boss bore + 4x recessed M3 SHCS counterbores
    #    All with 45-deg teardrop crowns pointing +Z (print UP!) -> zero supports!
    r_boss = (P.MOTOR_BOSS_D + 0.5) / 2.0
    boss_bore = bd.extrude(_teardrop_yz_sketch(Y_MOTOR_CTR, Z_MOTOR_CTR, r_boss), amount=FRONT_PLATE_T + 4.0).moved(
        bd.Pos(X_MOTOR_FRONT - 2.0, 0.0, 0.0)
    )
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
            m3_thru = bd.extrude(_teardrop_yz_sketch(cy, cz, r_m3_thru), amount=FRONT_PLATE_T + 4.0).moved(
                bd.Pos(X_MOTOR_FRONT - 2.0, 0.0, 0.0)
            )
            m3_cbore = bd.extrude(_teardrop_yz_sketch(cy, cz, r_m3_cbore), amount=cbore_depth + 2.0).moved(
                bd.Pos(x_cbore_floor, 0.0, 0.0)
            )
            cradle = cradle - m3_thru - m3_cbore

    # 10. Twin horizontal M8 T-nut bolt clearance holes (Ø8.6 mm with 45-deg teardrop crown +Z)
    #     Note: Plane.XZ normal is -Y, so negative amount extrudes along +Y!
    r_m8 = M8_HOLE_D / 2.0
    for xb in (X_BOLT_REAR, X_BOLT_FRONT):
        m8_hole = bd.extrude(_teardrop_xz_sketch(xb, M8_BOLT_Z, r_m8), amount=-(FLANGE_T + 4.0)).moved(
            bd.Pos(0.0, -2.0, 0.0)
        )
        cradle = cradle - m8_hole

    # 11. Mirror across YZ plane for Left (-X shaft) corners while keeping Y>=0 outward & Z=0 flat!
    if mirror_x:
        cradle = bd.mirror(cradle, bd.Plane.YZ)

    cradle = cradle.clean()
    assert len(cradle.solids()) == 1, f"parallel_motor_cradle must be 1 solid, got {len(cradle.solids())}"
    assert cradle.is_valid, "parallel_motor_cradle geometry is invalid"
    bb = cradle.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4, f"Must sit dead-flat on Z=0, got {bb.min.Z}"

    cradle.label = "parallel_motor_cradle_left" if mirror_x else "parallel_motor_cradle_right"
    cradle.color = bd.Color(0.22, 0.25, 0.29, 1.0)
    return cradle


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

    # NEMA 17 rotated so front face is at X_MOTOR_FRONT (+X shaft) and JST connector faces +Y (outward!)
    # reference_nema17 has shaft along +Y and connector along +Z.
    # Rot(0, 90, 0) maps +Z -> +X, +Y -> +Y; wait: Rot(-90, 0, 0) maps +Y -> +Z, +Z -> -Y.
    # To map +Y (shaft) -> +X and +Z (connector) -> +Y: Rot(0, 0, -90) maps +Y -> +X, +X -> -Y, +Z -> +Z;
    # then Rot(-90, 0, 0) maps +Z -> +Y! Check: R_x(-90) * R_z(-90):
    #   +Y -> +X -> +X (shaft!)
    #   +Z -> +Z -> +Y (connector outward!)
    #   +X -> -Y -> -Z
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
    """Export printable STLs, pair kit, and full STEP assembly to cad/out/."""
    out_dir = Path(__file__).resolve().parent / "out"
    stl_dir = out_dir / "stl"
    stl_dir.mkdir(parents=True, exist_ok=True)

    right = build_parallel_motor_cradle(mirror_x=False)
    left = build_parallel_motor_cradle(mirror_x=True)

    # Printable Left + Right pair side-by-side flat on Z = 0
    left_placed = left.moved(bd.Pos(0.0, 68.0, 0.0))
    kit = bd.Compound(children=[right, left_placed], label="stepper_holder_parallel_pair_kit")
    asm = build_parallel_assembly()

    bd.export_stl(right, str(stl_dir / "11_parallel_motor_cradle_right.stl"))
    bd.export_stl(left, str(stl_dir / "12_parallel_motor_cradle_left.stl"))
    bd.export_stl(kit, str(stl_dir / "stepper_holder_parallel_pair_kit.stl"))
    bd.export_step(right, str(out_dir / "stepper_holder_parallel_right.step"))
    bd.export_step(left, str(out_dir / "stepper_holder_parallel_left.step"))
    bd.export_step(kit, str(out_dir / "stepper_holder_parallel_pair_kit.step"))
    bd.export_step(asm, str(out_dir / "stepper_holder_parallel_assembly.step"))

    bb_r = right.bounding_box()
    print(f"Exported parallel motor holder right: X=[{bb_r.min.X:.2f},{bb_r.max.X:.2f}] Y=[{bb_r.min.Y:.2f},{bb_r.max.Y:.2f}] Z=[{bb_r.min.Z:.2f},{bb_r.max.Z:.2f}]")
    print(f"Bolt centers X = {X_BOLT_REAR:.1f} / +{X_BOLT_FRONT:.1f} mm (pitch {X_BOLT_FRONT - X_BOLT_REAR:.1f} mm), Z = {M8_BOLT_Z:.1f} mm")
    print(f"Motor center (Y, Z) = ({Y_MOTOR_CTR:.1f}, {Z_MOTOR_CTR:.1f}) mm — cantilever reduced from 69.4 mm to {Y_MOTOR_CTR:.1f} mm!")


if __name__ == "__main__":
    export_all()
