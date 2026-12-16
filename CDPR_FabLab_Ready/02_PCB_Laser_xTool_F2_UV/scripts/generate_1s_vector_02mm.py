"""Generate a fast 0.20 mm isolation-groove concentric vector Score SVG for the
1-sided CDPR-robot PCB (cdpr_xiao_tmc2209_2ch_1s, P5 UART), cutting laser travel
by ~3.2x compared to the full 0.58 mm moat.

Color Layers (xTool Studio):
    #FE0002 -> Score (concentric 0.20 mm isolation rings, nearest-neighbor sorted)
    #2366FF -> Cut   (97 drills + 78 x 69 mm Edge.Cuts outline)

Run with:
    uv run --with shapely --with pillow python generate_1s_vector_02mm.py
"""

from __future__ import annotations

import json
import math
import pathlib
import sys
import xml.etree.ElementTree as ET

from shapely.affinity import scale as shp_scale
from shapely.affinity import translate as shp_translate
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
UV_DIR = SCRIPT_DIR.parent
SRC_SVG = UV_DIR / "1S_Robot_Board_0.35mm" / "cdpr_1s_0.35mm_engrave_scan.svg"
OUT_SVG = UV_DIR / "Test_and_Archive" / "cdpr_1s_0.20mm_score_vector.svg"

BOARD_W = 78.0
SVG_PAD = 5.0
MOAT_WIDTH = 0.20

FIRST_OFFSET = 0.020
RING_PITCH = 0.025
SIMPLIFY_TOL = 0.004
VERIFY_KERF = 0.032
MIN_VANISHED_LEN = 0.12

SVG_NS = "http://www.w3.org/2000/svg"


def rings_to_poly(r: dict) -> Polygon:
    return Polygon(r["ext"], r.get("holes", [])).buffer(0)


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


def sort_nearest_neighbor(lines: list[LineString]) -> list[LineString]:
    """Order closed vector rings by greedy nearest-neighbor start point to minimize galvo air-jumps."""
    if not lines:
        return []
    remaining = list(range(len(lines)))
    starts = [ls.coords[0] for ls in lines]
    ordered: list[LineString] = []
    cur_x, cur_y = 0.0, 0.0
    while remaining:
        best_pos = 0
        best_d2 = float("inf")
        for idx_pos, i in enumerate(remaining):
            sx, sy = starts[i]
            d2 = (sx - cur_x) ** 2 + (sy - cur_y) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_pos = idx_pos
        chosen = remaining.pop(best_pos)
        ls = lines[chosen]
        ordered.append(ls)
        cur_x, cur_y = ls.coords[-1]
    return ordered


def line_to_svg_d(ls: LineString) -> str:
    pts = list(ls.coords)
    is_closed = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6
    if is_closed:
        pts = pts[:-1]
    parts = [f"{'M' if i == 0 else 'L'}{x:.4f},{y:.4f}" for i, (x, y) in enumerate(pts)]
    return " ".join(parts) + (" Z" if is_closed else "")


def main() -> None:
    geom_path = pathlib.Path(sys.argv[1])
    preview_path = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None

    d1 = json.loads(geom_path.read_text(encoding="utf-8"))
    board_poly = rings_to_poly(d1["board_rings"][0])
    cu = unary_union([rings_to_poly(r) for r in d1["layers"]["B.Cu"]]).buffer(0)
    nz = unary_union([rings_to_poly(r) for r in d1["nonzone_layers"]["B.Cu"]]).buffer(0)
    raw_iso = board_poly.difference(cu).buffer(0)

    # 0.20 mm isolation groove strictly hugging active traces/pads/vias
    iso_board = raw_iso.intersection(nz.buffer(MOAT_WIDTH, join_style="round", quad_segs=20)).buffer(0)
    for nh in d1["npth_holes"]:
        iso_board = iso_board.difference(Point(nh["x"], nh["y"]).buffer(nh["d"] / 2.0 + 0.25))
    if isinstance(iso_board, MultiPolygon):
        iso_board = unary_union([p for p in iso_board.geoms if p.area >= 0.01]).buffer(0)

    # Generate concentric rings in board coords, verify zero shorts & zero undercut
    rings_board = generate_concentric_rings(iso_board)
    ablated_board = unary_union(
        [ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings_board]
    ).buffer(0)

    undercut = ablated_board.intersection(cu).area
    assert undercut < 1e-4, f"Copper undercut {undercut:.5f} mm^2!"

    # Verify EVERY original copper island (active nets + GND pour) remains isolated with 0 shorts
    orig_islands = list(cu.geoms) if isinstance(cu, MultiPolygon) else [cu]
    orig_islands = [isl for isl in orig_islands if isl.area > 0.02]
    rem_cu = board_poly.difference(ablated_board).buffer(0)
    rem_islands = list(rem_cu.geoms) if isinstance(rem_cu, MultiPolygon) else [rem_cu]
    for i, g1 in enumerate(orig_islands):
        matches = [r for r in rem_islands if r.intersects(g1)]
        assert len(matches) == 1, f"Copper island {i} fragmented into {len(matches)} pieces!"
        r = matches[0]
        for j, g2 in enumerate(orig_islands):
            if j > i:
                assert not r.intersects(g2), f"SHORT detected between copper islands {i} and {j}!"

    # Mirror horizontally (x' = 78.0 - x) and translate by SVG_PAD for bottom-copper F2 UV engraving
    rings_svg = [
        shp_translate(shp_scale(ls, xfact=-1.0, yfact=1.0, origin=(BOARD_W / 2.0, 0.0)), xoff=SVG_PAD, yoff=SVG_PAD)
        for ls in rings_board
    ]
    rings_svg = sort_nearest_neighbor(rings_svg)
    total_len = sum(ls.length for ls in rings_svg)

    # Preserve exact drills & Edge.Cuts from SRC_SVG
    raw_src = SRC_SVG.read_text(encoding="utf-8")
    root = ET.fromstring(raw_src)
    w_attr = root.attrib["width"]
    h_attr = root.attrib["height"]
    vb_attr = root.attrib["viewBox"]
    other_groups = [g for g in root.findall(f"{{{SVG_NS}}}g") if g.attrib.get("fill", "").upper() != "#FE0002"]

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2209 P5-UART Unit (78.0x69.0mm, 1-Sided FR2) - FAST 0.20mm Vector Score -->",
        "<!-- Pre-mirrored horizontally (x' = 78.0 - x) for bottom-copper (B.Cu) copper-side-up vector scoring -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Score, 0.20mm concentric groove) | #2366FF = FR2 Cut (Cut) -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_attr}" height="{h_attr}" viewBox="{vb_attr}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        '  <g id="FR2_Traces_Vector_Score_020mm" fill="none" stroke="#FE0002" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">',
        *[f'    <path id="Vec_Ring_{i}" d="{line_to_svg_d(ls)}"/>' for i, ls in enumerate(rings_svg)],
        "  </g>",
    ]
    for g in other_groups:
        attrs = " ".join(f'{k}="{v}"' for k, v in g.attrib.items())
        lines.append(f"  <g {attrs}>")
        for el in g:
            tag = el.tag.split("}")[-1]
            eattrs = " ".join(f'{k}="{v}"' for k, v in el.attrib.items())
            lines.append(f"    <{tag} {eattrs}/>")
        lines.append("  </g>")
    lines.append("</svg>")

    OUT_SVG.write_text("\n".join(lines) + "\n", encoding="utf-8")

    if preview_path is not None:
        from PIL import Image, ImageDraw
        import re

        scale = 20.0
        svg_w = float(w_attr.replace("mm", ""))
        svg_h = float(h_attr.replace("mm", ""))
        img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
        draw = ImageDraw.Draw(img)

        def to_px(coords):
            return [(x * scale, y * scale) for x, y in coords]

        b_svg = shp_translate(shp_scale(board_poly, xfact=-1.0, yfact=1.0, origin=(BOARD_W / 2.0, 0.0)), xoff=SVG_PAD, yoff=SVG_PAD)
        draw.polygon(to_px(b_svg.exterior.coords), fill=(215, 145, 65))
        iso_svg = shp_translate(shp_scale(iso_board, xfact=-1.0, yfact=1.0, origin=(BOARD_W / 2.0, 0.0)), xoff=SVG_PAD, yoff=SVG_PAD)
        iso_ps = list(iso_svg.geoms) if isinstance(iso_svg, MultiPolygon) else [iso_svg]
        for p in iso_ps:
            draw.polygon(to_px(p.exterior.coords), fill=(245, 225, 210))
            for h in p.interiors:
                draw.polygon(to_px(h.coords), fill=(215, 145, 65))
        for ls in rings_svg:
            draw.line(to_px(ls.coords), fill=(254, 0, 2), width=1)
        for g in other_groups:
            for el in g:
                tag = el.tag.split("}")[-1]
                if tag == "circle":
                    cx, cy, r = float(el.attrib["cx"]) * scale, float(el.attrib["cy"]) * scale, float(el.attrib["r"]) * scale
                    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
                elif tag == "path":
                    pts = [(float(x), float(y)) for x, y in re.findall(r"([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)", el.attrib["d"])]
                    px_pts = to_px(pts) + [to_px(pts)[0]]
                    draw.line(px_pts, fill=(35, 102, 255), width=2)
        preview_path.parent.mkdir(parents=True, exist_ok=True)
        img.save(preview_path)

    print(
        f"SUCCESS: wrote {OUT_SVG.name} ({OUT_SVG.stat().st_size:,} bytes)\n"
        f"  Rings: {len(rings_svg)} (nearest-neighbor sorted) | Total length: {total_len:.1f} mm | Moat area: {iso_board.area:.1f} mm^2\n"
        f"  Est. Score time @ 100 mm/s: 4 passes = {total_len/100*4/60:.1f} min | 5 passes = {total_len/100*5/60:.1f} min\n"
        f"  Verified ({VERIFY_KERF:.3f} mm kerf): undercut={undercut:.5f} mm^2, 0 shorts across all {len(orig_islands)} copper islands"
    )


if __name__ == "__main__":
    main()
