"""3D Visual Assembly of the Easy-Solder CDPR Cube Modular Seeed XIAO RP2040 +
2x Allegro A4982SLPT Single-Sided FR-2 Unit (90.0 x 68.0 mm).

Bottom (B.Cu, z < 0): 2x A4982SLPT eTSSOP-24 EP ICs + 1206/0805 SMD passives.
Top (z > 1.6 mm): Seeed XIAO RP2040, 12V screw terminal, 2x 100uF electrolytics,
2x VREF trimmers, 2x 4-pin motor headers, and 15x straight 22 AWG jumpers.

Run with:
    cad run pcb/xiao_a4982_2ch_1s/scripts/cdpr_xiao_a4982_2ch_1s_3d.py
or standalone (exports STEP):
    /home/dev/cad-venv/bin/python pcb/xiao_a4982_2ch_1s/scripts/cdpr_xiao_a4982_2ch_1s_3d.py [out.step]
"""

from __future__ import annotations

import math
import pathlib
import re
import sys

import build123d as bd

try:
    from cad import model
    from cad.build123d import memo
except ImportError:
    def model(fn):
        return fn

    def memo(fn):
        return fn


BOARD_W = 90.0
BOARD_H = 68.0
BOARD_T = 1.6
CHAMFER = 2.5

PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_xiao_a4982_2ch_1s.kicad_pcb"


def kxy(x_mm: float, y_mm: float) -> tuple[float, float]:
    return x_mm, BOARD_H - y_mm


def colored(shape: bd.Shape, color: str, label: str = "") -> bd.Shape:
    shape.color = color
    if label:
        shape.label = label
    return shape


def make_board_substrate() -> bd.Shape:
    c, w, h = CHAMFER, BOARD_W, BOARD_H
    pts = [(c, 0), (w - c, 0), (w, c), (w, h - c), (w - c, h), (c, h), (0, h - c), (0, c)]
    with bd.BuildPart() as bp:
        with bd.BuildSketch(bd.Plane.XY):
            with bd.BuildLine():
                bd.Polyline(*pts, close=True)
            bd.make_face()
        bd.extrude(amount=BOARD_T)
        with bd.Locations([kxy(3.8, 3.8), kxy(w - 3.8, 3.8), kxy(3.8, h - 3.8), kxy(w - 3.8, h - 3.8)]):
            bd.Hole(radius=1.6, depth=BOARD_T + 1.0)
        # 2.0 mm sweat-solder thermal holes under A2 & A1 exposed pads
        with bd.Locations([kxy(22.5, 33.5), kxy(67.5, 33.5)]):
            bd.Hole(radius=1.0, depth=BOARD_T + 1.0)
    return colored(bp.part, "#b8894c", "FR2_Substrate")


def make_bottom_copper() -> bd.Compound:
    text = PCB_FILE.read_text(encoding="utf-8")
    seg_pat = re.compile(
        r"\(segment\s+\(start\s+([-\d.]+)\s+([-\d.]+)\)\s+\(end\s+([-\d.]+)\s+([-\d.]+)\)"
        r"\s+\(width\s+([-\d.]+)\)\s+\(layer\s+\"B\.Cu\"\)"
    )
    cu_shapes = []
    for m in seg_pat.finditer(text):
        x0, y0 = kxy(float(m.group(1)), float(m.group(2)))
        x1, y1 = kxy(float(m.group(3)), float(m.group(4)))
        w = float(m.group(5))
        length = math.hypot(x1 - x0, y1 - y0)
        if length < 0.05:
            continue
        ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        cu_shapes.append(bd.Pos(mx, my, -0.03) * bd.Rot(0, 0, ang) * bd.Box(length + w * 0.6, w, 0.06))
    return colored(bd.Compound(children=cu_shapes), "#d88a3d", "Bottom_Copper_BCu")


def make_a4982_etssop24_bcu(label: str) -> bd.Compound:
    """Allegro A4982SLPT eTSSOP-24 EP mounted on bottom copper (z < 0)."""
    parts = [
        colored(bd.Pos(0, 0, -0.58) * bd.Box(7.8, 4.4, 1.05), "#1b1e23", f"{label}_body"),
        # Exposed thermal pad visible against B.Cu
        colored(bd.Pos(0, 0, -0.06) * bd.Box(4.4, 2.6, 0.10), "#c8cfd6", f"{label}_ep"),
        # Pin-1 indicator dot (bottom-right in top-down X, which is bottom-left viewing B.Cu!)
        colored(bd.Pos(3.1, -1.5, -1.12) * bd.Cylinder(0.35, 0.06), "#e5e9f0", f"{label}_pin1"),
    ]
    pitch = 0.65
    for i in range(12):
        px = (i - 5.5) * pitch
        for sy in (-2.95, 2.95):
            parts.append(colored(bd.Pos(px, sy, -0.25) * bd.Box(0.28, 1.5, 0.45), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_smd_1206_bcu(color: str, label: str) -> bd.Compound:
    """1206 SMD resistor/capacitor mounted on bottom copper (z < 0)."""
    parts = [
        colored(bd.Pos(0, 0, -0.45) * bd.Box(2.2, 1.6, 0.85), color, f"{label}_body"),
        colored(bd.Pos(-1.35, 0, -0.45) * bd.Box(0.55, 1.65, 0.88), "#cfd6de", f"{label}_t1"),
        colored(bd.Pos(1.35, 0, -0.45) * bd.Box(0.55, 1.65, 0.88), "#cfd6de", f"{label}_t2"),
    ]
    return bd.Compound(children=parts)


def make_smd_0805_bcu(color: str, label: str) -> bd.Compound:
    """0805 SMD capacitor mounted on bottom copper (z < 0)."""
    parts = [
        colored(bd.Pos(0, 0, -0.42) * bd.Box(1.4, 1.25, 0.80), color, f"{label}_body"),
        colored(bd.Pos(-0.90, 0, -0.42) * bd.Box(0.45, 1.28, 0.82), "#cfd6de", f"{label}_t1"),
        colored(bd.Pos(0.90, 0, -0.42) * bd.Box(0.45, 1.28, 0.82), "#cfd6de", f"{label}_t2"),
    ]
    return bd.Compound(children=parts)


def make_xiao_rp2040(label: str) -> bd.Compound:
    parts = []
    for sx in (-7.62, 7.62):
        parts.append(colored(bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 17.78, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(7):
            py = -7.62 + i * 2.54
            parts.append(colored(bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0), "#d4af37", f"{label}_pin"))
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(17.8, 21.0, 1.6), "#1a1d22", f"{label}_pcb"))
    parts.append(colored(bd.Pos(0, -8.5, 11.7) * bd.Box(9.0, 7.2, 3.2), "#c8cfd6", f"{label}_usbc"))
    parts.append(colored(bd.Pos(0, 2.5, 10.75) * bd.Box(7.2, 7.2, 1.3), "#20242a", f"{label}_rp2040"))
    for bx in (-4.2, 4.2):
        parts.append(colored(bd.Pos(bx, -2.5, 10.65) * bd.Box(2.4, 3.2, 1.1), "#d6dde4", f"{label}_btn"))
    return bd.Compound(children=parts)


def make_header_1x04(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 1.25) * bd.Box(10.16, 2.54, 2.5), "#1f2328", f"{label}_blk")]
    for i in range(4):
        px = -3.81 + i * 2.54
        parts.append(colored(bd.Pos(px, 0, 4.2) * bd.Box(0.64, 0.64, 11.0), "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts)


def make_terminal_1x02(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 5.2) * bd.Box(10.0, 7.6, 10.4), "#2b8a3e", f"{label}_body")]
    for px in (-2.5, 2.5):
        parts.append(colored(bd.Pos(px, 0, 10.55) * bd.Cylinder(1.4, 0.4), "#cfd6de", f"{label}_screw"))
        parts.append(colored(bd.Pos(px, 0, -1.0) * bd.Cylinder(0.5, 3.0), "#c8cfd6", f"{label}_pin"))
    return bd.Compound(children=parts)


def make_electrolytic(label: str) -> bd.Compound:
    parts = [
        colored(bd.Pos(0, 0, 6.0) * bd.Cylinder(4.0, 11.5), "#1c2a44", f"{label}_can"),
        colored(bd.Pos(0, 0, 11.8) * bd.Cylinder(3.6, 0.15), "#cfd6de", f"{label}_top"),
    ]
    for px in (-1.75, 1.75):
        parts.append(colored(bd.Pos(px, 0, -0.7) * bd.Cylinder(0.35, 3.0), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_trimmer_1x03(label: str) -> bd.Compound:
    """3-pin 2.54 mm THT trimmer (Bourns 3296W/3362P style)."""
    parts = [
        colored(bd.Pos(0, 0, 5.0) * bd.Box(7.2, 4.8, 10.0), "#2466c4", f"{label}_body"),
        colored(bd.Pos(2.2, 0, 10.35) * bd.Cylinder(1.1, 0.7), "#d4af37", f"{label}_screw"),
    ]
    for px in (-2.54, 0.0, 2.54):
        parts.append(colored(bd.Pos(px, 0, -0.7) * bd.Cylinder(0.3, 3.0), "#cfd6de", f"{label}_pin"))
    return bd.Compound(children=parts)


def make_wire_jumper(pitch_mm: float, color: str, label: str) -> bd.Compound:
    h = 2.0
    parts = [colored(bd.Pos(0, 0, h) * bd.Rot(0, 90, 0) * bd.Cylinder(0.55, pitch_mm), color, f"{label}_ins")]
    for px in (-pitch_mm / 2.0, pitch_mm / 2.0):
        parts.append(colored(bd.Pos(px, 0, h / 2.0 - 0.6) * bd.Cylinder(0.35, h + 1.8), "#cfd6de", f"{label}_leg"))
    return bd.Compound(children=parts)


@memo
def build_assembly() -> bd.Compound:
    items: list[bd.Shape] = [make_board_substrate(), make_bottom_copper()]

    def place_top(shape: bd.Shape, x: float, y: float, rot_deg: float = 0.0) -> None:
        cx, cy = kxy(x, y)
        items.append(bd.Pos(cx, cy, BOARD_T) * bd.Rot(0, 0, rot_deg) * shape)

    def place_bot(shape: bd.Shape, x: float, y: float, rot_deg: float = 0.0) -> None:
        cx, cy = kxy(x, y)
        items.append(bd.Pos(cx, cy, 0.0) * bd.Rot(0, 0, rot_deg) * shape)

    # Top-side THT components
    place_top(make_xiao_rp2040("U1"), 45.0, 57.2, 0)
    place_top(make_terminal_1x02("J3"), 45.0, 6.8, 0)
    place_top(make_electrolytic("C2"), 35.4, 12.2, 0)
    place_top(make_electrolytic("C1"), 54.6, 12.2, 180)

    # Bottom-side global SMD passives
    place_bot(make_smd_1206_bcu("#b38b59", "C5"), 40.8, 61.0, 90)
    place_bot(make_smd_1206_bcu("#262b33", "R_EN2"), 40.8, 54.66, 0)
    place_bot(make_smd_1206_bcu("#262b33", "R_EN1"), 74.0, 52.0, 0)
    place_bot(make_smd_1206_bcu("#b38b59", "C_VBB2"), 37.85, 24.0, 0)
    place_bot(make_smd_1206_bcu("#b38b59", "C_VBB1"), 52.15, 24.0, 0)

    # Two symmetric A4982SLPT driver cells
    for ch, cx in [(2, 22.5), (1, 67.5)]:
        place_bot(make_a4982_etssop24_bcu(f"A{ch}"), cx, 33.5, 0)
        place_top(make_header_1x04(f"J{ch}"), cx, 6.8, 0)
        place_top(make_trimmer_1x03(f"RV{ch}"), cx - 12.0, 39.5, 90)

        # Bottom-side SMD passives per driver
        place_bot(make_smd_1206_bcu("#1f242b", f"RS{ch}1"), cx - 5.6, 18.5, 0)
        place_bot(make_smd_1206_bcu("#1f242b", f"RS{ch}2"), cx + 5.6, 18.5, 0)
        place_bot(make_smd_1206_bcu("#b38b59", f"C_VREF{ch}"), cx - 7.8, 41.95, 270)
        place_bot(make_smd_1206_bcu("#262b33", f"R_DIV{ch}"), cx - 3.6, 41.5, 0)
        place_bot(make_smd_1206_bcu("#b38b59", f"C_VDD{ch}"), cx + 0.8, 43.25, 90)
        place_bot(make_smd_0805_bcu("#c49a6c", f"C_VREG{ch}"), cx + 3.8, 44.8, 90)
        place_bot(make_smd_1206_bcu("#b38b59", f"C_CP{ch}"), cx + 8.6, 39.55, 90)
        place_bot(make_smd_1206_bcu("#b38b59", f"C_VCP{ch}"), cx + 11.85, 43.4, 0)

        # Top-side 22 AWG jumpers per driver
        place_top(make_wire_jumper(12.70, "#e67700", f"JP{ch}_1B"), cx - 6.2, 18.6, 90)
        place_top(make_wire_jumper(12.70, "#e67700", f"JP{ch}_2B"), cx + 6.2, 18.6, 90)
        place_top(make_wire_jumper(7.62, "#2b3036", f"JP{ch}_RS1"), cx - 13.6, 18.5, 0)
        place_top(make_wire_jumper(7.62, "#2b3036", f"JP{ch}_RS2"), cx + 13.6, 18.5, 0)

    # Remaining 7x logic & +3V3 top-side jumpers
    place_top(make_wire_jumper(7.62, "#2f9e44", "JP_M2DIR"), 6.0, 32.8, 90)
    place_top(make_wire_jumper(7.62, "#2f9e44", "JP_M1DIR"), 51.0, 32.8, 90)
    place_top(make_wire_jumper(15.24, "#1971c2", "JP_M2EN"), 33.3, 47.04, 90)
    place_top(make_wire_jumper(10.16, "#1971c2", "JP_M1EN"), 78.3, 44.60, 90)
    place_top(make_wire_jumper(7.62, "#f08c00", "JP_M2STP"), 18.9, 49.30, 90)
    place_top(make_wire_jumper(7.62, "#e03131", "JP_3V3_C"), 45.8, 45.0, 0)
    place_top(make_wire_jumper(12.70, "#e03131", "JP_3V3_R"), 63.0, 49.0, 0)

    return bd.Compound(children=items)


@model
def cdpr_xiao_a4982_2ch_1s_3d():
    """Easy-solder 1-sided FR-2 XIAO RP2040 + 2x Allegro A4982SLPT unit (90.0x68.0 mm)."""
    return build_assembly()


if __name__ == "__main__":
    asm = cdpr_xiao_a4982_2ch_1s_3d()
    if hasattr(asm, "bounding_box"):
        bb = asm.bounding_box()
        print(
            f"Built 3D assembly ({len(asm.children)} groups): "
            f"X={bb.min.X:.1f}..{bb.max.X:.1f} mm, Y={bb.min.Y:.1f}..{bb.max.Y:.1f} mm, Z={bb.min.Z:.2f}..{bb.max.Z:.2f} mm"
        )
        if len(sys.argv) > 1:
            out_path = pathlib.Path(sys.argv[1])
            out_path.parent.mkdir(parents=True, exist_ok=True)
            bd.export_step(asm, str(out_path))
            print(f"Exported STEP to {out_path}")
