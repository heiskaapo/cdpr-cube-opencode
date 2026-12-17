# CDPR Cube — Project Handoff

This repository (`cdpr-cube-opencode`, local folder `cdpr-robot/`, branch `main`) contains the active CDPR 3D visualization, the FabLab-ready fabrication package (`CDPR_FabLab_Ready/`), the interactive 3D populated PCB soldering viewer (`CDPR_FabLab_Ready/05_PCB_3D_Soldering_Viewer/`), motor CLI firmware & UART lab (`motor_cli/`), workspace skills (`.agents/skills/`), and agent context (`AGENTS.md`, `HANDOFF.md`).

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`cdpr_sim/`](cdpr_sim/README.md) | Standalone 4/8-wire CDPR 3030 Three.js studio simulation (`python -m http.server 8775 -b 127.0.0.1 -d cdpr_sim`). Double-click parts to inspect, `B` switches modes, `R` resets. |
| [`CDPR_FabLab_Ready/01_3D_Print_Motor_Cradles_and_Spool/`](CDPR_FabLab_Ready/01_3D_Print_Motor_Cradles_and_Spool/) | Print-ready STLs: `vertical_post_motor_cradle_40mm.stl` & `vertical_post_motor_cradle_48mm.stl` (ambidextrous vertical 3030 post mounts with Slot-8 centering key, `1.4 mm` M3 CSK, `40`/`48` markings), `side_rail_pcb_snap_mount_78x69.stl` (100% screwless horizontal side-rail C-clip + 4 push-in split-barb PCB snap pins, `Z >= +1.5 mm` above rail bottom), `vertical_post_pcb_bracket_78x69.stl`, `motor_spool_v2_eased_fit.stl` (`Ø5.36 mm` hand-removable D-shaft pulley), and legacy parts. |
| [`CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/`](CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/) | Pre-mirrored xTool F2 Ultra UV FR-2 laser SVGs organized by design (`1S_Robot_Board_0.35mm/`, `2S_Robot_Board/`, `Test_and_Archive/`, `scripts/`), with paired `*_engrave_scan.svg` (**Engrave**) and `*_score_vector.svg` (**Score**) files side by side. |
| [`CDPR_FabLab_Ready/03_PCB_Order_PCBWay_Gerbers/`](CDPR_FabLab_Ready/03_PCB_Order_PCBWay_Gerbers/) | Fab-house Gerber archive (`cdpr_xiao_tmc2209_2ch_2s_pcbway_gerbers.zip`). |
| [`CDPR_FabLab_Ready/04_Source_CAD_and_KiCad/`](CDPR_FabLab_Ready/04_Source_CAD_and_KiCad/) | Source KiCad 10 projects (`01_PCB_KiCad_1_Sided_TMC2209/`, `02_PCB_KiCad_2_Sided_TMC2209/`) and 3D CAD STEPs + `motor_cradle_unified.py` (`03_3D_CAD_STEP_and_Scripts/`). |
| [`CDPR_FabLab_Ready/05_PCB_3D_Soldering_Viewer/`](CDPR_FabLab_Ready/05_PCB_3D_Soldering_Viewer/index.html) | Offline interactive 3D populated PCB soldering website — open `index.html` directly in Chrome/Edge, press `←`/`→` to flip between Component Side and Copper/Solder Side (`B.Cu`) with right-side-up pinouts, X-Ray see-through mode (`X`), and net/pad hover highlighting. |
| [`motor_cli/`](motor_cli/) | Seeed XIAO RP2040 + 2× TMC2209 firmware (`stepper_control/stepper_control.ino`), Windows interactive motor CLI (`stepper_cli.js`, `start_motor_cli.cmd`), UART lab (`uart-lab/`), and one-command flasher (`flash_xiao_rp2040.ps1`). |
| [`.agents/skills/`](.agents/skills/) | Workspace FabLab, CAD, and PCB manufacturing skills (including `makerspace_inventory.csv`). |
| [`AGENTS.md`](AGENTS.md) | Workspace rules (auto git commit/push, hardware/firmware constraints, FabLab FR-2 design rules, UI style). |

## Current Status & Next Steps

- **Done:** Consolidated folders into the numbered `CDPR_FabLab_Ready/` + `cdpr_sim/` + `motor_cli/` structure, moved TMC2209 single-wire UART control to **pin 5 (`P5_PDN2`)** on both 1-sided and 2-sided KiCad schematics/PCBs (0 ERC, 0 DRC, 0 unconnected), updated the FR-2 default isolation groove design rule to **`0.35 mm`** (empirically verified via 10×3 THT solderability test coupon), updated the 1-sided board (`cdpr_xiao_tmc2209_2ch_1s`) to `0.35 mm` isolation, organized `02_PCB_Laser_xTool_F2_UV/` into per-design folders (`1S_Robot_Board_0.35mm/`, `2S_Robot_Board/`, `Test_and_Archive/`, `scripts/`) with paired `*_engrave_scan.svg` and `*_score_vector.svg` files side by side, regenerated 2S PCBWay Gerbers, and synced the 3D soldering viewer data.
- **Next:** Fabricate and solder the 1-sided `0.35 mm` TMC2209 P5-UART PCB using the paired SVGs in `CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/1S_Robot_Board_0.35mm/` (`*_engrave_scan.svg` for **Engrave** or `*_score_vector.svg` for **Score** on `#FE0002`, **Cut** on `#2366FF`) and the interactive flip-over soldering guide in `CDPR_FabLab_Ready/05_PCB_3D_Soldering_Viewer/index.html`.
- **Gotchas:** Do not commit KiCad local state files (`*.kicad_prl`, `*.lck`, `fp-info-cache`, `.history/`)—these are excluded by `.gitignore`. Keep `cdpr_sim/` and `CDPR_FabLab_Ready/05_PCB_3D_Soldering_Viewer/` self-contained with local vendor assets.
