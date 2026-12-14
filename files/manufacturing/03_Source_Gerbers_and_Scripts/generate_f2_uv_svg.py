"""Generate a pure-vector, colour-grouped xTool Studio SVG for the
Aalto FabLab xTool F2 Ultra UV laser directly from KiCad Gerber + Excellon
drill files (RLCarPCBToshiba).

Run with:
    uv run --with shapely --with pillow python generate_f2_uv_svg.py

Outputs:
    ../01_PCB_Laser_xTool_F2_UV/RLCarPCBToshiba_f2_uv.svg
        - #FE0002 (Red, filled evenodd): F.Cu copper isolation -> xTool Studio "Engrave" (FR2 Traces)
        - #2366FF (Blue, hairline stroke): drill holes + Edge.Cuts outline -> xTool Studio "Cut" (FR2 Cut)
        - UNMIRRORED for top-copper (F.Cu) SMD + THT laser engraving!
    ../02_PCB_Order_Gerbers/RLCarPCBToshiba_gerbers.zip
    ./RLCarPCBToshiba_f2_uv_preview.png
    ./RLCarPCBToshiba_f2_uv_preview.html
"""

from __future__ import annotations

import math
import pathlib
import re
import zipfile
from typing import Any

from PIL import Image, ImageDraw
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
MFG_ROOT = SCRIPT_DIR.parent
FILES_ROOT = MFG_ROOT.parent

FCU_GBR = FILES_ROOT / "RLCarPCBToshiba-F_Cu.gbr"
EDGE_GBR = FILES_ROOT / "RLCarPCBToshiba-Edge_Cuts.gbr"
DRL_FILE = FILES_ROOT / "RLCarPCBToshiba.drl"

SVG_OUT = MFG_ROOT / "01_PCB_Laser_xTool_F2_UV" / "RLCarPCBToshiba_f2_uv.svg"
ZIP_OUT = MFG_ROOT / "02_PCB_Order_Gerbers" / "RLCarPCBToshiba_gerbers.zip"
PREVIEW_PNG = SCRIPT_DIR / "RLCarPCBToshiba_f2_uv_preview.png"
PREVIEW_HTML = SCRIPT_DIR / "RLCarPCBToshiba_f2_uv_preview.html"

PADDING = 5.0
MOAT_WIDTH = 0.55
SLIVER_MIN_AREA = 4.0
SLIVER_MIN_HALF_WIDTH = 0.40

COLOR_ISOLATION = "#FE0002"
COLOR_CUT = "#2366FF"


def _parse_coord(raw: str, decimals: int) -> float:
    return int(raw) / (10**decimals)


def _sample_arc_gerber(
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    i_off: float,
    j_off: float,
    clockwise: bool,
    seg_per_quad: int = 16,
) -> list[tuple[float, float]]:
    """Sample a Gerber G02 (CW) / G03 (CCW) arc in Gerber Y-up coordinates."""
    cx = x0 + i_off
    cy = y0 + j_off
    r = math.hypot(x0 - cx, y0 - cy)
    if r < 1e-9:
        return [(x1, y1)]
    a0 = math.atan2(y0 - cy, x0 - cx)
    a1 = math.atan2(y1 - cy, x1 - cx)
    if clockwise:
        delta = a1 - a0
        if delta >= -1e-9:
            delta -= 2.0 * math.pi
    else:
        delta = a1 - a0
        if delta <= 1e-9:
            delta += 2.0 * math.pi
    steps = max(2, int(math.ceil(abs(delta) / (math.pi / 2.0) * seg_per_quad)))
    pts: list[tuple[float, float]] = []
    for k in range(1, steps):
        a = a0 + delta * (k / steps)
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    pts.append((x1, y1))
    return pts


def _make_aperture_poly(ap: dict[str, Any], cx: float, cy: float) -> Polygon:
    """Create aperture flash geometry in KiCad Y-down coordinates."""
    kind = ap["kind"]
    if kind == "C":
        return Point(cx, cy).buffer(ap["d"] / 2.0, quad_segs=24)
    if kind == "R":
        hx, hy = ap["w"] / 2.0, ap["h"] / 2.0
        return box(cx - hx, cy - hy, cx + hx, cy + hy)
    if kind == "O":
        w, h = ap["w"], ap["h"]
        if abs(w - h) < 1e-6:
            return Point(cx, cy).buffer(w / 2.0, quad_segs=24)
        if w > h:
            half = (w - h) / 2.0
            return LineString([(cx - half, cy), (cx + half, cy)]).buffer(h / 2.0, cap_style="round", quad_segs=24)
        half = (h - w) / 2.0
        return LineString([(cx, cy - half), (cx, cy + half)]).buffer(w / 2.0, cap_style="round", quad_segs=24)
    raise ValueError(f"Unsupported aperture kind: {ap}")


def parse_gerber(path: pathlib.Path) -> dict[str, Any]:
    """Parse RS-274X Gerber into Shapely geometries in KiCad Y-down mm coordinates."""
    text = path.read_text(encoding="utf-8")
    x_dec = 6
    y_dec = 6
    unit_scale = 1.0  # mm
    apertures: dict[int, dict[str, Any]] = {}
    ap_functions: dict[int, str] = {}

    cur_ap: int | None = None
    cur_func = ""
    interp = "G01"
    in_region = False
    region_pts: list[tuple[float, float]] = []

    cx, cy = 0.0, 0.0  # Gerber Y-up mm

    features: list[dict[str, Any]] = []
    stroke_lines: list[LineString] = []

    # Flatten extended commands (%...%) and normal commands (...*)
    tokens = re.findall(r"%[^%]*%|[^*\r\n]+\*", text)
    for raw_tok in tokens:
        tok = raw_tok.strip()
        if not tok:
            continue

        if tok.startswith("%") and tok.endswith("%"):
            inner = tok[1:-1].strip()
            for sub in [s.strip() for s in inner.split("*") if s.strip()]:
                m_fs = re.match(r"^FSLA[XY](\d)(\d)[XY](\d)(\d)$", sub)
                if m_fs:
                    x_dec = int(m_fs.group(2))
                    y_dec = int(m_fs.group(4))
                    continue
                if sub == "MOMM":
                    unit_scale = 1.0
                    continue
                if sub == "MOIN":
                    unit_scale = 25.4
                    continue
                m_add = re.match(r"^ADD(\d+)([CRO]),(.+)$", sub)
                if m_add:
                    ap_id = int(m_add.group(1))
                    kind = m_add.group(2)
                    params = [float(p) * unit_scale for p in m_add.group(3).split("X")]
                    if kind == "C":
                        apertures[ap_id] = {"kind": "C", "d": params[0]}
                    else:
                        apertures[ap_id] = {"kind": kind, "w": params[0], "h": params[1]}
                    ap_functions[ap_id] = cur_func
                    continue
            continue

        cmd = tok[:-1].strip()
        if not cmd:
            continue

        # Gerber X2 attribute comments
        if cmd.startswith("G04"):
            if "#@! TA.AperFunction," in cmd:
                cur_func = cmd.split("#@! TA.AperFunction,", 1)[1].strip()
            elif "#@! TD" in cmd:
                cur_func = ""
            continue

        if cmd == "M02":
            break

        if cmd == "G36":
            in_region = True
            region_pts = []
            continue

        if cmd == "G37":
            if in_region and len(region_pts) >= 3:
                poly = Polygon([(px, -py) for px, py in region_pts]).buffer(0)
                if not poly.is_empty:
                    features.append({"geom": poly, "func": cur_func or "Region", "kind": "region"})
            in_region = False
            region_pts = []
            continue

        if cmd in ("G74", "G75"):
            continue

        # Leading G01/G02/G03
        m_g = re.match(r"^(G0[123])(.*)$", cmd)
        if m_g:
            interp = m_g.group(1)
            cmd = m_g.group(2).strip()
            if not cmd:
                continue

        # Aperture select (D10+)
        m_ap = re.match(r"^(?:G54)?D(\d+)$", cmd)
        if m_ap and int(m_ap.group(1)) >= 10:
            cur_ap = int(m_ap.group(1))
            continue

        # Coordinate / draw / move / flash
        m_op = re.match(
            r"^(?:X([+-]?\d+))?(?:Y([+-]?\d+))?(?:I([+-]?\d+))?(?:J([+-]?\d+))?(?:D0([123]))?$",
            cmd,
        )
        if not m_op or not any(m_op.groups()):
            continue

        nx = _parse_coord(m_op.group(1), x_dec) * unit_scale if m_op.group(1) is not None else cx
        ny = _parse_coord(m_op.group(2), y_dec) * unit_scale if m_op.group(2) is not None else cy
        i_off = _parse_coord(m_op.group(3), x_dec) * unit_scale if m_op.group(3) is not None else 0.0
        j_off = _parse_coord(m_op.group(4), y_dec) * unit_scale if m_op.group(4) is not None else 0.0
        d_op = m_op.group(5)

        if d_op == "2":
            if in_region:
                if len(region_pts) >= 3:
                    poly = Polygon([(px, -py) for px, py in region_pts]).buffer(0)
                    if not poly.is_empty:
                        features.append({"geom": poly, "func": cur_func or "Region", "kind": "region"})
                region_pts = [(nx, ny)]
            cx, cy = nx, ny
            continue

        if d_op == "1":
            if interp == "G01":
                seg_pts = [(nx, ny)]
            elif interp in ("G02", "G03"):
                seg_pts = _sample_arc_gerber(cx, cy, nx, ny, i_off, j_off, clockwise=(interp == "G02"))
            else:
                seg_pts = [(nx, ny)]

            if in_region:
                if not region_pts:
                    region_pts.append((cx, cy))
                region_pts.extend(seg_pts)
            else:
                assert cur_ap is not None and cur_ap in apertures, f"Draw with unknown aperture {cur_ap}"
                ap = apertures[cur_ap]
                assert ap["kind"] == "C", f"Non-circular draw aperture unsupported: {ap}"
                pts_kd = [(cx, -cy)] + [(px, -py) for px, py in seg_pts]
                ls = LineString(pts_kd)
                stroke_lines.append(ls)
                if ls.length < 1e-9:
                    geom = Point(pts_kd[0]).buffer(ap["d"] / 2.0, quad_segs=16)
                else:
                    geom = ls.buffer(ap["d"] / 2.0, cap_style="round", join_style="round", quad_segs=16)
                features.append(
                    {"geom": geom, "func": ap_functions.get(cur_ap, cur_func), "kind": "draw", "ap": cur_ap}
                )
            cx, cy = nx, ny
            continue

        if d_op == "3":
            assert cur_ap is not None and cur_ap in apertures, f"Flash with unknown aperture {cur_ap}"
            ap = apertures[cur_ap]
            geom = _make_aperture_poly(ap, nx, -ny)
            features.append(
                {
                    "geom": geom,
                    "func": ap_functions.get(cur_ap, cur_func),
                    "kind": "flash",
                    "ap": cur_ap,
                    "center": (nx, -ny),
                }
            )
            cx, cy = nx, ny
            continue

    return {"apertures": apertures, "ap_functions": ap_functions, "features": features, "stroke_lines": stroke_lines}


def parse_drills(drl_path: pathlib.Path) -> list[tuple[float, float, float]]:
    """Parse metric Excellon drill file into (x, y_kicad, diameter_mm)."""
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
        m_xy = re.match(r"^X([+-]?[\d.]+)Y([+-]?[\d.]+)$", line)
        if m_xy and cur_tool is not None:
            x = float(m_xy.group(1))
            y = -float(m_xy.group(2))
            drills.append((x, y, tools[cur_tool]))
    return drills


def ring_to_svg_subpath(coords, ox: float, oy: float, pad: float) -> str:
    pts = list(coords)
    if len(pts) >= 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    parts = []
    for i, (x, y) in enumerate(pts):
        sx = (x - ox) + pad
        sy = (y - oy) + pad
        cmd = "M" if i == 0 else "L"
        parts.append(f"{cmd}{sx:.4f},{sy:.4f}")
    return " ".join(parts) + " Z"


def geom_to_svg_paths(geom, ox: float, oy: float, pad: float) -> list[str]:
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else ([geom] if isinstance(geom, Polygon) else [])
    paths = []
    for poly in polys:
        if poly.is_empty or poly.area < 1e-6:
            continue
        poly = orient(poly, sign=1.0)
        subpaths = [ring_to_svg_subpath(poly.exterior.coords, ox, oy, pad)]
        for interior in poly.interiors:
            subpaths.append(ring_to_svg_subpath(interior.coords, ox, oy, pad))
        paths.append(" ".join(subpaths))
    return paths


def main() -> None:
    edge_data = parse_gerber(EDGE_GBR)
    fcu_data = parse_gerber(FCU_GBR)
    drills = parse_drills(DRL_FILE)

    # Reconstruct exact Edge.Cuts polygon
    noded_edge = unary_union(edge_data["stroke_lines"])
    edge_faces = list(polygonize(noded_edge))
    assert len(edge_faces) == 1, f"Expected 1 closed Edge.Cuts outline, found {len(edge_faces)}"
    board_poly = orient(edge_faces[0], sign=1.0)
    minx, miny, maxx, maxy = board_poly.bounds
    board_w = maxx - minx
    board_h = maxy - miny

    # Separate electrical copper vs NonConductor copper graphics (text)
    conductor_geoms = [f["geom"] for f in fcu_data["features"] if "NonConductor" not in f["func"]]
    noncond_geoms = [f["geom"] for f in fcu_data["features"] if "NonConductor" in f["func"]]
    all_copper_geoms = conductor_geoms + noncond_geoms

    conductor_union = unary_union(conductor_geoms).buffer(0)
    copper_union = unary_union(all_copper_geoms).buffer(0)

    # Connected electrical islands (nets / isolated pads)
    cond_islands = (
        list(conductor_union.geoms) if isinstance(conductor_union, MultiPolygon) else [conductor_union]
    )
    min_gap = float("inf")
    min_pair = (-1, -1)
    for i, g1 in enumerate(cond_islands):
        for j in range(i + 1, len(cond_islands)):
            d = g1.distance(cond_islands[j])
            if d < min_gap:
                min_gap = d
                min_pair = (i, j)

    # Verify drill alignment against pads
    pad_centers = [
        (f["geom"].centroid.x, f["geom"].centroid.y)
        for f in fcu_data["features"]
        if "Pad" in f["func"] or f["kind"] == "region"
    ]
    max_drill_err = max(min(math.hypot(dx - px, dy - py) for px, py in pad_centers) for dx, dy, _ in drills)
    assert max_drill_err < 0.02, f"Drill alignment mismatch: {max_drill_err:.4f} mm"

    # Build pure-vector isolation moat inside board outline
    raw_empty = board_poly.difference(copper_union).buffer(0)
    moat_band = copper_union.buffer(MOAT_WIDTH, join_style="round", quad_segs=24)
    raw_moat = raw_empty.intersection(moat_band).buffer(0)

    # Absorb tiny dead-copper slivers so no fragile peeling copper shreds remain
    dead_rem = raw_empty.difference(raw_moat).buffer(0)
    dead_polys = (
        list(dead_rem.geoms) if isinstance(dead_rem, MultiPolygon) else ([dead_rem] if not dead_rem.is_empty else [])
    )
    slivers = [p for p in dead_polys if p.area < SLIVER_MIN_AREA or p.buffer(-SLIVER_MIN_HALF_WIDTH).is_empty]
    isolation_region = unary_union([raw_moat, *slivers]).buffer(0)
    effective_copper = board_poly.difference(isolation_region).buffer(0)

    # Sanity checks: 0 overlap with copper, 0 shorts between electrical islands
    overlap_area = isolation_region.intersection(copper_union).area
    assert overlap_area < 1e-4, f"Isolation overlaps copper by {overlap_area:.5f} mm^2"

    eff_islands = (
        list(effective_copper.geoms) if isinstance(effective_copper, MultiPolygon) else [effective_copper]
    )
    for i, g1 in enumerate(cond_islands):
        matching = [isl for isl in eff_islands if isl.intersects(g1)]
        assert len(matching) == 1, f"Conductor island {i} fragmented into {len(matching)} pieces!"
        isl = matching[0]
        # Must not merge with any other conductor island
        for j, g2 in enumerate(cond_islands):
            if j != i:
                assert not isl.intersects(g2), f"SHORT detected between conductor islands {i} and {j}!"
        # Must not merge with kept dead copper
        assert abs(isl.area - g1.intersection(board_poly).area) < 1e-2, (
            f"Conductor island {i} bridged to dead copper (orig={g1.area:.3f}, eff={isl.area:.3f})!"
        )

    # Write xTool Studio pure-vector mm-unit SVG (UNMIRRORED for F.Cu top-side copper)
    svg_w = board_w + 2.0 * PADDING
    svg_h = board_h + 2.0 * PADDING
    iso_paths = geom_to_svg_paths(isolation_region, minx, miny, PADDING)
    cutout_d = ring_to_svg_subpath(board_poly.exterior.coords, minx, miny, PADDING)

    lines = [
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
        f"<!-- RLCarPCBToshiba ({board_w:.1f}x{board_h:.1f}mm, 1-Sided Top F.Cu FR2) - xTool F2 Ultra UV FR-2 PCB -->",
        "<!-- UNMIRRORED for top-copper (F.Cu) SMD + THT copper-side-up engraving -->",
        "<!-- Color Layers (xTool Studio): #FE0002 = FR2 Traces (Engrave) | #2366FF = FR2 Cut (Cut) -->",
        (
            f'<svg xmlns="http://www.w3.org/2000/svg" '
            f'width="{svg_w:.4f}mm" height="{svg_h:.4f}mm" '
            f'viewBox="0 0 {svg_w:.4f} {svg_h:.4f}" version="1.1">'
        ),
        "<style>path,circle{vector-effect:non-scaling-stroke}</style>",
        f'  <g id="FR2_Traces_Isolation" fill="{COLOR_ISOLATION}" fill-rule="evenodd" stroke="none">',
        *[f'    <path id="F_Cu_Iso_{i}" d="{d}"/>' for i, d in enumerate(iso_paths)],
        "  </g>",
        f'  <g id="FR2_Cut_Drills_and_Outline" fill="none" stroke="{COLOR_CUT}" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round">',
    ]
    for dx, dy, dia in drills:
        sx = (dx - minx) + PADDING
        sy = (dy - miny) + PADDING
        lines.append(f'    <circle cx="{sx:.4f}" cy="{sy:.4f}" r="{dia / 2.0:.4f}"/>')
    lines.append(f'    <path id="Edge_Cuts" d="{cutout_d}"/>')
    lines.append("  </g>")
    lines.append("</svg>")

    SVG_OUT.parent.mkdir(parents=True, exist_ok=True)
    SVG_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Package Gerbers + Drill zip
    ZIP_OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ZIP_OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for src in (FCU_GBR, EDGE_GBR, DRL_FILE):
            zf.write(src, arcname=src.name)

    # Render high-res PNG verification preview
    scale = 24.0
    img = Image.new("RGB", (int(round(svg_w * scale)), int(round(svg_h * scale))), (245, 245, 245))
    draw = ImageDraw.Draw(img)

    def to_px(coords):
        return [(((x - minx) + PADDING) * scale, ((y - miny) + PADDING) * scale) for x, y in coords]

    # Background board filled with isolation red, then draw kept copper on top
    draw.polygon(to_px(board_poly.exterior.coords), fill=(254, 0, 2))
    kept_dead = dead_rem.difference(unary_union(slivers) if slivers else Polygon()).buffer(0)
    dead_list = list(kept_dead.geoms) if isinstance(kept_dead, MultiPolygon) else ([kept_dead] if not kept_dead.is_empty else [])
    for poly in dead_list:
        draw.polygon(to_px(poly.exterior.coords), fill=(185, 130, 75))
        for hole in poly.interiors:
            draw.polygon(to_px(hole.coords), fill=(254, 0, 2))
    cu_list = list(copper_union.geoms) if isinstance(copper_union, MultiPolygon) else [copper_union]
    for poly in cu_list:
        draw.polygon(to_px(poly.exterior.coords), fill=(230, 150, 60))
        for hole in poly.interiors:
            draw.polygon(to_px(hole.coords), fill=(254, 0, 2))
    for dx, dy, dia in drills:
        sx = ((dx - minx) + PADDING) * scale
        sy = ((dy - miny) + PADDING) * scale
        r = (dia / 2.0) * scale
        draw.ellipse((sx - r, sy - r, sx + r, sy + r), fill=(255, 255, 255), outline=(35, 102, 255), width=2)
    outline_px = to_px(board_poly.exterior.coords)
    draw.line(outline_px + [outline_px[0]], fill=(35, 102, 255), width=3)
    PREVIEW_PNG.parent.mkdir(parents=True, exist_ok=True)
    img.save(PREVIEW_PNG)

    # Zero-chrome HTML preview embedding the SVG directly
    svg_inline = SVG_OUT.read_text(encoding="utf-8")
    PREVIEW_HTML.write_text(
        "<!doctype html><html><head><meta charset='utf-8'>"
        "<title>RLCarPCBToshiba xTool F2 UV Preview</title>"
        "<style>html,body{margin:0;height:100%;background:#18181b;display:flex;align-items:center;justify-content:center;}"
        "svg{max-width:92vw;max-height:92vh;background:#f5f5f5;box-shadow:0 12px 40px rgba(0,0,0,.45);border-radius:6px;}</style>"
        f"</head><body>{svg_inline}</body></html>\n",
        encoding="utf-8",
    )

    print(
        f"SUCCESS: wrote {SVG_OUT} ({SVG_OUT.stat().st_size} bytes)\n"
        f"  Board size: {board_w:.2f} x {board_h:.2f} mm (origin {minx:.2f}, {miny:.2f}) — UNMIRRORED Top F.Cu\n"
        f"  Parsed: {len(conductor_geoms)} conductor features, {len(noncond_geoms)} copper-text strokes, {len(drills)} drills\n"
        f"  Electrical islands: {len(cond_islands)} | Minimum island-to-island clearance: {min_gap:.4f} mm (pair {min_pair})\n"
        f"  Drill alignment max error: {max_drill_err:.5f} mm\n"
        f"  Copper kept (active): {copper_union.area:.1f} mm^2 | Dead copper kept: {kept_dead.area:.1f} mm^2 | "
        f"Isolation engraved (#FE0002): {isolation_region.area:.1f} mm^2\n"
        f"  SVG isolation paths: {len(iso_paths)} | Gerber zip: {ZIP_OUT.name}"
    )


if __name__ == "__main__":
    main()
