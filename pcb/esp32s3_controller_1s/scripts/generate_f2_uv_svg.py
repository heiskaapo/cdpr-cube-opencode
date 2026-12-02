"""Generate a colour-grouped, horizontally pre-mirrored xTool Studio SVG for the
Aalto FabLab xTool F2 Ultra UV laser directly from cdpr_esp32s3_controller_1s.kicad_pcb
and its metric Excellon drill file(s).

Run with:
    uv run --with shapely --with pillow python pcb/esp32s3_controller_1s/scripts/generate_f2_uv_svg.py [preview.png]

Output:
    pcb/esp32s3_controller_1s/fab/xtool_f2_uv/cdpr_esp32s3_controller_1s_f2_uv.svg
        - #FE0002 (Red, filled evenodd): B.Cu copper isolation -> xTool Studio "Engrave" (FR2 Traces)
        - #2366FF (Blue, hairline stroke): drill holes + chamfered 78.0x60.0 mm cutout -> xTool Studio "Cut" (FR2 Cut)
        - Pre-mirrored horizontally (x' = 78.0 - x) for copper-side-up B.Cu laser engraving!
"""

from __future__ import annotations

import pathlib
import sys

# Reuse exact verified single-sided F2 Ultra UV generator logic from driver_4ch_1s
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent.parent / "driver_4ch_1s" / "scripts"))
import generate_f2_uv_svg as gen  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
gen.ROOT = ROOT
gen.PCB_PATH = ROOT / "kicad" / "cdpr_esp32s3_controller_1s.kicad_pcb"
gen.GERBER_DIR = ROOT / "fab" / "gerbers"
gen.SVG_OUT = ROOT / "fab" / "xtool_f2_uv" / "cdpr_esp32s3_controller_1s_f2_uv.svg"
gen.BOARD_W = 78.0
gen.BOARD_H = 60.0
gen.CHAMFER = 2.5
gen.PADDING = 5.0
gen.TITLE = "CDPR Cube Arduino Nano ESP32 8-Channel Controller Board (78.0x60.0mm, 1-Sided FR2)"

if __name__ == "__main__":
    gen.main()
