# CDPR Cube — Project Handoff

This repository (`cdpr-cube-opencode`, local folder `cdpr-robot/`, branch `main`) contains the active CDPR 3D visualization, the FabLab-ready fabrication package (`fablab-ready/`), the interactive 3D populated PCB soldering viewer (`fablab-ready/pcb-visualization/`), motor CLI firmware (`motor-cli/`), workspace skills (`.agents/skills/`), and agent context (`AGENTS.md`, `HANDOFF.md`).

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`cdpr-sim/`](cdpr-sim/README.md) | Standalone 4/8-wire CDPR 3030 Three.js studio simulation (`python -m http.server 8775 -b 127.0.0.1 -d cdpr-sim`). Double-click parts to inspect, `B` switches modes, `R` resets. |
| [`fablab-ready/3d-printing/`](fablab-ready/3d-printing/) | Print-ready STLs: `09_motor_spool_v2_double_sloped.stl`, `motor_cradle_40mm_short_anycubic.stl`, `motor_cradle_48mm_long_shenli.stl`. |
| [`fablab-ready/pcb-laser-uv/`](fablab-ready/pcb-laser-uv/) | Pre-mirrored xTool F2 Ultra UV FR-2 laser SVGs for 1-sided (`78 × 69 mm`) and 2-sided (`88 × 58 mm`) XIAO + 2× TMC2209 UART driver boards. |
| [`fablab-ready/pcb-gerbers/`](fablab-ready/pcb-gerbers/) | Fab-house Gerber archive (`cdpr_xiao_tmc2209_2ch_2s_pcbway_gerbers.zip`). |
| [`fablab-ready/pcb-visualization/`](fablab-ready/pcb-visualization/index.html) | Offline interactive 3D populated PCB soldering website — open `index.html` directly in Chrome/Edge, press `←`/`→` to flip between Component Side and Copper/Solder Side (`B.Cu`) with right-side-up pinouts, X-Ray see-through mode (`X`), and net/pad hover highlighting. |
| [`fablab-ready/source-cad-kicad/`](fablab-ready/source-cad-kicad/) | Source KiCad 10 projects (`pcb-1-sided-tmc2209/`, `pcb-2-sided-tmc2209/`) and 3D CAD STEPs + `motor_cradle_unified.py` (`cad-step-scripts/`). |
| [`motor-cli/`](motor-cli/) | Seeed XIAO RP2040 + 2× TMC2209 firmware (`stepper_control/stepper_control.ino`), Windows interactive motor CLI (`stepper_cli.js`, `start_motor_cli.cmd`), and one-command flasher (`flash_xiao_rp2040.ps1`). |
| [`.agents/skills/`](.agents/skills/) | Workspace FabLab, CAD, and PCB manufacturing skills (including `makerspace_inventory.csv`). |
| [`AGENTS.md`](AGENTS.md) | Workspace rules (auto git commit/push, hardware/firmware constraints, FabLab FR-2 design rules, UI style). |

## Current Status & Next Steps

- **Done:** Reorganized repository structure cleanly under `cdpr-robot/`, added offline 3D populated PCB soldering viewer under `fablab-ready/pcb-visualization/`, and synced to GitHub `origin/main`.
- **Next:** Fabricate and solder the 1-sided TMC2209 UART PCB using `fablab-ready/pcb-laser-uv/cdpr_xiao_tmc2209_2ch_1s_f2_uv.svg` and the interactive flip-over soldering guide in `fablab-ready/pcb-visualization/index.html`.
- **Gotchas:** Do not commit KiCad local state files (`*.kicad_prl`, `*.lck`, `fp-info-cache`, `.history/`)—these are excluded by `.gitignore`. Keep `cdpr-sim/` and `fablab-ready/pcb-visualization/` self-contained with local vendor assets.
