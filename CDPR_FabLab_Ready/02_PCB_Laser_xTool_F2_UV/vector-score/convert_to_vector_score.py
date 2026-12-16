"""Convert the CDPR-robot xTool F2 Ultra UV filled-Engrave PCB SVGs into
contour-following concentric vector Score SVGs.

Reads every *.svg in the parent folder (CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/) and writes
matching *_vector.svg files into this subfolder (vector-score/), preserving all
dimensions, mirroring, drills, Edge.Cuts, flip-notch, and alignment layers
verbatim while replacing the filled #FE0002 Engrave polygons with unfilled
concentric vector Score paths (fill="none" stroke="#FE0002").

Run with:
    uv run --with shapely --with pillow python convert_to_vector_score.py
"""

from __future__ import annotations

import math
import pathlib
import re
import sys
import xml.etree.ElementTree as ET

from shapely.geometry import LineString, MultiLineString, MultiPolygon, Polygon
from shapely.ops import linemerge, unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
SRC_DIR = SCRIPT_DIR.parent
OUT_DIR = SCRIPT_DIR

# Laser vector Score geometry parameters (mm)
FIRST_OFFSET = 0.020   # Initial inward offset from copper/moat edge (>= half kerf + simplify tol)
RING_PITCH = 0.028     # Step between concentric rings (overlaps ~0.03-0.04 mm UV kerf)
SIMPLIFY_TOL = 0.004   # Polyline simplification tolerance (mm; 5x finer than 0.02 mm UV spot)
VERIFY_KERF = 0.032    # Conservative UV laser kerf width for isolation verification (mm)
MIN_VANISHED_LEN = 0.15  # Ignore microscopic corner specks (<0.15 mm perimeter) in half-step fill

SVG_NS = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG_NS)


def parse_svg_evenodd_path(d: str) -> Polygon | MultiPolygon:
    """Parse an SVG M/L/Z path using SVG evenodd fill semantics into a Shapely polygon."""
    subpaths = re.findall(r"M[^M]+", d)
    geom = Polygon()
    for sp in subpaths:
        coords = [(float(x), float(y)) for x, y in re.findall(r"([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)", sp)]
        if len(coords) < 3:
            continue
        poly = Polygon(coords).buffer(0)
        if poly.is_empty or poly.area < 1e-8:
            continue
        geom = geom.symmetric_difference(poly).buffer(0)
    return geom


def _extract_linestrings(geom) -> list[LineString]:
    if geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom] if geom.length > 1e-4 else []
    if isinstance(geom, MultiLineString):
        merged = linemerge(geom)
        if isinstance(merged, LineString):
            return [merged] if merged.length > 1e-4 else []
        return [ls for ls in merged.geoms if ls.length > 1e-4]
    if hasattr(geom, "geoms"):
        out: list[LineString] = []
        for g in geom.geoms:
            out.extend(_extract_linestrings(g))
        return out
    return []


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
            for hole in p.interiors:
                out.append(LineString(hole.coords))
    return out


def generate_concentric_inward_rings(iso_poly: Polygon | MultiPolygon) -> list[LineString]:
    """Fill an isolation moat polygon with concentric inward-stepped vector Score loops.

    Adds a targeted half-step pass whenever a narrow channel vanishes between steps
    so that center-to-center spacing never exceeds RING_PITCH (< VERIFY_KERF).
    """
    rings: list[LineString] = []
    d = FIRST_OFFSET
    er_curr = iso_poly.buffer(-d, join_style="round", quad_segs=16).buffer(0)

    while not er_curr.is_empty:
        rings.extend(_poly_boundary_lines(er_curr))

        d_next = d + RING_PITCH
        er_next = iso_poly.buffer(-d_next, join_style="round", quad_segs=16).buffer(0)

        # Catch any narrow sub-channel that vanished between d and d_next
        if er_next.is_empty:
            vanished = er_curr
        else:
            vanished = er_curr.difference(er_next.buffer(RING_PITCH + 0.005, join_style="round", quad_segs=8)).buffer(0)

        if not vanished.is_empty and vanished.area > 5e-4:
            mid = vanished.buffer(-(RING_PITCH / 2.0), join_style="round", quad_segs=10).buffer(0)
            if not mid.is_empty:
                rings.extend([ls for ls in _poly_boundary_lines(mid) if ls.length >= MIN_VANISHED_LEN])

        d = d_next
        er_curr = er_next

    return rings


def linestring_to_svg_d(ls: LineString) -> str:
    pts = list(ls.coords)
    is_closed = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6
    if is_closed:
        pts = pts[:-1]
    parts = [f"{'M' if i == 0 else 'L'}{x:.4f},{y:.4f}" for i, (x, y) in enumerate(pts)]
    return " ".join(parts) + (" Z" if is_closed else "")


def render_preview(
    preview_path: pathlib.Path,
    width_mm: float,
    height_mm: float,
    board_poly: Polygon | None,
    iso_poly: Polygon | MultiPolygon,
    rings: list[LineString],
    root: ET.Element,
) -> None:
    from PIL import Image, ImageDraw

    scale = 20.0
    img = Image.new("RGB", (int(round(width_mm * scale)), int(round(height_mm * scale))), (245, 245, 245))
    draw = ImageDraw.Draw(img)

    def to_px(coords):
        return [(x * scale, y * scale) for x, y in coords]

    if board_poly is not None and not board_poly.is_empty:
        draw.polygon(to_px(board_poly.exterior.coords), fill=(215, 145, 65))

    iso_list = list(iso_poly.geoms) if isinstance(iso_poly, MultiPolygon) else ([iso_poly] if not iso_poly.is_empty else [])
    for p in iso_list:
        draw.polygon(to_px(p.exterior.coords), fill=(245, 225, 210))
        for h in p.interiors:
            draw.polygon(to_px(h.coords), fill=(215, 145, 65))

    for ls in rings:
        draw.line(to_px(ls.coords), fill=(254, 0, 2), width=1)

    for g in root.findall(f"{{{SVG_NS}}}g"):
        stroke = g.attrib.get("stroke", "").upper()
        if stroke not in ("#2366FF", "#00AA00"):
            continue
        col = (35, 102, 255) if stroke == "#2366FF" else (0, 170, 0)
        for el in g:
            tag = el.tag.split("}")[-1]
            if tag == "circle":
                cx = float(el.attrib["cx"]) * scale
                cy = float(el.attrib["cy"]) * scale
                r = float(el.attrib["r"]) * scale
                draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(255, 255, 255), outline=col, width=2)
            elif tag == "path":
                pts = [(float(x), float(y)) for x, y in re.findall(r"([+-]?\d+(?:\.\d+)?),([+-]?\d+(?:\.\d+)?)", el.attrib["d"])]
                if len(pts) >= 2:
                    px_pts = to_px(pts)
                    if "Z" in el.attrib["d"]:
                        px_pts.append(px_pts[0])
                    draw.line(px_pts, fill=col, width=2)

    preview_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(preview_path)


def convert_svg(src_path: pathlib.Path, preview_dir: pathlib.Path | None = None) -> pathlib.Path:
    raw_text = src_path.read_text(encoding="utf-8")
    root = ET.fromstring(raw_text)

    # Extract leading comment lines to preserve metadata headers
    header_comments = [
        line.strip()
        for line in raw_text.splitlines()
        if line.strip().startswith("<!--") and line.strip().endswith("-->")
    ]
    updated_comments = [
        c.replace("FR2 Traces (Engrave)", "FR2 Traces (Score, concentric vector paths)")
        .replace("copper-side-up engraving", "copper-side-up vector scoring")
        for c in header_comments
    ]

    # Locate the filled #FE0002 isolation group and board outline
    iso_group = None
    other_groups: list[ET.Element] = []
    board_poly: Polygon | None = None

    for g in root.findall(f"{{{SVG_NS}}}g"):
        fill = g.attrib.get("fill", "").upper()
        if fill == "#FE0002":
            iso_group = g
        else:
            other_groups.append(g)
            for p_el in g.findall(f"{{{SVG_NS}}}path"):
                pid = p_el.attrib.get("id", "")
                if "Edge_Cuts" in pid or "Outline" in pid or board_poly is None:
                    cand = parse_svg_evenodd_path(p_el.attrib["d"])
                    if isinstance(cand, Polygon) and (board_poly is None or cand.area > board_poly.area):
                        board_poly = cand

    assert iso_group is not None, f"No #FE0002 filled group found in {src_path.name}"

    # Reconstruct exact isolation polygon from the original SVG
    iso_geoms = [parse_svg_evenodd_path(p.attrib["d"]) for p in iso_group.findall(f"{{{SVG_NS}}}path")]
    iso_poly = unary_union([g for g in iso_geoms if not g.is_empty]).buffer(0)

    # Generate concentric inward vector Score paths
    rings = generate_concentric_inward_rings(iso_poly)
    total_len = sum(ls.length for ls in rings)

    # Verify isolation against original kept copper using conservative UV laser kerf
    ablated = unary_union(
        [ls.buffer(VERIFY_KERF / 2.0, cap_style="round", join_style="round", quad_segs=6) for ls in rings]
    ).buffer(0)

    assert board_poly is not None, f"Could not determine board outline in {src_path.name}"
    orig_copper = board_poly.difference(iso_poly).buffer(0)
    copper_undercut = ablated.intersection(orig_copper).area
    assert copper_undercut < 1e-4, f"{src_path.name}: copper undercut {copper_undercut:.5f} mm^2!"

    # Verify 0 shorts between ANY original copper islands
    orig_islands = list(orig_copper.geoms) if isinstance(orig_copper, MultiPolygon) else [orig_copper]
    orig_islands = [isl for isl in orig_islands if isl.area > 0.02]
    rem_copper = board_poly.difference(ablated).buffer(0)
    rem_islands = list(rem_copper.geoms) if isinstance(rem_copper, MultiPolygon) else [rem_copper]
    for i, g1 in enumerate(orig_islands):
        matches = [r for r in rem_islands if r.intersects(g1)]
        assert len(matches) == 1, f"{src_path.name}: copper island {i} fragmented into {len(matches)} pieces!"
        r = matches[0]
        for j, g2 in enumerate(orig_islands):
            if j > i:
                assert not r.intersects(g2), f"{src_path.name}: SHORT between copper islands {i} and {j}!"

    uncut_moat = iso_poly.difference(ablated).area
    # Only the outer 0.003 mm perimeter skin (FIRST_OFFSET - VERIFY_KERF/2) should remain un-ablated
    uncut_ratio_pct = (uncut_moat / iso_poly.area) * 100.0 if iso_poly.area > 0 else 0.0

    # Serialize new pure-vector Score SVG
    w_attr = root.attrib["width"]
    h_attr = root.attrib["height"]
    vb_attr = root.attrib["viewBox"]
    width_mm = float(w_attr.replace("mm", ""))
    height_mm = float(h_attr.replace("mm", ""))
    group_id = iso_group.attrib.get("id", "FR2_Traces_Isolation") + "_Vector_Score"

    out_lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        *updated_comments,
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w_attr}" height="{h_attr}" viewBox="{vb_attr}" version="1.1">',
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        (
            f'  <g id="{group_id}" fill="none" stroke="#FE0002" '
            f'stroke-width="0.02" stroke-linecap="round" stroke-linejoin="round">'
        ),
        *[f'    <path id="Vec_Ring_{i}" d="{linestring_to_svg_d(ls)}"/>' for i, ls in enumerate(rings)],
        "  </g>",
    ]

    # Preserve all other groups (drills, Edge_Cuts, flip notch, alignment outline) verbatim
    for g in other_groups:
        attrs = " ".join(f'{k}="{v}"' for k, v in g.attrib.items())
        out_lines.append(f"  <g {attrs}>")
        for el in g:
            tag = el.tag.split("}")[-1]
            eattrs = " ".join(f'{k}="{v}"' for k, v in el.attrib.items())
            out_lines.append(f"    <{tag} {eattrs}/>")
        out_lines.append("  </g>")

    out_lines.append("</svg>")

    out_path = OUT_DIR / f"{src_path.stem}_vector.svg"
    out_path.write_text("\n".join(out_lines) + "\n", encoding="utf-8")

    if preview_dir is not None:
        render_preview(preview_dir / f"{out_path.stem}_preview.png", width_mm, height_mm, board_poly, iso_poly, rings, root)

    print(
        f"OK: {out_path.name} ({out_path.stat().st_size:,} bytes)\n"
        f"  Rings: {len(rings)} | Path length: {total_len:.1f} mm | Moat area: {iso_poly.area:.1f} mm^2\n"
        f"  Verified ({VERIFY_KERF:.3f} mm kerf): undercut={copper_undercut:.5f} mm^2, "
        f"0 shorts across {len(orig_islands)} copper islands, residual skin={uncut_ratio_pct:.1f}%"
    )
    return out_path


def main() -> None:
    preview_dir = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    src_svgs = sorted(SRC_DIR.glob("*.svg"))
    assert src_svgs, f"No *.svg files found in {SRC_DIR}"
    for src in src_svgs:
        convert_svg(src, preview_dir=preview_dir)


if __name__ == "__main__":
    main()
