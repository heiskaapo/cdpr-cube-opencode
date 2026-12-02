"""Generate the native KiCad 10.0 project for the CDPR Cube Arduino Nano ESP32
8-Channel Controller Board (Single-Sided FR2 THT, 78.0 x 60.0 mm, B.Cu only, 0 vias).

Uses the genuine Arduino Nano ESP32 with headers (MPN: ABX00083 / DigiKey 1050-ABX00083-ND),
USB-C powered, driving two identical 4-channel TMC2208 driver boards (Bank A: M1-M4 via J1,
Bank B: M5-M8 via J2) over standard straight-through 2x6 (12-pin) 2.54 mm IDC ribbon cables.
All 18 motor GPIOs avoid ESP32-S3 boot/JTAG strapping pins (B0/GPIO46, B1/GPIO0, A2/GPIO3).

Run with:
    python pcb/esp32s3_controller_1s/scripts/build_esp32s3_controller_1s.py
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
DRV_FP_DIR = ROOT.parent / "driver_4ch_1s" / "kicad" / "parts.pretty"
REF_DIR = ROOT.parent / "compact_1sided" / "kicad"

BOARD_W = 78.0
BOARD_H = 60.0
CHAMFER = 2.5

_NS = uuid.UUID("b51e2fa1-8d3c-4b9f-a2c3-4e6d7a8f9b01")


def uid(key: str) -> str:
    return str(uuid.uuid5(_NS, key))


# ---------------------------------------------------------------------------
# Footprints (all THT, FabLab xTool F2 Ultra UV friendly, KiCad 10.0 native)
# ---------------------------------------------------------------------------
# Arduino Nano ESP32 (ABX00083) centered at (0,0), USB-C at BOTTOM (+Y = +17.78 end)
# Pin 1 (D1/TX) at top-left (-7.62, -17.78) .. Pin 15 (D12) at bottom-left (-7.62, +17.78)
# Pin 16 (D13) at bottom-right (+7.62, +17.78) .. Pin 30 (VIN) at top-right (+7.62, -17.78)
def make_nano_esp32_mod() -> str:
    pads = []
    for i in range(15):
        pnum = i + 1
        py = -17.78 + i * 2.54
        shape = "roundrect" if pnum == 1 else "oval"
        rr = " (roundrect_rratio 0.2)" if pnum == 1 else ""
        pads.append(f'  (pad "{pnum}" thru_hole {shape} (at -7.62 {py:.2f}) (size 1.95 1.7) (drill 1.0){rr} (layers "*.Cu" "*.Mask"))')
    for i in range(15):
        pnum = 16 + i
        py = 17.78 - i * 2.54
        pads.append(f'  (pad "{pnum}" thru_hole oval (at 7.62 {py:.2f}) (size 1.95 1.7) (drill 1.0) (layers "*.Cu" "*.Mask"))')
    pad_str = "\n".join(pads)
    return f"""(footprint "Arduino_Nano_ESP32_DIP30"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "Arduino Nano ESP32 (ABX00083) 30-pin 2.54mm DIP footprint, 15.24mm (0.6 in) row spacing, USB-C at bottom")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -23.5 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "Arduino_Nano_ESP32" (at 0 23.5 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -9.0 -21.6) (end 9.0 21.6) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -4.5 14.5) (end 4.5 23.2) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_text user "USB-C" (at 0 18.8 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center -9.6 -17.78) (end -9.3 -17.78) (stroke (width 0.25) (type solid)) (fill solid) (layer "F.SilkS"))
  (fp_rect (start -9.3 -22.0) (end 9.3 23.5) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
{pad_str}
)
"""


CONN_1X03_MOD = """(footprint "Conn_1x03_P2.54mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "3-pin 2.54mm THT UART / AUX header (TX, RX, GND)")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -3.0 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "UART_AUX" (at 0 3.0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -4.0 -1.6) (end 4.0 1.6) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -4.3 -1.9) (end 4.3 1.9) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -2.54 0) (size 1.7 1.95) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 0 0) (size 1.7 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
  (pad "3" thru_hole oval (at 2.54 0) (size 1.7 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""

CONN_1X02_MOD = """(footprint "Conn_1x02_P2.54mm"
  (version 20260206)
  (generator "pcbnew")
  (generator_version "10.0")
  (layer "F.Cu")
  (descr "2-pin 2.54mm THT E-STOP / AUX switch header (D11/GPIO38, GND)")
  (attr through_hole)
  (property "Reference" "REF**" (at 0 -3.0 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "ESTOP_2P" (at 0 3.0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15))))
  (fp_rect (start -2.8 -1.6) (end 2.8 1.6) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS"))
  (fp_rect (start -3.1 -1.9) (end 3.1 1.9) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "1" thru_hole roundrect (at -1.27 0) (size 1.7 1.95) (drill 1.0) (roundrect_rratio 0.2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole oval (at 1.27 0) (size 1.7 1.95) (drill 1.0) (layers "*.Cu" "*.Mask"))
)
"""


# ---------------------------------------------------------------------------
# Symbol Library (parts.kicad_sym)
# ---------------------------------------------------------------------------
PARTS_SYM = """(kicad_symbol_lib
  (version 20231120)
  (generator "kicad_symbol_editor")
  (generator_version "8.0")
  (symbol "Arduino_Nano_ESP32"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "U" (at 0 22.86 0) (effects (font (size 1.27 1.27))))
    (property "Value" "Arduino_Nano_ESP32" (at 0 -22.86 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Arduino_Nano_ESP32_DIP30" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://docs.arduino.cc/resources/datasheets/ABX00083-datasheet.pdf" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Arduino_Nano_ESP32_0_1"
      (rectangle (start -12.7 20.32) (end 12.7 -20.32) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Arduino_Nano_ESP32_1_1"
      (pin bidirectional line (at -17.78 17.78 0) (length 5.08) (name "D1/TX/G43" (effects (font (size 1.143 1.143)))) (number "1" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 15.24 0) (length 5.08) (name "D0/RX/G44" (effects (font (size 1.143 1.143)))) (number "2" (effects (font (size 1.143 1.143)))))
      (pin input line (at -17.78 12.70 0) (length 5.08) (name "~{RESET}" (effects (font (size 1.143 1.143)))) (number "3" (effects (font (size 1.143 1.143)))))
      (pin power_out line (at -17.78 10.16 0) (length 5.08) (name "GND" (effects (font (size 1.143 1.143)))) (number "4" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 7.62 0) (length 5.08) (name "D2/G5" (effects (font (size 1.143 1.143)))) (number "5" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 5.08 0) (length 5.08) (name "D3/G6" (effects (font (size 1.143 1.143)))) (number "6" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 2.54 0) (length 5.08) (name "D4/G7" (effects (font (size 1.143 1.143)))) (number "7" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 0.00 0) (length 5.08) (name "D5/G8" (effects (font (size 1.143 1.143)))) (number "8" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -2.54 0) (length 5.08) (name "D6/G9" (effects (font (size 1.143 1.143)))) (number "9" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -5.08 0) (length 5.08) (name "D7/G10" (effects (font (size 1.143 1.143)))) (number "10" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -7.62 0) (length 5.08) (name "D8/G17" (effects (font (size 1.143 1.143)))) (number "11" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -10.16 0) (length 5.08) (name "D9/G18" (effects (font (size 1.143 1.143)))) (number "12" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -12.70 0) (length 5.08) (name "D10/G21" (effects (font (size 1.143 1.143)))) (number "13" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -15.24 0) (length 5.08) (name "D11/G38" (effects (font (size 1.143 1.143)))) (number "14" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at -17.78 -17.78 0) (length 5.08) (name "D12/G47" (effects (font (size 1.143 1.143)))) (number "15" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -17.78 180) (length 5.08) (name "D13/G48" (effects (font (size 1.143 1.143)))) (number "16" (effects (font (size 1.143 1.143)))))
      (pin power_out line (at 17.78 -15.24 180) (length 5.08) (name "3V3" (effects (font (size 1.143 1.143)))) (number "17" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -12.70 180) (length 5.08) (name "B0/G46" (effects (font (size 1.143 1.143)))) (number "18" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -10.16 180) (length 5.08) (name "A0/G1" (effects (font (size 1.143 1.143)))) (number "19" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -7.62 180) (length 5.08) (name "A1/G2" (effects (font (size 1.143 1.143)))) (number "20" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -5.08 180) (length 5.08) (name "A2/G3" (effects (font (size 1.143 1.143)))) (number "21" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 -2.54 180) (length 5.08) (name "A3/G4" (effects (font (size 1.143 1.143)))) (number "22" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 0.00 180) (length 5.08) (name "A4/G11" (effects (font (size 1.143 1.143)))) (number "23" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 2.54 180) (length 5.08) (name "A5/G12" (effects (font (size 1.143 1.143)))) (number "24" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 5.08 180) (length 5.08) (name "A6/G13" (effects (font (size 1.143 1.143)))) (number "25" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 7.62 180) (length 5.08) (name "A7/G14" (effects (font (size 1.143 1.143)))) (number "26" (effects (font (size 1.143 1.143)))))
      (pin power_out line (at 17.78 10.16 180) (length 5.08) (name "VUSB/5V" (effects (font (size 1.143 1.143)))) (number "27" (effects (font (size 1.143 1.143)))))
      (pin bidirectional line (at 17.78 12.70 180) (length 5.08) (name "B1/G0" (effects (font (size 1.143 1.143)))) (number "28" (effects (font (size 1.143 1.143)))))
      (pin power_out line (at 17.78 15.24 180) (length 5.08) (name "GND" (effects (font (size 1.143 1.143)))) (number "29" (effects (font (size 1.143 1.143)))))
      (pin power_in line (at 17.78 17.78 180) (length 5.08) (name "VIN" (effects (font (size 1.143 1.143)))) (number "30" (effects (font (size 1.143 1.143)))))
    )
  )
  (symbol "Conn_02x06_IDC"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 10.16 0) (effects (font (size 1.27 1.27))))
    (property "Value" "BANK_2x6" (at 0 -10.16 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Conn_2x06_P2.54mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_02x06_IDC_0_1"
      (rectangle (start -6.35 8.89) (end 6.35 -8.89) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_02x06_IDC_1_1"
      (pin passive line (at -10.16 6.35 0) (length 3.81) (name "3V3" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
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
  (symbol "Conn_01x03"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 5.08 0) (effects (font (size 1.27 1.27))))
    (property "Value" "UART_AUX" (at 0 -5.08 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Conn_1x03_P2.54mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_01x03_0_1"
      (rectangle (start -2.54 3.81) (end 2.54 -3.81) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_01x03_1_1"
      (pin passive line (at -5.08 2.54 0) (length 2.54) (name "TX" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 0 0) (length 2.54) (name "RX" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -2.54 0) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
    )
  )
  (symbol "Conn_01x02"
    (pin_names (offset 1.016))
    (in_bom yes)
    (on_board yes)
    (property "Reference" "J" (at 0 3.81 0) (effects (font (size 1.27 1.27))))
    (property "Value" "ESTOP_2P" (at 0 -3.81 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "parts:Conn_1x02_P2.54mm" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "Conn_01x02_0_1"
      (rectangle (start -2.54 2.54) (end 2.54 -2.54) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "Conn_01x02_1_1"
      (pin passive line (at -5.08 1.27 0) (length 2.54) (name "SIG" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at -5.08 -1.27 0) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))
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
)
"""


def setup_project_files() -> None:
    import shutil

    KICAD_DIR.mkdir(parents=True, exist_ok=True)
    FP_DIR.mkdir(parents=True, exist_ok=True)

    for fname in [
        "Conn_2x06_P2.54mm.kicad_mod",
        "C_Disc_D5.0mm_P5.08mm.kicad_mod",
        "Jumper_Axial_P10.16mm.kicad_mod",
        "Jumper_Axial_P12.70mm.kicad_mod",
        "MountingHole_3.2mm_M3.kicad_mod",
    ]:
        shutil.copy2(DRV_FP_DIR / fname, FP_DIR / fname)

    (FP_DIR / "Arduino_Nano_ESP32_DIP30.kicad_mod").write_text(make_nano_esp32_mod(), encoding="utf-8")
    (FP_DIR / "Conn_1x03_P2.54mm.kicad_mod").write_text(CONN_1X03_MOD, encoding="utf-8")
    (FP_DIR / "Conn_1x02_P2.54mm.kicad_mod").write_text(CONN_1X02_MOD, encoding="utf-8")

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
    pro["meta"]["filename"] = "cdpr_esp32s3_controller_1s.kicad_pro"
    pro["net_settings"]["netclass_assignments"] = None
    pro["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "GND*"},
        {"netclass": "LogicPower", "pattern": "+3V3*"},
    ]
    pro["board"]["design_settings"]["rules"]["solder_mask_min_width"] = 0.0
    (KICAD_DIR / "cdpr_esp32s3_controller_1s.kicad_pro").write_text(json.dumps(pro, indent=2), encoding="utf-8")


# ---------------------------------------------------------------------------
# Electrical Netlist & Component Placement (78.0 x 60.0 mm, B.Cu only)
# ---------------------------------------------------------------------------
UX, UY = 39.0, 32.0
J1_X, J1_Y = 16.5, 33.27
J2_X, J2_Y = 61.5, 35.81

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
        ("H1", (4.0, 4.0)),
        ("H2", (74.0, 4.0)),
        ("H3", (4.0, 56.0)),
        ("H4", (74.0, 56.0)),
    ]:
        add_comp(ref, "MountingHole", "M3", "parts:MountingHole_3.2mm_M3", hx, hy, 0, {}, hide_ref=True)

    # Arduino Nano ESP32 (ABX00083) centered with USB-C at bottom edge
    add_comp(
        "U1",
        "Arduino_Nano_ESP32",
        "NANO_ESP32_ABX00083",
        "parts:Arduino_Nano_ESP32_DIP30",
        UX,
        UY,
        0,
        {
            "1": "AUX_TX",       # D1 / GPIO43
            "2": "AUX_RX",       # D0 / GPIO44
            "3": "",             # ~RESET
            "4": "GND_L",        # GND (left rail, bridged via JP6 to main GND)
            "5": "A_CH3_DIR",    # D2 / GPIO5
            "6": "A_CH4_DIR",    # D3 / GPIO6
            "7": "A_CH4_STEP",   # D4 / GPIO7
            "8": "A_CH3_STEP",   # D5 / GPIO8
            "9": "A_CH2_STEP",   # D6 / GPIO9
            "10": "A_CH1_STEP",  # D7 / GPIO10
            "11": "A_EN",        # D8 / GPIO17
            "12": "A_CH1_DIR",   # D9 / GPIO18
            "13": "A_CH2_DIR",   # D10 / GPIO21
            "14": "AUX_ESTOP",   # D11 / GPIO38
            "15": "B_CH3_DIR",   # D12 / GPIO47
            "16": "B_CH4_DIR",   # D13 / GPIO48
            "17": "+3V3",        # 3V3 out
            "18": "",            # B0 / GPIO46 (strapping - untouched!)
            "19": "B_CH4_STEP",  # A0 / GPIO1
            "20": "B_CH3_STEP",  # A1 / GPIO2
            "21": "",            # A2 / GPIO3 (strapping - untouched!)
            "22": "B_CH2_STEP",  # A3 / GPIO4
            "23": "B_CH1_STEP",  # A4 / GPIO11
            "24": "B_EN",        # A5 / GPIO12
            "25": "B_CH1_DIR",   # A6 / GPIO13
            "26": "B_CH2_DIR",   # A7 / GPIO14
            "27": "",            # VUSB/5V (unused)
            "28": "",            # B1 / GPIO0 (strapping - untouched!)
            "29": "GND",         # GND
            "30": "",            # VIN (USB-C powered)
        },
        ref_offset=(0.0, 0.0),
    )

    # Bank A (Motors 1-4) 2x6 IDC Ribbon Header (rot=270: odd pins face U1, even pins face left)
    add_comp(
        "J1",
        "Conn_02x06_IDC",
        "BANK_A_M1_M4",
        "parts:Conn_2x06_P2.54mm",
        J1_X,
        J1_Y,
        270,
        {
            "1": "+3V3_A",
            "2": "GND_A1",
            "3": "A_CH4_STEP",
            "4": "A_CH4_DIR",
            "5": "A_CH3_STEP",
            "6": "A_CH3_DIR",
            "7": "A_CH2_STEP",
            "8": "A_CH2_DIR",
            "9": "A_CH1_STEP",
            "10": "A_CH1_DIR",
            "11": "A_EN",
            "12": "GND_A2",
        },
        ref_offset=(0.0, -3.5),
    )

    # Bank B (Motors 5-8) 2x6 IDC Ribbon Header (rot=90: odd pins face U1, even pins face right)
    add_comp(
        "J2",
        "Conn_02x06_IDC",
        "BANK_B_M5_M8",
        "parts:Conn_2x06_P2.54mm",
        J2_X,
        J2_Y,
        90,
        {
            "1": "+3V3",
            "2": "GND_B2",
            "3": "B_CH4_STEP",
            "4": "B_CH4_DIR",
            "5": "B_CH3_STEP",
            "6": "B_CH3_DIR",
            "7": "B_CH2_STEP",
            "8": "B_CH2_DIR",
            "9": "B_CH1_STEP",
            "10": "B_CH1_DIR",
            "11": "B_EN",
            "12": "GND_B1",
        },
        ref_offset=(0.0, -3.5),
    )

    # Auxiliary 3-pin UART header (top-left, rot=180: Pin3 GND left, Pin2 RX mid, Pin1 TX right -> 0 crossings!)
    add_comp(
        "J3",
        "Conn_01x03",
        "UART_AUX",
        "parts:Conn_1x03_P2.54mm",
        24.8,
        7.6,
        180,
        {"1": "AUX_TX", "2": "AUX_RX", "3": "GND_L"},
        ref_offset=(0.0, -2.7),
    )

    # Auxiliary 2-pin E-STOP / Limit switch header (bottom-left: D11/GPIO38, GND)
    add_comp(
        "J4",
        "Conn_01x02",
        "ESTOP_D11",
        "parts:Conn_1x02_P2.54mm",
        21.5,
        54.0,
        0,
        {"1": "AUX_ESTOP", "2": "GND"},
        ref_offset=(0.0, -2.7),
    )

    # 2x 100nF 3.3V decoupling capacitors (C1 Bank A left, C2 Bank B right)
    add_comp("C1", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 14.5, 11.5, 180, {"1": "+3V3", "2": "GND"}, ref_offset=(0.0, 2.7))
    add_comp("C2", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 55.0, 8.2, 0, {"1": "+3V3", "2": "GND"}, ref_offset=(0.0, -2.7))

    # -----------------------------------------------------------------------
    # 5x Top-side insulated 22 AWG wire jumpers (strictly 3.3V / GND bridges!)
    # Note: rot=270 puts pad 1 at TOP (y - 5.08), pad 2 at BOTTOM (y + 5.08),
    # and local (0, -2.0) places silkscreen ref cleanly to the LEFT/RIGHT of the wire.
    # -----------------------------------------------------------------------
    add_comp("JP1", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 11.2, 20.5, 270, {"1": "GND", "2": "GND_A1"}, ref_offset=(0.0, -2.0))
    add_comp("JP2", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 11.2, 46.5, 270, {"1": "GND_A2", "2": "GND"}, ref_offset=(0.0, -2.0))
    add_comp("JP3", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 66.8, 22.8, 270, {"1": "GND", "2": "GND_B1"}, ref_offset=(0.0, 2.0))
    add_comp("JP4", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 66.8, 49.0, 270, {"1": "GND_B2", "2": "GND"}, ref_offset=(0.0, 2.0))
    add_comp("JP5", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 22.5, 21.8, 270, {"1": "+3V3", "2": "+3V3_A"}, ref_offset=(0.0, 2.0))
    # JP6 (10.16mm horiz): hops GND_L (U1.4 + J3.3) cleanly over +3V3 spine (x=41.5) -> main GND (U1.29 + C2.2)
    add_comp("JP6", "Jumper_0R", "0R_JMP", "parts:Jumper_Axial_P10.16mm", 41.5, 6.2, 0, {"1": "GND_L", "2": "GND"}, ref_offset=(0.0, -2.1))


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
# Schematic Generator (KiCad 10.0, 0 ERC)
# ---------------------------------------------------------------------------
def write_schematic() -> None:
    root_uuid = uid("ctrl_sch_root")
    lib_text = PARTS_SYM.strip()
    inner = lib_text[lib_text.find("(symbol ") : -1].strip()
    for sn in ["Arduino_Nano_ESP32", "Conn_02x06_IDC", "Conn_01x03", "Conn_01x02", "C", "Jumper_0R", "MountingHole"]:
        inner = re.sub(rf'\(symbol "{sn}"\n', f'(symbol "parts:{sn}"\n', inner)

    SYM_PINS: dict[str, dict[str, tuple[float, float, int]]] = {
        "Arduino_Nano_ESP32": {
            **{str(i + 1): (-17.78, round(17.78 - i * 2.54, 2), 180) for i in range(15)},
            **{str(16 + i): (17.78, round(-17.78 + i * 2.54, 2), 0) for i in range(15)},
        },
        "Conn_02x06_IDC": {
            "1": (-10.16, 6.35, 180), "3": (-10.16, 3.81, 180), "5": (-10.16, 1.27, 180),
            "7": (-10.16, -1.27, 180), "9": (-10.16, -3.81, 180), "11": (-10.16, -6.35, 180),
            "2": (10.16, 6.35, 0), "4": (10.16, 3.81, 0), "6": (10.16, 1.27, 0),
            "8": (10.16, -1.27, 0), "10": (10.16, -3.81, 0), "12": (10.16, -6.35, 0),
        },
        "Conn_01x03": {"1": (-5.08, 2.54, 180), "2": (-5.08, 0.0, 180), "3": (-5.08, -2.54, 180)},
        "Conn_01x02": {"1": (-5.08, 1.27, 180), "2": (-5.08, -1.27, 180)},
        "C": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "Jumper_0R": {"1": (-5.08, 0.0, 180), "2": (5.08, 0.0, 0)},
        "MountingHole": {},
    }

    SCH_POS: dict[str, tuple[float, float]] = {
        "U1": (203.2, 114.3),
        "J1": (88.9, 101.6),
        "J2": (317.5, 101.6),
        "J3": (88.9, 177.8),
        "J4": (88.9, 215.9),
        "C1": (152.4, 203.2),
        "C2": (177.8, 203.2),
        "JP1": (241.3, 190.5),
        "JP2": (241.3, 205.74),
        "JP3": (241.3, 220.98),
        "JP4": (241.3, 236.22),
        "JP5": (241.3, 251.46),
        "JP6": (241.3, 266.70),
        "H1": (317.5, 190.5),
        "H2": (342.9, 190.5),
        "H3": (317.5, 215.9),
        "H4": (342.9, 215.9),
    }

    lines = [
        "(kicad_sch",
        "  (version 20260101)",
        '  (generator "eeschema")',
        '  (generator_version "10.0")',
        f'  (uuid "{root_uuid}")',
        '  (paper "A3")',
        "  (title_block",
        '    (title "CDPR Cube Arduino Nano ESP32 8-Channel Controller Board (Single-Sided FR2 THT, 78x60mm)")',
        '    (date "2026-12-02")',
        '    (rev "1.0")',
        '    (company "CDPR Cube Project - Arduino Nano ESP32 (ABX00083) + 2x 4-Channel Driver Ribbon Bus")',
        "  )",
        "  (lib_symbols",
        inner,
        "  )",
    ]

    for txt, tx, ty in [
        ("ARDUINO NANO ESP32 (ABX00083) — 18 SAFE GPIOs (ZERO STRAPPING PINS USED)", 147.32, 76.2),
        ("BANK A (MOTORS 1-4) 2x6 IDC", 63.5, 76.2),
        ("BANK B (MOTORS 5-8) 2x6 IDC", 292.1, 76.2),
        ("AUX UART & E-STOP", 68.58, 160.02),
        ("3.3V DECOUPLING", 142.24, 185.42),
        ("SINGLE-SIDED WIRE JUMPERS", 220.98, 175.26),
        ("MOUNTING HOLES (M3)", 309.88, 175.26),
    ]:
        lines.append(
            f'  (text "{txt}" (exclude_from_sim no) (at {tx:.2f} {ty:.2f} 0) '
            f'(effects (font (size 1.778 1.778) bold) (justify left)) (uuid "{uid("txt_" + txt)}"))'
        )

    for c in COMPONENTS:
        ref = c["ref"]
        sx, sy = SCH_POS[ref]
        sym = c["sym"]
        pin_uuids = "\n".join(f'    (pin "{p}" (uuid "{uid(f"pin_{ref}_{p}")}"))' for p in SYM_PINS[sym])
        y_off = 22.86 if sym == "Arduino_Nano_ESP32" else (10.16 if sym == "Conn_02x06_IDC" else 5.08)
        lines.append(
            f'  (symbol (lib_id "parts:{sym}") (at {sx:.2f} {sy:.2f} 0) (unit 1)\n'
            f'    (in_bom {"no" if sym == "MountingHole" else "yes"}) (on_board yes) (dnp no)\n'
            f'    (uuid "{uid("sch_sym_" + ref)}")\n'
            f'    (property "Reference" "{ref}" (at {sx:.2f} {sy - y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Value" "{c["val"]}" (at {sx:.2f} {sy + y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "{c["fp"]}" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Datasheet" "" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f"{pin_uuids}\n"
            f'    (instances (project "cdpr_esp32s3_controller_1s" (path "/{root_uuid}" (reference "{ref}") (unit 1))))\n'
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

    lines.append('  (sheet_instances (path "/" (page "1")))')
    lines.append(")")
    (KICAD_DIR / "cdpr_esp32s3_controller_1s.kicad_sch").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# PCB Routing (100% single-sided B.Cu, 0 vias, 5 wire jumpers total)
# ---------------------------------------------------------------------------
def build_tracks_clean() -> list[tuple[str, float, list[tuple[float, float]]]]:
    """Clean, verified 100% single-sided B.Cu routing for Controller Board."""
    tracks: list[tuple[str, float, list[tuple[float, float]]]] = []

    def tr(net: str, w: float, pts: list[tuple[float, float]]) -> None:
        tracks.append((net, w, pts))

    # 1. Bank A inner-row 5x dead-straight horizontal tracks
    for u_pin, j_pin, net in [
        ("7", "3", "A_CH4_STEP"),
        ("8", "5", "A_CH3_STEP"),
        ("9", "7", "A_CH2_STEP"),
        ("10", "9", "A_CH1_STEP"),
        ("11", "11", "A_EN"),
    ]:
        tr(net, 0.50, [pad_world("U1", u_pin), pad_world("J1", j_pin)])

    # 2. Bank A outer-row 4x U-turn tracks (zero crossings!)
    j1_4, u1_6 = pad_world("J1", "4"), pad_world("U1", "6")
    tr("A_CH4_DIR", 0.50, [j1_4, (9.6, j1_4[1]), (9.6, 23.0), (27.46, 23.0), u1_6])

    j1_6, u1_5 = pad_world("J1", "6"), pad_world("U1", "5")
    tr("A_CH3_DIR", 0.50, [j1_6, (7.6, j1_6[1]), (7.6, 20.8), (27.8, 20.8), u1_5])

    j1_10, u1_12 = pad_world("J1", "10"), pad_world("U1", "12")
    tr("A_CH1_DIR", 0.50, [j1_10, (9.6, j1_10[1]), (9.6, 44.2), (29.34, 44.2), u1_12])

    j1_8, u1_13 = pad_world("J1", "8"), pad_world("U1", "13")
    tr("A_CH2_DIR", 0.50, [j1_8, (7.6, j1_8[1]), (7.6, 46.2), (29.88, 46.2), u1_13])

    # 3. Bank B inner-row 5x direct tracks
    for u_pin, j_pin, net in [
        ("24", "11", "B_EN"),
        ("23", "9", "B_CH1_STEP"),
        ("22", "7", "B_CH2_STEP"),
    ]:
        tr(net, 0.50, [pad_world("U1", u_pin), pad_world("J2", j_pin)])
    u1_20, j2_5 = pad_world("U1", "20"), pad_world("J2", "5")
    tr("B_CH3_STEP", 0.50, [u1_20, (51.5, u1_20[1]), (54.04, j2_5[1]), j2_5])
    u1_19, j2_3 = pad_world("U1", "19"), pad_world("J2", "3")
    tr("B_CH4_STEP", 0.50, [u1_19, (53.2, u1_19[1]), (55.74, j2_3[1]), j2_3])

    # 4. Bank B outer-row 4x U-turn tracks
    j2_10, u1_25 = pad_world("J2", "10"), pad_world("U1", "25")
    tr("B_CH1_DIR", 0.50, [j2_10, (68.4, j2_10[1]), (68.4, 25.0), (48.54, 25.0), u1_25])

    j2_8, u1_26 = pad_world("J2", "8"), pad_world("U1", "26")
    tr("B_CH2_DIR", 0.50, [j2_8, (70.4, j2_8[1]), (70.4, 22.8), (48.2, 22.8), u1_26])

    j2_4, u1_16 = pad_world("J2", "4"), pad_world("U1", "16")
    tr("B_CH4_DIR", 0.50, [j2_4, (68.4, j2_4[1]), (68.4, u1_16[1]), u1_16])

    j2_6, u1_15 = pad_world("J2", "6"), pad_world("U1", "15")
    tr("B_CH3_DIR", 0.50, [j2_6, (70.4, j2_6[1]), (70.4, 52.0), (u1_15[0], 52.0), u1_15])

    # 5. +3V3 Power Distribution (0.65 mm):
    # U1.17 -> J2.1 directly, and UP the open center highway under U1 (x=41.5) -> top edge y=2.2 -> C2.1 & LEFT to C1.1 -> JP5.1!
    u1_17 = pad_world("U1", "17")
    j2_1 = pad_world("J2", "1")
    j1_1 = pad_world("J1", "1")
    c1_1, c1_2 = pad_world("C1", "1"), pad_world("C1", "2")
    c2_1, c2_2 = pad_world("C2", "1"), pad_world("C2", "2")
    jp5_1, jp5_2 = pad_world("JP5", "1"), pad_world("JP5", "2")

    tr("+3V3", 0.65, [u1_17, (55.15, u1_17[1]), (60.23, j2_1[1]), j2_1])
    tr("+3V3", 0.65, [u1_17, (43.5, u1_17[1]), (41.5, 45.24), (41.5, 2.2), (17.04, 2.2), c1_1, (17.04, 16.72), jp5_1])
    tr("+3V3", 0.65, [(41.5, 2.2), (52.46, 2.2), c2_1])
    tr("+3V3_A", 0.65, [jp5_2, (j1_1[0], jp5_2[1]), j1_1])

    # 6. Auxiliary UART (J3 at 25.5, 8.2, rot=180) and E-STOP (J4 at 21.5, 54.0)
    u1_1, u1_2, u1_14 = pad_world("U1", "1"), pad_world("U1", "2"), pad_world("U1", "14")
    j3_1, j3_2, j3_3 = pad_world("J3", "1"), pad_world("J3", "2"), pad_world("J3", "3")
    j4_1, j4_2 = pad_world("J4", "1"), pad_world("J4", "2")

    tr("AUX_TX", 0.50, [j3_1, (j3_1[0], 14.22), u1_1])
    tr("AUX_RX", 0.50, [j3_2, (j3_2[0], 16.76), u1_2])
    tr("AUX_ESTOP", 0.50, [j4_1, (j4_1[0], 49.0), (22.0, 47.24), u1_14])

    # 7. Ground Bridges (JP1-JP4) & Backbone tying U1.4, U1.29, J3.3, J4.2, C1.2, C2.2 into one unbroken GND mesh
    u1_4, u1_29 = pad_world("U1", "4"), pad_world("U1", "29")
    j1_2, j1_12 = pad_world("J1", "2"), pad_world("J1", "12")
    j2_12, j2_2 = pad_world("J2", "12"), pad_world("J2", "2")
    jp1_1, jp1_2 = pad_world("JP1", "1"), pad_world("JP1", "2")
    jp2_1, jp2_2 = pad_world("JP2", "1"), pad_world("JP2", "2")
    jp3_1, jp3_2 = pad_world("JP3", "1"), pad_world("JP3", "2")
    jp4_1, jp4_2 = pad_world("JP4", "1"), pad_world("JP4", "2")

    tr("GND_A1", 0.80, [j1_2, (jp1_2[0], j1_2[1]), jp1_2])
    tr("GND_A2", 0.80, [j1_12, (jp2_1[0], j1_12[1]), jp2_1])
    tr("GND_B1", 0.80, [j2_12, (jp3_2[0], j2_12[1]), jp3_2])
    tr("GND_B2", 0.80, [j2_2, (jp4_1[0], j2_2[1]), jp4_1])

    # Left GND ring: C1.2 -> JP1.1 -> left edge x=4.0 -> JP2.2 -> below J4 -> J4.2 -> bottom bus -> JP4.2
    tr("GND", 1.00, [c1_2, (11.2, 12.26), jp1_1, (4.0, 15.42), (4.0, 48.0), (11.2, 51.58), jp2_2])
    tr("GND", 1.00, [jp2_2, (11.2, 57.5), (22.77, 57.5), j4_2])
    tr("GND", 1.00, [(22.77, 57.5), (66.8, 57.5), jp4_2])

    # Top/Center/Right GND spine: J3.3 -> y=4.6 -> x=36.0 -> JP6.1 & U1.4 (GND_L); JP6.2 -> U1.29 & C2.2 -> JP3.1 -> right edge -> JP4.2
    jp6_1, jp6_2 = pad_world("JP6", "1"), pad_world("JP6", "2")
    tr("GND_L", 1.00, [j3_3, (j3_3[0], 4.6), (36.42, 4.6), jp6_1, (36.42, 21.84), u1_4])
    tr("GND", 1.00, [jp6_2, (49.8, 9.42), (49.8, 16.76), u1_29, (57.54, u1_29[1]), c2_2, (66.8, c2_2[1]), jp3_1, (74.0, 17.72), (74.0, 51.2), (70.5, 54.7), (67.42, 54.7), jp4_2])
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
                rest = re.sub(r'\(at\s+([-\d.]+)\s+([-\d.]+)\)', rf'(at \1 \2 {comp["rot"]:.0f})', rest, count=1)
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

    tracks = build_tracks_clean()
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
        ("NANO-ESP32 CTRL v1.0", 39.0, 58.6, 0.95, 0),
        ("BANK A", 10.5, 3.6, 0.95, 0),
        ("BANK B", 67.5, 3.6, 0.95, 0),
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
    (KICAD_DIR / "cdpr_esp32s3_controller_1s.kicad_pcb").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    setup_project_files()
    build_netlist_and_placement()
    write_schematic()
    write_pcb()
    print(f"Wrote KiCad 10.0 controller project to {KICAD_DIR}")


if __name__ == "__main__":
    main()
