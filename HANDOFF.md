# CDPR Cube — Project Handoff

Repository: `cdpr-cube-opencode` (`cdpr-robot/`, branch `main`). The FabLab-ready numbered layout forms the top-level architecture directly, alongside active simulation (`cdpr_sim/`) and motor firmware/CLI (`motor_cli/`).

## Repository Structure

| Path | Purpose |
| --- | --- |
| [`01_3D_Print_Motor_Cradles_and_Spool/`](01_3D_Print_Motor_Cradles_and_Spool/) | Active print-ready frame/motor STLs: vertical post motor cradles (`40mm`/`48mm`), screwless side-rail PCB snap mount & tension yoke, vertical post PCB bracket, `motor_spool_v2_eased_fit.stl`, and 5-fit cable guide kit. |
| [`02_PCB_Laser_xTool_F2_UV/`](02_PCB_Laser_xTool_F2_UV/) | Active pre-mirrored xTool F2 Ultra UV FR-2 laser SVGs (`1S_Robot_Board_0.35mm/`, `2S_Robot_Board/`, `scripts/`). |
| [`03_PCB_Order_PCBWay_Gerbers/`](03_PCB_Order_PCBWay_Gerbers/) | 2-sided PCBWay Gerber package (`cdpr_xiao_tmc2209_2ch_2s_pcbway_gerbers.zip`). |
| [`04_Source_CAD_and_KiCad/`](04_Source_CAD_and_KiCad/) | Active KiCad 10 projects (`01_PCB_KiCad_1_Sided_TMC2209/`, `02_PCB_KiCad_2_Sided_TMC2209/`) and active 3D CAD STEPs/scripts (`03_3D_CAD_STEP_and_Scripts/`). |
| [`05_PCB_3D_Soldering_Viewer/`](05_PCB_3D_Soldering_Viewer/index.html) | Offline interactive 3D populated PCB soldering viewer (`vendor/three-bundle.js` shared across viewers). |
| [`06_Power_Distribution_Guide/`](06_Power_Distribution_Guide/index.html) | Power distribution wiring & guide. |
| [`07_Kitchen_Gripper_End_Effector/`](07_Kitchen_Gripper_End_Effector/README.md) | Active compact 8-cable universal kitchen gripper (`104×136 mm`, `±46, ±62, ±5 mm`, STS3215 + ESP32-CAM, ~208 g suspended), open-side desk can-opening dock, 6-DOF tool adapters, printable STLs (`print/`), `assembly.step`, and offline 3D viewer (`preview.html`). |
| [`cdpr_sim/`](cdpr_sim/README.md) | Standalone 4/8-wire CDPR 3030 Three.js studio simulation and shared `vendor/` assets used by `motor_cli/`. |
| [`motor_cli/`](motor_cli/) | Seeed XIAO RP2040 + 2× TMC2209 firmware, Windows motor/kinematics CLI, `live_agent/`, `cdpr_game/`, `spatial_cal/`, `spatial_viewer/`, and `uart-lab/`. |
| [`.agents/skills/`](.agents/skills/) | Workspace skills (`cdpr-motor-bringup`, `cdpr-live-voice`, etc.). |
| [`AGENTS.md`](AGENTS.md) | Workspace rules (auto git commit/push, hardware/firmware constraints, FR-2 design rules, UI standards). |

## Key Notes

- **Kinematics update for `07_Kitchen_Gripper_End_Effector`:** Set `halfXMm: 46, halfYMm: 62` in `motor_cli/robot_kinematics.json` when switching from the old OnePlus 8 cradle.
- **Hardware/motor access:** Follow [`.agents/skills/cdpr-motor-bringup/SKILL.md`](.agents/skills/cdpr-motor-bringup/SKILL.md) for COM port / board identity checks (`motor_cli/boards.json`, `xiao_boards.js`).
- **Clean repo policy:** Keep only active manufacturing/CAD versions; never commit `*.kicad_prl`, `*.lck`, `fp-info-cache`, or `__pycache__/`.
