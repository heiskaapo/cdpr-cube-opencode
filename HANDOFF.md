# CDPR Cube — Project Handoff

This repository (`cdpr-cube-opencode`, branch `main`) contains only the active CDPR 3D visualization, the FabLab-ready fabrication package (`CDPR_FabLab_Ready/`), workspace skills (`.agents/skills/`), and agent context (`AGENTS.md`, `HANDOFF.md`). Older prototypes, demos, and scratch folders were removed from HEAD (preserved in git history at `6bad785`).

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`cdpr_sim/`](cdpr_sim/README.md) | Standalone 4/8-wire CDPR 3030 Three.js studio simulation (`python -m http.server 8775 -b 127.0.0.1 -d cdpr_sim`). Double-click parts to inspect, `B` switches modes, `R` resets. |
| [`CDPR_FabLab_Ready/01_3D_Print_Motor_Cradles_and_Spool/`](CDPR_FabLab_Ready/01_3D_Print_Motor_Cradles_and_Spool/) | Print-ready STLs: `09_motor_spool_v2_double_sloped.stl`, `motor_cradle_40mm_short_anycubic.stl`, `motor_cradle_48mm_long_shenli.stl`. |
| [`CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/`](CDPR_FabLab_Ready/02_PCB_Laser_xTool_F2_UV/) | Pre-mirrored xTool F2 Ultra UV FR-2 laser SVGs for 1-sided and 2-sided XIAO + 2× TMC2209 driver boards. |
| [`CDPR_FabLab_Ready/03_PCB_Order_PCBWay_Gerbers/`](CDPR_FabLab_Ready/03_PCB_Order_PCBWay_Gerbers/) | Fab-house Gerber archive (`cdpr_xiao_tmc2209_2ch_2s_pcbway_gerbers.zip`). |
| [`CDPR_FabLab_Ready/04_Source_CAD_and_KiCad/`](CDPR_FabLab_Ready/04_Source_CAD_and_KiCad/) | Source KiCad 10 projects (`01_PCB_KiCad_1_Sided_TMC2209/`, `02_PCB_KiCad_2_Sided_TMC2209/`) and 3D CAD STEPs + `motor_cradle_unified.py` (`03_3D_CAD_STEP_and_Scripts/`). |
| [`motor_cli/`](motor_cli/) | Seeed XIAO RP2040 + 2× TMC2209 firmware (`stepper_control/stepper_control.ino`), Windows interactive motor CLI (`stepper_cli.js`, `start_motor_cli.cmd`), and one-command flasher (`flash_xiao_rp2040.ps1`). |
| [`.agents/skills/`](.agents/skills/) | Workspace FabLab, CAD, and PCB manufacturing skills (including `makerspace_inventory.csv`). |
| [`AGENTS.md`](AGENTS.md) | Workspace rules (auto git commit/push, hardware/firmware constraints, FabLab FR-2 design rules, UI style). |

## Current Status & Next Steps

- **Done:** Repository cleaned to contain only `cdpr_sim/`, `CDPR_FabLab_Ready/`, `.agents/`, and context docs; synced to GitHub `origin/main`.
- **Next:** Fabricate motor cradles/spools and TMC2209 2-channel driver PCBs from `CDPR_FabLab_Ready/`, and continue iterating on the `cdpr_sim/` visualization as needed.
- **Gotchas:** Do not commit KiCad local state files (`*.kicad_prl`, `*.lck`, `fp-info-cache`, `.history/`)—these are excluded by `.gitignore`. Keep `cdpr_sim/` self-contained with local assets under `cdpr_sim/assets/`.
