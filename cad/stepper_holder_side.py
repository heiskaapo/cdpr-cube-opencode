"""Vertical-Rail Side-Mount 3D-Printable NEMA 17 Stepper Holder (M8 T-Nut Bolted).

Mounts directly to the side T-slot of a VERTICAL 30x30 Slot-8 (B-type) aluminum post
using two standard M8 T-nut bolts (e.g. M8 x 16 mm SHCS or hex bolts + M8 washers),
with the motor shaft & spool pointing straight OUTWARD horizontally (+Y, perpendicular
to the vertical rail).

Sized for the Shenli SL42S247A (42.3x42.3x48 mm NEMA 17, 2.5 A, Ø5 mm D-shaft, side-
exiting 6-pin JST PH 2.0 mm connector).

Design highlights:
  - Vertical 30x30 rail attachment (2x M8 T-nut bolts):
      * Symmetric top and bottom 8.0 mm thick M8 mounting tabs (75.8 mm bolt pitch along
        the vertical T-slot) sized directly for standard M8 x 16 mm bolts + 3030 M8 T-nuts
        with generous Ø20 mm flat washer/socket-wrench landing zones around each Ø8.6 mm
        teardrop clearance hole.
      * Twin rear 47.5-deg chamfered T-slot centering lugs (52.8 mm vertical span inside
        the 8.0 mm aluminum T-slot) lock horizontal alignment and prevent twist under
        motor reaction torque.
      * Heavy 5.0 mm edge stiffening ribs tie both M8 tabs into the motor cage walls
        while staying 11.4 mm clear of the M8 wrench zone.
      * 100% top-bottom symmetric: flip 180 deg to put the open connector side on either
        the left (-X) or right (+X) for all four corners of the CDPR cube.
  - Motor retention & snag-free front face:
      * 3-sided full-length 48 mm cage (top, bottom, and one side wall; 1.0 mm rear gap
        to the vertical rail) with the opposite side (+X) completely open so the 6-pin
        JST PH connector and cable exit straight out with zero interference from either
        M8 bolt.
      * 7.0 mm thick front faceplate with Ø22.5 mm teardrop pilot boss bore and 4 deep
        recessed M3 counterbores (Ø6.5 x 3.6 mm deep, 3.4 mm bearing web) so 3.0 mm tall
        M3 DIN 912 socket heads sit 0.60 mm below flush (snag-free for thin fishing wire).
      * Open rear bay allows sliding the motor straight in from the back, tightening the
        4 recessed M3 x 8 mm bolts, then bolting the holder onto the vertical rail with
        the two M8 T-nut bolts.
  - Support-free FDM print orientation (lies flat on its X = -26.4 mm outer side wall):
      * Continuous extruded filament runs in the Y-Z plane directly from both M8 bolt
        tabs through the top, bottom, and side walls into the front M3 faceplate for
        maximum cantilever strength and zero layer-delamination risk.
      * All holes (Ø22.5 pilot bore, 4x M3 counterbores, 2x M8 bolt holes) have 45-deg
        teardrop crowns oriented toward print +Z (+X in assembly coords) -> ZERO supports
        and 0 mm² overhangs under 45 deg!

Check: cad model dfm "$ID" --process printing --technology fdm --layer-height 0.2
"""

import math
import build123d as bd
from bd_materials import metals, plastics
from bd_materials.processes import fdm
from cad import model, step, stl, threemf
import params as P
from motor_spool_v2 import build_motor_spool_v2
from reference_frame import extrusion_3030, reference_nema17

# Vertical-rail M8 T-nut mounting dimensions (mm)
VERT_FLANGE_T = 8.0          # Rear M8 flange thickness (ideal for M8 x 16 mm T-nut bolts)
VERT_TAB_H = 23.0            # Height of each M8 tab above/below cage walls (Ø20 mm wrench clear!)
VERT_M8_HOLE_D = 8.6         # M8 bolt clearance bore (8.0 mm shank + 0.6 mm FDM clearance)
VERT_MOTOR_REAR_GAP = 1.0    # Clearance from vertical 3030 rail face (Y=0) to motor rear
SHORT_MOTOR_LEN = 34.0       # 42BYGH162-A-21DH compact NEMA 17 body length (34 mm, 21 mm D-shaft)
SHORT_MOTOR_REAR_GAP = 1.5   # Rear clearance for 34 mm motor (35.5 mm clear cavity)

# Derived vertical (Z) layout — symmetric about motor center Z = 49.4 mm
_WALL_T = P.CRADLE_WALL_T                             # 5.0 mm
_CAGE_INNER_Z = P.MOTOR_W + 2.0 * P.FIT_SLIP          # 42.8 mm
Z_BOT_TAB_END = VERT_TAB_H                            # 23.0 mm
Z_MOTOR_BOT = Z_BOT_TAB_END + _WALL_T                 # 28.0 mm
Z_MOTOR_CTR = Z_MOTOR_BOT + _CAGE_INNER_Z / 2.0       # 49.4 mm
Z_MOTOR_TOP = Z_MOTOR_BOT + _CAGE_INNER_Z             # 70.8 mm
Z_TOP_WALL_TOP = Z_MOTOR_TOP + _WALL_T                # 75.8 mm
Z_TOTAL_H = Z_TOP_WALL_TOP + VERT_TAB_H               # 98.8 mm
Z_BOLT_BOT = VERT_TAB_H / 2.0                         # 11.5 mm
Z_BOLT_TOP = Z_TOP_WALL_TOP + VERT_TAB_H / 2.0        # 87.3 mm (75.8 mm vertical pitch)


def _teardrop_x_sketch(cy: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing toward +X (print UP!) in Plane.XZ."""
    # Note: Plane.XZ local axes are (X, Z); this helper draws centered at (cy=X, cz=Z).
    with bd.BuildSketch(bd.Plane.XZ) as sk:
        with bd.Locations((cy, cz)):
            bd.Circle(radius)
            d = radius / math.sqrt(2.0)
            bd.Polygon([
                (d, -d),
                (radius * math.sqrt(2.0), 0.0),
                (d, d),
            ])
    return sk.sketch


def reference_vertical_rail(length: float = 160.0) -> bd.Part:
    """Vertical 3030 rail running along Z, centered on X=0, front mounting face at Y=0.

    Rail occupies X in [-15, +15], Y in [-30, 0], centered vertically around Z_MOTOR_CTR.
    """
    z_start = Z_MOTOR_CTR - length / 2.0
    rail = extrusion_3030(length).moved(bd.Pos(0.0, -P.RAIL_SIZE / 2.0, z_start))
    rail.label = "ref_vertical_rail_3030"
    return rail


def reference_m8_fastener(z_pos: float, label_prefix: str) -> bd.Compound:
    """Reference M8 x 16 mm DIN 912 socket head bolt + M8 washer + 3030 M8 T-nut (non-overlapping)."""
    # M8 DIN 125 flat washer (Ø16 x Ø8.4 x 1.6 mm, Y = 8.05..9.65)
    washer = (
        bd.Cylinder(8.0, 1.55, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
        - bd.Cylinder(4.2, 2.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
    ).moved(bd.Pos(0.0, VERT_FLANGE_T + 0.05, z_pos) * bd.Rot(-90, 0, 0))
    washer.material = metals.stainless()
    washer.color = "#b8bcc2"
    washer.label = f"{label_prefix}_washer"

    # M8 x 16 mm DIN 912 SHCS (head Ø13 x 8 mm at Y=9.65..17.65, shank Ø8 from Y=-6.35..9.65)
    head = bd.Cylinder(6.5, 8.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN)).moved(
        bd.Pos(0.0, VERT_FLANGE_T + 1.65, z_pos) * bd.Rot(-90, 0, 0)
    )
    shank = bd.Cylinder(3.95, 15.9, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MAX)).moved(
        bd.Pos(0.0, VERT_FLANGE_T + 1.65, z_pos) * bd.Rot(-90, 0, 0)
    )
    bolt = (head + shank).clean()
    bolt.material = metals.stainless()
    bolt.color = "#2e3136"
    bolt.label = f"{label_prefix}_bolt_m8x16"

    # 3030 Slot-8 M8 T-nut sitting inside the aluminum T-slot cavity (Y = -6.2..-2.6)
    tnut_body = bd.Box(
        15.8,
        3.5,
        16.0,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.CENTER),
    ).moved(bd.Pos(0.0, -P.SLOT_LIP_T - 0.1, z_pos))
    tnut_bore = bd.Cylinder(4.05, 6.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.CENTER)).moved(
        bd.Pos(0.0, -4.4, z_pos) * bd.Rot(-90, 0, 0)
    )
    tnut = (tnut_body - tnut_bore).clean()
    tnut.material = metals.stainless()
    tnut.color = "#8e949c"
    tnut.label = f"{label_prefix}_tnut"

    return bd.Compound(children=[bolt, washer, tnut], label=f"{label_prefix}_assembly")


def build_side_motor_cradle(
    motor_len: float = P.MOTOR_LEN,
    rear_gap: float = VERT_MOTOR_REAR_GAP,
) -> bd.Part:
    """Vertical-rail M8-bolted NEMA 17 side-mount cradle (assembly coordinates).

    Assembly coordinates:
      - Y = 0: rear mounting face sitting flush against the vertical 30x30 rail (+Y face).
      - +Y: motor shaft & spool direction (horizontal, straight outward from rail).
      - Z: along the vertical 30x30 rail (bottom tab at Z=0, top tab at Z=98.8 mm).
      - X: horizontal across the rail (closed side wall on -X = -26.4..-21.4; open side
        on +X for the 6-pin JST PH connector; print bed sits flat on X = -26.4!).
    """
    flange_t = VERT_FLANGE_T                # 8.0 mm rear M8 tabs
    wall_t = P.CRADLE_WALL_T                # 5.0 mm cage walls
    front_t = P.CRADLE_FRONT_T              # 7.0 mm front faceplate (3.6 mm cbore + 3.4 mm web)

    inner_x = P.MOTOR_W / 2.0 + P.FIT_SLIP  # 21.4 mm
    outer_x = inner_x + wall_t              # 26.4 mm
    tab_x_max = P.RAIL_SIZE / 2.0           # +15.0 mm (flush with +X edge of vertical 3030 rail)

    y_motor_back = rear_gap                 # Clear of vertical rail at Y = 0
    y_front_in = y_motor_back + motor_len   # Motor front faceplate
    y_front_out = y_front_in + front_t      # Outer front face

    # 1. Closed left side wall (X in [-26.4, -21.4], Y in [0, 56.0], Z in [23.0, 75.8])
    #    This flat outer face (X = -26.4) is the print bed when oriented for FDM!
    left_wall = bd.Box(
        wall_t,
        y_front_out,
        Z_TOP_WALL_TOP - Z_BOT_TAB_END,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(-outer_x, 0.0, Z_BOT_TAB_END))

    # 2. Top & bottom cage walls spanning X in [-26.4, +26.4], Y in [0, 56.0]
    bot_wall = bd.Box(
        2.0 * outer_x,
        y_front_out,
        wall_t,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, Z_BOT_TAB_END))

    top_wall = bd.Box(
        2.0 * outer_x,
        y_front_out,
        wall_t,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, Z_MOTOR_TOP))

    cradle = left_wall + bot_wall + top_wall

    # Inside corner chamfer ribs along left wall (-X = -21.4) at bottom & top motor corners
    # Slopes at 45 deg up from print bed (-X) -> ZERO FDM overhangs!
    for z_corner, z_sign in ((Z_MOTOR_BOT, 1.0), (Z_MOTOR_TOP, -1.0)):
        with bd.BuildSketch(bd.Plane.XZ) as ch_sk:
            bd.Polygon([
                (-inner_x, z_corner),
                (-inner_x + 3.4, z_corner),
                (-inner_x, z_corner + z_sign * 3.4),
            ])
        ch_rib = bd.extrude(ch_sk.sketch, amount=-y_front_in)
        cradle = cradle + ch_rib

    # 3. Bottom & top M8 vertical-rail mounting tabs (Y in [0, 8.0], X in [-26.4, +15.0])
    #    Flush with X = -26.4 on the bed side for 100% flat zero-support printing, and
    #    flush with the +15.0 mm right edge of the vertical 3030 post on the open side!
    tab_w_x = tab_x_max - (-outer_x)  # 41.4 mm
    for z_start, z_end, gus_z0, gus_z1 in (
        (0.0, Z_BOT_TAB_END + 0.5, 0.0, Z_BOT_TAB_END),
        (Z_TOP_WALL_TOP - 0.5, Z_TOTAL_H, Z_TOP_WALL_TOP, Z_TOTAL_H),
    ):
        tab = bd.Box(
            tab_w_x,
            flange_t,
            z_end - z_start,
            align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
        ).moved(bd.Pos(-outer_x, 0.0, z_start))
        cradle = cradle + tab

        # Heavy 5.0 mm stiffening rib along the bed-side edge (X in [-26.4, -21.4])
        # tying each M8 tab into the cage wall; stays 11.4 mm clear of the Ø20 mm M8 wrench zone!
        with bd.BuildSketch(bd.Plane.YZ) as rib_sk:
            z_wall_edge = Z_BOT_TAB_END if gus_z0 == 0.0 else Z_TOP_WALL_TOP
            z_far_edge = 0.0 if gus_z0 == 0.0 else Z_TOTAL_H
            bd.Polygon([
                (flange_t, z_far_edge),
                (flange_t, z_wall_edge),
                (flange_t + 14.0, z_wall_edge),
            ])
        rib = bd.extrude(rib_sk.sketch, amount=wall_t).moved(bd.Pos(-outer_x, 0.0, 0.0))
        cradle = cradle + rib

    # 4. Self-supporting rear vertical T-slot centering lugs behind top & bottom cage walls
    #    (Y in [-2.0, 0.0], X in [-3.75, +3.75], 47.5-deg chamfer on -X [bed side] -> 0 overhang!)
    lug_d = 2.0
    lug_x_lo = -(P.SLOT_W / 2.0 - P.FIT_SLOT)                    # -3.75 mm
    lug_x_hi = +(P.SLOT_W / 2.0 - P.FIT_SLOT)                    # +3.75 mm
    lug_chamf_x = lug_x_lo + lug_d * math.tan(math.radians(47.5)) # -1.57 mm (> 45 deg!)
    with bd.BuildSketch(bd.Plane.XY) as lug_sk:
        bd.Polygon([
            (lug_x_lo, 0.0),
            (lug_chamf_x, -lug_d),
            (lug_x_hi, -lug_d),
            (lug_x_hi, 0.0),
        ])
    for z_lug in (Z_BOT_TAB_END, Z_MOTOR_TOP):
        lug = bd.extrude(lug_sk.sketch, amount=wall_t).moved(bd.Pos(0.0, 0.0, z_lug))
        cradle = cradle + lug

    # 5. Front faceplate wall (7.0 mm thick, Y in [49.0, 56.0], Z in [23.0, 75.8])
    front_wall = bd.Box(
        2.0 * outer_x,
        front_t,
        Z_TOP_WALL_TOP - Z_BOT_TAB_END,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_front_in, Z_BOT_TAB_END))
    cradle = cradle + front_wall

    # Cut Ø22.5 mm pilot boss bore with 45-deg teardrop crown toward +X (print UP!)
    r_boss = (P.MOTOR_BOSS_D + 0.5) / 2.0
    boss_bore = bd.extrude(_teardrop_x_sketch(0.0, Z_MOTOR_CTR, r_boss), amount=-(front_t + 4.0)).moved(
        bd.Pos(0.0, y_front_in - 2.0, 0.0)
    )
    cradle = cradle - boss_bore

    # Cut 4 recessed M3 mounting holes (Ø3.4 mm through + Ø6.5 x 3.6 mm deep counterbore,
    # all with 45-deg teardrop crowns toward +X [print UP!] -> 0.60 mm sub-flush SHCS!)
    half_pitch = P.MOTOR_HOLE_PITCH / 2.0
    r_m3_thru = 1.7
    r_m3_cbore = P.CRADLE_M3_CBORE_D / 2.0   # 3.25 mm (Ø6.5 mm)
    cbore_depth = P.CRADLE_M3_CBORE_DEPTH    # 3.6 mm (leaves 3.4 mm bearing web)
    y_cbore_floor = y_front_out - cbore_depth

    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            cx = sx * half_pitch
            cz = Z_MOTOR_CTR + sz * half_pitch
            m3_hole = bd.extrude(_teardrop_x_sketch(cx, cz, r_m3_thru), amount=-(front_t + 4.0)).moved(
                bd.Pos(0.0, y_front_in - 2.0, 0.0)
            )
            m3_cbore = bd.extrude(_teardrop_x_sketch(cx, cz, r_m3_cbore), amount=-(cbore_depth + 2.0)).moved(
                bd.Pos(0.0, y_cbore_floor, 0.0)
            )
            cradle = cradle - m3_hole - m3_cbore

    # 6. Cut twin M8 vertical T-nut bolt clearance holes (Ø8.6 mm with 45-deg teardrop crown
    #    toward +X [print UP!] -> zero overhangs!)
    r_m8 = VERT_M8_HOLE_D / 2.0  # 4.3 mm
    for z_bolt in (Z_BOLT_BOT, Z_BOLT_TOP):
        m8_hole = bd.extrude(_teardrop_x_sketch(0.0, z_bolt, r_m8), amount=-(flange_t + 4.0)).moved(
            bd.Pos(0.0, -2.0, 0.0)
        )
        cradle = cradle - m8_hole

    assert len(cradle.solids()) == 1, f"side_motor_cradle must be 1 solid, got {len(cradle.solids())}"
    assert cradle.is_valid, "side_motor_cradle geometry is invalid"

    cradle.label = "side_motor_cradle"
    cradle.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    cradle.color = "#337ab7"
    return cradle


def orient_for_print(part: bd.Part) -> bd.Part:
    """Place the flat outer left wall (X = -26.4 mm) flat on Z = 0 for zero-support FDM."""
    outer_x = P.MOTOR_W / 2.0 + P.FIT_SLIP + P.CRADLE_WALL_T  # 26.4 mm
    # Rot(0, -90, 0) maps assembly +X -> print +Z (UP!), assembly -X -> print -Z (bed),
    # assembly +Z -> print -X, assembly +Y -> print +Y.
    y_mid = 0.5 * (part.bounding_box().min.Y + part.bounding_box().max.Y)
    printed = part.moved(bd.Pos(Z_TOTAL_H / 2.0, -y_mid, outer_x) * bd.Rot(0, -90, 0))
    bb = printed.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4, f"Print orientation must sit flat on Z=0, got {bb.min.Z}"
    return printed


def assemble_side_stepper_holder(
    include_reference: bool = True,
    motor_len: float = P.MOTOR_LEN,
    rear_gap: float = VERT_MOTOR_REAR_GAP,
    label: str = "stepper_holder_side_assembly",
) -> bd.Compound:
    """Complete Vertical-Rail M8-Bolted NEMA 17 Stepper Holder assembly."""
    cradle = build_side_motor_cradle(motor_len=motor_len, rear_gap=rear_gap)
    children = [cradle]

    if include_reference:
        rail = reference_vertical_rail(length=160.0)
        y_front_in = rear_gap + motor_len
        # Rotate motor +90 deg about Y so the 6-pin JST PH connector & shaft D-flat
        # exit cleanly out the open +X side (zero collision with top/bottom M8 bolts!)
        motor = reference_nema17(motor_len).moved(
            bd.Pos(0.0, y_front_in, Z_MOTOR_CTR) * bd.Rot(0, 90, 0)
        )
        m8_bot = reference_m8_fastener(Z_BOLT_BOT, "ref_m8_bottom")
        m8_top = reference_m8_fastener(Z_BOLT_TOP, "ref_m8_top")
        children.extend([rail, motor, m8_bot, m8_top])

    return bd.Compound(children=children, label=label)


# ---------------------------------------------------------------------------
# text-to-cad Models (48 mm SL42S247A + Compact 34 mm 42BYGH162-A-21DH)
# ---------------------------------------------------------------------------
@step("out/stepper_holder_side_assembly.step")
def stepper_holder_side_assembly():
    """Vertical-Rail M8-Bolted Stepper Holder (48 mm SL42S247A, also fits shorter NEMA 17)."""
    return assemble_side_stepper_holder(include_reference=True)


@step("out/stepper_holder_side_printable_kit.step")
@threemf("out/stepper_holder_side_printable_kit.3mf")
@stl("out/stl/stepper_holder_side_printable_kit.stl")
def stepper_holder_side_printable_kit():
    """Single-piece vertical-rail M8 stepper holder (48 mm) oriented flat on Z = 0."""
    cradle_print = orient_for_print(build_side_motor_cradle())
    cradle_print.label = "side_motor_cradle"
    return cradle_print


@stl("out/stl/09_side_motor_cradle.stl")
def stl_side_motor_cradle():
    """Single-piece printable vertical-rail M8 stepper cradle (48 mm, flat on Z = 0)."""
    cradle_print = orient_for_print(build_side_motor_cradle())
    cradle_print.label = "side_motor_cradle"
    return cradle_print


@model
def stepper_holder_side_with_spool():
    """Vertical-rail M8 stepper holder (48 mm) with symmetric-flange motor_spool_v2."""
    asm = assemble_side_stepper_holder(include_reference=True)
    y_cradle_front = VERT_MOTOR_REAR_GAP + P.MOTOR_LEN + P.CRADLE_FRONT_T  # +56.0 mm
    y_spool_rear = y_cradle_front + 0.8  # +56.8 mm

    spool = build_motor_spool_v2().moved(bd.Pos(0.0, y_spool_rear, Z_MOTOR_CTR) * bd.Rot(-90, 0, 0))
    spool.label = "motor_spool_v2"

    return bd.Compound(
        children=[*asm.children, spool],
        label="stepper_holder_side_with_spool_assembly",
    )


@step("out/stepper_holder_side_34mm_assembly.step")
def stepper_holder_side_34mm_assembly():
    """Compact Vertical-Rail M8-Bolted Stepper Holder for 34 mm 42BYGH162-A-21DH NEMA 17."""
    return assemble_side_stepper_holder(
        include_reference=True,
        motor_len=SHORT_MOTOR_LEN,
        rear_gap=SHORT_MOTOR_REAR_GAP,
        label="stepper_holder_side_34mm_assembly",
    )


@step("out/stepper_holder_side_34mm_printable_kit.step")
@threemf("out/stepper_holder_side_34mm_printable_kit.3mf")
@stl("out/stl/10_side_motor_cradle_34mm.stl")
def stl_side_motor_cradle_34mm():
    """Compact single-piece vertical-rail M8 cradle for 34 mm 42BYGH162-A-21DH (flat on Z = 0)."""
    cradle_print = orient_for_print(
        build_side_motor_cradle(motor_len=SHORT_MOTOR_LEN, rear_gap=SHORT_MOTOR_REAR_GAP)
    )
    cradle_print.label = "side_motor_cradle_34mm"
    return cradle_print


@model
def stepper_holder_side_34mm_with_spool():
    """Compact 34 mm 42BYGH162-A-21DH vertical M8 holder with symmetric motor_spool_v2."""
    asm = assemble_side_stepper_holder(
        include_reference=True,
        motor_len=SHORT_MOTOR_LEN,
        rear_gap=SHORT_MOTOR_REAR_GAP,
        label="stepper_holder_side_34mm_assembly",
    )
    y_cradle_front = SHORT_MOTOR_REAR_GAP + SHORT_MOTOR_LEN + P.CRADLE_FRONT_T  # +42.5 mm
    y_spool_rear = y_cradle_front + 0.8  # +43.3 mm

    spool = build_motor_spool_v2().moved(bd.Pos(0.0, y_spool_rear, Z_MOTOR_CTR) * bd.Rot(-90, 0, 0))
    spool.label = "motor_spool_v2"

    return bd.Compound(
        children=[*asm.children, spool],
        label="stepper_holder_side_34mm_with_spool_assembly",
    )


if __name__ == "__main__":
    stepper_holder_side_assembly()
    stepper_holder_side_printable_kit()
    stl_side_motor_cradle()
    stepper_holder_side_with_spool()
    stepper_holder_side_34mm_assembly()
    stl_side_motor_cradle_34mm()
    stepper_holder_side_34mm_with_spool()
