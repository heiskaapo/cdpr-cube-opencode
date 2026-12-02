"""Generate a colour-grouped, horizontally pre-mirrored xTool Studio SVG for the
Aalto FabLab xTool F2 Ultra UV laser directly from cdpr_driver_board.kicad_pcb
and cdpr_driver_board.drl.

Run with:
    uv run --with shapely --with pillow python pcb/scripts/generate_f2_uv_svg.py

Output:
    pcb/fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg
        - #FE0002 (Red, filled evenodd): B.Cu copper isolation trenches -> xTool Studio "Engrave" (FR2 Traces)
        - #2366FF (Blue, hairline stroke): 156 drill holes + chamfered 120x92mm cutout -> xTool Studio "Cut" (FR2 Cut)
        - Already horizontally mirrored (x' = 120.0 - x) for copper-side-up B.Cu laser engraving!
"""

from __future__ import annotations

import argparse
import math
import pathlib
import re
from typing import Any

from PIL import Image, ImageDraw
from shapely import affinity
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import polygonize, unary_union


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
    """Reconstruct a KiCad filled_polygon that encodes interior holes via zero-width keyhole bridges.

    Polygonizes all boundary edges (after canceling exact antiparallel bridges) and selects
    elementary faces whose representative point has odd ray-casting parity against the raw ring.
    """
    if len(coords) < 3:
        return Polygon()
    pts = list(coords)
    if pts[0] != pts[-1]:
        pts.append(pts[0])

    # Cancel exact antiparallel keyhole bridge segments (a->b paired with b->a)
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

    kept = []
    for f in faces:
        pt = f.representative_point()
        if _point_in_ring_evenodd(pt.x, pt.y, coords):
            kept.append(f)
    return unary_union(kept).buffer(0) if kept else Polygon()

ROOT = pathlib.Path(__file__).resolve().parent.parent
PCB_PATH = ROOT / "kicad" / "cdpr_driver_board.kicad_pcb"
DRL_PATH = ROOT / "fab" / "gerbers" / "cdpr_driver_board.drl"
SVG_OUT = ROOT / "fab" / "xtool_f2_uv" / "cdpr_driver_board_f2_uv.svg"

BOARD_W = 120.0
BOARD_H = 92.0
CHAMFER = 2.5
PADDING = 5.0

# Exact xTool Studio palette colors from EasyCAM5000 export/profiles/xtoolstudio.json
COLOR_ISOLATION = "#FE0002"
COLOR_CUT = "#2366FF"


def parse_sexp(text: str) -> list[Any]:
    """Minimal fast KiCad S-expression parser."""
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
    """Create a Shapely polygon for a KiCad pad in world coordinates (Y-down)."""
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
    else:  # rect
        poly = box(-sx / 2.0, -sy / 2.0, sx / 2.0, sy / 2.0)

    # KiCad CCW rotation in Y-down coordinates equals clockwise rotation in Y-up (-angle_deg)
    if abs(angle_deg) > 1e-6:
        poly = affinity.rotate(poly, -angle_deg, origin=(0.0, 0.0))
    return affinity.translate(poly, xoff=cx, yoff=cy)


def parse_drills(drl_path: pathlib.Path) -> list[tuple[float, float, float]]:
    """Parse Excellon metric drill file -> list of (x_mm, y_mm_kicad, dia_mm)."""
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
            x = float(m_xy.group(1))
            y = -float(m_xy.group(2))  # Excellon Y is negated relative to KiCad Y-down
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


def geom_to_svg_path_d(geom, mirror_w: float, pad: float) -> str:
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    subpaths = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        subpaths.append(ring_to_svg_subpath(poly.exterior.coords, mirror_w, pad))
        for interior in poly.interiors:
            subpaths.append(ring_to_svg_subpath(interior.coords, mirror_w, pad))
    return " ".join(subpaths)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate xTool F2 Ultra UV SVG from KiCad PCB.")
    parser.add_argument(
        "--preview",
        type=pathlib.Path,
        default=None,
        help="Optional path to save a high-res PNG verification preview.",
    )
    args = parser.parse_args()

    tree = parse_sexp(PCB_PATH.read_text(encoding="utf-8"))

    # 1. Board outline polygon (120 x 92 mm chamfered)
    c, w, h = CHAMFER, BOARD_W, BOARD_H
    outline_pts = [
        (c, 0.0), (w - c, 0.0),
        (w, c), (w, h - c),
        (w - c, h), (c, h),
        (0.0, h - c), (0.0, c),
    ]
    board_poly = Polygon(outline_pts)

    # 2. Collect all B.Cu copper geometry grouped by net (for verification) and total union
    net_geoms: dict[str, list[Polygon]] = {}
    all_pad_centers: list[tuple[float, float]] = []

    def add_copper(net_name: str, poly: Polygon) -> None:
        if not poly.is_empty:
            net_geoms.setdefault(net_name, []).append(poly)

    # 2a. Tracks on B.Cu
    track_count = 0
    for seg in child_nodes(tree, "segment"):
        layer_n = child_node(seg, "layer")
        if not layer_n or layer_n[1] != "B.Cu":
            continue
        st = child_node(seg, "start")
        en = child_node(seg, "end")
        wd = child_node(seg, "width")
        nt = child_node(seg, "net")
        assert st and en and wd
        x0, y0 = float(st[1]), float(st[2])
        x1, y1 = float(en[1]), float(en[2])
        width = float(wd[1])
        net_name = str(nt[1]) if nt else ""
        if math.hypot(x1 - x0, y1 - y0) < 1e-6:
            poly = Point(x0, y0).buffer(width / 2.0, quad_segs=16)
        else:
            poly = LineString([(x0, y0), (x1, y1)]).buffer(width / 2.0, cap_style="round", quad_segs=16)
        add_copper(net_name, poly)
        track_count += 1

    # 2b. Footprint THT pads (copper on B.Cu / *.Cu) and NPTH mounting holes
    pad_count = 0
    npth_holes: list[tuple[float, float, float]] = []
    for fp in child_nodes(tree, "footprint"):
        at_n = child_node(fp, "at")
        assert at_n
        fx, fy = float(at_n[1]), float(at_n[2])
        fa = float(at_n[3]) if len(at_n) > 3 else 0.0
        rad = math.radians(fa)
        cos_a, sin_a = math.cos(rad), math.sin(rad)

        for pad in child_nodes(fp, "pad"):
            pad_type = pad[2]
            pad_shape = pad[3]
            pat = child_node(pad, "at")
            psz = child_node(pad, "size")
            ply = child_node(pad, "layers")
            pnet = child_node(pad, "net")
            prr = child_node(pad, "roundrect_rratio")
            pdrl = child_node(pad, "drill")
            assert pat and psz and ply
            lx, ly = float(pat[1]), float(pat[2])
            pa = float(pat[3]) if len(pat) > 3 else 0.0
            # KiCad local->world rotation (CCW in Y-down)
            wx = fx + lx * cos_a + ly * sin_a
            wy = fy - lx * sin_a + ly * cos_a
            all_pad_centers.append((wx, wy))

            layers = ply[1:]
            has_bcu = ("B.Cu" in layers) or ("*.Cu" in layers)
            if pad_type == "np_thru_hole":
                dia = float(pdrl[1]) if pdrl and len(pdrl) > 1 else float(psz[1])
                npth_holes.append((wx, wy, dia))
            elif pad_type == "thru_hole" and has_bcu:
                sx, sy = float(psz[1]), float(psz[2])
                rratio = float(prr[1]) if prr else 0.2
                net_name = str(pnet[1]) if pnet else f"__UNCONNECTED_{pad_count}"
                add_copper(net_name, make_pad_poly(wx, wy, pad_shape, sx, sy, pa, rratio))
                pad_count += 1

    # 2c. Filled zones on B.Cu
    zone_poly_count = 0
    for zone in child_nodes(tree, "zone"):
        znet = child_node(zone, "net_name")
        net_name = str(znet[1]) if znet else "/GND"
        for fp_poly in child_nodes(zone, "filled_polygon"):
            zlay = child_node(fp_poly, "layer")
            if not zlay or zlay[1] != "B.Cu":
                continue
            pts_n = child_node(fp_poly, "pts")
            if not pts_n:
                continue
            coords = [(float(pt[1]), float(pt[2])) for pt in pts_n[1:] if isinstance(pt, list) and pt[0] == "xy"]
            if len(coords) >= 3:
                poly = parse_kicad_keyhole_polygon(coords)
                add_copper(net_name, poly)
                zone_poly_count += 1

    # 3. Verify drills match footprint pads/holes 1:1
    drills = parse_drills(DRL_PATH)
    assert len(drills) == len(all_pad_centers), f"Drill count {len(drills)} != pad/hole count {len(all_pad_centers)}"
    max_drill_err = 0.0
    for dx, dy, _ in drills:
        dmin = min(math.hypot(dx - px, dy - py) for px, py in all_pad_centers)
        max_drill_err = max(max_drill_err, dmin)
    assert max_drill_err < 0.01, f"Drill alignment mismatch: {max_drill_err:.4f} mm"

    # 4. Verify zero copper shorts between distinct nets
    net_unions = {k: unary_union(v).buffer(0) for k, v in net_geoms.items()}
    net_names = sorted(net_unions.keys())
    min_gap = float("inf")
    for i, n1 in enumerate(net_names):
        g1 = net_unions[n1]
        for n2 in net_names[i + 1 :]:
            g2 = net_unions[n2]
            dist = g1.distance(g2)
            assert dist > 0.30, f"Copper clearance violation between {n1} and {n2}: {dist:.4f} mm"
            min_gap = min(min_gap, dist)

    # 5. Build copper union & isolation ablation region (board interior minus all B.Cu copper),
    #    then strip the outer edge margin and NPTH corner mounting holes so FR2 Cut cuts them
    #    straight through without wasting UV laser engraving time on board edges or waste slugs.
    copper_union = unary_union(list(net_unions.values())).buffer(0)
    raw_isolation = board_poly.difference(copper_union).buffer(0)
    raw_polys = list(raw_isolation.geoms) if isinstance(raw_isolation, MultiPolygon) else [raw_isolation]
    kept_iso = []
    skipped_border = 0
    skipped_npth = 0
    for poly in raw_polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        # Skip the outer perimeter margin (GND pour runs cleanly to the FR2 Cut edge)
        if poly.distance(board_poly.boundary) < 0.05:
            skipped_border += 1
            continue
        # Skip NPTH corner mounting-hole clearance disks (FR2 Cut cuts straight through)
        c_pt = poly.centroid
        if any(math.hypot(c_pt.x - hx, c_pt.y - hy) < (dia / 2.0 + 0.6) and poly.area < math.pi * (dia / 2.0 + 0.6) ** 2 for hx, hy, dia in npth_holes):
            skipped_npth += 1
            continue
        kept_iso.append(poly)
    isolation_region = unary_union(kept_iso).buffer(0)
    effective_copper = board_poly.difference(isolation_region).buffer(0)

    # Sanity: isolation region must not clip any net's copper, and effective copper must preserve
    # every single non-GND net as an isolated island with zero shorts to GND or other nets!
    overlap_area = isolation_region.intersection(copper_union).area
    assert overlap_area < 1e-4, f"Isolation overlaps copper by {overlap_area:.4f} mm^2"
    eff_islands = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
    for n1 in net_names:
        g1 = net_unions[n1]
        if n1 == "/GND":
            continue
        # Every non-GND net must only touch its own island(s) and never bridge to GND or another net
        matching = [isl for isl in eff_islands if isl.intersects(g1)]
        assert matching, f"Net {n1} missing from effective copper!"
        for isl in matching:
            for n2 in net_names:
                if n2 != n1:
                    assert not isl.intersects(net_unions[n2]), f"SHORT after border/hole strip: {n1} bridged to {n2}!"

    # 6. Write exact xTool Studio colour-grouped SVG (pre-mirrored horizontally!)
    svg_w = BOARD_W + 2 * PADDING
    svg_h = BOARD_H + 2 * PADDING
    iso_d = geom_to_svg_path_d(isolation_region, BOARD_W, PADDING)
    cutout_d = ring_to_svg_subpath(outline_pts, BOARD_W, PADDING)

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        "<!-- CDPR Cube 4x TMC2208 Driver Board (Rev 2.0) - xTool F2 Ultra UV FR-2 PCB -->",
        "<!-- Pre-mirrored horizontally (x' = 120.0 - x) for bottom-copper (B.Cu) copper-side-up engraving -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave) | #2366FF = FR2 Cut (Cut) -->",
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" '
            f'width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" '
            f'viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">'
        ),
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <g id="FR2_Traces_Isolation" fill="{COLOR_ISOLATION}" fill-rule="evenodd" stroke="none">',
        f'    <path id="B_Cu_Isolation" d="{iso_d}"/>',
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

    preview_msg = ""
    if args.preview is not None:
        # 7. Render a crisp high-res PNG verification preview (gold=copper kept, red=laser ablated, blue=drills+cutout)
        scale = 16.0  # px per mm -> 2080 x 1632 px
        img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
        draw = ImageDraw.Draw(img)

        def to_px(coords):
            return [(((BOARD_W - x) + PADDING) * scale, (y + PADDING) * scale) for x, y in coords]

        # Draw copper substrate (gold-amber) for effective kept copper, red ONLY where isolation_region engraves!
        draw.polygon(to_px(outline_pts), fill=(254, 0, 2))
        cu_polys = list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
        for poly in cu_polys:
            draw.polygon(to_px(poly.exterior.coords), fill=(216, 138, 61))
            for hole in poly.interiors:
                draw.polygon(to_px(hole.coords), fill=(254, 0, 2))

        # Draw drills and cutout in crisp blue
        for dx, dy, dia in drills:
            mx = ((BOARD_W - dx) + PADDING) * scale
            my = (dy + PADDING) * scale
            r = (dia / 2.0) * scale
            draw.ellipse((mx - r, my - r, mx + r, my + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
        cut_px = to_px(outline_pts + [outline_pts[0]])
        draw.line(cut_px, fill=(35, 102, 255), width=3)

        args.preview.parent.mkdir(parents=True, exist_ok=True)
        img.save(args.preview)
        preview_msg = f"\n  Preview saved to: {args.preview}"

    print(
        f"SUCCESS: wrote {SVG_OUT} ({SVG_OUT.stat().st_size} bytes)\n"
        f"  Parsed: {track_count} B.Cu tracks, {pad_count} THT pads, {zone_poly_count} B.Cu zone polygons, {len(drills)} drills ({len(npth_holes)} NPTH)\n"
        f"  Stripped border polygons: {skipped_border} | Stripped NPTH hole etch disks: {skipped_npth}\n"
        f"  Drill alignment max error: {max_drill_err:.5f} mm\n"
        f"  Minimum net-to-net copper clearance: {min_gap:.4f} mm (0 shorts verified on effective copper)\n"
        f"  Copper kept: {effective_copper.area:.1f} mm^2 | Isolation engraved (#FE0002): {isolation_region.area:.1f} mm^2"
        f"{preview_msg}"
    )


if __name__ == "__main__":
    main()
