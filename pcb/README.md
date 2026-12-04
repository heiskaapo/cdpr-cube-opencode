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

---

## Compact xTool F2 Ultra UV Variants (Original Rev 2.0 Preserved Above)

Two smaller-area layouts using the exact same THT components, pinouts, and Aalto FabLab FR-2 xTool F2 Ultra UV workflow live in their own self-contained subfolders:

| Variant | Folder | Dimensions & Area | Reduction vs Rev 2.0 | Copper / Jumpers / Vias | USB-Ready xTool F2 Ultra UV SVG(s) |
|---|---|---|---:|---|---|
| **Original Rev 2.0** *(preserved)* | `pcb/` | `120 × 92 mm` (`11,040 mm²`) | baseline | `B.Cu` only · 7 jumpers · 0 vias | [`fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg`](./fab/xtool_f2_uv/cdpr_driver_board_f2_uv.svg) |
| **Compact 1-Sided (Rev 3.0-1S)** | `pcb/compact_1sided/` | `102 × 65 mm` (`6,630 mm²`) | **−39.9%** | `B.Cu` only · 7 jumpers · 0 vias | [`compact_1sided/fab/xtool_f2_uv/cdpr_driver_compact_1s_f2_uv.svg`](./compact_1sided/fab/xtool_f2_uv/cdpr_driver_compact_1s_f2_uv.svg) |
| **Compact 2-Sided (Rev 3.0-2S)** | `pcb/compact_2sided/` | `76 × 64 mm` (`4,864 mm²`) | **−55.9%** | `F.Cu` + `B.Cu` · **0 jumpers** · 26 wire-vias (`1.8/0.9 mm`) | [`side1_top_FCu.svg`](./compact_2sided/fab/xtool_f2_uv/cdpr_driver_compact_2s_f2_uv_side1_top_FCu.svg) + [`side2_bot_BCu.svg`](./compact_2sided/fab/xtool_f2_uv/cdpr_driver_compact_2s_f2_uv_side2_bot_BCu.svg) |

- **View Compact 1-Sided 3D:** `cad run pcb/compact_1sided/scripts/cdpr_driver_compact_1s_3d.py`
- **View Compact 2-Sided 3D:** `cad run pcb/compact_2sided/scripts/cdpr_driver_compact_2s_3d.py`
- **Double-sided FR-2 flip procedure (Compact 2-Sided):** Tape double-sided FR-2 down (off-center toward exhaust after center auto-focus), run `side1_top_FCu.svg` (`#FE0002` `FR2 Traces` + `#2366FF` `FR2 Cut` outline only) so the taped waste frame forms a precision pocket, flip the cutout PCB left↔right back into the pocket, and run `side2_bot_BCu.svg` (`#FE0002` `FR2 Traces` + `#2366FF` `FR2 Cut` all drills) at the exact same canvas origin. Solder the 26 open `1.8/0.9 mm` wire-vias flush first, then solder all 29 THT components strictly on `B.Cu` (zero `F.Cu` tracks terminate on shrouded socket/terminal/electrolytic pads).

---

## Modular 8-Motor Architecture (Arduino Nano ESP32 + 2× 4-Channel Driver Boards, Single-Sided FR2)

Two single-sided (`B.Cu` only, `0` vias, all-THT) boards sized strictly under Aalto FabLab's `< 95 × 70 mm` FR-2 safe window for the xTool F2 Ultra UV laser. Fabricate **1× Controller Board** and **2× identical Driver Boards** (Bank A = M1–M4, Bank B = M5–M8), linked by two straight-through `2×6` (12-pin) `2.54 mm` IDC ribbon cables:

| Board | Folder | Size | Copper / Jumpers / Vias | USB-Ready xTool F2 Ultra UV SVG | 3D Assembly Command |
|---|---|---|---:|---|---|
| **Arduino Nano ESP32 8-Ch Controller** (`ABX00083`) | `pcb/esp32s3_controller_1s/` | `78.0 × 60.0 mm` | `B.Cu` only · 6 jumpers · 0 vias | [`cdpr_esp32s3_controller_1s_f2_uv.svg`](./esp32s3_controller_1s/fab/xtool_f2_uv/cdpr_esp32s3_controller_1s_f2_uv.svg) | `cad run pcb/esp32s3_controller_1s/scripts/cdpr_esp32s3_controller_1s_3d.py` |
| **4-Channel TMC2208 Driver Board** *(make 2×)* | `pcb/driver_4ch_1s/` | `94.6 × 66.0 mm` | `B.Cu` only · 14 jumpers · 0 vias | [`cdpr_driver_4ch_1s_f2_uv.svg`](./driver_4ch_1s/fab/xtool_f2_uv/cdpr_driver_4ch_1s_f2_uv.svg) | `cad run pcb/driver_4ch_1s/scripts/cdpr_driver_4ch_1s_3d.py` |

- **Zero ESP32-S3 strapping pins used:** All 18 motor control lines (`8× STEP`, `8× DIR`, `2× per-bank EN`) avoid `B0` (`GPIO46`), `B1` (`GPIO0`), and `A2` (`GPIO3`), while leaving `D0/RX`, `D1/TX` (`J3`), and `D11/GPIO38` (`J4` E-Stop) broken out as auxiliary headers.
- **Verified 0 ERC / 0 DRC / 0 unconnected** in both KiCad 10.0 and `cad`, with `0.00000 mm` drill alignment and `>= 0.425 mm` minimum net-to-net copper clearance verified on both laser SVGs.

---

## Modular 2-Motor XIAO Units (4× Units via 4-Port USB Hub = 8 Motors, Easy-Solder FR-2)

Two easy-solder all-THT FR-2 boards combining **1× Seeed XIAO RP2040** and **2× TMC2208 StepStick drivers (mirrored components-up footprint `TMC2208_StepStick_DIP16_CompUp`)** with oversized hand-solderable pads (`3.20 × 1.95 mm` elongated ovals on `2.54 mm` headers, `2.80 mm` pads on passives/jumpers, `2.60 × 3.00 mm` ovals on electrolytics, `3.60 mm` pads on the `12 V` terminal block, `2.60/0.90 mm` wire-vias on 2-sided) and wide traces (`1.00 mm` logic, `1.20 mm` `+3V3`, `1.60 mm` motor coils, `2.20 mm` `VMOT`, `1.40–2.60 mm` Star `GND`), staying safely inside Aalto FabLab's `< 95 × 70 mm` FR-2 window. Fabricate **4× identical units** of either variant and connect them to a **4-port laptop USB hub** to control all 8 motors directly with `stepper_control/stepper_control.ino` (`M1: STEP=D1, DIR=D2, EN=D0`; `M2: STEP=D8, DIR=D7, EN=D9`):

| Board | Folder | Size & Area | Copper / Jumpers / Vias | USB-Ready xTool F2 Ultra UV SVG(s) | 3D Assembly Command |
|---|---|---|---:|---|---|
| **Modular XIAO + 2× TMC2208 (1-Sided)** *(make 4×)* | `pcb/xiao_2ch_1s/` | `72.0 × 69.0 mm` (`4,968 mm²`) | `B.Cu` only · 4 jumpers · 0 vias | [`cdpr_xiao_2ch_1s_f2_uv.svg`](./xiao_2ch_1s/fab/xtool_f2_uv/cdpr_xiao_2ch_1s_f2_uv.svg) | `cad run pcb/xiao_2ch_1s/scripts/cdpr_xiao_2ch_1s_3d.py` |
| **Modular XIAO + 2× TMC2208 (2-Sided)** *(make 4×)* | `pcb/xiao_2ch_2s/` | `82.0 × 54.0 mm` (`4,428 mm²`) | `F.Cu` + `B.Cu` · **0 jumpers** · 14 wire-vias (`2.6/0.9 mm`) | [`side1_top_FCu.svg`](./xiao_2ch_2s/fab/xtool_f2_uv/cdpr_xiao_2ch_2s_f2_uv_side1_top_FCu.svg) + [`side2_bot_BCu.svg`](./xiao_2ch_2s/fab/xtool_f2_uv/cdpr_xiao_2ch_2s_f2_uv_side2_bot_BCu.svg) | `cad run pcb/xiao_2ch_2s/scripts/cdpr_xiao_2ch_2s_3d.py` |

- **Verified 0 ERC / 0 DRC / 0 unconnected** in both KiCad 10.0 and `cad`, with `0.00000 mm` drill alignment, `>= 0.44 mm` (`0.55 mm` on 1-sided & 2-sided top) minimum net-to-net copper clearance on all laser SVGs, and `0` `F.Cu` tracks touching shrouded THT pads on the 2-sided board (`side1_top_FCu.svg` includes a `7.0 × 3.5 mm` semicircular pry cutout into the right shorter-edge FR-2 waste frame so you can lift and flip the board left↔right without moving the taped pocket, while `side2_bot_BCu.svg` carries an identical `#00AA00` reference outline—set to **Ignore** in xTool Studio—for `0.00 mm` Side 1/Side 2 alignment; solder the 14 open `2.6/0.9 mm` wire-vias flush first, then solder all THT components on `B.Cu`).

---

## Modular SMT Variant: XIAO RP2040 + 2× Allegro `A4982SLPT` (Single-Sided FR-2)

Single-sided (`B.Cu` only, `0` vias) FR-2 board using **2× FabLab-stocked Allegro `A4982SLPT`** (`24-pin eTSSOP` EP) drivers and `1206`/`0805` SMD passives soldered flat on the bottom copper (`B.Cu`) side, paired with top-inserted THT components (Seeed XIAO RP2040 in sockets, `12 V` screw terminal, `2× 100 µF` electrolytics, `2× 10 kΩ` `VREF` trimmers, `2× 4-pin` motor headers, and `15×` straight `22 AWG` top-side jumpers — **0 jumpers on `12 V VMOT`**). Fabricate **4× identical units** for all 8 motors via a 4-port USB hub using `stepper_control/stepper_control.ino` (`M1: EN=D0, STEP=D1, DIR=D2`; `M2: DIR=D7, STEP=D8, EN=D9`):

| Board | Folder | Size & Area | Copper / Jumpers / Vias | USB-Ready xTool F2 Ultra UV SVG | 3D Assembly Command |
|---|---|---|---:|---|---|
| **Modular XIAO + 2× `A4982SLPT` (1-Sided)** *(make 4×)* | `pcb/xiao_a4982_2ch_1s/` | `90.0 × 68.0 mm` (`6,120 mm²`) | `B.Cu` only · 15 jumpers · 0 vias | [`cdpr_xiao_a4982_2ch_1s_f2_uv.svg`](./xiao_a4982_2ch_1s/fab/xtool_f2_uv/cdpr_xiao_a4982_2ch_1s_f2_uv.svg) | `cad run pcb/xiao_a4982_2ch_1s/scripts/cdpr_xiao_a4982_2ch_1s_3d.py` |

- **Easy-solder `A4982SLPT` features:** `0.38 × 1.80 mm` gull-wing toe pads (`0.270 mm` exact laser gap, `0.65 mm` pitch), `4.60 × 2.80 mm` solid-copper exposed thermal pad with a **`2.00 mm` center thru-hole** for optional top-side sweat-soldering, pins `5–10` (`MS1, MS2, RESET, ROSC, SLEEP, VDD`) tied directly together to `+3V3` (**`1/16` microstepping = 3,200 pulses/rev**, internal `30 µs` auto mixed decay, solder bridges across 5–10 harmless), rheostat-wired `VREF` trimmers (`0–1.65 V` → `0–2.06 A` peak with `0.1 Ω` sense resistors, `I_trip = VREF / 0.8 Ω`; FabLab fixed `1206` resistors `2.94 kΩ` / `4.99 kΩ` also fit directly across pads `2–3` on `B.Cu`), and dual `0805`/`1206` `C_VREG` pads.
- **Verified 0 ERC / 0 DRC / 0 unconnected / 0 schematic parity errors** in KiCad (`kicad-cli`), with `0.00000 mm` drill alignment across all 70 holes (66 THT + 4 M3 NPTH), `0.2700 mm` minimum net-to-net clearance (strictly at the `0.65 mm` IC pins, zero tighter pinch points), and `0` shorts verified on effective copper.
- **Assembly order:** Laser-engrave & cut on single-sided FR-2 → clean/tin → solder `A1`/`A2` (`eTSSOP-24`) & all `1206`/`0805` SMDs flat on `B.Cu` first (sweat-solder the `2.0 mm` EP holes if not using hot air) → flip and insert all THT parts & 15 jumpers from the top → solder THT pins on `B.Cu` → dial `VREF` (`0.80 V` = `1.0 A` peak) before plugging in motors.
- **Firmware note:** Update steps/rev from `1,600` (`1/8` TMC2208) to **`3,200`** (`1/16` `A4982SLPT`), and keep `STEP` pins at `OUTPUT_12MA` with `>= 10 µs` pulse width. See [`../HANDOFF.md`](../HANDOFF.md) for full datasheet & FabLab stock notes.

