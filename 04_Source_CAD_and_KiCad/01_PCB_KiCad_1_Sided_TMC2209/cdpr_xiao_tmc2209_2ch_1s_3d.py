"""3D Visual Assembly of the Easy-Solder CDPR Cube Modular Seeed XIAO RP2040 +
2x TMC2209 Single-Sided FR2 UART Unit (78.0 x 69.0 mm, B.Cu only, 0 vias,
6 color-coded top-side 22 AWG wire jumpers, TMC2209 mounted COMPONENTS-DOWN /
ORANGE-GOLD HEATSINK PAD UP, bottom-side copper traces + solder fillets).

Color-coded top-side 22 AWG insulated wire jumpers:
  - RED    (JP1, JP2): +3.3 V logic power to A2 & A1 VIO
  - ORANGE (JP6):      +3.3 V to A2 MS1 (sets A2 = UART Address 1; A1 = Address 0)
  - BLUE   (JP3, JP5): Shared TMC2209 single-wire UART bus (A2.PDN <-> D10 <-> R3/A1.PDN)
  - YELLOW (JP4):      M1 STEP signal hop over M1 DIR

Run with:
    cad run cdpr_xiao_tmc2209_2ch_1s_3d.py
"""

from __future__ import annotations

import math
import pathlib
import re

import build123d as bd
from cad import model
from cad.build123d import memo

BOARD_W = 78.0
BOARD_H = 69.0
BOARD_T = 1.6
CHAMFER = 2.5

PCB_FILE = pathlib.Path(__file__).resolve().parent / "cdpr_xiao_tmc2209_2ch_1s.kicad_pcb"


def kxy(x_mm: float, y_mm: float) -> tuple[float, float]:
    """Convert KiCad top-view coordinates (origin top-left, Y down) to 3D (+Y up)."""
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
        with bd.Locations([(3.8, 3.8), (w - 3.8, 3.8), (3.8, h - 3.8), (w - 3.8, h - 3.8)]):
            bd.Hole(radius=1.6, depth=BOARD_T + 1.0)
    return colored(bp.part, "#b8894c", "FR2_Substrate")


def make_bottom_copper_and_solder() -> list[bd.Shape]:
    """Parse real B.Cu traces and THT pads from the KiCad PCB and add solder fillets."""
    text = PCB_FILE.read_text(encoding="utf-8")

    # 1. Bottom copper segments
    seg_pat = re.compile(
        r"\(segment\s+\(start\s+([-\d.]+)\s+([-\d.]+)\)\s+\(end\s+([-\d.]+)\s+([-\d.]+)\)"
        r"\s+\(width\s+([-\d.]+)\)\s+\(layer\s+\"B\.Cu\"\)"
    )
    cu_shapes: list[bd.Shape] = []
    for m in seg_pat.finditer(text):
        x0, y0 = kxy(float(m.group(1)), float(m.group(2)))
        x1, y1 = kxy(float(m.group(3)), float(m.group(4)))
        w = float(m.group(5))
        length = math.hypot(x1 - x0, y1 - y0)
        if length < 0.05:
            continue
        ang = math.degrees(math.atan2(y1 - y0, x1 - x0))
        mx, my = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        cu_shapes.append(bd.Pos(mx, my, -0.03) * bd.Rot(0, 0, ang) * bd.Box(length + w * 0.5, w, 0.06))

    # 2. Parse THT pads from every footprint for copper pads + shiny solder fillets on B.Cu
    pad_shapes: list[bd.Shape] = []
    solder_shapes: list[bd.Shape] = []

    fp_blocks = re.split(r'\n\s*\(footprint\s+"', text)
    for blk in fp_blocks[1:]:
        at_m = re.search(r"\(at\s+([-\d.]+)\s+([-\d.]+)(?:\s+([-\d.]+))?\)", blk[:400])
        if not at_m:
            continue
        fx, fy = float(at_m.group(1)), float(at_m.group(2))
        fa = float(at_m.group(3)) if at_m.group(3) else 0.0
        rad = math.radians(fa)
        cos_a, sin_a = math.cos(rad), math.sin(rad)

        for pm in re.finditer(
            r'\(pad\s+"([^"]+)"\s+thru_hole\s+(\w+)\s*\n?\s*\(at\s+([-\d.]+)\s+([-\d.]+)(?:\s+([-\d.]+))?\)\s*\n?\s*\(size\s+([-\d.]+)\s+([-\d.]+)\)',
            blk,
        ):
            shape_kind = pm.group(2)
            lx, ly = float(pm.group(3)), float(pm.group(4))
            pa = float(pm.group(5)) if pm.group(5) else 0.0
            sx, sy = float(pm.group(6)), float(pm.group(7))
            wx = fx + lx * cos_a + ly * sin_a
            wy = fy - lx * sin_a + ly * cos_a
            cx, cy = kxy(wx, wy)
            if shape_kind == "circle":
                pad_shapes.append(bd.Pos(cx, cy, -0.04) * bd.Cylinder(sx / 2.0, 0.08))
            else:
                pad_shapes.append(bd.Pos(cx, cy, -0.04) * bd.Rot(0, 0, pa) * bd.Box(sx, sy, 0.08))
            # Shiny conical silver solder fillet on B.Cu around every soldered THT pin
            r_base = min(sx, sy) * 0.45
            solder_shapes.append(
                bd.Pos(cx, cy, -0.58) * bd.Cone(bottom_radius=0.35, top_radius=r_base, height=1.10)
            )

    out: list[bd.Shape] = []
    if cu_shapes:
        out.append(colored(bd.Compound(children=cu_shapes), "#d88a3d", "Bottom_Copper_Tracks_BCu"))
    if pad_shapes:
        out.append(colored(bd.Compound(children=pad_shapes), "#e39c44", "Bottom_Copper_Pads_BCu"))
    if solder_shapes:
        out.append(colored(bd.Compound(children=solder_shapes), "#d8dee6", "Solder_Fillets_BCu"))
    return out


def make_tmc2209_compdown(label: str) -> bd.Compound:
    """TMC2209 StepStick mounted COMPONENTS-DOWN (IC underneath, orange-gold thermal pad & Vref pot UP).
    Local orientation matches rot=90 on the 1-sided board:
      - Bottom row (y=-6.35, left->right): 1:EN, 2:MS1, 3:MS2, 4:PDN, 5:P5, 6:CLK, 7:STEP, 8:DIR
      - Top row    (y=+6.35, left->right): 16:VM, 15:GND_M, 14:2B, 13:2A, 12:1A, 11:1B, 10:VIO, 9:GND_L
    """
    parts = []
    for sy in (-6.35, 6.35):
        parts.append(colored(bd.Pos(0, sy, 4.25) * bd.Box(20.32, 2.54, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(8):
            px = -8.89 + i * 2.54
            parts.append(colored(bd.Pos(px, sy, -0.5) * bd.Box(0.64, 0.64, 3.5), "#d4af37", f"{label}_pin"))
    # Black StepStick PCB
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(20.4, 15.2, 1.6), "#14171e", f"{label}_pcb"))
    for sy in (-6.35, 6.35):
        for i in range(8):
            px = -8.89 + i * 2.54
            parts.append(colored(bd.Pos(px, sy, 10.35) * bd.Cylinder(0.45, 0.5), "#d4af37", f"{label}_pad"))
    # Pin-1 EN white dot marker (bottom-left) and VM red dot marker (top-left)
    parts.append(colored(bd.Pos(-8.89, -4.3, 10.16) * bd.Cylinder(0.55, 0.14), "#f1f5f9", f"{label}_en_mark"))
    parts.append(colored(bd.Pos(-8.89, 4.3, 10.16) * bd.Cylinder(0.55, 0.14), "#ef4444", f"{label}_vm_mark"))
    # Components facing DOWNWARD toward FR-2 board
    parts.append(colored(bd.Pos(0.0, 0.0, 8.05) * bd.Box(5.0, 5.0, 0.9), "#1b1f26", f"{label}_tmc2209_ic"))
    parts.append(colored(bd.Pos(4.0, 2.4, 8.15) * bd.Box(2.2, 1.4, 0.7), "#2c3138", f"{label}_rs1"))
    parts.append(colored(bd.Pos(4.0, -2.4, 8.15) * bd.Box(2.2, 1.4, 0.7), "#2c3138", f"{label}_rs2"))
    # Orange-gold copper thermal pad + Vref trimpot facing UPWARD
    parts.append(colored(bd.Pos(0.0, 0.0, 10.18) * bd.Box(8.8, 8.8, 0.18), "#e09f3e", f"{label}_gold_thermal_pad"))
    parts.append(colored(bd.Pos(-5.8, 3.2, 10.95) * bd.Box(3.2, 3.2, 1.7), "#cfd6de", f"{label}_vref_pot"))
    parts.append(colored(bd.Pos(-5.8, 3.2, 11.85) * bd.Cylinder(1.0, 0.25), "#9aa4b0", f"{label}_vref_dial"))
    return bd.Compound(children=parts)


def make_xiao_rp2040(label: str) -> bd.Compound:
    """Seeed XIAO RP2040 plugged into 2x7 female sockets, USB-C facing bottom edge (-Y)."""
    parts = []
    for sx in (-7.62, 7.62):
        parts.append(colored(bd.Pos(sx, 0, 4.25) * bd.Box(2.54, 17.78, 8.5), "#1f2328", f"{label}_sock"))
        for i in range(7):
            py = -7.62 + i * 2.54
            parts.append(colored(bd.Pos(sx, py, -0.5) * bd.Box(0.64, 0.64, 3.5), "#d4af37", f"{label}_pin"))
    parts.append(colored(bd.Pos(0, 0, 9.3) * bd.Box(17.8, 21.0, 1.6), "#1a1d22", f"{label}_pcb"))
    # USB-C metal shell at bottom edge (-Y)
    parts.append(colored(bd.Pos(0, -8.5, 11.7) * bd.Box(9.0, 7.2, 3.2), "#c8cfd6", f"{label}_usbc"))
    parts.append(colored(bd.Pos(0, 2.5, 10.75) * bd.Box(7.2, 7.2, 1.3), "#20242a", f"{label}_rp2040"))
    for bx in (-4.2, 4.2):
        parts.append(colored(bd.Pos(bx, -2.5, 10.65) * bd.Box(2.4, 3.2, 1.1), "#d6dde4", f"{label}_btn"))
    return bd.Compound(children=parts)


def make_header_1xn(n: int, label: str, body_color: str = "#1f2328") -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 1.25) * bd.Box(n * 2.54, 2.54, 2.5), body_color, f"{label}_blk")]
    x0 = -((n - 1) * 2.54) / 2.0
    for i in range(n):
        px = x0 + i * 2.54
        parts.append(colored(bd.Pos(px, 0, 3.6) * bd.Box(0.64, 0.64, 11.2), "#d4af37", f"{label}_pin"))
    return bd.Compound(children=parts)


def make_terminal_1x02(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 5.2) * bd.Box(10.0, 7.6, 10.4), "#2b8a3e", f"{label}_body")]
    for px in (-2.5, 2.5):
        parts.append(colored(bd.Pos(px, 0, 10.55) * bd.Cylinder(1.4, 0.4), "#cfd6de", f"{label}_screw"))
        parts.append(colored(bd.Pos(px, 0, -0.8) * bd.Cylinder(0.55, 3.4), "#c8cfd6", f"{label}_pin"))
    # Wire entry ports facing top edge (+Y)
    for px in (-2.5, 2.5):
        parts.append(colored(bd.Pos(px, 3.82, 4.5) * bd.Box(2.8, 0.2, 3.2), "#111827", f"{label}_port"))
    return bd.Compound(children=parts)


def make_electrolytic(label: str) -> bd.Compound:
    """100uF 35V electrolytic: + on left (-X), - (silver polarity stripe) on right (+X)."""
    parts = [
        colored(bd.Pos(0, 0, 6.0) * bd.Cylinder(4.0, 11.5), "#1c2a44", f"{label}_can"),
        colored(bd.Pos(0, 0, 11.8) * bd.Cylinder(3.6, 0.15), "#cfd6de", f"{label}_top"),
        # Silver negative polarity stripe on +X side (pad 2 = GND)
        colored(bd.Pos(3.55, 0, 6.0) * bd.Box(1.1, 2.0, 11.0), "#cbd5e1", f"{label}_neg_stripe"),
    ]
    for px in (-1.75, 1.75):
        parts.append(colored(bd.Pos(px, 0, -0.6) * bd.Cylinder(0.35, 3.4), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_ceramic_cap(label: str) -> bd.Compound:
    parts = [colored(bd.Pos(0, 0, 3.2) * bd.Box(4.8, 2.2, 4.5), "#d99b26", f"{label}_body")]
    for px in (-2.54, 2.54):
        parts.append(colored(bd.Pos(px, 0, 0.3) * bd.Cylinder(0.28, 4.4), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_axial_resistor(pitch_mm: float, label: str, body_color: str = "#4d90c9", bands: tuple[str, str, str] = ("#8b4513", "#111111", "#f97316")) -> bd.Compound:
    body_len = min(6.2, pitch_mm - 2.2)
    parts = [
        colored(bd.Pos(0, 0, 1.7) * bd.Rot(0, 90, 0) * bd.Cylinder(1.2, body_len), body_color, f"{label}_body"),
        colored(bd.Pos(0, 0, 1.7) * bd.Rot(0, 90, 0) * bd.Cylinder(0.35, pitch_mm), "#cfd6de", f"{label}_wire"),
    ]
    for idx, bcol in enumerate(bands):
        bx = -1.6 + idx * 1.3
        parts.append(colored(bd.Pos(bx, 0, 1.7) * bd.Rot(0, 90, 0) * bd.Cylinder(1.24, 0.55), bcol, f"{label}_band{idx}"))
    for px in (-pitch_mm / 2.0, pitch_mm / 2.0):
        parts.append(colored(bd.Pos(px, 0, -0.1) * bd.Cylinder(0.35, 3.6), "#cfd6de", f"{label}_lead"))
    return bd.Compound(children=parts)


def make_wire_jumper(pitch_mm: float, label: str, wire_color: str = "#e03131", height_mm: float = 2.4) -> bd.Compound:
    """Insulated 22 AWG top-side jumper wire with tinned bare legs soldered through the PCB."""
    ins_len = max(2.0, pitch_mm - 2.0)
    parts = [
        colored(bd.Pos(0, 0, height_mm) * bd.Rot(0, 90, 0) * bd.Cylinder(0.62, ins_len), wire_color, f"{label}_ins"),
        colored(bd.Pos(0, 0, height_mm) * bd.Rot(0, 90, 0) * bd.Cylinder(0.36, pitch_mm), "#cfd6de", f"{label}_core"),
    ]
    for px in (-pitch_mm / 2.0, pitch_mm / 2.0):
        parts.append(colored(bd.Pos(px, 0, height_mm / 2.0 - 0.9) * bd.Cylinder(0.36, height_mm + 2.2), "#cfd6de", f"{label}_leg"))
    return bd.Compound(children=parts)


@memo
def build_assembly() -> bd.Compound:
    items: list[bd.Shape] = [make_board_substrate(), *make_bottom_copper_and_solder()]

    def place(shape: bd.Shape, x: float, y: float, rot_deg: float = 0.0) -> None:
        cx, cy = kxy(x, y)
        items.append(bd.Pos(cx, cy, BOARD_T) * bd.Rot(0, 0, rot_deg) * shape)

    # 2x TMC2209 StepStick modules in female sockets (COMPONENTS-DOWN / GOLD HEATSINK PAD UP)
    place(make_tmc2209_compdown("A2_M2_ADDR1"), 17.5, 28.5, 0)
    place(make_tmc2209_compdown("A1_M1_ADDR0"), 60.5, 28.5, 0)

    # Seeed XIAO RP2040 in female sockets (USB-C flush at bottom edge)
    place(make_xiao_rp2040("U1_XIAO_RP2040"), 38.0, 58.2, 0)

    # Motor 1x4 headers & 12V screw terminal
    place(make_header_1xn(4, "J2_M2_MOTOR", "#1f2328"), 17.5, 6.8, 0)
    place(make_header_1xn(4, "J1_M1_MOTOR", "#1f2328"), 60.5, 6.8, 0)
    place(make_terminal_1x02("J3_VMOT_12V"), 39.0, 6.8, 0)

    # NEW 1x3 Breakout headers: J4 (A2 UART/P5/CLK), J5 (A1 UART/P5/CLK), J6 (XIAO D5/D4/D3)
    place(make_header_1xn(3, "J4_A2_UART_P5_CLK", "#1e3a5f"), 18.77, 41.3, 0)
    place(make_header_1xn(3, "J5_A1_UART_P5_CLK", "#1e3a5f"), 61.77, 41.3, 0)
    place(make_header_1xn(3, "J6_XIAO_D5_D4_D3", "#4c1d95"), 52.5, 55.66, 90)

    # Bulk electrolytic capacitors (100uF 35V) & ceramic decoupling caps (100nF)
    place(make_electrolytic("C2_100uF"), 9.25, 14.5, 0)
    place(make_electrolytic("C1_100uF"), 52.25, 14.5, 0)
    place(make_ceramic_cap("C4_100nF"), 26.4, 14.0, 90)
    place(make_ceramic_cap("C3_100nF"), 69.4, 14.0, 90)
    place(make_ceramic_cap("C5_100nF"), 24.0, 61.5, 90)

    # Resistors: R1 & R2 = 10k EN pull-ups (blue, brn-blk-org), R3 = 1k UART TX (tan, brn-blk-red)
    place(make_axial_resistor(10.16, "R2_10k_M2_EN", "#4d90c9", ("#8b4513", "#111111", "#f97316")), 13.5, 62.5, 0)
    place(make_axial_resistor(15.24, "R1_10k_M1_EN", "#4d90c9", ("#8b4513", "#111111", "#f97316")), 44.42, 40.9, 0)
    place(make_axial_resistor(10.16, "R3_1k_UART_TX", "#d4b483", ("#8b4513", "#111111", "#dc2626")), 56.00, 48.1, 0)

    # 6x Color-coded insulated 22 AWG top-side wire jumpers (3.3V logic only!)
    place(make_wire_jumper(12.70, "JP1_3V3_A2_RED", "#dc2626", 2.4), 31.0, 28.5, 90)
    place(make_wire_jumper(15.24, "JP2_3V3_A1_RED", "#dc2626", 2.4), 74.0, 28.5, 90)
    place(make_wire_jumper(10.16, "JP6_A2_MS1_ADDR1_ORANGE", "#f97316", 2.4), 18.58, 54.0, 90)
    place(make_wire_jumper(12.70, "JP4_M1_STEP_YELLOW", "#eab308", 2.4), 66.85, 55.0, 90)
    place(make_wire_jumper(12.70, "JP3_UART_A2_BLUE", "#2563eb", 2.6), 23.50, 45.4, 0)
    place(make_wire_jumper(20.32, "JP5_UART_BUS_BLUE", "#2563eb", 2.8), 44.30, 44.5, 0)

    return bd.Compound(children=items)


@model
def cdpr_xiao_tmc2209_2ch_1s_3d():
    """Easy-solder 1-sided FR2 XIAO RP2040 + 2x TMC2209 UART unit (78x69 mm) with soldered jumpers & headers."""
    return build_assembly()


if __name__ == "__main__":
    cdpr_xiao_tmc2209_2ch_1s_3d()
