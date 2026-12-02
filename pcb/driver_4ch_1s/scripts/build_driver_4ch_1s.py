"""Generate the native KiCad 10.0 project for the CDPR Cube 4-Channel TMC2208
Single-Sided FR2 THT Driver Board (94.6 x 66.0 mm, B.Cu only, 0 vias).

Two identical copies of this board (Bank A: M1-M4, Bank B: M5-M8) connect via
standard 2x6 (12-pin) 2.54 mm IDC ribbon cables to the Arduino Nano ESP32
8-Channel Controller Board.

Run with:
    python pcb/driver_4ch_1s/scripts/build_driver_4ch_1s.py
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import shutil
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
KICAD_DIR = ROOT / "kicad"
FP_DIR = KICAD_DIR / "parts.pretty"
REF_DIR = ROOT.parent / "compact_1sided" / "kicad"

BOARD_W = 94.6
BOARD_H = 66.0
CHAMFER = 2.5

_NS = uuid.UUID("a40d1e90-7c2b-4a8e-91b2-3d5c6f7e8a90")


def uid(key: str) -> str:
    return str(uuid.uuid5(_NS, key))


# ---------------------------------------------------------------------------
# Footprints (all THT, FabLab xTool F2 Ultra UV friendly, KiCad 10.0 native)
# ---------------------------------------------------------------------------
CONN_2X06_MOD = """(footprint "Conn_2x06_P2.54mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "2x6 12-pin 2.54mm THT IDC ribbon / pin header for 4-channel stepper logic bus")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -4.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "IDC_2x06" (at 0 4.2 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -7.8 -2.8) (end 7.8 2.8) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_line (start -1.6 2.8) (end -1.6 3.5) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))
  (fp_line (start -1.6 3.5) (end 1.6 3.5) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))
  (fp_line (start 1.6 3.5) (end 1.6 2.8) (stroke (width 0.15) (type solid)) (layer "F.SilkS"))
  (fp_circle (center -8.4 -1.27) (end -8.1 -1.27) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -8.1 -3.1) (end 8.1 3.7) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -6.35 -1.27) (size 1.65 1.65) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at -6.35 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole circle (at -3.81 -1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "4" thru_hole circle (at -3.81 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "5" thru_hole circle (at -1.27 -1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "6" thru_hole circle (at -1.27 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "7" thru_hole circle (at 1.27 -1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "8" thru_hole circle (at 1.27 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "9" thru_hole circle (at 3.81 -1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "10" thru_hole circle (at 3.81 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "11" thru_hole circle (at 6.35 -1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "12" thru_hole circle (at 6.35 1.27) (size 1.65 1.65) (drill 1.0) (layers "*.Cu" "*.Mask"))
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
  (fp_circle (center 0 0) (end 2.15 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_circle (center 0 0) (end 2.35 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask"))
)
"""

CP_RADIAL_MOD = """(footprint "CP_Radial_D8.0mm_P3.50mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Radial THT electrolytic capacitor 8.0mm diameter 3.5mm pitch")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -5.2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "100uF_35V" (at 0 5.2 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.05 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "+" (at -2.6 -2.6 0) (layer "F.SilkS") (effects (font (size 0.9 0.9) (thickness 0.15))))
  (fp_circle (center 0 0) (end 4.25 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -1.75 0) (size 2.0 2.0) (drill 0.9) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 1.75 0) (size 2.0 2.0) (drill 0.9) (layers "*.Cu" "*.Mask"))
)
"""


def make_jumper_mod(pitch_mm: float) -> str:
    half = pitch_mm / 2.0
    name = f"Jumper_Axial_P{pitch_mm:.2f}mm"
    line_half = half - 1.35
    crtyd_half = half + 1.15
    return f"""(footprint "{name}"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Single-sided PCB THT insulated 22 AWG wire jumper, {pitch_mm:.2f}mm pitch")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -2.0 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "0R_JMP" (at 0 2.0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_line (start {-line_half:.2f} 0) (end {line_half:.2f} 0) (stroke (width 0.25) (type solid)) (layer "F.SilkS"))
  (fp_rect (start {-crtyd_half:.2f} -1.15) (end {crtyd_half:.2f} 1.15) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole circle (at {-half:.2f} 0) (size 1.85 1.85) (drill 0.9) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at {half:.2f} 0) (size 1.85 1.85) (drill 0.9) (layers "*.Cu" "*.Mask"))
)
"""


# ---------------------------------------------------------------------------
# Symbol Library (parts.kicad_sym)
# ---------------------------------------------------------------------------
PARTS_SYM = """(kicad_symbol_lib
  (version 20231120)
  (generator "kicad_symbol_editor")
  (generator_version "8.0")
  (symbol "TMC2208_StepStick"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "A" (at 0 12.7 0) (effects (font (size 1.27 1.27))))
    (property "Value" "TMC2208_StepStick" (at 0 -12.7 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:TMC2208_StepStick_DIP16" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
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
      (pin passive line (at -5.08 3.81 0) (length 2.54) (name "Pin_1" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 1.27 0) (length 2.54) (name "Pin_2" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -1.27 0) (length 2.54) (name "Pin_3" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -3.81 0) (length 2.54) (name "Pin_4" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Conn_02x06_IDC"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 10.16 0) (effects (font (size 1.27 1.27))))
    (property "Value" "LOGIC_BUS_2x6" (at 0 -10.16 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Conn_2x06_P2.54mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_02x06_IDC_0_1"
      (rectangle (start -6.35 8.89) (end 6.35 -8.89) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_02x06_IDC_1_1"
      (pin power_out line (at -10.16 6.35 0) (length 3.81) (name "3V3" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -10.16 3.81 0) (length 3.81) (name "CH4_S" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -10.16 1.27 0) (length 3.81) (name "CH3_S" (effects (font (size 1.27 1.27)))) (number "5" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -10.16 -1.27 0) (length 3.81) (name "CH2_S" (effects (font (size 1.27 1.27)))) (number "7" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -10.16 -3.81 0) (length 3.81) (name "CH1_S" (effects (font (size 1.27 1.27)))) (number "9" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -10.16 -6.35 0) (length 3.81) (name "EN" (effects (font (size 1.27 1.27)))) (number "11" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 6.35 180) (length 3.81) (name "GND" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 3.81 180) (length 3.81) (name "CH4_D" (effects (font (size 1.27 1.27)))) (number "4" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 1.27 180) (length 3.81) (name "CH3_D" (effects (font (size 1.27 1.27)))) (number "6" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 -1.27 180) (length 3.81) (name "CH2_D" (effects (font (size 1.27 1.27)))) (number "8" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 -3.81 180) (length 3.81) (name "CH1_D" (effects (font (size 1.27 1.27)))) (number "10" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 10.16 -6.35 180) (length 3.81) (name "GND" (effects (font (size 1.27 1.27)))) (number "12" (effects (font (size 1.27 1.27)))))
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
      (rectangle (start -1.524 0.508) (end 1.524 1.016) (stroke (width 0.254) (type default)) (fill (type none)))
      (polyline (pts (xy -1.524 -0.762) (xy 1.524 -0.762)) (stroke (width 0.3048) (type default)) (fill (type none)))
      (polyline (pts (xy -2.286 1.778) (xy -1.27 1.778)) (stroke (width 0.2032) (type default)) (fill (type none)))
      (polyline (pts (xy -1.778 2.286) (xy -1.778 1.27)) (stroke (width 0.2032) (type default)) (fill (type none)))
    )
    (symbol "C_Polarized_1_1"
      (pin passive line (at 0 3.81 270) (length 2.794) (name "" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 3.048) (name "" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "C"
    (pin_numbers hide)
    (pin_names (offset 0.254))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "C" (at 1.524 1.27 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "100nF" (at 1.524 -1.27 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "parts:C_Disc_D5.0mm_P5.08mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "C_0_1"
      (polyline (pts (xy -1.524 0.762) (xy 1.524 0.762)) (stroke (width 0.3048) (type default)) (fill (type none)))
      (polyline (pts (xy -1.524 -0.762) (xy 1.524 -0.762)) (stroke (width 0.3048) (type default)) (fill (type none)))
    )
    (symbol "C_1_1"
      (pin passive line (at 0 3.81 270) (length 3.048) (name "" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 3.048) (name "" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "R"
    (pin_numbers hide)
    (pin_names (offset 0))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
    (property "Value" "10k" (at -2.032 0 90) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:R_Axial_DIN0207_P10.16mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "R_0_1"
      (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none)))
    )
    (symbol "R_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Jumper_0R"
    (pin_numbers hide)
    (pin_names (offset 0))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "JP" (at 0 2.032 0) (effects (font (size 1.27 1.27))))
    (property "Value" "0R_JMP" (at 0 -2.032 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Jumper_Axial_P10.16mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Jumper_0R_0_1"
      (polyline (pts (xy -2.54 0) (xy 2.54 0)) (stroke (width 0.3048) (type default)) (fill (type none)))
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
      (circle (center 0 0) (radius 2.032) (stroke (width 0.254) (type default)) (fill (type none)))
      (circle (center 0 0) (radius 1.016) (stroke (width 0.254) (type default)) (fill (type none)))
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
      (polyline (pts (xy 0 0) (xy 0 1.27) (xy -1.016 1.905) (xy 0 2.54) (xy 1.016 1.905) (xy 0 1.27)) (stroke (width 0) (type default)) (fill (type none)))
    )
    (symbol "PWR_FLAG_1_1"
      (pin power_out line (at 0 0 90) (length 0) (name "pwr" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
    )
  )
)
"""


def _upgrade_mod_to_v10(raw: str) -> str:
    """Convert legacy fp_text reference/value in copied .kicad_mod to KiCad 10.0 properties."""
    lines = raw.strip().splitlines()
    out = [lines[0], "  (version 20260206)", '  (generator "pcbnew")', '  (generator_version "10.0")']
    for line in lines[1:]:
        s = line.strip()
        m_ref = re.match(r'\(fp_text reference "([^"]+)" \(at ([-\d.]+) ([-\d.]+)(?: ([-\d.]+))?\) \(layer "([^"]+)"\) (.*)\)$', s)
        if m_ref:
            out.append(f'  (property "Reference" "{m_ref.group(1)}" (at {m_ref.group(2)} {m_ref.group(3)} {m_ref.group(4) or "0"}) (layer "{m_ref.group(5)}") {m_ref.group(6)})')
            continue
        m_val = re.match(r'\(fp_text value "([^"]+)" \(at ([-\d.]+) ([-\d.]+)(?: ([-\d.]+))?\) \(layer "([^"]+)"\) (.*)\)$', s)
        if m_val:
            out.append(f'  (property "Value" "{m_val.group(1)}" (at {m_val.group(2)} {m_val.group(3)} {m_val.group(4) or "0"}) (layer "{m_val.group(5)}") (hide yes) {m_val.group(6)})')
            continue
        out.append(line)
    return "\n".join(out) + "\n"


def setup_project_files() -> None:
    KICAD_DIR.mkdir(parents=True, exist_ok=True)
    FP_DIR.mkdir(parents=True, exist_ok=True)

    for fname in [
        "TMC2208_StepStick_DIP16.kicad_mod",
        "Conn_1x04_P2.54mm.kicad_mod",
        "TerminalBlock_1x02_P5.00mm.kicad_mod",
        "C_Disc_D5.0mm_P5.08mm.kicad_mod",
        "R_Axial_DIN0207_P10.16mm.kicad_mod",
    ]:
        raw = (REF_DIR / "parts.pretty" / fname).read_text(encoding="utf-8")
        (FP_DIR / fname).write_text(_upgrade_mod_to_v10(raw), encoding="utf-8")

    (FP_DIR / "CP_Radial_D8.0mm_P3.50mm.kicad_mod").write_text(CP_RADIAL_MOD, encoding="utf-8")
    (FP_DIR / "MountingHole_3.2mm_M3.kicad_mod").write_text(MOUNTING_HOLE_MOD, encoding="utf-8")
    (FP_DIR / "Conn_2x06_P2.54mm.kicad_mod").write_text(CONN_2X06_MOD, encoding="utf-8")
    for pitch in (10.16, 12.70, 15.24, 17.78, 20.32):
        (FP_DIR / f"Jumper_Axial_P{pitch:.2f}mm.kicad_mod").write_text(make_jumper_mod(pitch), encoding="utf-8")

    (KICAD_DIR / "sym-lib-table").write_text(
        '(sym_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.kicad_sym")(options "")(descr "Local symbols"))\n)\n',
        encoding="utf-8",
    )
    (KICAD_DIR / "fp-lib-table").write_text(
        '(fp_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.pretty")(options "")(descr "Local footprints"))\n)\n',
        encoding="utf-8",
    )
    (KICAD_DIR / "parts.kicad_sym").write_text(PARTS_SYM, encoding="utf-8")

    pro = json.loads((REF_DIR / "cdpr_driver_compact_1s.kicad_pro").read_text(encoding="utf-8"))
    pro["meta"]["filename"] = "cdpr_driver_4ch_1s.kicad_pro"
    pro["net_settings"]["netclass_assignments"] = None
    pro["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "VMOT"},
        {"netclass": "Power", "pattern": "GND*"},
        {"netclass": "Power", "pattern": "CH*_1*"},
        {"netclass": "Power", "pattern": "CH*_2*"},
        {"netclass": "LogicPower", "pattern": "+3V3*"},
    ]
    # Keep FabLab single-sided bare-copper FR2 DRC severities aligned with compact_1sided
    # (note: bare FR2 has no soldermask, and local footprint properties are self-contained)
    pro["board"]["design_settings"]["rules"]["solder_mask_min_width"] = 0.0
    (KICAD_DIR / "cdpr_driver_4ch_1s.kicad_pro").write_text(json.dumps(pro, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# Electrical Netlist & Component Placement (94.6 x 66.0 mm, B.Cu only)
# ---------------------------------------------------------------------------
# Center gap between A3 (x_max=45.0) and A2 (x_min=49.4) is 4.4 mm -> fits JP1 (46.2) + GND spine (48.4) cleanly!
AX = {"A4": 12.2, "A3": 34.2, "A2": 60.2, "A1": 82.2}
AY = 30.2
J6_X, J6_Y = 47.3, 58.6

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

    # 4x M3 Corner Mounting Holes
    for ref, (hx, hy) in [
        ("H1", (3.7, 3.7)),
        ("H2", (90.9, 3.7)),
        ("H3", (3.7, 62.3)),
        ("H4", (90.9, 62.3)),
    ]:
        add_comp(ref, "MountingHole", "M3", "parts:MountingHole_3.2mm_M3", hx, hy, 0, {}, hide_ref=True)

    # 12V VMOT Screw Terminal (top center, y=5.5 -> courtyard y=1.3..9.7)
    add_comp(
        "J5",
        "Conn_01x02_Power",
        "VMOT_12V",
        "parts:TerminalBlock_1x02_P5.00mm",
        47.3,
        5.5,
        0,
        {"1": "VMOT", "2": "GND"},
        ref_offset=(0, 0.2),
    )

    # 2x6 IDC Logic Bus Header (standard across Bank A & Bank B)
    add_comp(
        "J6",
        "Conn_02x06_IDC",
        "LOGIC_2x6",
        "parts:Conn_2x06_P2.54mm",
        J6_X,
        J6_Y,
        0,
        {
            "1": "+3V3_J6",
            "2": "GND",
            "3": "CH4_STEP",
            "4": "CH4_DIR_IN",
            "5": "CH3_STEP",
            "6": "CH3_DIR_IN",
            "7": "CH2_STEP",
            "8": "CH2_DIR_IN",
            "9": "CH1_STEP",
            "10": "CH1_DIR",
            "11": "EN_IN",
            "12": "GND_J6R",
        },
        ref_offset=(10.2, 0.0),
    )

    # 4x TMC2208 Drivers + Motor Headers + Bulk Caps + VIO Decoupling Caps
    vio_net = {"A4": "+3V3_A4", "A3": "+3V3_A3", "A2": "+3V3_A2", "A1": "+3V3_A1"}
    en_net = {"A4": "EN_A4", "A3": "EN_A3", "A2": "EN_BUS", "A1": "EN_A1"}
    ch_map = [
        ("A4", "J4", "C4", "C8", 4),
        ("A3", "J3", "C3", "C7", 3),
        ("A2", "J2", "C2", "C6", 2),
        ("A1", "J1", "C1", "C5", 1),
    ]
    for aref, jref, cref_bulk, cref_vio, ch in ch_map:
        ax = AX[aref]
        step_net = f"CH{ch}_STEP"
        dir_net = f"CH{ch}_DIR"
        add_comp(
            aref,
            "TMC2208_StepStick",
            f"TMC2208_CH{ch}",
            "parts:TMC2208_StepStick_DIP16",
            ax,
            AY,
            90,
            {
                "1": en_net[aref],
                "2": "GND",
                "3": "GND",
                "4": "",
                "5": "",
                "6": "",
                "7": step_net,
                "8": dir_net,
                "9": "GND",
                "10": vio_net[aref],
                "11": f"CH{ch}_1B",
                "12": f"CH{ch}_1A",
                "13": f"CH{ch}_2A",
                "14": f"CH{ch}_2B",
                "15": "GND",
                "16": "VMOT",
            },
            ref_offset=(0.0, 0.0),
        )
        add_comp(
            jref,
            "Conn_01x04",
            f"MOTOR_CH{ch}",
            "parts:Conn_1x04_P2.54mm",
            ax,
            6.8,
            180,
            {
                "1": f"CH{ch}_1B",
                "2": f"CH{ch}_1A",
                "3": f"CH{ch}_2A",
                "4": f"CH{ch}_2B",
            },
            ref_offset=(0.0, 3.2),
        )
        # 100uF 35V bulk cap directly above VMOT/GND_M (y=17.4 -> courtyard 13.15..21.65)
        add_comp(
            cref_bulk,
            "C_Polarized",
            "100uF_35V",
            "parts:CP_Radial_D8.0mm_P3.50mm",
            ax - 7.8,
            17.4,
            0,
            {"1": "VMOT", "2": "GND"},
            ref_offset=(0.0, 2.3),
        )
        # 100nF VIO decoupling cap above VIO/GND_L (rot=270: pad1 TOP=VIO, pad2 BOT=GND)
        add_comp(
            cref_vio,
            "C",
            "100nF",
            "parts:C_Disc_D5.0mm_P5.08mm",
            ax + 7.2,
            17.4,
            270,
            {"1": vio_net[aref], "2": "GND"},
            ref_offset=(0.0, 0.0),
        )

    # Logic bus 100nF decoupling cap left of J6 (rot=270: pad1 TOP=+3V3_J6, pad2 BOT=GND)
    add_comp(
        "C9",
        "C",
        "100nF",
        "parts:C_Disc_D5.0mm_P5.08mm",
        33.5,
        57.5,
        270,
        {"1": "+3V3_J6", "2": "GND"},
        ref_offset=(0.0, 0.0),
    )

    # Shared active-low EN pull-up resistor (10k to +3V3_IN)
    add_comp(
        "R1",
        "R",
        "10k",
        "parts:R_Axial_DIN0207_P10.16mm",
        51.2,
        43.4,
        0,
        {"1": "+3V3_IN", "2": "EN_BUS"},
        ref_offset=(0.0, 2.3),
    )

    # -----------------------------------------------------------------------
    # Top-side insulated 22 AWG wire jumpers (strictly on <20 mA 3.3V logic!)
    # Note: rot=270 puts pad 1 at TOP (y - half) and pad 2 at BOTTOM (y + half).
    # -----------------------------------------------------------------------
    add_comp("JP1", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 46.2, 30.2, 270, {"1": "+3V3_A3", "2": "+3V3_IN"}, hide_ref=True)
    add_comp("JP2", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P20.32mm", 30.8, 11.4, 0, {"1": "+3V3_A4", "2": "+3V3_A3"}, ref_offset=(0.0, 1.8))
    add_comp("JP3", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P20.32mm", 56.4, 11.4, 0, {"1": "+3V3_A3", "2": "+3V3_A2"}, ref_offset=(0.0, 1.8))
    add_comp("JP4", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P20.32mm", 79.6, 11.4, 0, {"1": "+3V3_A2", "2": "+3V3_A1"}, ref_offset=(0.0, 1.8))

    add_comp("JP5", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 19.8, 40.2, 0, {"1": "EN_A4", "2": "EN_A3"}, ref_offset=(0.0, 1.8))
    add_comp("JP6", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P15.24mm", 43.2, 40.2, 0, {"1": "EN_A3", "2": "EN_BUS"}, ref_offset=(-3.0, 1.8))
    add_comp("JP7", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 67.8, 40.2, 0, {"1": "EN_BUS", "2": "EN_A1"}, ref_offset=(0.0, 1.8))

    add_comp("JP8", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 21.09, 50.5, 270, {"1": "CH4_DIR", "2": "CH4_DIR_IN"}, ref_offset=(0.0, -2.0))
    add_comp("JP9", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P15.24mm", 29.0, 56.6, 270, {"1": "CH3_DIR_MID", "2": "CH3_DIR_IN"}, ref_offset=(0.0, -2.0))
    # JP10 (15.24mm vert, rot=270): hops CH2_DIR_IN over BOTH CH1_DIR(61.5) & CH1_STEP(50.5) -> CH2_DIR!
    add_comp("JP10", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P15.24mm", 69.09, 56.2, 270, {"1": "CH2_DIR", "2": "CH2_DIR_IN"}, ref_offset=(0.0, 2.0))
    add_comp("JP11", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 60.0, 49.5, 270, {"1": "EN_BUS", "2": "EN_IN"}, ref_offset=(0.0, 2.0))
    add_comp("JP12", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P12.70mm", 40.0, 52.4, 0, {"1": "+3V3_J6", "2": "+3V3_IN"}, ref_offset=(-3.0, -1.8))
    add_comp("JP13", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 38.6, 45.8, 0, {"1": "CH3_DIR_MID", "2": "CH3_DIR"}, ref_offset=(-2.5, -1.8))
    # JP14 (10.16mm vert, rot=270): hops right-side J6.12 GND_J6R over CH1_STEP(50.5) straight into A1.2/3 Star GND!
    add_comp("JP14", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 76.5, 50.5, 270, {"1": "GND", "2": "GND_J6R"}, ref_offset=(0.0, 2.0))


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
        "TMC2208_StepStick",
        "Conn_01x04",
        "Conn_02x06_IDC",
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
        "TMC2208_StepStick": {
            "1": (-12.7, 8.89, 180), "2": (-12.7, 6.35, 180), "3": (-12.7, 3.81, 180), "4": (-12.7, 1.27, 180),
            "5": (-12.7, -1.27, 180), "6": (-12.7, -3.81, 180), "7": (-12.7, -6.35, 180), "8": (-12.7, -8.89, 180),
            "9": (12.7, -8.89, 0), "10": (12.7, -6.35, 0), "11": (12.7, -3.81, 0), "12": (12.7, -1.27, 0),
            "13": (12.7, 1.27, 0), "14": (12.7, 3.81, 0), "15": (12.7, 6.35, 0), "16": (12.7, 8.89, 0),
        },
        "Conn_01x04": {"1": (-5.08, 3.81, 180), "2": (-5.08, 1.27, 180), "3": (-5.08, -1.27, 180), "4": (-5.08, -3.81, 180)},
        "Conn_02x06_IDC": {
            "1": (-10.16, 6.35, 180), "3": (-10.16, 3.81, 180), "5": (-10.16, 1.27, 180),
            "7": (-10.16, -1.27, 180), "9": (-10.16, -3.81, 180), "11": (-10.16, -6.35, 180),
            "2": (10.16, 6.35, 0), "4": (10.16, 3.81, 0), "6": (10.16, 1.27, 0),
            "8": (10.16, -1.27, 0), "10": (10.16, -3.81, 0), "12": (10.16, -6.35, 0),
        },
        "Conn_01x02_Power": {"1": (5.08, 1.27, 0), "2": (5.08, -1.27, 0)},
        "C_Polarized": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "C": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "R": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "Jumper_0R": {"1": (-5.08, 0.0, 180), "2": (5.08, 0.0, 0)},
        "MountingHole": {},
        "PWR_FLAG": {"1": (0.0, 0.0, 0)},
    }

    SCH_POS: dict[str, tuple[float, float]] = {
        "A4": (63.5, 63.5), "J4": (104.14, 63.5), "A3": (152.4, 63.5), "J3": (193.04, 63.5),
        "A2": (241.3, 63.5), "J2": (281.94, 63.5), "A1": (330.2, 63.5), "J1": (370.84, 63.5),
        "J5": (40.64, 139.7), "C4": (76.2, 139.7), "C3": (101.6, 139.7), "C2": (127.0, 139.7), "C1": (152.4, 139.7),
        "C8": (190.5, 139.7), "C7": (215.9, 139.7), "C6": (241.3, 139.7), "C5": (266.7, 139.7), "C9": (292.1, 139.7), "R1": (330.2, 139.7),
        "J6": (63.5, 215.9),
        "JP1": (139.7, 190.5), "JP2": (139.7, 205.74), "JP3": (139.7, 220.98), "JP4": (139.7, 236.22),
        "JP5": (203.2, 190.5), "JP6": (203.2, 205.74), "JP7": (203.2, 220.98), "JP12": (203.2, 236.22),
        "JP8": (266.7, 190.5), "JP9": (266.7, 205.74), "JP10": (266.7, 220.98), "JP11": (266.7, 236.22), "JP13": (266.7, 251.46), "JP14": (203.2, 251.46),
        "H1": (330.2, 203.2), "H2": (355.6, 203.2), "H3": (330.2, 228.6), "H4": (355.6, 228.6),
    }

    lines: list[str] = [
        "(kicad_sch",
        "  (version 20260101)",
        '  (generator "eeschema")',
        '  (generator_version "10.0")',
        f'  (uuid "{root_uuid}")',
        '  (paper "A3")',
        "  (title_block",
        '    (title "CDPR Cube 4-Channel TMC2208 Driver Board (Single-Sided FR2 THT, 94.6x66mm)")',
        '    (date "2026-12-02")',
        '    (rev "1.0")',
        '    (company "CDPR Cube Project - Modular 8-Motor Architecture (Use 2x Boards: Bank A & Bank B)")',
        "  )",
        "  (lib_symbols",
        inner,
        "  )",
    ]

    for txt, tx, ty in [
        ("4x TMC2208 STEPPER DRIVERS & MOTOR HEADERS (1/8 MICROSTEPPING, MS1=MS2=GND)", 45.72, 33.02),
        ("12V VMOT POWER & BULK CAPS", 33.02, 119.38),
        ("3.3V VIO DECOUPLING & EN PULL-UP", 182.88, 119.38),
        ("2x6 IDC RIBBON BUS", 45.72, 190.5),
        ("SINGLE-SIDED B.Cu TOP-SIDE 22 AWG WIRE JUMPERS (3.3V LOGIC ONLY)", 124.46, 175.26),
        ("MOUNTING HOLES (M3)", 322.58, 187.96),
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
        lines.append(
            f'  (symbol (lib_id "parts:{sym}") (at {sx:.2f} {sy:.2f} 0) (unit 1)\n'
            f'    (in_bom {"no" if sym in ("MountingHole", "PWR_FLAG") else "yes"}) (on_board {"no" if sym == "PWR_FLAG" else "yes"}) (dnp no)\n'
            f'    (uuid "{su}")\n'
            f'    (property "Reference" "{ref}" (at {sx:.2f} {sy - 13.97 if sym == "TMC2208_StepStick" else sy - 5.08:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Value" "{c["val"]}" (at {sx:.2f} {sy + 13.97 if sym == "TMC2208_StepStick" else sy + 5.08:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "{c["fp"]}" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Datasheet" "" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f"{pin_uuids}\n"
            f'    (instances (project "cdpr_driver_4ch_1s" (path "/{root_uuid}" (reference "{ref}") (unit 1))))\n'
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

    for idx, pnet in enumerate(["+3V3_A4", "+3V3_A3", "+3V3_A2", "+3V3_A1"]):
        fx = 127.0 + idx * 25.4
        fy = 264.16
        fref = f"#FLG0{idx + 1}"
        lines.append(
            f'  (symbol (lib_id "parts:PWR_FLAG") (at {fx:.2f} {fy:.2f} 0) (unit 1)\n'
            f'    (in_bom no) (on_board no) (dnp no) (uuid "{uid("flg_" + pnet)}")\n'
            f'    (property "Reference" "{fref}" (at {fx:.2f} {fy + 3.81:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Value" "PWR_FLAG" (at {fx:.2f} {fy - 3.81:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "" (at {fx:.2f} {fy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (pin "1" (uuid "{uid("flg_p_" + pnet)}"))\n'
            f'    (instances (project "cdpr_driver_4ch_1s" (path "/{root_uuid}" (reference "{fref}") (unit 1))))\n'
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
    (KICAD_DIR / "cdpr_driver_4ch_1s.kicad_sch").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# PCB Routing (100% single-sided B.Cu, 0 vias, 0 crossings)
# ---------------------------------------------------------------------------
def build_tracks() -> list[tuple[str, float, list[tuple[float, float]]]]:
    tracks: list[tuple[str, float, list[tuple[float, float]]]] = []

    def tr(net: str, w: float, pts: list[tuple[float, float]]) -> None:
        tracks.append((net, w, pts))

    # 1. 16x Motor Coil tracks (1.20 mm, straight vertical A1..A4 -> J1..J4)
    for aref, jref, ch in [("A4", "J4", 4), ("A3", "J3", 3), ("A2", "J2", 2), ("A1", "J1", 1)]:
        for apin, jpin, suffix in [(14, 4, "2B"), (13, 3, "2A"), (12, 2, "1A"), (11, 1, "1B")]:
            tr(f"CH{ch}_{suffix}", 1.20, [pad_world(aref, str(apin)), pad_world(jref, str(jpin))])

    # 2. High-current 12V VMOT Bus (1.8 mm top trunk at y=1.8, drops to C1..C4+ & A1..A4.16)
    j5_1 = pad_world("J5", "1")  # (44.8, 5.5)
    tr("VMOT", 1.80, [j5_1, (j5_1[0], 1.8)])
    tr("VMOT", 1.80, [(6.45, 1.8), (72.65, 1.8)])

    # C4 drop: passes cleanly between H1(3.7,3.7, r=1.6 -> 5.3) and J4.4(8.39, pad left 7.515) at x=6.45 (0.90mm wide -> >0.55mm clearance both sides!)
    c4_p, a4_v = pad_world("C4", "1"), pad_world("A4", "16")
    tr("VMOT", 0.90, [(6.45, 1.8), (6.45, 9.5), (c4_p[0], 13.3), c4_p])
    tr("VMOT", 1.50, [c4_p, (c4_p[0], 23.1), a4_v])

    # C3 drop: straight vertical at x=24.65
    c3_p, a3_v = pad_world("C3", "1"), pad_world("A3", "16")
    tr("VMOT", 1.50, [(c3_p[0], 1.8), c3_p, (c3_p[0], 23.1), a3_v])

    # C2 drop: passes cleanly between J5.2(49.8, pad right 51.2) and J2.4(56.39, pad left 55.515) at x=53.35
    c2_p, a2_v = pad_world("C2", "1"), pad_world("A2", "16")
    tr("VMOT", 1.50, [(53.35, 1.8), (53.35, 13.0), (c2_p[0], 15.7), c2_p, (c2_p[0], 23.1), a2_v])

    # C1 drop: straight vertical at x=72.65
    c1_p, a1_v = pad_world("C1", "1"), pad_world("A1", "16")
    tr("VMOT", 1.50, [(c1_p[0], 1.8), c1_p, (c1_p[0], 23.1), a1_v])

    # 3. Star GND Backbone (2.0 mm horizontal driver bar at y=30.2 + center spine at x=48.4)
    j5_2 = pad_world("J5", "2")  # (49.8, 5.5)
    # Drop down at x=49.8 -> jog left at y=9.0 to x=48.4 (RIGHT of JP1=46.2 and LEFT of C2+=50.65!)
    # Check clearances: JP1 pad (46.2, r=0.925 -> 47.125) vs GND(48.4, w=1.4 -> 47.7..49.1): 0.575 mm clear!
    # C2+ pad (50.65, r=1.0 -> 49.65) vs GND(48.4, right 49.1): 0.55 mm clear!
    tr("GND", 1.40, [j5_2, (49.8, 8.6), (48.4, 10.0), (48.4, 30.2)])
    # Horizontal 2.0 mm GND bar through all 4 drivers at y=30.2
    a4_gm = pad_world("A4", "15")
    a1_gl = pad_world("A1", "9")
    tr("GND", 2.00, [(a4_gm[0], 30.2), (a1_gl[0], 30.2)])

    for aref, cbulk, cvio in [("A4", "C4", "C8"), ("A3", "C3", "C7"), ("A2", "C2", "C6"), ("A1", "C1", "C5")]:
        gm = pad_world(aref, "15")
        gl = pad_world(aref, "9")
        ms1 = pad_world(aref, "2")
        ms2 = pad_world(aref, "3")
        cbm = pad_world(cbulk, "2")
        cvm = pad_world(cvio, "2")
        tr("GND", 1.40, [cbm, (cbm[0], 23.0), gm, (gm[0], 30.2)])
        tr("GND", 0.80, [ms1, (ms1[0], 30.2)])
        tr("GND", 0.80, [ms2, (ms2[0], 30.2)])
        tr("GND", 1.00, [cvm, (gl[0], 21.8), gl, (gl[0], 30.2)])

    # Tie y=30.2 GND bar to bottom GND pour cleanly down the left edge (x=1.3 -> y=56.0 -> x=12.0)
    tr("GND", 1.00, [(a4_gm[0], 30.2), (1.3, 30.2), (1.3, 56.0), (12.0, 56.0)])
    # Connect C9.2 & J6.2 to bottom GND pour, and J6.12 (GND_J6R) via JP14 straight to A1.2 Star GND!
    j6_2, j6_12, c9_2 = pad_world("J6", "2"), pad_world("J6", "12"), pad_world("C9", "2")
    jp14_1, jp14_2 = pad_world("JP14", "1"), pad_world("JP14", "2")
    a1_ms1 = pad_world("A1", "2")
    tr("GND", 0.80, [j6_2, (38.0, j6_2[1]), (37.83, 60.04), c9_2, (31.5, 60.04)])
    tr("GND", 1.00, [a1_ms1, (a1_ms1[0], 45.42), jp14_1])
    tr("GND_J6R", 1.00, [j6_12, (74.0, j6_12[1]), (jp14_2[0], 57.37), jp14_2])

    # 4. 3.3V VIO Logic Power
    j6_1 = pad_world("J6", "1")
    c9_1 = pad_world("C9", "1")
    jp12_1, jp12_2 = pad_world("JP12", "1"), pad_world("JP12", "2")
    r1_1 = pad_world("R1", "1")
    jp1_1, jp1_2 = pad_world("JP1", "1"), pad_world("JP1", "2")
    tr("+3V3_J6", 0.60, [j6_1, (37.5, 57.33), (35.13, 54.96), c9_1, (33.5, 52.45), jp12_1])
    tr("+3V3_IN", 0.60, [jp12_2, (46.35, 43.63), r1_1, (46.2, 43.32), jp1_2])

    # Top VIO nets (above y=30.2 GND bar)
    jp2_1, jp2_2 = pad_world("JP2", "1"), pad_world("JP2", "2")
    jp3_1, jp3_2 = pad_world("JP3", "1"), pad_world("JP3", "2")
    jp4_1, jp4_2 = pad_world("JP4", "1"), pad_world("JP4", "2")

    # +3V3_A3: JP1.1(46.2, 25.12) -> UP at x=46.2 to y=11.4 -> JP3.1(46.24, 11.4) & LEFT to JP2.2(40.96, 11.4) -> C7.1 -> A3.10
    c7_1, a3_vio = pad_world("C7", "1"), pad_world("A3", "10")
    tr("+3V3_A3", 0.60, [jp1_1, (46.2, 11.4), jp3_1])
    tr("+3V3_A3", 0.60, [(46.2, 11.4), jp2_2, (41.4, 11.84), c7_1, (39.55, 16.71), (39.55, 22.85), a3_vio])

    # +3V3_A4: JP2.1(20.64, 11.4) -> C8.1(19.4, 14.86) -> hug left of C8.2 at x=17.55 -> A4.10(18.55, 23.85)
    c8_1, a4_vio = pad_world("C8", "1"), pad_world("A4", "10")
    tr("+3V3_A4", 0.60, [jp2_1, (19.4, 12.64), c8_1, (17.55, 16.71), (17.55, 22.85), a4_vio])

    # +3V3_A2: JP3.2(66.56, 11.4) -> JP4.1(69.44, 11.4) & C6.1(67.4, 14.86) -> hug left of C6.2 at x=65.55 -> A2.10(66.55, 23.85)
    c6_1, a2_vio = pad_world("C6", "1"), pad_world("A2", "10")
    tr("+3V3_A2", 0.60, [jp3_2, jp4_1])
    tr("+3V3_A2", 0.60, [jp3_2, (67.4, 12.24), c6_1, (65.55, 16.71), (65.55, 22.85), a2_vio])

    # +3V3_A1: JP4.2(89.76, 11.4) -> C5.1(89.4, 14.86) -> hug left of C5.2 at x=87.55 -> A1.10(88.55, 23.85)
    c5_1, a1_vio = pad_world("C5", "1"), pad_world("A1", "10")
    tr("+3V3_A1", 0.60, [jp4_2, (89.4, 11.76), c5_1, (87.55, 16.71), (87.55, 22.85), a1_vio])

    # 5. Shared active-low EN bus (y=40.2)
    a4_en, a3_en, a2_en, a1_en = [pad_world(r, "1") for r in ("A4", "A3", "A2", "A1")]
    jp5_1, jp5_2 = pad_world("JP5", "1"), pad_world("JP5", "2")
    jp6_1, jp6_2 = pad_world("JP6", "1"), pad_world("JP6", "2")
    jp7_1, jp7_2 = pad_world("JP7", "1"), pad_world("JP7", "2")
    jp11_1, jp11_2 = pad_world("JP11", "1"), pad_world("JP11", "2")
    r1_2 = pad_world("R1", "2")
    j6_11 = pad_world("J6", "11")

    tr("EN_A4", 0.50, [a4_en, (a4_en[0], 40.2), jp5_1])
    tr("EN_A3", 0.50, [jp5_2, (a3_en[0], 40.2), a3_en])
    tr("EN_A3", 0.50, [(a3_en[0], 40.2), jp6_1])
    tr("EN_BUS", 0.50, [jp6_2, (a2_en[0], 40.2), a2_en])
    tr("EN_BUS", 0.50, [(a2_en[0], 40.2), (56.28, 40.2), r1_2, (58.98, 43.4), jp11_1])
    tr("EN_BUS", 0.50, [(56.28, 40.2), jp7_1])
    tr("EN_A1", 0.50, [jp7_2, (a1_en[0], 40.2), a1_en])
    tr("EN_IN", 0.50, [j6_11, (60.0, 57.33), jp11_2])

    # 6. STEP & DIR signals (zero crossings!)
    j6_3, a4_s = pad_world("J6", "3"), pad_world("A4", "7")
    j6_5, a3_s = pad_world("J6", "5"), pad_world("A3", "7")
    tr("CH4_STEP", 0.50, [j6_3, (43.49, 55.6), (41.8, 53.9), (41.8, 50.6), (a4_s[0], 50.6), a4_s])
    tr("CH3_STEP", 0.50, [j6_5, (46.03, 56.0), (44.2, 54.17), (44.2, 48.2), (a3_s[0], 48.2), a3_s])

    # CH4_DIR_IN: J6.4(43.49, 59.87) -> y=62.1 -> LEFT to JP8.2(21.09, 55.58)
    j6_4 = pad_world("J6", "4")
    jp8_1, jp8_2 = pad_world("JP8", "1"), pad_world("JP8", "2")
    a4_d = pad_world("A4", "8")
    tr("CH4_DIR_IN", 0.50, [j6_4, (j6_4[0], 62.1), (jp8_2[0], 62.1), jp8_2])
    tr("CH4_DIR", 0.50, [jp8_1, a4_d])

    # CH3_DIR_IN -> JP9 -> CH3_DIR_MID -> JP13 -> CH3_DIR -> A3.8
    j6_6 = pad_world("J6", "6")
    jp9_1, jp9_2 = pad_world("JP9", "1"), pad_world("JP9", "2")
    jp13_1, jp13_2 = pad_world("JP13", "1"), pad_world("JP13", "2")
    a3_d = pad_world("A3", "8")
    tr("CH3_DIR_IN", 0.50, [j6_6, (j6_6[0], 64.22), jp9_2])
    tr("CH3_DIR_MID", 0.50, [jp9_1, (29.0, 45.8), jp13_1])
    tr("CH3_DIR", 0.50, [jp13_2, (a3_d[0], 45.21), a3_d])

    # CH2_STEP & CH1_STEP
    j6_7, a2_s = pad_world("J6", "7"), pad_world("A2", "7")
    tr("CH2_STEP", 0.50, [j6_7, (j6_7[0], 47.2), (a2_s[0], 47.2), a2_s])
    j6_9, a1_s = pad_world("J6", "9"), pad_world("A1", "7")
    tr("CH1_STEP", 0.50, [j6_9, (j6_9[0], 50.5), (a1_s[0], 50.5), a1_s])

    # CH2_DIR_IN: J6.8(48.57, 59.87) -> y=63.82 -> RIGHT to JP10.2(69.09, 63.82) -> JP10 hops over CH1_DIR(61.8) & CH1_STEP(50.5)!
    j6_8 = pad_world("J6", "8")
    jp10_1, jp10_2 = pad_world("JP10", "1"), pad_world("JP10", "2")
    a2_d = pad_world("A2", "8")
    tr("CH2_DIR_IN", 0.50, [j6_8, (j6_8[0], 63.82), jp10_2])
    tr("CH2_DIR", 0.50, [jp10_1, a2_d])

    # CH1_DIR: J6.10(51.11, 59.87) -> y=61.8 -> RIGHT cleanly under JP10 -> UP to A1.8(91.09, 36.55)
    j6_10, a1_d = pad_world("J6", "10"), pad_world("A1", "8")
    tr("CH1_DIR", 0.50, [j6_10, (j6_10[0], 61.8), (84.8, 61.8), (a1_d[0], 55.51), a1_d])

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

    ref_pcb = (REF_DIR / "cdpr_driver_compact_1s.kicad_pcb").read_text(encoding="utf-8")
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
        ("CDPR 4CH TMC2208 v1.0", 18.0, 64.6, 0.95, 0),
        ("LOGIC 2x6", 78.0, 64.6, 0.95, 0),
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

    # Bottom GND pour zone (B.Cu, island_removal_mode 0 = ALWAYS remove isolated islands!)
    m, cm = 0.8, 3.5
    zpts = [(cm, m), (w - cm, m), (w - m, cm), (w - m, h - cm), (w - cm, h - m), (cm, h - m), (m, h - cm), (m, cm)]
    pts_str = " ".join(f"(xy {x:.2f} {y:.2f})" for x, y in zpts)
    lines.append(
        f'  (zone (net {net_id["GND"]}) (net_name "GND") (layer "B.Cu") (uuid "{uid("zone_gnd")}")\n'
        f'    (hatch edge 0.5)\n'
        f'    (connect_pads (clearance 0.5))\n'
        f'    (min_thickness 0.4)\n'
        f'    (filled_areas_thickness no)\n'
        f'    (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 0))\n'
        f'    (polygon (pts {pts_str}))\n'
        f'  )'
    )

    lines.append(")")
    (KICAD_DIR / "cdpr_driver_4ch_1s.kicad_pcb").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    setup_project_files()
    build_netlist_and_placement()
    write_schematic()
    write_pcb()
    print(f"Wrote KiCad 10.0 project to {KICAD_DIR}")


if __name__ == "__main__":
    main()
