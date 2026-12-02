"""Convert FlatCAM and pcb2gcode G-code (.nc/.ngc) into Bungard RoutePro3000 HPGL (.plt) files.

HPGL uses 40 plotter units per millimeter (1 unit = 0.025 mm).
RoutePro3000 controls Z cut depth, spindle speed, and feed rate per loaded .plt file
in its PCB Wizard (T1 = 60 deg V-bit @ 0.1 mm depth, T4 = 0.8 mm router @ 1.8 mm depth).
"""

from __future__ import annotations

import math
import re
from pathlib import Path

HPGL_UNITS_PER_MM = 40.0  # 1 HPGL unit = 0.025 mm
BOARD_W_MM = 120.0
BOARD_H_MM = 92.0

COORD_RE = re.compile(r"([GXYZIJF])([-+]?\d*\.?\d+)", re.IGNORECASE)


def parse_gcode_polylines(path: Path) -> list[list[tuple[float, float]]]:
    """Extract 2D XY cutting polylines (segments where Z < 0) from metric G-code."""
    polylines: list[list[tuple[float, float]]] = []
    current: list[tuple[float, float]] = []

    x = 0.0
    y = 0.0
    z = 10.0
    motion = 0  # 0=G0, 1=G1, 2=G2, 3=G3
    scale = 1.0  # mm

    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = re.sub(r"\(.*?\)", "", raw).split(";")[0].strip()
        if not line:
            continue
        tokens = [(m.group(1).upper(), float(m.group(2))) for m in COORD_RE.finditer(line)]
        if not tokens:
            continue

        nx, ny, nz = x, y, z
        ni, nj = 0.0, 0.0
        has_xy = False
        has_z = False

        for k, v in tokens:
            if k == "G":
                g = int(round(v))
                if g == 20:
                    scale = 25.4
                elif g == 21:
                    scale = 1.0
                elif g in (0, 1, 2, 3):
                    motion = g
            elif k == "X":
                nx = v * scale
                has_xy = True
            elif k == "Y":
                ny = v * scale
                has_xy = True
            elif k == "Z":
                nz = v * scale
                has_z = True
            elif k == "I":
                ni = v * scale
            elif k == "J":
                nj = v * scale

        was_down = z < -1e-4
        now_down = nz < -1e-4

        # Plunge without XY move (e.g., drill hit): record a tiny vertical point/circle
        if not was_down and now_down and not has_xy:
            if current:
                polylines.append(current)
            current = [(nx, ny)]
        elif was_down and not now_down:
            if current:
                if len(current) == 1:
                    # Single plunge drill hit: add duplicate point so HPGL PD emits a drill mark
                    current.append((current[0][0], current[0][1]))
                polylines.append(current)
                current = []
        elif now_down and has_xy:
            if not current:
                current = [(x, y)]
            if motion in (2, 3):
                # Linearize G2 (CW) / G3 (CCW) arc into chords (~0.05 mm)
                cx, cy = x + ni, y + nj
                r = math.hypot(x - cx, y - cy)
                a0 = math.atan2(y - cy, x - cx)
                a1 = math.atan2(ny - cy, nx - cx)
                if motion == 2:  # CW
                    while a1 >= a0 - 1e-9:
                        a1 -= 2.0 * math.pi
                else:  # CCW
                    while a1 <= a0 + 1e-9:
                        a1 += 2.0 * math.pi
                arc_len = abs(a1 - a0) * r
                steps = max(8, int(math.ceil(arc_len / 0.05)))
                for i in range(1, steps + 1):
                    a = a0 + (a1 - a0) * (i / steps)
                    current.append((cx + r * math.cos(a), cy + r * math.sin(a)))
            else:
                current.append((nx, ny))

        x, y, z = nx, ny, nz

    if current:
        if len(current) == 1:
            current.append(current[0])
        polylines.append(current)

    return polylines


def transform_polylines(
    polylines: list[list[tuple[float, float]]],
    mirror_x_width: float | None = None,
    shift_x: float = 0.0,
    shift_y: float = 0.0,
) -> list[list[tuple[float, float]]]:
    out = []
    for pl in polylines:
        npl = []
        for x, y in pl:
            if mirror_x_width is not None:
                x = mirror_x_width - x
            npl.append((x + shift_x, y + shift_y))
        out.append(npl)
    return out


def bbox(polylines: list[list[tuple[float, float]]]) -> tuple[float, float, float, float]:
    xs = [p[0] for pl in polylines for p in pl]
    ys = [p[1] for pl in polylines for p in pl]
    return min(xs), min(ys), max(xs), max(ys)


def write_hpgl(polylines: list[list[tuple[float, float]]], out_path: Path, pen: int = 1) -> dict:
    lines = ["IN;", f"SP{pen};"]
    seg_count = 0
    for pl in polylines:
        if not pl:
            continue
        x0 = int(round(pl[0][0] * HPGL_UNITS_PER_MM))
        y0 = int(round(pl[0][1] * HPGL_UNITS_PER_MM))
        lines.append(f"PU{x0},{y0};")
        coords = []
        for x, y in pl[1:]:
            xi = int(round(x * HPGL_UNITS_PER_MM))
            yi = int(round(y * HPGL_UNITS_PER_MM))
            coords.append(f"{xi},{yi}")
            seg_count += 1
        if coords:
            # Chunk long PD lines for RoutePro3000 compatibility
            for i in range(0, len(coords), 20):
                lines.append("PD" + ",".join(coords[i : i + 20]) + ";")
    lines.append("PU;")
    lines.append("SP0;")
    out_path.write_text("\n".join(lines) + "\n", encoding="ascii")
    bb = bbox(polylines) if polylines else (0, 0, 0, 0)
    return {
        "file": str(out_path),
        "polylines": len(polylines),
        "segments": seg_count,
        "bbox_mm": tuple(round(v, 2) for v in bb),
    }


def main() -> None:
    base = Path(__file__).resolve().parent.parent / "fab" / "bungard_ccd2"

    # 1. pcb2gcode outputs (already mirrored for BACK side and SW-zeroed by --zero-start=1)
    p2g_dir = base / "pcb2gcode"
    p2g_back = parse_gcode_polylines(p2g_dir / "back.ngc")
    p2g_drill = parse_gcode_polylines(p2g_dir / "milldrill.ngc")
    p2g_out = parse_gcode_polylines(p2g_dir / "outline.ngc")

    # Normalize all pcb2gcode layers to exact SW corner (0, 0) using outline min XY
    ox0, oy0, ox1, oy1 = bbox(p2g_out)
    p2g_back = transform_polylines(p2g_back, shift_x=-ox0, shift_y=-oy0)
    p2g_drill = transform_polylines(p2g_drill, shift_x=-ox0, shift_y=-oy0)
    p2g_out = transform_polylines(p2g_out, shift_x=-ox0, shift_y=-oy0)

    print("pcb2gcode T1:", write_hpgl(p2g_back, p2g_dir / "bungard_pcb2gcode-T1.plt", pen=1))
    print("pcb2gcode T4 (drills+outline):", write_hpgl(p2g_drill + p2g_out, p2g_dir / "bungard_pcb2gcode-T4.plt", pen=4))
    print("pcb2gcode T4 (drills only):", write_hpgl(p2g_drill, p2g_dir / "bungard_pcb2gcode-T4-drills.plt", pen=4))
    print("pcb2gcode T4 (outline only):", write_hpgl(p2g_out, p2g_dir / "bungard_pcb2gcode-T4-outline.plt", pen=4))

    # 2. FlatCAM outputs (KiCad coords: X in [0, 120], Y in [-92, 0] -> mirror X for B.Cu bottom-up & shift SW to (0,0))
    fc_dir = base / "flatcam"
    fc_iso = parse_gcode_polylines(fc_dir / "flatcam_T1_isolation.nc")
    fc_drill = parse_gcode_polylines(fc_dir / "flatcam_T4_drills.nc")
    fc_out = parse_gcode_polylines(fc_dir / "flatcam_T4_outline.nc")

    # Mirror X around BOARD_W_MM (120 mm) and shift Y by +BOARD_H_MM (+92 mm), then shift outline SW corner to (0,0)
    fc_iso_m = transform_polylines(fc_iso, mirror_x_width=BOARD_W_MM, shift_y=BOARD_H_MM)
    fc_drill_m = transform_polylines(fc_drill, mirror_x_width=BOARD_W_MM, shift_y=BOARD_H_MM)
    fc_out_m = transform_polylines(fc_out, mirror_x_width=BOARD_W_MM, shift_y=BOARD_H_MM)

    fx0, fy0, _, _ = bbox(fc_out_m)
    fc_iso_m = transform_polylines(fc_iso_m, shift_x=-fx0, shift_y=-fy0)
    fc_drill_m = transform_polylines(fc_drill_m, shift_x=-fx0, shift_y=-fy0)
    fc_out_m = transform_polylines(fc_out_m, shift_x=-fx0, shift_y=-fy0)

    print("FlatCAM T1:", write_hpgl(fc_iso_m, fc_dir / "bungard_flatcam-T1.plt", pen=1))
    print("FlatCAM T4 (drills+outline):", write_hpgl(fc_drill_m + fc_out_m, fc_dir / "bungard_flatcam-T4.plt", pen=4))
    print("FlatCAM T4 (drills only):", write_hpgl(fc_drill_m, fc_dir / "bungard_flatcam-T4-drills.plt", pen=4))
    print("FlatCAM T4 (outline only):", write_hpgl(fc_out_m, fc_dir / "bungard_flatcam-T4-outline.plt", pen=4))


if __name__ == "__main__":
    main()
