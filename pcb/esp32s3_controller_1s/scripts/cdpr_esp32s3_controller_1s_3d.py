"""3D Visual Assembly of the CDPR Cube Arduino Nano ESP32 8-Channel Controller Board (78.0 x 60.0 mm).

Run with:
    cad run pcb/esp32s3_controller_1s/scripts/cdpr_esp32s3_controller_1s_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import model
from cad.build123d import memo

BOARD_W = 78.0
BOARD_H = 60.0
BOARD_T = 1.6
CHAMFER = 2.5

PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_esp32s3_controller_1s.kicad_pcb"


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
        with bd.Locations([(4.0, 4.0), (w - 4.0, 4.0), (4.0, h - 4.0), (w - 4.0, h - 4.0)]):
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


def make_arduino_nano_esp32(label: str) -> bd.Compound:
    """Arduino Nano ESP32 (ABX00083) in dual 15-pin female sockets, USB-C facing -Y (bottom edge)."""
    parts = []
    # Dual 15-pin 2.54mm female sockets
    for sx in (-7.62, 7.62):
        parts.append(colored(bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 38.1, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(15):
            py = -17.78 + i * 2.54
            parts.append(colored(bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0), "#d4af37", f"{label}_pin"))
    # Teal Arduino Nano ESP32 PCB (18 x 45 mm)
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(18.0, 44.5, 1.6), "#00878f", f"{label}_pcb"))
    # u-blox NORA-W106 ESP32-S3 shielded module near top (+Y end)
    parts.append(colored(bd.Pos(0, 12.0, 11.2) * bd.Box(10.4, 14.3, 2.2), "#c8cfd6", f"{label}_nora_w106"))
    # USB-C receptacle at bottom (-Y end)
    parts.append(colored(bd.Pos(0, -19.5, 11.7) * bd.Box(8.9, 7.4, 3.2), "#c8cfd6", f"{label}_usbc"))
    # Tactile reset button
    parts.append(colored(bd.Pos(0, -5.5, 10.9) * bd.Box(3.5, 4.2, 1.6), "#e5e7eb", f"{label}_rst_btn"))
    # Gold castellated side pads
    for sx in (-8.5, 8.5):
        for i in range(15):
            py = -17.78 + i * 2.54
            parts.append(colored(bd.Pos(sx, py, 10.15) * bd.Box(1.1, 1.4, 0.12), "#d4af37", f"{label}_pad"))
    return bd.Compound(children=parts, label=label)


def make_idc_2x6(label: str, rot_deg: float = 0.0) -> bd.Compound:
    parts = [
        colored(bd.Pos(0, 0, 4.5) * bd.Box(16.2, 6.4, 9.0), "#181a1f", f"{label}_shroud"),
        colored(bd.Pos(0, 0, 5.2) * bd.Box(14.0, 4.4, 8.2), "#2c3038", f"{label}_inner"),
    ]
    for row in (-1.27, 1.27):
        for i in range(6):
            px = -6.35 + i * 2.54
            parts.append(colored(bd.Pos(px, row, 3.5) * bd.Box(0.64, 0.64, 10.5), "#d4af37", f"{label}_pin"))
    comp = bd.Compound(children=parts, label=label)
    return bd.Rot(0, 0, rot_deg) * comp if rot_deg else comp


def make_header_1xn(label: str, n: int) -> bd.Compound:
    w = n * 2.54
    parts = [colored(bd.Pos(0, 0, 1.27) * bd.Box(w, 2.54, 2.54), "#1f2328", f"{label}_base")]
    for i in range(n):
        px = -((n - 1) / 2.0) * 2.54 + i * 2.54
        parts.append(colored(bd.Pos(px, 0, 3.8) * bd.Box(0.64, 0.64, 11.0), "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_ceramic_cap(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 4.6) * bd.Rot(90, 0, 0) * bd.Cylinder(radius=2.5, height=2.2), "#d97706", f"{label}_disc")]
    for sx in (-2.54, 2.54):
        parts.append(colored(bd.Pos(sx, 0, 1.2) * bd.Cylinder(radius=0.3, height=5.0), "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_wire_jumper(label: str, pitch_mm: float = 10.16, vertical: bool = False, color: str = "#18181b") -> bd.Compound:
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

    items.append(bd.Pos(*kxy(39.0, 32.0), z) * make_arduino_nano_esp32("U1_NANO_ESP32_ABX00083"))
    items.append(bd.Pos(*kxy(16.5, 33.27), z) * make_idc_2x6("J1_BANK_A_M1_M4", rot_deg=90))
    items.append(bd.Pos(*kxy(61.5, 35.81), z) * make_idc_2x6("J2_BANK_B_M5_M8", rot_deg=90))
    items.append(bd.Pos(*kxy(24.8, 7.6), z) * make_header_1xn("J3_UART_AUX", 3))
    items.append(bd.Pos(*kxy(21.5, 54.0), z) * make_header_1xn("J4_ESTOP_D11", 2))
    items.append(bd.Pos(*kxy(14.5, 11.5), z) * make_ceramic_cap("C1_100nF"))
    items.append(bd.Pos(*kxy(55.0, 8.2), z) * make_ceramic_cap("C2_100nF"))

    for jref, jx, jy, vert, col in [
        ("JP1", 11.2, 20.5, True, "#18181b"),
        ("JP2", 11.2, 46.5, True, "#18181b"),
        ("JP3", 66.8, 22.8, True, "#18181b"),
        ("JP4", 66.8, 49.0, True, "#18181b"),
        ("JP5", 22.5, 21.8, True, "#dc2626"),
        ("JP6", 41.5, 6.2, False, "#18181b"),
    ]:
        items.append(bd.Pos(*kxy(jx, jy), z) * make_wire_jumper(jref, 10.16, vert, col))

    return bd.Compound(children=items, label="CDPR_Nano_ESP32_8Ch_Controller_1S_FR2")


@model
def cdpr_esp32s3_controller_1s_3d():
    """Complete assembled 3D presentation of the Arduino Nano ESP32 8-Channel Controller Board (78x60 mm)."""
    return build_board_assembly()


if __name__ == "__main__":
    cdpr_esp32s3_controller_1s_3d()
