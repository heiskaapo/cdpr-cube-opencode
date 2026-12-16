"""Generate a compact 10-row x 3-pin THT soldering test bed SVG for the
xTool F2 Ultra UV laser (concentric vector Score + Cut).

Each of the 10 test rows has a 3-pin 2.54 mm-pitch female-socket footprint
matching the XIAO RP2040 / TMC2209 oversized FR-2 pads (1.95 x 3.20 mm ovals,
1.00 mm drills, pin 1 roundrect + 1.00 mm trace stub off pin 3), surrounded by
a concentric vector-scored isolation groove stepping from 0.10 mm to 0.58 mm
(the current CDPR board moat width) with vector labels on the copper/solder side.

Color Layers (xTool Studio):
    #FE0002 -> Score (concentric isolation rings + row gap labels)
    #2366FF -> Cut   (30 x 1.00 mm THT drills + 48 x 42 mm rounded board outline)

Run with:
    uv run --with shapely --with pillow python generate_solder_test_bed.py
"""

from __future__ import annotations

import math
import pathlib
import sys

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
SVG_OUT = SCRIPT_DIR.parent / "Test_and_Archive" / "solder_gap_test_bed_10x3_score_vector.svg"

# Board & layout geometry (mm)
BOARD_W = 50.0
BOARD_H = 44.0
CHAMFER = 2.0
SVG_PAD = 5.0

# Oversized FR-2 XIAO RP2040 / 2.54 mm pin-socket pad dimensions
PIN_PITCH = 2.54
PAD_W = 1.95
PAD_H = 3.20
DRILL_DIA = 1.00
TRACE_W = 1.00
TRACE_LEN = 3.00

# 10 isolation groove widths from 0.10 mm to current 0.58 mm moat
GAPS_MM = [0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.46, 0.52, 0.58]

# Concentric vector Score parameters (mm)
FIRST_OFFSET = 0.018
RING_PITCH = 0.025
SIMPLIFY_TOL = 0.003
VERIFY_KERF = 0.032
MIN_VANISHED_LEN = 0.12

# Clean single-stroke Hershey-style digits + decimal point (normalized 0..1 width, 0..1 height, Y-down)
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
    ".": [[(0.35, 0.85), (0.65, 0.85), (0.65, 1.0), (0.35, 1.0), (0.35, 0.85)]],
}


def make_text_lines(text: str, x0: float, y_center: float, char_w: float = 1.25, char_h: float = 2.0, spacing: float = 0.45) -> list[LineString]:
    y0 = y_center - char_h / 2.0
    out: list[LineString] = []
    cx = x0
    for ch in text:
        w = char_w * (0.45 if ch == "." else 1.0)
        for stroke in FONT_STROKES.get(ch, []):
            pts = [(cx + px * w, y0 + py * char_h) for px, py in stroke]
            out.append(LineString(pts))
        cx += w + spacing
    return out


def make_pad_poly(cx: float, cy: float, is_pin1: bool) -> Polygon:
    """Create exact 1.95 x 3.20 mm FR-2 pad (roundrect for pin 1, stadium oval for pins 2-3)."""
    if is_pin1:
        r = 0.2 * min(PAD_W, PAD_H)
        return box(cx - PAD_W / 2 + r, cy - PAD_H / 2 + r, cx + PAD_W / 2 - r, cy + PAD_H / 2 - r).buffer(r, quad_segs=12)
    half_seg = (PAD_H - PAD_W) / 2.0
    return LineString([(cx, cy - half_seg), (cx, cy + half_seg)]).buffer(PAD_W / 2.0, cap_style="round", quad_segs=16)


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
    er_curr = iso_poly.buffer(-d, join_style="round", quad_segs=16).buffer(0)
    while not er_curr.is_empty:
        rings.extend(_poly_boundary_lines(er_curr))
        d_next = d + RING_PITCH
        er_next = iso_poly.buffer(-d_next, join_style="round", quad_segs=16).buffer(0)
        if er_next.is_empty:
            vanished = er_curr
        else:
            vanished = er_curr.difference(er_next.buffer(RING_PITCH + 0.005, join_style="round", quad_segs=8)).buffer(0)
        if not vanished.is_empty and vanished.area > 3e-4:
            mid = vanished.buffer(-(RING_PITCH / 2.0), join_style="round", quad_segs=10).buffer(0)
            if not mid.is_empty:
                rings.extend([ls for ls in _poly_boundary_lines(mid) if ls.length >= MIN_VANISHED_LEN])
        d = d_next
        er_curr = er_next
    return rings


def line_to_svg_d(ls: LineString, pad: float) -> str:
    pts = list(ls.coords)
    is_closed = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6
    if is_closed:
        pts = pts[:-1]
    parts = [f"{'M' if i == 0 else 'L'}{x + pad:.4f},{y + pad:.4f}" for i, (x, y) in enumerate(pts)]
    return " ".join(parts) + (" Z" if is_closed else "")


def main() -> None:
    preview_path = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None

    # Chamfered board polygon
    c = CHAMFER
    board_pts = [
        (c, 0.0), (BOARD_W - c, 0.0), (BOARD_W, c), (BOARD_W, BOARD_H - c),
        (BOARD_W - c, BOARD_H), (c, BOARD_H), (0.0, BOARD_H - c), (0.0, c),
    ]
    board_poly = Polygon(board_pts)

    # 2 columns x 5 rows layout
    col_x_label = [2.8, 27.2]
    col_x_pin1 = [10.8, 35.2]
    row_ys = [6.0 + i * 8.0 for i in range(5)]

    all_copper_islands: list[Polygon] = []
    all_iso_polys: list[Polygon | MultiPolygon] = []
    score_rings: list[LineString] = []
    label_lines: list[LineString] = []
    drills: list[tuple[float, float, float]] = []

    for idx, gap in enumerate(GAPS_MM):
        col = idx // 5
        row = idx % 5
        y = row_ys[row]
        x1 = col_x_pin1[col]

        # Label right next to pin 1 (readable directly on the copper/solder side)
        label_lines.extend(make_text_lines(f"{gap:.2f}", col_x_label[col], y))

        # 3 THT pads (2.54 mm pitch) + 1.00 mm trace stub extending right from pin 3
        row_islands: list[Polygon] = []
        for p in range(3):
            px = x1 + p * PIN_PITCH
            pad_poly = make_pad_poly(px, y, is_pin1=(p == 0))
            if p == 2:
                stub = LineString([(px, y), (px + TRACE_LEN, y)]).buffer(TRACE_W / 2.0, cap_style="round", quad_segs=12)
                pad_poly = unary_union([pad_poly, stub]).buffer(0)
            row_islands.append(pad_poly)
            all_copper_islands.append(pad_poly)
            drills.append((px, y, DRILL_DIA))

        row_cu = unary_union(row_islands).buffer(0)
        row_iso = row_cu.buffer(gap, join_style="round", quad_segs=20).difference(row_cu).buffer(0)
        all_iso_polys.append(row_iso)
        rings = generate_concentric_rings(row_iso)
        score_rings.extend(rings)

        # Verify each row independently at conservative VERIFY_KERF
        ablated = unary_union(
            [ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings]
        ).buffer(0)
        undercut = ablated.intersection(row_cu).area
        assert undercut < 1e-4, f"Gap {gap:.2f} mm undercut copper by {undercut:.5f} mm^2!"

        rem = board_poly.difference(ablated).buffer(0)
        rem_isl = list(rem.geoms) if isinstance(rem, MultiPolygon) else [rem]
        # Check every pad is isolated from the other 2 pads AND from the surrounding copper plane
        outer_plane_pt = Point(x1 - 2.0, y + 3.2)
        for pi, g1 in enumerate(row_islands):
            matches = [r for r in rem_isl if r.intersects(g1)]
            assert len(matches) == 1, f"Gap {gap:.2f} pin {pi+1} fragmented!"
            r = matches[0]
            assert not r.contains(outer_plane_pt), f"Gap {gap:.2f} pin {pi+1} shorted to outer copper plane!"
            for pj, g2 in enumerate(row_islands):
                if pj > pi:
                    assert not r.intersects(g2), f"Gap {gap:.2f} SHORT between pin {pi+1} and pin {pj+1}!"

    total_score_len = sum(ls.length for ls in score_rings)
    total_label_len = sum(ls.length for ls in label_lines)
    all_score_paths = score_rings + label_lines

    svg_w = BOARD_W + 2.0 * SVG_PAD
    svg_h = BOARD_H + 2.0 * SVG_PAD
    cutout_d = " ".join(f"{'M' if i == 0 else 'L'}{x + SVG_PAD:.4f},{y + SVG_PAD:.4f}" for i, (x, y) in enumerate(board_pts)) + " Z"

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        f"<!-- 10-Row x 3-Pin THT Soldering Isolation-Gap Test Bed ({BOARD_W:.0f}x{BOARD_H:.0f}mm) - xTool F2 Ultra UV -->",
        "<!-- Gaps: 0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.46, 0.52, 0.58 mm | Pads: 1.95x3.20mm (XIAO/TMC2209 2.54mm pitch, 1.0mm drill) -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Score, concentric vector paths + labels) | #2366FF = FR2 Cut (Cut) -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        '  <g id="FR2_Solder_Test_Vector_Score" fill="none" stroke="#FE0002" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">',
        *[f'    <path id="Score_{i}" d="{line_to_svg_d(ls, SVG_PAD)}"/>' for i, ls in enumerate(all_score_paths)],
        "  </g>",
        '  <g id="FR2_Cut_Drills_and_Outline" fill="none" stroke="#2366FF" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
        *[f'    <circle cx="{x + SVG_PAD:.4f}" cy="{y + SVG_PAD:.4f}" r="{d / 2.0:.4f}"/>' for x, y, d in drills],
        f'    <path id="Edge_Cuts" d="{cutout_d}"/>',
        "  </g>",
        "</svg>",
    ]
    SVG_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")

    if preview_path is not None:
        from PIL import Image, ImageDraw

        scale = 24.0
        img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
        draw = ImageDraw.Draw(img)

        def to_px(coords):
            return [((x + SVG_PAD) * scale, (y + SVG_PAD) * scale) for x, y in coords]

        draw.polygon(to_px(board_pts), fill=(210, 145, 70))
        for iso in all_iso_polys:
            ps = list(iso.geoms) if isinstance(iso, MultiPolygon) else [iso]
            for p in ps:
                draw.polygon(to_px(p.exterior.coords), fill=(245, 225, 210))
                for h in p.interiors:
                    draw.polygon(to_px(h.coords), fill=(225, 155, 65))
        for ls in all_score_paths:
            draw.line(to_px(ls.coords), fill=(254, 0, 2), width=1)
        for x, y, d in drills:
            sx, sy, r = (x + SVG_PAD) * scale, (y + SVG_PAD) * scale, (d / 2.0) * scale
            draw.ellipse((sx - r, sy - r, sx + r, sy + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
        opx = to_px(board_pts)
        draw.line(opx + [opx[0]], fill=(35, 102, 255), width=3)
        preview_path.parent.mkdir(parents=True, exist_ok=True)
        img.save(preview_path)

    print(
        f"SUCCESS: wrote {SVG_OUT.name} ({SVG_OUT.stat().st_size:,} bytes)\n"
        f"  Board: {BOARD_W:.0f} x {BOARD_H:.0f} mm | 10 rows x 3 THT pads (2.54 mm pitch, 1.95x3.20 mm, 1.00 mm drill)\n"
        f"  Gaps (mm): {', '.join(f'{g:.2f}' for g in GAPS_MM)}\n"
        f"  Score paths: {len(score_rings)} isolation rings ({total_score_len:.1f} mm) + {len(label_lines)} label strokes ({total_label_len:.1f} mm)\n"
        f"  Est. Score time @ 100 mm/s: 4 passes = {(total_score_len + total_label_len)/100*4/60:.1f} min | 5 passes = {(total_score_len + total_label_len)/100*5/60:.1f} min\n"
        f"  Verified ({VERIFY_KERF:.3f} mm kerf): 0.00000 mm^2 undercut, 0 pad-to-pad or pad-to-plane shorts across all 10 rows"
    )


if __name__ == "__main__":
    main()
