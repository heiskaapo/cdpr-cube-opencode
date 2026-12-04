"""Generate the native KiCad 9/10 project for the Easy-Solder CDPR Cube Modular
2-Channel Seeed XIAO RP2040 + 2x Allegro A4982SLPT Single-Sided FR-2 Unit
(90.0 x 68.0 mm, 6,120 mm^2, B.Cu only, 0 vias, 13 non-overlapping 22 AWG
top-side jumpers).

Designed strictly for Aalto FabLab single-sided 100x75 mm FR-2 blanks on the
xTool F2 Ultra UV laser (< 95x70 mm safe window):
  - Bottom copper (B.Cu): 2x Allegro A4982SLPT (24-eTSSOP EP, 0.65 mm pitch,
    extended 1.80x0.38 mm gull-wing toe pads, 4.60x2.80 mm exposed thermal pad
    with 2.0 mm sweat-solder access hole tied solidly to the GND copper pour) +
    1206 (and 0805/1206 dual-fit VREG) SMD passives, soldered first while flat.
  - Top non-copper side: all THT connectors, XIAO RP2040 female sockets,
    radial bulk electrolytics, 10 kOhm VREF trimmers (also accepting fixed 1206
    fallback resistors directly across pads 2-3 on B.Cu), and 22 AWG solid-wire
    jumpers with oversized FR-2 pads.

Pinout matches stepper_control/stepper_control.ino:
  M1 (A1, right): EN=D0, STEP=D1, DIR=D2   (1/16 microstep: 3,200 pulses/rev)
  M2 (A2, left):  DIR=D7, STEP=D8, EN=D9   (1/16 microstep: 3,200 pulses/rev)

Run with:
    python3 pcb/xiao_a4982_2ch_1s/scripts/build_xiao_a4982_2ch_1s.py
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
KICAD_DIR = ROOT / "kicad"
FP_DIR = KICAD_DIR / "parts.pretty"
REF_PRO = ROOT.parent / "xiao_2ch_1s" / "kicad" / "cdpr_xiao_2ch_1s.kicad_pro"

BOARD_W = 90.0
BOARD_H = 68.0
CHAMFER = 2.5

_NS = uuid.UUID("c4a82e10-5b7f-49d3-8e21-9f3a7b6c4d52")


def uid(key: str) -> str:
    return str(uuid.uuid5(_NS, key))


def pcb_net(name: str) -> str:
    """KiCad 9/10 maps root-sheet local labels to '/<name>' for schematic parity."""
    if not name or name.startswith("/") or name.startswith("unconnected-"):
        return name
    return f"/{name}"


# ---------------------------------------------------------------------------
# Footprints (KiCad 9.0 / 10.0 compatible, FR-2 easy-solder sizing)
# ---------------------------------------------------------------------------
def make_a4982_bcu_mod() -> str:
    pitch = 0.65
    pads: list[str] = []
    # Top row in KiCad top-down view: pins 13..24 left->right (y = -3.10)
    for i in range(12):
        pnum = 13 + i
        px = (i - 5.5) * pitch
        pads.append(
            f'  (pad "{pnum}" smd rect (at {px:.3f} -3.10) (size 0.38 1.80) '
            f'(layers "B.Cu" "B.Paste" "B.Mask"))'
        )
    # Bottom row in KiCad top-down view: pins 12..1 left->right (y = +3.10)
    for i in range(12):
        pnum = 12 - i
        px = (i - 5.5) * pitch
        pads.append(
            f'  (pad "{pnum}" smd rect (at {px:.3f} 3.10) (size 0.38 1.80) '
            f'(layers "B.Cu" "B.Paste" "B.Mask"))'
        )
    # Center exposed thermal pad (4.60 x 2.80 mm) + 2.0 mm sweat-solder hole,
    # solid connection (zone_connect 2) to B.Cu GND pour.
    pads.append(
        '  (pad "25" thru_hole rect (at 0 0) (size 4.60 2.80) (drill 2.00) '
        '(layers "*.Cu" "*.Mask") (zone_connect 2))'
    )
    pad_block = "\n".join(pads)
    return f"""(footprint "A4982SLPT_eTSSOP24_EP_BCu"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "B.Cu")
  (descr "Allegro A4982SLPT 24-pin eTSSOP EP on B.Cu (0.65mm pitch, extended 1.80x0.38mm toe pads, 4.60x2.80mm EP + 2.0mm sweat-solder hole)")
  (attr smd)
  (property "Reference" "REF**" (at 0 -5.2 0) (layer "B.SilkS") (effects (font (size 1 1) (thickness 0.15)) (justify mirror)))
  (property "Value" "A4982SLPT" (at 0 5.2 0) (layer "B.Fab") (effects (font (size 1 1) (thickness 0.15)) (justify mirror)))
  (fp_rect (start -4.10 -2.15) (end 4.10 2.15) (stroke (width 0.12) (type solid)) (fill none) (layer "B.Fab"))
  (fp_circle (center 3.575 4.45) (end 3.875 4.45) (stroke (width 0.20) (type solid)) (fill solid) (layer "B.SilkS"))
  (fp_rect (start -4.25 -4.25) (end 4.25 4.25) (stroke (width 0.05) (type solid)) (fill none) (layer "B.CrtYd"))
{pad_block}
)
"""


SMD_1206_BCU_MOD = """(footprint "SMD_1206_FR2_BCu"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "B.Cu")
  (descr "Easy-solder 1206 SMD resistor/capacitor on B.Cu (1.40x1.80mm pads, 3.50mm pitch, 2.10mm center gap)")
  (attr smd)
  (property "Reference" "REF**" (at 0 -2.0 0) (layer "B.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15)) (justify mirror)))
  (property "Value" "1206" (at 0 2.0 0) (layer "B.Fab") (effects (font (size 0.9 0.9) (thickness 0.15)) (justify mirror)))
  (fp_rect (start -1.60 -0.80) (end 1.60 0.80) (stroke (width 0.12) (type solid)) (fill none) (layer "B.Fab"))
  (fp_rect (start -2.60 -1.05) (end 2.60 1.05) (stroke (width 0.05) (type solid)) (fill none) (layer "B.CrtYd"))
  (pad "1" smd roundrect (at -1.75 0) (size 1.40 1.80) (roundrect_rratio 0.15) (layers "B.Cu" "B.Paste" "B.Mask"))
  (pad "2" smd roundrect (at 1.75 0) (size 1.40 1.80) (roundrect_rratio 0.15) (layers "B.Cu" "B.Paste" "B.Mask"))
)
"""

SMD_0805_1206_BCU_MOD = """(footprint "C_0805_1206_Dual_BCu"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "B.Cu")
  (descr "Dual-fit 0805/1206 SMD ceramic capacitor on B.Cu (1.40x1.70mm pads, 2.70mm pitch, fits 0805 0.2uF and 1206 0.39uF)")
  (attr smd)
  (property "Reference" "REF**" (at 0 -2.0 0) (layer "B.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15)) (justify mirror)))
  (property "Value" "0.2uF" (at 0 2.0 0) (layer "B.Fab") (effects (font (size 0.9 0.9) (thickness 0.15)) (justify mirror)))
  (fp_rect (start -1.20 -0.70) (end 1.20 0.70) (stroke (width 0.12) (type solid)) (fill none) (layer "B.Fab"))
  (fp_rect (start -2.20 -1.00) (end 2.20 1.00) (stroke (width 0.05) (type solid)) (fill none) (layer "B.CrtYd"))
  (pad "1" smd roundrect (at -1.35 0) (size 1.40 1.70) (roundrect_rratio 0.15) (layers "B.Cu" "B.Paste" "B.Mask"))
  (pad "2" smd roundrect (at 1.35 0) (size 1.40 1.70) (roundrect_rratio 0.15) (layers "B.Cu" "B.Paste" "B.Mask"))
)
"""

SEEED_XIAO_MOD = """(footprint "Seeed_XIAO_DIP14"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "Seeed Studio XIAO RP2040 / SAMD21 14-pin 2.54mm DIP footprint, 15.24mm row spacing, oversized 3.20x1.95mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 8.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "Seeed_XIAO" (at 0 -12.6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -9.55 -10.2) (end 9.55 10.2) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -4.5 -10.2) (end 4.5 -5.5) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "USB-C" (at 0 -7.8 0) (layer "F.SilkS") (effects (font (size 1.0 1.0) (thickness 0.15))))
  (fp_circle (center -10.1 -7.62) (end -9.7 -7.62) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -9.75 -10.4) (end 9.75 10.4) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -7.62 -7.62) (size 3.20 1.95) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at -7.62 -5.08) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at -7.62 -2.54) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole oval (at -7.62 0) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "5" thru_hole oval (at -7.62 2.54) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "6" thru_hole oval (at -7.62 5.08) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "7" thru_hole oval (at -7.62 7.62) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "8" thru_hole oval (at 7.62 7.62) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "9" thru_hole oval (at 7.62 5.08) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "10" thru_hole oval (at 7.62 2.54) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "11" thru_hole oval (at 7.62 0) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "12" thru_hole oval (at 7.62 -2.54) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "13" thru_hole oval (at 7.62 -5.08) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "14" thru_hole oval (at 7.62 -7.62) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

CONN_1X04_MOD = """(footprint "Conn_1x04_P2.54mm"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "4-pin 2.54mm THT motor header (1B, 1A, 2A, 2B), oversized 1.95x3.20mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -3.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "Conn_1x04" (at 0 3.2 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -5.2 -1.95) (end 5.2 1.95) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center -5.75 0) (end -5.45 0) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -5.45 -2.10) (end 5.45 2.10) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -3.81 0) (size 1.95 3.20) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at -1.27 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at 1.27 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole oval (at 3.81 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

TRIMMER_1X03_MOD = """(footprint "Trimmer_1x03_P2.54mm_FR2"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "10kOhm 0.25W THT trimmer pot (2.54mm inline, oversized 1.95x3.20mm FR2 pads; also accepts fixed 1206 fallback across pads 2-3)")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -4.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "10k_TRIM" (at 0 4.8 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -3.8 -2.35) (end 3.8 2.35) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center 0 0) (end 1.1 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.Fab"))
  (fp_rect (start -4.0 -2.55) (end 4.0 2.55) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -2.54 0) (size 1.95 3.20) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 0 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at 2.54 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

TERMINAL_1X02_MOD = """(footprint "TerminalBlock_1x02_P5.00mm"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "2-pin 5.0mm pitch THT screw terminal block for 12V VMOT input, oversized 3.60mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -4.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "VMOT_12V" (at 0 4.8 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -5.0 -3.8) (end 5.0 3.8) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "+" (at -2.5 -2.6 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_text user "-" (at 2.5 -2.6 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_rect (start -5.15 -3.95) (end 5.15 3.95) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -2.5 0) (size 3.60 3.60) (drill 1.3) (roundrect_rratio 0.18) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 2.5 0) (size 3.60 3.60) (drill 1.3) (layers "*.Cu" "*.Mask"))
)
"""

CP_RADIAL_MOD = """(footprint "CP_Radial_D8.0mm_P3.50mm"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "Radial THT electrolytic capacitor 8.0mm diameter 3.5mm pitch, oversized 2.60x3.00mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -5.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "100uF_35V" (at 0 5.2 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.05 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "+" (at -1.8 -2.1 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.15 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -1.75 0) (size 2.60 3.00) (drill 0.9) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 1.75 0) (size 2.60 3.00) (drill 0.9) (layers "*.Cu" "*.Mask"))
)
"""

MOUNTING_HOLE_MOD = """(footprint "MountingHole_3.2mm_M3"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "M3 non-plated mounting hole 3.2mm")
  (attr virtual)
  (property "Reference" "REF**" (at 0 -3.2 0) (layer "F.SilkS") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "M3" (at 0 3.2 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center 0 0) (end 2.1 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center 0 0) (end 2.25 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask"))
)
"""


def make_jumper_mod(pitch_mm: float) -> str:
    half = pitch_mm / 2.0
    name = f"Jumper_Axial_P{pitch_mm:.2f}mm"
    line_half = max(0.5, half - 1.75)
    crtyd_half = half + 1.55
    return f"""(footprint "{name}"
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (layer "F.Cu")
  (descr "Single-sided PCB THT insulated 22 AWG wire jumper, {pitch_mm:.2f}mm pitch, oversized 2.80mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -2.3 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "0R_JMP" (at 0 2.3 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_line (start {-line_half:.2f} 0) (end {line_half:.2f} 0) (stroke (width 0.25) (type solid)) (layer "F.SilkS"))
  (fp_rect (start {-crtyd_half:.2f} -1.55) (end {crtyd_half:.2f} 1.55) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole circle (at {-half:.2f} 0) (size 2.80 2.80) (drill 0.9) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at {half:.2f} 0) (size 2.80 2.80) (drill 0.9) (layers "*.Cu" "*.Mask"))
)
"""


# ---------------------------------------------------------------------------
# Symbol Library (parts.kicad_sym)
# ---------------------------------------------------------------------------
PARTS_SYM = """(kicad_symbol_lib
  (version 20231120)
  (generator "kicad_symbol_editor")
  (generator_version "9.0")
  (symbol "Seeed_XIAO"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "U" (at 0 11.43 0) (effects (font (size 1.27 1.27))))
    (property "Value" "Seeed_XIAO_RP2040" (at 0 -11.43 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Seeed_XIAO_DIP14" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://wiki.seeedstudio.com/XIAO-RP2040/" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Seeed_XIAO_0_1"
      (rectangle (start -7.62 10.16) (end 7.62 -10.16) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Seeed_XIAO_1_1"
      (pin bidirectional line (at -12.7 7.62 0) (length 5.08) (name "D0" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 5.08 0) (length 5.08) (name "D1" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 2.54 0) (length 5.08) (name "D2" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 0 0) (length 5.08) (name "D3" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 -2.54 0) (length 5.08) (name "D4" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 -5.08 0) (length 5.08) (name "D5" (effects (font (size 1.27 1.27)))) (number "6" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 -7.62 0) (length 5.08) (name "D6" (effects (font (size 1.27 1.27)))) (number "7" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at 12.7 -7.62 180) (length 5.08) (name "D7" (effects (font (size 1.27 1.27)))) (number "8" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at 12.7 -5.08 180) (length 5.08) (name "D8" (effects (font (size 1.27 1.27)))) (number "9" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at 12.7 -2.54 180) (length 5.08) (name "D9" (effects (font (size 1.27 1.27)))) (number "10" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at 12.7 0 180) (length 5.08) (name "D10" (effects (font (size 1.27 1.27)))) (number "11" (effects (font (size 1.27 1.27)))))
      (pin power_out line (at 12.7 2.54 180) (length 5.08) (name "3V3" (effects (font (size 1.27 1.27)))) (number "12" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 12.7 5.08 180) (length 5.08) (name "GND" (effects (font (size 1.27 1.27)))) (number "13" (effects (font (size 1.27 1.27)))))
      (pin power_out line (at 12.7 7.62 180) (length 5.08) (name "5V" (effects (font (size 1.27 1.27)))) (number "14" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "A4982SLPT"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "A" (at 0 20.32 0) (effects (font (size 1.27 1.27))))
    (property "Value" "A4982SLPT" (at 0 -20.32 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:A4982SLPT_eTSSOP24_EP_BCu" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://www.allegromicro.com/~/media/files/datasheets/a4982-datasheet.ashx" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "A4982SLPT_0_1"
      (rectangle (start -10.16 17.78) (end 10.16 -17.78) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "A4982SLPT_1_1"
      (pin passive line (at -15.24 15.24 0) (length 5.08) (name "CP1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -15.24 12.70 0) (length 5.08) (name "CP2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -15.24 10.16 0) (length 5.08) (name "VCP" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -15.24 7.62 0) (length 5.08) (name "VREG" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 5.08 0) (length 5.08) (name "MS1" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 2.54 0) (length 5.08) (name "MS2" (effects (font (size 1.27 1.27)))) (number "6" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 0.00 0) (length 5.08) (name "~RESET" (effects (font (size 1.27 1.27)))) (number "7" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 -2.54 0) (length 5.08) (name "ROSC" (effects (font (size 1.27 1.27)))) (number "8" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 -5.08 0) (length 5.08) (name "~SLEEP" (effects (font (size 1.27 1.27)))) (number "9" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at -15.24 -7.62 0) (length 5.08) (name "VDD" (effects (font (size 1.27 1.27)))) (number "10" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 -10.16 0) (length 5.08) (name "STEP" (effects (font (size 1.27 1.27)))) (number "11" (effects (font (size 1.27 1.27)))))
      (pin input line (at -15.24 -12.70 0) (length 5.08) (name "VREF" (effects (font (size 1.27 1.27)))) (number "12" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at -15.24 -15.24 0) (length 5.08) (name "GND" (effects (font (size 1.27 1.27)))) (number "13" (effects (font (size 1.27 1.27)))))
      (pin input line (at 15.24 -12.70 180) (length 5.08) (name "DIR" (effects (font (size 1.27 1.27)))) (number "14" (effects (font (size 1.27 1.27)))))
      (pin output line (at 15.24 -10.16 180) (length 5.08) (name "OUT1B" (effects (font (size 1.27 1.27)))) (number "15" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 15.24 -7.62 180) (length 5.08) (name "VBB1" (effects (font (size 1.27 1.27)))) (number "16" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 15.24 -5.08 180) (length 5.08) (name "SENSE1" (effects (font (size 1.27 1.27)))) (number "17" (effects (font (size 1.27 1.27)))))
      (pin output line (at 15.24 -2.54 180) (length 5.08) (name "OUT1A" (effects (font (size 1.27 1.27)))) (number "18" (effects (font (size 1.27 1.27)))))
      (pin output line (at 15.24 0.00 180) (length 5.08) (name "OUT2A" (effects (font (size 1.27 1.27)))) (number "19" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 15.24 2.54 180) (length 5.08) (name "SENSE2" (effects (font (size 1.27 1.27)))) (number "20" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 15.24 5.08 180) (length 5.08) (name "VBB2" (effects (font (size 1.27 1.27)))) (number "21" (effects (font (size 1.27 1.27)))))
      (pin output line (at 15.24 7.62 180) (length 5.08) (name "OUT2B" (effects (font (size 1.27 1.27)))) (number "22" (effects (font (size 1.27 1.27)))))
      (pin input line (at 15.24 10.16 180) (length 5.08) (name "~ENABLE" (effects (font (size 1.27 1.27)))) (number "23" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 15.24 12.70 180) (length 5.08) (name "GND" (effects (font (size 1.27 1.27)))) (number "24" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 15.24 15.24 180) (length 5.08) (name "EP" (effects (font (size 1.27 1.27)))) (number "25" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Conn_01x04"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 6.35 0) (effects (font (size 1.27 1.27))))
    (property "Value" "Conn_01x04" (at 0 -6.35 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Conn_1x04_P2.54mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_01x04_0_1"
      (rectangle (start -2.54 5.08) (end 2.54 -5.08) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_01x04_1_1"
      (pin passive line (at -5.08 3.81 0) (length 2.54) (name "1B" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 1.27 0) (length 2.54) (name "1A" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -1.27 0) (length 2.54) (name "2A" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -3.81 0) (length 2.54) (name "2B" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Conn_01x02_Power"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 3.81 0) (effects (font (size 1.27 1.27))))
    (property "Value" "VMOT_12V" (at 0 -3.81 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:TerminalBlock_1x02_P5.00mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_01x02_Power_0_1"
      (rectangle (start -2.54 2.54) (end 2.54 -2.54) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_01x02_Power_1_1"
      (pin power_out line (at 5.08 1.27 180) (length 2.54) (name "VMOT" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin power_out line (at 5.08 -1.27 180) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "C_Polarized"
    (pin_numbers hide)
    (pin_names (offset 0.254))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "C" (at 1.524 2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "100uF_35V" (at 1.524 -2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "parts:CP_Radial_D8.0mm_P3.50mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "C_Polarized_0_1"
      (polyline (pts (xy -2.032 0.762) (xy 2.032 0.762)) (stroke (width 0.508) (type default)) (fill (type none)))
      (polyline (pts (xy -2.032 -0.762) (xy 2.032 -0.762)) (stroke (width 0.508) (type default)) (fill (type none)))
    )
    (symbol "C_Polarized_1_1"
      (pin passive line (at 0 3.81 270) (length 3.048) (name "+" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 3.048) (name "-" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "C"
    (pin_numbers hide)
    (pin_names (offset 0.254) hide)
    (in_bom yes)
    (on_board yes)
    (property "Reference" "C" (at 1.524 2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "100nF" (at 1.524 -2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "parts:SMD_1206_FR2_BCu" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "C_0_1"
      (polyline (pts (xy -2.032 0.762) (xy 2.032 0.762)) (stroke (width 0.508) (type default)) (fill (type none)))
      (polyline (pts (xy -2.032 -0.762) (xy 2.032 -0.762)) (stroke (width 0.508) (type default)) (fill (type none)))
    )
    (symbol "C_1_1"
      (pin passive line (at 0 3.81 270) (length 3.048) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 3.048) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "R"
    (pin_numbers hide)
    (pin_names (offset 0) hide)
    (in_bom yes)
    (on_board yes)
    (property "Reference" "R" (at 2.032 0 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "10k" (at 2.032 -2.032 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "parts:SMD_1206_FR2_BCu" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "R_0_1"
      (rectangle (start -1.016 2.54) (end 1.016 -2.54) (stroke (width 0.254) (type default)) (fill (type none)))
    )
    (symbol "R_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "R_Potentiometer"
    (pin_names (offset 0.508))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "RV" (at 2.54 2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "10k_TRIM" (at 2.54 -2.54 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "parts:Trimmer_1x03_P2.54mm_FR2" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "R_Potentiometer_0_1"
      (rectangle (start -1.016 2.54) (end 1.016 -2.54) (stroke (width 0.254) (type default)) (fill (type none)))
    )
    (symbol "R_Potentiometer_1_1"
      (pin passive line (at 0 5.08 270) (length 2.54) (name "1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 3.81 0 180) (length 2.794) (name "2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -5.08 90) (length 2.54) (name "3" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Jumper_0R"
    (pin_names (offset 0.508) hide)
    (in_bom yes)
    (on_board yes)
    (property "Reference" "JP" (at 0 2.54 0) (effects (font (size 1.27 1.27))))
    (property "Value" "0R_JMP" (at 0 -2.54 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Jumper_Axial_P10.16mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Jumper_0R_0_1"
      (polyline (pts (xy -2.54 0) (xy 2.54 0)) (stroke (width 0.35) (type default)) (fill (type none)))
      (circle (center -2.54 0) (radius 0.508) (stroke (width 0.254) (type default)) (fill (type none)))
      (circle (center 2.54 0) (radius 0.508) (stroke (width 0.254) (type default)) (fill (type none)))
    )
    (symbol "Jumper_0R_1_1"
      (pin passive line (at -5.08 0 0) (length 2.54) (name "1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 5.08 0 180) (length 2.54) (name "2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "MountingHole"
    (in_bom no)
    (on_board yes)
    (property "Reference" "H" (at 0 3.81 0) (effects (font (size 1.27 1.27))))
    (property "Value" "M3" (at 0 -3.81 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:MountingHole_3.2mm_M3" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "MountingHole_0_1"
      (circle (center 0 0) (radius 1.905) (stroke (width 0.254) (type default)) (fill (type none)))
    )
  )
  (symbol "PWR_FLAG"
    (power)
    (pin_numbers hide)
    (pin_names (offset 0) hide)
    (in_bom no)
    (on_board no)
    (property "Reference" "#FLG" (at 0 1.905 0) (effects (font (size 1.27 1.27)) hide))
    (property "Value" "PWR_FLAG" (at 0 3.81 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "PWR_FLAG_0_1"
      (pin power_out line (at 0 0 90) (length 0) (name "pwr" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
    )
  )
)
"""


def setup_project_files() -> None:
    KICAD_DIR.mkdir(parents=True, exist_ok=True)
    FP_DIR.mkdir(parents=True, exist_ok=True)
    for old in FP_DIR.glob("*.kicad_mod"):
        old.unlink()

    (FP_DIR / "A4982SLPT_eTSSOP24_EP_BCu.kicad_mod").write_text(make_a4982_bcu_mod(), encoding="utf-8")
    (FP_DIR / "SMD_1206_FR2_BCu.kicad_mod").write_text(SMD_1206_BCU_MOD, encoding="utf-8")
    (FP_DIR / "C_0805_1206_Dual_BCu.kicad_mod").write_text(SMD_0805_1206_BCU_MOD, encoding="utf-8")
    (FP_DIR / "Seeed_XIAO_DIP14.kicad_mod").write_text(SEEED_XIAO_MOD, encoding="utf-8")
    (FP_DIR / "Conn_1x04_P2.54mm.kicad_mod").write_text(CONN_1X04_MOD, encoding="utf-8")
    (FP_DIR / "Trimmer_1x03_P2.54mm_FR2.kicad_mod").write_text(TRIMMER_1X03_MOD, encoding="utf-8")
    (FP_DIR / "TerminalBlock_1x02_P5.00mm.kicad_mod").write_text(TERMINAL_1X02_MOD, encoding="utf-8")
    (FP_DIR / "CP_Radial_D8.0mm_P3.50mm.kicad_mod").write_text(CP_RADIAL_MOD, encoding="utf-8")
    (FP_DIR / "MountingHole_3.2mm_M3.kicad_mod").write_text(MOUNTING_HOLE_MOD, encoding="utf-8")
    for p in (7.62, 10.16, 12.70, 15.24):
        (FP_DIR / f"Jumper_Axial_P{p:.2f}mm.kicad_mod").write_text(make_jumper_mod(p), encoding="utf-8")

    (KICAD_DIR / "parts.kicad_sym").write_text(PARTS_SYM, encoding="utf-8")
    (KICAD_DIR / "fp-lib-table").write_text(
        '(fp_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.pretty")(options "")(descr ""))\n)\n',
        encoding="utf-8",
    )
    (KICAD_DIR / "sym-lib-table").write_text(
        '(sym_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.kicad_sym")(options "")(descr ""))\n)\n',
        encoding="utf-8",
    )

    pro = json.loads(REF_PRO.read_text(encoding="utf-8"))
    pro["meta"]["filename"] = "cdpr_xiao_a4982_2ch_1s.kicad_pro"
    pro["board"]["design_settings"]["rules"]["min_clearance"] = 0.25
    pro["board"]["design_settings"]["rules"]["min_track_width"] = 0.35
    pro["board"]["design_settings"]["rules"]["min_hole_clearance"] = 0.30
    pro["board"]["design_settings"]["rules"]["min_copper_edge_clearance"] = 0.50
    pro["board"]["design_settings"]["rules"]["min_resolved_spokes"] = 1
    for cls in pro["net_settings"]["classes"]:
        cls["clearance"] = 0.25
        cls["track_width"] = 0.38
    pro["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "/VMOT"},
        {"netclass": "Power", "pattern": "/GND"},
        {"netclass": "Power", "pattern": "/M*_1*"},
        {"netclass": "Power", "pattern": "/M*_2*"},
        {"netclass": "Power", "pattern": "/M*_SENSE*"},
        {"netclass": "Power", "pattern": "/M*_RS*_GND"},
        {"netclass": "LogicPower", "pattern": "/+3V3*"},
    ]
    (KICAD_DIR / "cdpr_xiao_a4982_2ch_1s.kicad_pro").write_text(json.dumps(pro, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# Component Definitions & Exact Placement (90.0 x 68.0 mm)
# ---------------------------------------------------------------------------
COMPONENTS: list[dict] = []


def add_comp(
    ref: str,
    sym: str,
    val: str,
    fp: str,
    x: float,
    y: float,
    rot: float,
    pins: dict[str, str],
    layer: str = "F.Cu",
    ref_offset: tuple[float, float] | None = None,
    hide_ref: bool = False,
) -> None:
    COMPONENTS.append(
        {
            "ref": ref,
            "sym": sym,
            "val": val,
            "fp": fp,
            "x": x,
            "y": y,
            "rot": rot,
            "pins": pins,
            "layer": layer,
            "ref_offset": ref_offset,
            "hide_ref": hide_ref,
        }
    )


def build_netlist_and_placement() -> None:
    COMPONENTS.clear()

    # 1. Mounting holes (4x M3 NPTH, 82.4 x 60.4 mm pitch)
    for ref, (hx, hy) in [
        ("H1", (3.8, 3.8)),
        ("H2", (86.2, 3.8)),
        ("H3", (3.8, 64.2)),
        ("H4", (86.2, 64.2)),
    ]:
        add_comp(ref, "MountingHole", "M3", "parts:MountingHole_3.2mm_M3", hx, hy, 0, {}, hide_ref=True)

    # 2. Seeed XIAO RP2040 (bottom-center, USB-C flush near bottom edge y=68.0)
    # Courtyard spans x=35.25..54.75, y=46.8..67.6
    add_comp(
        "U1",
        "Seeed_XIAO",
        "XIAO_RP2040",
        "parts:Seeed_XIAO_DIP14",
        45.0,
        57.2,
        180,
        {
            "1": "M1_EN",
            "2": "M1_STEP",
            "3": "M1_DIR",
            "8": "M2_DIR",
            "9": "M2_STEP",
            "10": "M2_EN",
            "12": "+3V3",
            "13": "GND",
        },
        ref_offset=(0.0, 8.2),
    )

    # 3. 12 V DC Motor Power Screw Terminal (top-center, courtyard x=39.85..50.15, y=2.85..10.75)
    add_comp(
        "J3",
        "Conn_01x02_Power",
        "VMOT_12V",
        "parts:TerminalBlock_1x02_P5.00mm",
        45.0,
        6.8,
        0,
        {"1": "VMOT", "2": "GND"},
        ref_offset=(0.0, 5.2),
        hide_ref=True,
    )

    # 4. Bulk Electrolytics (100uF/220uF >= 25V) — cleanly clear of J3 & JP_RS courtyards!
    # C2 at (35.4, 12.2): r=4.15 -> right 39.55 < 39.85 (J3 left), bottom 16.35 < 17.65 (JP2_RS2 top)!
    # pad1 VMOT (33.65, 12.2), pad2 GND (37.15, 12.2)
    add_comp("C2", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 35.4, 12.2, 0, {"1": "VMOT", "2": "GND"}, hide_ref=True)
    # C1 at (54.6, 12.2, rot=180): r=4.15 -> left 50.45 > 50.15 (J3 right), bottom 16.35 < 17.65 (JP1_RS1 top)!
    # pad2 GND (52.85, 12.2), pad1 VMOT (56.35, 12.2)
    add_comp("C1", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 54.6, 12.2, 180, {"1": "VMOT", "2": "GND"}, hide_ref=True)

    # 5. XIAO +3V3 local decoupling cap (0.1uF 1206 on B.Cu, inside U1 center corridor)
    add_comp("C5", "C", "0.1uF", "parts:SMD_1206_FR2_BCu", 40.8, 61.0, 90, {"1": "GND", "2": "+3V3"}, layer="B.Cu", hide_ref=True)

    # 6. M2 EN pull-up resistor (10k 1206 on B.Cu, inside U1 corridor right next to U1.10)
    add_comp("R_EN2", "R", "10k", "parts:SMD_1206_FR2_BCu", 40.8, 54.66, 0, {"1": "M2_EN", "2": "+3V3"}, layer="B.Cu", hide_ref=True)

    # 7. Two symmetric Allegro A4982SLPT driver cells:
    #    ch=2 (A2, left,  cx=22.5, cy=33.5, v3net="+3V3")
    #    ch=1 (A1, right, cx=67.5, cy=33.5, v3net="+3V3_A1")
    for ch, cx, v3net, en_in_net, stp_net in [
        (2, 22.5, "+3V3", "M2_EN_IC", "M2_STEP_IC"),
        (1, 67.5, "+3V3_A1", "M1_EN_IC", "M1_STEP"),
    ]:
        cy = 33.5
        add_comp(
            f"A{ch}",
            "A4982SLPT",
            f"A4982SLPT_M{ch}",
            "parts:A4982SLPT_eTSSOP24_EP_BCu",
            cx,
            cy,
            0,
            {
                "1": f"M{ch}_CP1",
                "2": f"M{ch}_CP2",
                "3": f"M{ch}_VCP",
                "4": f"M{ch}_VREG",
                "5": v3net,
                "6": v3net,
                "7": v3net,
                "8": v3net,
                "9": v3net,
                "10": v3net,
                "11": stp_net,
                "12": f"M{ch}_VREF",
                "13": "GND",
                "14": f"M{ch}_DIR_IC",
                "15": f"M{ch}_1B_IC",
                "16": "VMOT",
                "17": f"M{ch}_SENSE1",
                "18": f"M{ch}_1A",
                "19": f"M{ch}_2A",
                "20": f"M{ch}_SENSE2",
                "21": "VMOT",
                "22": f"M{ch}_2B_IC",
                "23": en_in_net,
                "24": "GND",
                "25": "GND",
            },
            layer="B.Cu",
            hide_ref=True,
        )

        # 4-pin Motor Output Header (courtyard y=4.7..8.9)
        add_comp(
            f"J{ch}",
            "Conn_01x04",
            f"M{ch}_MOTOR",
            "parts:Conn_1x04_P2.54mm",
            cx,
            6.8,
            0,
            {
                "1": f"M{ch}_1B",
                "2": f"M{ch}_1A",
                "3": f"M{ch}_2A",
                "4": f"M{ch}_2B",
            },
            ref_offset=(0.0, -2.9),
        )

        # 2x 12.70mm vertical 22 AWG jumpers for OUT1B & OUT2B over VBB/RS
        # Centered at (cx +- 6.2, 18.6): pads at y=24.95 (pad1) & y=12.25 (pad2);
        # pad1 top=23.55 (0.85 mm clear of VMOT y=22.0!), pad1 bottom=26.35 (0.85 mm clear of DIR/EN y=27.7!)
        add_comp(
            f"JP{ch}_1B",
            "Jumper_0R",
            "0R_JMP",
            "parts:Jumper_Axial_P12.70mm",
            cx - 6.2,
            18.6,
            90,
            {"1": f"M{ch}_1B_IC", "2": f"M{ch}_1B"},
            hide_ref=True,
        )
        add_comp(
            f"JP{ch}_2B",
            "Jumper_0R",
            "0R_JMP",
            "parts:Jumper_Axial_P12.70mm",
            cx + 6.2,
            18.6,
            90,
            {"1": f"M{ch}_2B_IC", "2": f"M{ch}_2B"},
            hide_ref=True,
        )

        # 2x 0.1 Ohm 1206 current-sense resistors (B.Cu, horizontal at y=18.5)
        add_comp(
            f"RS{ch}1",
            "R",
            "0.1R",
            "parts:SMD_1206_FR2_BCu",
            cx - 5.6,
            18.5,
            0,
            {"1": f"M{ch}_RS1_GND", "2": f"M{ch}_SENSE1"},
            layer="B.Cu",
            hide_ref=True,
        )
        add_comp(
            f"RS{ch}2",
            "R",
            "0.1R",
            "parts:SMD_1206_FR2_BCu",
            cx + 5.6,
            18.5,
            0,
            {"1": f"M{ch}_SENSE2", "2": f"M{ch}_RS2_GND"},
            layer="B.Cu",
            hide_ref=True,
        )

        # 2x 7.62mm horizontal 22 AWG Kelvin GND jumpers over cx+-13.6 VMOT drops (y=18.5)
        add_comp(
            f"JP{ch}_RS1",
            "Jumper_0R",
            "0R_JMP",
            "parts:Jumper_Axial_P7.62mm",
            cx - 13.6,
            18.5,
            0,
            {"1": "GND", "2": f"M{ch}_RS1_GND"},
            hide_ref=True,
        )
        add_comp(
            f"JP{ch}_RS2",
            "Jumper_0R",
            "0R_JMP",
            "parts:Jumper_Axial_P7.62mm",
            cx + 13.6,
            18.5,
            0,
            {"1": f"M{ch}_RS2_GND", "2": "GND"},
            hide_ref=True,
        )

        # Bottom passives (clean non-overlapping X lanes, B.Cu):
        # RV (THT trimmer, rot=90 -> pin3 GND at top y=36.96 ties straight UP into A EP GND trunk!):
        # cx - 12.0, y=39.5 -> pin3(GND)=36.96, pin2(VREF)=39.50, pin1(VREF)=42.04
        add_comp(
            f"RV{ch}",
            "R_Potentiometer",
            "10k_TRIM",
            "parts:Trimmer_1x03_P2.54mm_FR2",
            cx - 12.0,
            39.5,
            90,
            {"1": f"M{ch}_VREF", "2": f"M{ch}_VREF", "3": "GND"},
            hide_ref=True,
        )
        # C_VREF (0.1uF 1206, rot=270 -> pad1 GND at top y=40.20 ties straight UP into A EP GND trunk!):
        add_comp(
            f"C_VREF{ch}",
            "C",
            "0.1uF",
            "parts:SMD_1206_FR2_BCu",
            cx - 7.8,
            41.95,
            270,
            {"1": "GND", "2": f"M{ch}_VREF"},
            layer="B.Cu",
            hide_ref=True,
        )
        # R_DIV (10k 1206, rot=0, straddles M_STEP at x=cx-3.6): pad1=cx-5.35 (VREF), pad2=cx-1.85 (+3V3)
        add_comp(
            f"R_DIV{ch}",
            "R",
            "10k",
            "parts:SMD_1206_FR2_BCu",
            cx - 3.6,
            41.5,
            0,
            {"1": f"M{ch}_VREF", "2": v3net},
            layer="B.Cu",
            hide_ref=True,
        )
        # C_VDD (0.1uF 1206, rot=90): cx + 0.5, y=43.25 -> pad2 (+3V3) at 41.50, pad1 (GND) at 45.00
        # Note: +3V3 feeds up x = cx - 1.65 (LEFT of C_VDD!), so C_VDD.1 & C_VREG.1 share an unbroken GND corridor!
        add_comp(
            f"C_VDD{ch}",
            "C",
            "0.1uF",
            "parts:SMD_1206_FR2_BCu",
            cx + 0.5,
            43.25,
            90,
            {"1": "GND", "2": v3net},
            layer="B.Cu",
            hide_ref=True,
        )
        # C_VREG (0.2uF dual 0805/1206, rot=90): cx + 3.8, y=44.8 -> pad2 (VREG) at 43.45, pad1 (GND) at 46.15
        add_comp(
            f"C_VREG{ch}",
            "C",
            "0.2uF",
            "parts:C_0805_1206_Dual_BCu",
            cx + 3.8,
            44.8,
            90,
            {"1": "GND", "2": f"M{ch}_VREG"},
            layer="B.Cu",
            hide_ref=True,
        )
        # C_CP (0.1uF 1206, rot=90): cx + 8.6, y=39.55 -> pad2 (CP1) at 37.80, pad1 (CP2) at 41.30
        add_comp(
            f"C_CP{ch}",
            "C",
            "0.1uF",
            "parts:SMD_1206_FR2_BCu",
            cx + 8.6,
            39.55,
            90,
            {"1": f"M{ch}_CP2", "2": f"M{ch}_CP1"},
            layer="B.Cu",
            hide_ref=True,
        )
        # C_VCP (0.1uF 1206, rot=0): cx + 11.85, y=43.4 -> pad1 (cx+10.10)=VCP, pad2 (cx+13.60)=VMOT
        # Bottom edge y=44.45 leaves a wide-open GND return highway at y=46.15 underneath C_VCP!
        add_comp(
            f"C_VCP{ch}",
            "C",
            "0.1uF",
            "parts:SMD_1206_FR2_BCu",
            cx + 11.85,
            43.4,
            0,
            {"1": f"M{ch}_VCP", "2": "VMOT"},
            layer="B.Cu",
            hide_ref=True,
        )

    # Local 0.1uF 1206 VBB ceramic decoupling caps right next to bulk caps & VMOT drops (y=24.0)
    add_comp("C_VBB2", "C", "0.1uF", "parts:SMD_1206_FR2_BCu", 37.85, 24.0, 0, {"1": "VMOT", "2": "GND"}, layer="B.Cu", hide_ref=True)
    add_comp("C_VBB1", "C", "0.1uF", "parts:SMD_1206_FR2_BCu", 52.15, 24.0, 0, {"1": "GND", "2": "VMOT"}, layer="B.Cu", hide_ref=True)

    # M1 EN pull-up resistor (10k 1206 on B.Cu, completely clear of JP_3V3_R & JP_M1EN courtyards!)
    add_comp("R_EN1", "R", "10k", "parts:SMD_1206_FR2_BCu", 74.0, 52.0, 0, {"1": "+3V3_A1", "2": "M1_EN"}, layer="B.Cu", hide_ref=True)

    # 8. Remaining 7x strictly logic/3.3V top-side 22 AWG jumpers (zero courtyard/wire overlaps!)
    # JP_M2DIR (7.62mm vertical at x=6.0, y=32.8): hops M2_DIR over A2's wide 2.40mm thermal GND trunk!
    add_comp("JP_M2DIR", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P7.62mm", 6.0, 32.8, 90, {"1": "M2_DIR", "2": "M2_DIR_IC"}, hide_ref=True)
    # JP_M1DIR (7.62mm vertical at x=51.0, y=32.8): hops M1_DIR over A1's wide 2.40mm thermal GND trunk!
    add_comp("JP_M1DIR", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P7.62mm", 51.0, 32.8, 90, {"1": "M1_DIR", "2": "M1_DIR_IC"}, hide_ref=True)
    # JP_M2EN (15.24mm vertical at x=33.3, y=47.04): pad2 (33.3, 39.42)=M2_EN_IC, pad1 (33.3, 54.66)=M2_EN (0.40mm clear of U1, 0.70mm clear of VMOT!)
    add_comp("JP_M2EN", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P15.24mm", 33.3, 47.04, 90, {"1": "M2_EN", "2": "M2_EN_IC"}, hide_ref=True)
    # JP_M1EN (10.16mm vertical at x=78.3, y=44.60): pad2 (78.3, 39.52)=M1_EN_IC, pad1 (78.3, 49.68)=M1_EN (0.70mm clear of VMOT!)
    add_comp("JP_M1EN", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 78.3, 44.60, 90, {"1": "M1_EN", "2": "M1_EN_IC"}, hide_ref=True)
    # JP_M2STP (7.62mm vertical at x=18.9, y=49.3): pad2 (18.9, 45.49)=M2_STEP_IC, pad1 (18.9, 53.11)=M2_STEP (hops over M2_DIR y=49.58!)
    add_comp("JP_M2STP", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P7.62mm", 18.9, 49.30, 90, {"1": "M2_STEP", "2": "M2_STEP_IC"}, hide_ref=True)
    # JP_3V3_C (7.62mm horizontal at (45.8, 45.4)): hops +3V3 over central GND spine (x=45.8) -> +3V3_MID!
    add_comp("JP_3V3_C", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P7.62mm", 45.8, 45.4, 0, {"1": "+3V3", "2": "+3V3_MID"}, hide_ref=True)
    # JP_3V3_R (12.70mm horizontal at (63.0, 49.0)): pad1 (56.65, 49.0), pad2 (69.35, 49.0) -> hops +3V3_MID over M1_DIR & M1_STEP!
    add_comp("JP_3V3_R", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P12.70mm", 63.0, 49.0, 0, {"1": "+3V3_MID", "2": "+3V3_A1"}, hide_ref=True)


# ---------------------------------------------------------------------------
# Pad Coordinate Math (matches KiCad pcbnew exactly for F.Cu & B.Cu!)
# ---------------------------------------------------------------------------
def load_fp_pads(fp_name: str) -> dict[str, tuple[float, float]]:
    mod = fp_name.split(":", 1)[1]
    txt = (FP_DIR / f"{mod}.kicad_mod").read_text(encoding="utf-8")
    pads: dict[str, tuple[float, float]] = {}
    for m in re.finditer(r'\(pad\s+"([^"]*)"\s+\S+\s+\S+\s+\(at\s+([-\d.]+)\s+([-\d.]+)', txt):
        if m.group(1):
            pads[m.group(1)] = (float(m.group(2)), float(m.group(3)))
    return pads


def pad_world(ref: str, pin: str) -> tuple[float, float]:
    comp = next(c for c in COMPONENTS if c["ref"] == ref)
    lx, ly = load_fp_pads(comp["fp"])[str(pin)]
    rad = math.radians(comp["rot"])
    wx = comp["x"] + lx * math.cos(rad) + ly * math.sin(rad)
    wy = comp["y"] - lx * math.sin(rad) + ly * math.cos(rad)
    return round(wx, 4), round(wy, 4)


# ---------------------------------------------------------------------------
# Schematic Generator (KiCad 9.0 / 10.0 compatible, 0 ERC violations)
# ---------------------------------------------------------------------------
def write_schematic() -> None:
    root_uuid = uid("sch_root")
    lib_text = PARTS_SYM.strip()
    inner = lib_text[lib_text.find("(symbol ") : -1].strip()
    for sn in [
        "Seeed_XIAO",
        "A4982SLPT",
        "Conn_01x04",
        "Conn_01x02_Power",
        "C_Polarized",
        "C",
        "R",
        "R_Potentiometer",
        "Jumper_0R",
        "MountingHole",
        "PWR_FLAG",
    ]:
        inner = re.sub(rf'\(symbol "{sn}"\n', f'(symbol "parts:{sn}"\n', inner)

    SYM_PINS: dict[str, dict[str, tuple[float, float, int]]] = {
        "Seeed_XIAO": {
            "1": (-12.7, 7.62, 180), "2": (-12.7, 5.08, 180), "3": (-12.7, 2.54, 180), "4": (-12.7, 0.0, 180),
            "5": (-12.7, -2.54, 180), "6": (-12.7, -5.08, 180), "7": (-12.7, -7.62, 180),
            "8": (12.7, -7.62, 0), "9": (12.7, -5.08, 0), "10": (12.7, -2.54, 0), "11": (12.7, 0.0, 0),
            "12": (12.7, 2.54, 0), "13": (12.7, 5.08, 0), "14": (12.7, 7.62, 0),
        },
        "A4982SLPT": {
            "1": (-15.24, 15.24, 180), "2": (-15.24, 12.70, 180), "3": (-15.24, 10.16, 180), "4": (-15.24, 7.62, 180),
            "5": (-15.24, 5.08, 180), "6": (-15.24, 2.54, 180), "7": (-15.24, 0.00, 180), "8": (-15.24, -2.54, 180),
            "9": (-15.24, -5.08, 180), "10": (-15.24, -7.62, 180), "11": (-15.24, -10.16, 180), "12": (-15.24, -12.70, 180),
            "13": (-15.24, -15.24, 180),
            "14": (15.24, -12.70, 0), "15": (15.24, -10.16, 0), "16": (15.24, -7.62, 0), "17": (15.24, -5.08, 0),
            "18": (15.24, -2.54, 0), "19": (15.24, 0.00, 0), "20": (15.24, 2.54, 0), "21": (15.24, 5.08, 0),
            "22": (15.24, 7.62, 0), "23": (15.24, 10.16, 0), "24": (15.24, 12.70, 0), "25": (15.24, 15.24, 0),
        },
        "Conn_01x04": {"1": (-5.08, 3.81, 180), "2": (-5.08, 1.27, 180), "3": (-5.08, -1.27, 180), "4": (-5.08, -3.81, 180)},
        "Conn_01x02_Power": {"1": (5.08, 1.27, 0), "2": (5.08, -1.27, 0)},
        "C_Polarized": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "C": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "R": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "R_Potentiometer": {"1": (0.0, 5.08, 90), "2": (3.81, 0.0, 0), "3": (0.0, -5.08, 270)},
        "Jumper_0R": {"1": (-5.08, 0.0, 180), "2": (5.08, 0.0, 0)},
        "MountingHole": {},
        "PWR_FLAG": {"1": (0.0, 0.0, 0)},
    }

    SCH_POS: dict[str, tuple[float, float]] = {
        "U1": (55.88, 66.04),
        "A2": (152.40, 66.04), "J2": (208.28, 66.04),
        "A1": (279.40, 66.04), "J1": (335.28, 66.04),
        "J3": (40.64, 134.62), "C2": (68.58, 134.62), "C1": (91.44, 134.62),
        "C_VBB2": (114.30, 134.62), "C_VBB1": (137.16, 134.62), "C5": (160.02, 134.62),
        "RS21": (40.64, 175.26), "RS22": (63.50, 175.26),
        "C_CP2": (86.36, 175.26), "C_VCP2": (109.22, 175.26),
        "C_VREG2": (132.08, 175.26), "C_VDD2": (154.94, 175.26),
        "R_DIV2": (177.80, 175.26), "C_VREF2": (200.66, 175.26),
        "RV2": (223.52, 175.26), "R_EN2": (251.46, 175.26),
        "RS11": (40.64, 213.36), "RS12": (63.50, 213.36),
        "C_CP1": (86.36, 213.36), "C_VCP1": (109.22, 213.36),
        "C_VREG1": (132.08, 213.36), "C_VDD1": (154.94, 213.36),
        "R_DIV1": (177.80, 213.36), "C_VREF1": (200.66, 213.36),
        "RV1": (223.52, 213.36), "R_EN1": (251.46, 213.36),
        "JP2_1B": (45.72, 248.92), "JP2_2B": (96.52, 248.92),
        "JP1_1B": (147.32, 248.92), "JP1_2B": (198.12, 248.92),
        "JP2_RS1": (45.72, 264.16), "JP2_RS2": (96.52, 264.16),
        "JP1_RS1": (147.32, 264.16), "JP1_RS2": (198.12, 264.16),
        "JP_M2EN": (259.08, 248.92), "JP_M1EN": (309.88, 248.92),
        "JP_M2STP": (360.68, 248.92),
        "JP_M2DIR": (259.08, 264.16), "JP_M1DIR": (309.88, 264.16),
        "JP_3V3_C": (360.68, 264.16), "JP_3V3_R": (360.68, 279.40),
        "H1": (335.28, 134.62), "H2": (355.60, 134.62),
        "H3": (335.28, 152.40), "H4": (355.60, 152.40),
    }

    lines: list[str] = [
        "(kicad_sch",
        "  (version 20250114)",
        '  (generator "eeschema")',
        '  (generator_version "9.0")',
        f'  (uuid "{root_uuid}")',
        '  (paper "A3")',
        "  (title_block",
        '    (title "CDPR Cube Easy-Solder XIAO RP2040 + 2x Allegro A4982SLPT (Single-Sided FR-2, 90x68mm)")',
        '    (date "2026-12-04")',
        '    (rev "1.0")',
        '    (company "CDPR Cube Project - Aalto FabLab FR-2 xTool F2 Ultra UV (1/16 Microstepping)")',
        "  )",
        "  (lib_symbols",
        inner,
        "  )",
    ]

    for txt, tx, ty in [
        ("SEEED XIAO RP2040 MCU", 38.10, 33.02),
        ("2x ALLEGRO A4982SLPT DRIVERS (B.Cu eTSSOP-24 EP, MS1=MS2=RESET=ROSC=SLEEP=VDD=+3V3 -> 1/16 STEP)", 127.00, 33.02),
        ("12V VMOT POWER & DECOUPLING", 30.48, 119.38),
        ("MOTOR 2 (A2) PASSIVES & VREF (I_trip = VREF / 0.8 Ohm)", 30.48, 157.48),
        ("MOTOR 1 (A1) PASSIVES & VREF (I_trip = VREF / 0.8 Ohm)", 30.48, 195.58),
        ("SINGLE-SIDED B.Cu TOP-SIDE 22 AWG WIRE JUMPERS", 30.48, 236.22),
        ("MOUNTING HOLES (M3)", 325.12, 119.38),
    ]:
        lines.append(
            f'  (text "{txt}" (exclude_from_sim no) (at {tx:.2f} {ty:.2f} 0) '
            f'(effects (font (size 1.778 1.778) bold) (justify left)) (uuid "{uid("txt_" + txt)}"))'
        )

    for c in COMPONENTS:
        ref = c["ref"]
        sx, sy = SCH_POS[ref]
        su = uid("sch_sym_" + ref)
        sym = c["sym"]
        pin_uuids = "\n".join(f'    (pin "{p}" (uuid "{uid(f"pin_{ref}_{p}")}"))' for p in SYM_PINS[sym])
        y_off = 20.32 if sym == "A4982SLPT" else (13.97 if sym == "Seeed_XIAO" else 6.35)
        lines.append(
            f'  (symbol (lib_id "parts:{sym}") (at {sx:.2f} {sy:.2f} 0) (unit 1)\n'
            f'    (in_bom {"no" if sym in ("MountingHole", "PWR_FLAG") else "yes"}) (on_board {"no" if sym == "PWR_FLAG" else "yes"}) (dnp no)\n'
            f'    (uuid "{su}")\n'
            f'    (property "Reference" "{ref}" (at {sx:.2f} {sy - y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Value" "{c["val"]}" (at {sx:.2f} {sy + y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "{c["fp"]}" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Datasheet" "" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f"{pin_uuids}\n"
            f'    (instances (project "cdpr_xiao_a4982_2ch_1s" (path "/{root_uuid}" (reference "{ref}") (unit 1))))\n'
            f"  )"
        )
        for pnum, (px, py, pdir) in SYM_PINS[sym].items():
            wx, wy = sx + px, sy - py
            net = c["pins"].get(pnum, "")
            if not net:
                lines.append(f'  (no_connect (at {wx:.2f} {wy:.2f}) (uuid "{uid(f"nc_{ref}_{pnum}")}"))')
            else:
                dx = {0: 5.08, 180: -5.08, 90: 0.0, 270: 0.0}[pdir]
                dy = {0: 0.0, 180: 0.0, 90: -5.08, 270: 5.08}[pdir]
                ex, ey = wx + dx, wy + dy
                lines.append(
                    f'  (wire (pts (xy {wx:.2f} {wy:.2f}) (xy {ex:.2f} {ey:.2f})) '
                    f'(stroke (width 0) (type default)) (uuid "{uid(f"w_{ref}_{pnum}")}"))'
                )
                lrot = 0 if pdir in (0, 180) else 90
                just = "left" if pdir == 0 else ("right" if pdir == 180 else ("left" if pdir == 90 else "right"))
                lines.append(
                    f'  (label "{net}" (at {ex:.2f} {ey:.2f} {lrot}) '
                    f'(effects (font (size 1.143 1.143)) (justify {just} bottom)) (uuid "{uid(f"lbl_{ref}_{pnum}")}"))'
                )

    for idx, pnet in enumerate(["+3V3_A1", "M2_EN_IC", "M1_EN_IC", "M2_STEP_IC", "M2_VREF", "M1_VREF"]):
        fx = 259.08 + (idx % 3) * 35.56
        fy = 185.42 + (idx // 3) * 17.78
        fref = f"#FLG0{idx + 1}"
        lines.append(
            f'  (symbol (lib_id "parts:PWR_FLAG") (at {fx:.2f} {fy:.2f} 0) (unit 1)\n'
            f'    (in_bom no) (on_board no) (dnp no) (uuid "{uid("flg_" + pnet)}")\n'
            f'    (property "Reference" "{fref}" (at {fx:.2f} {fy + 3.81:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Value" "PWR_FLAG" (at {fx:.2f} {fy - 3.81:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "" (at {fx:.2f} {fy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (pin "1" (uuid "{uid("flg_p_" + pnet)}"))\n'
            f'    (instances (project "cdpr_xiao_a4982_2ch_1s" (path "/{root_uuid}" (reference "{fref}") (unit 1))))\n'
            f"  )"
        )
        lines.append(
            f'  (wire (pts (xy {fx:.2f} {fy:.2f}) (xy {fx:.2f} {fy + 5.08:.2f})) '
            f'(stroke (width 0) (type default)) (uuid "{uid("flgw_" + pnet)}"))'
        )
        lines.append(
            f'  (label "{pnet}" (at {fx:.2f} {fy + 5.08:.2f} 0) '
            f'(effects (font (size 1.143 1.143)) (justify left bottom)) (uuid "{uid("flgl_" + pnet)}"))'
        )

    lines.append('  (sheet_instances (path "/" (page "1")))')
    lines.append(")")
    (KICAD_DIR / "cdpr_xiao_a4982_2ch_1s.kicad_sch").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# PCB Routing (100% single-sided B.Cu, 0 vias, wide FR-2 trunks!)
# ---------------------------------------------------------------------------
def build_tracks() -> list[tuple[str, float, list[tuple[float, float]]]]:
    tracks: list[tuple[str, float, list[tuple[float, float]]]] = []

    def tr(net: str, w: float, pts: list[tuple[float, float]]) -> None:
        tracks.append((pcb_net(net), w, pts))

    # 1. 12V VMOT High-Current Bus (1.80-2.00 mm top bus + drops at x=8.9, 36.1, 53.9, 81.1; ZERO jumpers!)
    j3_vm = pad_world("J3", "1")         # (42.5, 6.8)
    c2_vm = pad_world("C2", "1")         # (33.65, 12.2)
    c1_vm = pad_world("C1", "1")         # (56.35, 12.2)
    cvbb2_vm = pad_world("C_VBB2", "1")  # (36.10, 24.0)
    cvbb1_vm = pad_world("C_VBB1", "2")  # (53.90, 24.0)
    cvcp2_vm = pad_world("C_VCP2", "2")  # (36.10, 43.4)
    cvcp1_vm = pad_world("C_VCP1", "2")  # (81.10, 43.4)

    # Top horizontal VMOT bus at y=2.0 (1.80 mm -> y=1.1..2.9, >=1.1mm from board edge, >=2.1mm from J1/J2/J3!)
    tr("VMOT", 1.80, [j3_vm, (42.5, 2.0), (8.9, 2.0), (8.9, 22.0)])
    tr("VMOT", 1.80, [(42.5, 2.0), (81.1, 2.0), (81.1, 22.0)])
    tr("VMOT", 1.40, [(81.1, 22.0), cvcp1_vm])
    # Center-left drop: J3.1 -> C2.1 -> down x=36.1 (center of JP2_RS2!) -> C_VBB2.1 -> C_VCP2.2
    tr("VMOT", 1.80, [j3_vm, (42.5, 9.2), (33.65, 9.2), c2_vm, (33.65, 14.5), (36.1, 16.0), (36.1, 22.0), cvbb2_vm])
    tr("VMOT", 1.40, [cvbb2_vm, cvcp2_vm])
    # Center-right drop: top bus (56.35, 2.0) -> C1.1 -> down x=53.9 (center of JP1_RS1!) -> C_VBB1.2
    tr("VMOT", 1.80, [(56.35, 2.0), c1_vm, (56.35, 14.5), (53.9, 16.0), (53.9, 22.0), cvbb1_vm])

    # 2. Central Star GND Backbone (J3.2 -> bulk caps -> center spine x=45.8 -> U1.13 + C5.1)
    j3_gnd = pad_world("J3", "2")        # (47.5, 6.8)
    c2_gnd = pad_world("C2", "2")        # (37.15, 12.2)
    c1_gnd = pad_world("C1", "2")        # (52.85, 12.2)
    cvbb2_g = pad_world("C_VBB2", "2")   # (39.60, 24.0)
    cvbb1_g = pad_world("C_VBB1", "1")   # (50.40, 24.0)
    u1_gnd = pad_world("U1", "13")       # (37.38, 62.28)
    c5_gnd = pad_world("C5", "1")        # (40.80, 62.75)

    tr("GND", 2.00, [j3_gnd, (47.5, 11.5), (45.8, 13.2), (45.8, 62.75), c5_gnd, (40.3, 62.28), u1_gnd])
    tr("GND", 1.60, [(45.8, 12.2), c2_gnd, (39.91, 14.96), pad_world("JP2_RS2", "2"), (39.91, 23.7), cvbb2_g])
    tr("GND", 1.60, [(45.8, 12.2), c1_gnd, (50.09, 14.96), pad_world("JP1_RS1", "1"), (50.09, 23.7), cvbb1_g])

    # Left & Right perimeter GND return highways (tie JP2_RS1, A2 EP, U1.13 and JP1_RS2, C_VREG1/C_VDD1 cleanly!)
    tr("GND", 1.80, [pad_world("JP2_RS1", "1"), (3.2, 18.5), (3.2, 60.0), (5.5, 62.28), u1_gnd])
    tr("GND", 1.80, [pad_world("JP1_RS2", "2"), (86.8, 18.5), (86.8, 60.0), (84.0, 62.8), (84.0, 66.5), (45.8, 66.5), (45.8, 62.75)])

    # 3. Per-channel symmetric A4982SLPT routing (ch=2 left cx=22.5, ch=1 right cx=67.5, cy=33.5)
    for ch, cx, v3net, en_in_net, stp_net in [
        (2, 22.5, "+3V3", "M2_EN_IC", "M2_STEP_IC"),
        (1, 67.5, "+3V3_A1", "M1_EN_IC", "M1_STEP"),
    ]:
        cy = 33.5
        aref = f"A{ch}"
        jref = f"J{ch}"

        # 3a. CLEAN STAIRCASE TOP FANOUT (outer pins bend first; wide clearance at all transitions!)
        # 13:GND & 24:GND -> drop cleanly from pad inner edges into EP (pad 25)
        a13 = pad_world(aref, "13")
        a24 = pad_world(aref, "24")
        a25 = pad_world(aref, "25")
        tr("GND", 0.38, [(a13[0], cy - 2.3), (cx - 4.0, cy - 1.3), (cx - 2.3, cy), a25])
        tr("GND", 0.38, [(a24[0], cy - 2.3), (cx + 4.0, cy - 1.3), (cx + 2.3, cy), a25])
        # Wide 2.20 mm thermal GND highway straight LEFT out of EP under JP_M2DIR / JP_M1DIR!
        ep_dest_x = 3.2 if ch == 2 else 45.8
        tr("GND", 2.20, [a25, (ep_dest_x, cy)])

        # 14:DIR_IC (-2.925) -> UP to 29.2 -> 45 deg LEFT to (cx-4.425, 27.7) -> horizontal at y=27.7
        a14 = pad_world(aref, "14")
        tr(f"M{ch}_DIR_IC", 0.38, [a14, (a14[0], cy - 4.3), (cx - 4.425, 27.7), (cx - 5.8, 27.7)])

        # 23:ENABLE (+2.925) -> UP to 29.2 -> 45 deg RIGHT to (cx+4.425, 27.7) -> horizontal at y=27.7
        a23 = pad_world(aref, "23")
        tr(en_in_net, 0.38, [a23, (a23[0], cy - 4.3), (cx + 4.425, 27.7), (cx + 5.8, 27.7)])

        # 15:OUT1B_IC (-2.275) -> UP to 28.3 -> 45 deg LEFT to (cx-4.725, 25.85) -> 1.10mm to JP_1B.1 (cx-6.2, 24.95)
        a15 = pad_world(aref, "15")
        jp1b_1, jp1b_2 = pad_world(f"JP{ch}_1B", "1"), pad_world(f"JP{ch}_1B", "2")
        tr(f"M{ch}_1B_IC", 0.38, [a15, (a15[0], cy - 5.2), (cx - 4.725, 25.85), (cx - 5.2, 25.375)])
        tr(f"M{ch}_1B_IC", 1.10, [(cx - 5.2, 25.375), (cx - 5.625, 24.95), jp1b_1])
        tr(f"M{ch}_1B", 1.60, [jp1b_2, (cx - 6.2, 9.2), (cx - 3.81, 6.8)])

        # 22:OUT2B_IC (+2.275) -> UP to 28.3 -> 45 deg RIGHT to (cx+4.725, 25.85) -> 1.10mm to JP_2B.1 (cx+6.2, 24.95)
        a22 = pad_world(aref, "22")
        jp2b_1, jp2b_2 = pad_world(f"JP{ch}_2B", "1"), pad_world(f"JP{ch}_2B", "2")
        tr(f"M{ch}_2B_IC", 0.38, [a22, (a22[0], cy - 5.2), (cx + 4.725, 25.85), (cx + 5.2, 25.375)])
        tr(f"M{ch}_2B_IC", 1.10, [(cx + 5.2, 25.375), (cx + 5.625, 24.95), jp2b_1])
        tr(f"M{ch}_2B", 1.60, [jp2b_2, (cx + 6.2, 9.2), (cx + 3.81, 6.8)])

        # 16:VBB1 (-1.625) -> UP to 26.7 -> 45 deg LEFT to (cx-6.325, 22.0) -> 1.40mm LEFT to VMOT drop at y=22.0!
        a16 = pad_world(aref, "16")
        vm_left_x = 8.9 if ch == 2 else 53.9
        tr("VMOT", 0.38, [a16, (a16[0], cy - 6.8), (cx - 5.325, 23.0)])
        tr("VMOT", 1.10, [(cx - 5.325, 23.0), (cx - 6.325, 22.0)])
        tr("VMOT", 1.40, [(cx - 6.325, 22.0), (vm_left_x, 22.0)])

        # 21:VBB2 (+1.625) -> UP to 26.7 -> 45 deg RIGHT to (cx+6.325, 22.0) -> 1.40mm RIGHT to VMOT drop at y=22.0!
        a21 = pad_world(aref, "21")
        vm_right_x = 36.1 if ch == 2 else 81.1
        tr("VMOT", 0.38, [a21, (a21[0], cy - 6.8), (cx + 5.325, 23.0)])
        tr("VMOT", 1.10, [(cx + 5.325, 23.0), (cx + 6.325, 22.0)])
        tr("VMOT", 1.40, [(cx + 6.325, 22.0), (vm_right_x, 22.0)])

        # 17:SENSE1 (-0.975) -> UP to 25.0 -> 45 deg LEFT to (cx-3.85, 22.125) -> RS1.2 (cx-3.85, 18.5)
        a17 = pad_world(aref, "17")
        rs1_s, rs1_g = pad_world(f"RS{ch}1", "2"), pad_world(f"RS{ch}1", "1")
        tr(f"M{ch}_SENSE1", 0.38, [a17, (a17[0], cy - 8.5), (cx - 3.85, 22.125), (cx - 3.85, 21.0)])
        tr(f"M{ch}_SENSE1", 0.90, [(cx - 3.85, 21.0), rs1_s])
        tr(f"M{ch}_RS1_GND", 1.20, [rs1_g, pad_world(f"JP{ch}_RS1", "2")])

        # 20:SENSE2 (+0.975) -> UP to 25.0 -> 45 deg RIGHT to (cx+3.85, 22.125) -> RS2.1 (cx+3.85, 18.5)
        a20 = pad_world(aref, "20")
        rs2_s, rs2_g = pad_world(f"RS{ch}2", "1"), pad_world(f"RS{ch}2", "2")
        tr(f"M{ch}_SENSE2", 0.38, [a20, (a20[0], cy - 8.5), (cx + 3.85, 22.125), (cx + 3.85, 21.0)])
        tr(f"M{ch}_SENSE2", 0.90, [(cx + 3.85, 21.0), rs2_s])
        tr(f"M{ch}_RS2_GND", 1.20, [rs2_g, pad_world(f"JP{ch}_RS2", "1")])

        # 18:OUT1A (-0.325) & 19:OUT2A (+0.325) -> rise PAST SENSE bends (23.3) -> widen to 1.60mm -> J.2 & J.3!
        a18 = pad_world(aref, "18")
        a19 = pad_world(aref, "19")
        j2 = pad_world(jref, "2")
        j3 = pad_world(jref, "3")
        tr(f"M{ch}_1A", 0.38, [a18, (a18[0], cy - 10.2), (j2[0], 22.355), (j2[0], 21.0)])
        tr(f"M{ch}_1A", 0.90, [(j2[0], 21.0), (j2[0], 19.8)])
        tr(f"M{ch}_1A", 1.60, [(j2[0], 19.8), j2])

        tr(f"M{ch}_2A", 0.38, [a19, (a19[0], cy - 10.2), (j3[0], 22.355), (j3[0], 21.0)])
        tr(f"M{ch}_2A", 0.90, [(j3[0], 21.0), (j3[0], 19.8)])
        tr(f"M{ch}_2A", 1.60, [(j3[0], 19.8), j3])

        # 3b. Bottom pins 5..10 (+3V3 bar using 0.38mm tie bar to keep exact 0.27mm clearance to pins 4 & 11!)
        a5 = pad_world(aref, "5")
        a10 = pad_world(aref, "10")
        for p in ("5", "6", "7", "8", "9", "10"):
            pp = pad_world(aref, p)
            tr(v3net, 0.38, [pp, (pp[0], cy + 4.5)])
        tr(v3net, 0.38, [(a10[0], cy + 4.5), (a5[0], cy + 4.5)])
        cvdd_p = pad_world(f"C_VDD{ch}", "2")  # (cx + 0.5, 41.50)
        rdiv_p = pad_world(f"R_DIV{ch}", "2")  # (cx - 1.85, 41.50)
        tr(v3net, 1.00, [(cx - 0.65, cy + 4.8), (cx - 0.65, 41.50), rdiv_p])
        tr(v3net, 1.00, [(cx - 0.65, 41.50), cvdd_p])

        # 1:CP1 & 2:CP2 -> C_CP (at cx + 8.6, 39.55; pad2=37.80, pad1=41.30)
        a1 = pad_world(aref, "1")
        a2 = pad_world(aref, "2")
        tr(f"M{ch}_CP1", 0.38, [a1, (a1[0], 37.80), pad_world(f"C_CP{ch}", "2")])
        tr(f"M{ch}_CP2", 0.38, [a2, (a2[0], 38.40), (cx + 5.825, 41.30), pad_world(f"C_CP{ch}", "1")])

        # 3:VCP -> clean 45 deg exit well above & right of C_VREG.2 (cx+3.8, 43.45) -> C_VCP.1 (cx+10.10, 43.40)
        a3 = pad_world(aref, "3")
        tr(f"M{ch}_VCP", 0.38, [a3, (a3[0], 39.30), (cx + 6.375, 43.40)])
        tr(f"M{ch}_VCP", 0.65, [(cx + 6.375, 43.40), pad_world(f"C_VCP{ch}", "1")])

        # 4:VREG -> C_VREG.2 (cx + 3.8, 43.45)
        a4 = pad_world(aref, "4")
        tr(f"M{ch}_VREG", 0.38, [a4, (a4[0], 40.30), (cx + 3.8, 42.475), pad_world(f"C_VREG{ch}", "2")])

        # C_VDD.1 (cx+0.5, 45.0) + C_VREG.1 (cx+3.8, 46.15) -> shared low-Z GND corridor right underneath C_VCP!
        cvdd_g = pad_world(f"C_VDD{ch}", "1")
        cvreg_g = pad_world(f"C_VREG{ch}", "1")
        tr("GND", 1.00, [cvdd_g, (cx + 1.65, 46.15), cvreg_g])
        if ch == 2:
            # Sail under JP_M2EN & C_VCP2 (y=43.4) to x=39.2 -> straight UP to C_VBB2.2 (39.60, 24.0)!
            tr("GND", 1.20, [cvreg_g, (39.2, 46.15), (39.2, 24.4), cvbb2_g])
        else:
            # Sail under JP_M1EN & C_VCP1 (y=43.4) to right perimeter GND highway (x=86.8)!
            tr("GND", 1.20, [cvreg_g, (86.8, 46.15)])

        # 12:VREF -> R_DIV.1 (cx-5.35, 41.5) -> DOWN to C_VREF.2 (cx-7.8, 43.7) -> RV.1 (42.04) -> RV.2 (39.50)
        a12 = pad_world(aref, "12")
        rdiv_v = pad_world(f"R_DIV{ch}", "1")
        cvref_v = pad_world(f"C_VREF{ch}", "2")
        rv_1 = pad_world(f"RV{ch}", "1")
        rv_2 = pad_world(f"RV{ch}", "2")
        tr(f"M{ch}_VREF", 0.38, [a12, (a12[0], cy + 4.3), (cx - 5.35, cy + 6.1)])
        tr(f"M{ch}_VREF", 0.80, [(cx - 5.35, cy + 6.1), rdiv_v, (cx - 5.35, 43.70), cvref_v, (cx - 10.34, 43.70), rv_1, rv_2])

        # RV.3 (GND, top y=36.96) & C_VREF.1 (GND, top y=40.20) tie straight UP into A EP's 2.20mm GND trunk (y=33.5)!
        rv_g = pad_world(f"RV{ch}", "3")
        cvref_g = pad_world(f"C_VREF{ch}", "1")
        tr("GND", 1.20, [rv_g, (rv_g[0], cy)])
        tr("GND", 1.00, [cvref_g, (cvref_g[0], cy)])

        # 11:STEP -> straight DOWN under R_DIV at x = cx - 3.6 (0.70 mm wide -> 0.70 mm clearance on both sides!)
        a11 = pad_world(aref, "11")
        tr(stp_net, 0.38, [a11, (a11[0], cy + 5.0), (cx - 3.6, cy + 5.7)])
        tr(stp_net, 0.70, [(cx - 3.6, cy + 5.7), (cx - 3.6, 44.5)])

    # 4. Interconnects between A2/A1 and U1 (Seeed XIAO RP2040)
    # 4a. +3V3 Distribution
    u1_3v3 = pad_world("U1", "12")       # (37.38, 59.74)
    c5_3v3 = pad_world("C5", "2")        # (40.80, 59.25)
    ren2_3v3 = pad_world("R_EN2", "2")   # (42.55, 54.66)
    jp3c_1, jp3c_2 = pad_world("JP_3V3_C", "1"), pad_world("JP_3V3_C", "2")  # (41.99, 45.4), (49.61, 45.4)
    jp3r_1, jp3r_2 = pad_world("JP_3V3_R", "1"), pad_world("JP_3V3_R", "2")  # (56.65, 49.0), (69.35, 49.0)

    # U1.12 -> C5.2 -> up x=42.55 (through R_EN2.2) -> JP_3V3_C.1 & LEFT along y=47.8 (below C_VREG2.1 GND, above M2_DIR!) -> UP x=20.85 into R_DIV2.2!
    tr("+3V3", 1.10, [u1_3v3, (40.3, 59.74), c5_3v3, (42.55, 59.25), ren2_3v3, (42.55, 46.0), jp3c_1])
    tr("+3V3", 0.75, [(42.55, 47.8), (20.85, 47.8), (20.85, 41.50), pad_world("R_DIV2", "2")])

    # +3V3_MID: JP_3V3_C.2 (49.61, 45.4) -> (52.5, 45.4) -> 45 deg down-right to (56.1, 49.0) -> JP_3V3_R.1 (56.65, 49.0)
    tr("+3V3_MID", 0.90, [jp3c_2, (52.5, 45.4), (56.1, 49.0), jp3r_1])
    # +3V3_A1: JP_3V3_R.2 (69.35, 49.0) -> LEFT to x=65.85 (between M1_STEP 63.9 & C_VDD1 68.0!) -> UP to R_DIV1.2, AND down-right to R_EN1.1!
    tr("+3V3_A1", 0.75, [jp3r_2, (65.85, 49.0), (65.85, 41.50), pad_world("R_DIV1", "2")])
    tr("+3V3_A1", 0.90, [jp3r_2, (69.35, 52.0), pad_world("R_EN1", "1")])

    # 4b. Motor 2 Logic Signals (U1 left col -> A2)
    u1_d7 = pad_world("U1", "8")         # (37.38, 49.58) M2_DIR
    u1_d8 = pad_world("U1", "9")         # (37.38, 52.12) M2_STEP
    u1_d9 = pad_world("U1", "10")        # (37.38, 54.66) M2_EN
    ren2_en = pad_world("R_EN2", "1")    # (39.05, 54.66)
    jp_m2dir_1, jp_m2dir_2 = pad_world("JP_M2DIR", "1"), pad_world("JP_M2DIR", "2") # (6.0, 36.61), (6.0, 28.99)
    jp_m2en_1, jp_m2en_2 = pad_world("JP_M2EN", "1"), pad_world("JP_M2EN", "2")     # (33.3, 54.66), (33.3, 39.42)
    jp_m2stp_1, jp_m2stp_2 = pad_world("JP_M2STP", "1"), pad_world("JP_M2STP", "2") # (18.9, 53.11), (18.9, 45.49)

    # M2_DIR_IC -> JP_M2DIR.2 (hops over A2's 2.20mm thermal GND trunk!) -> JP_M2DIR.1 -> DOWN x=6.0 -> y=49.58 -> U1.8!
    tr("M2_DIR_IC", 0.90, [(22.5 - 5.8, 27.7), (7.29, 27.7), jp_m2dir_2])
    tr("M2_DIR", 0.90, [jp_m2dir_1, (6.0, 49.58), u1_d7])
    # M2_STEP_IC -> JP_M2STP.2 (hops over M2_DIR at y=49.58) -> JP_M2STP.1 -> U1.9
    tr("M2_STEP_IC", 0.70, [(18.9, 44.5), jp_m2stp_2])
    tr("M2_STEP", 0.90, [jp_m2stp_1, (19.9, 52.12), u1_d8])
    # M2_EN_IC -> JP_M2EN.2 (hops over C_VCP2, GND, +3V3, M2_DIR, M2_STEP!) -> JP_M2EN.1 -> U1.10 -> R_EN2.1
    tr("M2_EN_IC", 0.90, [(22.5 + 5.8, 27.7), (33.3, 27.7), jp_m2en_2])
    tr("M2_EN", 0.90, [jp_m2en_1, u1_d9, ren2_en])

    # 4c. Motor 1 Logic Signals (U1 right col -> A1)
    u1_d2 = pad_world("U1", "3")         # (52.62, 59.74) M1_DIR
    u1_d1 = pad_world("U1", "2")         # (52.62, 62.28) M1_STEP
    u1_d0 = pad_world("U1", "1")         # (52.62, 64.82) M1_EN
    jp_m1dir_1, jp_m1dir_2 = pad_world("JP_M1DIR", "1"), pad_world("JP_M1DIR", "2") # (51.0, 36.61), (51.0, 28.99)
    jp_m1en_1, jp_m1en_2 = pad_world("JP_M1EN", "1"), pad_world("JP_M1EN", "2")     # (78.3, 49.68), (78.3, 39.52)
    ren1_en = pad_world("R_EN1", "2")    # (75.75, 52.0)

    # M1_DIR_IC -> JP_M1DIR.2 (hops over A1's 2.20mm thermal GND trunk!) -> JP_M1DIR.1 -> clean 45 deg highway -> under JP_3V3_R -> U1.3!
    tr("M1_DIR_IC", 0.90, [(67.5 - 5.8, 27.7), (52.29, 27.7), jp_m1dir_2])
    tr("M1_DIR", 0.90, [jp_m1dir_1, (51.0, 41.5), (55.5, 46.0), (60.5, 46.0), (60.5, 59.74), u1_d2])
    # M1_STEP: A1.11 exit (63.9, 44.5) -> straight DOWN at x=63.9 (under JP_3V3_R!) to y=62.28 -> LEFT to U1.2!
    tr("M1_STEP", 0.70, [(63.9, 44.5), (63.9, 53.0)])
    tr("M1_STEP", 0.90, [(63.9, 53.0), (63.9, 62.28), u1_d1])
    # M1_EN_IC -> JP_M1EN.2 -> JP_M1EN.1 -> DOWN x=78.3 (tapping R_EN1.2 at y=52.0!) -> y=64.82 -> LEFT to U1.1!
    tr("M1_EN_IC", 0.90, [(67.5 + 5.8, 27.7), (78.3, 27.7), jp_m1en_2])
    tr("M1_EN", 0.90, [jp_m1en_1, (78.3, 52.0), ren1_en])
    tr("M1_EN", 0.90, [(78.3, 52.0), (78.3, 64.82), u1_d0])

    return tracks


U1_UNCONNECTED_NETS: dict[str, str] = {
    "4": "unconnected-(U1-D3-Pad4)",
    "5": "unconnected-(U1-D4-Pad5)",
    "6": "unconnected-(U1-D5-Pad6)",
    "7": "unconnected-(U1-D6-Pad7)",
    "11": "unconnected-(U1-D10-Pad11)",
    "14": "unconnected-(U1-5V-Pad14)",
}


def embed_footprint(comp: dict, net_id: dict[str, int]) -> str:
    mod = comp["fp"].split(":", 1)[1]
    raw = (FP_DIR / f"{mod}.kicad_mod").read_text(encoding="utf-8")
    lines = raw.strip().splitlines()
    layer = comp["layer"]
    out = [
        f'  (footprint "{comp["fp"]}"',
        f'    (layer "{layer}")',
        f'    (uuid "{uid("fp_" + comp["ref"])}")',
        f'    (at {comp["x"]:.4f} {comp["y"]:.4f}' + (f' {comp["rot"]:.0f}' if comp["rot"] else "") + ")",
    ]
    ref_off = comp["ref_offset"]
    silk_layer = "B.SilkS" if layer == "B.Cu" else "F.SilkS"
    fab_layer = "B.Fab" if layer == "B.Cu" else "F.Fab"
    mirror_s = " (justify mirror)" if layer == "B.Cu" else ""
    for line in lines[1:-1]:
        s = line.strip()
        if s.startswith(("(version ", "(generator ", "(generator_version ", '(layer "F.Cu")', '(layer "B.Cu")')):
            continue
        if s.startswith('(property "Reference"'):
            rx, ry = ref_off if ref_off else (0.0, -2.5)
            hide_s = " (hide yes)" if comp["hide_ref"] else ""
            out.append(
                f'    (property "Reference" "{comp["ref"]}" (at {rx:.2f} {ry:.2f} {comp["rot"]:.0f}) '
                f'(layer "{silk_layer}"){hide_s} (uuid "{uid("ref_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15)){mirror_s}))'
            )
            continue
        if s.startswith('(property "Value"'):
            out.append(
                f'    (property "Value" "{comp["val"]}" (at 0 0 {comp["rot"]:.0f}) '
                f'(layer "{fab_layer}") (hide yes) (uuid "{uid("val_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15)){mirror_s}))'
            )
            continue
        if s.startswith("(pad "):
            m = re.match(r'\(pad\s+"([^"]*)"(.*)\)$', s)
            assert m
            pnum, rest = m.group(1), m.group(2)
            if comp["rot"]:
                rest = re.sub(
                    r'\(at\s+([-\d.]+)\s+([-\d.]+)\)',
                    rf'(at \1 \2 {comp["rot"]:.0f})',
                    rest,
                    count=1,
                )
            net_str = ""
            if pnum:
                raw_n = comp["pins"].get(pnum, "")
                if not raw_n and comp["ref"] == "U1":
                    raw_n = U1_UNCONNECTED_NETS.get(pnum, "")
                if raw_n:
                    nname = pcb_net(raw_n)
                    net_str = f' (net {net_id[nname]} "{nname}")'
            out.append(f'    (pad "{pnum}"{rest}{net_str} (uuid "{uid("pad_" + comp["ref"] + "_" + pnum)}"))')
            continue
        out.append("  " + line)
    out.append("  )")
    return "\n".join(out)


PCB_HEADER = """(kicad_pcb
  (version 20241229)
  (generator "pcbnew")
  (generator_version "9.0")
  (general
    (thickness 1.6)
    (legacy_teardrops no)
  )
  (paper "A4")
  (layers
    (0 "F.Cu" signal)
    (2 "B.Cu" signal)
    (9 "F.Adhes" user "F.Adhesive")
    (11 "B.Adhes" user "B.Adhesive")
    (13 "F.Paste" user)
    (15 "B.Paste" user)
    (5 "F.SilkS" user "F.Silkscreen")
    (7 "B.SilkS" user "B.Silkscreen")
    (1 "F.Mask" user)
    (3 "B.Mask" user)
    (17 "Dwgs.User" user "User.Drawings")
    (19 "Cmts.User" user "User.Comments")
    (21 "Eco1.User" user "User.Eco1")
    (23 "Eco2.User" user "User.Eco2")
    (25 "Edge.Cuts" user)
    (27 "Margin" user)
    (31 "F.CrtYd" user "F.Courtyard")
    (29 "B.CrtYd" user "B.Courtyard")
    (35 "F.Fab" user)
    (33 "B.Fab" user)
  )
  (setup
    (pad_to_mask_clearance 0)
    (allow_soldermask_bridges_in_footprints no)
    (pcbplotparams
      (layerselection 0x00000000_00000000_55555555_5755f5ff)
      (plot_on_all_layers_selection 0x00000000_00000000_00000000_00000000)
      (disableapertmacros no)
      (usegerberextensions no)
      (usegerberattributes yes)
      (usegerberadvancedattributes yes)
      (creategerberjobfile yes)
      (svgprecision 4)
      (plotframeref no)
      (mode 1)
      (useauxorigin no)
      (outputformat 1)
      (mirror no)
      (drillshape 1)
      (scaleselection 1)
      (outputdirectory "")
    )
  )"""


def write_pcb() -> pathlib.Path:
    all_nets = sorted(
        {pcb_net(n) for c in COMPONENTS for n in c["pins"].values() if n}
        | set(U1_UNCONNECTED_NETS.values())
    )
    sorted_nets = [""] + all_nets
    net_id = {n: i for i, n in enumerate(sorted_nets)}

    tracks = build_tracks()
    for n, _, _ in tracks:
        assert n in net_id, f"Track net {n} not in schematic nets!"

    lines = [PCB_HEADER]
    for i, n in enumerate(sorted_nets):
        lines.append(f'  (net {i} "{n}")')
    for c in COMPONENTS:
        lines.append(embed_footprint(c, net_id))

    c, w, h = CHAMFER, BOARD_W, BOARD_H
    outline = [(c, 0), (w - c, 0), (w, c), (w, h - c), (w - c, h), (c, h), (0, h - c), (0, c)]
    for i in range(len(outline)):
        p0, p1 = outline[i], outline[(i + 1) % len(outline)]
        lines.append(
            f'  (gr_line (start {p0[0]:.3f} {p0[1]:.3f}) (end {p1[0]:.3f} {p1[1]:.3f}) '
            f'(stroke (width 0.1) (type default)) (layer "Edge.Cuts") (uuid "{uid(f"edge_{i}")}"))'
        )

    silk_texts = [
        ("XIAO+2xA4982 1S", 18.0, 66.2, 0.9, 0),
        ("1/16 STEP FR-2", 72.0, 66.2, 0.9, 0),
    ]
    for txt, tx, ty, sz, rot in silk_texts:
        lines.append(
            f'  (gr_text "{txt}" (at {tx:.2f} {ty:.2f} {rot}) (layer "F.SilkS") '
            f'(uuid "{uid("silk_" + txt)}") (effects (font (size {sz} {sz}) (thickness 0.15))))'
        )

    seg_idx = 0
    for net, width, pts in tracks:
        nid = net_id[net]
        for a, b in zip(pts, pts[1:]):
            if math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4:
                continue
            lines.append(
                f'  (segment (start {a[0]:.4f} {a[1]:.4f}) (end {b[0]:.4f} {b[1]:.4f}) '
                f'(width {width:.2f}) (layer "B.Cu") (net {nid}) (uuid "{uid(f"seg_{seg_idx}")}"))'
            )
            seg_idx += 1

    # Bottom GND pour zone (B.Cu, robust 0.70 mm thermal spokes, 0.55 mm clearance, remove isolated islands!)
    m, cm = 0.7, 3.3
    zpts = [(cm, m), (w - cm, m), (w - m, cm), (w - m, h - cm), (w - cm, h - m), (cm, h - m), (m, h - cm), (m, cm)]
    pts_str = " ".join(f"(xy {x:.2f} {y:.2f})" for x, y in zpts)
    lines.append(
        f'  (zone (net {net_id["/GND"]}) (net_name "/GND") (layer "B.Cu") (uuid "{uid("zone_gnd")}")\n'
        f'    (hatch edge 0.5)\n'
        f'    (connect_pads (clearance 0.55))\n'
        f'    (min_thickness 0.45)\n'
        f'    (filled_areas_thickness no)\n'
        f'    (fill yes (thermal_gap 0.55) (thermal_bridge_width 0.70) (island_removal_mode 0))\n'
        f'    (polygon (pts {pts_str}))\n'
        f'  )'
    )

    lines.append(")")
    pcb_path = KICAD_DIR / "cdpr_xiao_a4982_2ch_1s.kicad_pcb"
    pcb_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return pcb_path


def fill_zones_with_pcbnew(pcb_path: pathlib.Path) -> None:
    try:
        import pcbnew  # type: ignore
    except ImportError:
        print("WARNING: pcbnew not available; zone left unfilled.")
        return
    board = pcbnew.LoadBoard(str(pcb_path))
    filler = pcbnew.ZONE_FILLER(board)
    filler.Fill(board.Zones())
    pcbnew.SaveBoard(str(pcb_path), board)
    print(f"Filled B.Cu GND copper pour via pcbnew {pcbnew.Version()}")


def main() -> None:
    setup_project_files()
    build_netlist_and_placement()
    write_schematic()
    pcb_path = write_pcb()
    fill_zones_with_pcbnew(pcb_path)
    print(f"Wrote easy-solder 1-sided KiCad project ({BOARD_W}x{BOARD_H} mm) to {KICAD_DIR}")


if __name__ == "__main__":
    main()
