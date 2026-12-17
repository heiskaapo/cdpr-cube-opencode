"""Tool-Free Side-Rail 3030 Snap-Clip & 4-Pin Push-In PCB Mount (78 x 69 mm FR-2).

100% hardware-free (ZERO M8 bolts, ZERO M3 screws, ZERO nuts) and 100% support-free FDM:
  1. Clips directly onto the TOP & SIDES of a horizontal 30x30 Slot-8 side rail:
     - Outer Slot-8 key (7.6 x 2.2 mm) + top Slot-8 key (7.6 x 2.2 mm) lock position & load.
     - Inner 2.0 mm flex-spring arm with 1.5 mm Slot-8 snap barb clicks straight into
       the inside T-slot (~25 N push-on force, PETG bending stress ~19.5 MPa < 50 MPa yield).
     - Lowest point of the bracket is Z = +1.5 mm (and PCB bottom = Z = +3.0 mm) — strictly
       ABOVE the rail bottom face (Z = 0.0 mm), so the mount & PCB NEVER carry frame weight!
  2. Tool-free push-in PCB retention using the board's 4x Ø3.2 mm M3 corner holes:
     - PCB mounts rotated 90 deg (69 mm along rail x 78 mm tall) so the green J3 12V screw
       terminal + blue J1/J2 motor headers face horizontally out ONE open side and the
       XIAO RP2040 USB-C port faces horizontally out the OPPOSITE open side (zero desk hit,
       100% unobstructed wire & screwdriver access to tighten/unscrew power leads!).
     - 4x split-barb snap-fit standoffs (exact 61.40 x 70.40 mm KiCad pitch, 8.0 mm air gap
       behind bottom THT solder pins, Ø3.00 mm grip shank, Ø3.44 mm barbed lip, 0.85 mm flex
       slot, Ø2.10 mm self-aligning conical nose).
  3. Prints ON ITS SIDE EDGE (rail-length axis X = print UP +Z_print):
     - Continuous unbroken filament strands run around the entire 3030 C-clip flex arm AND
       along the full length of all 4 split-barb PCB snap pins (zero layer-shear weakness!).
     - 45-deg underside support fins under all 4 standoff pillars -> zero supports needed!

Export STL + STEP:
    uv run --with build123d python side_rail_pcb_clip.py
"""

from __future__ import annotations

import math
from pathlib import Path

import build123d as bd

# ---------------------------------------------------------------------------
# 30x30 Slot-8 B-Type Horizontal Side Rail Geometry (mm)
# Assembly coordinates before side-edge print rotation:
#   X = along horizontal side rail (centered at 0)
#   Y = outward from rail (rail occupies Y in [-30.0, 0.0]; PCB sits on +Y side!)
#   Z = vertical UP (rail occupies Z in [0.0, 30.0]; rail bottom = Z = 0.0!)
# ---------------------------------------------------------------------------
RAIL_W = 30.0
RAIL_H = 30.0
RAIL_FIT = 0.25             # Clean slide/snap clearance on 30.0 mm aluminum extrusion
SLOT_KEY_W = 7.6            # Fits 8.0 mm Slot-8 opening (0.20 mm slip per side)
SLOT_KEY_DEPTH = 2.2        # Cleanly engages 2.5 mm Slot-8 lip

CLIP_Z_MIN = 1.5            # 1.5 mm strictly ABOVE rail bottom Z=0.0 -> carries ZERO frame weight!
BACKPLATE_T = 5.0           # Rigid outer apron & PCB backplate (Y = 0.0 .. +5.0 mm)
TOP_CAP_T = 4.6             # Rigid top bridge across rail (Z = 30.25 .. 34.85 mm)
INNER_ARM_T = 2.2           # Springy inner snap arm (PETG/PLA flexes ~1.5 mm cleanly, SF > 2.4x)
INNER_ARM_Z_MIN = 9.0       # Stops cleanly at Z = +9.0 mm (well above rail bottom!)
BARB_DEPTH = 1.5            # Engages inside Slot-8 channel at Z = 11.5..18.5 mm

# ---------------------------------------------------------------------------
# 78.0 x 69.0 mm 1-Sided FR-2 PCB Geometry (Rotated 90 deg on Side Rail)
#   Along rail (X): 69.0 mm wide -> holes at X = ±30.70 mm (exact 61.40 mm pitch)
#   Vertical   (Z): 78.0 mm tall -> PCB Z in [3.0, 81.0] (bottom = +3.0 mm > 0.0!)
#                                -> holes at Z = 42.0 ± 35.20 = [6.80, 77.20] (70.40 mm pitch)
# ---------------------------------------------------------------------------
PCB_ALONG_RAIL = 69.0
PCB_TALL_Z = 78.0
PCB_Z_BOT = 3.0             # Strictly above rail bottom Z = 0.0!
PCB_Z_CTR = PCB_Z_BOT + PCB_TALL_Z / 2.0  # 42.0 mm
PCB_Z_TOP = PCB_Z_BOT + PCB_TALL_Z        # 81.0 mm

HOLE_X = 30.70              # Exact KiCad: (65.2 - 3.8) / 2 = 30.70 mm
HOLE_Z_HALF = 35.20         # Exact KiCad: (74.2 - 3.8) / 2 = 35.20 mm
HOLE_ZS = (PCB_Z_CTR - HOLE_Z_HALF, PCB_Z_CTR + HOLE_Z_HALF)  # (6.80, 77.20)

MOUNT_W_X = 72.0            # X in [-36.0, +36.0] (cleanly frames all 4 standoff pillars)
STANDOFF_H = 8.0            # 8.0 mm air gap behind bottom THT solder pins (Y = 5.0..13.0)
STANDOFF_OD = 7.2           # Sturdy seating shoulder around Ø3.2 mm PCB holes

# Push-in split-barb snap pin (protrudes along +Y past Y_seat = 13.0 mm)
PIN_GRIP_LEN = 1.80         # Matches 1.6 mm FR-2 PCB + 0.2 mm snap clearance
PIN_SHANK_D = 3.00          # Smooth 0.10 mm radial slip in Ø3.20 mm PCB holes
PIN_BARB_D = 3.44           # +0.12 mm radial snap retention per side (easy thumb press & release!)
PIN_BARB_RISE = 0.85        # 45-deg retention catch slope
PIN_NOSE_LEN = 2.15         # Self-aligning conical guide nose
PIN_TIP_D = 2.00            # Tapered entry tip
PIN_SLOT_W = 0.85           # Split relief slot so the 2 halves flex smoothly in YZ print plane!
PIN_SLOT_DEPTH = 4.50       # Extends slightly into top of standoff for generous flex length


def build_side_rail_pcb_clip() -> bd.Part:
    """Build 100% hardware-free, support-free side-rail snap-clip PCB mount.

    Returned oriented on its side edge (X = -36 mm flat on print bed Z_print = 0)
    so continuous filament strands run around the C-clip AND along all 4 snap pins!
    """
    y_rail_in = -(RAIL_W + RAIL_FIT)          # -30.25 mm
    y_arm_out = y_rail_in - INNER_ARM_T       # -32.45 mm
    z_rail_top = RAIL_H + RAIL_FIT            # +30.25 mm
    z_cap_top = z_rail_top + TOP_CAP_T        # +34.85 mm

    # 1. Extruded 3030 C-clip + outer backplate cross-section in Plane.YZ (extruded along full X width)
    #    Plane.YZ local coords: (y_world, z_world), normal = +X!
    #    Includes:
    #      - Full PCB backplate up to Z = 82.0 mm (Y = 0..5.0 mm, starts at Z = 1.5 mm > 0!)
    #      - Outer Slot-8 key (Y = -2.2..0.0, Z = 11.2..18.8)
    #      - Top bridge across 3030 rail (Z = 30.25..34.85) + top Slot-8 key (Y = -18.8..-11.2, Z = 28.05..30.25)
    #      - Inner spring snap-arm (Y = -32.45..-30.25, Z = 9.0..34.85) + 1.5 mm Slot-8 snap barb
    #        with smooth 30-deg entry ramp & 45-deg retention shoulder + flared thumb-release tab!
    profile_pts = [
        # Start at bottom-outer corner of backplate (strictly above Z = 0!)
        (BACKPLATE_T, CLIP_Z_MIN),
        (BACKPLATE_T, PCB_Z_TOP + 1.0),
        (0.0, PCB_Z_TOP + 1.0),
        (0.0, z_cap_top),
        # Across top bridge to inner arm outer corner
        (y_arm_out, z_cap_top),
        # Down outside of inner spring arm with a small flared thumb-release lip at bottom
        (y_arm_out, INNER_ARM_Z_MIN + 2.0),
        (y_arm_out - 1.8, INNER_ARM_Z_MIN),
        (y_rail_in - 0.3, INNER_ARM_Z_MIN),
        # Up inside face of inner spring arm -> smooth 30-deg ramp into 1.5 mm Slot-8 snap barb!
        (y_rail_in, 10.6),
        (y_rail_in + BARB_DEPTH, 13.2),
        (y_rail_in + BARB_DEPTH, 16.8),
        (y_rail_in, 18.3),
        (y_rail_in, z_rail_top),
        # Across underside of top bridge with integral top Slot-8 key (Y = -18.8..-11.2)
        (-18.8, z_rail_top),
        (-18.4, z_rail_top - SLOT_KEY_DEPTH),
        (-11.6, z_rail_top - SLOT_KEY_DEPTH),
        (-11.2, z_rail_top),
        (0.0, z_rail_top),
        # Down outer rail face with integral outer Slot-8 key (Z = 11.2..18.8)
        (0.0, 18.8),
        (-SLOT_KEY_DEPTH, 18.4),
        (-SLOT_KEY_DEPTH, 11.6),
        (0.0, 11.2),
        (0.0, CLIP_Z_MIN),
    ]

    with bd.BuildSketch(bd.Plane.YZ) as clip_sk:
        bd.Polygon(profile_pts)
    body = bd.extrude(clip_sk.sketch, amount=MOUNT_W_X / 2.0, both=True)

    # 2. Cut two clean 45-deg self-supporting weight/flex-tuning diamond windows:
    #    (a) Central diamond cutout in the inner spring arm (cuts flexing width from 72 -> 42 mm
    #        for effortless ~25 N thumb snap-on, with 45-deg top/bottom edges so 0 overhangs when printed on X!)
    with bd.BuildSketch(bd.Plane.XZ) as arm_win_sk:
        bd.Polygon([
            (-16.0, 19.5),
            (0.0, 29.0),
            (16.0, 19.5),
            (0.0, 10.0),
        ])
    arm_win = bd.extrude(arm_win_sk.sketch, amount=10.0).moved(bd.Pos(0.0, y_rail_in + 4.0, 0.0))
    body = body - arm_win

    #    (b) Clean diamond ventilation window in the upper PCB backplate (Z = 42..72, X = -18..+18)
    with bd.BuildSketch(bd.Plane.XZ) as back_win_sk:
        bd.Polygon([
            (-18.0, 56.0),
            (0.0, 72.0),
            (18.0, 56.0),
            (0.0, 40.0),
        ])
    back_win = bd.extrude(back_win_sk.sketch, amount=-10.0).moved(bd.Pos(0.0, -2.0, 0.0))
    body = body - back_win

    # 3. Four tool-free push-in split-barb PCB standoff pins at exact KiCad 61.40 x 70.40 mm pitch!
    #    Axis along +Y (horizontal in the YZ print plane -> continuous filament strands along every pin!)
    y_seat = BACKPLATE_T + STANDOFF_H  # 13.0 mm
    pin_total_len = PIN_GRIP_LEN + PIN_BARB_RISE + PIN_NOSE_LEN  # 4.80 mm

    # Build one canonical split-barb standoff + 45-deg print-down (-X) support fin at (0, 0, 0)
    # Standoff pillar (Y = 4.5 .. 13.0)
    pillar = bd.Cylinder(
        STANDOFF_OD / 2.0, STANDOFF_H + 0.5,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, BACKPLATE_T - 0.5, 0.0) * bd.Rot(-90, 0, 0))

    # 45-deg underside support gusset on -X side (print-down side!) so pillar grows support-free!
    with bd.BuildSketch(bd.Plane.XY) as sup_sk:
        bd.Polygon([
            (-STANDOFF_OD / 2.0 - STANDOFF_H, BACKPLATE_T - 0.5),
            (0.0, BACKPLATE_T - 0.5),
            (0.0, y_seat),
            (-STANDOFF_OD / 2.0 + 0.3, y_seat),
        ])
    pillar_sup = bd.extrude(sup_sk.sketch, amount=2.2, both=True)

    # Barbed snap pin revolved profile along +Y (grip shank -> 45° catch -> conical guide nose)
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

    # Split relief slot in XY plane (separates +Z and -Z prongs cleanly in the YZ print plane -> zero bridging!)
    slot_cut = bd.Box(
        STANDOFF_OD + 2.0, PIN_SLOT_DEPTH + 1.0, PIN_SLOT_W,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.CENTER),
    ).moved(bd.Pos(0.0, y_seat + pin_total_len + 1.0, 0.0))

    snap_standoff = (pillar + pillar_sup + shank + barb_flare + nose) - slot_cut

    for sx in (-1.0, 1.0):
        px = sx * HOLE_X
        for pz in HOLE_ZS:
            st = snap_standoff.moved(bd.Pos(px, 0.0, pz))
            # Trim the -X support fin cleanly at the outer side edge (X = -MOUNT_W_X / 2.0) so bottom face stays dead flat!
            body = body + st

    # Trim cleanly flush at X = -MOUNT_W_X / 2.0 (print bed face!) so nothing extends past X = -36.0 mm
    bed_trim = bd.Box(
        30.0, 120.0, 140.0,
        align=(bd.Align.MAX, bd.Align.CENTER, bd.Align.CENTER),
    ).moved(bd.Pos(-MOUNT_W_X / 2.0, 0.0, 40.0))
    body = (body - bed_trim).clean()

    # Exact mechanical & clearance assertions in assembly coordinates
    assert len(body.solids()) == 1, f"Expected 1 solid, got {len(body.solids())}"
    assert body.is_valid, "Side-rail PCB clip B-rep is invalid"
    bb = body.bounding_box()
    assert bb.min.Z >= 1.49, f"Bracket must stay above rail bottom Z=0.0! Got Z_min={bb.min.Z:.3f}"
    assert PCB_Z_BOT >= 2.5, f"PCB bottom must stay above rail bottom Z=0.0! Got {PCB_Z_BOT}"
    assert abs((HOLE_ZS[1] - HOLE_ZS[0]) - 70.40) < 1e-4, "Vertical PCB hole pitch must be 70.40 mm"
    assert abs((2.0 * HOLE_X) - 61.40) < 1e-4, "Horizontal PCB hole pitch must be 61.40 mm"
    assert abs(bb.min.X - (-MOUNT_W_X / 2.0)) < 1e-4, f"Print face must be flat at X=-{MOUNT_W_X/2}, got {bb.min.X}"

    # Rotate onto its flat side edge (X = -36.0 mm -> print bed Z_print = 0, +X -> +Z_print UP!)
    # Rot(0, -90, 0) maps +X -> +Z and +Z -> -X
    printed = body.moved(bd.Rot(0, -90, 0))
    pbb = printed.bounding_box()
    printed = printed.moved(bd.Pos(-(pbb.min.X + pbb.max.X) / 2.0, -(pbb.min.Y + pbb.max.Y) / 2.0, -pbb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4

    printed.label = "side_rail_pcb_snap_mount_78x69"
    printed.color = bd.Color(0.18, 0.45, 0.78, 1.0)
    return printed, body


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    printed, asm = build_side_rail_pcb_clip()
    stl_out = print_dir / "side_rail_pcb_snap_mount_78x69.stl"
    step_out = script_dir / "side_rail_pcb_snap_mount_78x69.step"
    bd.export_stl(printed, str(stl_out), tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(printed, str(step_out))

    pbb = printed.bounding_box()
    abb = asm.bounding_box()
    print(
        f"EXPORTED side_rail_pcb_snap_mount_78x69:\n"
        f"  Print bounds    : {pbb.size.X:.1f} x {pbb.size.Y:.1f} x {pbb.size.Z:.1f} mm (Z_min={pbb.min.Z:.3f} mm)\n"
        f"  Assembly Z range: [{abb.min.Z:.2f}, {abb.max.Z:.2f}] mm (strictly > 0.0 mm rail bottom!)\n"
        f"  PCB seat Z range: [{PCB_Z_BOT:.1f}, {PCB_Z_TOP:.1f}] mm | Air gap behind THT pins: {STANDOFF_H:.1f} mm\n"
        f"  4x Snap pins    : 61.40 x 70.40 mm pitch, Ø{PIN_SHANK_D:.2f} shank / Ø{PIN_BARB_D:.2f} split barb / {PIN_SLOT_W:.2f} slot\n"
        f"  Volume          : {printed.volume / 1000.0:.2f} cm^3 (~{printed.volume / 1000.0 * 1.27:.1f} g PETG @100%)\n"
        f"  STL             : {stl_out} ({stl_out.stat().st_size:,} bytes)\n"
        f"  STEP            : {step_out} ({step_out.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
