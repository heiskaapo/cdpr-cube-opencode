"""3D Visual Assembly of the CDPR Cube 4-Channel TMC2208 Single-Sided FR2 Driver Board (94.6 x 66.0 mm).

Run with:
    cad run pcb/driver_4ch_1s/scripts/cdpr_driver_4ch_1s_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import model
from cad.build123d import memo

BOARD_W = 94.6
BOARD_H = 66.0
BOARD_T = 1.6
CHAMFER = 2.5

AX = {"A4": 12.2, "A3": 34.2, "A2": 60.2, "A1": 82.2}
AY = 30.2

PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_driver_4ch_1s.kicad_pcb"


def kxy(x_mm: float, y_mm: float) -> tuple[float, float]:
    """Convert KiCad top-left (+Y down) coordinates to 3D CAD (+Y up)."""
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
        with bd.Locations([(3.7, 3.7), (w - 3.7, 3.7), (3.7, h - 3.7), (w - 3.7, h - 3.7)]):
            bd.Hole(radius=1.6, depth=BOARD_T + 1.0)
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


def make_tmc2208(label: str) -> bd.Compound:
    parts = []
    for sy in (-6.35, 6.35):
        parts.append(colored(bd.Pos(0, sy, 4.25) * bd.Box(20.32, 2.54, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(8):
            px = -8.89 + i * 2.54
            parts.append(colored(bd.Pos(px, sy, -0.75) * bd.Box(0.64, 0.64, 3.0), "#d4af37", f"{label}_pin"))
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(20.4, 15.2, 1.6), "#e8edf2", f"{label}_pcb"))
    parts.append(colored(bd.Pos(-0.8, 0, 11.1) * bd.Box(9.0, 9.0, 2.0), "#2b6cb0", f"{label}_hs_base"))
    for fi in range(4):
        fx = -4.3 + fi * 2.33
        parts.append(colored(bd.Pos(fx, 0, 13.7) * bd.Box(1.1, 9.0, 3.2), "#3182ce", f"{label}_hs_fin"))
    parts.append(colored(bd.Pos(6.6, -2.5, 11.1) * bd.Box(3.4, 3.4, 2.0), "#cbd5e0", f"{label}_pot"))
    parts.append(colored(bd.Pos(6.6, -2.5, 12.25) * bd.Cylinder(radius=1.1, height=0.35), "#d4af37", f"{label}_pot_s"))
    return bd.Compound(children=parts, label=label)


def make_header_1x4(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 1.27) * bd.Box(10.16, 2.54, 2.54), "#1f2328", f"{label}_base")]
    for i in range(4):
        parts.append(colored(bd.Pos(-3.81 + i * 2.54, 0, 3.8) * bd.Box(0.64, 0.64, 11.0), "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_idc_2x6(label: str) -> bd.Compound:
    parts = [
        colored(bd.Pos(0, 0, 4.5) * bd.Box(16.2, 6.4, 9.0), "#181a1f", f"{label}_shroud"),
        colored(bd.Pos(0, 0, 5.2) * bd.Box(14.0, 4.4, 8.2), "#2c3038", f"{label}_inner"),
    ]
    for row in (-1.27, 1.27):
        for i in range(6):
            px = -6.35 + i * 2.54
            parts.append(colored(bd.Pos(px, row, 3.5) * bd.Box(0.64, 0.64, 10.5), "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_terminal_block_2p(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 5.0) * bd.Box(10.2, 7.6, 10.0), "#1e6091", f"{label}_body")]
    for sx in (-2.5, 2.5):
        parts.append(colored(bd.Pos(sx, 0, 10.1) * bd.Cylinder(radius=1.6, height=0.6), "#d8dee4", f"{label}_screw"))
        parts.append(colored(bd.Pos(sx, 0, -1.0) * bd.Box(1.0, 0.8, 3.2), "#cfd6dc", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_electrolytic_cap(label: str) -> bd.Compound:
    parts = [
        colored(bd.Pos(0, 0, 6.2) * bd.Cylinder(radius=4.0, height=11.4), "#1a2639", f"{label}_body"),
        colored(bd.Pos(0, 0, 11.95) * bd.Cylinder(radius=3.5, height=0.25), "#d0d7de", f"{label}_top"),
        colored(bd.Pos(3.55, 0, 6.2) * bd.Box(1.0, 2.0, 11.2), "#c9d1d9", f"{label}_neg"),
    ]
    for sx in (-1.75, 1.75):
        parts.append(colored(bd.Pos(sx, 0, -0.5) * bd.Cylinder(radius=0.35, height=3.2), "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_ceramic_cap(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 4.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=2.5, height=2.2), "#d97706", f"{label}_disc")]
    for sy in (-2.54, 2.54):
        parts.append(colored(bd.Pos(0, sy, 1.2) * bd.Cylinder(radius=0.3, height=5.0), "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_axial_resistor(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.25, height=6.4), "#d6b88c", f"{label}_body")]
    for bx, col in [(-2.1, "#6b3e26"), (-0.8, "#18181b"), (0.5, "#ea580c"), (2.1, "#d4af37")]:
        parts.append(colored(bd.Pos(bx, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.3, height=0.55), col, f"{label}_b"))
    parts.append(colored(bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.32, height=10.16), "#cfd6dc", f"{label}_w"))
    for sx in (-5.08, 5.08):
        parts.append(colored(bd.Pos(sx, 0, 0.2) * bd.Cylinder(radius=0.32, height=3.0), "#cfd6dc", f"{label}_l"))
    return bd.Compound(children=parts, label=label)


def make_wire_jumper(label: str, pitch_mm: float, vertical: bool = False, color: str = "#dc2626") -> bd.Compound:
    half = pitch_mm / 2.0
    parts = [
        colored(bd.Pos(0, 0, 1.5) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.58, height=pitch_mm - 2.0), color, f"{label}_ins"),
        colored(bd.Pos(0, 0, 1.5) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.32, height=pitch_mm), "#cfd6dc", f"{label}_w"),
    ]
    for sx in (-half, half):
        parts.append(colored(bd.Pos(sx, 0, 0.15) * bd.Cylinder(radius=0.32, height=2.9), "#cfd6dc", f"{label}_l"))
    comp = bd.Compound(children=parts, label=label)
    return bd.Rot(0, 0, 90) * comp if vertical else comp


@memo
def build_board_assembly() -> bd.Compound:
    z = BOARD_T
    items: list[bd.Shape] = [make_board_substrate(), make_bottom_copper()]

    x, y = kxy(47.3, 5.5)
    items.append(bd.Pos(x, y, z) * make_terminal_block_2p("J5_VMOT_12V"))

    x, y = kxy(47.3, 58.6)
    items.append(bd.Pos(x, y, z) * make_idc_2x6("J6_LOGIC_2x6"))

    for aref, jref, cref_b, cref_v in [
        ("A4", "J4", "C4", "C8"),
        ("A3", "J3", "C3", "C7"),
        ("A2", "J2", "C2", "C6"),
        ("A1", "J1", "C1", "C5"),
    ]:
        ax = AX[aref]
        items.append(bd.Pos(*kxy(ax, AY), z) * make_tmc2208(f"{aref}_TMC2208"))
        items.append(bd.Pos(*kxy(ax, 6.8), z) * make_header_1x4(f"{jref}_MOTOR"))
        items.append(bd.Pos(*kxy(ax - 7.8, 17.4), z) * make_electrolytic_cap(f"{cref_b}_100uF"))
        items.append(bd.Pos(*kxy(ax + 7.2, 17.4), z) * make_ceramic_cap(f"{cref_v}_100nF"))

    items.append(bd.Pos(*kxy(33.5, 57.5), z) * make_ceramic_cap("C9_100nF"))
    items.append(bd.Pos(*kxy(51.2, 43.4), z) * make_axial_resistor("R1_10k_EN_PU"))

    jumpers = [
        ("JP1", 46.2, 30.2, 10.16, True, "#dc2626"),
        ("JP2", 30.8, 11.4, 20.32, False, "#dc2626"),
        ("JP3", 56.4, 11.4, 20.32, False, "#dc2626"),
        ("JP4", 79.6, 11.4, 20.32, False, "#dc2626"),
        ("JP5", 19.8, 40.2, 10.16, False, "#eab308"),
        ("JP6", 43.2, 40.2, 15.24, False, "#eab308"),
        ("JP7", 67.8, 40.2, 10.16, False, "#eab308"),
        ("JP8", 21.09, 50.5, 10.16, True, "#2563eb"),
        ("JP9", 29.0, 56.6, 15.24, True, "#2563eb"),
        ("JP10", 69.09, 56.2, 15.24, True, "#2563eb"),
        ("JP11", 60.0, 49.5, 10.16, True, "#eab308"),
        ("JP12", 40.0, 52.4, 12.70, False, "#dc2626"),
        ("JP13", 38.6, 45.8, 10.16, False, "#2563eb"),
        ("JP14", 76.5, 50.5, 10.16, True, "#18181b"),
    ]
    for jref, jx, jy, pitch, vert, col in jumpers:
        items.append(bd.Pos(*kxy(jx, jy), z) * make_wire_jumper(jref, pitch, vert, col))

    return bd.Compound(children=items, label="CDPR_4Ch_TMC2208_Driver_1S_FR2")


@model
def cdpr_driver_4ch_1s_3d():
    """Complete assembled 3D presentation of the 4-Channel TMC2208 Driver Board (94.6x66.0 mm)."""
    return build_board_assembly()


if __name__ == "__main__":
    cdpr_driver_4ch_1s_3d()
