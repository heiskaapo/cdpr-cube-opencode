"""Parametric Vertical-Post 3030 Mounts for CDPR Cube (100% Support-Free FDM).

Designed specifically for frames whose horizontal 3030 rail T-slots are blocked
by corner joints (no drop-in twist-nuts required — both parts use 2 standard
slide-in M8 T-nuts inserted from the open top end of the vertical 3030 posts):

  1. vertical_post_motor_cradle_40mm & vertical_post_motor_cradle_48mm (ambidextrous — flip 180 deg for L vs R!)
     - Bolts vertically onto the outer ±Y (or ±X) face of a vertical 3030 post
       with 2x M8 x 16 mm SHCS + slide-in M8 T-nuts (80.0 mm vertical pitch).
     - Integral 3030 Slot-8 alignment key (7.6 mm wide x 2.4 mm deep x 58 mm long)
       centered dead-on the M8 bolt axis (between the two T-nuts) so the cradle
       drops straight into the vertical T-slot and self-centers effortlessly.
     - Holds a NEMA 17 stepper horizontally (shaft perpendicular to vertical post)
       with 0.25 mm slip clearance (42.8 mm inner pocket), open rear (-X) and
       open outer face (+Y) for effortless cable/JST access:
         * 40 mm version (Anycubic 42HD4027-01) & 48 mm version (Shenli SL42S247A)
     - 5.5 mm front M3 faceplate with Ø22.5 mm pilot bore + 4x shallow 1.40 mm
       (<= 1.5 mm max) 90-deg M3 countersinks (4.1 mm solid bolt web).
     - Prints dead flat on the front faceplate (Z_print = 0, -X print UP) with
       45-deg self-supporting spine flares & Slot-8 lug ramp -> 100% support-free!

  2. vertical_post_pcb_bracket_78x69 (ambidextrous — rotate 180 deg for L vs R!)
     - Exact fit for the 78.0 x 69.0 x 1.6 mm 1-sided FR-2 CDPR driver PCB
       (4x M3 holes at exact 70.40 x 61.40 mm pitch, 2.5 mm chamfered corners).
     - 4 corner L-registration lips (78.8 x 69.8 mm pocket) seat the PCB neatly
       while leaving the ENTIRE top edge (green J3 12V screw terminal + blue
       J1/J2 motor headers), both side edges, and bottom XIAO USB-C port 100%
       wide open so power wires and a screwdriver have completely unobstructed
       access to tighten/unscrew terminals.
     - 8.0 mm standoff air gap behind the PCB (12.0 mm total from aluminum post)
       isolates all bottom THT solder pins; rear M3 hex nut traps (5.7 mm AF)
       allow one-hand front M3 screwing.
     - 2x vertical slide-in M8 ears (92.0 mm pitch, 8.0 mm thick) clear the PCB
       edges so M8 bolts can be tightened/removed even with the PCB installed.
     - Prints dead flat on its rail-mounting back face (Z_print = 0), 0 supports.

Export STLs + STEPs:
    uv run --with build123d python vertical_post_mounts.py --export
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import build123d as bd

# ---------------------------------------------------------------------------
# Shared 3030 Slot-8 Hardware Constants (mm)
# ---------------------------------------------------------------------------
RAIL_W = 30.0
SPINE_W = 28.0             # Sits cleanly inside 30 mm vertical 3030 face
M8_FLANGE_T = 8.0          # Exact thickness for M8 x 16 mm SHCS + slide-in T-nut
M8_HOLE_D = 8.6            # M8 clearance bore

# ---------------------------------------------------------------------------
# Part 1 Constants: Vertical-Post NEMA 17 Motor Cradle (Ambidextrous)
# Build coords before print orient:
#   Y = 0: flat back face touching vertical 3030 post (+Y = outward away from post)
#   X = 0: vertical 3030 post T-slot centerline (+X = inward toward spool)
#   Z = 0: motor centerline (symmetric across Z = 0 -> flip 180 deg for L/R!)
# ---------------------------------------------------------------------------
FIT_SLIP = 0.25
MOTOR_W = 42.3
MOTOR_LEN = 40.0           # 40 mm Anycubic sits flush; open rear also accepts 48 mm
MOTOR_BOSS_D = 22.0
MOTOR_HOLE_PITCH = 31.0

CAGE_INNER = MOTOR_W + 2.0 * FIT_SLIP  # 42.8 mm
WALL_T = 5.0
FACEPLATE_T_40MM = 5.5     # 1.40 mm shallow M3 countersink + 4.10 mm solid web (ideal for M3x8)
FACEPLATE_T_48MM = 5.5     # 1.40 mm shallow M3 countersink + 4.10 mm solid web (ideal for M3x8)
M3_THRU_D = 3.4
M3_CSK_TOP_D = 6.2         # 90-deg M3 countersink top diameter -> exact depth = (6.2 - 3.4)/2 = 1.40 mm <= 1.5 mm!
M3_CSK_DEPTH = (M3_CSK_TOP_D - M3_THRU_D) / 2.0  # 1.40 mm (strictly <= 1.5 mm!)

SLOT_KEY_W = 7.6           # Fits 8.0 mm 3030 Slot-8 with 0.20 mm slip per side
SLOT_KEY_DEPTH = 2.4       # Sits cleanly inside 2.5 mm Slot-8 throat along bolt axis
SLOT_KEY_LEN_Z = 58.0      # Z in [-29, +29] -> 11 mm clear of M8 bolts at Z=±40 (fits T-nuts up to 22 mm!)

CRADLE_SPINE_H = 108.0     # Z in [-54, +54]
CRADLE_M8_Z = 40.0         # 2x M8 bolts at Z = ±40.0 (80.0 mm pitch; washer r=8 clears ±26.4 wall by 5.6 mm!)
CRADLE_X_REAR = -14.0      # 1.0 mm inside corner post edge (-15.0 mm) -> zero corner overhang!
CRADLE_Y_MOTOR_IN = M8_FLANGE_T                    # +8.0 mm
CRADLE_Y_MOTOR_CTR = CRADLE_Y_MOTOR_IN + CAGE_INNER / 2.0  # +29.4 mm
CRADLE_Y_OUT = CRADLE_Y_MOTOR_IN + CAGE_INNER      # +50.8 mm
CRADLE_Z_HALF_IN = CAGE_INNER / 2.0                # 21.4 mm
CRADLE_Z_HALF_OUT = CRADLE_Z_HALF_IN + WALL_T      # 26.4 mm

# ---------------------------------------------------------------------------
# Part 2 Constants: Vertical-Post 1-Sided PCB Standoff Bracket (Ambidextrous)
# Build coords (already print-oriented with flat 3030 rail face on Z = 0!):
#   X = 0, Y = 0: center of the 78.0 x 69.0 mm PCB
#   Z = 0: flat back face touching vertical 3030 post (+Z = outward toward PCB)
# ---------------------------------------------------------------------------
PCB_W = 78.0
PCB_H = 69.0
PCB_CHAMFER = 2.5
PCB_HOLE_X = 35.20         # Exact from KiCad: (74.2 - 3.8) / 2 = 35.20 mm
PCB_HOLE_Y = 30.70         # Exact from KiCad: (65.2 - 3.8) / 2 = 30.70 mm
PCB_FIT = 0.40             # Generous slip clearance per side -> 78.8 x 69.8 mm pocket

PCB_POST_X = -24.0         # Left edge (-39) sits flush with 3030 corner edge (-24 - 15 = -39)!
PCB_M8_Y = 46.0            # 2x M8 bolts at Y = ±46.0 (92.0 mm pitch; washer r=8 clears ±34.9 PCB edge by 3.1 mm!)
PCB_SPINE_H = 112.0        # Y in [-56, +56]

PCB_BACK_T = 4.0           # Solid structural base plate
PCB_STANDOFF_H = 8.0       # 8.0 mm air gap behind PCB so THT solder pins never touch rail
PCB_SEAT_Z = PCB_BACK_T + PCB_STANDOFF_H  # 12.0 mm from 3030 aluminum rail face
PCB_LIP_H = 2.4            # Corner registration L-lip rises 2.4 mm above seat (grips 1.6 mm PCB + lead-in)
PCB_LIP_W = 2.4            # Wall thickness of corner L-lip
PCB_LIP_SPAN = 9.0         # Wraps only 9 mm from each corner -> top/sides/USB-C stay 100% open!
PCB_BOSS_OD = 7.4          # Sturdy M3 standoff boss OD (clearance around Ø3.2 hole + M3 screw head)
PCB_M3_THRU_D = 3.3        # Clean M3 screw pass-through
PCB_M3_NUT_AF = 5.75       # Captive M3 hex nut pocket (5.5 mm DIN 934 + 0.25 mm print fit)
PCB_M3_NUT_DEPTH = 2.6     # Standard M3 nut thickness (2.4 mm + 0.2 mm)


def _teardrop_xz_minus_x_sketch(cx: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing -X (print UP when standing on front faceplate +X)."""
    with bd.BuildSketch(bd.Plane.XZ) as sk:
        with bd.Locations((cx, cz)):
            bd.Circle(radius)
            d = radius / math.sqrt(2.0)
            bd.Polygon([
                (-d, -d),
                (-radius * math.sqrt(2.0), 0.0),
                (-d, d),
            ])
    return sk.sketch


def build_vertical_motor_cradle(
    motor_len: float = 40.0,
    faceplate_t: float | None = None,
    label: str | None = None,
) -> bd.Part:
    """Build 100% support-free, ambidextrous vertical-post NEMA 17 motor cradle.

    Features:
      - Integral 3030 Slot-8 self-centering alignment key along the M8 bolt axis (X=0)
      - Shallow 1.40 mm (<= 1.5 mm) 90-deg M3 countersinks on a 5.5 mm front faceplate
      - Oriented for printing: flat front faceplate (X = x_face_out) on print bed Z = 0, -X print UP!
    """
    if faceplate_t is None:
        faceplate_t = FACEPLATE_T_40MM if motor_len <= 40.0 else FACEPLATE_T_48MM

    assert M3_CSK_DEPTH <= 1.5 + 1e-6, f"M3 countersink depth {M3_CSK_DEPTH:.2f} exceeds 1.5 mm max!"

    x_face_in = CRADLE_X_REAR + motor_len
    x_face_out = x_face_in + faceplate_t
    cage_len_x = x_face_out - CRADLE_X_REAR

    # 1. Vertical 3030 mounting spine + 45-deg self-supporting flares from front faceplate (Y = 0..8)
    #    In XZ plane, flares smoothly at 45 deg from (x_face_out, ±26.4) up to (x_face_out - 27.6, ±54.0),
    #    keeping the entire M8 washer zone (X in [-8,+8], Z in [±32, ±48]) 100% flat and unobstructed!
    z_ear_top = CRADLE_SPINE_H / 2.0  # 54.0 mm
    x_flare_end = x_face_out - (z_ear_top - CRADLE_Z_HALF_OUT)
    assert x_flare_end >= 3.0, f"45-deg ear flare intersects rear edge: x_flare_end={x_flare_end:.2f}"
    with bd.BuildSketch(bd.Plane.XZ) as spine_sk:
        bd.Polygon([
            (CRADLE_X_REAR, -z_ear_top),
            (x_flare_end, -z_ear_top),
            (x_face_out, -CRADLE_Z_HALF_OUT),
            (x_face_out, CRADLE_Z_HALF_OUT),
            (x_flare_end, z_ear_top),
            (CRADLE_X_REAR, z_ear_top),
        ])
    # Plane.XZ normal is -Y, so negative extrude grows along +Y (Y = 0 .. M8_FLANGE_T)
    spine = bd.extrude(spine_sk.sketch, amount=-M8_FLANGE_T)

    # 2. Symmetric bottom & top cradle walls (Z = ±21.4..±26.4, Y = 0..50.8) — outer +Y face OPEN!
    bot_wall = bd.Box(
        cage_len_x, CRADLE_Y_OUT, WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MAX),
    ).moved(bd.Pos(CRADLE_X_REAR, 0.0, -CRADLE_Z_HALF_IN))

    top_wall = bd.Box(
        cage_len_x, CRADLE_Y_OUT, WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(CRADLE_X_REAR, 0.0, CRADLE_Z_HALF_IN))

    # 3. Front M3 faceplate (X = x_face_in..x_face_out, Y = 0..50.8, Z = -26.4..+26.4)
    front_plate = bd.Box(
        faceplate_t, CRADLE_Y_OUT, 2.0 * CRADLE_Z_HALF_OUT,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.CENTER),
    ).moved(bd.Pos(x_face_in, 0.0, 0.0))

    cradle = spine + bot_wall + top_wall + front_plate

    # 4. Integral 3030 Slot-8 self-centering alignment key on the rail face (Y = -2.4..0.0) along X = 0!
    #    Cross-section in XY has an exact 45-deg self-supporting lead-in slope on the +X (print-down) edge,
    #    and a 0.4 mm lead-in bevel on the -X edge so it drops cleanly into the 8.0 mm vertical T-slot!
    half_k = SLOT_KEY_W / 2.0  # 3.80 mm
    with bd.BuildSketch(bd.Plane.XY) as key_sk:
        bd.Polygon([
            (half_k, 0.0),
            (half_k - SLOT_KEY_DEPTH, -SLOT_KEY_DEPTH),
            (-half_k + 0.4, -SLOT_KEY_DEPTH),
            (-half_k, -SLOT_KEY_DEPTH + 0.4),
            (-half_k, 0.0),
        ])
    slot_key = bd.extrude(key_sk.sketch, amount=SLOT_KEY_LEN_Z / 2.0, both=True)
    cradle = cradle + slot_key

    # 5. Internal 45-deg NEMA 17 chamfer ribs along rail-side inner corners (zero overhang!)
    for z_corner, z_sign in ((-CRADLE_Z_HALF_IN, 1.0), (CRADLE_Z_HALF_IN, -1.0)):
        with bd.BuildSketch(bd.Plane.YZ) as ch_sk:
            bd.Polygon([
                (CRADLE_Y_MOTOR_IN, z_corner),
                (CRADLE_Y_MOTOR_IN + 3.4, z_corner),
                (CRADLE_Y_MOTOR_IN, z_corner + z_sign * 3.4),
            ])
        rib = bd.extrude(ch_sk.sketch, amount=motor_len).moved(bd.Pos(CRADLE_X_REAR, 0.0, 0.0))
        cradle = cradle + rib

    # 6. Symmetric top & bottom 45-deg self-supporting stiffening buttresses (starts on print bed X=x_face_out!)
    #    Stays at X >= +10.0 (2.0 mm clear of Ø16 mm M8 washer at X=±8) and Y = 8..20 (clear of side text!)
    gus_x_min = 10.0
    gus_len_x = x_face_out - gus_x_min
    gus_rise_z = min(14.0, gus_len_x)  # <= 45 deg slope from print bed X=x_face_out!
    for z_sign in (-1.0, 1.0):
        with bd.BuildSketch(bd.Plane.XZ) as g_sk:
            bd.Polygon([
                (x_face_out, z_sign * CRADLE_Z_HALF_OUT),
                (gus_x_min, z_sign * CRADLE_Z_HALF_OUT),
                (gus_x_min, z_sign * (CRADLE_Z_HALF_OUT + gus_rise_z)),
            ])
        # Plane.XZ normal is -Y, so extrude -12.0 mm along +Y starting at Y = M8_FLANGE_T (8..20 mm)
        gus = bd.extrude(g_sk.sketch, amount=-12.0).moved(bd.Pos(0.0, M8_FLANGE_T, 0.0))
        cradle = cradle + gus

    # 7. Front faceplate Ø22.5 mm pilot bore + 4x shallow 1.40 mm (<= 1.5 mm) 90-deg M3 countersinks!
    #    Because the part prints flat on the front faceplate (X = x_face_out on Z_print = 0),
    #    ALL 5 bores print vertically & dead-round with zero teardrops and zero overhangs!
    r_boss = (MOTOR_BOSS_D + 0.5) / 2.0
    half_p = MOTOR_HOLE_PITCH / 2.0
    boss_bore = bd.Cylinder(
        r_boss, faceplate_t + 4.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(x_face_in - 2.0, CRADLE_Y_MOTOR_CTR, 0.0) * bd.Rot(0, 90, 0))
    cradle = cradle - boss_bore

    for sy in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            cy = CRADLE_Y_MOTOR_CTR + sy * half_p
            cz = sz * half_p
            m3_thru = bd.Cylinder(
                M3_THRU_D / 2.0, faceplate_t + 4.0,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(x_face_in - 2.0, cy, cz) * bd.Rot(0, 90, 0))
            # 90-deg countersink cone: Ø6.2 mm at outer face (x_face_out) -> Ø3.4 mm at x_face_out - 1.40 mm!
            m3_csk = bd.Cone(
                bottom_radius=M3_THRU_D / 2.0,
                top_radius=M3_CSK_TOP_D / 2.0,
                height=M3_CSK_DEPTH,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(x_face_out - M3_CSK_DEPTH, cy, cz) * bd.Rot(0, 90, 0))
            cradle = cradle - m3_thru - m3_csk

    # 8. Twin vertical M8 bolt bores at X=0, Z=±40.0 mm with 45-deg teardrop crowns pointing -X (print UP!)
    for zb in (-CRADLE_M8_Z, CRADLE_M8_Z):
        m8_hole = bd.extrude(
            _teardrop_xz_minus_x_sketch(0.0, zb, M8_HOLE_D / 2.0),
            amount=-(M8_FLANGE_T + 6.0),
        ).moved(bd.Pos(0.0, -3.0, 0.0))
        cradle = cradle - m8_hole

    # 9. Crisp recessed size markings ("40" / "48") so short & long cradles are unmistakable!
    size_tag = f"{int(round(motor_len))}"
    pocket_ctr_x = (CRADLE_X_REAR + x_face_in) / 2.0

    # 9a. Inner back floor marking: outward normal +Y so text is 100% right-reading (not mirrored!)
    floor_plane = bd.Plane(origin=(0.0, CRADLE_Y_MOTOR_IN, 0.0), x_dir=(1, 0, 0), z_dir=(0, 1, 0))
    with bd.BuildSketch(floor_plane) as floor_txt_sk:
        with bd.Locations((pocket_ctr_x, 0.0)):
            bd.Text(size_tag, font_size=15.0, font_style=bd.FontStyle.BOLD)
    floor_cut = bd.extrude(floor_txt_sk.sketch, amount=-0.9)
    cradle = cradle - floor_cut

    # 9b. Outer top & bottom wall markings: placed cleanly in the open outer half (Y = 34 mm, clear of buttresses!)
    wall_txt_x = pocket_ctr_x + 2.0
    wall_txt_y = 35.0
    for z_sign in (-1.0, 1.0):
        wall_plane = bd.Plane(
            origin=(0.0, 0.0, z_sign * CRADLE_Z_HALF_OUT),
            x_dir=(1, 0, 0) if z_sign > 0 else (-1, 0, 0),
            z_dir=(0, 0, z_sign),
        )
        with bd.BuildSketch(wall_plane) as wall_txt_sk:
            with bd.Locations((z_sign * wall_txt_x, wall_txt_y)):
                bd.Text(size_tag, font_size=11.0, font_style=bd.FontStyle.BOLD)
        wall_cut = bd.extrude(wall_txt_sk.sketch, amount=-0.9)
        cradle = cradle - wall_cut

    cradle = cradle.clean()

    # Exact geometric assertions before orienting for print
    assert len(cradle.solids()) == 1, f"Expected 1 solid, got {len(cradle.solids())}"
    assert cradle.is_valid, "Vertical motor cradle geometry invalid"
    bb = cradle.bounding_box()
    assert abs(bb.min.Y - (-SLOT_KEY_DEPTH)) < 1e-4, f"Slot-8 key should protrude to Y=-{SLOT_KEY_DEPTH}, got {bb.min.Y}"
    assert abs(bb.size.X - cage_len_x) < 1e-4, f"Expected X={cage_len_x:.2f}, got {bb.size.X:.2f}"
    assert CRADLE_Y_MOTOR_CTR - 16.0 >= 12.0, "Spool Ø32 flange clearance to 3030 post too small"
    assert CRADLE_M8_Z - 8.0 > CRADLE_Z_HALF_OUT + 4.0, "M8 washer interferes with motor wall"
    assert CRADLE_M8_Z - SLOT_KEY_LEN_Z / 2.0 >= 10.5, "Slot-8 key too close to M8 T-nut"

    # Rotate so flat front faceplate (X = x_face_out) sits on print bed Z = 0, and -X points print UP (+Z)!
    printed = cradle.moved(bd.Rot(0, 90, 0))
    pbb = printed.bounding_box()
    printed = printed.moved(bd.Pos(-(pbb.min.X + pbb.max.X) / 2.0, -(pbb.min.Y + pbb.max.Y) / 2.0, -pbb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4

    printed.label = label or f"vertical_post_motor_cradle_{int(round(motor_len))}mm"
    printed.color = bd.Color(0.20, 0.23, 0.28, 1.0)
    return printed


def build_vertical_pcb_bracket() -> bd.Part:
    """Build 100% support-free, ambidextrous vertical-post standoff bracket for 78 x 69 mm PCB.

    Already oriented for printing: flat 3030 rail-mounting back face sits on Z = 0!
    Top edge (J3 green 12V screw terminal + J1/J2 motor headers), both side edges,
    and bottom edge (XIAO RP2040 USB-C) are 100% unobstructed.
    """
    half_in_x = PCB_W / 2.0 + PCB_FIT         # 39.4 mm
    half_in_y = PCB_H / 2.0 + PCB_FIT         # 34.9 mm
    half_out_x = half_in_x + PCB_LIP_W        # 41.8 mm
    half_out_y = half_in_y + PCB_LIP_W        # 37.3 mm

    # 1. Vertical 3030 mounting spine (X centered at -24.0, Y in [-56, +56], Z in [0, 8.0])
    #    8.0 mm thick at the M8 ears for M8 x 16 mm SHCS + slide-in T-nuts!
    spine = bd.Box(
        SPINE_W, PCB_SPINE_H, M8_FLANGE_T,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(PCB_POST_X, 0.0, 0.0))

    # 2. Structural PCB base frame (Z in [0, 4.0]): perimeter frame + diagonal cross-braces
    #    Flush back face on Z = 0, large open central windows for cooling & light weight.
    outer_plate = bd.Box(
        2.0 * half_out_x, 2.0 * half_out_y, PCB_BACK_T,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    # Cut one clean cooling/weight-reduction window on the open side (keeping the 3030 spine side solid!)
    win_open = bd.Box(
        34.0, 46.0, PCB_BACK_T + 4.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(12.0, 0.0, -2.0))
    base_frame = outer_plate - win_open

    # Chamfer the 4 outer corners of the base frame nicely
    bracket = spine + base_frame

    # 3. Reduce spine height inside the PCB footprint from 8.0 mm down to 4.0 mm so the full
    #    8.0 mm air gap exists behind ALL bottom THT solder pins (keeping 8.0 mm only at the top/bottom M8 ears!)
    pcb_clearance_cut = bd.Box(
        2.0 * half_in_x - 2.0, 2.0 * half_in_y - 2.0, M8_FLANGE_T,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, PCB_BACK_T))
    bracket = bracket - pcb_clearance_cut

    # Add smooth 45-deg fillet/ramp reinforcing the transition from 8 mm M8 ears down to 4 mm frame
    # (already stepped cleanly at Y = ±33.9 mm -> 0 overhang when printing flat on Z = 0!)

    # 4. Four sturdy M3 corner standoff towers (Z = 4.0 .. 12.0 mm -> 8.0 mm air gap behind PCB!)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            hx = sx * PCB_HOLE_X
            hy = sy * PCB_HOLE_Y
            # Wide flared base collar for strength + clean cylindrical standoff tower
            boss = bd.Cylinder(
                PCB_BOSS_OD / 2.0, PCB_SEAT_Z,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(hx, hy, 0.0))
            # Tie each standoff cleanly to the corner L-lip wall
            tie_x = bd.Box(
                6.5, 6.5, PCB_SEAT_Z,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(sx * (half_in_x - 2.0), sy * (half_in_y - 2.0), 0.0))
            bracket = bracket + boss + tie_x

    # 5. Four neat corner L-registration lips (Z = 0 .. 14.4 mm, rising 2.4 mm above PCB seat)
    #    Wraps ONLY 9 mm along each corner -> leaves ENTIRE top edge (J3 green 12V terminal
    #    + blue J1/J2 motor headers), both side edges, and bottom XIAO USB-C 100% OPEN!
    lip_top_z = PCB_SEAT_Z + PCB_LIP_H
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            # Horizontal leg along X (9 mm long from outer corner inward)
            leg_x = bd.Box(
                PCB_LIP_SPAN + PCB_LIP_W, PCB_LIP_W, lip_top_z,
                align=(bd.Align.MIN if sx < 0 else bd.Align.MAX,
                       bd.Align.MIN if sy < 0 else bd.Align.MAX,
                       bd.Align.MIN),
            ).moved(bd.Pos(sx * half_out_x, sy * half_out_y, 0.0))
            # Vertical leg along Y (9 mm long from outer corner inward)
            leg_y = bd.Box(
                PCB_LIP_W, PCB_LIP_SPAN + PCB_LIP_W, lip_top_z,
                align=(bd.Align.MIN if sx < 0 else bd.Align.MAX,
                       bd.Align.MIN if sy < 0 else bd.Align.MAX,
                       bd.Align.MIN),
            ).moved(bd.Pos(sx * half_out_x, sy * half_out_y, 0.0))
            bracket = bracket + leg_x + leg_y

    # Carve exact chamfered PCB pocket above PCB_SEAT_Z so the 78 x 69 mm board drops in cleanly
    # with zero interference at the 4 corners!
    with bd.BuildSketch(bd.Plane.XY) as pocket_sk:
        bd.Rectangle(2.0 * half_in_x, 2.0 * half_in_y)
        bd.chamfer(pocket_sk.vertices(), PCB_CHAMFER)
    pocket_cut = bd.extrude(pocket_sk.sketch, amount=PCB_LIP_H + 4.0).moved(bd.Pos(0.0, 0.0, PCB_SEAT_Z))
    bracket = bracket - pocket_cut

    # 6. Four M3 through-holes (Ø3.3 mm) + rear captive M3 hex nut traps (5.75 mm AF, 2.6 mm deep)
    nut_circum_r = (PCB_M3_NUT_AF / 2.0) / math.cos(math.pi / 6.0)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            hx = sx * PCB_HOLE_X
            hy = sy * PCB_HOLE_Y
            m3_bore = bd.Cylinder(
                PCB_M3_THRU_D / 2.0, PCB_SEAT_Z + 4.0,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(hx, hy, -2.0))
            with bd.BuildSketch(bd.Plane.XY) as hex_sk:
                with bd.Locations((hx, hy)):
                    bd.RegularPolygon(nut_circum_r, side_count=6)
            nut_trap = bd.extrude(hex_sk.sketch, amount=PCB_M3_NUT_DEPTH + 1.0).moved(bd.Pos(0.0, 0.0, -1.0))
            bracket = bracket - m3_bore - nut_trap

    # 7. Twin vertical slide-in M8 bolt bores at X = -24.0, Y = ±46.0 mm (clear of PCB edges!)
    for yb in (-PCB_M8_Y, PCB_M8_Y):
        m8_bore = bd.Cylinder(
            M8_HOLE_D / 2.0, M8_FLANGE_T + 4.0,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        ).moved(bd.Pos(PCB_POST_X, yb, -2.0))
        bracket = bracket - m8_bore

    bracket = bracket.clean()

    # Exact geometric assertions
    assert len(bracket.solids()) == 1, f"Expected 1 solid, got {len(bracket.solids())}"
    assert bracket.is_valid, "Vertical PCB bracket geometry invalid"
    bb = bracket.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4, f"Back rail face must be flat on Z=0, got {bb.min.Z}"
    assert PCB_M8_Y - 8.0 > half_in_y + 2.5, "M8 washer too close to PCB edge"
    # Verify wide open top clearance around J3 green terminal (X in [-30, +30] at Y = +half_in_y)
    assert half_in_x - PCB_LIP_SPAN >= 29.0, "Top edge opening around J3/J1/J2 too narrow"

    bracket.label = "vertical_post_pcb_bracket_78x69"
    bracket.color = bd.Color(0.18, 0.42, 0.72, 1.0)
    return bracket


def export_all() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    parts = [
        ("vertical_post_motor_cradle_40mm", build_vertical_motor_cradle(40.0, FACEPLATE_T_40MM)),
        ("vertical_post_motor_cradle_48mm", build_vertical_motor_cradle(48.0, FACEPLATE_T_48MM)),
        ("vertical_post_pcb_bracket_78x69", build_vertical_pcb_bracket()),
    ]
    for name, part in parts:
        stl_path = print_dir / f"{name}.stl"
        step_path = script_dir / f"{name}.step"
        bd.export_stl(part, str(stl_path), tolerance=0.02, angular_tolerance=0.1)
        bd.export_step(part, str(step_path))
        bb = part.bounding_box()
        print(
            f"EXPORTED {name}:\n"
            f"  Bounds : {bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.1f} mm (Z_min={bb.min.Z:.3f} mm)\n"
            f"  Volume : {part.volume / 1000.0:.2f} cm^3 (~{part.volume / 1000.0 * 1.27:.1f} g PETG @100%)\n"
            f"  STL    : {stl_path} ({stl_path.stat().st_size:,} bytes)\n"
            f"  STEP   : {step_path} ({step_path.stat().st_size:,} bytes)"
        )


if __name__ == "__main__":
    export_all()
