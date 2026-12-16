"""Generate a 15-trace x 1 cm speed-tuning test SVG for the xTool F2 Ultra UV.

Each of the 15 horizontal traces has:
  - Exactly 10.0 mm (1 cm) clear straight copper trace (0.80 mm wide)
  - Two circular FR-2 THT solder pads on the ends (2.20 mm OD, 1.00 mm drill)
  - A 0.35 mm concentric vector-Score isolation groove (0.025 mm ring pitch)
  - Its OWN unique SVG hex color layer so each row can be assigned an
    independent Speed (mm/s) in xTool Studio with one click.

No board outline cut (Edge.Cuts omitted per user request).
Row numbers 01..15 are on a single shared #111111 Score layer so labels stay
legible at a safe fixed speed regardless of how fast each test trace is run.
The 30 THT drill holes (1.00 mm dia) are on the standard #2366FF Cut layer.

Run with:
    uv run --with shapely --with pillow python generate_speed_tune_15x.py [preview.png]
"""

from __future__ import annotations

import math
import pathlib
import sys

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
UV_DIR = SCRIPT_DIR.parent
OUT_SVG = UV_DIR / "Test_and_Archive" / "speed_tune_15x_1cm_traces_0.35mm_score_vector.svg"

# Geometry (mm)
NUM_TRACES = 15
TRACE_CLEAR_LEN = 10.0  # 1.0 cm clear straight trace between end pads
TRACE_W = 0.80          # FR-2 signal trace width
PAD_DIA = 2.20          # FR-2 easy-solder THT pad diameter
DRILL_DIA = 1.00        # Standard 1.0 mm THT drill
ISO_GAP = 0.35          # Standard FR-2 isolation groove width

PAD_PITCH_X = TRACE_CLEAR_LEN + PAD_DIA  # 12.20 mm center-to-center -> 10.0 mm clear trace
ROW_PITCH_Y = 4.20      # 2.90 mm outer moat height + 1.30 mm solid GND bar between rows

SVG_PAD = 3.0
LABEL_X0 = 1.0
LABEL_CHAR_W = 1.20
LABEL_CHAR_H = 1.90
LABEL_SPACING = 0.45
PAD_LEFT_X = 6.8        # Center X of left THT pad (leaves clean gap after 2-digit label)
PAD_RIGHT_X = PAD_LEFT_X + PAD_PITCH_X
FIRST_ROW_Y = 2.2       # Center Y of trace 01

CONTENT_W = PAD_RIGHT_X + PAD_DIA / 2.0 + ISO_GAP + 1.2
CONTENT_H = FIRST_ROW_Y + (NUM_TRACES - 1) * ROW_PITCH_Y + PAD_DIA / 2.0 + ISO_GAP + 1.2

# Concentric vector Score parameters (mm)
FIRST_OFFSET = 0.020
RING_PITCH = 0.025
SIMPLIFY_TOL = 0.004
VERIFY_KERF = 0.032
MIN_VANISHED_LEN = 0.12

# 15 unique, high-contrast stroke colors (ordered Trace 01 -> Trace 15)
TRACE_COLORS: list[tuple[str, str]] = [
    ("#FE0002", "Red"),
    ("#FF5500", "Red-Orange"),
    ("#FF9900", "Orange"),
    ("#D4B800", "Gold"),
    ("#80CC00", "Lime"),
    ("#00AA00", "Green"),
    ("#00A86B", "Jade"),
    ("#00AACC", "Cyan"),
    ("#0077CC", "Azure"),
    ("#3333CC", "Indigo"),
    ("#6600FF", "Violet"),
    ("#AA00FF", "Purple"),
    ("#DD00AA", "Magenta"),
    ("#FF0066", "Rose"),
    ("#8B4513", "Brown"),
]
LABEL_COLOR = "#111111"
DRILL_COLOR = "#2366FF"

# Clean single-stroke Hershey-style digits (normalized 0..1 width, 0..1 height, Y-down)
FONT_STROKES: dict[str, list[list[tuple[float, float]]]] = {
    "0": [[(0.15, 0.0), (0.85, 0.0), (1.0, 0.15), (1.0, 0.85), (0.85, 1.0), (0.15, 1.0), (0.0, 0.85), (0.0, 0.15), (0.15, 0.0)]],
    "1": [[(0.25, 0.20), (0.55, 0.0), (0.55, 1.0)], [(0.20, 1.0), (0.90, 1.0)]],
    "2": [[(0.0, 0.20), (0.20, 0.0), (0.80, 0.0), (1.0, 0.20), (1.0, 0.38), (0.0, 1.0), (1.0, 1.0)]],
    "3": [[(0.0, 0.15), (0.20, 0.0), (0.80, 0.0), (1.0, 0.18), (1.0, 0.35), (0.75, 0.48), (0.35, 0.48)], [(0.75, 0.48), (1.0, 0.62), (1.0, 0.82), (0.80, 1.0), (0.20, 1.0), (0.0, 0.85)]],
    "4": [[(0.75, 1.0), (0.75, 0.0), (0.0, 0.68), (1.0, 0.68)]],
    "5": [[(0.95, 0.0), (0.08, 0.0), (0.05, 0.45), (0.78, 0.45), (1.0, 0.60), (1.0, 0.82), (0.80, 1.0), (0.18, 1.0), (0.0, 0.85)]],
    "6": [[(0.90, 0.12), (0.72, 0.0), (0.25, 0.0), (0.0, 0.25), (0.0, 0.82), (0.20, 1.0), (0.80, 1.0), (1.0, 0.82), (1.0, 0.60), (0.80, 0.45), (0.0, 0.45)]],
    "7": [[(0.0, 0.0), (1.0, 0.0), (0.35, 1.0)]],
    "8": [[(0.20, 0.48), (0.0, 0.35), (0.0, 0.15), (0.20, 0.0), (0.80, 0.0), (1.0, 0.15), (1.0, 0.35), (0.80, 0.48), (0.20, 0.48), (0.0, 0.62), (0.0, 0.84), (0.20, 1.0), (0.80, 1.0), (1.0, 0.84), (1.0, 0.62), (0.80, 0.48)]],
    "9": [[(0.10, 0.88), (0.28, 1.0), (0.75, 1.0), (1.0, 0.75), (1.0, 0.18), (0.80, 0.0), (0.20, 0.0), (0.0, 0.18), (0.0, 0.40), (0.20, 0.55), (1.0, 0.55)]],
}


def make_text_lines(text: str, x0: float, y_center: float) -> list[LineString]:
    y0 = y_center - LABEL_CHAR_H / 2.0
    out: list[LineString] = []
    cx = x0
    for ch in text:
        for stroke in FONT_STROKES.get(ch, []):
            pts = [(cx + px * LABEL_CHAR_W, y0 + py * LABEL_CHAR_H) for px, py in stroke]
            out.append(LineString(pts))
        cx += LABEL_CHAR_W + LABEL_SPACING
    return out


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


def line_to_svg_d(ls: LineString, pad: float) -> str:
    pts = list(ls.coords)
    is_closed = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6
    if is_closed:
        pts = pts[:-1]
    parts = [f"{'M' if i == 0 else 'L'}{x + pad:.4f},{y + pad:.4f}" for i, (x, y) in enumerate(pts)]
    return " ".join(parts) + (" Z" if is_closed else "")


def render_preview(
    preview_path: pathlib.Path,
    svg_w: float,
    svg_h: float,
    trace_entries: list[dict],
    label_lines: list[LineString],
    drills: list[tuple[float, float]],
) -> None:
    from PIL import Image, ImageDraw

    scale = 28.0
    img_w = int(round(svg_w * scale))
    img_h = int(round(svg_h * scale))
    img = Image.new("RGB", (img_w, img_h), (242, 242, 242))
    draw = ImageDraw.Draw(img)

    # Copper background rectangle (visual reference only; no cut outline in SVG)
    x0 = int(round(SVG_PAD * scale))
    y0 = int(round(SVG_PAD * scale))
    x1 = int(round((SVG_PAD + CONTENT_W) * scale))
    y1 = int(round((SVG_PAD + CONTENT_H) * scale))
    draw.rectangle([x0, y0, x1, y1], fill=(208, 138, 66))

    def to_px(coords):
        return [(int(round((x + SVG_PAD) * scale)), int(round((y + SVG_PAD) * scale))) for x, y in coords]

    for entry in trace_entries:
        rgb = tuple(int(entry["hex"][i : i + 2], 16) for i in (1, 3, 5))
        for ls in entry["rings"]:
            draw.line(to_px(ls.coords), fill=rgb, width=1)

    for ls in label_lines:
        draw.line(to_px(ls.coords), fill=(17, 17, 17), width=2)

    r_px = (DRILL_DIA / 2.0) * scale
    for cx, cy in drills:
        px = (cx + SVG_PAD) * scale
        py = (cy + SVG_PAD) * scale
        draw.ellipse([px - r_px, py - r_px, px + r_px, py + r_px], fill=(255, 255, 255), outline=(35, 102, 255), width=2)

    preview_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(preview_path)


def main() -> None:
    preview_path = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None

    assert len(TRACE_COLORS) == NUM_TRACES
    assert len({c for c, _ in TRACE_COLORS} | {LABEL_COLOR, DRILL_COLOR}) == NUM_TRACES + 2

    trace_entries: list[dict] = []
    label_lines: list[LineString] = []
    drills: list[tuple[float, float]] = []
    all_copper: list[Polygon] = []
    all_moats: list[Polygon] = []

    for i in range(NUM_TRACES):
        cy = FIRST_ROW_Y + i * ROW_PITCH_Y
        pad_l = Point(PAD_LEFT_X, cy).buffer(PAD_DIA / 2.0, quad_segs=24)
        pad_r = Point(PAD_RIGHT_X, cy).buffer(PAD_DIA / 2.0, quad_segs=24)
        trace_seg = LineString([(PAD_LEFT_X, cy), (PAD_RIGHT_X, cy)]).buffer(
            TRACE_W / 2.0, cap_style="flat", quad_segs=16
        )
        copper = unary_union([pad_l, pad_r, trace_seg]).buffer(0)
        moat = copper.buffer(ISO_GAP, join_style="round", quad_segs=24).difference(copper).buffer(0)

        rings = sort_nearest_neighbor(generate_concentric_rings(moat))
        ring_len = sum(ls.length for ls in rings)

        # Verify kerf coverage: 0 undercut into copper, complete isolation from ground plane
        ablated = unary_union([ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings])
        undercut = ablated.intersection(copper).area
        assert undercut < 1e-4, f"Trace {i+1:02d} copper undercut = {undercut:.6f} mm^2"
        gnd_probe = box(0, 0, CONTENT_W, CONTENT_H).difference(copper.buffer(ISO_GAP)).buffer(0)
        remaining_copper = box(0, 0, CONTENT_W, CONTENT_H).difference(ablated).buffer(0)
        rem_islands = list(remaining_copper.geoms) if isinstance(remaining_copper, MultiPolygon) else [remaining_copper]
        for isl in rem_islands:
            if isl.intersects(copper.buffer(-0.05)):
                assert not isl.intersects(gnd_probe.buffer(-0.05)), f"Trace {i+1:02d} shorted to GND!"

        hex_col, col_name = TRACE_COLORS[i]
        trace_entries.append(
            {
                "num": i + 1,
                "cy": cy,
                "hex": hex_col,
                "name": col_name,
                "rings": rings,
                "length_mm": ring_len,
            }
        )
        all_copper.append(copper)
        all_moats.append(moat)
        drills.append((PAD_LEFT_X, cy))
        drills.append((PAD_RIGHT_X, cy))
        label_lines.extend(make_text_lines(f"{i + 1:02d}", LABEL_X0, cy))

    # Verify adjacent moats do not overlap
    for i in range(NUM_TRACES - 1):
        assert not all_moats[i].intersects(all_moats[i + 1]), f"Rows {i+1} and {i+2} moats overlap!"

    svg_w = round(CONTENT_W + 2 * SVG_PAD, 2)
    svg_h = round(CONTENT_H + 2 * SVG_PAD, 2)

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        f"<!-- 15x 1cm Individual Trace Speed-Tuning Test ({CONTENT_W:.1f}x{CONTENT_H:.1f}mm copper footprint, 0.35mm isolation, NO outline cut) -->",
        "<!-- Each trace (01..15) has its OWN unique hex color layer so you can assign a different Speed (mm/s) to each row in xTool Studio -->",
        f"<!-- Shared layers: {LABEL_COLOR} = Row Labels 01..15 (Score @ safe fixed speed) | {DRILL_COLOR} = 30x 1.0mm THT Drills (Cut, optional) -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{svg_w:.2f}mm" height="{svg_h:.2f}mm" viewBox="0 0 {svg_w:.2f} {svg_h:.2f}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
    ]

    # 15 separate color layers in top-to-bottom order (Trace 01 -> Trace 15)
    for entry in trace_entries:
        n = entry["num"]
        hx = entry["hex"]
        cname = entry["name"].replace("-", "_")
        lines.append(
            f'  <g id="Trace_{n:02d}_{cname}" fill="none" stroke="{hx}" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">'
        )
        for j, ls in enumerate(entry["rings"]):
            lines.append(f'    <path id="T{n:02d}_R{j}" d="{line_to_svg_d(ls, SVG_PAD)}"/>')
        lines.append("  </g>")

    # Shared readable labels layer (#111111)
    lines.append(
        f'  <g id="Row_Labels_01_to_15" fill="none" stroke="{LABEL_COLOR}" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">'
    )
    for k, ls in enumerate(label_lines):
        lines.append(f'    <path id="Lbl_{k}" d="{line_to_svg_d(ls, SVG_PAD)}"/>')
    lines.append("  </g>")

    # Shared THT drills layer (#2366FF, NO board outline cut)
    lines.append(f'  <g id="THT_Drills_1mm_NoOutline" fill="none" stroke="{DRILL_COLOR}" stroke-width="0.02">')
    for k, (cx, cy) in enumerate(drills):
        lines.append(f'    <circle id="Drill_{k}" cx="{cx + SVG_PAD:.4f}" cy="{cy + SVG_PAD:.4f}" r="{DRILL_DIA / 2.0:.4f}"/>')
    lines.append("  </g>")
    lines.append("</svg>")

    OUT_SVG.parent.mkdir(parents=True, exist_ok=True)
    OUT_SVG.write_text("\n".join(lines) + "\n", encoding="utf-8")

    if preview_path is not None:
        render_preview(preview_path, svg_w, svg_h, trace_entries, label_lines, drills)

    per_trace_rings = len(trace_entries[0]["rings"])
    per_trace_len = trace_entries[0]["length_mm"]
    print(
        f"SUCCESS: wrote {OUT_SVG.name} ({OUT_SVG.stat().st_size:,} bytes)\n"
        f"  Footprint : {CONTENT_W:.1f} x {CONTENT_H:.1f} mm (SVG {svg_w:.1f} x {svg_h:.1f} mm, NO outline cut)\n"
        f"  Traces    : {NUM_TRACES} x (10.0 mm clear x 0.80 mm trace + 2x 2.20 mm THT pads w/ 1.00 mm drills)\n"
        f"  Per trace : {per_trace_rings} concentric Score rings, {per_trace_len:.1f} mm path length (0.35 mm groove)\n"
        f"  Verified  : 0.00000 mm^2 copper undercut, 0 shorts across all {NUM_TRACES} traces, 17 unique color layers"
    )


if __name__ == "__main__":
    main()
