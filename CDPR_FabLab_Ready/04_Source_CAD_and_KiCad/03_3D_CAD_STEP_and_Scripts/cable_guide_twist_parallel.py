"""Zero-Support 3030 Quarter-Turn Twist-In Cable Guide Hooks (Loop Parallel to Beam, 4 Sizes).

Compared to the older flat-printed hook (where the loop lay in the same plane as the
T-slot locking ears, so twisting 90 deg to lock turned the loop perpendicular to the
beam), these hooks rotate the loop ring 90 deg relative to the 3030 Slot-8 twist-in
hammer-foot:

  - Drop in with the narrow 7.40 mm foot width across the 8.0 mm 3030 slot
    (long 14.40 mm ears parallel to the beam).
  - Twist 90 deg clockwise to LOCK: the 14.40 mm locking ears swing under both aluminum
    slot lips and hit positive 90-deg stop corners, leaving the loop ring DEAD PARALLEL
    to the 3030 beam!
  - Circular Ø7.50 mm neck turns smoothly inside the 8.0 mm slot without corner binding;
    self-wedging 40-deg collar + gentle locking ramp snugs cleanly against 1.9-2.4 mm
    3030 slot lips with zero rattle.
  - Smooth, rounded inner cable saddle + teardrop arch ceiling -> 0.00 mm^2 overhangs
    > 45 deg when printed upright on the flat T-foot (ZERO supports!).

Four sizes included (both individual STLs and a combined 4-size test kit plate):
  - S  :  6.0 mm bore (13.0 mm OD, 5.2 mm thick) — compact precision cable guide
  - M  :  9.0 mm bore (16.5 mm OD, 5.6 mm thick) — medium all-rounder
  - L  : 12.0 mm bore (20.0 mm OD, 6.0 mm thick) — generous easy-threading loop
  - XL : 16.0 mm bore (24.5 mm OD, 6.4 mm thick) — wide multi-cable / swivel loop

Export STLs + STEP:
    uv run --with build123d python cable_guide_twist_parallel.py
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import build123d as bd

# ---------------------------------------------------------------------------
# 3030 Slot-8 Quarter-Turn Twist-In Foot Geometry (mm, Print Frame: +Z UP)
#   X = locking ear axis (14.40 mm long -> PERPENDICULAR to beam once twisted 90 deg!)
#   Y = loop ring plane axis (PARALLEL to beam once twisted 90 deg!)
#   Z = vertical stem axis (Z = 0.000 mm = flat T-foot bottom on print bed)
# ---------------------------------------------------------------------------
FOOT_LEN_X = 14.40       # Locks 3.20 mm under BOTH lips of 8.0 mm 3030 slot!
FOOT_WID_Y = 7.40        # Drops cleanly into 8.0 mm slot mouth (0.60 mm clearance)
FOOT_H = 3.60            # Robust thickness inside 6.8 mm deep T-slot cavity
FOOT_R_TWIST = 4.00      # Rounded clockwise-leading diagonal corners (sweep dia ~14.7 mm < 16 mm)
FOOT_R_STOP = 0.80       # Crisp opposite diagonal stop corners (lock dead at 90 deg!)

NECK_D = 7.30            # Circular neck (< FOOT_WID_Y=7.40) rotates effortlessly inside 8.0 mm slot!
NECK_H = 2.05            # Straight vertical groove (plus 0.25 mm collar bevel -> 2.30 mm lip fit!)
Z_NECK_TOP = FOOT_H + NECK_H  # 5.65 mm

COLLAR_D = 11.40         # Outer seat flange resting flush on 3030 beam face
COLLAR_FLARE_H = 2.40    # dR = 1.95 mm over 2.40 mm -> 39.1 deg from vertical (ZERO overhang!)
Z_COLLAR_TOP = Z_NECK_TOP + COLLAR_FLARE_H  # 8.05 mm


@dataclass(frozen=True)
class HookSpec:
    code: str
    bore_d: float        # Nominal circular bottom cable-saddle diameter (mm)
    wall: float          # Radial wall thickness around loop (mm)
    ring_thick_x: float  # Thickness of loop perpendicular to its plane (mm)
    label_num: str


SPECS: tuple[HookSpec, ...] = (
    HookSpec("S_6mm",   bore_d=6.0,  wall=3.5, ring_thick_x=5.4, label_num="6"),
    HookSpec("M_9mm",   bore_d=9.0,  wall=3.8, ring_thick_x=5.8, label_num="9"),
    HookSpec("L_12mm",  bore_d=12.0, wall=4.0, ring_thick_x=6.2, label_num="12"),
    HookSpec("XL_16mm", bore_d=16.0, wall=4.3, ring_thick_x=6.6, label_num="16"),
)


def _rounded_rect_asym_xy(lx: float, wy: float, r_twist: float, r_stop: float) -> bd.Sketch:
    """2D XY-plane quarter-turn T-foot with asymmetric diagonal corner radii.

    Clockwise rotation (+X toward -Y): leading corners (+X,+Y) and (-X,-Y) get large
    r_twist so they glide inside the 16 mm T-slot cavity; trailing corners (-X,+Y)
    and (+X,-Y) stay crisp (r_stop) to form a positive 90-deg rotational stop!
    """
    hx, hy = lx / 2.0, wy / 2.0

    def arc_pts(cx: float, cy: float, r: float, a0_deg: float, a1_deg: float, n: int = 8):
        return [
            (
                cx + r * math.cos(math.radians(a0_deg + (a1_deg - a0_deg) * i / n)),
                cy + r * math.sin(math.radians(a0_deg + (a1_deg - a0_deg) * i / n)),
            )
            for i in range(n + 1)
        ]

    pts = []
    # Top-right (+hx, +hy): twist corner (0 -> 90 deg)
    pts += arc_pts(hx - r_twist, hy - r_twist, r_twist, 0, 90)
    # Top-left (-hx, +hy): stop corner (90 -> 180 deg)
    pts += arc_pts(-hx + r_stop, hy - r_stop, r_stop, 90, 180)
    # Bottom-left (-hx, -hy): twist corner (180 -> 270 deg)
    pts += arc_pts(-hx + r_twist, -hy + r_twist, r_twist, 180, 270)
    # Bottom-right (+hx, -hy): stop corner (270 -> 360 deg)
    pts += arc_pts(hx - r_stop, -hy + r_stop, r_stop, 270, 360)

    with bd.BuildSketch(bd.Plane.XY) as sk:
        bd.Polygon(pts)
    return sk.sketch


def _teardrop_bore_yz(cy: float, cz: float, r: float, peak_angle_deg: float = 43.0) -> list[tuple[float, float]]:
    """Return 2D (Y, Z) polygon for a smooth circular-bottom, teardrop-top bore.

    Bottom and sides are a true smooth circle (radius r) for low-friction cable gliding;
    top tangent transitions smoothly at peak_angle_deg (< 45 deg from vertical!) so it
    prints with 0.00 mm^2 overhangs and zero bridging!
    """
    phi = math.radians(peak_angle_deg)
    a_start = math.pi - phi
    a_end = 2.0 * math.pi + phi
    n_arc = 40
    pts = []
    for i in range(n_arc + 1):
        a = a_start + (a_end - a_start) * i / n_arc
        pts.append((cy + r * math.cos(a), cz + r * math.sin(a)))

    # Apex where the two 43-deg tangent lines meet cleanly (zero horizontal ceiling -> 0 overhang!)
    z_apex = cz + r / math.sin(phi)
    pts.append((cy, z_apex))
    return pts


def _outer_ring_yz(
    r_out: float,
    cz: float,
    collar_half_y: float,
    z_base: float,
    flare_angle_deg: float = 37.0,
    top_angle_deg: float = 43.0,
) -> list[tuple[float, float]]:
    """Return 2D (Y, Z) polygon for the outer loop ring in Plane.YZ.

    Lower transition merges at <= flare_angle_deg from vertical straight down to the
    collar width (+/- collar_half_y) at z_base -> 0.00 mm^2 overhangs.
    Upper arch follows a uniform-wall teardrop profile (top_angle_deg) with a smoothly
    rounded outer crown so the top wall thickness matches the side walls on ALL sizes!
    """
    phi_lo = math.radians(flare_angle_deg)
    phi_hi = math.radians(top_angle_deg)

    yt_r = r_out * math.cos(phi_lo)
    zt_r = cz - r_out * math.sin(phi_lo)
    z_join = zt_r - max(0.0, (yt_r - collar_half_y)) / math.tan(phi_lo)
    z_base_eff = min(z_base, z_join)

    # Rounded crown of radius r_cap smoothly tangent to the two upper top_angle_deg walls
    r_cap = 2.4
    z_apex = cz + r_out / math.sin(phi_hi)
    cz_cap = z_apex - r_cap / math.sin(phi_hi)

    pts = [(-collar_half_y, z_base_eff), (+collar_half_y, z_base_eff)]
    if z_join > z_base_eff + 0.05:
        pts.append((+collar_half_y, z_join))

    # Right side arc: from -phi_lo up to +phi_hi
    n_side = 18
    for i in range(n_side + 1):
        a = -phi_lo + (phi_hi - (-phi_lo)) * i / n_side
        pts.append((r_out * math.cos(a), cz + r_out * math.sin(a)))

    # Smooth rounded crown arc: from +phi_hi to (pi - phi_hi)
    n_cap = 16
    for i in range(n_cap + 1):
        a = phi_hi + (math.pi - 2.0 * phi_hi) * i / n_cap
        pts.append((r_cap * math.cos(a), cz_cap + r_cap * math.sin(a)))

    # Left side arc: from (pi - phi_hi) down to (pi + phi_lo)
    for i in range(n_side + 1):
        a = (math.pi - phi_hi) + ((math.pi + phi_lo) - (math.pi - phi_hi)) * i / n_side
        pts.append((r_out * math.cos(a), cz + r_out * math.sin(a)))

    if z_join > z_base_eff + 0.05:
        pts.append((-collar_half_y, z_join))
    return pts


def build_single_hook(spec: HookSpec) -> bd.Part:
    """Build ONE zero-support quarter-turn 3030 parallel-loop cable guide hook."""
    # 1. Quarter-turn asymmetric T-slot locking foot (Z = 0 .. FOOT_H, long axis along X!)
    foot_sk = _rounded_rect_asym_xy(FOOT_LEN_X, FOOT_WID_Y, FOOT_R_TWIST, FOOT_R_STOP)
    foot = bd.extrude(foot_sk, amount=FOOT_H)

    # 2. Circular Ø7.50 mm neck (rotates smoothly inside 8.0 mm 3030 slot!)
    neck = bd.Cylinder(
        NECK_D / 2.0,
        NECK_H + 0.5,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, FOOT_H - 0.3))

    # 3. Self-wedging 39-deg conical collar transition from neck up to beam-seat flange
    collar_cone = bd.Cone(
        bottom_radius=NECK_D / 2.0,
        top_radius=COLLAR_D / 2.0,
        height=COLLAR_FLARE_H,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, Z_NECK_TOP))

    collar_pad_h = 1.6
    collar_pad = bd.Cylinder(
        COLLAR_D / 2.0,
        collar_pad_h,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0.0, 0.0, Z_COLLAR_TOP))

    # 4. Loop ring in Plane.YZ (PERPENDICULAR to X locking ears -> PARALLEL to beam when locked!)
    r_bore = spec.bore_d / 2.0
    r_out = r_bore + spec.wall
    # Place bore center high enough so outer 37-deg lower tangent cleanly meets collar top
    phi = math.radians(37.0)
    t_half = spec.ring_thick_x / 2.0
    # Ensure all 4 bottom corners of the ring base sit strictly inside the Ø11.4 mm collar pad (0 overhang!)
    max_y_in_collar = math.sqrt(max(1.0, (COLLAR_D / 2.0) ** 2 - t_half ** 2)) - 0.15
    collar_half_y = min(max_y_in_collar, r_out * math.cos(phi) - 0.1)
    min_cz_for_flare = (
        Z_COLLAR_TOP
        + collar_pad_h * 0.5
        + r_out * math.sin(phi)
        + max(0.0, r_out * math.cos(phi) - collar_half_y) / math.tan(phi)
    )
    min_cz_for_bore = Z_COLLAR_TOP + collar_pad_h + r_bore + 0.8
    cz = max(min_cz_for_flare, min_cz_for_bore)

    outer_pts = _outer_ring_yz(r_out, cz, collar_half_y, Z_COLLAR_TOP + 0.2, flare_angle_deg=37.0, top_angle_deg=43.0)
    bore_pts = _teardrop_bore_yz(0.0, cz, r_bore, peak_angle_deg=43.0)

    # Build smooth chamfered inner bore by lofting 3 YZ profiles across X:
    #   outer-left (-t/2) -> inner-left (-t/2 + ch) -> inner-right (+t/2 - ch) -> outer-right (+t/2)
    #   gives a silky-smooth 35-deg flared cable-gliding funnel on BOTH sides of the ring
    #   with ZERO overhangs > 40 deg!
    bore_flare = 0.85   # Funnel flare radius expansion on each side face for smooth cable entry!
    bore_ch_x = 1.10

    with bd.BuildSketch(bd.Plane.YZ) as out_sk:
        bd.Polygon(outer_pts)
    ring_body = bd.extrude(out_sk.sketch, amount=spec.ring_thick_x).moved(bd.Pos(-t_half, 0.0, 0.0))

    # Central straight bore cutout
    with bd.BuildSketch(bd.Plane.YZ) as bore_sk:
        bd.Polygon(bore_pts)
    bore_cut = bd.extrude(bore_sk.sketch, amount=spec.ring_thick_x + 2.0).moved(bd.Pos(-t_half - 1.0, 0.0, 0.0))

    # Smooth flared entry funnels on both +/-X faces of the bore (eliminates sharp inner edge!)
    bore_wide_pts = _teardrop_bore_yz(0.0, cz, r_bore + bore_flare, peak_angle_deg=43.0)

    def _funnel_cut(x_inner: float, x_outer: float) -> bd.Part:
        p_in = bd.Plane.YZ.offset(x_inner)
        p_out = bd.Plane.YZ.offset(x_outer)
        with bd.BuildSketch(p_in) as s1:
            bd.Polygon(bore_pts)
        with bd.BuildSketch(p_out) as s2:
            bd.Polygon(bore_wide_pts)
        return bd.loft([s1.sketch.faces()[0], s2.sketch.faces()[0]])

    funnel_pos = _funnel_cut(t_half - bore_ch_x, t_half + 0.15)
    funnel_neg = _funnel_cut(-(t_half - bore_ch_x), -(t_half + 0.15))

    ring = ring_body - bore_cut - funnel_pos - funnel_neg

    # Gentle outer bevel on the top/sides of the collar pad so there's zero sharp step into ring
    part = (foot + neck + collar_cone + collar_pad + ring).clean()

    # 5. Recessed size number ("6", "9", "12", "16") cleanly debossed 0.45 mm into the flat
    #    bottom of the T-foot (Z = 0.0 .. 0.45 mm) -> readable before installing & ZERO overhang!
    with bd.BuildSketch(bd.Plane.XY) as txt_sk:
        bd.Text(spec.label_num, font_size=4.6, font_style=bd.FontStyle.BOLD)
    # Mirror horizontally so text reads right-side-up when viewing the flat bottom (Z=0)
    txt_cut = bd.mirror(bd.extrude(txt_sk.sketch, amount=0.45), bd.Plane.YZ)
    part = (part - txt_cut).clean()

    assert len(part.solids()) == 1, f"{spec.code} expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, f"{spec.code} geometry invalid"
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4, f"{spec.code} Z_min={bb.min.Z}"
    # Confirm closed solid top wall thickness >= 2.2 mm above the widest flared bore apex!
    z_bore_wide_top = max(z for _, z in bore_wide_pts)
    assert (bb.max.Z - z_bore_wide_top) >= 2.2, (
        f"{spec.code} top wall too thin: outer={bb.max.Z:.2f}, bore_top={z_bore_wide_top:.2f}"
    )
    # Confirm X foot span and Y ring span match 90-deg perpendicular layout!
    assert abs(bb.size.X - FOOT_LEN_X) < 0.05
    assert abs(bb.size.Y - (2.0 * r_out)) < 0.2

    part.label = f"cable_guide_twist_parallel_{spec.code}"
    return part


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    parts: list[bd.Part] = []
    kit_children: list[bd.Part] = []
    x_cursor = 0.0

    for spec in SPECS:
        p = build_single_hook(spec)
        parts.append(p)
        stl_single = print_dir / f"cable_guide_twist_parallel_{spec.code}.stl"
        bd.export_stl(p, str(stl_single), tolerance=0.02, angular_tolerance=0.1)

        bb = p.bounding_box()
        if kit_children:
            x_cursor += bb.size.X / 2.0 + 7.0
        placed = p.moved(bd.Pos(x_cursor, 0.0, 0.0))
        placed.label = p.label
        kit_children.append(placed)
        x_cursor += bb.size.X / 2.0

        print(
            f"  [{spec.code:7s}] bore={spec.bore_d:4.1f} mm | "
            f"dims={bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.1f} mm | "
            f"vol={p.volume / 1000.0:.2f} cm^3 (~{p.volume / 1000.0 * 1.27:.1f} g) -> {stl_single.name}"
        )

    # Center kit plate around X = 0
    kit = bd.Compound(children=kit_children, label="cable_guide_twist_parallel_4sizes_kit")
    kbb = kit.bounding_box()
    kit = kit.moved(bd.Pos(-(kbb.min.X + kbb.max.X) / 2.0, 0.0, 0.0))

    stl_kit = print_dir / "cable_guide_twist_parallel_4sizes_kit.stl"
    step_kit = script_dir / "cable_guide_twist_parallel_4sizes.step"
    bd.export_stl(kit, str(stl_kit), tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(kit, str(step_kit))

    total_vol = sum(p.volume for p in parts) / 1000.0
    print(
        f"EXPORTED 4-size kit: {kbb.size.X:.1f} x {kbb.size.Y:.1f} x {kbb.size.Z:.1f} mm | "
        f"total={total_vol:.2f} cm^3 (~{total_vol * 1.27:.1f} g PETG @100%)\n"
        f"  Kit STL : {stl_kit} ({stl_kit.stat().st_size:,} bytes)\n"
        f"  STEP    : {step_kit} ({step_kit.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
