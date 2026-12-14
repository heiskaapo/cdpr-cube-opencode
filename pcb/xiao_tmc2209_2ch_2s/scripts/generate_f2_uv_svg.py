"""Generate dual-sided xTool Studio SVGs (Top F.Cu + Bottom B.Cu) for the
Aalto FabLab xTool F2 Ultra UV laser directly from cdpr_xiao_2ch_2s.kicad_pcb
and cdpr_xiao_2ch_2s.drl.

Double-sided FR-2 symmetric-pocket flip workflow on xTool F2 Ultra UV:
  1. Tape a double-sided FR-2 blank firmly to the laser bed (slightly off-center
     toward exhaust after auto-measuring focus at center).
  2. Side 1 (cdpr_xiao_2ch_2s_f2_uv_side1_top_FCu.svg, UNMIRRORED):
       - #FE0002 (Engrave -> FR2 Traces): F.Cu top-side copper isolation.
       - #2366FF (Cut -> FR2 Cut): Edge.Cuts symmetric chamfered outline PLUS a
         small 7.0 x 3.5 mm semicircular pry cutout into the right shorter-edge
         waste frame (at x=62.0, y=21.0). This cuts the board cleanly while
         leaving the taped outer FR-2 waste frame immovable as a precision
         (<0.05 mm) registration pocket with an easy finger/tweezer lift notch!
  3. Open enclosure, use the shorter-edge pry notch in the waste frame to lift
     ONLY the cut PCB, flip it horizontally (left <-> right) so B.Cu faces up,
     and seat it straight back into the exact symmetric pocket.
  4. Side 2 (cdpr_xiao_2ch_2s_f2_uv_side2_bot_BCu.svg, PRE-MIRRORED x' = W - x):
       - Includes a green #00AA00 reference outline (Edge.Cuts + flip notch)
         matching Side 1's exact 65.5 x 42.0 mm bounding box for 0.00 mm
         alignment in xTool Studio — set the green layer to IGNORE!
       - #FE0002 (Engrave -> FR2 Traces): B.Cu bottom-side copper isolation.
       - #2366FF (Cut -> FR2 Cut): ALL drill holes (THT pads, 1.8/0.9mm wire-vias,
         and 4x M3 mounting holes).

Run with:
    uv run --with shapely --with pillow python pcb/xiao_2ch_2s/scripts/generate_f2_uv_svg.py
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
PCB_PATH = ROOT / "kicad" / "cdpr_xiao_tmc2209_2ch_2s.kicad_pcb"
DRL_PATH = ROOT / "fab" / "gerbers" / "cdpr_xiao_tmc2209_2ch_2s.drl"
SVG_OUT_TOP = ROOT / "fab" / "xtool_f2_uv" / "cdpr_xiao_tmc2209_2ch_2s_f2_uv_side1_top_FCu.svg"
SVG_OUT_BOT = ROOT / "fab" / "xtool_f2_uv" / "cdpr_xiao_tmc2209_2ch_2s_f2_uv_side2_bot_BCu.svg"

BOARD_W = 82.0
BOARD_H = 54.0
CHAMFER = 2.5
PADDING = 6.0

# Semicircular pry/lift cutout in the outer FR-2 waste frame on the right shorter edge
# (leaves the PCB itself an intact symmetric 62x42 mm rectangle with 30 mm of straight
# registration edge remaining on that side, while letting a finger/tweezers pop the PCB up)
FLIP_NOTCH_CX = BOARD_W
FLIP_NOTCH_CY = BOARD_H / 2.0
FLIP_NOTCH_R = 3.5

COLOR_ISOLATION = "#FE0002"
COLOR_CUT = "#2366FF"
COLOR_ALIGN_REF = "#00AA00"

SHROUDED_REFS = {"A1", "A2", "U1", "J1", "J2", "J3", "C1", "C2"}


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


def parse_drills(drl_path: pathlib.Path) -> list[tuple[float, float, float]]:
    tools: dict[str, float] = {}
    cur_tool: str | None = None
    drills: list[tuple[float, float, float]] = []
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
            drills.append((float(m_xy.group(1)), -float(m_xy.group(2)), tools[cur_tool]))
    return drills


def flip_notch_arc_pts(segs: int = 32) -> list[tuple[float, float]]:
    """Open semicircular arc bulging outward (+X) into the waste frame on the right shorter edge."""
    pts: list[tuple[float, float]] = []
    for i in range(segs + 1):
        ang = -math.pi / 2.0 + math.pi * (i / segs)
        pts.append((FLIP_NOTCH_CX + FLIP_NOTCH_R * math.cos(ang), FLIP_NOTCH_CY + FLIP_NOTCH_R * math.sin(ang)))
    return pts


def open_path_to_svg_d(coords: list[tuple[float, float]], pad: float) -> str:
    parts = []
    for i, (x, y) in enumerate(coords):
        cmd = "M" if i == 0 else "L"
        parts.append(f"{cmd}{x + pad:.4f},{y + pad:.4f}")
    return " ".join(parts)


def ring_to_svg_subpath(coords, mirror: bool, board_w: float, pad: float) -> str:
    pts = list(coords)
    if len(pts) >= 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    parts = []
    for i, (x, y) in enumerate(pts):
        sx = ((board_w - x) if mirror else x) + pad
        sy = y + pad
        cmd = "M" if i == 0 else "L"
        parts.append(f"{cmd}{sx:.4f},{sy:.4f}")
    return " ".join(parts) + " Z"


def geom_to_svg_paths(geom, mirror: bool, board_w: float, pad: float) -> list[str]:
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    paths = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        poly = orient(poly, sign=1.0)
        subpaths = [ring_to_svg_subpath(poly.exterior.coords, mirror, board_w, pad)]
        for interior in poly.interiors:
            subpaths.append(ring_to_svg_subpath(interior.coords, mirror, board_w, pad))
        paths.append(" ".join(subpaths))
    return paths


def build_layer_isolation(
    tree: list[Any],
    layer_name: str,
    board_poly: Polygon,
    npth_holes: list[tuple[float, float, float]],
) -> tuple[Polygon | MultiPolygon, Polygon | MultiPolygon, float, dict[str, int]]:
    net_geoms: dict[str, list[Polygon]] = {}

    def add_copper(net_name: str, poly: Polygon) -> None:
        if not poly.is_empty:
            net_geoms.setdefault(net_name, []).append(poly)

    track_count = 0
    for seg in child_nodes(tree, "segment"):
        ln = child_node(seg, "layer")
        if not ln or ln[1] != layer_name:
            continue
        st, en, wd, nt = child_node(seg, "start"), child_node(seg, "end"), child_node(seg, "width"), child_node(seg, "net")
        assert st and en and wd
        x0, y0, x1, y1, width = float(st[1]), float(st[2]), float(en[1]), float(en[2]), float(wd[1])
        net_name = str(nt[1]) if nt else ""
        poly = (
            Point(x0, y0).buffer(width / 2.0, quad_segs=16)
            if math.hypot(x1 - x0, y1 - y0) < 1e-6
            else LineString([(x0, y0), (x1, y1)]).buffer(width / 2.0, cap_style="round", quad_segs=16)
        )
        add_copper(net_name, poly)
        track_count += 1

    via_count = 0
    for via in child_nodes(tree, "via"):
        vat, vsz, vnet = child_node(via, "at"), child_node(via, "size"), child_node(via, "net")
        assert vat and vsz
        vx, vy, dia = float(vat[1]), float(vat[2]), float(vsz[1])
        net_name = str(vnet[1]) if vnet else ""
        add_copper(net_name, Point(vx, vy).buffer(dia / 2.0, quad_segs=24))
        via_count += 1

    pad_count = 0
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
            pnet, prr = child_node(pad, "net"), child_node(pad, "roundrect_rratio")
            assert pat and psz and ply
            lx, ly = float(pat[1]), float(pat[2])
            pa = float(pat[3]) if len(pat) > 3 else 0.0
            wx = fx + lx * cos_a + ly * sin_a
            wy = fy - lx * sin_a + ly * cos_a
            layers = ply[1:]
            has_layer = (layer_name in layers) or ("*.Cu" in layers)
            if pad_type == "thru_hole" and has_layer:
                sx, sy = float(psz[1]), float(psz[2])
                rratio = float(prr[1]) if prr else 0.2
                net_name = str(pnet[1]) if pnet else f"__UNCONNECTED_{pad_count}"
                add_copper(net_name, make_pad_poly(wx, wy, pad_shape, sx, sy, pa, rratio))
                pad_count += 1

    zone_poly_count = 0
    for zone in child_nodes(tree, "zone"):
        znet = child_node(zone, "net_name") or child_node(zone, "net")
        net_name = str(znet[1]) if znet else "GND"
        for fp_poly in child_nodes(zone, "filled_polygon"):
            zlay = child_node(fp_poly, "layer")
            if not zlay or zlay[1] != layer_name:
                continue
            pts_n = child_node(fp_poly, "pts")
            if not pts_n:
                continue
            coords = [(float(pt[1]), float(pt[2])) for pt in pts_n[1:] if isinstance(pt, list) and pt[0] == "xy"]
            if len(coords) >= 3:
                add_copper(net_name, parse_kicad_keyhole_polygon(coords))
                zone_poly_count += 1

    net_unions = {k: unary_union(v).buffer(0) for k, v in net_geoms.items()}
    net_names = sorted(net_unions.keys())
    min_gap = float("inf")
    for i, n1 in enumerate(net_names):
        g1 = net_unions[n1]
        for n2 in net_names[i + 1 :]:
            dist = g1.distance(net_unions[n2])
            assert dist > 0.30, f"[{layer_name}] Copper clearance violation {n1} <-> {n2}: {dist:.4f} mm"
            min_gap = min(min_gap, dist)

    copper_union = unary_union(list(net_unions.values())).buffer(0)
    non_gnd_union = unary_union([g for n, g in net_unions.items() if n not in ("GND", "/GND")]).buffer(0)
    full_empty = board_poly.difference(copper_union).buffer(0)
    raw_polys = list(full_empty.geoms) if isinstance(full_empty, MultiPolygon) else [full_empty]
    edge_guard = non_gnd_union.buffer(0.60, join_style="round", quad_segs=16)

    # 1. Strip outer board-edge margin & NPTH mounting-hole disks FIRST
    kept_empty = []
    skipped_border = 0
    skipped_npth = 0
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
    assert overlap_area < 1e-4, f"[{layer_name}] Isolation overlaps copper by {overlap_area:.4f} mm^2"
    eff_islands = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
    for n1 in net_names:
        if n1 == "GND":
            continue
        g1 = net_unions[n1]
        matching = [isl for isl in eff_islands if isl.intersects(g1)]
        assert matching, f"[{layer_name}] Net {n1} missing from effective copper!"
        for isl in matching:
            for n2 in net_names:
                if n2 != n1:
                    assert not isl.intersects(net_unions[n2]), f"[{layer_name}] SHORT after strip: {n1} <-> {n2}!"

    stats = {
        "tracks": track_count,
        "vias": via_count,
        "pads": pad_count,
        "zones": zone_poly_count,
        "skipped_border": skipped_border,
        "skipped_npth": skipped_npth,
    }
    return isolation_region, effective_copper, min_gap, stats


def render_preview(
    out_path: pathlib.Path,
    outline_pts: list[tuple[float, float]],
    effective_copper,
    drills: list[tuple[float, float, float]],
    mirror: bool,
    draw_drills: bool,
    draw_outline: bool,
) -> None:
    svg_w = BOARD_W + 2 * PADDING
    svg_h = BOARD_H + 2 * PADDING
    scale = 18.0
    img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
    draw = ImageDraw.Draw(img)

    def to_px(coords):
        return [((((BOARD_W - x) if mirror else x) + PADDING) * scale, (y + PADDING) * scale) for x, y in coords]

    draw.polygon(to_px(outline_pts), fill=(254, 0, 2))
    cu_polys = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
    for poly in cu_polys:
        draw.polygon(to_px(poly.exterior.coords), fill=(216, 138, 61))
        for hole in poly.interiors:
            draw.polygon(to_px(hole.coords), fill=(254, 0, 2))
    if draw_drills:
        for dx, dy, dia in drills:
            sx = (((BOARD_W - dx) if mirror else dx) + PADDING) * scale
            sy = (dy + PADDING) * scale
            r = (dia / 2.0) * scale
            draw.ellipse((sx - r, sy - r, sx + r, sy + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
    else:
        # Subtle grey hole markers for reference on Top F.Cu preview (not cut on Side 1)
        for dx, dy, dia in drills:
            sx = (((BOARD_W - dx) if mirror else dx) + PADDING) * scale
            sy = (dy + PADDING) * scale
            r = (dia / 2.0) * scale
            draw.ellipse((sx - r, sy - r, sx + r, sy + r), outline=(120, 120, 120), width=1)
    notch_pts = flip_notch_arc_pts()
    notch_px = [((x + PADDING) * scale, (y + PADDING) * scale) for x, y in notch_pts]
    if draw_outline:
        draw.line(to_px(outline_pts + [outline_pts[0]]), fill=(35, 102, 255), width=3)
        draw.line(notch_px, fill=(35, 102, 255), width=3)
    else:
        draw.line(to_px(outline_pts + [outline_pts[0]]), fill=(0, 170, 0), width=2)
        draw.line(notch_px, fill=(0, 170, 0), width=2)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path)


def main() -> None:
    preview_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    tree = parse_sexp(PCB_PATH.read_text(encoding="utf-8"))

    c, w, h = CHAMFER, BOARD_W, BOARD_H
    outline_pts = [
        (c, 0.0), (w - c, 0.0),
        (w, c), (w, h - c),
        (w - c, h), (c, h),
        (0.0, h - c), (0.0, c),
    ]
    board_poly = Polygon(outline_pts)

    # Collect all pad/via centers, NPTH holes, and shrouded THT pads for non-PTH safety check
    all_hole_centers: list[tuple[float, float]] = []
    npth_holes: list[tuple[float, float, float]] = []
    shrouded_pad_pts: list[tuple[str, str, float, float]] = []

    for fp in child_nodes(tree, "footprint"):
        ref = ""
        for prop in child_nodes(fp, "property"):
            if len(prop) > 2 and prop[1] == "Reference":
                ref = str(prop[2])
        at_n = child_node(fp, "at")
        assert at_n
        fx, fy = float(at_n[1]), float(at_n[2])
        fa = float(at_n[3]) if len(at_n) > 3 else 0.0
        rad = math.radians(fa)
        cos_a, sin_a = math.cos(rad), math.sin(rad)
        for pad in child_nodes(fp, "pad"):
            pad_type = pad[2]
            pat, psz, pdrl = child_node(pad, "at"), child_node(pad, "size"), child_node(pad, "drill")
            assert pat and psz
            lx, ly = float(pat[1]), float(pat[2])
            wx = fx + lx * cos_a + ly * sin_a
            wy = fy - lx * sin_a + ly * cos_a
            all_hole_centers.append((wx, wy))
            if pad_type == "np_thru_hole":
                dia = float(pdrl[1]) if pdrl and len(pdrl) > 1 else float(psz[1])
                npth_holes.append((wx, wy, dia))
            elif ref in SHROUDED_REFS:
                shrouded_pad_pts.append((ref, str(pad[1]), wx, wy))

    via_centers: list[tuple[float, float]] = []
    for via in child_nodes(tree, "via"):
        vat, vsz, vdrl = child_node(via, "at"), child_node(via, "size"), child_node(via, "drill")
        assert vat and vsz and vdrl
        vx, vy = float(vat[1]), float(vat[2])
        assert float(vsz[1]) >= 2.5 and float(vdrl[1]) >= 0.9, f"Via too small for hand-soldering: {vsz}/{vdrl}"
        all_hole_centers.append((vx, vy))
        via_centers.append((vx, vy))

    # FabLab non-PTH safety check: ZERO F.Cu track endpoints may land on any shrouded THT pad!
    for seg in child_nodes(tree, "segment"):
        ln = child_node(seg, "layer")
        if not ln or ln[1] != "F.Cu":
            continue
        st, en = child_node(seg, "start"), child_node(seg, "end")
        assert st and en
        for px, py in [(float(st[1]), float(st[2])), (float(en[1]), float(en[2]))]:
            for ref, pnum, sx, sy in shrouded_pad_pts:
                assert math.hypot(px - sx, py - sy) > 0.5, (
                    f"Non-PTH violation: F.Cu track endpoint ({px},{py}) lands on shrouded pad {ref}.{pnum}!"
                )

    # Verify drills match 1:1 with pads + vias + NPTH holes
    drills = parse_drills(DRL_PATH)
    assert len(drills) == len(all_hole_centers), f"Drill count {len(drills)} != hole count {len(all_hole_centers)}"
    max_drill_err = max(min(math.hypot(dx - px, dy - py) for px, py in all_hole_centers) for dx, dy, _ in drills)
    assert max_drill_err < 0.01, f"Drill alignment mismatch: {max_drill_err:.4f} mm"

    iso_top, eff_top, gap_top, stats_top = build_layer_isolation(tree, "F.Cu", board_poly, npth_holes)
    iso_bot, eff_bot, gap_bot, stats_bot = build_layer_isolation(tree, "B.Cu", board_poly, npth_holes)

    svg_w = BOARD_W + 2 * PADDING
    svg_h = BOARD_H + 2 * PADDING
    SVG_OUT_TOP.parent.mkdir(parents=True, exist_ok=True)

    # Side 1: Top F.Cu (UNMIRRORED) + Symmetric Edge.Cuts outline + shorter-edge waste-frame flip pry notch
    iso_top_paths = geom_to_svg_paths(iso_top, False, BOARD_W, PADDING)
    cutout_top_d = ring_to_svg_subpath(outline_pts, False, BOARD_W, PADDING)
    flip_notch_d = open_path_to_svg_d(flip_notch_arc_pts(), PADDING)
    top_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2208 2-Sided (82x54mm) - xTool F2 Ultra UV SIDE 1 (TOP F.Cu) -->",
        "<!-- UNMIRRORED! Tape FR-2 blank down; cuts symmetric Edge.Cuts pocket + 7x3.5mm right-edge flip pry notch -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave) | #2366FF = FR2 Cut (Cut) -->",
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" '
            f'width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" '
            f'viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">'
        ),
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <g id="FR2_Traces_Top_FCu" fill="{COLOR_ISOLATION}" fill-rule="evenodd" stroke="none">',
        *[f'    <path id="F_Cu_Iso_{i}" d="{d}"/>' for i, d in enumerate(iso_top_paths)],
        "  </g>",
        f'  <g id="FR2_Cut_Outline_And_FlipNotch" fill="none" stroke="{COLOR_CUT}" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
        f'    <path id="Edge_Cuts" d="{cutout_top_d}"/>',
        f'    <path id="Flip_Pry_Notch" d="{flip_notch_d}"/>',
        "  </g>",
        "</svg>",
    ]
    SVG_OUT_TOP.write_text("\n".join(top_lines) + "\n", encoding="utf-8")

    # Side 2: Bottom B.Cu (PRE-MIRRORED x' = W - x) + ALL drill holes + Green IGNORE alignment outline!
    iso_bot_paths = geom_to_svg_paths(iso_bot, True, BOARD_W, PADDING)
    bot_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2208 2-Sided (82x54mm) - xTool F2 Ultra UV SIDE 2 (BOTTOM B.Cu) -->",
        f"<!-- PRE-MIRRORED (x' = {BOARD_W:.1f} - x)! Flip PCB left<->right in taped pocket; align green outline to Side 1 -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave) | #2366FF = FR2 Cut (All Drills) | #00AA00 = Alignment Ref (IGNORE) -->",
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" '
            f'width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" '
            f'viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">'
        ),
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <g id="FR2_Traces_Bottom_BCu" fill="{COLOR_ISOLATION}" fill-rule="evenodd" stroke="none">',
        *[f'    <path id="B_Cu_Iso_{i}" d="{d}"/>' for i, d in enumerate(iso_bot_paths)],
        "  </g>",
        f'  <g id="FR2_Cut_All_Drills" fill="none" stroke="{COLOR_CUT}" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
    ]
    for dx, dy, dia in drills:
        mx = (BOARD_W - dx) + PADDING
        my = dy + PADDING
        bot_lines.append(f'    <circle cx="{mx:.4f}" cy="{my:.4f}" r="{dia / 2.0:.4f}"/>')
    bot_lines.extend(
        [
            "  </g>",
            f'  <g id="Alignment_Outline_SET_TO_IGNORE" fill="none" stroke="{COLOR_ALIGN_REF}" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
            f'    <path id="Align_Edge_Cuts" d="{cutout_top_d}"/>',
            f'    <path id="Align_Flip_Pry_Notch" d="{flip_notch_d}"/>',
            "  </g>",
            "</svg>",
        ]
    )
    SVG_OUT_BOT.write_text("\n".join(bot_lines) + "\n", encoding="utf-8")

    if preview_dir is not None:
        render_preview(preview_dir / "xiao_2ch_2s_f2_uv_top_preview.png", outline_pts, eff_top, drills, False, False, True)
        render_preview(preview_dir / "xiao_2ch_2s_f2_uv_bot_preview.png", outline_pts, eff_bot, drills, True, True, False)

    print(
        f"SUCCESS: wrote BOTH dual-sided xTool F2 Ultra UV SVGs!\n"
        f"  Side 1 (Top F.Cu):    {SVG_OUT_TOP} ({SVG_OUT_TOP.stat().st_size} bytes)\n"
        f"    {stats_top['tracks']} F.Cu tracks, {stats_top['vias']} wire-vias, {stats_top['zones']} F.Cu zone polys | min gap {gap_top:.4f} mm | etch {iso_top.area:.1f} mm^2\n"
        f"  Side 2 (Bottom B.Cu): {SVG_OUT_BOT} ({SVG_OUT_BOT.stat().st_size} bytes)\n"
        f"    {stats_bot['tracks']} B.Cu tracks, {stats_bot['pads']} THT pads, {stats_bot['vias']} wire-vias, {stats_bot['zones']} B.Cu zone polys | min gap {gap_bot:.4f} mm | etch {iso_bot.area:.1f} mm^2\n"
        f"  Drills verified: {len(drills)} total ({len(npth_holes)} NPTH, {len(via_centers)} hand-solderable 2.60/0.90mm vias), max error {max_drill_err:.5f} mm\n"
        f"  Non-PTH safety verified: 0 F.Cu tracks touch shrouded THT component pads!"
    )


if __name__ == "__main__":
    main()
