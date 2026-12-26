"""Zero-Support Low-Profile 3030 Quarter-Turn Cable Guide Hooks — 5 Snug-Fit Variants.

Compact, low-lever-arm 3030 Slot-8 twist-in cable guide hooks where twisting 90 deg
clockwise locks the wide T-slot ears perpendicularly under the aluminum lips while the
loop ring stays DEAD PARALLEL to the beam.

Instead of changing the loop size, ALL 5 variants share the exact same compact,
low-profile 5.5 mm bore loop sitting close to the 3030 rail face (~4.5 mm cable center
height above the beam -> minimal lever arm!), and vary ONLY the 3030 T-slot lip
clamping gap (`1.6`, `1.9`, `2.1`, `2.4`, `2.6 mm`) so you can test which gives the
firmest, zero-rattle twist-lock on your exact extrusion:

  - F16 (stamp "16") : 1.60 mm lip gap — extra tight (thin-lip 3030 / high preload)
  - F19 (stamp "19") : 1.90 mm lip gap — tight (standard ~2.0 mm 3030 lip)
  - F21 (stamp "21") : 2.10 mm lip gap — medium-snug (~2.1-2.3 mm lip)
  - F24 (stamp "24") : 2.40 mm lip gap — medium-easy (~2.3-2.5 mm lip)
  - F26 (stamp "26") : 2.60 mm lip gap — easy / thick-wall (~2.5-2.8 mm lip)

Additional anti-wiggle locking features built into every variant:
  - Asymmetric diagonal T-foot (R=4.0 mm smooth clockwise twist corners + crisp R=0.8 mm
    90-deg stop corners) stops dead at 90 deg so the loop auto-aligns parallel to the beam.
  - Slightly ovalized anti-spin neck (7.40 mm drop-in x 7.80 mm locked) gently indexes
    against the 8.0 mm slot walls once twisted 90 deg so vibration cannot unwind it.
  - Self-wedging 39-deg collar snugs right into the 8.0 mm slot mouth with ZERO overhangs.
  - Smooth flared 5.5 mm cable-gliding funnel bore + closed teardrop crown (0.00 mm^2
    overhangs > 46 deg, prints upright on flat T-foot with ZERO supports!).

Export STLs (5-fit test kit + 5 individual STLs) + STEP:
    uv run --with build123d python cable_guide_twist_parallel.py
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import build123d as bd

# ---------------------------------------------------------------------------
# 3030 Slot-8 Quarter-Turn Twist-In Foot Geometry (mm, Print Frame: +Z UP)
#   X = locking ear axis (14.60 mm long -> PERPENDICULAR to beam once twisted 90 deg!)
#   Y = loop ring plane axis (PARALLEL to beam once twisted 90 deg!)
#   Z = vertical stem axis (Z = 0.000 mm = flat T-foot bottom on print bed)
# ---------------------------------------------------------------------------
FOOT_LEN_X = 14.60       # Strong 3.30 mm engagement under BOTH lips of 8.0 mm 3030 slot
FOOT_WID_Y = 7.45        # Drops cleanly through 8.0 mm slot mouth
FOOT_H = 3.60            # Robust foot thickness inside T-slot cavity
FOOT_R_TWIST = 4.00      # Rounded clockwise-leading diagonal corners (sweep dia ~14.8 mm < 16 mm)
FOOT_R_STOP = 0.80       # Crisp opposite diagonal stop corners (hard stop at exact 90 deg!)

# Oval anti-spin neck: 7.35 mm across Y (inside FOOT_WID_Y=7.45 -> 0 overhang!) x 7.80 mm
# along X (gently snugs inside the 8.0 mm slot once rotated 90 deg to resist unwinding!)
NECK_RX = 7.80 / 2.0     # 3.90 mm (locked across the 8.0 mm slot mouth!)
NECK_RY = 7.35 / 2.0     # 3.675 mm (drops cleanly + strictly inside FOOT_WID_Y=7.45!)

COLLAR_RX = 5.80         # 11.60 mm seat flange width across slot (rests firmly on beam!)
COLLAR_RY = 5.40         # 10.80 mm seat flange length along beam
COLLAR_FLARE_H = 2.20    # Max radial flare (5.80-3.90=1.90) over 2.20 -> 40.8 deg (ZERO overhang!)

# Compact, low-lever-arm cable loop (IDENTICAL across all 5 snug-fit variants!)
BORE_D = 5.50            # Compact low-play cable bore
RING_WALL = 3.00         # Sturdy 3.0 mm wall -> 11.5 mm OD
RING_THICK_X = 5.40      # Compact ring thickness
BORE_FLARE = 0.70        # Smooth entry funnel on both faces
BORE_CH_X = 1.00


@dataclass(frozen=True)
class FitSpec:
    code: str
    lip_gap: float       # Effective clamping gap at R=4.0 mm (8.0 mm slot mouth edge) in mm
    stamp: str           # Debossed number on flat T-foot bottom (tenths of mm, e.g. "19" = 1.9 mm)


FIT_SPECS: tuple[FitSpec, ...] = (
    FitSpec("fit_1.6mm", lip_gap=1.60, stamp="16"),
    FitSpec("fit_1.9mm", lip_gap=1.90, stamp="19"),
    FitSpec("fit_2.1mm", lip_gap=2.10, stamp="21"),
    FitSpec("fit_2.4mm", lip_gap=2.40, stamp="24"),
    FitSpec("fit_2.6mm", lip_gap=2.60, stamp="26"),
)


def _rounded_rect_asym_xy(lx: float, wy: float, r_twist: float, r_stop: float) -> bd.Sketch:
    """2D XY-plane quarter-turn T-foot with asymmetric diagonal corner radii."""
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
    pts += arc_pts(hx - r_twist, hy - r_twist, r_twist, 0, 90)
    pts += arc_pts(-hx + r_stop, hy - r_stop, r_stop, 90, 180)
    pts += arc_pts(-hx + r_twist, -hy + r_twist, r_twist, 180, 270)
    pts += arc_pts(hx - r_stop, -hy + r_stop, r_stop, 270, 360)

    with bd.BuildSketch(bd.Plane.XY) as sk:
        bd.Polygon(pts)
    return sk.sketch


def _teardrop_bore_yz(cy: float, cz: float, r: float, peak_angle_deg: float = 43.0) -> list[tuple[float, float]]:
    """Smooth circular-bottom cable saddle + crisp 43-deg teardrop ceiling (0 overhangs!)."""
    phi = math.radians(peak_angle_deg)
    a_start = math.pi - phi
    a_end = 2.0 * math.pi + phi
    n_arc = 36
    pts = [
        (cy + r * math.cos(a_start + (a_end - a_start) * i / n_arc),
         cz + r * math.sin(a_start + (a_end - a_start) * i / n_arc))
        for i in range(n_arc + 1)
    ]
    pts.append((cy, cz + r / math.sin(phi)))
    return pts


def _outer_ring_yz(
    r_out: float,
    cz: float,
    collar_half_y: float,
    z_base: float,
    flare_angle_deg: float = 37.0,
    top_angle_deg: float = 43.0,
) -> list[tuple[float, float]]:
    """Compact low-profile teardrop outer ring cleanly meeting collar width (+/- collar_half_y)."""
    phi_lo = math.radians(flare_angle_deg)
    phi_hi = math.radians(top_angle_deg)

    yt_r = r_out * math.cos(phi_lo)
    zt_r = cz - r_out * math.sin(phi_lo)
    z_join = zt_r - max(0.0, (yt_r - collar_half_y)) / math.tan(phi_lo)
    z_base_eff = min(z_base, z_join)

    r_cap = 2.1
    z_apex = cz + r_out / math.sin(phi_hi)
    cz_cap = z_apex - r_cap / math.sin(phi_hi)

    pts = [(-collar_half_y, z_base_eff), (+collar_half_y, z_base_eff)]
    if z_join > z_base_eff + 0.05:
        pts.append((+collar_half_y, z_join))

    n_side = 16
    for i in range(n_side + 1):
        a = -phi_lo + (phi_hi + phi_lo) * i / n_side
        pts.append((r_out * math.cos(a), cz + r_out * math.sin(a)))

    n_cap = 14
    for i in range(n_cap + 1):
        a = phi_hi + (math.pi - 2.0 * phi_hi) * i / n_cap
        pts.append((r_cap * math.cos(a), cz_cap + r_cap * math.sin(a)))

    for i in range(n_side + 1):
        a = (math.pi - phi_hi) + (phi_lo + phi_hi) * i / n_side
        pts.append((r_out * math.cos(a), cz + r_out * math.sin(a)))

    if z_join > z_base_eff + 0.05:
        pts.append((-collar_half_y, z_join))
    return pts


def build_fit_hook(spec: FitSpec) -> bd.Part:
    """Build ONE compact low-profile 3030 parallel-loop hook with exact lip clamping gap."""
    # 1. Quarter-turn asymmetric T-slot locking foot (Z = 0 .. FOOT_H, long ears along X)
    foot = bd.extrude(_rounded_rect_asym_xy(FOOT_LEN_X, FOOT_WID_Y, FOOT_R_TWIST, FOOT_R_STOP), amount=FOOT_H)

    # 2. Oval anti-spin neck:
    #    At the 8.0 mm slot mouth edge (R_x = 4.00 mm), the collar flare reaches R_x = 4.00
    #    at dz_cone = (4.00 - NECK_RX) / (COLLAR_RX - NECK_RX) * COLLAR_FLARE_H.
    #    Setting straight neck height = spec.lip_gap - dz_cone guarantees the exact
    #    clamping lip gap at the 8.0 mm slot edge!
    dz_to_slot_edge = ((4.00 - NECK_RX) / (COLLAR_RX - NECK_RX)) * COLLAR_FLARE_H
    neck_h = max(1.10, spec.lip_gap - dz_to_slot_edge)
    z_neck_top = FOOT_H + neck_h
    z_collar_top = z_neck_top + COLLAR_FLARE_H

    with bd.BuildSketch(bd.Plane.XY.offset(FOOT_H - 0.3)) as nk_sk:
        bd.Ellipse(NECK_RX, NECK_RY)
    neck = bd.extrude(nk_sk.sketch, amount=neck_h + 0.3)

    # 3. Self-wedging 40-deg elliptical collar flare (neck -> rail-seating flange, 0 overhangs!)
    with bd.BuildSketch(bd.Plane.XY.offset(z_neck_top)) as c_bot:
        bd.Ellipse(NECK_RX, NECK_RY)
    with bd.BuildSketch(bd.Plane.XY.offset(z_collar_top)) as c_top:
        bd.Ellipse(COLLAR_RX, COLLAR_RY)
    collar_flare = bd.loft([c_bot.sketch.faces()[0], c_top.sketch.faces()[0]])

    # Short 0.8 mm collar land (keeps loop ultra-low for minimal lever arm!)
    collar_land_h = 0.80
    with bd.BuildSketch(bd.Plane.XY.offset(z_collar_top)) as cl_sk:
        bd.Ellipse(COLLAR_RX, COLLAR_RY)
    collar_land = bd.extrude(cl_sk.sketch, amount=collar_land_h)

    # 4. Compact low-profile loop ring in Plane.YZ (PARALLEL to beam once twisted 90 deg!)
    r_bore = BORE_D / 2.0
    r_out = r_bore + RING_WALL
    t_half = RING_THICK_X / 2.0
    phi = math.radians(37.0)

    # Keep all 4 base corners of the ring strictly inside the elliptical collar land -> 0 overhang!
    max_y_in_collar = COLLAR_RY * math.sqrt(max(0.05, 1.0 - (t_half / COLLAR_RX) ** 2)) - 0.12
    collar_half_y = min(max_y_in_collar, r_out * math.cos(phi) - 0.08)

    # Position bore center as LOW as geometrically possible (minimum lever arm!)
    min_cz_flare = (
        z_collar_top
        + collar_land_h * 0.4
        + r_out * math.sin(phi)
        + max(0.0, r_out * math.cos(phi) - collar_half_y) / math.tan(phi)
    )
    min_cz_bore = z_collar_top + collar_land_h + r_bore + 0.35
    cz = max(min_cz_flare, min_cz_bore)

    outer_pts = _outer_ring_yz(r_out, cz, collar_half_y, z_collar_top + 0.15, flare_angle_deg=37.0, top_angle_deg=43.0)
    bore_pts = _teardrop_bore_yz(0.0, cz, r_bore, peak_angle_deg=43.0)
    bore_wide_pts = _teardrop_bore_yz(0.0, cz, r_bore + BORE_FLARE, peak_angle_deg=43.0)

    with bd.BuildSketch(bd.Plane.YZ) as out_sk:
        bd.Polygon(outer_pts)
    ring_body = bd.extrude(out_sk.sketch, amount=RING_THICK_X).moved(bd.Pos(-t_half, 0.0, 0.0))

    with bd.BuildSketch(bd.Plane.YZ) as bore_sk:
        bd.Polygon(bore_pts)
    bore_cut = bd.extrude(bore_sk.sketch, amount=RING_THICK_X + 2.0).moved(bd.Pos(-t_half - 1.0, 0.0, 0.0))

    def _funnel_cut(x_in: float, x_out: float) -> bd.Part:
        with bd.BuildSketch(bd.Plane.YZ.offset(x_in)) as s1:
            bd.Polygon(bore_pts)
        with bd.BuildSketch(bd.Plane.YZ.offset(x_out)) as s2:
            bd.Polygon(bore_wide_pts)
        return bd.loft([s1.sketch.faces()[0], s2.sketch.faces()[0]])

    ring = ring_body - bore_cut - _funnel_cut(t_half - BORE_CH_X, t_half + 0.15) - _funnel_cut(-(t_half - BORE_CH_X), -(t_half + 0.15))

    part = (foot + neck + collar_flare + collar_land + ring).clean()

    # 5. Debossed fit code ("16", "19", "21", "24", "26") on flat T-foot bottom (Z = 0..0.45 mm)
    with bd.BuildSketch(bd.Plane.XY) as txt_sk:
        bd.Text(spec.stamp, font_size=4.5, font_style=bd.FontStyle.BOLD)
    txt_cut = bd.mirror(bd.extrude(txt_sk.sketch, amount=0.45), bd.Plane.YZ)
    part = (part - txt_cut).clean()

    assert len(part.solids()) == 1, f"{spec.code} expected 1 solid, got {len(part.solids())}"
    assert part.is_valid, f"{spec.code} geometry invalid"
    bb = part.bounding_box()
    assert abs(bb.min.Z - 0.0) < 1e-4
    z_bore_top = max(z for _, z in bore_wide_pts)
    assert (bb.max.Z - z_bore_top) >= 2.0, f"{spec.code} top wall thin: {bb.max.Z - z_bore_top:.2f}"

    part.label = f"cable_guide_twist_parallel_{spec.code}"
    return part


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    repo_root = script_dir.parents[2]
    print_dir = repo_root / "CDPR_FabLab_Ready" / "01_3D_Print_Motor_Cradles_and_Spool"
    print_dir.mkdir(parents=True, exist_ok=True)

    kit_children: list[bd.Part] = []
    parts: list[bd.Part] = []
    x_cursor = 0.0

    for spec in FIT_SPECS:
        p = build_fit_hook(spec)
        parts.append(p)
        stl_single = print_dir / f"cable_guide_twist_parallel_{spec.code}.stl"
        bd.export_stl(p, str(stl_single), tolerance=0.02, angular_tolerance=0.1)

        bb = p.bounding_box()
        if kit_children:
            x_cursor += bb.size.X / 2.0 + 6.0
        placed = p.moved(bd.Pos(x_cursor, 0.0, 0.0))
        placed.label = p.label
        kit_children.append(placed)
        x_cursor += bb.size.X / 2.0

        h_above_rail = bb.max.Z - (FOOT_H + spec.lip_gap)
        print(
            f"  [{spec.code:9s} | stamp={spec.stamp}] lip_gap={spec.lip_gap:.2f} mm | "
            f"stick-out={h_above_rail:.1f} mm above rail | "
            f"dims={bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.1f} mm | "
            f"vol={p.volume / 1000.0:.2f} cm^3 (~{p.volume / 1000.0 * 1.27:.1f} g)"
        )

    kit = bd.Compound(children=kit_children, label="cable_guide_twist_parallel_5fits_kit")
    kbb = kit.bounding_box()
    kit = kit.moved(bd.Pos(-(kbb.min.X + kbb.max.X) / 2.0, 0.0, 0.0))

    stl_kit = print_dir / "cable_guide_twist_parallel_5fits_kit.stl"
    step_kit = script_dir / "cable_guide_twist_parallel_5fits.step"
    bd.export_stl(kit, str(stl_kit), tolerance=0.02, angular_tolerance=0.1)
    bd.export_step(kit, str(step_kit))

    total_vol = sum(p.volume for p in parts) / 1000.0
    print(
        f"EXPORTED 5-fit test kit: {kbb.size.X:.1f} x {kbb.size.Y:.1f} x {kbb.size.Z:.1f} mm | "
        f"total={total_vol:.2f} cm^3 (~{total_vol * 1.27:.1f} g PETG @100%)\n"
        f"  Kit STL : {stl_kit} ({stl_kit.stat().st_size:,} bytes)\n"
        f"  STEP    : {step_kit} ({step_kit.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
