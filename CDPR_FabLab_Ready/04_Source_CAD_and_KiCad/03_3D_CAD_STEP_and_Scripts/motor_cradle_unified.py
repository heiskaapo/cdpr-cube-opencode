"""Unified Rear-Slide Horizontal-Rail NEMA 17 Motor Cradle (Parametric: 40 mm Short & 48 mm Long).

Based on the CDPR robot visualization's bottom-rail-leveled parallel cradle:
  - Open rear end (-X): slide/push the NEMA 17 motor straight in axially from the back.
  - Open outward side (+Y): cable/JST connector faces cleanly outward away from the 3030 rail.
  - Front 7.0 mm M3 faceplate (+X): Ø22.5 mm pilot bore + 4x recessed M3 SHCS counterbores.
  - Leveled flush with the bottom horizontal 3030 rail (Z = 0 bottom, Z = 0..30 mm twin
    M8 T-nut mounting tabs, Y = 0 flat rail face).
  - Full bottom (5.0 mm) + integral top roof (5.0 mm) + 14.0 mm rail back wall — 100%
    support-free flat print on Y = 0.
  - Parametric `motor_len` generates:
      * Short NEMA 17: 40.0 mm (Anycubic 42HD4027-01)
      * Long  NEMA 17: 48.0 mm (Shenli SL42S247A)

Run with text-to-cad:
    cad run cad/motor_cradle_unified.py
Export STLs / 3MFs / STEPs:
    uv run --with build123d python cad/motor_cradle_unified.py --export
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import build123d as bd

try:
    from cad import model
    from cad.build123d import memo
except ImportError:
    def model(fn):
        return fn
    def memo(fn):
        return fn

# ---------------------------------------------------------------------------
# Shared Parametric Dimensions (mm) — Matched to 3030 Bottom Rail Visualization
# ---------------------------------------------------------------------------
RAIL_SIZE = 30.0
FIT_SLIP = 0.25
MOTOR_W = 42.3
MOTOR_BOSS_D = 22.0
MOTOR_HOLE_PITCH = 31.0

FLANGE_T = 8.0               # M8 rail-mounting tab thickness (for M8 x 16 mm SHCS)
RAIL_BACK_WALL_T = 14.0      # Solid backing bridge from rail face (Y=0) to motor inner face (Y=14)
WALL_T = 5.0                 # Bottom AND integral top cage wall thickness
OUTER_WALL_T = 4.0           # Closed outward-facing wall (+Y) with rear cable notch
END_PLATE_T = 7.0            # Front M3 faceplate thickness for 48 mm cradle (3.6 mm cbore + 3.4 mm web)
END_PLATE_T_40MM = 10.0      # Front M3 faceplate thickness for 40 mm short cradle (+3.0 mm: 3.6 mm cbore + 6.4 mm web)
M3_CBORE_D = 6.5
M3_CBORE_DEPTH = 3.6

NOTCH_DEPTH_X = 14.0         # Rear cable connector opening depth along X from open rear face
NOTCH_Z_BOT = 16.4           # Bottom of square cable opening (10 mm below motor center Z=26.4)
NOTCH_Z_TOP = 36.4           # Top of square cable opening (10 mm above motor center Z=26.4)

TAB_LEN_X = 24.0             # Symmetric horizontal M8 mounting tab length along rail
TAB_H_Z = RAIL_SIZE          # 30.0 mm tall — dead flush with bottom 3030 rail!
M8_HOLE_D = 8.6              # M8 clearance bore
M8_BOLT_Z = RAIL_SIZE / 2.0  # 15.0 mm — dead center of horizontal 3030 T-slot

MOTOR_AXIAL_CLEAR = 2.5      # Axial drop-in clearance so Ø22x2 mm boss slides in cleanly
CAGE_INNER_Y = MOTOR_W + 2.0 * FIT_SLIP  # 42.8 mm
CAGE_INNER_Z = MOTOR_W + 2.0 * FIT_SLIP  # 42.8 mm

Y_MOTOR_IN = RAIL_BACK_WALL_T             # +14.0 mm
Y_MOTOR_CTR = Y_MOTOR_IN + CAGE_INNER_Y / 2.0  # +35.4 mm
Y_MOTOR_OUT = Y_MOTOR_IN + CAGE_INNER_Y   # +56.8 mm
Y_OUTER_MAX = Y_MOTOR_OUT + OUTER_WALL_T  # +60.8 mm (outer face of closed outward wall)

Z_MOTOR_BOT = WALL_T                      # +5.0 mm
Z_MOTOR_CTR = Z_MOTOR_BOT + CAGE_INNER_Z / 2.0  # +26.4 mm
Z_MOTOR_TOP = Z_MOTOR_BOT + CAGE_INNER_Z  # +47.8 mm
Z_WALL_TOP = Z_MOTOR_TOP + WALL_T         # +52.8 mm


def _teardrop_yz_plus_y_sketch(cy: float, cz: float, radius: float) -> bd.Sketch:
    """Circle with 45-deg teardrop crown pointing +Y (print UP when flat on Y=0) in Plane.YZ."""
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


def build_unified_cradle(
    motor_len: float = 40.0,
    label: str | None = None,
    end_plate_t: float | None = None,
) -> bd.Part:
    """Build 100% support-free, open-rear, bottom-rail-leveled NEMA 17 motor cradle.

    Args:
        motor_len: NEMA 17 body length in mm (40.0 for short Anycubic, 48.0 for long Shenli).
        label: Optional part label.
        end_plate_t: Front M3 faceplate thickness in mm (defaults to 10.0 mm for 40 mm short, 7.0 mm for 48 mm long).
    """
    if end_plate_t is None:
        end_plate_t = END_PLATE_T_40MM if motor_len <= 40.0 else END_PLATE_T

    x_rear = -motor_len / 2.0                # Open rear (-X) for direct axial push-in!
    x_motor_front = motor_len / 2.0          # Inner face of front M3 faceplate
    x_front_out = x_motor_front + end_plate_t
    cage_len_x = x_front_out - x_rear

    x_tab_rear_min = x_rear - TAB_LEN_X
    x_bolt_rear = x_rear - TAB_LEN_X / 2.0
    x_bolt_front = x_front_out + TAB_LEN_X / 2.0

    # Verify spool-flange clearance to M8 bolt head & table Z=0
    spool_clear = math.hypot(Y_MOTOR_CTR - 17.6, Z_MOTOR_CTR - 21.5) - 16.0
    assert spool_clear >= 2.0, f"Spool flange clearance too small: {spool_clear:.2f} mm"
    assert Z_MOTOR_CTR - 16.0 >= 8.0, "Spool flange too close to table Z=0"

    # 1. Rail-side structural back wall (Y=0..14, Z=0..52.8) — flat print bed on Y=0
    back_wall = bd.Box(
        cage_len_x, RAIL_BACK_WALL_T, Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_rear, 0.0, 0.0))

    # 2. Bottom wall (Z=0..5) + integral top roof wall (Z=47.8..52.8) + closed outer wall (Y=56.8..60.8)
    bot_wall = bd.Box(
        cage_len_x, Y_OUTER_MAX, WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_rear, 0.0, 0.0))
    top_wall = bd.Box(
        cage_len_x, Y_OUTER_MAX, WALL_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_rear, 0.0, Z_MOTOR_TOP))
    outer_wall = bd.Box(
        cage_len_x, OUTER_WALL_T, Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_rear, Y_MOTOR_OUT, 0.0))

    # 3. Single front M3 faceplate (+X); rear (-X) stays completely OPEN for slide-in!
    front_plate = bd.Box(
        end_plate_t, Y_OUTER_MAX, Z_WALL_TOP,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_motor_front, 0.0, 0.0))

    cradle = back_wall + bot_wall + top_wall + outer_wall + front_plate

    # 3b. Simple square rear cable-connector cutout in outer wall (+Y), open at rear (-X)
    cable_cutout = bd.Box(
        NOTCH_DEPTH_X + 2.0,
        OUTER_WALL_T + 4.0,
        NOTCH_Z_TOP - NOTCH_Z_BOT,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_rear - 2.0, Y_MOTOR_OUT - 2.0, NOTCH_Z_BOT))
    cradle = cradle - cable_cutout

    # 4. Inside bottom & top 45-deg chamfer ribs along rail-side wall (match NEMA 17 chamfers, 0 overhangs)
    for z_corner, z_sign in ((Z_MOTOR_BOT, 1.0), (Z_MOTOR_TOP, -1.0)):
        with bd.BuildSketch(bd.Plane.YZ) as ch_sk:
            bd.Polygon([
                (Y_MOTOR_IN, z_corner),
                (Y_MOTOR_IN + 3.4, z_corner),
                (Y_MOTOR_IN, z_corner + z_sign * 3.4),
            ])
        ch_rib = bd.extrude(ch_sk.sketch, amount=motor_len).moved(bd.Pos(x_rear, 0.0, 0.0))
        cradle = cradle + ch_rib

    # 5. Twin horizontal M8 T-nut mounting tabs flush with bottom 3030 rail (Z=0..30)
    rear_tab = bd.Box(
        TAB_LEN_X + 0.5, FLANGE_T, TAB_H_Z,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_tab_rear_min, 0.0, 0.0))
    front_tab = bd.Box(
        TAB_LEN_X + 0.5, FLANGE_T, TAB_H_Z,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(x_front_out - 0.5, 0.0, 0.0))
    cradle = cradle + rear_tab + front_tab

    # 6. Front faceplate pilot bore (Ø22.5 mm) + 4x recessed M3 SHCS counterbores (+Y teardrop crowns)
    r_boss = (MOTOR_BOSS_D + 0.5) / 2.0
    half_pitch = MOTOR_HOLE_PITCH / 2.0
    r_m3_thru = 1.7
    r_m3_cbore = M3_CBORE_D / 2.0

    boss_bore = bd.extrude(
        _teardrop_yz_plus_y_sketch(Y_MOTOR_CTR, Z_MOTOR_CTR, r_boss),
        amount=end_plate_t + 4.0,
    ).moved(bd.Pos(x_motor_front - 2.0, 0.0, 0.0))
    cradle = cradle - boss_bore

    for sy in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            cy = Y_MOTOR_CTR + sy * half_pitch
            cz = Z_MOTOR_CTR + sz * half_pitch
            m3_thru = bd.extrude(
                _teardrop_yz_plus_y_sketch(cy, cz, r_m3_thru),
                amount=end_plate_t + 4.0,
            ).moved(bd.Pos(x_motor_front - 2.0, 0.0, 0.0))
            m3_cbore = bd.extrude(
                _teardrop_yz_plus_y_sketch(cy, cz, r_m3_cbore),
                amount=M3_CBORE_DEPTH + 2.0,
            ).moved(bd.Pos(x_front_out - M3_CBORE_DEPTH, 0.0, 0.0))
            cradle = cradle - m3_thru - m3_cbore

    # 7. Twin M8 bolt bores (print vertically along +Y -> perfectly round!)
    r_m8 = M8_HOLE_D / 2.0
    for xb in (x_bolt_rear, x_bolt_front):
        m8_hole = bd.Cylinder(
            r_m8, FLANGE_T + 4.0,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        ).moved(bd.Pos(xb, -2.0, M8_BOLT_Z) * bd.Rot(-90, 0, 0))
        cradle = cradle - m8_hole

    cradle = cradle.clean()
    assert len(cradle.solids()) == 1, f"Expected 1 solid, got {len(cradle.solids())}"
    assert cradle.is_valid, "Unified cradle geometry is invalid"
    bb = cradle.bounding_box()
    assert abs(bb.min.Y - 0.0) < 1e-4, f"Rear rail face must be flat on Y=0, got {bb.min.Y}"
    expected_len_x = motor_len + end_plate_t + 2.0 * TAB_LEN_X
    assert abs(bb.size.X - expected_len_x) < 1e-4, f"Expected X={expected_len_x:.2f}, got {bb.size.X:.2f}"

    cradle.label = label or f"motor_cradle_unified_{int(round(motor_len))}mm"
    cradle.color = bd.Color(0.22, 0.25, 0.29, 1.0)
    return cradle


def orient_for_print(part: bd.Part) -> bd.Part:
    """Place flat bottom wall & M8 tabs (Z=0) flat on print bed Z=0 (support-free with 45-deg cable notch!)."""
    bb = part.bounding_box()
    printed = part.moved(bd.Pos(-(bb.min.X + bb.max.X) / 2.0, -(bb.min.Y + bb.max.Y) / 2.0, -bb.min.Z))
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4
    return printed


def _make_ref_rail(length_x: float) -> bd.Part:
    rail = bd.Box(length_x, RAIL_SIZE, RAIL_SIZE, align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN))
    rail.color = bd.Color(0.75, 0.78, 0.82, 1.0)
    rail.label = "ref_3030_bottom_rail"
    return rail


@memo
def build_comparison_scene() -> bd.Compound:
    """Side-by-side comparison on a bottom 3030 rail: 40 mm Short (left) vs 48 mm Long (right)."""
    c40 = build_unified_cradle(40.0, "motor_cradle_40mm_short").moved(bd.Pos(-75.0, 0.0, 0.0))
    c40.color = bd.Color(0.16, 0.45, 0.82, 1.0)
    c48 = build_unified_cradle(48.0, "motor_cradle_48mm_long").moved(bd.Pos(75.0, 0.0, 0.0))
    c48.color = bd.Color(0.22, 0.26, 0.31, 1.0)
    rail = _make_ref_rail(300.0)
    return bd.Compound(children=[rail, c40, c48], label="unified_motor_cradles_40mm_and_48mm")


@model
def motor_cradle_40mm_short():
    """40 mm short Anycubic NEMA 17 motor cradle (10.0 mm M3 faceplate, 6.4 mm bolt web)."""
    part = build_unified_cradle(40.0, "motor_cradle_40mm_short", end_plate_t=END_PLATE_T_40MM)
    part.color = bd.Color(0.16, 0.45, 0.82, 1.0)
    return part


@model
def motor_cradle_unified():
    """Unified ambidextrous bottom-rail-leveled NEMA 17 motor cradles: 40 mm Short (blue) & 48 mm Long (slate)."""
    return build_comparison_scene()


def export_all() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    fab_print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    fab_print_dir.mkdir(parents=True, exist_ok=True)

    desktop_print_dir = Path(r"C:\Users\aapoh\Desktop\CDPR_FabLab_Ready\01_3D_Print_Motor_Cradles_and_Spool")

    for length, tag, plate_t in [
        (40.0, "40mm_short_anycubic", END_PLATE_T_40MM),
        (48.0, "48mm_long_shenli", END_PLATE_T),
    ]:
        asm_part = build_unified_cradle(length, f"motor_cradle_{tag}", end_plate_t=plate_t)
        prt_part = orient_for_print(asm_part)
        prt_part.label = f"motor_cradle_{tag}_print"

        # Save canonical STL + STEP inside repo CDPR_FabLab_Ready/
        bd.export_stl(prt_part, str(fab_print_dir / f"motor_cradle_{tag}.stl"))
        bd.export_step(prt_part, str(script_dir / f"motor_cradle_{tag}.step"))

        # Keep Desktop FabLab folder in sync if present
        if desktop_print_dir.exists():
            bd.export_stl(prt_part, str(desktop_print_dir / f"motor_cradle_{tag}.stl"))

        bb = asm_part.bounding_box()
        print(
            f"Exported {tag}: X={bb.size.X:.1f} mm (plate {plate_t:.1f} mm, M3 web {plate_t - M3_CBORE_DEPTH:.1f} mm), "
            f"Y={bb.size.Y:.1f} mm, Z={bb.size.Z:.1f} mm (M8 pitch {bb.size.X - TAB_LEN_X:.1f} mm)"
        )

    # Also update cdpr_sim/assets/11_parallel_motor_cradle_right.stl & 12_...left.stl for 40mm Anycubic
    sim_assets = repo_root / "cdpr_sim" / "assets"
    if sim_assets.exists():
        c40_right = build_unified_cradle(40.0, "parallel_motor_cradle_40mm_right", end_plate_t=END_PLATE_T_40MM)
        c40_left = bd.mirror(c40_right, bd.Plane.YZ)
        bd.export_stl(c40_right, str(sim_assets / "11_parallel_motor_cradle_right.stl"))
        bd.export_stl(c40_left, str(sim_assets / "12_parallel_motor_cradle_left.stl"))
        print("Updated cdpr_sim/assets parallel motor cradle STLs with 10 mm faceplate 40mm design.")


if __name__ == "__main__":
    if "--export" in sys.argv:
        export_all()
    else:
        motor_cradle_40mm_short()
        motor_cradle_unified()
