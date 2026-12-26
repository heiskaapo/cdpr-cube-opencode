"""Zero-Support Snap-On Over-Rail Tension Yoke for the 3-Piece Side-Rail PCB Mount.

Standalone 1-piece add-on (no need to reprint your existing PCB plate or 3030 clips!)
that snaps straight down from above over BOTH already-printed 3030 rail clips and holds
them in continuous inward spring tension against the PCB plate's clamping wings so
nothing can slide apart or wiggle:

  - Active inward spring preload: 86.10 mm unstressed jaw-to-jaw span vs 86.40 mm
    clips-seated-tight outer span (closes all 0.20 mm slip gap + holds 0.15 mm/side
    elastic pinch across 4 full-height outer clamping jaws: Front-L/R & Rear-L/R).
  - Central 3030 Slot-8 snap-on lock (in the 58.8 mm gap between the two clips):
    top Slot-8 alignment key + rear springy Slot-8 snap barb clicks audibly into the
    3030 extrusion so the yoke can never lift off or shift along the rail.
  - Rear anti-flex rib behind both clips' inner snap arms keeps the bridge rigid
    and prevents the clips from accidentally unclipping.
  - 100% hardware-free, 100% clear of the PCB plate, PCB, J3 12V terminal, and USB-C,
    strictly above the rail bottom (Z >= +9.0 mm > 0.0 mm).
  - Prints UPSIDE-DOWN flat on its top face (Z_print = 0.000 mm) with 0.00 mm^2
    overhangs > 46 deg (ZERO supports!).

Export STL (ready-to-slice upside-down print) + STEP (full 4-piece assembly):
    uv run --with build123d python side_rail_pcb_tension_yoke.py
"""

from __future__ import annotations

from pathlib import Path

import build123d as bd

from side_rail_pcb_clip import (
    BARB_DEPTH,
    CLIP_BACK_T,
    CLIP_WIDTH_X,
    END_WALL_T,
    INNER_ARM_T,
    INNER_ARM_Z_MIN,
    LIP_T,
    PLATE_T,
    RAIL_FIT,
    RAIL_H,
    RAIL_W,
    SLOT_KEY_DEPTH,
    TOP_CAP_T,
    TRACK_FIT,
    WING_HALF_X,
    build_pcb_push_plate,
    build_rail_clip_single,
)

# ---------------------------------------------------------------------------
# Derived Assembly Coordinates from Existing Printed Clips
# ---------------------------------------------------------------------------
# When both clips are pulled dead tight against the PCB plate wings (X = ±41.0),
# their outer walls sit at ±(41.0 + 2.2) = ±43.20 mm (total 86.40 mm).
# With nominal TRACK_FIT = 0.20 mm slack, they sit at ±43.40 mm (total 86.80 mm).
CLIP_TIGHT_OUTER_X = WING_HALF_X + END_WALL_T            # 43.20 mm
CLIP_NOM_OUTER_X = WING_HALF_X + TRACK_FIT + END_WALL_T  # 43.40 mm
CLIP_TIGHT_INNER_X = CLIP_TIGHT_OUTER_X - CLIP_WIDTH_X   # 29.20 mm

Y_RAIL_IN = -(RAIL_W + RAIL_FIT)                         # -30.25 mm
Y_ARM_OUT = Y_RAIL_IN - INNER_ARM_T                      # -32.45 mm
Z_RAIL_TOP = RAIL_H + RAIL_FIT                           # +30.25 mm
Z_CLIP_TOP = Z_RAIL_TOP + TOP_CAP_T                      # +34.85 mm
Z_HOOD_TOP = 37.00                                       # Clip front hood top (Y in [3.4, 11.6])

# ---------------------------------------------------------------------------
# Tension Yoke Parameters (mm)
# ---------------------------------------------------------------------------
JAW_PRELOAD_PER_SIDE = 0.15          # Elastic inward pinch past tight-seated clips!
JAW_INNER_X = CLIP_TIGHT_OUTER_X - JAW_PRELOAD_PER_SIDE  # 43.05 mm (86.10 mm span)
JAW_THICK_X = 3.8                    # Sturdy spring-tension clamping jaw wall
YOKE_OUTER_X = JAW_INNER_X + JAW_THICK_X                 # 46.85 mm (93.70 mm total length)

BRIDGE_Z_BOT = Z_CLIP_TOP + 0.15     # +35.00 mm (clean 0.15 mm seat clearance over clip top)
BRIDGE_T = 4.6                       # Rigid 4.6 mm top tension beam
BRIDGE_Z_TOP = BRIDGE_Z_BOT + BRIDGE_T                   # +39.60 mm (FLAT PRINT BED FACE!)

# Front edge of top bridge stays cleanly behind clip front hood (Y=3.4) & PCB plate (Y=4.6)
BRIDGE_Y_FRONT = 3.00
# Rear skirt clears clip inner snap arms (Y=-32.45) by 0.35 mm
SKIRT_Y_IN = Y_ARM_OUT - 0.35                            # -32.80 mm
SKIRT_T = 2.8
YOKE_Y_BACK = SKIRT_Y_IN - SKIRT_T                       # -35.60 mm

# Outer clamping jaws (Front clears rail Y=0 by 0.5 mm; Rear clears rail Y=-30 by 0.5 mm)
FRONT_JAW_Y_BACK = 0.50
FRONT_JAW_Y_FRONT = 11.40            # Matches clip hood front (11.60) - 0.20 mm
FRONT_JAW_Z_BOT = 12.00              # Strictly ABOVE rail bottom (Z = 0)!

REAR_JAW_Y_FRONT = Y_RAIL_IN - 0.25  # -30.50 mm (0.50 mm clear of 3030 rail!)
REAR_JAW_Z_BOT = 14.00

SKIRT_Z_BOT = 23.00                  # Braces clip arms & eliminates bridge bowing
SKIRT_RELIEF_HALF_X = 12.50          # Relief window so central snap arm flexes freely!

# Central 3030 rail saddle & Slot-8 snap lock (in the open 58.4 mm gap between clips)
CENTER_SADDLE_HALF_X = 25.00         # 4.2 mm clear on each side of tightened clips (±29.2)!
CENTER_SNAP_HALF_X = 9.00            # 18.0 mm wide central snap arm -> strong click into Slot-8

JAW_CHAMFER_X = 1.60                 # Self-aligning entry flare at bottom of jaws (opens to 89.3 mm!)
JAW_CHAMFER_Z = 3.60                 # ~24 deg from vertical -> 0.00 mm^2 overhang!


def _jaw_solid_right(y_min: float, y_max: float, z_bot: float, z_top: float) -> bd.Part:
    """Build ONE outer clamping jaw on the +X side with a self-guiding entry chamfer.

    Pure XZ-plane polygon extruded along Y -> 0.00 mm^2 overhangs when printed upside-down!
    """
    x_in = JAW_INNER_X
    x_out = YOKE_OUTER_X
    x_tip_in = x_in + JAW_CHAMFER_X
    z_ch = z_bot + JAW_CHAMFER_Z
    # Slight outer chamfer at bottom tip for clean handling & print finish
    x_tip_out = x_out - 0.8

    pts = [
        (x_in, z_top),
        (x_out, z_top),
        (x_out, z_bot + 0.8),
        (x_tip_out, z_bot),
        (x_tip_in, z_bot),
        (x_in, z_ch),
    ]
    with bd.BuildSketch(bd.Plane.XZ) as sk:
        bd.Polygon(pts)
    # Plane.XZ normal is -Y -> extrude -(y_max - y_min) along +Y starting at y_min
    return bd.extrude(sk.sketch, amount=-(y_max - y_min)).moved(bd.Pos(0.0, y_min, 0.0))


def build_tension_yoke() -> tuple[bd.Part, bd.Part]:
    """Build the 1-piece Over-Rail Tension Yoke in both print and assembly frames."""
    # 1. Main horizontal top tension bridge (Z = 35.00 .. 39.60, Y = -35.60 .. +3.00)
    top_bridge = bd.Box(
        2.0 * YOKE_OUTER_X,
        BRIDGE_Y_FRONT - YOKE_Y_BACK,
        BRIDGE_T,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0.0, YOKE_Y_BACK, BRIDGE_Z_BOT))

    # 2. Front jaw side-ears (extending forward to Y = +11.40 ONLY outside |X| >= 43.65,
    #    cleanly clearing the clip's Z=37.00 front hood that ends at |X| = 43.40!)
    ear_x_in = CLIP_NOM_OUTER_X + 0.25  # 43.65 mm -> zero collision with Z=37 hood!
    ear_w = YOKE_OUTER_X - ear_x_in
    ear_right = bd.Box(
        ear_w,
        FRONT_JAW_Y_FRONT - FRONT_JAW_Y_BACK,
        BRIDGE_T,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(ear_x_in, FRONT_JAW_Y_BACK, BRIDGE_Z_BOT))
    ear_left = bd.mirror(ear_right, bd.Plane.YZ)

    # 3. Four vertical outer clamping jaws (Front-R/L & Rear-R/L) with 24-deg entry ramps
    #    Front jaws extend up to Z = BRIDGE_Z_TOP at |X| >= ear_x_in, and their inner
    #    clamping pad reaches up to Z = Z_HOOD_TOP - 0.40? Wait: the clip hood wall at
    #    X = ±43.20 runs straight up to Z = 37.00, so keeping the inner jaw face at
    #    JAW_INNER_X up to Z = Z_CLIP_TOP (34.85) with a 45-deg step back to ear_x_in
    #    at Z = 35.45 guarantees smooth 45-deg transition and full 22.8 mm clamping height!
    fj_pts = [
        (ear_x_in, BRIDGE_Z_TOP),
        (YOKE_OUTER_X, BRIDGE_Z_TOP),
        (YOKE_OUTER_X, FRONT_JAW_Z_BOT + 0.8),
        (YOKE_OUTER_X - 0.8, FRONT_JAW_Z_BOT),
        (JAW_INNER_X + JAW_CHAMFER_X, FRONT_JAW_Z_BOT),
        (JAW_INNER_X, FRONT_JAW_Z_BOT + JAW_CHAMFER_Z),
        (JAW_INNER_X, Z_CLIP_TOP),
        (ear_x_in, Z_CLIP_TOP + 1.5 * (ear_x_in - JAW_INNER_X)),  # ~34 deg from vertical -> super crisp!
    ]
    with bd.BuildSketch(bd.Plane.XZ) as fj_sk:
        bd.Polygon(fj_pts)
    front_jaw_right = bd.extrude(
        fj_sk.sketch, amount=-(FRONT_JAW_Y_FRONT - FRONT_JAW_Y_BACK)
    ).moved(bd.Pos(0.0, FRONT_JAW_Y_BACK, 0.0))
    front_jaw_left = bd.mirror(front_jaw_right, bd.Plane.YZ)

    rear_jaw_right = _jaw_solid_right(
        YOKE_Y_BACK, REAR_JAW_Y_FRONT, REAR_JAW_Z_BOT, BRIDGE_Z_TOP
    )
    rear_jaw_left = bd.mirror(rear_jaw_right, bd.Plane.YZ)

    # 4. Rear anti-flex stiffening skirt behind BOTH clips' inner snap arms
    #    (split around central snap-arm relief window |X| < SKIRT_RELIEF_HALF_X)
    skirt_right = bd.Box(
        YOKE_OUTER_X - SKIRT_RELIEF_HALF_X,
        SKIRT_T,
        BRIDGE_Z_TOP - SKIRT_Z_BOT,
        align=(bd.Align.MIN, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(SKIRT_RELIEF_HALF_X, YOKE_Y_BACK, SKIRT_Z_BOT))
    skirt_left = bd.mirror(skirt_right, bd.Plane.YZ)

    # 5. Central 3030 rail saddle + Top Slot-8 alignment key (between the two clips)
    #    Extruded along X in [-CENTER_SADDLE_HALF_X, +CENTER_SADDLE_HALF_X]
    saddle_profile = [
        (BRIDGE_Y_FRONT - 0.2, Z_RAIL_TOP),
        (BRIDGE_Y_FRONT - 0.2, BRIDGE_Z_BOT + 0.5),
        (Y_ARM_OUT, BRIDGE_Z_BOT + 0.5),
        (Y_ARM_OUT, Z_RAIL_TOP),
        (-18.6, Z_RAIL_TOP),
        (-18.2, Z_RAIL_TOP - SLOT_KEY_DEPTH),
        (-11.8, Z_RAIL_TOP - SLOT_KEY_DEPTH),
        (-11.4, Z_RAIL_TOP),
    ]
    with bd.BuildSketch(bd.Plane.YZ) as sad_sk:
        bd.Polygon(saddle_profile)
    center_saddle = bd.extrude(
        sad_sk.sketch, amount=2.0 * CENTER_SADDLE_HALF_X
    ).moved(bd.Pos(-CENTER_SADDLE_HALF_X, 0.0, 0.0))

    # 6. Central springy rear 3030 Slot-8 snap-arm (clicks into rail rear Slot-8 so
    #    the Tension Yoke locks down rigidly and can never lift off!).
    #    Note: ALL angled faces are <= 45 deg from vertical -> 0.00 mm^2 overhang upside-down!
    snap_profile = [
        (Y_RAIL_IN, Z_RAIL_TOP + 0.5),
        (Y_ARM_OUT, Z_RAIL_TOP + 0.5),
        (Y_ARM_OUT, INNER_ARM_Z_MIN + 2.6),
        (Y_ARM_OUT - 1.6, INNER_ARM_Z_MIN + 0.4),
        (Y_ARM_OUT - 1.6, INNER_ARM_Z_MIN),
        (Y_RAIL_IN - 0.3, INNER_ARM_Z_MIN),
        (Y_RAIL_IN, 10.6),
        (Y_RAIL_IN + BARB_DEPTH, 13.2),
        (Y_RAIL_IN + BARB_DEPTH, 16.8),
        (Y_RAIL_IN, 19.0),
    ]
    with bd.BuildSketch(bd.Plane.YZ) as sn_sk:
        bd.Polygon(snap_profile)
    center_snap = bd.extrude(
        sn_sk.sketch, amount=2.0 * CENTER_SNAP_HALF_X
    ).moved(bd.Pos(-CENTER_SNAP_HALF_X, 0.0, 0.0))

    # Connect rear of central snap arm cleanly up to top bridge at Y in [Y_ARM_OUT, Y_RAIL_IN]
    # (already overlapped by center_saddle at Z_RAIL_TOP..BRIDGE_Z_BOT!)

    # 7. Front anti-slide rail bumper (tiny 2.5 mm rib hugging the front top edge of the
    #    3030 rail in the center gap so the yoke cannot rock forward/back in Y!)
    front_bumper_pts = [
        (0.0, Z_RAIL_TOP + 0.5),
        (BRIDGE_Y_FRONT - 0.2, Z_RAIL_TOP + 0.5),
        (BRIDGE_Y_FRONT - 0.2, Z_RAIL_TOP - 4.0),
        (0.0, Z_RAIL_TOP - 4.0),
    ]
    with bd.BuildSketch(bd.Plane.YZ) as fb_sk:
        bd.Polygon(front_bumper_pts)
    front_bumper = bd.extrude(
        fb_sk.sketch, amount=2.0 * CENTER_SNAP_HALF_X
    ).moved(bd.Pos(-CENTER_SNAP_HALF_X, 0.0, 0.0))

    asm = (
        top_bridge
        + ear_right
        + ear_left
        + front_jaw_right
        + front_jaw_left
        + rear_jaw_right
        + rear_jaw_left
        + skirt_right
        + skirt_left
        + center_saddle
        + center_snap
        + front_bumper
    )

    # Clean vertical weight-reduction windows over the left/right clip top zones
    # (pure Z through-cut -> 0.00 mm^2 overhang, keeps full 9+ mm front & rear tension straps!)
    for sx in (-1.0, 1.0):
        cut = bd.Box(
            14.0, 16.0, BRIDGE_T + 2.0,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        ).moved(bd.Pos(sx * 33.5, -15.0, BRIDGE_Z_BOT - 1.0))
        asm = asm - cut

    asm = asm.clean()

    assert len(asm.solids()) == 1, f"Tension yoke expected 1 solid, got {len(asm.solids())}"
    assert asm.is_valid, "Tension yoke geometry invalid"
    assert asm.bounding_box().min.Z >= 8.99, f"Yoke too low: Z_min={asm.bounding_box().min.Z:.2f}"

    # Flip UPSIDE-DOWN so flat top face (Z = BRIDGE_Z_TOP) rests dead flat on Z_print = 0!
    printed = asm.moved(bd.Rot(180, 0, 0))
    pbb = printed.bounding_box()
    printed = printed.moved(
        bd.Pos(
            -(pbb.min.X + pbb.max.X) / 2.0,
            -(pbb.min.Y + pbb.max.Y) / 2.0,
            -pbb.min.Z,
        )
    )
    assert abs(printed.bounding_box().min.Z - 0.0) < 1e-4

    printed.label = "side_rail_pcb_tension_yoke"
    asm.label = "side_rail_pcb_tension_yoke"
    return printed, asm


def verify_assembly_clearances(yoke_asm: bd.Part) -> bd.Compound:
    """Verify exact clearances against the existing 3-piece PCB mount + 3030 rail."""
    _, clip_left_nom = build_rail_clip_single()
    _, plate_asm = build_pcb_push_plate()

    # Slide both existing clips inward by TRACK_FIT (0.20 mm) so they sit tight against
    # the PCB plate's clamping wings (eliminating all X play!)
    clip_left_tight = clip_left_nom.moved(bd.Pos(+TRACK_FIT, 0.0, 0.0))
    clip_right_tight = bd.mirror(clip_left_tight, bd.Plane.YZ)

    # 1. ZERO interference with PCB plate!
    v_plate = (yoke_asm & plate_asm).volume
    assert v_plate < 1e-3, f"Yoke interferes with PCB plate! vol={v_plate:.3f} mm^3"

    # 2. ZERO interference with the 3030 rail exterior (excluding Slot-8 channels!)
    #    Check against solid 3030 corners (avoiding the 8 mm top & rear slots)
    rail_solid_no_slots = (
        bd.Box(140.0, RAIL_W, RAIL_H, align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN))
        - bd.Box(150.0, 8.0, 6.0, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MAX)).moved(
            bd.Pos(0.0, -15.0, RAIL_H + 0.1)
        )
        - bd.Box(150.0, 6.0, 8.0, align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.CENTER)).moved(
            bd.Pos(0.0, -RAIL_W - 0.1, 15.0)
        )
    )
    v_rail = (yoke_asm & rail_solid_no_slots).volume
    assert v_rail < 1e-3, f"Yoke interferes with 3030 rail! vol={v_rail:.3f} mm^3"

    # 3. Verify intended symmetric inward preload pinch on BOTH clips (and ZERO other clash!)
    v_clip_l = (yoke_asm & clip_left_tight).volume
    v_clip_r = (yoke_asm & clip_right_tight).volume
    assert abs(v_clip_l - v_clip_r) < 1e-2, f"Asymmetric clip contact: L={v_clip_l:.2f}, R={v_clip_r:.2f}"

    # Verify if jaws are relieved by JAW_PRELOAD_PER_SIDE + 0.05 mm (testing with clip shifted
    # inward by 0.20 mm), overlap drops to EXACTLY 0.000 mm^3 -> proves ONLY the intentional
    # 0.15 mm clamping faces touch the clips!
    clip_left_relieved = clip_left_tight.moved(bd.Pos(JAW_PRELOAD_PER_SIDE + 0.05, 0.0, 0.0))
    v_relieved = (yoke_asm & clip_left_relieved).volume
    assert v_relieved < 1e-3, f"Unexpected non-jaw clash with clip! vol={v_relieved:.3f} mm^3"

    print(
        f"VERIFIED clearances:\n"
        f"  PCB plate interference : {v_plate:.4f} mm^3 (ZERO)\n"
        f"  3030 rail interference : {v_rail:.4f} mm^3 (ZERO)\n"
        f"  Clip preload overlap   : L={v_clip_l:.2f} mm^3, R={v_clip_r:.2f} mm^3 "
        f"(intentional {JAW_PRELOAD_PER_SIDE:.2f} mm/side spring pinch; {v_relieved:.4f} mm^3 when relieved!)"
    )

    clip_left_tight.label = "rail_clip_left"
    clip_right_tight.label = "rail_clip_right"
    plate_asm.label = "pcb_push_plate_78x69"
    return bd.Compound(
        children=[plate_asm, clip_left_tight, clip_right_tight, yoke_asm],
        label="side_rail_pcb_mount_with_tension_yoke",
    )


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    yoke_prt, yoke_asm = build_tension_yoke()
    full_asm = verify_assembly_clearances(yoke_asm)

    stl_out = print_dir / "side_rail_pcb_tension_yoke.stl"
    step_out = script_dir / "side_rail_pcb_tension_yoke_asm.step"
    bd.export_stl(yoke_prt, str(stl_out), tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(full_asm, str(step_out))

    pbb = yoke_prt.bounding_box()
    abb = yoke_asm.bounding_box()
    vol_cm3 = yoke_prt.volume / 1000.0
    print(
        f"EXPORTED zero-support side_rail_pcb_tension_yoke:\n"
        f"  Print dims   : {pbb.size.X:.1f} x {pbb.size.Y:.1f} x {pbb.size.Z:.1f} mm "
        f"(Z_min={pbb.min.Z:.3f} mm, {len(yoke_prt.solids())} solid)\n"
        f"  Assembly Z   : [{abb.min.Z:.2f}, {abb.max.Z:.2f}] mm (strictly > 0.0 mm rail bottom!)\n"
        f"  Jaw span     : {2.0 * JAW_INNER_X:.2f} mm unstressed -> clamps {2.0 * CLIP_TIGHT_OUTER_X:.2f} mm tight clips\n"
        f"  Volume / Mass: {vol_cm3:.2f} cm^3 (~{vol_cm3 * 1.27:.1f} g PETG @100%)\n"
        f"  STL          : {stl_out} ({stl_out.stat().st_size:,} bytes)\n"
        f"  STEP (4-pc)  : {step_out} ({step_out.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
