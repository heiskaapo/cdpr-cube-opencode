"""3D Visual Assembly of the CDPR Cube 4x TMC2208 Single-Sided THT Driver Board (Rev 2.0).

Run with:
    cad run pcb/scripts/cdpr_driver_board_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import memo, model

BOARD_W = 120.0
BOARD_H = 92.0
BOARD_T = 1.6
CHAMFER = 2.5

DX = 58.0
PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_driver_board.kicad_pcb"


def kxy(x_mm: float, y_mm: float) -> tuple[float, float]:
    """Convert KiCad top-left (+Y down) coordinates to 3D CAD (+Y up)."""
    return x_mm, BOARD_H - y_mm


def colored(shape: bd.Shape, color: str, label: str = "") -> bd.Shape:
    shape.color = color
    if label:
        shape.label = label
    return shape


def make_board_substrate() -> bd.Shape:
    """120 x 92 x 1.6 mm chamfered FR-2 phenolic single-sided PCB substrate with M3 holes."""
    c = CHAMFER
    w, h = BOARD_W, BOARD_H
    pts = [
        (c, 0), (w - c, 0),
        (w, c), (w, h - c),
        (w - c, h), (c, h),
        (0, h - c), (0, c),
    ]
    with bd.BuildPart() as bp:
        with bd.BuildSketch(bd.Plane.XY):
            with bd.BuildLine():
                bd.Polyline(*pts, close=True)
            bd.make_face()
        bd.extrude(amount=BOARD_T)
        # 4x M3 corner mounting holes (3.2 mm dia)
        with bd.Locations([(5.0, 5.0), (115.0, 5.0), (5.0, 87.0), (115.0, 87.0)]):
            bd.Hole(radius=1.6, depth=BOARD_T + 1.0)
    return colored(bp.part, "#b8894c", "FR2_Substrate")


def make_bottom_copper() -> bd.Compound:
    """Extrude actual B.Cu tracks and THT copper pad rings on the bottom face (z = -0.06..0)."""
    text = PCB_FILE.read_text(encoding="utf-8")
    seg_pat = re.compile(
        r"\(segment\s+\(start\s+([-\d.]+)\s+([-\d.]+)\)\s+\(end\s+([-\d.]+)\s+([-\d.]+)\)"
        r"\s+\(width\s+([-\d.]+)\)\s+\(layer\s+\"B\.Cu\"\)"
    )
    cu_shapes = []
    # Subtle copper perimeter frame + actual B.Cu tracks
    for m in seg_pat.finditer(text):
        x0, y0 = kxy(float(m.group(1)), float(m.group(2)))
        x1, y1 = kxy(float(m.group(3)), float(m.group(4)))
        w = float(m.group(5))
        length = math.hypot(x1 - x0, y1 - y0)
        if length < 0.05:
            continue
        ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        track = (
            bd.Pos(mx, my, -0.03)
            * bd.Rot(0, 0, ang)
            * bd.Box(length + w * 0.6, w, 0.06)
        )
        cu_shapes.append(track)

    # Bottom copper solder-pad rings for mounting holes (M3 clear) & key THT headers
    cu_compound = bd.Compound(children=cu_shapes)
    return colored(cu_compound, "#d88a3d", "Bottom_Copper_BCu")


def make_xiao_rp2040(label: str) -> bd.Compound:
    """Seeed XIAO RP2040 seated in 2x7 2.54mm female THT sockets, USB-C toward -Y."""
    parts = []
    # Two 1x7 female pin sockets (15.24 mm apart along X, 7 pins along Y)
    for sx in (-7.62, 7.62):
        sock = bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 17.8, 8.5)
        parts.append(colored(sock, "#1f2328", f"{label}_socket"))
        for i in range(7):
            py = -7.62 + i * 2.54
            pin = bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0)
            parts.append(colored(pin, "#d4af37", f"{label}_pin"))

    # XIAO PCB sitting on top of sockets (z = 8.5..10.1)
    pcb = bd.Pos(0, 0, 9.3) * bd.Box(17.8, 21.0, 1.6)
    parts.append(colored(pcb, "#162436", f"{label}_pcb"))

    # USB-C metal shell protruding cleanly toward -Y (bottom board edge)
    usbc = bd.Pos(0, -8.5, 11.7) * bd.Box(8.9, 7.4, 3.2)
    parts.append(colored(usbc, "#c8cfd6", f"{label}_usbc"))

    # RP2040 QFN chip in center
    mcu = bd.Pos(0, 1.5, 10.55) * bd.Box(7.0, 7.0, 0.9)
    parts.append(colored(mcu, "#24272c", f"{label}_rp2040"))

    # Tiny tactile RST and BOOT buttons
    for bx in (-4.8, 4.8):
        btn = bd.Pos(bx, -2.5, 10.6) * bd.Box(2.4, 3.4, 1.0)
        parts.append(colored(btn, "#adb5bd", f"{label}_btn"))

    # Gold castellated edge pads along left/right of XIAO PCB
    for sx in (-8.3, 8.3):
        for i in range(7):
            py = -7.62 + i * 2.54
            pad = bd.Pos(sx, py, 10.15) * bd.Box(1.2, 1.4, 0.12)
            parts.append(colored(pad, "#d4af37", f"{label}_pad"))

    return bd.Compound(children=parts, label=label)


def make_tmc2208(label: str) -> bd.Compound:
    """TMC2208 SilentStepStick (rotated horizontally: 20.4mm X by 15.2mm Y) in 2x8 sockets with heatsink."""
    parts = []
    # Two 1x8 female pin sockets (12.70 mm apart along Y, 8 pins along X)
    for sy in (-6.35, 6.35):
        sock = bd.Pos(0, sy, 4.25) * bd.Box(20.32, 2.54, 8.5)
        parts.append(colored(sock, "#1f2328", f"{label}_socket"))
        for i in range(8):
            px = -8.89 + i * 2.54
            pin = bd.Pos(px, sy, -0.75) * bd.Box(0.64, 0.64, 3.0)
            parts.append(colored(pin, "#d4af37", f"{label}_pin"))

    # StepStick PCB (20.4 x 15.2 x 1.6 mm) on top of sockets (z = 8.5..10.1)
    pcb = bd.Pos(0, 0, 9.3) * bd.Box(20.4, 15.2, 1.6)
    parts.append(colored(pcb, "#e8edf2", f"{label}_pcb"))

    # Blue anodized aluminum finned heatsink (9 x 9 x 5.2 mm)
    hs_base = bd.Pos(-0.8, 0, 11.1) * bd.Box(9.0, 9.0, 2.0)
    parts.append(colored(hs_base, "#2b6cb0", f"{label}_heatsink_base"))
    for fi in range(4):
        fx = -4.3 + fi * 2.33
        fin = bd.Pos(fx, 0, 13.7) * bd.Box(1.1, 9.0, 3.2)
        parts.append(colored(fin, "#3182ce", f"{label}_heatsink_fin"))

    # Brass Vref trimpot on right end of StepStick
    pot_body = bd.Pos(6.6, -2.5, 11.1) * bd.Box(3.4, 3.4, 2.0)
    pot_screw = bd.Pos(6.6, -2.5, 12.25) * bd.Cylinder(radius=1.1, height=0.35)
    parts.append(colored(pot_body, "#cbd5e0", f"{label}_pot"))
    parts.append(colored(pot_screw, "#d4af37", f"{label}_pot_screw"))

    return bd.Compound(children=parts, label=label)


def make_header_1x4(label: str) -> bd.Compound:
    """1x4 2.54 mm vertical male pin header along X."""
    parts = []
    base = bd.Pos(0, 0, 1.27) * bd.Box(10.16, 2.54, 2.54)
    parts.append(colored(base, "#1f2328", f"{label}_base"))
    for i in range(4):
        px = -3.81 + i * 2.54
        pin = bd.Pos(px, 0, 3.8) * bd.Box(0.64, 0.64, 11.0)
        parts.append(colored(pin, "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_terminal_block_2p(label: str) -> bd.Compound:
    """2-position 5.0 mm THT screw terminal block (blue housing + silver screws)."""
    parts = []
    body = bd.Pos(0, 0, 5.0) * bd.Box(10.2, 7.6, 10.0)
    parts.append(colored(body, "#1e6091", f"{label}_body"))
    for sx in (-2.5, 2.5):
        screw = bd.Pos(sx, 0, 10.1) * bd.Cylinder(radius=1.6, height=0.6)
        parts.append(colored(screw, "#d8dee4", f"{label}_screw"))
        pin = bd.Pos(sx, 0, -1.0) * bd.Box(1.0, 0.8, 3.2)
        parts.append(colored(pin, "#cfd6dc", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_electrolytic_cap(label: str) -> bd.Compound:
    """Radial electrolytic bulk capacitor (Ø8 x 11.5 mm, 3.5 mm pitch along X)."""
    parts = []
    body = bd.Pos(0, 0, 6.2) * bd.Cylinder(radius=4.0, height=11.4)
    top = bd.Pos(0, 0, 11.95) * bd.Cylinder(radius=3.5, height=0.25)
    stripe = bd.Pos(3.55, 0, 6.2) * bd.Box(1.0, 2.0, 11.2)
    parts.append(colored(body, "#1a2639", f"{label}_body"))
    parts.append(colored(top, "#d0d7de", f"{label}_top"))
    parts.append(colored(stripe, "#c9d1d9", f"{label}_neg_stripe"))
    for sx in (-1.75, 1.75):
        lead = bd.Pos(sx, 0, -0.5) * bd.Cylinder(radius=0.35, height=3.2)
        parts.append(colored(lead, "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_ceramic_cap(label: str) -> bd.Compound:
    """Radial ceramic disc decoupling capacitor (Ø5 x 2.5 mm, 5.08 mm pitch along Y)."""
    parts = []
    disc = (
        bd.Pos(0, 0, 4.6)
        * bd.Rot(0, 90, 0)
        * bd.Cylinder(radius=2.5, height=2.2)
    )
    parts.append(colored(disc, "#d97706", f"{label}_disc"))
    for sy in (-2.54, 2.54):
        lead = bd.Pos(0, sy, 1.2) * bd.Cylinder(radius=0.3, height=5.0)
        parts.append(colored(lead, "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_axial_resistor(label: str, vertical: bool = False) -> bd.Compound:
    """10k axial THT resistor (10.16 mm pitch) with brown-black-orange-gold color bands."""
    parts = []
    body = bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.25, height=6.4)
    parts.append(colored(body, "#d6b88c", f"{label}_body"))
    # 10k 5% color bands: Brown, Black, Orange, Gold
    for bx, col in [(-2.1, "#6b3e26"), (-0.8, "#18181b"), (0.5, "#ea580c"), (2.1, "#d4af37")]:
        band = bd.Pos(bx, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.3, height=0.55)
        parts.append(colored(band, col, f"{label}_band"))
    # Axial leads spanning +-5.08 mm
    top_wire = bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.32, height=10.16)
    parts.append(colored(top_wire, "#cfd6dc", f"{label}_wire"))
    for sx in (-5.08, 5.08):
        leg = bd.Pos(sx, 0, 0.2) * bd.Cylinder(radius=0.32, height=3.0)
        parts.append(colored(leg, "#cfd6dc", f"{label}_leg"))
    comp = bd.Compound(children=parts, label=label)
    if vertical:
        comp = bd.Rot(0, 0, 90) * comp
    return comp


def make_wire_jumper(label: str, vertical: bool = False) -> bd.Compound:
    """Top-side 22 AWG insulated wire jumper spanning 10.16 mm on 3.3V logic rails."""
    parts = []
    insul = bd.Pos(0, 0, 1.5) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.6, height=8.2)
    parts.append(colored(insul, "#dc2626", f"{label}_insul"))
    top_wire = bd.Pos(0, 0, 1.5) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.32, height=10.16)
    parts.append(colored(top_wire, "#cfd6dc", f"{label}_wire"))
    for sx in (-5.08, 5.08):
        leg = bd.Pos(sx, 0, 0.15) * bd.Cylinder(radius=0.32, height=2.9)
        parts.append(colored(leg, "#cfd6dc", f"{label}_leg"))
    comp = bd.Compound(children=parts, label=label)
    if vertical:
        comp = bd.Rot(0, 0, 90) * comp
    return comp


@memo
def build_board_assembly() -> bd.Compound:
    z_top = BOARD_T
    items: list[bd.Shape] = [
        make_board_substrate(),
        make_bottom_copper(),
    ]

    # Top-center 12V screw terminal J5
    x, y = kxy(60.0, 11.5)
    items.append(bd.Pos(x, y, z_top) * make_terminal_block_2p("J5_VMOT_12V"))

    # 4x Motor headers J4..J1 along top edge
    for ref, kx in [("J4_M4", 18.0), ("J3_M3", 44.0), ("J2_M2", 18.0 + DX), ("J1_M1", 44.0 + DX)]:
        x, y = kxy(kx, 11.5)
        items.append(bd.Pos(x, y, z_top) * make_header_1x4(ref))

    # 4x TMC2208 SilentStepSticks A4..A1
    for ref, kx in [("A4_TMC2208", 18.0), ("A3_TMC2208", 44.0), ("A2_TMC2208", 18.0 + DX), ("A1_TMC2208", 44.0 + DX)]:
        x, y = kxy(kx, 35.5)
        items.append(bd.Pos(x, y, z_top) * make_tmc2208(ref))

    # 4x Radial electrolytic bulk capacitors C4..C1
    for ref, kx in [("C4_Bulk", 9.5), ("C3_Bulk", 35.5), ("C2_Bulk", 9.5 + DX), ("C1_Bulk", 35.5 + DX)]:
        x, y = kxy(kx, 21.5)
        items.append(bd.Pos(x, y, z_top) * make_electrolytic_cap(ref))

    # 6x Radial ceramic decoupling capacitors C8..C5, C10, C9
    for ref, kx, ky in [
        ("C8_100nF", 26.89, 21.5),
        ("C7_100nF", 52.89, 21.5),
        ("C6_100nF", 26.89 + DX, 21.5),
        ("C5_100nF", 52.89 + DX, 21.5),
        ("C10_100nF", 17.5, 82.3),
        ("C9_100nF", 17.5 + DX, 82.3),
    ]:
        x, y = kxy(kx, ky)
        items.append(bd.Pos(x, y, z_top) * make_ceramic_cap(ref))

    # 2x Seeed XIAO RP2040 MCUs U2 (left) and U1 (right)
    for ref, kx in [("U2_XIAO_RP2040_B2", 31.0), ("U1_XIAO_RP2040_B1", 31.0 + DX)]:
        x, y = kxy(kx, 78.5)
        items.append(bd.Pos(x, y, z_top) * make_xiao_rp2040(ref))

    # 4x 10k axial EN pull-up resistors R4..R1
    for ref, kx, ky, vert in [
        ("R4_10k", 10.5, 53.0, True),
        ("R3_10k", 31.0, 50.0, False),
        ("R2_10k", 10.5 + DX, 53.0, True),
        ("R1_10k", 31.0 + DX, 50.0, False),
    ]:
        x, y = kxy(kx, ky)
        items.append(bd.Pos(x, y, z_top) * make_axial_resistor(ref, vertical=vert))

    # 7x Top-side 3.3V wire jumpers JP1..JP7
    for ref, kx, ky, vert in [
        ("JP4_0R", 21.0, 61.5, False),
        ("JP5_0R", 31.0, 36.0, True),
        ("JP6_0R", 34.5, 60.5, False),
        ("JP7_0R", 56.5, 36.0, True),
        ("JP1_0R", 21.0 + DX, 61.5, False),
        ("JP2_0R", 31.0 + DX, 36.0, True),
        ("JP3_0R", 34.5 + DX, 60.5, False),
    ]:
        x, y = kxy(kx, ky)
        items.append(bd.Pos(x, y, z_top) * make_wire_jumper(ref, vertical=vert))

    return bd.Compound(children=items, label="CDPR_Driver_Board_Rev2_3D")


@model
def cdpr_driver_board_3d():
    """Complete assembled 3D presentation of the CDPR Cube 4x TMC2208 Single-Sided THT PCB."""
    return build_board_assembly()


if __name__ == "__main__":
    cdpr_driver_board_3d()
