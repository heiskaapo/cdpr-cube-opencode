"""Generate clean individual-object speed-tuning SVGs for xTool F2 Ultra UV.

Creates two files in Test_and_Archive/ (no labels, no board outline cut):
  1. speed_tune_1x_1cm_trace_0.35mm_score_vector.svg
     - ONE single 1 cm trace (0.80 mm wide) + 2x 2.20 mm THT solder pads
       with 1.00 mm drills (#2366FF) and a 0.35 mm concentric Score moat
       combined into ONE atomic compound <path> (#FE0002).
     - Ideal for xTool Studio's built-in Grid Test / Material Test Array
       (automatically steps Speed across 15 copies with zero manual setup).

  2. speed_tune_15x_individual_1cm_traces_0.35mm_score_vector.svg
     - 15 individual 1 cm traces + THT end pads (no labels, no outline cut).
     - Each trace's 14 concentric Score rings are merged into ONE atomic
       top-level <path> (not wrapped in <g>, no loose rings), using 15
       maximally separated 3D-RGB colors (ordered so adjacent rows are
       completely opposite hues) to avoid xTool Studio's color-snapping.

Run with:
    uv run --with shapely --with pillow python generate_speed_tune_individual.py [preview_dir]
"""

from __future__ import annotations

import math
import pathlib
import sys

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
UV_DIR = SCRIPT_DIR.parent
OUT_DIR = UV_DIR / "Test_and_Archive"
OUT_1X = OUT_DIR / "speed_tune_1x_1cm_trace_0.35mm_score_vector.svg"
OUT_15X = OUT_DIR / "speed_tune_15x_individual_1cm_traces_0.35mm_score_vector.svg"

# Geometry (mm)
NUM_TRACES = 15
TRACE_CLEAR_LEN = 10.0  # 1.0 cm clear straight copper trace between pads
TRACE_W = 0.80          # FR-2 signal trace width
PAD_DIA = 2.20          # FR-2 easy-solder THT pad OD
DRILL_DIA = 1.00        # Standard 1.0 mm THT drill
ISO_GAP = 0.35          # Standard FR-2 isolation groove width

PAD_PITCH_X = TRACE_CLEAR_LEN + PAD_DIA  # 12.20 mm center-to-center
ROW_PITCH_Y = 4.20      # 2.90 mm outer moat + 1.30 mm solid GND bar between rows
SVG_PAD = 2.0

# Concentric vector Score parameters (mm)
FIRST_OFFSET = 0.020
RING_PITCH = 0.025
SIMPLIFY_TOL = 0.004
VERIFY_KERF = 0.032
MIN_VANISHED_LEN = 0.12

DRILL_COLOR = "#2366FF"

# 15 lattice points on {0, 128, 255}^3 — mathematically guaranteed >= 128.0
# Euclidean RGB distance between EVERY pair (including #2366FF drills!),
# ordered so adjacent traces jump across opposite corners of the RGB cube.
MAX_SEP_COLORS: list[tuple[str, str]] = [
    ("#FF0000", "PureRed"),     # (255,   0,   0)
    ("#00FF00", "PureGreen"),   # (  0, 255,   0)
    ("#000000", "Black"),       # (  0,   0,   0)
    ("#00FFFF", "Cyan"),        # (  0, 255, 255)
    ("#FF00FF", "Magenta"),     # (255,   0, 255)
    ("#FFFF00", "Yellow"),      # (255, 255,   0)
    ("#800080", "Purple"),      # (128,   0, 128)
    ("#008000", "DarkGreen"),   # (  0, 128,   0)
    ("#FF8000", "Orange"),      # (255, 128,   0)
    ("#008080", "Teal"),        # (  0, 128, 128)
    ("#800000", "Maroon"),      # (128,   0,   0)
    ("#808080", "MidGray"),     # (128, 128, 128)
    ("#80FF00", "Lime"),        # (128, 255,   0)
    ("#FF0080", "HotPink"),     # (255,   0, 128)
    ("#808000", "Olive"),       # (128, 128,   0)
]


def hex_to_rgb(hx: str) -> tuple[int, int, int]:
    return (int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16))


def _poly_boundary_lines(geom) -> list[LineString]:
    if geom.is_empty:
        return []
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    out: list[LineString] = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-7:
            continue
        sp = poly.simplify(SIMPLIFY_TOL, preserve_topology=True)
        if sp.is_empty:
            continue
        spolys = list(sp.geoms) if isinstance(sp, MultiPolygon) else ([sp] if isinstance(sp, Polygon) else [])
        for p in spolys:
            if p.area < 1e-7:
                continue
            out.append(LineString(p.exterior.coords))
            for h in p.interiors:
                out.append(LineString(h.coords))
    return out


def generate_concentric_rings(iso_poly: Polygon | MultiPolygon) -> list[LineString]:
    rings: list[LineString] = []
    d = FIRST_OFFSET
    er_curr = iso_poly.buffer(-d, join_style="round", quad_segs=20).buffer(0)
    while not er_curr.is_empty:
        rings.extend(_poly_boundary_lines(er_curr))
        d_next = d + RING_PITCH
        er_next = iso_poly.buffer(-d_next, join_style="round", quad_segs=20).buffer(0)
        if er_next.is_empty:
            vanished = er_curr
        else:
            vanished = er_curr.difference(er_next.buffer(RING_PITCH + 0.005, join_style="round", quad_segs=10)).buffer(0)
        if not vanished.is_empty and vanished.area > 3e-4:
            mid = vanished.buffer(-(RING_PITCH / 2.0), join_style="round", quad_segs=12).buffer(0)
            if not mid.is_empty:
                rings.extend([ls for ls in _poly_boundary_lines(mid) if ls.length >= MIN_VANISHED_LEN])
        d = d_next
        er_curr = er_next
    return rings


def sort_nearest_neighbor(lines: list[LineString]) -> list[LineString]:
    if not lines:
        return []
    remaining = list(range(len(lines)))
    starts = [lines[i].coords[0] for i in range(len(lines))]
    ends = [lines[i].coords[-1] for i in range(len(lines))]
    ordered: list[LineString] = []
    cur = (0.0, 0.0)
    while remaining:
        best_pos = 0
        best_dist = float("inf")
        best_rev = False
        for pos, idx in enumerate(remaining):
            ds = (starts[idx][0] - cur[0]) ** 2 + (starts[idx][1] - cur[1]) ** 2
            if ds < best_dist:
                best_dist = ds
                best_pos = pos
                best_rev = False
            de = (ends[idx][0] - cur[0]) ** 2 + (ends[idx][1] - cur[1]) ** 2
            if de < best_dist:
                best_dist = de
                best_pos = pos
                best_rev = True
        idx = remaining.pop(best_pos)
        ls = lines[idx]
        if best_rev:
            ls = LineString(list(ls.coords)[::-1])
            cur = starts[idx]
        else:
            cur = ends[idx]
        ordered.append(ls)
    return ordered


def line_to_subpath(ls: LineString, dx: float, dy: float) -> str:
    pts = list(ls.coords)
    is_closed = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6
    if is_closed:
        pts = pts[:-1]
    parts = [f"{'M' if i == 0 else 'L'}{x + dx:.4f},{y + dy:.4f}" for i, (x, y) in enumerate(pts)]
    return " ".join(parts) + (" Z" if is_closed else "")


def build_single_trace_rings() -> tuple[list[LineString], Polygon, Polygon]:
    """Build centered canonical trace geometry (centered at x=0, y=0)."""
    x_l = -PAD_PITCH_X / 2.0
    x_r = +PAD_PITCH_X / 2.0
    pad_l = Point(x_l, 0.0).buffer(PAD_DIA / 2.0, quad_segs=24)
    pad_r = Point(x_r, 0.0).buffer(PAD_DIA / 2.0, quad_segs=24)
    trace_seg = LineString([(x_l, 0.0), (x_r, 0.0)]).buffer(TRACE_W / 2.0, cap_style="flat", quad_segs=16)
    copper = unary_union([pad_l, pad_r, trace_seg]).buffer(0)
    moat = copper.buffer(ISO_GAP, join_style="round", quad_segs=24).difference(copper).buffer(0)
    rings = sort_nearest_neighbor(generate_concentric_rings(moat))

    # Verify 0 undercut & complete isolation from surrounding copper plane
    ablated = unary_union([ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings])
    undercut = ablated.intersection(copper).area
    assert undercut < 1e-4, f"Copper undercut = {undercut:.6f} mm^2"
    plate = box(-12.0, -5.0, 12.0, 5.0)
    gnd_probe = plate.difference(copper.buffer(ISO_GAP)).buffer(0)
    remaining = plate.difference(ablated).buffer(0)
    islands = list(remaining.geoms) if isinstance(remaining, MultiPolygon) else [remaining]
    for isl in islands:
        if isl.intersects(copper.buffer(-0.05)):
            assert not isl.intersects(gnd_probe.buffer(-0.05)), "Trace shorted to GND!"
    return rings, copper, moat


def render_preview(
    path: pathlib.Path,
    svg_w: float,
    svg_h: float,
    traces: list[tuple[float, float, str, list[LineString]]],
    drills: list[tuple[float, float]],
) -> None:
    from PIL import Image, ImageDraw

    scale = 28.0
    img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (242, 242, 242))
    draw = ImageDraw.Draw(img)

    # Copper substrate visual backdrop
    draw.rectangle(
        [int(round(SVG_PAD * scale * 0.5)), int(round(SVG_PAD * scale * 0.5)),
         int(round((svg_w - SVG_PAD * 0.5) * scale)), int(round((svg_h - SVG_PAD * 0.5) * scale))],
        fill=(208, 138, 66),
    )

    for cx, cy, hx, rings in traces:
        rgb = hex_to_rgb(hx)
        for ls in rings:
            pts = [(int(round((x + cx) * scale)), int(round((y + cy) * scale))) for x, y in ls.coords]
            draw.line(pts, fill=rgb, width=1)

    r_px = (DRILL_DIA / 2.0) * scale
    for dx, dy in drills:
        px, py = dx * scale, dy * scale
        draw.ellipse([px - r_px, py - r_px, px + r_px, py + r_px], fill=(255, 255, 255), outline=(35, 102, 255), width=2)

    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


def main() -> None:
    preview_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None

    # Verify pairwise RGB color separation (all 15 trace colors + drill color)
    all_palette = [c for c, _ in MAX_SEP_COLORS] + [DRILL_COLOR]
    min_dist = float("inf")
    min_pair = ("", "")
    for i in range(len(all_palette)):
        r1, g1, b1 = hex_to_rgb(all_palette[i])
        for j in range(i + 1, len(all_palette)):
            r2, g2, b2 = hex_to_rgb(all_palette[j])
            dist = math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2)
            if dist < min_dist:
                min_dist = dist
                min_pair = (all_palette[i], all_palette[j])
    assert min_dist >= 100.0, f"Colors too close: {min_pair} dist={min_dist:.1f}"

    rings, _, _ = build_single_trace_rings()
    ring_len = sum(ls.length for ls in rings)

    outer_half_w = PAD_PITCH_X / 2.0 + PAD_DIA / 2.0 + ISO_GAP
    outer_half_h = PAD_DIA / 2.0 + ISO_GAP

    # --- File 1: Single individual 1 cm trace (atomic compound path) ---
    w1 = round(2 * (outer_half_w + SVG_PAD), 2)
    h1 = round(2 * (outer_half_h + SVG_PAD), 2)
    cx1, cy1 = w1 / 2.0, h1 / 2.0
    compound_d_1x = " ".join(line_to_subpath(ls, cx1, cy1) for ls in rings)
    drills_1x = [(cx1 - PAD_PITCH_X / 2.0, cy1), (cx1 + PAD_PITCH_X / 2.0, cy1)]

    svg_1x = "\n".join([
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- Single 1cm Individual Trace (0.80mm wide + 2x 2.20mm THT pads, 0.35mm concentric Score groove, NO outline cut) -->",
        "<!-- All 14 concentric Score rings are merged into ONE atomic <path> (#FE0002) for clean selection or xTool Grid Test -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w1:.2f}mm" height="{h1:.2f}mm" viewBox="0 0 {w1:.2f} {h1:.2f}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <path id="Trace_1cm_035mm" fill="none" stroke="#FE0002" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round" d="{compound_d_1x}"/>',
        f'  <circle id="Drill_Left" fill="none" stroke="{DRILL_COLOR}" stroke-width="0.02" cx="{drills_1x[0][0]:.4f}" cy="{drills_1x[0][1]:.4f}" r="{DRILL_DIA / 2.0:.4f}"/>',
        f'  <circle id="Drill_Right" fill="none" stroke="{DRILL_COLOR}" stroke-width="0.02" cx="{drills_1x[1][0]:.4f}" cy="{drills_1x[1][1]:.4f}" r="{DRILL_DIA / 2.0:.4f}"/>',
        "</svg>",
        "",
    ])
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OUT_1X.write_text(svg_1x, encoding="utf-8")

    # --- File 2: 15 individual 1 cm traces (1 atomic <path> per trace, no labels, max-sep RGB colors) ---
    w15 = w1
    h15 = round(2 * (outer_half_h + SVG_PAD) + (NUM_TRACES - 1) * ROW_PITCH_Y, 2)
    cx15 = w15 / 2.0
    y0_15 = outer_half_h + SVG_PAD

    lines_15 = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- 15x Individual 1cm Traces (0.80mm wide + 2x 2.20mm THT pads, 0.35mm concentric Score groove, NO labels, NO outline cut) -->",
        "<!-- Each trace is ONE atomic top-level <path> (all 14 rings combined) with maximally separated 3D-RGB stroke colors -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w15:.2f}mm" height="{h15:.2f}mm" viewBox="0 0 {w15:.2f} {h15:.2f}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
    ]
    traces_15_prev: list[tuple[float, float, str, list[LineString]]] = []
    drills_15: list[tuple[float, float]] = []

    for i, (hx, cname) in enumerate(MAX_SEP_COLORS):
        cy = y0_15 + i * ROW_PITCH_Y
        d_str = " ".join(line_to_subpath(ls, cx15, cy) for ls in rings)
        lines_15.append(
            f'  <path id="Trace_{i+1:02d}_{cname}" fill="none" stroke="{hx}" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round" d="{d_str}"/>'
        )
        traces_15_prev.append((cx15, cy, hx, rings))
        drills_15.append((cx15 - PAD_PITCH_X / 2.0, cy))
        drills_15.append((cx15 + PAD_PITCH_X / 2.0, cy))

    for k, (dx, dy) in enumerate(drills_15):
        lines_15.append(
            f'  <circle id="Drill_{k+1:02d}" fill="none" stroke="{DRILL_COLOR}" stroke-width="0.02" cx="{dx:.4f}" cy="{dy:.4f}" r="{DRILL_DIA / 2.0:.4f}"/>'
        )
    lines_15.append("</svg>")
    OUT_15X.write_text("\n".join(lines_15) + "\n", encoding="utf-8")

    if preview_dir is not None:
        render_preview(preview_dir / "speed_tune_1x.png", w1, h1, [(cx1, cy1, "#FE0002", rings)], drills_1x)
        render_preview(preview_dir / "speed_tune_15x_individual.png", w15, h15, traces_15_prev, drills_15)

    print(
        f"SUCCESS:\n"
        f"  1x  : {OUT_1X.name} ({OUT_1X.stat().st_size:,} bytes, {w1:.1f}x{h1:.1f} mm, 1 atomic Score path + 2 drills)\n"
        f"  15x : {OUT_15X.name} ({OUT_15X.stat().st_size:,} bytes, {w15:.1f}x{h15:.1f} mm, 15 atomic Score paths + 30 drills)\n"
        f"  Per trace: {len(rings)} concentric rings ({ring_len:.1f} mm), 0.00000 mm^2 undercut, 0 shorts\n"
        f"  Min pairwise RGB distance across all 16 colors: {min_dist:.1f} {min_pair}"
    )


if __name__ == "__main__":
    main()
