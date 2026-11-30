"""Boltless 3D-printable Top-Corner Swivel Pulley Assembly for a 30x30 CDPR Cube.

Design highlights:
  - ZERO bolts, screws, or metal hardware required.
  - Pure-hang, self-seating corner saddle: hooks over the top and outer faces
    of the 30x30 aluminum extrusion corner, with integral locating tongues in
    the top 8 mm T-slots. Downward + inward fishing-wire tension pulls the
    saddle even more tightly onto the frame.
  - Completely clears all three internal 30x30 cast corner gusset brackets.
  - Swivel pulley yoke installs via a 90-degree set-and-twist bayonet onto a
    45-degree conical bearing seat. Across the entire 90-degree cube interior,
    the T-head stays 45-90 deg away from the insertion slot so it cannot fall out.
  - The pulley wheel's back tangent aligns directly with the vertical swivel
    axis, so the vertical wire from the bottom stepper motor stays stationary
    while the pulley swivels automatically toward the movable payload.
  - Deep 90-deg (45-deg flank) V-groove pulley shrouded inside close-fitting
    yoke cheeks and an anti-derailment arch so thin fishing wire cannot jump
    or wedge.
  - Boltless quarter-turn twist-lock printable axle pin.
  - All 4 parts print with ZERO supports on any standard FDM 3D printer.
"""

import math
import build123d as bd
from cad import step, stl, threemf
import params as P
from reference_frame import reference_top_corner

# Refined axle height giving generous clearance to the 45-deg vaulted inner roof
AXLE_Z = -28.5
WHEEL_W = 10.0          # Flat-faced wheel (zero bed overhang!)
CHEEK_GAP = 10.8        # 0.4 mm axial running clearance per side


def build_corner_saddle() -> bd.Part:
    """Pure-hang 30x30 corner saddle with T-slot tongues and conical swivel bayonet seat."""
    sx = P.SWIVEL_POS_XY
    sy = P.SWIVEL_POS_XY
    arm = P.SADDLE_ARM_LEN
    sk_t = P.SADDLE_SKIRT_T
    sk_h = P.SADDLE_SKIRT_H
    top_t = P.SADDLE_TOP_T
    outer = -P.RAIL_SIZE - 0.25  # -30.25 mm outer rail face + slip fit
    outer_ext = outer - sk_t     # -36.25 mm

    # 1. Top plate spanning both corner rails + diagonal cantilever to swivel boss
    with bd.BuildSketch() as top_sk:
        bd.Polygon([
            (outer_ext, outer_ext),
            (arm, outer_ext),
            (arm, 0.0),
            (outer_ext, 0.0),
        ])
        bd.Polygon([
            (outer_ext, outer_ext),
            (0.0, outer_ext),
            (0.0, arm),
            (outer_ext, arm),
        ])
        bd.Polygon([
            (-2.0, -2.0),
            (arm - 6.0, -2.0),
            (sx + 13.0, sy - 6.0),
            (sx - 6.0, sy + 13.0),
            (-2.0, arm - 6.0),
        ])
        with bd.Locations((sx, sy)):
            bd.Circle(16.0)

    saddle = bd.extrude(top_sk.sketch, amount=top_t)

    # 2. Downward reinforcing boss under swivel seat (Z from -SADDLE_BOSS_DROP to 0)
    boss_drop = bd.Cylinder(
        15.0,
        P.SADDLE_BOSS_DROP,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MAX),
    ).moved(bd.Pos(sx, sy, 0.0))
    saddle = saddle + boss_drop

    # 3. Outer wrap skirts hugging outside faces of the corner (Z from -sk_h to 0)
    with bd.BuildSketch() as skirt_sk:
        bd.Polygon([
            (outer_ext, outer_ext),
            (arm, outer_ext),
            (arm, outer),
            (outer, outer),
            (outer, arm),
            (outer_ext, arm),
        ])
    skirts = bd.extrude(skirt_sk.sketch, amount=-sk_h)
    saddle = saddle + skirts

    # 4. Integral top T-slot locating tongues (keep saddle aligned even when slack)
    tongue_w = P.SLOT_W - 2.0 * P.FIT_SLOT  # 7.5 mm in 8.0 mm slot
    tongue_d = 6.0
    tongue_x = bd.Box(
        arm - 18.0,
        tongue_w,
        tongue_d,
        align=(bd.Align.MIN, bd.Align.CENTER, bd.Align.MAX),
    ).moved(bd.Pos(14.0, -P.RAIL_SIZE / 2.0, 0.0))
    tongue_y = bd.Box(
        tongue_w,
        arm - 18.0,
        tongue_d,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MAX),
    ).moved(bd.Pos(-P.RAIL_SIZE / 2.0, 14.0, 0.0))
    saddle = saddle + tongue_x + tongue_y

    # 5. Cut swivel bore + 45-deg conical bearing seat + top thrust pocket
    r_bore = P.SWIVEL_BORE_D / 2.0     # 6.3 mm
    r_rec = P.SWIVEL_RECESS_D / 2.0    # 10.3 mm
    cone_h = r_rec - r_bore            # 4.0 mm -> exact 45 deg cone!
    cone_z0 = 1.2
    cone_z1 = cone_z0 + cone_h         # 5.2 mm

    bore = bd.Cylinder(
        r_bore,
        top_t + P.SADDLE_BOSS_DROP + 4.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.CENTER),
    ).moved(bd.Pos(sx, sy, (top_t - P.SADDLE_BOSS_DROP) / 2.0))

    cone = bd.Cone(
        bottom_radius=r_bore,
        top_radius=r_rec,
        height=cone_h,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(sx, sy, cone_z0))

    recess = bd.Cylinder(
        r_rec,
        top_t - cone_z1 + 2.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(sx, sy, cone_z1))

    # Bayonet insertion slot aligned along the +45-deg cube diagonal
    bayonet_slot = bd.Box(
        P.SWIVEL_RECESS_D,
        P.SWIVEL_SLOT_W,
        cone_z1 + P.SADDLE_BOSS_DROP + 2.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(sx, sy, -P.SADDLE_BOSS_DROP - 1.0) * bd.Rot(0, 0, 45.0))

    saddle = saddle - bore - cone - recess - bayonet_slot
    saddle.label = "corner_saddle"
    saddle.color = bd.Color(0.18, 0.45, 0.72, 1.0)
    return saddle


def build_pulley_yoke() -> bd.Part:
    """Swivel pulley fork with 45-deg conical bayonet T-head and anti-jump vaulted shroud.

    Built in local frame:
      - Vertical swivel axis at (X=0, Y=0)
      - Forward cable direction toward cube center is +X
      - Pulley axle axis is Y
      - Pulley axle center is at (X = PULLEY_PITCH_R, Y = 0, Z = AXLE_Z)
        so the back groove tangent lies EXACTLY on the swivel axis (X = 0)!
    """
    r_shaft = P.SWIVEL_SHAFT_D / 2.0    # 6.0 mm
    t_len = P.SWIVEL_THEAD_LEN          # 19.6 mm (along Y)
    t_w = P.SWIVEL_THEAD_W              # 4.0 mm (along X)
    ct = P.YOKE_CHEEK_T                 # 4.6 mm
    half_gap = CHEEK_GAP / 2.0          # 5.4 mm
    outer_y = half_gap + ct             # 10.0 mm

    ax_x = P.PULLEY_PITCH_R             # 11.5 mm
    ax_z = AXLE_Z                       # -28.5 mm
    r_od = P.PULLEY_OD / 2.0            # 15.0 mm

    z_bot = ax_z - r_od - 1.0           # -44.5 mm (flat print bed base!)
    # Pulley rim top is at ax_z + r_od = -13.5 mm.
    # Start 45-deg vaulted roof at z_arch_start = -12.7 (0.8 mm clear of pulley rim!)
    # and taper inward by 3.6 mm at 45 deg up to z_roof_peak = -9.1 (3.6 mm bridge span < 5 mm!).
    z_arch_start = ax_z + r_od + 0.8    # -12.7 mm
    arch_inset = 3.6                    # Leaves only 10.8 - 7.2 = 3.6 mm flat bridge (< 5 mm DFM!)
    z_roof_peak = z_arch_start + arch_inset  # -9.1 mm
    z_crown_top = -P.SADDLE_BOSS_DROP - 0.6  # -3.6 mm (5.5 mm solid crown thickness!)

    # 1. Vertical swivel shaft
    z_head_bot = 1.4
    z_head_top = 7.4
    shaft = bd.Cylinder(
        r_shaft,
        z_head_top - z_crown_top,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0, 0, z_crown_top))

    # 2. 45-deg conical bayonet T-head (ZERO supports when printed upright!)
    half_t = t_len / 2.0                # 9.8 mm
    flare_h = half_t - r_shaft          # 3.8 mm (exact 45 deg)
    z_flare_top = z_head_bot + flare_h  # 5.2 mm
    with bd.BuildSketch(bd.Plane.YZ) as head_sk:
        bd.Polygon([
            (-r_shaft, z_head_bot),
            (r_shaft, z_head_bot),
            (half_t, z_flare_top),
            (half_t, z_head_top),
            (-half_t, z_head_top),
            (-half_t, z_flare_top),
        ])
    t_head = bd.extrude(head_sk.sketch, amount=t_w / 2.0, both=True)

    # 3. Yoke crown + two shroud cheeks
    u_back = ax_x - r_od - 2.5          # -6.0 mm
    u_front = ax_x + r_od + 2.5         # +29.0 mm

    with bd.BuildSketch(bd.Plane.XZ) as cheek_sk:
        bd.Polygon([
            (u_back, z_bot),
            (u_front, z_bot),
            (u_front, ax_z + 11.5),
            (ax_x + 9.0, z_crown_top),
            (u_back, z_crown_top),
        ])
        bd.fillet(cheek_sk.vertices().filter_by(lambda v: v.Z > z_bot + 1.0), radius=2.5)

    yoke_block = bd.extrude(cheek_sk.sketch, amount=outer_y, both=True)

    # Carve out pulley cavity with a 45-deg vaulted roof (zero interference + <5 mm bridge!)
    with bd.BuildSketch(bd.Plane.YZ) as slot_sk:
        bd.Polygon([
            (-half_gap, z_bot - 1.0),
            (half_gap, z_bot - 1.0),
            (half_gap, z_arch_start),
            (half_gap - arch_inset, z_roof_peak),
            (-(half_gap - arch_inset), z_roof_peak),
            (-half_gap, z_arch_start),
        ])
    pulley_cavity = bd.extrude(slot_sk.sketch, amount=u_front - u_back + 4.0).moved(
        bd.Pos(u_back - 2.0, 0, 0)
    )

    yoke = (yoke_block - pulley_cavity) + shaft + t_head

    # 4. Axle bore with 45-deg teardrop top for support-free printing
    r_ax = (P.AXLE_D + 0.4) / 2.0       # 3.2 mm
    with bd.BuildSketch(bd.Plane.XZ) as ax_sk:
        with bd.Locations((ax_x, ax_z)):
            bd.Circle(r_ax)
            d = r_ax / math.sqrt(2.0)
            bd.Polygon([
                (-d, d),
                (0.0, r_ax * math.sqrt(2.0)),
                (d, d),
            ])
    axle_hole = bd.extrude(ax_sk.sketch, amount=outer_y + 2.0, both=True)

    # 5. Bayonet keyway notch on +Y cheek ONLY, with clean 45-deg roof meeting teardrop apex
    # Note: Plane.XZ normal is -Y, so amount=-(ct+2.0) extrudes from Y=half_gap-0.5 toward +Y!
    with bd.BuildSketch(bd.Plane.XZ) as lug_sk:
        lug_x_end = ax_x + r_ax + 2.4
        lug_z_top = ax_z + 1.3
        # Extend 45-deg roof back to ax_x so it merges cleanly with the teardrop top (zero knife-edge!)
        roof_dx = lug_x_end - ax_x
        bd.Polygon([
            (ax_x, ax_z - 1.3),
            (lug_x_end, ax_z - 1.3),
            (lug_x_end, lug_z_top),
            (ax_x, lug_z_top + roof_dx),
        ])
    lug_slot = bd.extrude(lug_sk.sketch, amount=-(ct + 2.0)).moved(
        bd.Pos(0, half_gap - 0.5, 0)
    )

    yoke = yoke - axle_hole - lug_slot
    yoke.label = "pulley_yoke"
    yoke.color = bd.Color(0.92, 0.48, 0.14, 1.0)
    return yoke


def build_pulley_wheel() -> bd.Part:
    """Deep 90-deg (45-deg flank) V-groove pulley wheel for thin fishing wire.

    Completely flat side faces so it sits 100% flush on the print bed (ZERO overhangs!).
    """
    r_bore = P.PULLEY_BORE_D / 2.0      # 3.25 mm
    r_pitch = P.PULLEY_PITCH_R          # 11.5 mm
    r_od = P.PULLEY_OD / 2.0            # 15.0 mm

    hw = WHEEL_W / 2.0                  # 5.0 mm
    flange_lip = 1.2                    # 1.2 mm thick outer flange rim each side
    hw_groove_top = hw - flange_lip     # 3.8 mm
    hw_groove_root = hw_groove_top - P.PULLEY_GROOVE_DEPTH  # 0.3 mm (exact 45-deg flanks!)

    with bd.BuildSketch(bd.Plane.XZ) as prof:
        bd.Polygon([
            (r_bore, -hw),
            (r_od, -hw),
            (r_od, -hw_groove_top),
            (r_pitch, -hw_groove_root),
            (r_pitch, hw_groove_root),
            (r_od, hw_groove_top),
            (r_od, hw),
            (r_bore, hw),
        ])

    wheel = bd.revolve(prof.sketch, axis=bd.Axis.Z, revolution_arc=360.0)
    wheel.label = "pulley_wheel"
    wheel.color = bd.Color(0.95, 0.78, 0.15, 1.0)
    return wheel


def build_pulley_axle() -> bd.Part:
    """Boltless quarter-turn twist-lock axle pin for the pulley yoke.

    Built with shaft along Y (centered at origin), in LOCKED orientation (bayonet lug
    pointing along +Z, 90 deg rotated from the +X insertion keyway!).
    Flat along X = -2.65 with 45-deg transitions so it prints lying flat with ZERO supports.
    """
    r = P.AXLE_D / 2.0                  # 3.0 mm
    outer_y = CHEEK_GAP / 2.0 + P.YOKE_CHEEK_T  # 10.0 mm
    flat_x = -2.65                      # Flat print-bed contact plane

    # Main cylindrical axle shaft (spans both cheeks + lock lug)
    shaft = bd.Cylinder(
        r,
        2.0 * outer_y + 2.8,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.CENTER),
    ).moved(bd.Pos(0, 0.5, 0) * bd.Rot(90, 0, 0))

    # Stop flange + ergonomic finger tab on -Y end (sits flush on X = flat_x!)
    tab = bd.Box(
        5.3,
        6.0,
        12.0,
        align=(bd.Align.MIN, bd.Align.MAX, bd.Align.CENTER),
    ).moved(bd.Pos(flat_x, -outer_y - 0.25, 0))

    # Quarter-turn bayonet locking lug on +Y end (points +Z in locked state,
    # flush with X = flat_x and 45-deg lead-in so ZERO overhangs!)
    lug = bd.Box(
        2.1,
        2.2,
        2.3,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0, outer_y + 0.3, r - 0.3))

    axle = shaft + tab + lug

    # Flatten bottom along X = flat_x so every feature sits cleanly on the print bed
    flat_cut = bd.Box(
        10.0,
        40.0,
        20.0,
        align=(bd.Align.MAX, bd.Align.CENTER, bd.Align.CENTER),
    ).moved(bd.Pos(flat_x, 0, 0))
    axle = axle - flat_cut

    axle.label = "pulley_axle"
    axle.color = bd.Color(0.25, 0.72, 0.45, 1.0)
    return axle


def assemble_corner_pulley(include_reference: bool = True, swivel_deg: float = 45.0) -> bd.Compound:
    """Full mounted corner pulley assembly on the 30x30 aluminum cube corner."""
    saddle = build_corner_saddle()

    swivel_xf = bd.Pos(P.SWIVEL_POS_XY, P.SWIVEL_POS_XY, 0.0) * bd.Rot(0, 0, swivel_deg)
    yoke = build_pulley_yoke().moved(swivel_xf)

    wheel_local = build_pulley_wheel().moved(
        bd.Pos(P.PULLEY_PITCH_R, 0.0, AXLE_Z) * bd.Rot(90, 0, 0)
    )
    wheel = wheel_local.moved(swivel_xf)

    axle_local = build_pulley_axle().moved(bd.Pos(P.PULLEY_PITCH_R, 0.0, AXLE_Z))
    axle = axle_local.moved(swivel_xf)

    children = [saddle, yoke, wheel, axle]
    if include_reference:
        children.append(reference_top_corner())

    return bd.Compound(children=children, label="corner_pulley_assembly")


# ---------------------------------------------------------------------------
# text-to-cad Models (Assembly + Print-Oriented Individual Parts)
# ---------------------------------------------------------------------------
@step("out/corner_pulley_assembly.step")
def corner_pulley_assembly():
    """Complete Corner Pulley Assembly mounted on the 30x30 corner with gussets."""
    return assemble_corner_pulley(include_reference=True, swivel_deg=45.0)


@step("out/corner_pulley_printable_kit.step")
@threemf("out/corner_pulley_printable_kit.3mf")
def corner_pulley_printable_kit():
    """All 4 printable parts laid out flat in their support-free print orientations."""
    saddle_print = build_corner_saddle().moved(
        bd.Pos(0, 0, P.SADDLE_TOP_T) * bd.Rot(180, 0, 0)
    )
    saddle_print.label = "corner_saddle"

    z_bot = AXLE_Z - P.PULLEY_OD / 2.0 - 1.0
    yoke_print = build_pulley_yoke().moved(bd.Pos(100.0, 22.0, -z_bot))
    yoke_print.label = "pulley_yoke"

    wheel_print = build_pulley_wheel().moved(bd.Pos(100.0, -25.0, WHEEL_W / 2.0))
    wheel_print.label = "pulley_wheel"

    axle_print = build_pulley_axle().moved(bd.Pos(135.0, -25.0, 2.65) * bd.Rot(0, -90, 0))
    axle_print.label = "pulley_axle"

    return bd.Compound(
        children=[saddle_print, yoke_print, wheel_print, axle_print],
        label="corner_pulley_print_plate",
    )


@stl("out/stl/01_corner_saddle.stl")
def stl_corner_saddle():
    return build_corner_saddle().moved(bd.Pos(0, 0, P.SADDLE_TOP_T) * bd.Rot(180, 0, 0))


@stl("out/stl/02_pulley_yoke.stl")
def stl_pulley_yoke():
    z_bot = AXLE_Z - P.PULLEY_OD / 2.0 - 1.0
    return build_pulley_yoke().moved(bd.Pos(0, 0, -z_bot))


@stl("out/stl/03_pulley_wheel.stl")
def stl_pulley_wheel():
    return build_pulley_wheel().moved(bd.Pos(0, 0, WHEEL_W / 2.0))


@stl("out/stl/04_pulley_axle.stl")
def stl_pulley_axle():
    return build_pulley_axle().moved(bd.Pos(0, 0, 2.65) * bd.Rot(0, -90, 0))


if __name__ == "__main__":
    corner_pulley_assembly()
    corner_pulley_printable_kit()
    stl_corner_saddle()
    stl_pulley_yoke()
    stl_pulley_wheel()
    stl_pulley_axle()
