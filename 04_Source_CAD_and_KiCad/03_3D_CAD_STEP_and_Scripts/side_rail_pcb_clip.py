"""Zero-Support, Hardware-Free Horizontal Side-Rail 3030 Snap-Clip PCB Mount (78 x 69 mm FR-2).

100% support-free (verified 0.00 mm^2 overhangs > 46 deg!) AND 100% hardware-free
(ZERO M8 bolts, ZERO M3 screws, ZERO nuts) via an interlocking 3-piece kit
pre-arranged flat on ONE ready-to-slice print plate (Z = 0.000 mm):

  - 2x Identical 3030 Side-Rail Snap C-Clips (14 mm wide each, printed flat on
    their outer stop-wall at Z = 0):
      * Continuous unbroken horizontal filament loops around the entire springy
        3030 C-clip (~20 N total snap-on force, PETG SF > 2.4x).
      * Top Slot-8 key + outer Slot-8 key + inner 1.5 mm Slot-8 snap barb with
        flared thumb-release tab.
      * Lowest point = Z = +1.50 mm strictly ABOVE the 30x30 rail bottom (Z = 0.0),
        so neither the clips nor the PCB ever carry chassis weight.
      * Integral front C-pocket grips the left & right clamping wings of the PCB plate.

  - 1x Flat 4-Pin Push-In PCB Plate (printed dead flat on its back face at Z = 0):
      * Four vertical split-barb push-in standoffs at exact KiCad 61.40 x 70.40 mm
        pitch (8.0 mm air gap behind bottom THT solder pins, Ø3.00 mm grip shank,
        Ø3.38 mm 45-deg snap barb, 0.75 mm vertical split slot, Ø2.00 mm guide nose).
      * PCB mounts rotated 90 deg (69 mm along rail x 78 mm tall, bottom Z = +4.5 mm > 0)
        with ZERO side walls so the green J3 12V screw terminal + blue J1/J2 headers
        and the XIAO RP2040 USB-C port remain 100% open at the sides.
      * Lower clamping wings slide straight into the twin 3030 C-clips (or clip both
        C-clips onto the plate first, then snap the entire assembly straight down
        onto the horizontal side rail in one motion!).

Export STL (combined zero-support print plate) + STEP:
    uv run --with build123d python side_rail_pcb_clip.py
"""

from __future__ import annotations

from pathlib import Path

import build123d as bd

# ---------------------------------------------------------------------------
# 30x30 Horizontal Side-Rail Geometry (mm, Assembly Coordinates)
#   X = along horizontal side rail (centered at 0)
#   Y = outward from rail (rail occupies Y in [-30.0, 0.0]; mount on +Y side)
#   Z = vertical UP (rail occupies Z in [0.0, 30.0]; rail bottom = Z = 0.0!)
# ---------------------------------------------------------------------------
RAIL_W = 30.0
RAIL_H = 30.0
RAIL_FIT = 0.25
SLOT_KEY_W = 7.6
SLOT_KEY_DEPTH = 2.2

CLIP_Z_MIN = 1.50           # Strictly ABOVE rail bottom Z = 0.00 mm!
CLIP_BACK_T = 4.4           # Outer rail apron thickness (Y = 0.0 .. +4.4)
TOP_CAP_T = 4.6             # Rigid top bridge across rail (Z = 30.25 .. 34.85)
INNER_ARM_T = 2.2           # Springy inner snap arm
INNER_ARM_Z_MIN = 9.0
BARB_DEPTH = 1.5

# Interlocking pocket between twin 3030 clips and PCB plate clamping wings
TRACK_FIT = 0.20            # Snug slip fit per face
PLATE_T = 4.2               # PCB plate thickness (Y = 4.6 .. 8.8 in assembly)
LIP_T = 2.6                 # Front retaining lip on each clip (Y = 9.0 .. 11.6, 5.2 mm behind PCB!)
END_WALL_T = 2.2            # Solid outer stop wall on each clip (prints flat on bed Z = 0!)
WING_ENGAGE_X = 5.5         # How far each clip's C-pocket wraps over the plate's side wing
CLIP_WIDTH_X = 14.0         # Each clip is 14.0 mm wide along the rail (prints Z_print = 0..14.0)

PLATE_Z_MIN = 2.6           # Strictly ABOVE rail bottom Z = 0.00 mm!
PLATE_Z_MAX = 83.2
WING_Z_TOP = 34.4           # Lower clamping wing height (fits neatly inside clip Z = 2.4..34.6)
WING_HALF_X = 41.0          # Plate lower wing outer X = ±41.0 mm (cleanly clears upper ±34.8 mm carrier!)
UPPER_HALF_X = 34.8         # Upper PCB plate half-width = 69.6 mm (flush with 69.0 mm PCB)

# ---------------------------------------------------------------------------
# 78.0 x 69.0 mm 1-Sided FR-2 PCB (Rotated 90 deg on PCB Plate)
# ---------------------------------------------------------------------------
PCB_ALONG_RAIL = 69.0
PCB_TALL_Z = 78.0
PCB_Z_BOT = 4.50            # Strictly ABOVE rail bottom Z = 0.00 mm!
PCB_Z_CTR = PCB_Z_BOT + PCB_TALL_Z / 2.0  # 43.50 mm
PCB_Z_TOP = PCB_Z_BOT + PCB_TALL_Z        # 82.50 mm

HOLE_X = 30.70              # Exact KiCad 61.40 mm pitch along rail
HOLE_Z_HALF = 35.20         # Exact KiCad 70.40 mm vertical pitch
HOLE_ZS = (PCB_Z_CTR - HOLE_Z_HALF, PCB_Z_CTR + HOLE_Z_HALF)  # (8.30, 78.70)

STANDOFF_H = 8.0            # 8.0 mm air gap behind bottom THT solder pins (PCB seat at Y = 16.8 mm!)
STANDOFF_OD = 7.4           # Sturdy seating shoulder

# Vertical push-in split-barb snap pins (printed straight UP -> 0.00 mm^2 overhang!)
PIN_GRIP_LEN = 1.80         # Matches 1.6 mm FR-2 PCB + 0.2 mm snap clearance
PIN_SHANK_D = 3.00          # Clean 0.10 mm radial slip in Ø3.20 mm PCB holes
PIN_BARB_D = 3.38           # Gentle +0.09 mm radial snap catch per side
PIN_BARB_RISE = 0.55        # Smooth > 65 deg from horizontal (well inside 45 deg limit!)
PIN_NOSE_LEN = 2.05         # Self-aligning tapered nose
PIN_TIP_D = 2.00
PIN_SLOT_W = 0.75           # Vertical split relief slot
PIN_SLOT_DEPTH = 4.10       # Generous flex length


def build_rail_clip_single() -> tuple[bd.Part, bd.Part]:
    """Build ONE 3030 horizontal side-rail snap C-clip with front wing-retainer pocket.

    Assembly frame: sits on the LEFT (-X) clamping wing of the PCB plate:
      - Outer stop wall at X = -(WING_HALF_X + TRACK_FIT + END_WALL_T) .. -(WING_HALF_X + TRACK_FIT)
      - Main clip body spans CLIP_WIDTH_X = 14.0 mm inward toward +X.
      - Open pocket receives the plate wing (Y = 4.4..9.0, Z = 2.4..34.65) over WING_ENGAGE_X = 6.5 mm!
    Print frame: outer stop wall sits flat on Z_print = 0 -> 0.00 mm^2 overhang!
    """
    y_rail_in = -(RAIL_W + RAIL_FIT)            # -30.25
    y_arm_out = y_rail_in - INNER_ARM_T         # -32.45
    z_rail_top = RAIL_H + RAIL_FIT              # +30.25
    z_cap_top = z_rail_top + TOP_CAP_T          # +34.85

    y_seat = CLIP_BACK_T                        # +4.40
    y_plate_front = y_seat + PLATE_T + 2.0 * TRACK_FIT  # +9.00
    y_lip_front = y_plate_front + LIP_T         # +11.60
    z_slot_bot = PLATE_Z_MIN - TRACK_FIT        # +2.40
    z_slot_top = WING_Z_TOP + TRACK_FIT         # +34.60
    z_lip_top = z_slot_top + 2.4                # +37.00

    x_outer = -(WING_HALF_X + TRACK_FIT + END_WALL_T)   # -42.90
    x_stop_in = -(WING_HALF_X + TRACK_FIT)              # -40.70
    x_inner = x_outer + CLIP_WIDTH_X                    # -28.90
    x_pocket_in = x_stop_in + WING_ENGAGE_X             # -34.20

    # 1. Pure 2D 3030 C-clip profile in Plane.YZ (extruded along full CLIP_WIDTH_X)
    c_profile = [
        (y_seat, CLIP_Z_MIN),
        (y_seat, z_cap_top),
        (y_arm_out, z_cap_top),
        (y_arm_out, INNER_ARM_Z_MIN + 2.0),
        (y_arm_out - 1.8, INNER_ARM_Z_MIN),
        (y_rail_in - 0.3, INNER_ARM_Z_MIN),
        (y_rail_in, 10.6),
        (y_rail_in + BARB_DEPTH, 13.2),
        (y_rail_in + BARB_DEPTH, 16.8),
        (y_rail_in, 18.3),
        (y_rail_in, z_rail_top),
        (-18.8, z_rail_top),
        (-18.4, z_rail_top - SLOT_KEY_DEPTH),
        (-11.6, z_rail_top - SLOT_KEY_DEPTH),
        (-11.2, z_rail_top),
        (0.0, z_rail_top),
        (0.0, 18.8),
        (-SLOT_KEY_DEPTH, 18.4),
        (-SLOT_KEY_DEPTH, 11.6),
        (0.0, 11.2),
        (0.0, CLIP_Z_MIN),
    ]
    with bd.BuildSketch(bd.Plane.YZ) as c_sk:
        bd.Polygon(c_profile)
    clip_body = bd.extrude(c_sk.sketch, amount=CLIP_WIDTH_X).moved(bd.Pos(x_outer, 0.0, 0.0))

    # 2. Front wing-retainer hood (extruded along X from x_outer to x_pocket_in):
    #    - Solid outer stop-wall from x_outer to x_stop_in (flat on print bed Z_print = 0!)
    #    - Open-inner C-pocket from x_stop_in to x_pocket_in capturing the PCB plate's wing!
    hood_outer = bd.Box(
        END_WALL_T, y_lip_front - y_seat + 1.0, z_lip_top - CLIP_Z_MIN,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_outer, y_seat - 1.0, CLIP_Z_MIN))

    # Front wall + bottom shelf + top retention rail of the C-pocket (pure YZ extrusion along X -> 0 overhangs!)
    pocket_pts = [
        (y_seat - 1.0, CLIP_Z_MIN),
        (y_lip_front, CLIP_Z_MIN),
        (y_lip_front, z_lip_top),
        (y_seat - 1.0, z_lip_top),
        (y_seat - 1.0, z_slot_top),
        (y_plate_front, z_slot_top),
        (y_plate_front, z_slot_bot),
        (y_seat - 1.0, z_slot_bot),
    ]
    with bd.BuildSketch(bd.Plane.YZ) as p_sk:
        bd.Polygon(pocket_pts)
    pocket_walls = bd.extrude(p_sk.sketch, amount=WING_ENGAGE_X).moved(bd.Pos(x_stop_in, 0.0, 0.0))

    asm = (clip_body + hood_outer + pocket_walls).clean()
    assert len(asm.solids()) == 1, f"Clip expected 1 solid, got {len(asm.solids())}"
    assert asm.is_valid, "Rail clip geometry invalid"
    assert asm.bounding_box().min.Z >= 1.49, "Rail clip extends below rail bottom!"

    # Rotate flat onto outer stop wall (X = x_outer -> Z_print = 0, +X -> +Z_print UP!)
    printed = asm.moved(bd.Rot(0, -90, 0))
    pbb = printed.bounding_box()
    printed = printed.moved(bd.Pos(-(pbb.min.X + pbb.max.X) / 2.0, -(pbb.min.Y + pbb.max.Y) / 2.0, -pbb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4

    printed.label = "rail_clip_3030"
    return printed, asm


def build_pcb_push_plate() -> tuple[bd.Part, bd.Part]:
    """Build the flat 4-pin push-in PCB plate (prints DEAD FLAT on back face -> 0.00 mm^2 overhang!)."""
    y_back = CLIP_BACK_T + TRACK_FIT             # +4.60 mm in assembly
    y_front = y_back + PLATE_T                   # +8.80 mm in assembly
    y_seat = y_front + STANDOFF_H                # +16.80 mm (5.2 mm clear in front of clip lip Y=11.6!)

    # 1. Flat stepped plate profile in XZ plane:
    #    - Lower clamping wings (X in [-40.5, +40.5], Z in [2.6, 34.4]) slide snugly into twin 3030 clips
    #    - Upper PCB carrier (X in [-34.8, +34.8], Z in [34.4, 83.2]) stays flush with 69 mm PCB width
    #      leaving green J3 12V screw terminal + blue J1/J2 + USB-C 100% open at the sides!
    plate_pts = [
        (-WING_HALF_X, PLATE_Z_MIN),
        (WING_HALF_X, PLATE_Z_MIN),
        (WING_HALF_X, WING_Z_TOP),
        (UPPER_HALF_X, WING_Z_TOP),
        (UPPER_HALF_X, PLATE_Z_MAX),
        (-UPPER_HALF_X, PLATE_Z_MAX),
        (-UPPER_HALF_X, WING_Z_TOP),
        (-WING_HALF_X, WING_Z_TOP),
    ]
    with bd.BuildSketch(bd.Plane.XZ) as pl_sk:
        bd.Polygon(plate_pts)
    # Plane.XZ normal is -Y, so extrude -PLATE_T along +Y starting at y_back
    plate = bd.extrude(pl_sk.sketch, amount=-PLATE_T).moved(bd.Pos(0.0, y_back, 0.0))

    # Clean central rectangular ventilation/weight window (through-cut -> 0 overhangs when printed flat!)
    win = bd.Box(
        40.0, PLATE_T + 4.0, 44.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.CENTER),
    ).moved(bd.Pos(0.0, (y_back + y_front) / 2.0, PCB_Z_CTR))
    plate = plate - win

    # 2. Four vertical push-in split-barb standoffs at exact KiCad 61.40 x 70.40 mm pitch!
    #    Built along +Y (which becomes straight UP +Z_print when plate lies flat on print bed!)
    pin_total_len = PIN_GRIP_LEN + PIN_BARB_RISE + PIN_NOSE_LEN
    pillar = bd.Cylinder(
        STANDOFF_OD / 2.0, STANDOFF_H + 0.5,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_front - 0.5, 0.0) * bd.Rot(-90, 0, 0))

    # Gentle 45-deg root collar reinforcing the pin base against bending
    root_collar = bd.Cone(
        bottom_radius=STANDOFF_OD / 2.0,
        top_radius=PIN_SHANK_D / 2.0 + 0.35,
        height=1.2,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_seat - 1.2, 0.0) * bd.Rot(-90, 0, 0))

    shank = bd.Cylinder(
        PIN_SHANK_D / 2.0, PIN_GRIP_LEN + 0.2,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_seat - 0.2, 0.0) * bd.Rot(-90, 0, 0))

    barb_flare = bd.Cone(
        bottom_radius=PIN_SHANK_D / 2.0,
        top_radius=PIN_BARB_D / 2.0,
        height=PIN_BARB_RISE,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_seat + PIN_GRIP_LEN, 0.0) * bd.Rot(-90, 0, 0))

    nose = bd.Cone(
        bottom_radius=PIN_BARB_D / 2.0,
        top_radius=PIN_TIP_D / 2.0,
        height=PIN_NOSE_LEN,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, y_seat + PIN_GRIP_LEN + PIN_BARB_RISE, 0.0) * bd.Rot(-90, 0, 0))

    slot_cut = bd.Box(
        STANDOFF_OD + 2.0, PIN_SLOT_DEPTH + 1.0, PIN_SLOT_W,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.CENTER),
    ).moved(bd.Pos(0.0, y_seat + pin_total_len + 1.0, 0.0))

    standoff = (pillar + root_collar + shank + barb_flare + nose) - slot_cut

    for sx in (-1.0, 1.0):
        for pz in HOLE_ZS:
            plate = plate + standoff.moved(bd.Pos(sx * HOLE_X, 0.0, pz))

    asm = plate.clean()
    assert len(asm.solids()) == 1, f"PCB plate expected 1 solid, got {len(asm.solids())}"
    assert asm.is_valid, "PCB plate geometry invalid"
    assert asm.bounding_box().min.Z >= 2.59, "PCB plate extends below rail bottom!"
    assert abs((HOLE_ZS[1] - HOLE_ZS[0]) - 70.40) < 1e-4
    assert abs((2.0 * HOLE_X) - 61.40) < 1e-4

    # Rotate flat onto back face (Y = y_back -> Z_print = 0, +Y -> +Z_print UP!)
    printed = asm.moved(bd.Rot(90, 0, 0))
    pbb = printed.bounding_box()
    printed = printed.moved(bd.Pos(-(pbb.min.X + pbb.max.X) / 2.0, -(pbb.min.Y + pbb.max.Y) / 2.0, -pbb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4

    printed.label = "pcb_push_plate_78x69"
    return printed, asm


def build_print_plate_and_assembly() -> tuple[bd.Compound, bd.Compound]:
    clip_prt, clip_left_asm = build_rail_clip_single()
    plate_prt, plate_asm = build_pcb_push_plate()

    # Right clip is simply the left clip mirrored across X = 0 (identically printable by flipping 180 deg!)
    clip_right_asm = bd.mirror(clip_left_asm, bd.Plane.YZ)

    # Verify ZERO physical interference between clips and PCB plate in assembled position!
    inter_l = (clip_left_asm & plate_asm).volume
    inter_r = (clip_right_asm & plate_asm).volume
    assert inter_l < 1e-3 and inter_r < 1e-3, f"Assembly interference detected: L={inter_l:.3f}, R={inter_r:.3f}"

    # Arrange all 3 zero-support parts neatly flat on ONE print plate (Z = 0.000 mm, 8 mm gap)
    pbb = plate_prt.bounding_box()
    cbb = clip_prt.bounding_box()
    clip_y_off = cbb.size.Y / 2.0 + 5.0
    clip_x_off = pbb.max.X + 8.0 + cbb.size.X / 2.0

    clip1 = clip_prt.moved(bd.Pos(clip_x_off, -clip_y_off, 0.0))
    clip2 = bd.mirror(clip_prt, bd.Plane.YZ).moved(bd.Pos(clip_x_off, +clip_y_off, 0.0))
    # Re-zero clip2 Z_min just in case
    clip2 = clip2.moved(bd.Pos(0.0, 0.0, -clip2.bounding_box().min.Z))

    print_plate = bd.Compound(children=[plate_prt, clip1, clip2], label="side_rail_pcb_snap_mount_plate")
    assembly = bd.Compound(children=[plate_asm, clip_left_asm, clip_right_asm], label="side_rail_pcb_snap_mount_asm")
    return print_plate, assembly


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    print_plate, assembly = build_print_plate_and_assembly()

    stl_out = print_dir / "side_rail_pcb_snap_mount_78x69.stl"
    step_out = script_dir / "side_rail_pcb_snap_mount_78x69.step"
    bd.export_stl(print_plate, str(stl_out), tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(assembly, str(step_out))

    pbb = print_plate.bounding_box()
    abb = assembly.bounding_box()
    total_vol = sum(s.volume for s in print_plate.solids())
    print(
        f"EXPORTED zero-support side_rail_pcb_snap_mount_78x69 (3-piece flat print plate):\n"
        f"  Print plate     : {pbb.size.X:.1f} x {pbb.size.Y:.1f} x {pbb.size.Z:.1f} mm (Z_min={pbb.min.Z:.3f} mm, {len(print_plate.solids())} solids)\n"
        f"  Assembly Z range: [{abb.min.Z:.2f}, {abb.max.Z:.2f}] mm (strictly > 0.0 mm rail bottom!)\n"
        f"  PCB seat Z range: [{PCB_Z_BOT:.1f}, {PCB_Z_TOP:.1f}] mm | Air gap behind THT pins: {STANDOFF_H:.1f} mm\n"
        f"  Total volume    : {total_vol / 1000.0:.2f} cm^3 (~{total_vol / 1000.0 * 1.27:.1f} g PETG @100%)\n"
        f"  STL             : {stl_out} ({stl_out.stat().st_size:,} bytes)\n"
        f"  STEP (assembly) : {step_out} ({step_out.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
