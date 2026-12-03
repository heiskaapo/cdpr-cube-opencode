"""Generate the native KiCad 10.0 project for the Easy-Solder CDPR Cube Modular
2-Channel Seeed XIAO RP2040 + 2x TMC2208 Single-Sided FR2 THT Unit
(72.0 x 69.0 mm, 4,968 mm^2, B.Cu only, 0 vias, 4 top-side 3.3 V logic jumpers).

Redesigned with oversized hand-solderable THT pads (3.20x1.95 mm elongated ovals
on 2.54 mm headers, 2.8 mm round pads on passives/jumpers, 2.6x3.0 mm ovals on
electrolytics, 3.6 mm pads on the 12 V terminal block) and wide traces (>= 1.00 mm
logic, 1.20 mm +3V3, 1.60 mm motor coils, 2.20 mm VMOT, 2.60 mm Star GND) while
staying comfortably inside Aalto FabLab's <95x70 mm FR2 safe window.

Four identical units plug into a 4-port laptop USB hub to drive all 8 CDPR
motors (2 motors per XIAO RP2040), matching stepper_control/stepper_control.ino:
  M1 (A1, right): STEP=D1, DIR=D2, EN=D0
  M2 (A2, left):  STEP=D8, DIR=D7, EN=D9

Uses mirrored top-side components-up TMC2208 StepStick footprints
(TMC2208_StepStick_DIP16_CompUp, 12.70 mm row pitch, clockwise 1->16 from top).

Run with:
    python pcb/xiao_2ch_1s/scripts/build_xiao_2ch_1s.py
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
REF_DIR = ROOT.parent / "driver_4ch_1s" / "kicad"

BOARD_W = 72.0
BOARD_H = 69.0
CHAMFER = 2.5

_NS = uuid.UUID("7b4e1c2a-9d3f-48a1-b6e2-5c8a1f0e3d91")


def uid(key: str) -> str:
    return str(uuid.uuid5(_NS, key))


# ---------------------------------------------------------------------------
# Footprints (all THT, oversized hand-solderable FR2 pads, KiCad 10.0 native)
# ---------------------------------------------------------------------------
TMC2208_COMPUP_MOD = """(footprint "TMC2208_StepStick_DIP16_CompUp"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "TMC2208 StepStick 16-pin 2.54mm DIP footprint, 12.70mm row spacing, MIRRORED COMPONENTS-UP (clockwise 1->16 top view), oversized 3.20x1.95mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -11.9 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "TMC2208_CompUp" (at 0 11.9 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -8.25 -10.2) (end 8.25 10.2) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center 3.2 -6.8) (end 4.6 -6.8) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center -8.8 8.89) (end -8.4 8.89) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_text user "COMP-UP" (at 0 0 90) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_text user "EN" (at -3.6 8.89 90) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_text user "VM" (at 3.6 8.89 90) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_rect (start -8.45 -10.7) (end 8.45 10.7) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "8" thru_hole oval (at -6.35 -8.89) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "7" thru_hole oval (at -6.35 -6.35) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "6" thru_hole oval (at -6.35 -3.81) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "5" thru_hole oval (at -6.35 -1.27) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole oval (at -6.35 1.27) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at -6.35 3.81) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at -6.35 6.35) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "1" thru_hole roundrect (at -6.35 8.89) (size 3.20 1.95) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "9" thru_hole oval (at 6.35 -8.89) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "10" thru_hole oval (at 6.35 -6.35) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "11" thru_hole oval (at 6.35 -3.81) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "12" thru_hole oval (at 6.35 -1.27) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "13" thru_hole oval (at 6.35 1.27) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "14" thru_hole oval (at 6.35 3.81) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "15" thru_hole oval (at 6.35 6.35) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "16" thru_hole oval (at 6.35 8.89) (size 3.20 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

SEEED_XIAO_MOD = """(footprint "Seeed_XIAO_DIP14"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Seeed Studio XIAO RP2040 / SAMD21 14-pin 2.54mm DIP footprint, 15.24mm (0.6 in) row spacing, oversized 3.20x1.95mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 8.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "Seeed_XIAO" (at 0 -12.6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -9.55 -10.2) (end 9.55 10.2) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -4.5 -10.2) (end 4.5 -5.5) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "USB-C" (at 0 -7.8 0) (layer "F.SilkS") (effects (font (size 1.0 1.0) (thickness 0.15))))
  (fp_circle (center -10.1 -7.62) (end -9.7 -7.62) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -9.75 -10.5) (end 9.75 10.5) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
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
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "4-pin 2.54mm THT motor header (1B, 1A, 2A, 2B), oversized 1.95x3.20mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -3.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "Conn_1x04" (at 0 3.2 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -5.2 -1.95) (end 5.2 1.95) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center -5.75 0) (end -5.45 0) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -5.5 -2.15) (end 5.5 2.15) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -3.81 0) (size 1.95 3.20) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at -1.27 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at 1.27 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole oval (at 3.81 0) (size 1.95 3.20) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

TERMINAL_1X02_MOD = """(footprint "TerminalBlock_1x02_P5.00mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "2-pin 5.0mm pitch THT screw terminal block for 12V VMOT input, oversized 3.60mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -4.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "VMOT_12V" (at 0 4.8 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -5.0 -3.8) (end 5.0 3.8) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "+" (at -2.5 -2.6 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_text user "-" (at 2.5 -2.6 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_rect (start -5.2 -4.0) (end 5.2 4.0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -2.5 0) (size 3.60 3.60) (drill 1.3) (roundrect_rratio 0.18) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 2.5 0) (size 3.60 3.60) (drill 1.3) (layers "*.Cu" "*.Mask"))
)
"""

CP_RADIAL_MOD = """(footprint "CP_Radial_D8.0mm_P3.50mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Radial THT electrolytic capacitor 8.0mm diameter 3.5mm pitch, oversized 2.60x3.00mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -5.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "100uF_35V" (at 0 5.2 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.05 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "+" (at -1.8 -2.1 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.2 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -1.75 0) (size 2.60 3.00) (drill 0.9) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 1.75 0) (size 2.60 3.00) (drill 0.9) (layers "*.Cu" "*.Mask"))
)
"""

C_DISC_MOD = """(footprint "C_Disc_D5.0mm_P5.08mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Radial ceramic disc capacitor 5.08mm pitch, oversized 2.80mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -2.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "100nF" (at 0 2.8 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -1.05 -1.1) (end 1.05 1.1) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -4.15 -1.65) (end 4.15 1.65) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole circle (at -2.54 0) (size 2.80 2.80) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 2.54 0) (size 2.80 2.80) (drill 0.8) (layers "*.Cu" "*.Mask"))
)
"""


def make_resistor_mod(pitch_mm: float) -> str:
    half = pitch_mm / 2.0
    name = f"R_Axial_DIN0207_P{pitch_mm:.2f}mm"
    body_half = min(3.15, half - 1.65)
    lead_end = half - 1.55
    crtyd_half = half + 1.65
    return f"""(footprint "{name}"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Axial THT 1/4W resistor DIN0207, {pitch_mm:.2f}mm pitch, oversized 2.80mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -2.5 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "10k" (at 0 2.5 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start {-body_half:.2f} -1.2) (end {body_half:.2f} 1.2) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_line (start {-lead_end:.2f} 0) (end {-body_half:.2f} 0) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))
  (fp_line (start {body_half:.2f} 0) (end {lead_end:.2f} 0) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))
  (fp_rect (start {-crtyd_half:.2f} -1.65) (end {crtyd_half:.2f} 1.65) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole circle (at {-half:.2f} 0) (size 2.80 2.80) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at {half:.2f} 0) (size 2.80 2.80) (drill 0.8) (layers "*.Cu" "*.Mask"))
)
"""


MOUNTING_HOLE_MOD = """(footprint "MountingHole_3.2mm_M3"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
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
    line_half = half - 1.75
    crtyd_half = half + 1.65
    return f"""(footprint "{name}"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Single-sided PCB THT insulated 22 AWG wire jumper, {pitch_mm:.2f}mm pitch, oversized 2.80mm FR2 pads")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -2.3 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "0R_JMP" (at 0 2.3 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_line (start {-line_half:.2f} 0) (end {line_half:.2f} 0) (stroke (width 0.25) (type solid)) (layer "F.SilkS"))
  (fp_rect (start {-crtyd_half:.2f} -1.65) (end {crtyd_half:.2f} 1.65) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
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
  (generator_version "8.0")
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
  (symbol "TMC2208_StepStick"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "A" (at 0 12.7 0) (effects (font (size 1.27 1.27))))
    (property "Value" "TMC2208_CompUp" (at 0 -12.7 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:TMC2208_StepStick_DIP16_CompUp" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://www.analog.com/media/en/technical-documentation/data-sheets/TMC2208_datasheet_rev1.13.pdf" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "TMC2208_StepStick_0_1"
      (rectangle (start -7.62 11.43) (end 7.62 -11.43) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "TMC2208_StepStick_1_1"
      (pin input line (at -12.7 8.89 0) (length 5.08) (name "EN" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin input line (at -12.7 6.35 0) (length 5.08) (name "MS1" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin input line (at -12.7 3.81 0) (length 5.08) (name "MS2" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin bidirectional line (at -12.7 1.27 0) (length 5.08) (name "PDN" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
      (pin no_connect line (at -12.7 -1.27 0) (length 5.08) (name "NC" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27)))))
      (pin input line (at -12.7 -3.81 0) (length 5.08) (name "CLK" (effects (font (size 1.27 1.27)))) (number "6" (effects (font (size 1.27 1.27)))))
      (pin input line (at -12.7 -6.35 0) (length 5.08) (name "STEP" (effects (font (size 1.27 1.27)))) (number "7" (effects (font (size 1.27 1.27)))))
      (pin input line (at -12.7 -8.89 0) (length 5.08) (name "DIR" (effects (font (size 1.27 1.27)))) (number "8" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 12.7 -8.89 180) (length 5.08) (name "GND_L" (effects (font (size 1.27 1.27)))) (number "9" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 12.7 -6.35 180) (length 5.08) (name "VIO" (effects (font (size 1.27 1.27)))) (number "10" (effects (font (size 1.27 1.27)))))
      (pin output line (at 12.7 -3.81 180) (length 5.08) (name "1B" (effects (font (size 1.27 1.27)))) (number "11" (effects (font (size 1.27 1.27)))))
      (pin output line (at 12.7 -1.27 180) (length 5.08) (name "1A" (effects (font (size 1.27 1.27)))) (number "12" (effects (font (size 1.27 1.27)))))
      (pin output line (at 12.7 1.27 180) (length 5.08) (name "2A" (effects (font (size 1.27 1.27)))) (number "13" (effects (font (size 1.27 1.27)))))
      (pin output line (at 12.7 3.81 180) (length 5.08) (name "2B" (effects (font (size 1.27 1.27)))) (number "14" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 12.7 6.35 180) (length 5.08) (name "GND_M" (effects (font (size 1.27 1.27)))) (number "15" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 12.7 8.89 180) (length 5.08) (name "VM" (effects (font (size 1.27 1.27)))) (number "16" (effects (font (size 1.27 1.27)))))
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
    (property "Footprint" "parts:C_Disc_D5.0mm_P5.08mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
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
    (property "Footprint" "parts:R_Axial_DIN0207_P10.16mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "R_0_1"
      (rectangle (start -1.016 2.54) (end 1.016 -2.54) (stroke (width 0.254) (type default)) (fill (type none)))
    )
    (symbol "R_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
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

    (FP_DIR / "TMC2208_StepStick_DIP16_CompUp.kicad_mod").write_text(TMC2208_COMPUP_MOD, encoding="utf-8")
    (FP_DIR / "Seeed_XIAO_DIP14.kicad_mod").write_text(SEEED_XIAO_MOD, encoding="utf-8")
    (FP_DIR / "Conn_1x04_P2.54mm.kicad_mod").write_text(CONN_1X04_MOD, encoding="utf-8")
    (FP_DIR / "TerminalBlock_1x02_P5.00mm.kicad_mod").write_text(TERMINAL_1X02_MOD, encoding="utf-8")
    (FP_DIR / "CP_Radial_D8.0mm_P3.50mm.kicad_mod").write_text(CP_RADIAL_MOD, encoding="utf-8")
    (FP_DIR / "C_Disc_D5.0mm_P5.08mm.kicad_mod").write_text(C_DISC_MOD, encoding="utf-8")
    for rp in (10.16, 15.24):
        (FP_DIR / f"R_Axial_DIN0207_P{rp:.2f}mm.kicad_mod").write_text(make_resistor_mod(rp), encoding="utf-8")
    (FP_DIR / "MountingHole_3.2mm_M3.kicad_mod").write_text(MOUNTING_HOLE_MOD, encoding="utf-8")
    for p in (10.16, 12.70, 15.24):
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

    pro = json.loads((REF_DIR / "cdpr_driver_4ch_1s.kicad_pro").read_text(encoding="utf-8"))
    pro["meta"]["filename"] = "cdpr_xiao_2ch_1s.kicad_pro"
    pro["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "VMOT"},
        {"netclass": "Power", "pattern": "GND"},
        {"netclass": "Power", "pattern": "M*_1*"},
        {"netclass": "Power", "pattern": "M*_2*"},
        {"netclass": "LogicPower", "pattern": "+3V3*"},
    ]
    (KICAD_DIR / "cdpr_xiao_2ch_1s.kicad_pro").write_text(json.dumps(pro, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# Component Definitions & Exact Placement (72.0 x 69.0 mm)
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
            "ref_offset": ref_offset,
            "hide_ref": hide_ref,
        }
    )


def build_netlist_and_placement() -> None:
    COMPONENTS.clear()

    # Mounting holes (4x M3 NPTH, 64.4 x 61.4 mm pitch)
    for ref, (hx, hy) in [
        ("H1", (3.8, 3.8)),
        ("H2", (68.2, 3.8)),
        ("H3", (3.8, 65.2)),
        ("H4", (68.2, 65.2)),
    ]:
        add_comp(ref, "MountingHole", "M3", "parts:MountingHole_3.2mm_M3", hx, hy, 0, {}, hide_ref=True)

    # Seeed XIAO RP2040 (bottom-center, USB-C flush near bottom edge y=69.0)
    add_comp(
        "U1",
        "Seeed_XIAO",
        "XIAO_RP2040",
        "parts:Seeed_XIAO_DIP14",
        36.0,
        58.2,
        180,
        {
            "1": "M1_EN",
            "2": "M1_STEP",
            "3": "M1_DIR",
            "8": "M2_DIR",
            "9": "M2_STEP_IN",
            "10": "M2_EN",
            "12": "+3V3",
            "13": "GND",
        },
        ref_offset=(0.0, 8.2),
    )

    # 2x TMC2208 StepStick drivers (COMPONENTS-UP mirrored footprint on F.Cu!)
    # rot=90: top row (y=22.15) = 9:GND_L..16:VM, bottom row (y=34.85) = 8:DIR..1:EN
    for aref, jref, ch, cx, vnet in [
        ("A2", "J2", 2, 17.5, "+3V3_A2"),
        ("A1", "J1", 1, 54.5, "+3V3_A1"),
    ]:
        add_comp(
            aref,
            "TMC2208_StepStick",
            f"TMC2208_M{ch}",
            "parts:TMC2208_StepStick_DIP16_CompUp",
            cx,
            28.5,
            90,
            {
                "1": f"M{ch}_EN",
                "2": "GND",
                "3": "GND",
                "7": f"M{ch}_STEP",
                "8": f"M{ch}_DIR",
                "9": "GND",
                "10": vnet,
                "11": f"M{ch}_1B",
                "12": f"M{ch}_1A",
                "13": f"M{ch}_2A",
                "14": f"M{ch}_2B",
                "15": "GND",
                "16": "VMOT",
            },
            ref_offset=(0.0, 0.0),
            hide_ref=True,
        )
        add_comp(
            jref,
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

    # 12 V DC Motor Power Screw Terminal (top-center)
    add_comp(
        "J3",
        "Conn_01x02_Power",
        "VMOT_12V",
        "parts:TerminalBlock_1x02_P5.00mm",
        36.0,
        6.8,
        0,
        {"1": "VMOT", "2": "GND"},
        ref_offset=(0.0, 5.2),
        hide_ref=True,
    )

    # 2x 100 uF 35 V Bulk Electrolytic Capacitors (rot=180: pad2 GND left, pad1 VMOT right)
    # Offset +0.30 mm right of A2.15/A1.15 for >=0.70 mm clearance to adjacent M2_2B/M1_2B coil tracks!
    add_comp("C2", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 25.9, 14.5, 180, {"1": "VMOT", "2": "GND"}, ref_offset=(0.0, 5.2), hide_ref=True)
    add_comp("C1", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 62.9, 14.5, 180, {"1": "VMOT", "2": "GND"}, ref_offset=(0.0, 5.2), hide_ref=True)

    # 2x 100 nF VIO Decoupling Capacitors (vertical!)
    # C4 (rot=270): pad1 +3V3_A2 top (8.6, 11.46), pad2 GND bottom (8.6, 16.54)
    add_comp("C4", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 8.6, 14.0, 270, {"1": "+3V3_A2", "2": "GND"}, ref_offset=(0.0, -2.8), hide_ref=True)
    # C3 (rot=90): pad2 GND top (47.2, 10.96), pad1 +3V3_A1 bottom (47.2, 16.04)
    add_comp("C3", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 47.2, 13.5, 90, {"1": "+3V3_A1", "2": "GND"}, ref_offset=(0.0, -2.8), hide_ref=True)

    # 1x 100 nF XIAO 3.3 V Decoupling Capacitor (rot=270: pad1 +3V3 top, pad2 GND bottom)
    add_comp("C5", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 18.5, 61.5, 270, {"1": "+3V3", "2": "GND"}, ref_offset=(0.0, -2.8), hide_ref=True)

    # 2x 10 kOhm active-low EN pull-up resistors
    # R2 (P10.16): M2_EN (24.52) <-> +3V3 (34.68) at y=40.0
    add_comp("R2", "R", "10k", "parts:R_Axial_DIN0207_P10.16mm", 29.6, 40.0, 0, {"1": "M2_EN", "2": "+3V3"}, ref_offset=(0.0, -2.5), hide_ref=True)
    # R1 (P15.24): +3V3 (35.78) <-> M1_EN (51.02) at y=44.2, bridging GND (39.6), M1_DIR (43.6) & M1_STEP (47.0)!
    add_comp("R1", "R", "10k", "parts:R_Axial_DIN0207_P15.24mm", 43.4, 44.2, 0, {"1": "+3V3", "2": "M1_EN"}, ref_offset=(0.0, -2.5), hide_ref=True)

    # 4x top-side 22 AWG wire jumpers — all strictly on <20 mA 3.3 V logic!
    # JP1 (12.70mm vertical): hops +3V3 over y=28.5 Star GND bar -> +3V3_TOP
    add_comp("JP1", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P12.70mm", 33.8, 28.5, 90, {"1": "+3V3", "2": "+3V3_TOP"}, ref_offset=(0.0, -2.3), hide_ref=True)
    # JP2 (10.16mm horizontal): hops +3V3_TOP over J3.2 GND trunk -> +3V3_A1 (C3.1/A1.10)
    add_comp("JP2", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 38.6, 17.8, 0, {"1": "+3V3_TOP", "2": "+3V3_A1"}, ref_offset=(0.0, -2.3), hide_ref=True)
    # JP3 (15.24mm vertical, left margin x=3.2): hops +3V3 over y=28.5 Star GND bar -> +3V3_A2 (C4.1/A2.10)
    add_comp("JP3", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P15.24mm", 3.2, 28.5, 90, {"1": "+3V3", "2": "+3V3_A2"}, ref_offset=(0.0, -2.3), hide_ref=True)
    # JP4 (12.70mm vertical): hops M2_STEP cleanly over horizontal M2_DIR trace
    add_comp("JP4", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P12.70mm", 11.15, 48.0, 90, {"1": "M2_STEP_IN", "2": "M2_STEP"}, ref_offset=(0.0, 2.3), hide_ref=True)


# ---------------------------------------------------------------------------
# Pad Coordinate Math (matches KiCad exactly)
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
# Schematic Generator (KiCad 10.0, 0 ERC errors/warnings)
# ---------------------------------------------------------------------------
def write_schematic() -> None:
    root_uuid = uid("sch_root")
    lib_text = PARTS_SYM.strip()
    inner = lib_text[lib_text.find("(symbol ") : -1].strip()
    for sn in [
        "Seeed_XIAO",
        "TMC2208_StepStick",
        "Conn_01x04",
        "Conn_01x02_Power",
        "C_Polarized",
        "C",
        "R",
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
        "TMC2208_StepStick": {
            "1": (-12.7, 8.89, 180), "2": (-12.7, 6.35, 180), "3": (-12.7, 3.81, 180), "4": (-12.7, 1.27, 180),
            "5": (-12.7, -1.27, 180), "6": (-12.7, -3.81, 180), "7": (-12.7, -6.35, 180), "8": (-12.7, -8.89, 180),
            "9": (12.7, -8.89, 0), "10": (12.7, -6.35, 0), "11": (12.7, -3.81, 0), "12": (12.7, -1.27, 0),
            "13": (12.7, 1.27, 0), "14": (12.7, 3.81, 0), "15": (12.7, 6.35, 0), "16": (12.7, 8.89, 0),
        },
        "Conn_01x04": {"1": (-5.08, 3.81, 180), "2": (-5.08, 1.27, 180), "3": (-5.08, -1.27, 180), "4": (-5.08, -3.81, 180)},
        "Conn_01x02_Power": {"1": (5.08, 1.27, 0), "2": (5.08, -1.27, 0)},
        "C_Polarized": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "C": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "R": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "Jumper_0R": {"1": (-5.08, 0.0, 180), "2": (5.08, 0.0, 0)},
        "MountingHole": {},
        "PWR_FLAG": {"1": (0.0, 0.0, 0)},
    }

    SCH_POS: dict[str, tuple[float, float]] = {
        "U1": (63.5, 63.5),
        "A2": (152.4, 63.5), "J2": (193.04, 63.5),
        "A1": (241.3, 63.5), "J1": (281.94, 63.5),
        "J3": (45.72, 139.7), "C2": (76.2, 139.7), "C1": (101.6, 139.7),
        "C4": (139.7, 139.7), "C3": (165.1, 139.7), "C5": (190.5, 139.7),
        "R2": (228.6, 139.7), "R1": (254.0, 139.7),
        "JP1": (76.2, 190.5), "JP2": (139.7, 190.5), "JP3": (203.2, 190.5), "JP4": (76.2, 208.28),
        "H1": (266.7, 185.42), "H2": (287.02, 185.42), "H3": (266.7, 205.74), "H4": (287.02, 205.74),
    }

    lines: list[str] = [
        "(kicad_sch",
        "  (version 20260101)",
        '  (generator "eeschema")',
        '  (generator_version "10.0")',
        f'  (uuid "{root_uuid}")',
        '  (paper "A3")',
        "  (title_block",
        '    (title "CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2208 Unit (Single-Sided FR2, 72x69mm)")',
        '    (date "2026-12-03")',
        '    (rev "3.0")',
        '    (company "CDPR Cube Project - 4x Units via 4-Port USB Hub = 8 Motors (TMC2208 Components-Up)")',
        "  )",
        "  (lib_symbols",
        inner,
        "  )",
    ]

    for txt, tx, ty in [
        ("SEEED XIAO RP2040 MCU", 45.72, 33.02),
        ("2x TMC2208 STEPPER DRIVERS (COMPONENTS-UP MIRRORED, 1/8 MICROSTEPPING MS1=MS2=GND)", 132.08, 33.02),
        ("12V VMOT POWER & BULK CAPS", 35.56, 119.38),
        ("3.3V VIO DECOUPLING", 132.08, 119.38),
        ("ACTIVE-LOW EN PULL-UPS", 220.98, 119.38),
        ("SINGLE-SIDED B.Cu TOP-SIDE WIRE JUMPERS (3.3V LOGIC ONLY)", 55.88, 175.26),
        ("MOUNTING HOLES (M3)", 259.08, 172.72),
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
        y_off = 13.97 if sym in ("TMC2208_StepStick", "Seeed_XIAO") else 5.08
        lines.append(
            f'  (symbol (lib_id "parts:{sym}") (at {sx:.2f} {sy:.2f} 0) (unit 1)\n'
            f'    (in_bom {"no" if sym in ("MountingHole", "PWR_FLAG") else "yes"}) (on_board {"no" if sym == "PWR_FLAG" else "yes"}) (dnp no)\n'
            f'    (uuid "{su}")\n'
            f'    (property "Reference" "{ref}" (at {sx:.2f} {sy - y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Value" "{c["val"]}" (at {sx:.2f} {sy + y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "{c["fp"]}" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Datasheet" "" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f"{pin_uuids}\n"
            f'    (instances (project "cdpr_xiao_2ch_1s" (path "/{root_uuid}" (reference "{ref}") (unit 1))))\n'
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

    for idx, pnet in enumerate(["+3V3_A2", "+3V3_A1"]):
        fx = 76.2 + idx * 38.1
        fy = 215.9
        fref = f"#FLG0{idx + 1}"
        lines.append(
            f'  (symbol (lib_id "parts:PWR_FLAG") (at {fx:.2f} {fy:.2f} 0) (unit 1)\n'
            f'    (in_bom no) (on_board no) (dnp no) (uuid "{uid("flg_" + pnet)}")\n'
            f'    (property "Reference" "{fref}" (at {fx:.2f} {fy + 3.81:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Value" "PWR_FLAG" (at {fx:.2f} {fy - 3.81:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "" (at {fx:.2f} {fy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (pin "1" (uuid "{uid("flg_p_" + pnet)}"))\n'
            f'    (instances (project "cdpr_xiao_2ch_1s" (path "/{root_uuid}" (reference "{fref}") (unit 1))))\n'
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
    (KICAD_DIR / "cdpr_xiao_2ch_1s.kicad_sch").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# PCB Routing (100% single-sided B.Cu, 0 vias, 0 crossings, wide traces!)
# ---------------------------------------------------------------------------
def build_tracks() -> list[tuple[str, float, list[tuple[float, float]]]]:
    tracks: list[tuple[str, float, list[tuple[float, float]]]] = []

    def tr(net: str, w: float, pts: list[tuple[float, float]]) -> None:
        tracks.append((net, w, pts))

    # 1. 8x Motor Coil tracks (1.60 mm wide, straight vertical A1/A2 -> J1/J2)
    for aref, jref, ch in [("A2", "J2", 2), ("A1", "J1", 1)]:
        for apin, jpin, suffix in [(11, 1, "1B"), (12, 2, "1A"), (13, 3, "2A"), (14, 4, "2B")]:
            tr(f"M{ch}_{suffix}", 1.60, [pad_world(aref, str(apin)), pad_world(jref, str(jpin))])

    # 2. High-current 12 V VMOT Bus (2.20 mm trunk, 1.80 mm final drops to A1/A2.16)
    j3_1 = pad_world("J3", "1")  # (33.5, 6.8)
    c1_p, a1_v = pad_world("C1", "1"), pad_world("A1", "16")  # (64.35, 14.5), (63.39, 22.15)
    c2_p, a2_v = pad_world("C2", "1"), pad_world("A2", "16")  # (27.35, 14.5), (26.39, 22.15)

    # Right branch: J3.1 -> UP to y=2.2 -> RIGHT above J1 to x=64.35 -> straight DOWN into C1.1 -> A1.16
    tr("VMOT", 2.20, [j3_1, (j3_1[0], 2.2), (63.2, 2.2), (c1_p[0], 3.35), c1_p])
    tr("VMOT", 1.80, [c1_p, (c1_p[0], 18.6), (a1_v[0], 19.56), a1_v])
    # Left branch: J3.1 -> DOWN-LEFT into C2.1 -> A2.16
    tr("VMOT", 2.20, [j3_1, (33.5, 8.35), (c2_p[0], 14.5), c2_p])
    tr("VMOT", 1.80, [c2_p, (c2_p[0], 18.6), (a2_v[0], 19.56), a2_v])

    # 3. Star GND Backbone (2.60 mm horizontal driver bar at y=28.5 + 2.00 mm center spine from J3.2)
    j3_2 = pad_world("J3", "2")  # (38.5, 6.8)
    a2_gl, a1_gm = pad_world("A2", "9"), pad_world("A1", "15")  # (8.61, 22.15), (60.85, 22.15)
    tr("GND", 2.00, [j3_2, (38.5, 28.5)])
    tr("GND", 2.60, [(a2_gl[0], 28.5), (a1_gm[0], 28.5)])

    # Connect A2 & A1 GND pins and bulk caps to Star GND
    for aref, cbulk in [("A2", "C2"), ("A1", "C1")]:
        gm = pad_world(aref, "15")
        gl = pad_world(aref, "9")
        ms1 = pad_world(aref, "2")
        ms2 = pad_world(aref, "3")
        cbm = pad_world(cbulk, "2")
        tr("GND", 1.80, [cbm, (cbm[0], 18.8), (gm[0], 19.1), gm, (gm[0], 28.5)])
        tr("GND", 1.40, [ms1, (ms1[0], 28.5)])
        tr("GND", 1.40, [ms2, (ms2[0], 28.5)])
        tr("GND", 1.50, [gl, (gl[0], 28.5)])

    c4_gnd = pad_world("C4", "2")  # (8.6, 16.54)
    c3_gnd = pad_world("C3", "2")  # (47.8, 10.26)
    tr("GND", 1.40, [c4_gnd, (a2_gl[0], 16.55), a2_gl])
    tr("GND", 1.40, [c3_gnd, (38.5, c3_gnd[1])])

    # Center GND drop from y=28.5 Star GND bar down at x=39.6 under R1 into U1 corridor -> U1.13 & C5.2!
    u1_gnd = pad_world("U1", "13")  # (28.38, 63.28)
    c5_gnd = pad_world("C5", "2")   # (18.5, 64.04)
    tr("GND", 1.60, [(38.5, 28.5), (38.5, 36.5), (39.6, 37.6), (39.6, 63.28), u1_gnd, (19.26, 63.28), c5_gnd])

    # 4. 3.3 V Logic Power (1.20 mm wide! +3V3 -> C5.1 -> JP3 -> +3V3_A2; +3V3 -> R2.2/R1.1/JP1 -> +3V3_TOP -> JP2 -> +3V3_A1)
    u1_3v3 = pad_world("U1", "12")  # (28.38, 60.74)
    c5_3v3 = pad_world("C5", "1")   # (18.5, 58.96)
    r2_2 = pad_world("R2", "2")     # (34.68, 40.0)
    r1_1 = pad_world("R1", "1")     # (35.78, 44.2)
    jp1_1, jp1_2 = pad_world("JP1", "1"), pad_world("JP1", "2")  # (33.8, 34.85), (33.8, 22.15)
    jp2_1, jp2_2 = pad_world("JP2", "1"), pad_world("JP2", "2")  # (34.12, 18.8), (44.28, 18.8)
    jp3_1, jp3_2 = pad_world("JP3", "1"), pad_world("JP3", "2")  # (3.2, 36.12), (3.2, 20.88)
    c3_1, a1_vio = pad_world("C3", "1"), pad_world("A1", "10")   # (47.8, 15.34), (48.15, 22.15)
    c4_1, a2_vio = pad_world("C4", "1"), pad_world("A2", "10")   # (8.6, 11.46), (11.15, 22.15)

    # Left +3V3 branch: U1.12 -> C5.1 -> LEFT to x=3.2 -> UP along left edge outside M2_DIR/STEP -> JP3.1
    tr("+3V3", 1.20, [u1_3v3, (20.28, 60.74), c5_3v3, (3.2, 58.96), jp3_1])
    # Center +3V3 branch: U1.12 -> RIGHT to x=35.78 -> UP inside U1 corridor -> R1.1 -> R2.2 -> JP1.1
    tr("+3V3", 1.20, [u1_3v3, (35.78, 60.74), r1_1, (35.78, 41.1), r2_2, (33.8, 39.12), jp1_1])

    # +3V3_TOP: JP1.2(33.8, 22.15) -> JP2.1(33.52, 17.8)
    tr("+3V3_TOP", 1.20, [jp1_2, (33.52, 21.87), jp2_1])

    # +3V3_A1: JP2.2(43.68, 17.8) -> UP-RIGHT to C3.1(47.2, 16.04) -> straight DOWN to A1.10(48.15, 22.15)
    tr("+3V3_A1", 1.20, [jp2_2, (45.44, 17.8), c3_1, (48.15, 16.99), a1_vio])

    # +3V3_A2: JP3.2(3.2, 20.88) -> UP along left margin to y=11.46 -> C4.1(8.6, 11.46) -> RIGHT-DOWN to A2.10(11.15, 22.15)
    tr("+3V3_A2", 1.20, [jp3_2, (3.2, 11.46), c4_1, (11.15, 14.01), a2_vio])

    # 5. Motor 2 Logic Signals (1.00 mm wide! U1 left col -> A2, JP4 hops M2_STEP over M2_DIR)
    u1_d7, a2_dir = pad_world("U1", "8"), pad_world("A2", "8")   # (28.38, 50.58) -> (8.61, 34.85)
    u1_d8, a2_stp = pad_world("U1", "9"), pad_world("A2", "7")   # (28.38, 53.12) -> (11.15, 34.85)
    jp4_1, jp4_2 = pad_world("JP4", "1"), pad_world("JP4", "2")  # (11.15, 54.35), (11.15, 41.65)
    u1_d9, a2_en = pad_world("U1", "10"), pad_world("A2", "1")   # (28.38, 55.66) -> (26.39, 34.85)
    r2_1 = pad_world("R2", "1")                                   # (24.52, 40.0)

    tr("M2_DIR", 1.00, [u1_d7, (8.61, 50.58), a2_dir])
    tr("M2_STEP_IN", 1.00, [u1_d8, (15.0, 53.12), (13.77, 54.35), jp4_1])
    tr("M2_STEP", 1.00, [jp4_2, a2_stp])
    # M2_EN goes RIGHT into U1 corridor (x=31.8), UP to y=43.0, LEFT-UP to A2.1 & R2.1
    tr("M2_EN", 1.00, [u1_d9, (31.8, 55.66), (31.8, 44.5), (26.39, 39.09), a2_en])
    tr("M2_EN", 1.00, [(26.39, 39.09), (25.48, 40.0), r2_1])

    # 6. Motor 1 Logic Signals (1.00 mm wide! U1 right col -> A1, ZERO crossings!)
    u1_d2, a1_dir = pad_world("U1", "3"), pad_world("A1", "8")   # (43.62, 60.74) -> (45.61, 34.85)
    u1_d1, a1_stp = pad_world("U1", "2"), pad_world("A1", "7")   # (43.62, 63.28) -> (48.15, 34.85)
    u1_d0, a1_en = pad_world("U1", "1"), pad_world("A1", "1")    # (43.62, 65.82) -> (63.39, 34.85)
    r1_2 = pad_world("R1", "2")                                   # (51.02, 44.2)

    # M1_DIR runs up outside U1 right col at x=47.8 -> bends into R1 tunnel at x=43.6 -> A1.8
    tr("M1_DIR", 1.00, [u1_d2, (47.8, 60.74), (47.8, 48.4), (43.6, 44.2), (43.6, 39.6), (45.61, 37.59), a1_dir])
    # M1_STEP runs up outside M1_DIR at x=50.8 -> bends into R1 tunnel at x=47.0 -> A1.7
    tr("M1_STEP", 1.00, [u1_d1, (50.8, 63.28), (50.8, 49.0), (47.0, 45.2), (47.0, 39.5), (48.15, 38.35), a1_stp])
    # M1_EN runs along bottom right edge up to A1.1, with horizontal drop from R1.2
    tr("M1_EN", 1.00, [u1_d0, (60.0, 65.82), (63.39, 62.43), a1_en])
    tr("M1_EN", 1.00, [r1_2, (63.39, 44.2)])

    return tracks


def embed_footprint(comp: dict, net_id: dict[str, int]) -> str:
    mod = comp["fp"].split(":", 1)[1]
    raw = (FP_DIR / f"{mod}.kicad_mod").read_text(encoding="utf-8")
    lines = raw.strip().splitlines()
    out = [
        f'  (footprint "{comp["fp"]}"',
        '    (layer "F.Cu")',
        f'    (uuid "{uid("fp_" + comp["ref"])}")',
        f'    (at {comp["x"]:.4f} {comp["y"]:.4f}' + (f' {comp["rot"]:.0f}' if comp["rot"] else "") + ")",
    ]
    ref_off = comp["ref_offset"]
    for line in lines[1:-1]:
        s = line.strip()
        if s.startswith(("(version ", "(generator ", "(generator_version ", '(layer "F.Cu")')):
            continue
        if s.startswith('(property "Reference"'):
            rx, ry = ref_off if ref_off else (0.0, -2.5)
            hide_s = " (hide yes)" if comp["hide_ref"] else ""
            out.append(
                f'    (property "Reference" "{comp["ref"]}" (at {rx:.2f} {ry:.2f} {comp["rot"]:.0f}) '
                f'(layer "F.SilkS"){hide_s} (uuid "{uid("ref_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15))))'
            )
            continue
        if s.startswith('(property "Value"'):
            out.append(
                f'    (property "Value" "{comp["val"]}" (at 0 0 {comp["rot"]:.0f}) '
                f'(layer "F.Fab") (hide yes) (uuid "{uid("val_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15))))'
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
                nname = comp["pins"].get(pnum, "")
                if nname:
                    net_str = f' (net {net_id[nname]} "{nname}")'
            out.append(f'    (pad "{pnum}"{rest}{net_str} (uuid "{uid("pad_" + comp["ref"] + "_" + pnum)}"))')
            continue
        out.append("  " + line)
    out.append("  )")
    return "\n".join(out)


def write_pcb() -> None:
    all_nets = sorted({n for c in COMPONENTS for n in c["pins"].values() if n})
    sorted_nets = [""] + all_nets
    net_id = {n: i for i, n in enumerate(sorted_nets)}

    tracks = build_tracks()
    for n, _, _ in tracks:
        assert n in net_id, f"Track net {n} not in schematic nets!"

    ref_pcb = (REF_DIR / "cdpr_driver_4ch_1s.kicad_pcb").read_text(encoding="utf-8")
    header = ref_pcb[: ref_pcb.index("\t(footprint ")]

    lines = [header]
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
        ("XIAO+2xTMC 1S", 14.0, 67.4, 0.9, 0),
        ("COMP-UP", 58.0, 67.4, 0.9, 0),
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

    # Bottom GND pour zone (B.Cu, island_removal_mode 0, robust 0.70 mm thermal spokes)
    m, cm = 0.7, 3.3
    zpts = [(cm, m), (w - cm, m), (w - m, cm), (w - m, h - cm), (w - cm, h - m), (cm, h - m), (m, h - cm), (m, cm)]
    pts_str = " ".join(f"(xy {x:.2f} {y:.2f})" for x, y in zpts)
    lines.append(
        f'  (zone (net {net_id["GND"]}) (net_name "GND") (layer "B.Cu") (uuid "{uid("zone_gnd")}")\n'
        f'    (hatch edge 0.5)\n'
        f'    (connect_pads (clearance 0.55))\n'
        f'    (min_thickness 0.45)\n'
        f'    (filled_areas_thickness no)\n'
        f'    (fill yes (thermal_gap 0.55) (thermal_bridge_width 0.70) (island_removal_mode 0))\n'
        f'    (polygon (pts {pts_str}))\n'
        f'  )'
    )

    lines.append(")")
    (KICAD_DIR / "cdpr_xiao_2ch_1s.kicad_pcb").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    setup_project_files()
    build_netlist_and_placement()
    write_schematic()
    write_pcb()
    print(f"Wrote easy-solder 1-sided KiCad 10.0 project ({BOARD_W}x{BOARD_H} mm) to {KICAD_DIR}")


if __name__ == "__main__":
    main()
