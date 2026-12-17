"""Generate eased-fit NEMA 17 D-shaft motor spool / pulley (v2 double-sloped).

Imports the exact B-rep geometry of `09_motor_spool_v2_double_sloped.step`
(preserving the Ø20 mm drum, Ø32 mm 46-deg flared flanges, wire tie-off holes,
and knot pocket verbatim), heals the tight original bore (Ø5.20 mm, D-flat at
X=+2.10 mm, 4.70 mm across-flat), and re-cuts a gently eased hand-push /
hand-removable D-shaft bore:

  - Bore diameter     : 5.20 mm -> 5.36 mm (+0.16 mm diametral / +0.08 mm radial)
  - D-flat offset     : 2.10 mm -> 2.18 mm (+0.08 mm; across-flat 4.70 -> 4.86 mm)
  - Bottom lead-in    : 0.90 mm x 45 deg chamfer (eliminates first-layer elephant's foot)
  - D-flat transition : 45 deg self-supporting ramp at Z = 4.00..4.50 mm (0 supports)

Run with:
    uv run --with build123d python motor_spool_eased_fit.py
"""

from __future__ import annotations

import math
from pathlib import Path

import build123d as bd

# Parametric bore fit (mm) — "just a hint" looser than 5.20 / 2.10 mm
BORE_DIA = 5.36          # Was 5.20 mm (+0.16 mm diametral)
BORE_R = BORE_DIA / 2.0  # 2.68 mm
D_FLAT_X = 2.18          # Was 2.10 mm (+0.08 mm -> 4.86 mm across flat vs 4.50 mm steel shaft)
BOTTOM_CHAMFER = 0.90    # 45-deg bottom entry lead-in (defeats first-layer elephant's foot)
TOP_CHAMFER = 0.40       # Light top exit chamfer
D_RAMP_Z0 = 4.00         # Round section Z = 0..4.00 mm (matches motor boss clearance)
D_RAMP_H = BORE_R - D_FLAT_X  # 0.50 mm -> exact 45-deg self-supporting transition!

HEAL_R = 3.20            # Safely encompasses old cone (r=3.10) while staying well inside inner hub (r=5.60)


def build_eased_spool(src_step: Path) -> bd.Part:
    orig = bd.import_step(str(src_step))
    bb = orig.bounding_box()
    total_h = bb.max.Z  # 25.2264 mm
    assert abs(bb.min.Z - 0.0) < 1e-4, f"Expected Z_min=0, got {bb.min.Z}"

    # 1. Heal original tight bore (Faces 12-15) into solid material
    plug = bd.Cylinder(
        HEAL_R, total_h,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    solid_hub = (orig + plug).clean()
    assert len(solid_hub.solids()) == 1, "Healing original bore produced multiple solids"

    # 2. Build eased D-shaft negative cutter:
    #    - Full-height round bore (r = BORE_R)
    #    - Subtract the D-flat chord block above Z = D_RAMP_Z0 + D_RAMP_H (with a 45-deg ramp below it!)
    #    - Add bottom 45-deg entry cone + tiny top exit cone
    full_cyl = bd.Cylinder(
        BORE_R, total_h + 2.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, -1.0))

    # D-flat key prism (material we KEEP inside the bore to form the flat at X = +D_FLAT_X):
    # Cross-section in XZ plane: sloped 45 deg from (BORE_R, D_RAMP_Z0) to (D_FLAT_X, D_RAMP_Z0 + D_RAMP_H),
    # then vertical at X = D_FLAT_X all the way to top!
    with bd.BuildSketch(bd.Plane.XZ) as dkey_sk:
        bd.Polygon([
            (BORE_R + 0.5, D_RAMP_Z0),
            (D_FLAT_X, D_RAMP_Z0 + D_RAMP_H),
            (D_FLAT_X, total_h + 2.0),
            (BORE_R + 0.5, total_h + 2.0),
        ])
    dkey = bd.extrude(dkey_sk.sketch, amount=BORE_DIA + 2.0, both=True)
    d_cutter = full_cyl - dkey

    # Bottom 45-deg lead-in chamfer cone (Z = 0 .. BOTTOM_CHAMFER, r = BORE_R + BOTTOM_CHAMFER -> BORE_R)
    bot_cone = bd.Cone(
        bottom_radius=BORE_R + BOTTOM_CHAMFER,
        top_radius=BORE_R,
        height=BOTTOM_CHAMFER,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    # Extend 0.5 mm below Z=0 for clean boolean trim
    bot_ext = bd.Cylinder(
        BORE_R + BOTTOM_CHAMFER, 0.5,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MAX),
    )

    # Top exit chamfer cone (chamfers the circular arc; keep behind D-flat so D-flat stays crisp)
    top_cone = bd.Cone(
        bottom_radius=BORE_R,
        top_radius=BORE_R + TOP_CHAMFER,
        height=TOP_CHAMFER,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, total_h - TOP_CHAMFER))
    top_cone = top_cone - dkey

    spool = (solid_hub - d_cutter - bot_cone - bot_ext - top_cone).clean()

    # Exact verification assertions
    assert len(spool.solids()) == 1, f"Expected 1 solid, got {len(spool.solids())}"
    assert spool.is_valid, "Eased spool B-rep is invalid"
    nbb = spool.bounding_box()
    assert abs(nbb.size.X - 32.0) < 1e-3 and abs(nbb.size.Y - 32.0) < 1e-3
    assert abs(nbb.min.Z - 0.0) < 1e-4 and abs(nbb.max.Z - total_h) < 1e-3

    # Verify new cylindrical bore radius and D-flat X position directly on B-rep faces
    found_bore = False
    found_flat = False
    for f in spool.faces():
        gt = str(f.geom_type)
        fbb = f.bounding_box()
        if "CYLINDER" in gt and abs(f.radius - BORE_R) < 1e-3 and fbb.size.Z > 15.0:
            found_bore = True
        if "PLANE" in gt and abs(fbb.min.X - D_FLAT_X) < 1e-3 and abs(fbb.max.X - D_FLAT_X) < 1e-3 and fbb.size.Z > 15.0:
            found_flat = True
    assert found_bore, f"Did not find cylindrical bore face with r={BORE_R:.3f} mm"
    assert found_flat, f"Did not find D-flat planar face at X={D_FLAT_X:.3f} mm"

    spool.label = "motor_spool_v2_eased_fit"
    spool.color = bd.Color(0.11, 0.43, 0.95, 1.0)
    return spool


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    src_step = script_dir / "09_motor_spool_v2_double_sloped.step"

    spool = build_eased_spool(src_step)

    stl_out = print_dir / "motor_spool_v2_eased_fit.stl"
    step_out = script_dir / "motor_spool_v2_eased_fit.step"
    bd.export_stl(spool, str(stl_out), tolerance=0.015, angular_tolerance=0.08)
    bd.export_step(spool, str(step_out))

    bb = spool.bounding_box()
    print(
        f"EXPORTED motor_spool_v2_eased_fit:\n"
        f"  Bore   : Ø{BORE_DIA:.2f} mm (was Ø5.20 mm), D-flat X={D_FLAT_X:.2f} mm (across-flat {BORE_R + D_FLAT_X:.2f} mm, was 4.70 mm)\n"
        f"  Lead-in: {BOTTOM_CHAMFER:.2f} mm x 45 deg bottom chamfer, 45 deg D-flat ramp @ Z={D_RAMP_Z0:.2f}..{D_RAMP_Z0 + D_RAMP_H:.2f} mm\n"
        f"  Bounds : {bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.2f} mm | Vol: {spool.volume / 1000.0:.2f} cm^3\n"
        f"  STL    : {stl_out} ({stl_out.stat().st_size:,} bytes)\n"
        f"  STEP   : {step_out} ({step_out.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
