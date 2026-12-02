# CDPR Driver Board — PCB Folder Guide

Single-sided, all-through-hole (THT) **4× TMC2208 + 2× Seeed XIAO RP2040** driver board (`120 × 92 mm`, FR-2, Rev 2.0).

## Quick Start — Which File Do I Open?

| Goal | File / Command |
|---|---|
| **Edit circuit or PCB layout** | Open [`kicad/cdpr_driver_board.kicad_pro`](./kicad/cdpr_driver_board.kicad_pro) in KiCad 10+ |
| **Make board on xTool F2 Ultra UV laser** | Copy [`fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg`](./fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg) to USB and import into xTool Studio |
| **Mill board on Bungard CCD2 CNC** | Load `*-T1.plt` (traces) and `*-T4.plt` (drills + outline) from [`fab/bungard_ccd2/pcb2gcode/`](./fab/bungard_ccd2/pcb2gcode/) or [`fab/bungard_ccd2/flatcam/`](./fab/bungard_ccd2/flatcam/) in RoutePro3000 |
| **Order from a PCB fab house** | Use the Gerbers + drill file in [`fab/gerbers/`](./fab/gerbers/) |
| **View 3D populated board** | Run `cad run pcb/scripts/cdpr_driver_board_3d.py` |
| **Read BOM, pinouts & soldering order** | Open [`KICAD_BUILD_GUIDE.md`](./KICAD_BUILD_GUIDE.md) |

## Folder Structure

```text
pcb/
├── README.md                 # This file
├── KICAD_BUILD_GUIDE.md      # Full specs, BOM, schematic/layout notes & soldering checklist
├── kicad/                    # Editable KiCad 10 design & local part libraries
├── fab/                      # Ready-to-manufacture outputs
│   ├── gerbers/              # Standard KiCad Gerbers + Excellon drill file
│   ├── xtool_f2_uv/          # Pre-mirrored, colour-grouped SVG for xTool F2 Ultra UV
│   └── bungard_ccd2/         # RoutePro3000 CNC toolpaths (.plt) & source G-code
└── scripts/                  # Python tools (3D viewer, laser SVG & CNC PLT generators)
```

## What Every File Does

### `kicad/` — Source Design (Keep All Files Together)
KiCad needs these files in the same folder so the project opens cleanly without external libraries:
- `cdpr_driver_board.kicad_pro` — KiCad project file (design rules, net classes, settings). **Open this file in KiCad.**
- `cdpr_driver_board.kicad_sch` — Electrical schematic (components and connections).
- `cdpr_driver_board.kicad_pcb` — Physical PCB layout (all copper tracks and ground pour on `B.Cu`).
- `parts.kicad_sym` & `sym-lib-table` — Local schematic symbols and the table telling KiCad to load them.
- `parts.pretty/` & `fp-lib-table` — Local through-hole footprints (`.kicad_mod` files) and the table telling KiCad to load them.

*(Files like `*.kicad_prl`, `fp-info-cache`, and `*.lck` are temporary KiCad state/lock files and are gitignored.)*

### `fab/` — Manufacturing Outputs

#### `fab/gerbers/` — Standard Manufacturing Exports
Standard vector exports generated from `kicad/cdpr_driver_board.kicad_pcb`:
- `cdpr_driver_board-B_Cu.gbr` — Bottom copper layer (tracks, pads, ground pour).
- `cdpr_driver_board-Edge_Cuts.gbr` — Board outline (`120 × 92 mm` with `2.5 mm` corner chamfers).
- `cdpr_driver_board.drl` — Metric Excellon drill file (all 156 PTH + 4 M3 NPTH holes).
- `cdpr_driver_board-job.gbrjob` — Metadata summary describing stackup and Gerber files.

#### `fab/xtool_f2_uv/` — Aalto FabLab xTool F2 Ultra UV Laser
- `cdpr_driver_board_f2_uv.svg` — Ready-to-import xTool Studio vector file, **already mirrored horizontally** for copper-side-up `B.Cu` engraving:
  - **Red (`#FE0002`)** → **Engrave** (`FR2 Traces`) — copper isolation trenches.
  - **Blue (`#2366FF`)** → **Cut** (`FR2 Cut`) — drill holes and board cutout.

#### `fab/bungard_ccd2/` — Aalto FabLab Bungard CCD2 CNC Mill
Two independent CAM exports (`pcb2gcode/` and `flatcam/`) formatted as RoutePro3000 HPGL (`.plt`) files, plus their intermediate G-code:
- `*-T1.plt` — Tool 1 (`60°` V-bit) bottom-copper isolation milling paths.
- `*-T4.plt` — Tool 4 (`0.8 mm` router) combined drills + board outline (also split into `*-T4-drills.plt` and `*-T4-outline.plt`).
- `*.nc` / `*.ngc` / `run_flatcam.tcl` — Intermediate G-code and FlatCAM recipe used to generate the `.plt` files.
- `ggeasy/bungard_routepro3000.js` — GGEasy postprocessor config if generating toolpaths interactively in GGEasy.

### `scripts/` — Automation & Preview Scripts
- `cdpr_driver_board_3d.py` — Builds an interactive 3D populated board model (`cad run pcb/scripts/cdpr_driver_board_3d.py`).
- `generate_f2_uv_svg.py` — Regenerates `fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg` from `kicad/cdpr_driver_board.kicad_pcb` and `fab/gerbers/cdpr_driver_board.drl`, verifying zero shorts and `0.00 mm` drill alignment (`uv run --with shapely --with pillow python pcb/scripts/generate_f2_uv_svg.py`).
- `gcode_to_bungard_plt.py` — Re-converts the `.nc`/`.ngc` files in `fab/bungard_ccd2/` into RoutePro3000 `.plt` files (`python pcb/scripts/gcode_to_bungard_plt.py`).
