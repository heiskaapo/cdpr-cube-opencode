"""3D Visual Assembly of the CDPR Cube 4x TMC2208 Compact 2-Sided THT Driver Board (76x64 mm, 0 jumpers).

Run with:
    cad run pcb/compact_2sided/scripts/cdpr_driver_compact_2s_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import model
from cad.build123d import memo

BOARD_W = 76.0
BOARD_H = 64.0
BOARD_T = 1.6
CHAMFER = 2.5

PCB_FILE = pathlib.Path(__file__).resolve().parent.parent / "kicad" / "cdpr_driver_compact_2s.kicad_pcb"


def kxy(x_mm: float, y_mm: float) -> tuple[float, float]:
    """Convert KiCad top-left (+Y down) coordinates to 3D CAD (+Y up)."""
    return x_mm, BOARD_H - y_mm


def colored(shape: bd.Shape, color: str, label: str = "") -> bd.Shape:
    shape.color = color
    if label:
        shape.label = label
    return shape


def make_board_substrate() -> bd.Shape:
    """76 x 64 x 1.6 mm chamfered FR-2 double-sided PCB substrate with 4x M3 holes."""
    c, w, h = CHAMFER, BOARD_W, BOARD_H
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
        with bd.Locations([(3.8, 3.6), (w - 3.8, 3.6), (3.8, h - 3.6), (w - 3.8, h - 3.6)]):
            bd.Hole(radius=1.6, depth=BOARD_T + 1.0)
    return colored(bp.part, "#b8894c", "FR2_DoubleSided_Substrate")


def make_copper_layers() -> list[bd.Shape]:
    """Extrude actual F.Cu and B.Cu tracks plus flush hand-soldered wire-vias."""
    text = PCB_FILE.read_text(encoding="utf-8")
    seg_pat = re.compile(
        r"\(segment\s+\(start\s+([-\d.]+)\s+([-\d.]+)\)\s+\(end\s+([-\d.]+)\s+([-\d.]+)\)"
        r"\s+\(width\s+([-\d.]+)\)\s+\(layer\s+\"([FB]\.Cu)\"\)"
    )
    f_shapes, b_shapes = [], []
    for m in seg_pat.finditer(text):
        x0, y0 = kxy(float(m.group(1)), float(m.group(2)))
        x1, y1 = kxy(float(m.group(3)), float(m.group(4)))
        w = float(m.group(5))
        lay = m.group(6)
        length = math.hypot(x1 - x0, y1 - y0)
        if length < 0.05:
            continue
        ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        z = BOARD_T + 0.03 if lay == "F.Cu" else -0.03
        track = bd.Pos(mx, my, z) * bd.Rot(0, 0, ang) * bd.Box(length + w * 0.6, w, 0.06)
        (f_shapes if lay == "F.Cu" else b_shapes).append(track)

    via_pat = re.compile(r"\(via\s+\(at\s+([-\d.]+)\s+([-\d.]+)\)\s+\(size\s+([-\d.]+)\)\s+\(drill\s+([-\d.]+)\)")
    via_shapes = []
    for m in via_pat.finditer(text):
        vx, vy = kxy(float(m.group(1)), float(m.group(2)))
        dia = float(m.group(3))
        # Copper pads on both sides + flush solder-wire barrel
        pad_t = bd.Pos(vx, vy, BOARD_T + 0.04) * bd.Cylinder(radius=dia / 2.0, height=0.08)
        pad_b = bd.Pos(vx, vy, -0.04) * bd.Cylinder(radius=dia / 2.0, height=0.08)
        wire = bd.Pos(vx, vy, BOARD_T / 2.0) * bd.Cylinder(radius=0.35, height=BOARD_T + 0.4)
        via_shapes.extend([pad_t, pad_b, wire])

    return [
        colored(bd.Compound(children=f_shapes), "#d88a3d", "Top_Copper_FCu"),
        colored(bd.Compound(children=b_shapes), "#c97a2d", "Bottom_Copper_BCu"),
        colored(bd.Compound(children=via_shapes), "#d4af37", "Wire_Vias_1p8mm"),
    ]


def make_xiao_rp2040(label: str, rot_deg: float = 0.0) -> bd.Compound:
    """Seeed XIAO RP2040 in 2x7 sockets. rot=0 => USB-C toward +Y (top edge); rot=180 => toward -Y (bottom edge)."""
    parts = []
    for sx in (-7.62, 7.62):
        sock = bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 17.8, 8.5)
        parts.append(colored(sock, "#1f2328", f"{label}_socket"))
        for i in range(7):
            py = -7.62 + i * 2.54
            pin = bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0)
            parts.append(colored(pin, "#d4af37", f"{label}_pin"))
    pcb = bd.Pos(0, 0, 9.3) * bd.Box(17.8, 21.0, 1.6)
    parts.append(colored(pcb, "#162436", f"{label}_pcb"))
    # Local 0 deg in KiCad has USB-C at -Y_kicad == +Y_3d!
    usbc = bd.Pos(0, 8.5, 11.7) * bd.Box(8.9, 7.4, 3.2)
    parts.append(colored(usbc, "#c8cfd6", f"{label}_usbc"))
    mcu = bd.Pos(0, -1.5, 10.55) * bd.Box(7.0, 7.0, 0.9)
    parts.append(colored(mcu, "#24272c", f"{label}_rp2040"))
    for bx in (-4.8, 4.8):
        btn = bd.Pos(bx, 2.5, 10.6) * bd.Box(2.4, 3.4, 1.0)
        parts.append(colored(btn, "#adb5bd", f"{label}_btn"))
    for sx in (-8.3, 8.3):
        for i in range(7):
            py = -7.62 + i * 2.54
            pad = bd.Pos(sx, py, 10.15) * bd.Box(1.2, 1.4, 0.12)
            parts.append(colored(pad, "#d4af37", f"{label}_pad"))
    comp = bd.Compound(children=parts, label=label)
    if abs(rot_deg) > 1e-3:
        comp = bd.Rot(0, 0, rot_deg) * comp
    return comp


def make_tmc2208(label: str, rot_deg: float = 0.0) -> bd.Compound:
    """Vertical TMC2208 SilentStepStick (15.2mm X by 20.4mm Y at 0 deg) in 2x8 sockets with heatsink."""
    parts = []
    for sx in (-6.35, 6.35):
        sock = bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 20.32, 8.5)
        parts.append(colored(sock, "#1f2328", f"{label}_socket"))
        for i in range(8):
            py = -8.89 + i * 2.54
            pin = bd.Pos(sx, py, -0.75) * bd.Box(0.64, 0.64, 3.0)
            parts.append(colored(pin, "#d4af37", f"{label}_pin"))
    pcb = bd.Pos(0, 0, 9.3) * bd.Box(15.2, 20.4, 1.6)
    parts.append(colored(pcb, "#e8edf2", f"{label}_pcb"))
    hs_base = bd.Pos(0, 0.8, 11.1) * bd.Box(9.0, 9.0, 2.0)
    parts.append(colored(hs_base, "#2b6cb0", f"{label}_heatsink_base"))
    for fi in range(4):
        fy = -2.7 + fi * 2.33
        fin = bd.Pos(0, fy, 13.7) * bd.Box(9.0, 1.1, 3.2)
        parts.append(colored(fin, "#3182ce", f"{label}_heatsink_fin"))
    pot_body = bd.Pos(2.5, -6.6, 11.1) * bd.Box(3.4, 3.4, 2.0)
    pot_screw = bd.Pos(2.5, -6.6, 12.25) * bd.Cylinder(radius=1.1, height=0.35)
    parts.append(colored(pot_body, "#cbd5e0", f"{label}_pot"))
    parts.append(colored(pot_screw, "#d4af37", f"{label}_pot_screw"))
    comp = bd.Compound(children=parts, label=label)
    if abs(rot_deg) > 1e-3:
        comp = bd.Rot(0, 0, rot_deg) * comp
    return comp


def make_header_1x4(label: str, rot_deg: float = 90.0) -> bd.Compound:
    parts = []
    base = bd.Pos(0, 0, 1.27) * bd.Box(10.16, 2.54, 2.54)
    parts.append(colored(base, "#1f2328", f"{label}_base"))
    for i in range(4):
        px = -3.81 + i * 2.54
        pin = bd.Pos(px, 0, 3.8) * bd.Box(0.64, 0.64, 11.0)
        parts.append(colored(pin, "#d4af37", f"{label}_pin"))
    return bd.Rot(0, 0, rot_deg) * bd.Compound(children=parts, label=label)


def make_terminal_block_2p(label: str) -> bd.Compound:
    parts = []
    body = bd.Pos(0, 0, 5.0) * bd.Box(10.2, 7.6, 10.0)
    parts.append(colored(body, "#1e6091", f"{label}_body"))
    for sx in (-2.5, 2.5):
        screw = bd.Pos(sx, 0, 10.1) * bd.Cylinder(radius=1.6, height=0.6)
        parts.append(colored(screw, "#d8dee4", f"{label}_screw"))
        pin = bd.Pos(sx, 0, -1.0) * bd.Box(1.0, 0.8, 3.2)
        parts.append(colored(pin, "#cfd6dc", f"{label}_pin"))
    return bd.Compound(children=parts, label=label)


def make_electrolytic_cap(label: str, rot_deg: float = 0.0) -> bd.Compound:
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
    comp = bd.Compound(children=parts, label=label)
    if abs(rot_deg) > 1e-3:
        comp = bd.Rot(0, 0, rot_deg) * comp
    return comp


def make_ceramic_cap(label: str) -> bd.Compound:
    parts = []
    disc = bd.Pos(0, 0, 4.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=2.5, height=2.2)
    parts.append(colored(disc, "#d97706", f"{label}_disc"))
    for sy in (-2.54, 2.54):
        lead = bd.Pos(0, sy, 1.2) * bd.Cylinder(radius=0.3, height=5.0)
        parts.append(colored(lead, "#cfd6dc", f"{label}_lead"))
    return bd.Compound(children=parts, label=label)


def make_axial_resistor(label: str, vertical: bool = True) -> bd.Compound:
    parts = []
    body = bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.25, height=6.4)
    parts.append(colored(body, "#d6b88c", f"{label}_body"))
    for bx, col in [(-2.1, "#6b3e26"), (-0.8, "#18181b"), (0.5, "#ea580c"), (2.1, "#d4af37")]:
        band = bd.Pos(bx, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=1.3, height=0.55)
        parts.append(colored(band, col, f"{label}_band"))
    top_wire = bd.Pos(0, 0, 1.6) * bd.Rot(0, 90, 0) * bd.Cylinder(radius=0.32, height=10.16)
    parts.append(colored(top_wire, "#cfd6dc", f"{label}_wire"))
    for sx in (-5.08, 5.08):
        leg = bd.Pos(sx, 0, 0.2) * bd.Cylinder(radius=0.32, height=3.0)
        parts.append(colored(leg, "#cfd6dc", f"{label}_leg"))
    comp = bd.Compound(children=parts, label=label)
    if vertical:
        comp = bd.Rot(0, 0, 90) * comp
    return comp


@memo
def build_board_assembly() -> bd.Compound:
    z_top = BOARD_T
    items: list[bd.Shape] = [make_board_substrate(), *make_copper_layers()]

    # Center column: U2 (top, USB-C +Y), J5 (center), U1 (bottom, USB-C -Y)
    items.append(bd.Pos(*kxy(38.0, 12.8), z_top) * make_xiao_rp2040("U2_XIAO_RP2040_B2", rot_deg=0))
    items.append(bd.Pos(*kxy(38.0, 32.0), z_top) * make_terminal_block_2p("J5_VMOT_12V"))
    items.append(bd.Pos(*kxy(38.0, 51.2), z_top) * make_xiao_rp2040("U1_XIAO_RP2040_B1", rot_deg=180))

    # 4x TMC2208 drivers (left wing 180 deg, right wing 0 deg)
    for ref, kx, ky, rot in [
        ("A3_TMC2208", 16.0, 12.8, 180),
        ("A2_TMC2208", 16.0, 43.6, 180),
        ("A4_TMC2208", 60.0, 20.4, 0),
        ("A1_TMC2208", 60.0, 51.2, 0),
    ]:
        items.append(bd.Pos(*kxy(kx, ky), z_top) * make_tmc2208(ref, rot_deg=rot))

    # 4x Motor headers along left & right edges
    for ref, kx, ky in [
        ("J3_M3", 3.4, 12.8),
        ("J2_M2", 3.4, 43.6),
        ("J4_M4", 72.6, 20.4),
        ("J1_M1", 72.6, 51.2),
    ]:
        items.append(bd.Pos(*kxy(kx, ky), z_top) * make_header_1x4(ref, rot_deg=90))

    # 4x Electrolytic bulk capacitors
    for ref, kx, ky, rot in [
        ("C3_Bulk", 12.4, 28.2, 0),
        ("C2_Bulk", 14.0, 59.0, 0),
        ("C4_Bulk", 62.0, 5.0, 180),
        ("C1_Bulk", 63.6, 35.8, 180),
    ]:
        items.append(bd.Pos(*kxy(kx, ky), z_top) * make_electrolytic_cap(ref, rot_deg=rot))

    # 6x 100nF ceramic decoupling capacitors (all vertical)
    for ref, kx, ky in [
        ("C10_100nF", 49.8, 7.72),
        ("C9_100nF", 26.2, 56.28),
        ("C8_100nF", 72.4, 31.2),
        ("C6_100nF", 3.6, 32.8),
        ("C7_100nF", 26.2, 6.4),
        ("C5_100nF", 49.8, 57.6),
    ]:
        items.append(bd.Pos(*kxy(kx, ky), z_top) * make_ceramic_cap(ref))

    # 4x 10k axial EN pull-up resistors (vertical, zero wire jumpers!)
    for ref, kx, ky in [
        ("R3_10k", 26.2, 16.6),
        ("R2_10k", 26.2, 44.0),
        ("R4_10k", 49.8, 20.0),
        ("R1_10k", 49.8, 47.4),
    ]:
        items.append(bd.Pos(*kxy(kx, ky), z_top) * make_axial_resistor(ref, vertical=True))

    return bd.Compound(children=items, label="CDPR_Compact_2S_3D")


@model
def cdpr_driver_compact_2s_3d():
    """Complete assembled 3D presentation of the Compact 2-Sided (76x64 mm, 0 jumpers) THT PCB."""
    return build_board_assembly()


if __name__ == "__main__":
    cdpr_driver_compact_2s_3d()
