"""Generate a colour-grouped, horizontally pre-mirrored xTool Studio SVG for the
Aalto FabLab xTool F2 Ultra UV laser directly from cdpr_xiao_a4982_2ch_1s.kicad_pcb
and its metric Excellon drill file(s).

Run with:
    uv run --with shapely --with pillow python pcb/xiao_a4982_2ch_1s/scripts/generate_f2_uv_svg.py [preview.png]

Output:
    pcb/xiao_a4982_2ch_1s/fab/xtool_f2_uv/cdpr_xiao_a4982_2ch_1s_f2_uv.svg
        - #FE0002 (Red, filled evenodd): B.Cu copper isolation -> xTool Studio "Engrave" (FR2 Traces)
        - #2366FF (Blue, hairline stroke): drill holes + chamfered 90.0x68.0 mm cutout -> xTool Studio "Cut" (FR2 Cut)
        - Pre-mirrored horizontally (x' = 90.0 - x) for copper-side-up B.Cu laser engraving!
"""

from __future__ import annotations

import math
import pathlib
import re
import sys
from typing import Any

from PIL import Image, ImageDraw
from shapely import affinity
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union

ROOT = pathlib.Path(__file__).resolve().parent.parent
PCB_PATH = ROOT / "kicad" / "cdpr_xiao_a4982_2ch_1s.kicad_pcb"
GERBER_DIR = ROOT / "fab" / "gerbers"
SVG_OUT = ROOT / "fab" / "xtool_f2_uv" / "cdpr_xiao_a4982_2ch_1s_f2_uv.svg"

BOARD_W = 90.0
BOARD_H = 68.0
CHAMFER = 2.5
PADDING = 5.0
TITLE = "CDPR Cube Easy-Solder XIAO RP2040 + 2x Allegro A4982SLPT (90.0x68.0mm, 1-Sided FR2)"

COLOR_ISOLATION = "#FE0002"
COLOR_CUT = "#2366FF"


def _point_in_ring_evenodd(px: float, py: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi) + xi):
            inside = not inside
        j = i
    return inside


def parse_kicad_keyhole_polygon(coords: list[tuple[float, float]]) -> Polygon | MultiPolygon:
    if len(coords) < 3:
        return Polygon()
    pts = list(coords)
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    edge_counts: dict[tuple[tuple[float, float], tuple[float, float]], int] = {}
    for a, b in zip(pts, pts[1:]):
        if a == b:
            continue
        ka = (round(a[0], 6), round(a[1], 6))
        kb = (round(b[0], 6), round(b[1], 6))
        if (kb, ka) in edge_counts and edge_counts[(kb, ka)] > 0:
            edge_counts[(kb, ka)] -= 1
        else:
            edge_counts[(ka, kb)] = edge_counts.get((ka, kb), 0) + 1
    segs = [LineString([a, b]) for (a, b), cnt in edge_counts.items() if cnt > 0]
    noded = unary_union(segs)
    faces = [f for f in polygonize(noded) if f.area > 1e-6]
    if not faces:
        return Polygon(coords).buffer(0)
    kept = [f for f in faces if _point_in_ring_evenodd(f.representative_point().x, f.representative_point().y, coords)]
    return unary_union(kept).buffer(0) if kept else Polygon()


def parse_sexp(text: str) -> list[Any]:
    tokens = re.findall(r'\(|\)|"(?:\\.|[^"\\])*"|[^\s()]+', text)
    stack: list[list[Any]] = [[]]
    for tok in tokens:
        if tok == "(":
            lst: list[Any] = []
            stack[-1].append(lst)
            stack.append(lst)
        elif tok == ")":
            stack.pop()
        elif tok.startswith('"') and tok.endswith('"'):
            stack[-1].append(tok[1:-1].replace('\\"', '"'))
        else:
            stack[-1].append(tok)
    return stack[0][0]


def child_node(node: list[Any], key: str) -> list[Any] | None:
    for item in node[1:]:
        if isinstance(item, list) and item and item[0] == key:
            return item
    return None


def child_nodes(node: list[Any], key: str) -> list[list[Any]]:
    return [item for item in node[1:] if isinstance(item, list) and item and item[0] == key]


def make_pad_poly(
    cx: float, cy: float, shape: str, sx: float, sy: float, angle_deg: float, rratio: float = 0.2
) -> Polygon:
    if shape == "circle":
        poly = Point(0.0, 0.0).buffer(sx / 2.0, quad_segs=24)
    elif shape == "oval":
        if abs(sx - sy) < 1e-6:
            poly = Point(0.0, 0.0).buffer(sx / 2.0, quad_segs=24)
        elif sx > sy:
            half = (sx - sy) / 2.0
            poly = LineString([(-half, 0.0), (half, 0.0)]).buffer(sy / 2.0, cap_style="round", quad_segs=24)
        else:
            half = (sy - sx) / 2.0
            poly = LineString([(0.0, -half), (0.0, half)]).buffer(sx / 2.0, cap_style="round", quad_segs=24)
    elif shape == "roundrect":
        r = min(sx, sy) * rratio
        inner = box(-(sx / 2.0 - r), -(sy / 2.0 - r), sx / 2.0 - r, sy / 2.0 - r)
        poly = inner.buffer(r, join_style="round", quad_segs=16)
    else:
        poly = box(-sx / 2.0, -sy / 2.0, sx / 2.0, sy / 2.0)
    if abs(angle_deg) > 1e-6:
        poly = affinity.rotate(poly, -angle_deg, origin=(0.0, 0.0))
    return affinity.translate(poly, xoff=cx, yoff=cy)


def parse_drills(drl_paths: list[pathlib.Path]) -> list[tuple[float, float, float]]:
    drills: list[tuple[float, float, float]] = []
    for drl_path in drl_paths:
        tools: dict[str, float] = {}
        cur_tool: str | None = None
        for raw in drl_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            m_tool = re.match(r"^(T\d+)C([\d.]+)$", line)
            if m_tool:
                tools[m_tool.group(1)] = float(m_tool.group(2))
                continue
            m_sel = re.match(r"^(T\d+)$", line)
            if m_sel and m_sel.group(1) in tools:
                cur_tool = m_sel.group(1)
                continue
            m_xy = re.match(r"^X([-\d.]+)Y([-\d.]+)$", line)
            if m_xy and cur_tool is not None:
                x = float(m_xy.group(1))
                y = -float(m_xy.group(2))
                drills.append((x, y, tools[cur_tool]))
    return drills


def ring_to_svg_subpath(coords, mirror_w: float, pad: float) -> str:
    pts = list(coords)
    if len(pts) >= 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    parts = []
    for i, (x, y) in enumerate(pts):
        mx = (mirror_w - x) + pad
        my = y + pad
        cmd = "M" if i == 0 else "L"
        parts.append(f"{cmd}{mx:.4f},{my:.4f}")
    return " ".join(parts) + " Z"


def geom_to_svg_paths(geom, mirror_w: float, pad: float) -> list[str]:
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    paths = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        poly = orient(poly, sign=1.0)
        subpaths = [ring_to_svg_subpath(poly.exterior.coords, mirror_w, pad)]
        for interior in poly.interiors:
            subpaths.append(ring_to_svg_subpath(interior.coords, mirror_w, pad))
        paths.append(" ".join(subpaths))
    return paths


def main() -> None:
    preview_out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    tree = parse_sexp(PCB_PATH.read_text(encoding="utf-8"))

    # Map numeric net IDs to canonical net names
    net_id_to_name: dict[str, str] = {}
    for net_n in child_nodes(tree, "net"):
        if len(net_n) >= 3:
            net_id_to_name[str(net_n[1])] = str(net_n[2])

    c, w, h = CHAMFER, BOARD_W, BOARD_H
    outline_pts = [
        (c, 0.0), (w - c, 0.0),
        (w, c), (w, h - c),
        (w - c, h), (c, h),
        (0.0, h - c), (0.0, c),
    ]
    board_poly = Polygon(outline_pts)

    net_geoms: dict[str, list[Polygon]] = {}
    all_drill_centers: list[tuple[float, float]] = []

    def add_copper(net_name: str, poly: Polygon) -> None:
        if not poly.is_empty:
            net_geoms.setdefault(net_name, []).append(poly)

    track_count = 0
    for seg in child_nodes(tree, "segment"):
        layer_n = child_node(seg, "layer")
        assert layer_n and layer_n[1] == "B.Cu", f"Unexpected non-B.Cu track on 1-sided board: {layer_n}"
        st, en, wd, nt = child_node(seg, "start"), child_node(seg, "end"), child_node(seg, "width"), child_node(seg, "net")
        assert st and en and wd
        x0, y0, x1, y1 = float(st[1]), float(st[2]), float(en[1]), float(en[2])
        width = float(wd[1])
        net_name = net_id_to_name.get(str(nt[1]), str(nt[1])) if nt else ""
        poly = (
            Point(x0, y0).buffer(width / 2.0, quad_segs=16)
            if math.hypot(x1 - x0, y1 - y0) < 1e-6
            else LineString([(x0, y0), (x1, y1)]).buffer(width / 2.0, cap_style="round", quad_segs=16)
        )
        add_copper(net_name, poly)
        track_count += 1

    assert not child_nodes(tree, "via"), "1-sided board must have 0 vias!"

    tht_pad_count = 0
    smd_pad_count = 0
    npth_holes: list[tuple[float, float, float]] = []
    for fp in child_nodes(tree, "footprint"):
        at_n = child_node(fp, "at")
        assert at_n
        fx, fy = float(at_n[1]), float(at_n[2])
        fa = float(at_n[3]) if len(at_n) > 3 else 0.0
        rad = math.radians(fa)
        cos_a, sin_a = math.cos(rad), math.sin(rad)

        for pad in child_nodes(fp, "pad"):
            pad_type, pad_shape = pad[2], pad[3]
            pat, psz, ply = child_node(pad, "at"), child_node(pad, "size"), child_node(pad, "layers")
            pnet, prr, pdrl = child_node(pad, "net"), child_node(pad, "roundrect_rratio"), child_node(pad, "drill")
            assert pat and psz and ply
            lx, ly = float(pat[1]), float(pat[2])
            pa = float(pat[3]) if len(pat) > 3 else 0.0
            wx = fx + lx * cos_a + ly * sin_a
            wy = fy - lx * sin_a + ly * cos_a
            layers = ply[1:]
            has_bcu = ("B.Cu" in layers) or ("*.Cu" in layers)
            if pad_type == "np_thru_hole":
                dia = float(pdrl[1]) if pdrl and len(pdrl) > 1 else float(psz[1])
                npth_holes.append((wx, wy, dia))
                all_drill_centers.append((wx, wy))
            elif pad_type in ("thru_hole", "smd") and has_bcu:
                sx, sy = float(psz[1]), float(psz[2])
                rratio = float(prr[1]) if prr else 0.2
                if pnet and len(pnet) >= 3:
                    net_name = str(pnet[2])
                elif pnet and len(pnet) == 2 and str(pnet[1]):
                    net_name = net_id_to_name.get(str(pnet[1]), str(pnet[1]))
                else:
                    net_name = f"__UNCONNECTED_{tht_pad_count + smd_pad_count}"
                add_copper(net_name, make_pad_poly(wx, wy, pad_shape, sx, sy, pa, rratio))
                if pad_type == "thru_hole":
                    all_drill_centers.append((wx, wy))
                    tht_pad_count += 1
                else:
                    smd_pad_count += 1

    zone_poly_count = 0
    for zone in child_nodes(tree, "zone"):
        znet_name = child_node(zone, "net_name")
        znet = child_node(zone, "net")
        net_name = str(znet_name[1]) if znet_name else (net_id_to_name.get(str(znet[1]), str(znet[1])) if znet else "/GND")
        for fp_poly in child_nodes(zone, "filled_polygon"):
            zlay = child_node(fp_poly, "layer")
            if not zlay or zlay[1] != "B.Cu":
                continue
            pts_n = child_node(fp_poly, "pts")
            if not pts_n:
                continue
            coords = [(float(pt[1]), float(pt[2])) for pt in pts_n[1:] if isinstance(pt, list) and pt[0] == "xy"]
            if len(coords) >= 3:
                add_copper(net_name, parse_kicad_keyhole_polygon(coords))
                zone_poly_count += 1

    drl_files = sorted(GERBER_DIR.glob("*.drl"))
    assert drl_files, f"No .drl files found in {GERBER_DIR}"
    drills = parse_drills(drl_files)
    assert len(drills) == len(all_drill_centers), (
        f"Drill count {len(drills)} != drilled pad/hole count {len(all_drill_centers)}"
    )
    max_drill_err = max(min(math.hypot(dx - px, dy - py) for px, py in all_drill_centers) for dx, dy, _ in drills)
    assert max_drill_err < 0.01, f"Drill alignment mismatch: {max_drill_err:.4f} mm"

    net_unions = {k: unary_union(v).buffer(0) for k, v in net_geoms.items()}
    net_names = sorted(net_unions.keys())
    min_gap = float("inf")
    min_pair = ("", "")
    for i, n1 in enumerate(net_names):
        g1 = net_unions[n1]
        for n2 in net_names[i + 1 :]:
            dist = g1.distance(net_unions[n2])
            assert dist > 0.24, f"Copper clearance violation between {n1} and {n2}: {dist:.4f} mm"
            if dist < min_gap:
                min_gap = dist
                min_pair = (n1, n2)

    gnd_names = {"GND", "/GND"}
    copper_union = unary_union(list(net_unions.values())).buffer(0)
    non_gnd_union = unary_union([g for n, g in net_unions.items() if n not in gnd_names]).buffer(0)
    full_empty = board_poly.difference(copper_union).buffer(0)
    raw_polys = list(full_empty.geoms) if isinstance(full_empty, MultiPolygon) else [full_empty]
    # 1. Strip outer board-edge margin & NPTH mounting-hole disks FIRST
    kept_empty = []
    skipped_border = 0
    skipped_npth = 0
    edge_guard = non_gnd_union.buffer(0.60, join_style="round", quad_segs=16)
    for poly in raw_polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        if poly.distance(board_poly.boundary) < 0.05:
            guarded = poly.intersection(edge_guard).buffer(0)
            if not guarded.is_empty and guarded.area > 1e-4:
                kept_empty.append(guarded)
            skipped_border += 1
            continue
        c_pt = poly.centroid
        if any(
            math.hypot(c_pt.x - hx, c_pt.y - hy) < (dia / 2.0 + 0.8)
            and poly.area < math.pi * (dia / 2.0 + 0.8) ** 2
            for hx, hy, dia in npth_holes
        ):
            skipped_npth += 1
            continue
        kept_empty.append(poly)
    interior_empty = unary_union(kept_empty).buffer(0)
    # 2. Engrave ONLY a clean 0.55 mm isolation moat around copper (never full-etch large empty pockets!)
    #    Absorb tiny slivers (< 4.0 mm^2 or < 0.8 mm wide) so no fragile peeling copper shreds remain.
    moat_band = copper_union.buffer(0.55, join_style="round", quad_segs=16)
    raw_moat = interior_empty.intersection(moat_band).buffer(0)
    dead_rem = interior_empty.difference(raw_moat).buffer(0)
    dead_polys = list(dead_rem.geoms) if isinstance(dead_rem, MultiPolygon) else ([dead_rem] if not dead_rem.is_empty else [])
    slivers = [p for p in dead_polys if p.area < 4.0 or p.buffer(-0.40).is_empty]
    isolation_region = unary_union([raw_moat, *slivers]).buffer(0)
    effective_copper = board_poly.difference(isolation_region).buffer(0)

    overlap_area = isolation_region.intersection(copper_union).area
    assert overlap_area < 1e-4, f"Isolation overlaps copper by {overlap_area:.4f} mm^2"
    eff_islands = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
    for n1 in net_names:
        if n1 in gnd_names:
            continue
        g1 = net_unions[n1]
        matching = [isl for isl in eff_islands if isl.intersects(g1)]
        assert matching, f"Net {n1} missing from effective copper!"
        for isl in matching:
            for n2 in net_names:
                if n2 != n1:
                    assert not isl.intersects(net_unions[n2]), f"SHORT after strip: {n1} bridged to {n2}!"

    svg_w = BOARD_W + 2 * PADDING
    svg_h = BOARD_H + 2 * PADDING
    iso_paths = geom_to_svg_paths(isolation_region, BOARD_W, PADDING)
    cutout_d = ring_to_svg_subpath(outline_pts, BOARD_W, PADDING)

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        f"<!-- {TITLE} - xTool F2 Ultra UV FR-2 PCB -->",
        f"<!-- Pre-mirrored horizontally (x' = {BOARD_W:.1f} - x) for bottom-copper (B.Cu) copper-side-up engraving -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave) | #2366FF = FR2 Cut (Cut) -->",
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" '
            f'width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" '
            f'viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">'
        ),
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <g id="FR2_Traces_Isolation" fill="{COLOR_ISOLATION}" fill-rule="evenodd" stroke="none">',
        *[f'    <path id="B_Cu_Iso_{i}" d="{d}"/>' for i, d in enumerate(iso_paths)],
        "  </g>",
        f'  <g id="FR2_Cut_Drills_and_Outline" fill="none" stroke="{COLOR_CUT}" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
    ]
    for dx, dy, dia in drills:
        mx = (BOARD_W - dx) + PADDING
        my = dy + PADDING
        lines.append(f'    <circle cx="{mx:.4f}" cy="{my:.4f}" r="{dia / 2.0:.4f}"/>')
    lines.append(f'    <path id="Edge_Cuts" d="{cutout_d}"/>')
    lines.append("  </g>")
    lines.append("</svg>")

    SVG_OUT.parent.mkdir(parents=True, exist_ok=True)
    SVG_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")

    if preview_out is not None:
        scale = 16.0
        img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
        draw = ImageDraw.Draw(img)

        def to_px(coords):
            return [(((BOARD_W - x) + PADDING) * scale, (y + PADDING) * scale) for x, y in coords]

        draw.polygon(to_px(outline_pts), fill=(254, 0, 2))
        cu_polys = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
        for poly in cu_polys:
            draw.polygon(to_px(poly.exterior.coords), fill=(216, 138, 61))
            for hole in poly.interiors:
                draw.polygon(to_px(hole.coords), fill=(254, 0, 2))
        for dx, dy, dia in drills:
            mx = ((BOARD_W - dx) + PADDING) * scale
            my = (dy + PADDING) * scale
            r = (dia / 2.0) * scale
            draw.ellipse((mx - r, my - r, mx + r, my + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
        draw.line(to_px(outline_pts + [outline_pts[0]]), fill=(35, 102, 255), width=3)
        preview_out.parent.mkdir(parents=True, exist_ok=True)
        img.save(preview_out)

    print(
        f"SUCCESS: wrote {SVG_OUT} ({SVG_OUT.stat().st_size} bytes)\n"
        f"  Parsed: {track_count} B.Cu tracks, {tht_pad_count} THT pads, {smd_pad_count} SMD pads, "
        f"{zone_poly_count} B.Cu zone polygons, {len(drills)} drills ({len(npth_holes)} NPTH)\n"
        f"  Stripped border polygons: {skipped_border} | Stripped NPTH hole etch disks: {skipped_npth}\n"
        f"  Drill alignment max error: {max_drill_err:.5f} mm\n"
        f"  Minimum net-to-net copper clearance: {min_gap:.4f} mm ({min_pair[0]} <-> {min_pair[1]}; 0 shorts verified)\n"
        f"  Copper kept: {effective_copper.area:.1f} mm^2 | Isolation engraved (#FE0002): {isolation_region.area:.1f} mm^2"
    )


if __name__ == "__main__":
    main()
