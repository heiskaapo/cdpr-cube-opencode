"""3D Visual Assembly of the CDPR Cube Modular Seeed XIAO RP2040 + 2x TMC2208
Single-Sided FR2 Unit (70.0 x 68.0 mm, TMC2208 drivers mounted COMPONENTS-UP).

Run with:
    cad run pcb/xiao_2ch_1s/scripts/cdpr_xiao_2ch_1s_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import model
from cad.build123d import memo

BOARD_W = 70.0
BOARD_H = 68.0
BOARD_T = 1.6
CHAMFER = 2.5

PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_xiao_2ch_1s.kicad_pcb"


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


def make_tmc2208_compup(label: str) -> bd.Compound:
    """TMC2208 StepStick mounted COMPONENTS-UP in rot=90 orientation (long axis along X).
    Top-side IC, SMD components, and trimpot face UP (+Z).
    """
    parts = []
    # Two 8-pin female sockets along Y = ±6.35 mm
    for sy in (-6.35, 6.35):
        parts.append(colored(bd.Pos(0, sy, 4.25) * bd.Box(20.32, 2.54, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(8):
            px = -8.89 + i * 2.54
            parts.append(colored(bd.Pos(px, sy, -0.75) * bd.Box(0.64, 0.64, 3.0), "#d4af37", f"{label}_pin"))

    # StepStick PCB sitting atop female sockets (z = 8.5 .. 10.1 mm)
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(20.4, 15.2, 1.6), "#f5f5f5", f"{label}_pcb"))

    # Gold header pin tops protruding slightly above PCB
    for sy in (-6.35, 6.35):
        for i in range(8):
            px = -8.89 + i * 2.54
            parts.append(colored(bd.Pos(px, sy, 10.35) * bd.Cylinder(0.45, 0.5), "#d4af37", f"{label}_pad"))

    # TMC2208 QFN IC facing UP on top of the StepStick PCB!
    parts.append(colored(bd.Pos(-0.5, 0.0, 10.65) * bd.Box(5.2, 5.2, 1.1), "#181a1d", f"{label}_ic"))
    # Current sense resistors (2x 1206 SMD) facing UP
    parts.append(colored(bd.Pos(4.0, 2.4, 10.45) * bd.Box(2.2, 1.4, 0.7), "#2c3138", f"{label}_rs1"))
    parts.append(colored(bd.Pos(4.0, -2.4, 10.45) * bd.Box(2.2, 1.4, 0.7), "#2c3138", f"{label}_rs2"))
    # Vref trimpot facing UP on the GND_L / DIR end (left side in rot=90 -> x = -6.5, y = +3.0)
    parts.append(colored(bd.Pos(-6.6, 2.8, 10.95) * bd.Box(3.2, 3.2, 1.7), "#cfd6de", f"{label}_pot_body"))
    parts.append(colored(bd.Pos(-6.6, 2.8, 11.85) * bd.Cylinder(1.0, 0.25), "#9aa4b0", f"{label}_pot_dial"))

    return bd.Compound(children=parts)


def make_xiao_rp2040(label: str) -> bd.Compound:
    """Seeed XIAO RP2040 at rot=180 (USB-C pointing -Y toward bottom board edge)."""
    parts = []
    # Two 7-pin female sockets along X = ±7.62 mm
    for sx in (-7.62, 7.62):
        parts.append(colored(bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 17.78, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(7):
            py = -7.62 + i * 2.54
            parts.append(colored(bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0), "#d4af37", f"{label}_pin"))

    # XIAO RP2040 matte black PCB (17.8 x 21.0 x 1.6 mm)
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(17.8, 21.0, 1.6), "#1a1d22", f"{label}_pcb"))
    # Silver USB-C receptacle pointing -Y (toward bottom edge of carrier board)
    parts.append(colored(bd.Pos(0, -8.5, 11.7) * bd.Box(9.0, 7.2, 3.2), "#c8cfd6", f"{label}_usbc"))
    # RP2040 QFN chip + shield
    parts.append(colored(bd.Pos(0, 2.5, 10.75) * bd.Box(7.2, 7.2, 1.3), "#20242a", f"{label}_rp2040"))
    # BOOT & RESET tactile micro-buttons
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


def make_ceramic_cap(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 3.2) * bd.Box(4.8, 2.2, 4.5), "#d99b26", f"{label}_body")]
    for px in (-2.54, 2.54):
        parts.append(colored(bd.Pos(px, 0, 0.6) * bd.Cylinder(0.28, 3.8), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_axial_resistor(label: str) -> bd.Compound:
    parts = [
        colored(bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(1.25, 6.3), "#4d90c9", f"{label}_body"),
        colored(bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(0.35, 10.16), "#cfd6de", f"{label}_wire"),
    ]
    for px in (-5.08, 5.08):
        parts.append(colored(bd.Pos(px, 0, 0.1) * bd.Cylinder(0.35, 3.0), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_wire_jumper(pitch_mm: float, label: str) -> bd.Compound:
    h = 2.0
    parts = [
        colored(bd.Pos(0, 0, h) * bd.Rot(0, 90, 0) * bd.Cylinder(0.55, pitch_mm), "#e03131", f"{label}_ins"),
    ]
    for px in (-pitch_mm / 2.0, pitch_mm / 2.0):
        parts.append(colored(bd.Pos(px, 0, h / 2.0 - 0.6) * bd.Cylinder(0.35, h + 1.8), "#cfd6de", f"{label}_leg"))
    return bd.Compound(children=parts)


@memo
def build_assembly() -> bd.Compound:
    items: list[bd.Shape] = [make_board_substrate(), make_bottom_copper()]

    def place(shape: bd.Shape, x: float, y: float, rot_deg: float = 0.0) -> None:
        cx, cy = kxy(x, y)
        items.append(bd.Pos(cx, cy, BOARD_T) * bd.Rot(0, 0, rot_deg) * shape)

    # 2x TMC2208 drivers (components-up)
    place(make_tmc2208_compup("A2"), 18.0, 31.0, 0)
    place(make_tmc2208_compup("A1"), 52.0, 31.0, 0)

    # Seeed XIAO RP2040 (USB-C pointing out bottom edge -Y)
    place(make_xiao_rp2040("U1"), 35.0, 56.5, 0)

    # Motor headers & 12V power terminal
    place(make_header_1x04("J2"), 18.0, 8.0, 0)
    place(make_header_1x04("J1"), 52.0, 8.0, 0)
    place(make_terminal_1x02("J3"), 35.0, 6.8, 0)

    # Bulk & decoupling capacitors
    place(make_electrolytic("C2"), 26.2, 18.2, 180)
    place(make_electrolytic("C1"), 60.2, 18.2, 180)
    place(make_ceramic_cap("C4"), 9.0, 17.5, 180)
    place(make_ceramic_cap("C3"), 43.0, 17.5, 180)
    place(make_ceramic_cap("C5"), 21.5, 60.31, 90)

    # 10k EN pull-ups
    place(make_axial_resistor("R2"), 29.42, 42.8, 0)
    place(make_axial_resistor("R1"), 44.58, 42.8, 0)

    # 4x top-side 22 AWG wire jumpers
    place(make_wire_jumper(15.24, "JP1"), 34.0, 31.0, 90)
    place(make_wire_jumper(12.70, "JP2"), 39.5, 21.0, 0)
    place(make_wire_jumper(10.16, "JP3"), 29.3, 12.4, 0)
    place(make_wire_jumper(10.16, "JP4"), 11.65, 48.88, 90)

    return bd.Compound(children=items)


@model
def cdpr_xiao_2ch_1s_3d():
    """Complete assembled 3D presentation of the Modular XIAO RP2040 + 2x TMC2208 Unit (70.0x68.0 mm, Comp-Up)."""
    return build_assembly()


if __name__ == "__main__":
    cdpr_xiao_2ch_1s_3d()
