"""Generate paired 0.35 mm isolation-groove xTool F2 Ultra UV SVGs (Scan-Engrave
and Concentric Vector-Score) for the 1-sided P5-UART CDPR-robot PCB directly
from extracted KiCad 10 copper geometry, plus update the 3D soldering viewer.

Outputs:
    ../cdpr_xiao_tmc2209_2ch_1s_f2_uv_0.35mm_scan_engrave.svg  (#FE0002 filled -> Engrave)
    ../cdpr_xiao_tmc2209_2ch_1s_f2_uv.svg                      (default 1S scan-engrave synced)
    ./cdpr_xiao_tmc2209_2ch_1s_f2_uv_0.35mm_vector_score.svg   (#FE0002 concentric rings -> Score)
    ./cdpr_xiao_tmc2209_2ch_1s_f2_uv_vector.svg                (default 1S vector-score synced)
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

from shapely.affinity import scale as shp_scale
from shapely.affinity import translate as shp_translate
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
UV_DIR = SCRIPT_DIR.parent
FABLAB_DIR = UV_DIR.parent
SRC_SVG_TEMPLATE = UV_DIR / "cdpr_xiao_tmc2209_2ch_1s_f2_uv.svg"
VIS_DATA = FABLAB_DIR / "05_PCB_3D_Soldering_Viewer" / "pcb-data.js"

OUT_SCAN_NAMED = UV_DIR / "cdpr_xiao_tmc2209_2ch_1s_f2_uv_0.35mm_scan_engrave.svg"
OUT_SCAN_DEFAULT = UV_DIR / "cdpr_xiao_tmc2209_2ch_1s_f2_uv.svg"
OUT_VEC_NAMED = SCRIPT_DIR / "cdpr_xiao_tmc2209_2ch_1s_f2_uv_0.35mm_vector_score.svg"
OUT_VEC_DEFAULT = SCRIPT_DIR / "cdpr_xiao_tmc2209_2ch_1s_f2_uv_vector.svg"

BOARD_W = 78.0
SVG_PAD = 5.0
ISOLATION_WIDTH = 0.35

# Concentric vector Score parameters (mm)
FIRST_OFFSET = 0.020
RING_PITCH = 0.025
SIMPLIFY_TOL = 0.004
VERIFY_KERF = 0.032
MIN_VANISHED_LEN = 0.12

SVG_NS = "http://www.w3.org/2000/svg"


def rings_to_poly(r: dict) -> Polygon:
    return Polygon(r["ext"], r.get("holes", [])).buffer(0)


def ring_to_svg_subpath(coords) -> str:
    pts = list(coords)
    if len(pts) >= 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return " ".join(f"{'M' if i == 0 else 'L'}{x:.4f},{y:.4f}" for i, (x, y) in enumerate(pts)) + " Z"


def geom_to_svg_paths(geom) -> list[str]:
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    paths = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-5:
            continue
        poly = orient(poly, sign=1.0)
        subs = [ring_to_svg_subpath(poly.exterior.coords)]
        for h in poly.interiors:
            subs.append(ring_to_svg_subpath(h.coords))
        paths.append(" ".join(subs))
    return paths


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


def mirror_translate(geom):
    return shp_translate(shp_scale(geom, xfact=-1.0, yfact=1.0, origin=(BOARD_W / 2.0, 0.0)), xoff=SVG_PAD, yoff=SVG_PAD)


def render_preview(out_png: pathlib.Path, svg_w: float, svg_h: float, board_svg: Polygon, iso_svg, other_groups, rings_svg=None) -> None:
    from PIL import Image, ImageDraw

    scale = 20.0
    img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
    draw = ImageDraw.Draw(img)

    def to_px(coords):
        return [(x * scale, y * scale) for x, y in coords]

    draw.polygon(to_px(board_svg.exterior.coords), fill=(215, 145, 65))
    iso_ps = list(iso_svg.geoms) if isinstance(iso_svg, MultiPolygon) else [iso_svg]
    for p in iso_ps:
        fill_col = (245, 225, 210) if rings_svg is not None else (254, 0, 2)
        draw.polygon(to_px(p.exterior.coords), fill=fill_col)
        for h in p.interiors:
            draw.polygon(to_px(h.coords), fill=(215, 145, 65))
    if rings_svg is not None:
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
    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png)


def main() -> None:
    geom_path = pathlib.Path(sys.argv[1])
    preview_dir = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None

    d1 = json.loads(geom_path.read_text(encoding="utf-8"))
    board_poly = rings_to_poly(d1["board_rings"][0])
    cu = unary_union([rings_to_poly(r) for r in d1["layers"]["B.Cu"]]).buffer(0)
    nz = unary_union([rings_to_poly(r) for r in d1["nonzone_layers"]["B.Cu"]]).buffer(0)
    raw_iso = board_poly.difference(cu).buffer(0)

    # True 0.35 mm isolation moat matching the refilled 0.35 mm GND-zone clearance
    moat_band = nz.buffer(ISOLATION_WIDTH + 0.03, join_style="round", quad_segs=20)
    raw_moat = raw_iso.intersection(moat_band).buffer(0)
    for nh in d1["npth_holes"]:
        raw_moat = raw_moat.difference(Point(nh["x"], nh["y"]).buffer(nh["d"] / 2.0 + 0.25))

    # Absorb only tiny slivers (< 2.5 mm^2 or < 0.55 mm wide) inside board core
    dead_rem = raw_iso.difference(raw_moat).buffer(0)
    dead_polys = list(dead_rem.geoms) if isinstance(dead_rem, MultiPolygon) else ([dead_rem] if not dead_rem.is_empty else [])
    inner_core = board_poly.buffer(-1.0)
    slivers = [
        p for p in dead_polys
        if p.intersects(inner_core)
        and (p.area < 2.5 or p.buffer(-0.275).is_empty)
        and p.distance(nz) < ISOLATION_WIDTH + 0.08
    ]
    iso_board = unary_union([raw_moat, *slivers]).buffer(0)
    if isinstance(iso_board, MultiPolygon):
        iso_board = unary_union([p for p in iso_board.geoms if p.area >= 0.015]).buffer(0)

    # Verify filled isolation (0 undercut, 0 shorts across all copper islands)
    orig_islands = list(cu.geoms) if isinstance(cu, MultiPolygon) else [cu]
    orig_islands = [isl for isl in orig_islands if isl.area > 0.02]

    # Generate concentric vector Score rings from the exact same 0.35 mm isolation moat
    rings_board = generate_concentric_rings(iso_board)
    ablated_board = unary_union(
        [ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings_board]
    ).buffer(0)
    undercut = ablated_board.intersection(cu).area
    assert undercut < 1e-4, f"Copper undercut {undercut:.5f} mm^2!"

    rem_cu = board_poly.difference(ablated_board).buffer(0)
    rem_islands = list(rem_cu.geoms) if isinstance(rem_cu, MultiPolygon) else [rem_cu]
    for i, g1 in enumerate(orig_islands):
        matches = [r for r in rem_islands if r.intersects(g1)]
        assert len(matches) == 1, f"Copper island {i} fragmented into {len(matches)} pieces!"
        r = matches[0]
        for j, g2 in enumerate(orig_islands):
            if j > i:
                assert not r.intersects(g2), f"SHORT between copper islands {i} and {j}!"

    # Mirror & translate for bottom-copper F2 UV SVG coordinates
    iso_svg = mirror_translate(iso_board)
    board_svg = mirror_translate(board_poly)
    iso_fill_paths = geom_to_svg_paths(iso_svg)

    rings_svg = sort_nearest_neighbor([mirror_translate(ls) for ls in rings_board])
    total_vec_len = sum(ls.length for ls in rings_svg)

    # Preserve exact drills & Edge.Cuts from template SVG
    raw_src = SRC_SVG_TEMPLATE.read_text(encoding="utf-8")
    root = ET.fromstring(raw_src)
    w_attr = root.attrib["width"]
    h_attr = root.attrib["height"]
    vb_attr = root.attrib["viewBox"]
    other_groups = [g for g in root.findall(f"{{{SVG_NS}}}g") if g.attrib.get("fill", "").upper() != "#FE0002"]

    def serialize_other_groups() -> list[str]:
        out = []
        for g in other_groups:
            attrs = " ".join(f'{k}="{v}"' for k, v in g.attrib.items())
            out.append(f"  <g {attrs}>")
            for el in g:
                tag = el.tag.split("}")[-1]
                eattrs = " ".join(f'{k}="{v}"' for k, v in el.attrib.items())
                out.append(f"    <{tag} {eattrs}/>")
            out.append("  </g>")
        return out

    # 1. Write Scan-Type Engrave SVG (#FE0002 filled evenodd)
    scan_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2209 P5-UART Unit (78.0x69.0mm, 1-Sided FR2, 0.35mm Isolation) - Scan Engrave -->",
        "<!-- Pre-mirrored horizontally (x' = 78.0 - x) for bottom-copper (B.Cu) copper-side-up scan engraving -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave, 0.35mm moat) | #2366FF = FR2 Cut (Cut) -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_attr}" height="{h_attr}" viewBox="{vb_attr}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        '  <g id="FR2_Traces_Isolation_035mm" fill="#FE0002" fill-rule="evenodd" stroke="none">',
        *[f'    <path id="B_Cu_Iso_{i}" d="{d}"/>' for i, d in enumerate(iso_fill_paths)],
        "  </g>",
        *serialize_other_groups(),
        "</svg>",
    ]
    scan_text = "\n".join(scan_lines) + "\n"
    OUT_SCAN_NAMED.write_text(scan_text, encoding="utf-8")
    OUT_SCAN_DEFAULT.write_text(scan_text, encoding="utf-8")

    # 2. Write Concentric Vector-Score SVG (#FE0002 unfilled concentric rings)
    vec_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2209 P5-UART Unit (78.0x69.0mm, 1-Sided FR2, 0.35mm Isolation) - Vector Score -->",
        "<!-- Pre-mirrored horizontally (x' = 78.0 - x) for bottom-copper (B.Cu) copper-side-up concentric vector scoring -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Score, 0.35mm concentric rings) | #2366FF = FR2 Cut (Cut) -->",
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_attr}" height="{h_attr}" viewBox="{vb_attr}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        '  <g id="FR2_Traces_Vector_Score_035mm" fill="none" stroke="#FE0002" stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">',
        *[f'    <path id="Vec_Ring_{i}" d="{line_to_svg_d(ls)}"/>' for i, ls in enumerate(rings_svg)],
        "  </g>",
        *serialize_other_groups(),
        "</svg>",
    ]
    vec_text = "\n".join(vec_lines) + "\n"
    OUT_VEC_NAMED.write_text(vec_text, encoding="utf-8")
    OUT_VEC_DEFAULT.write_text(vec_text, encoding="utf-8")

    # 3. Sync 3D soldering viewer isoPaths
    if VIS_DATA.exists():
        raw_vis = VIS_DATA.read_text(encoding="utf-8").strip()
        vis_data = json.loads(raw_vis[len("window.PCB_DATA = "):].rstrip(";"))
        vis_data["isoPaths"] = iso_fill_paths
        VIS_DATA.write_text("window.PCB_DATA = " + json.dumps(vis_data, separators=(",", ":")) + ";\n", encoding="utf-8")

    if preview_dir is not None:
        svg_w = float(w_attr.replace("mm", ""))
        svg_h = float(h_attr.replace("mm", ""))
        render_preview(preview_dir / "1s_035mm_scan_engrave.png", svg_w, svg_h, board_svg, iso_svg, other_groups, rings_svg=None)
        render_preview(preview_dir / "1s_035mm_vector_score.png", svg_w, svg_h, board_svg, iso_svg, other_groups, rings_svg=rings_svg)

    # Estimate Scan-Engrave @ 200 lines/cm (0.05 mm pitch) across moat vs Vector-Score @ 0.025 mm pitch
    est_scan_len_200lpc = iso_board.area / 0.05  # firing-only length at 200 lines/cm
    print(
        f"SUCCESS: generated paired 0.35 mm 1-sided SVGs\n"
        f"  Scan-Engrave : {OUT_SCAN_NAMED.name} ({OUT_SCAN_NAMED.stat().st_size:,} bytes, {len(iso_fill_paths)} filled paths, moat area={iso_board.area:.1f} mm^2, firing len @200 lpc~{est_scan_len_200lpc:.0f} mm + full-bbox air scans)\n"
        f"  Vector-Score : {OUT_VEC_NAMED.name} ({OUT_VEC_NAMED.stat().st_size:,} bytes, {len(rings_svg)} nearest-neighbor rings, total len={total_vec_len:.1f} mm, @100mm/s x4={total_vec_len/100*4/60:.1f} min | x5={total_vec_len/100*5/60:.1f} min)\n"
        f"  Verified ({VERIFY_KERF:.3f} mm kerf): undercut={undercut:.5f} mm^2, 0 shorts across all {len(orig_islands)} copper islands"
    )


if __name__ == "__main__":
    main()
